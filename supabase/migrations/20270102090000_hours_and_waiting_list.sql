-- Working hours and days off of the therapists, free times, and a waiting list.
--
--   * The owner writes the usual hours of each therapist for the week, with a break if there is one, and the days off.
--   * Free times are counted from the hours, without the days off and the visits that are already booked.
--   * Nothing is blocked. The app shows a warning when a time is outside the hours, and the clinic can still book it.
--     A day off does not change visits that are already booked. The owner sees them in a list.
--   * A therapist without hours works as before this change: no free times and no warning.
--   * A patient who wants another time can wait for it. The list shows the free times that suit the patient.
--   * Reception sees when a therapist is off, and not the reason.
--
-- Adds three tables and functions. No record changes and no existing function is replaced.
-- To undo: drop the functions. The tables can stay.

create table public.staff_hours (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  weekday smallint not null constraint staff_hours_weekday_check check (weekday between 0 and 6), -- 0 is Sunday
  from_time time not null,
  to_time time not null,
  created_at timestamptz not null default now(),
  constraint staff_hours_order_check check (from_time < to_time),
  unique (user_id, weekday, from_time)
);
create index staff_hours_workspace_idx on public.staff_hours (workspace_id);

create table public.staff_time_off (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  starts_on date not null,
  ends_on date not null,
  from_time time, -- empty for whole days
  to_time time,
  note text constraint staff_time_off_note_check check (length(note) <= 300),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  removed_by uuid references public.profiles (id),
  removed_at timestamptz,
  constraint staff_time_off_days_check check (starts_on <= ends_on),
  constraint staff_time_off_times_check check ((from_time is null) = (to_time is null) and (from_time is null or (from_time < to_time and starts_on = ends_on)))
);
create index staff_time_off_user_idx on public.staff_time_off (user_id, ends_on);
create index staff_time_off_workspace_idx on public.staff_time_off (workspace_id);

create table public.waiting_list (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  patient_id uuid not null references public.patients (id) on delete cascade,
  therapist_id uuid references public.profiles (id), -- empty when any therapist is fine
  visit_type text not null constraint waiting_list_place_check check (visit_type in ('home', 'clinic')),
  minutes integer not null constraint waiting_list_minutes_check check (minutes between 15 and 240),
  weekdays smallint[] not null default '{}', -- empty when any day is fine
  from_time time,
  to_time time,
  note text constraint waiting_list_note_check check (length(note) <= 300),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  closed_as text constraint waiting_list_closed_check check (closed_as in ('booked', 'removed')),
  closed_by uuid references public.profiles (id),
  closed_at timestamptz,
  constraint waiting_list_times_check check (from_time is null or to_time is null or from_time < to_time),
  constraint waiting_list_weekdays_check check (weekdays <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[])
);
create unique index waiting_list_one_open_idx on public.waiting_list (patient_id) where closed_at is null;
create index waiting_list_workspace_idx on public.waiting_list (workspace_id);

-- Only the functions below reach these tables.
alter table public.staff_hours enable row level security;
alter table public.staff_time_off enable row level security;
alter table public.waiting_list enable row level security;
revoke all on public.staff_hours, public.staff_time_off, public.waiting_list from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers. They do no access check, so nobody can call them directly, except require_desk, which is the check.
-- ---------------------------------------------------------------------------

create function app_private.require_desk(p_role text, p_permission text default null)
returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if p_role = 'owner' then return app_private.require_owner(auth.uid()); end if;
  if p_role = 'receptionist' then return app_private.require_role('receptionist', p_permission); end if;
  raise exception 'You do not have access to this.' using errcode = '42501';
end;
$$;

create function app_private.therapists_for(p_workspace uuid, p_visit_type text)
returns table (id uuid, full_name text) language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name from public.profiles p where p.workspace_id = p_workspace and p.is_active
    and (app_private.is_workspace_owner(p.id, p_workspace) or exists (
      select 1 from public.staff_role_assignments r where r.user_id = p.id and r.workspace_id = p_workspace and r.role = app_private.therapist_role_for(p_visit_type)));
$$;

-- The working time of one day, without the time off. Empty when the therapist does not work on that day.
create function app_private.open_time(p_user uuid, p_day date, p_zone text)
returns tstzmultirange language sql stable security definer set search_path = '' as $$
  select coalesce((select range_agg(tstzrange((p_day + h.from_time) at time zone p_zone, (p_day + h.to_time) at time zone p_zone))
      from public.staff_hours h where h.user_id = p_user and h.weekday = extract(dow from p_day)), '{}'::tstzmultirange)
    - coalesce((select range_agg(tstzrange((p_day + coalesce(o.from_time, '00:00')) at time zone p_zone, case when o.to_time is null then (p_day + 1)::timestamp at time zone p_zone else (p_day + o.to_time) at time zone p_zone end))
      from public.staff_time_off o where o.user_id = p_user and o.removed_at is null and p_day between o.starts_on and o.ends_on), '{}'::tstzmultirange);
$$;

-- The free starts of one day, every half hour. p_ignore is the visit that is being moved.
create function app_private.free_starts(p_user uuid, p_day date, p_minutes integer, p_zone text, p_ignore uuid default null)
returns setof timestamptz language sql stable security definer set search_path = '' as $$
  with free as (select app_private.open_time(p_user, p_day, p_zone) - coalesce((select range_agg(tstzrange(a.scheduled_start, a.scheduled_end))
      from public.appointments a where a.therapist_id = p_user and a.status <> 'cancelled' and a.id is distinct from p_ignore and a.scheduled_end > a.scheduled_start
        and a.scheduled_start < (p_day + 1)::timestamp at time zone p_zone and a.scheduled_end > p_day::timestamp at time zone p_zone), '{}'::tstzmultirange) as time)
  select s from free, generate_series(p_day::timestamp at time zone p_zone, (p_day + 1)::timestamp at time zone p_zone, interval '30 minute') s
  where s > now() and free.time @> tstzrange(s, s + p_minutes * interval '1 minute') order by s;
$$;

-- ---------------------------------------------------------------------------
-- Hours and days off
-- ---------------------------------------------------------------------------

create function app_private.team_hours(p_role text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_desk(p_role);
  v_zone text := app_private.clinic_zone(v_workspace);
begin
  return jsonb_build_object(
    'hours', (select coalesce(jsonb_agg(jsonb_build_object('user', h.user_id, 'day', h.weekday, 'from', to_char(h.from_time, 'HH24:MI'), 'to', to_char(h.to_time, 'HH24:MI')) order by h.weekday, h.from_time), '[]')
      from public.staff_hours h where h.workspace_id = v_workspace),
    'off', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'user', o.user_id, 'starts_on', o.starts_on, 'ends_on', o.ends_on,
        'from', to_char(o.from_time, 'HH24:MI'), 'to', to_char(o.to_time, 'HH24:MI'), 'note', case when p_role = 'owner' then o.note end,
        'visits', (select count(*) from public.appointments a where a.therapist_id = o.user_id and a.workspace_id = v_workspace and a.status in ('requested', 'confirmed') and a.scheduled_end > now()
          and a.scheduled_start < (case when o.to_time is null then (o.ends_on + 1)::timestamp else o.ends_on + o.to_time end) at time zone v_zone
          and a.scheduled_end > (o.starts_on + coalesce(o.from_time, '00:00')) at time zone v_zone)) order by o.starts_on, o.from_time), '[]')
      from public.staff_time_off o where o.workspace_id = v_workspace and o.removed_at is null and o.ends_on >= p_from and o.starts_on <= p_to));
end;
$$;

-- p_hours: [{ "day": 1, "from": "09:00", "to": "13:00" }]. It replaces the whole week of this person.
create function app_private.save_team_hours(p_user_id uuid, p_hours jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_old jsonb;
begin
  perform 1 from public.profiles p where p.id = p_user_id and p.workspace_id = v_workspace for update;
  if not found then raise exception 'Choose a person of your team.' using errcode = '22023'; end if;
  if p_hours is null or jsonb_typeof(p_hours) <> 'array' or jsonb_array_length(p_hours) > 21 then raise exception 'These hours are not complete.' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_hours) x where coalesce(x->>'day', '') !~ '^[0-6]$' or coalesce(x->>'from', '') !~ '^([01]\d|2[0-3]):[0-5]\d$' or coalesce(x->>'to', '') !~ '^([01]\d|2[0-3]):[0-5]\d$') then
    raise exception 'Fill both times of each working day.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_hours) x where x->>'from' >= x->>'to') then raise exception 'The end must be later than the start.' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_hours) with ordinality a(x, n) join jsonb_array_elements(p_hours) with ordinality b(x, n)
    on a.n < b.n and a.x->>'day' = b.x->>'day' and a.x->>'from' < b.x->>'to' and b.x->>'from' < a.x->>'to') then
    raise exception 'Two times of the same day overlap.' using errcode = '22023';
  end if;
  select jsonb_agg(jsonb_build_object('day', h.weekday, 'from', to_char(h.from_time, 'HH24:MI'), 'to', to_char(h.to_time, 'HH24:MI')) order by h.weekday, h.from_time) into v_old
  from public.staff_hours h where h.user_id = p_user_id;
  delete from public.staff_hours h where h.user_id = p_user_id;
  insert into public.staff_hours (workspace_id, user_id, weekday, from_time, to_time)
  select v_workspace, p_user_id, (x->>'day')::smallint, (x->>'from')::time, (x->>'to')::time from jsonb_array_elements(p_hours) x;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
  values (v_workspace, auth.uid(), 'staff_hours', p_user_id, 'hours_changed', jsonb_build_object('hours', v_old), jsonb_build_object('hours', p_hours));
end;
$$;

-- Returns the open visits in that time, so that the owner can move them. They are not changed.
create function app_private.save_time_off(p_user_id uuid, p_starts_on date, p_ends_on date, p_from time, p_to time, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_zone text := app_private.clinic_zone(v_workspace);
  v_id uuid;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user_id and p.workspace_id = v_workspace) then raise exception 'Choose a person of your team.' using errcode = '22023'; end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on then raise exception 'The last day must be the first day or later.' using errcode = '22023'; end if;
  if p_ends_on < app_private.clinic_today(v_workspace) then raise exception 'These days are already over.' using errcode = '22023'; end if;
  if p_ends_on > p_starts_on + 366 then raise exception 'This is longer than one year.' using errcode = '22023'; end if;
  if (p_from is null) <> (p_to is null) or p_from >= p_to then raise exception 'The end must be later than the start.' using errcode = '22023'; end if;
  if p_from is not null and p_starts_on <> p_ends_on then raise exception 'Hours are possible for one day only.' using errcode = '22023'; end if;
  if length(trim(p_note)) > 300 then raise exception 'This note is too long.' using errcode = '22023'; end if;
  insert into public.staff_time_off (workspace_id, user_id, starts_on, ends_on, from_time, to_time, note, created_by)
  values (v_workspace, p_user_id, p_starts_on, p_ends_on, p_from, p_to, nullif(trim(p_note), ''), auth.uid()) returning id into v_id;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'staff_time_off', v_id, 'time_off_added', jsonb_build_object('user_id', p_user_id, 'starts_on', p_starts_on, 'ends_on', p_ends_on));
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'start', a.scheduled_start, 'patient', pt.full_name) order by a.scheduled_start), '[]')
    from public.appointments a join public.patients pt on pt.id = a.patient_id
    where a.therapist_id = p_user_id and a.workspace_id = v_workspace and a.status in ('requested', 'confirmed') and a.scheduled_end > now()
      and a.scheduled_start < (case when p_to is null then (p_ends_on + 1)::timestamp else p_ends_on + p_to end) at time zone v_zone
      and a.scheduled_end > (p_starts_on + coalesce(p_from, '00:00')) at time zone v_zone);
end;
$$;

create function app_private.remove_time_off(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(auth.uid());
begin
  update public.staff_time_off set removed_at = now(), removed_by = auth.uid() where id = p_id and workspace_id = v_workspace and removed_at is null;
  if not found then raise exception 'This was already removed. Refresh the page.' using errcode = 'P0002'; end if;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'staff_time_off', p_id, 'time_off_removed');
end;
$$;

-- For the booking forms: each therapist who does this kind of visit, with the open and the free times of that day.
-- state: 'unset' when no hours are written, 'off' on a day off, 'closed' when it is not a working day, or 'open'.
create function app_private.free_times(p_role text, p_day date, p_minutes integer, p_visit_type text, p_ignore uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_desk(p_role);
  v_zone text := app_private.clinic_zone(v_workspace);
begin
  if p_day is null or p_minutes is null or p_minutes not between 5 and 600 then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'state', case
      when not exists (select 1 from public.staff_hours h where h.user_id = t.id) then 'unset'
      when not isempty(o.time) then 'open'
      when exists (select 1 from public.staff_hours h where h.user_id = t.id and h.weekday = extract(dow from p_day)) then 'off' else 'closed' end,
      'open', (select coalesce(jsonb_agg(jsonb_build_object('from', lower(r), 'to', upper(r)) order by r), '[]') from unnest(o.time) r),
      'times', (select coalesce(jsonb_agg(to_char(s at time zone v_zone, 'HH24:MI') order by s), '[]') from app_private.free_starts(t.id, p_day, p_minutes, v_zone, p_ignore) s))), '[]')
    from app_private.therapists_for(v_workspace, p_visit_type) t cross join lateral (select app_private.open_time(t.id, p_day, v_zone) as time) o);
end;
$$;

-- ---------------------------------------------------------------------------
-- Waiting list
-- ---------------------------------------------------------------------------

-- Who waits, the longest first, with up to three free times in the next 14 days. At most one for each therapist and day.
create function app_private.waiting_patients(p_role text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_desk(p_role);
  v_zone text := app_private.clinic_zone(v_workspace);
  v_today date := app_private.clinic_today(v_workspace);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'patient_id', w.patient_id, 'patient', pt.full_name, 'phone', pt.phone, 'therapist_id', w.therapist_id, 'therapist', p.full_name,
      'visit_type', w.visit_type, 'minutes', w.minutes, 'weekdays', w.weekdays, 'from', to_char(w.from_time, 'HH24:MI'), 'to', to_char(w.to_time, 'HH24:MI'), 'note', w.note, 'since', w.created_at,
      'next_visit', (select min(a.scheduled_start) from public.appointments a where a.patient_id = w.patient_id and a.status in ('requested', 'confirmed') and a.scheduled_start > now()),
      'openings', f.list) order by w.created_at), '[]')
    from public.waiting_list w join public.patients pt on pt.id = w.patient_id left join public.profiles p on p.id = w.therapist_id
    cross join lateral (select coalesce(jsonb_agg(jsonb_build_object('therapist_id', x.id, 'therapist', x.full_name, 'start', x.start) order by x.start, x.full_name), '[]') as list from (
      select t.id, t.full_name, s.start from generate_series(v_today, v_today + 13, interval '1 day') d
      join app_private.therapists_for(v_workspace, w.visit_type) t on w.therapist_id is null or t.id = w.therapist_id
      cross join lateral (select min(f) as start from app_private.free_starts(t.id, d::date, w.minutes, v_zone) f
        where (w.from_time is null or (f at time zone v_zone)::time >= w.from_time)
          and (w.to_time is null or (f + w.minutes * interval '1 minute') at time zone v_zone <= d::date + w.to_time)) s
      where s.start is not null and (w.weekdays = '{}' or extract(dow from d)::smallint = any (w.weekdays))
      order by s.start, t.full_name limit 3) x) f
    where w.workspace_id = v_workspace and w.closed_at is null);
end;
$$;

-- A patient waits once. Saving again changes what the patient is waiting for, and keeps the place in the list.
create function app_private.save_waiting(p_role text, p_patient_id uuid, p_therapist_id uuid, p_visit_type text, p_minutes integer, p_weekdays integer[], p_from time, p_to time, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_desk(p_role, 'appointments.create');
  v_id uuid;
begin
  perform 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace for update;
  if not found then raise exception 'Choose a patient.' using errcode = '22023'; end if;
  if p_visit_type is null or p_visit_type not in ('home', 'clinic') then raise exception 'Choose where the visit will be.' using errcode = '22023'; end if;
  if p_therapist_id is not null and not exists (select 1 from app_private.therapists_for(v_workspace, p_visit_type) t where t.id = p_therapist_id) then
    raise exception 'This therapist does not do these visits.' using errcode = '22023';
  end if;
  if p_minutes is null or p_minutes not between 15 and 240 then raise exception 'Choose the length of the visit.' using errcode = '22023'; end if;
  if exists (select 1 from unnest(p_weekdays) d where d is null or d not between 0 and 6) then raise exception 'Choose the days.' using errcode = '22023'; end if;
  if p_from >= p_to then raise exception 'The end must be later than the start.' using errcode = '22023'; end if;
  if length(trim(p_note)) > 300 then raise exception 'This note is too long.' using errcode = '22023'; end if;
  insert into public.waiting_list as w (workspace_id, patient_id, therapist_id, visit_type, minutes, weekdays, from_time, to_time, note, created_by)
  values (v_workspace, p_patient_id, p_therapist_id, p_visit_type, p_minutes, coalesce(p_weekdays, '{}')::smallint[], p_from, p_to, nullif(trim(p_note), ''), auth.uid())
  on conflict (patient_id) where closed_at is null do update set therapist_id = excluded.therapist_id, visit_type = excluded.visit_type, minutes = excluded.minutes,
    weekdays = excluded.weekdays, from_time = excluded.from_time, to_time = excluded.to_time, note = excluded.note
  returning w.id into v_id;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'waiting_list', v_id, 'waiting_saved', jsonb_build_object('patient_id', p_patient_id));
  return v_id;
end;
$$;

create function app_private.close_waiting(p_role text, p_id uuid, p_closed_as text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_desk(p_role, 'appointments.create');
begin
  if p_closed_as is null or p_closed_as not in ('booked', 'removed') then raise exception 'Choose booked or removed.' using errcode = '22023'; end if;
  update public.waiting_list set closed_as = p_closed_as, closed_by = auth.uid(), closed_at = now() where id = p_id and workspace_id = v_workspace and closed_at is null;
  if not found then raise exception 'This patient is no longer on the waiting list. Refresh the page.' using errcode = 'P0002'; end if;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'waiting_list', p_id, 'waiting_' || p_closed_as);
end;
$$;

create function public.team_hours(p_role text, p_from date, p_to date) returns jsonb language sql stable set search_path = '' as $$ select app_private.team_hours(p_role, p_from, p_to) $$;
create function public.save_team_hours(p_user_id uuid, p_hours jsonb) returns void language sql set search_path = '' as $$ select app_private.save_team_hours(p_user_id, p_hours) $$;
create function public.save_time_off(p_user_id uuid, p_starts_on date, p_ends_on date, p_from time, p_to time, p_note text) returns jsonb language sql set search_path = '' as $$
  select app_private.save_time_off(p_user_id, p_starts_on, p_ends_on, p_from, p_to, p_note) $$;
create function public.remove_time_off(p_id uuid) returns void language sql set search_path = '' as $$ select app_private.remove_time_off(p_id) $$;
create function public.free_times(p_role text, p_day date, p_minutes integer, p_visit_type text, p_ignore uuid default null) returns jsonb language sql stable set search_path = '' as $$
  select app_private.free_times(p_role, p_day, p_minutes, p_visit_type, p_ignore) $$;
create function public.waiting_patients(p_role text) returns jsonb language sql stable set search_path = '' as $$ select app_private.waiting_patients(p_role) $$;
create function public.save_waiting(p_role text, p_patient_id uuid, p_therapist_id uuid, p_visit_type text, p_minutes integer, p_weekdays integer[], p_from time, p_to time, p_note text) returns uuid language sql set search_path = '' as $$
  select app_private.save_waiting(p_role, p_patient_id, p_therapist_id, p_visit_type, p_minutes, p_weekdays, p_from, p_to, p_note) $$;
create function public.close_waiting(p_role text, p_id uuid, p_closed_as text) returns void language sql set search_path = '' as $$ select app_private.close_waiting(p_role, p_id, p_closed_as) $$;

-- New functions are open by default, so close them and open only what the app calls.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.proname in ('require_desk', 'therapists_for', 'open_time', 'free_starts',
      'team_hours', 'save_team_hours', 'save_time_off', 'remove_time_off', 'free_times', 'waiting_patients', 'save_waiting', 'close_waiting')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname not in ('require_desk', 'therapists_for', 'open_time', 'free_starts') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end;
$$;
