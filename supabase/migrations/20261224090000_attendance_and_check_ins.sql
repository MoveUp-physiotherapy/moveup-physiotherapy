-- Clinic attendance (Time In, Time Out) and home-visit check-in with photo and location.
-- Needs 20261224060000_clinic_roles first.
--
--   * staff_attendance is only for clinical therapists at the clinic. visit_check_ins is only for home visits.
--   * Staff reach both tables only through the functions below. Times come from the server, never from the phone.
--   * A check-in never completes a visit. Completion stays a separate step in therapist_complete_visit.
--   * The photo and the exact location are evidence. They are hidden from the moment they expire (30 days by
--     default) and removed by the hourly job in worker.js, which calls purge_visit_evidence(). The fact that
--     the therapist checked in, and when, stays with the visit.
--
-- Safe for existing records: it adds tables, columns and functions, and changes no existing row.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

alter table public.clinic_settings add column visit_evidence_days integer not null default 30
  constraint clinic_settings_visit_evidence_days_check check (visit_evidence_days between 1 and 90);

create table public.staff_attendance (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  time_in timestamptz not null default now(),
  time_out timestamptz,
  -- Set when the next Time In finds that the last shift was never closed. The owner then enters the real time.
  missed_time_out boolean not null default false,
  corrected_by uuid references auth.users(id) on delete set null,
  correction_reason text,
  created_at timestamptz not null default now(),
  constraint staff_attendance_order_check check (time_out > time_in),
  constraint staff_attendance_missed_check check (not (missed_time_out and time_out is not null))
);
create unique index staff_attendance_one_open_idx on public.staff_attendance (user_id) where time_out is null and not missed_time_out;
create index staff_attendance_workspace_idx on public.staff_attendance (workspace_id, time_in);
create index staff_attendance_user_idx on public.staff_attendance (user_id, time_in);

create table public.visit_check_ins (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  therapist_id uuid not null references public.profiles(id) on delete cascade,
  checked_in_at timestamptz not null default now(),
  gps_captured boolean not null,
  location_problem text check (location_problem in ('denied', 'unavailable', 'timeout', 'unsupported')),
  -- Evidence. These four are cleared after evidence_expires_at.
  photo_path text unique,
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  accuracy_m double precision check (accuracy_m >= 0),
  evidence_expires_at timestamptz not null,
  evidence_deleted_at timestamptz,
  constraint visit_check_ins_location_check check ((latitude is null) = (longitude is null)),
  constraint visit_check_ins_gps_check check (latitude is null or gps_captured)
);
create index visit_check_ins_appointment_idx on public.visit_check_ins (appointment_id, checked_in_at desc);
create index visit_check_ins_workspace_idx on public.visit_check_ins (workspace_id, checked_in_at);
create index visit_check_ins_expiry_idx on public.visit_check_ins (evidence_expires_at) where evidence_deleted_at is null;

alter table public.staff_attendance enable row level security;
alter table public.visit_check_ins enable row level security;
revoke all on public.staff_attendance, public.visit_check_ins from anon, authenticated;

-- The appointment a notification is about, so that the app can open it.
alter table public.notifications add column entity_id uuid;
create index if not exists notifications_user_created_idx on public.notifications (user_id, created_at desc);

insert into app_private.role_permission_catalogue (role, permission, label, description, default_allowed, sort_order) values
  ('clinical_therapist', 'attendance.record', 'Time In and Time Out', 'Record their own clinic hours and see their own history.', true, 5),
  ('visiting_therapist', 'checkin.required', 'Check-in needed first', 'A home visit can be marked completed only after check-in with a photo.', true, 45);

-- ---------------------------------------------------------------------------
-- Photo storage: private, small JPEG files only
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('visit-check-ins', 'visit-check-ins', false, 1048576, array['image/jpeg']);

-- The calendar day at the clinic, whatever time zone the server or the phone uses.
create function app_private.clinic_day(p_workspace uuid, p_at timestamptz)
returns date language sql stable security definer set search_path = '' as $$
  select (p_at at time zone coalesce((select s.timezone from public.clinic_settings s where s.workspace_id = p_workspace), 'Asia/Kolkata'))::date;
$$;

-- The check-in that counts for a visit as it is planned now. After a move to another day or person, a new one is needed.
create function app_private.visit_check_in(p_visit public.appointments)
returns setof public.visit_check_ins language sql stable security definer set search_path = '' as $$
  select c.* from public.visit_check_ins c
  where c.appointment_id = p_visit.id and c.therapist_id = p_visit.therapist_id
    and app_private.clinic_day(p_visit.workspace_id, c.checked_in_at) = app_private.clinic_day(p_visit.workspace_id, p_visit.scheduled_start)
  order by c.checked_in_at desc limit 1;
$$;

-- Files are named <appointment id>/<random id>.jpg. Only the assigned therapist can add one, on the day of an open visit.
create function app_private.can_add_check_in_photo(p_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_visit public.appointments%rowtype;
begin
  if p_name !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$' then return false; end if;
  select a.* into v_visit from public.appointments a
  where a.id = split_part(p_name, '/', 1)::uuid and a.therapist_id = auth.uid() and a.visit_type = 'home' and a.status in ('requested', 'confirmed');
  if not found or v_visit.workspace_id is distinct from app_private.require_role('visiting_therapist') then return false; end if;
  return app_private.clinic_day(v_visit.workspace_id, v_visit.scheduled_start) = app_private.clinic_day(v_visit.workspace_id, now())
    and not exists (select 1 from app_private.visit_check_in(v_visit))
    -- Leaves room for failed tries, but nobody can fill the storage.
    and (select count(*) from storage.objects o where o.bucket_id = 'visit-check-ins' and o.name like v_visit.id || '/%') < 10;
end;
$$;

create function app_private.can_view_check_in_photo(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.visit_check_ins c where c.photo_path = p_name and c.evidence_expires_at > now()
    and app_private.is_workspace_owner(auth.uid(), c.workspace_id));
$$;

create policy visit_check_ins_add on storage.objects for insert to authenticated
  with check (bucket_id = 'visit-check-ins' and app_private.can_add_check_in_photo(name));
create policy visit_check_ins_owner_read on storage.objects for select to authenticated
  using (bucket_id = 'visit-check-ins' and app_private.can_view_check_in_photo(name));

-- ---------------------------------------------------------------------------
-- Clinic attendance
-- ---------------------------------------------------------------------------

-- Nobody works longer than this in one shift. An older open shift means that Time Out was forgotten.
create function app_private.longest_shift() returns interval language sql immutable set search_path = '' as $$ select interval '14 hours' $$;

create function app_private.attendance_json(s public.staff_attendance)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'user_id', s.user_id, 'time_in', s.time_in, 'time_out', s.time_out,
    'state', case when s.time_out is not null then 'closed'
                  when s.missed_time_out or s.time_in < now() - app_private.longest_shift() then 'missed' else 'open' end,
    'corrected', s.correction_reason is not null, 'correction_reason', s.correction_reason);
$$;

create function app_private.attendance_time_in()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_role('clinical_therapist', 'attendance.record');
  v_row public.staff_attendance%rowtype;
begin
  update public.staff_attendance s set missed_time_out = true
  where s.user_id = auth.uid() and s.time_out is null and not s.missed_time_out and s.time_in < now() - app_private.longest_shift();
  insert into public.staff_attendance (workspace_id, user_id) values (v_workspace, auth.uid()) returning * into v_row;
  return app_private.attendance_json(v_row);
exception when unique_violation then
  raise exception 'You have already pressed Time In.' using errcode = '22023';
end;
$$;

create function app_private.attendance_time_out()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_row public.staff_attendance%rowtype;
begin
  perform app_private.require_role('clinical_therapist', 'attendance.record');
  update public.staff_attendance s set time_out = now()
  where s.user_id = auth.uid() and s.time_out is null and not s.missed_time_out and s.time_in >= now() - app_private.longest_shift()
  returning * into v_row;
  if not found then raise exception 'There is no open Time In. If you forgot it, ask the clinic owner to add the hours.' using errcode = '22023'; end if;
  return app_private.attendance_json(v_row);
end;
$$;

create function app_private.my_attendance(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_role('clinical_therapist', 'attendance.record');
begin
  return (select coalesce(jsonb_agg(app_private.attendance_json(s) order by s.time_in desc), '[]') from public.staff_attendance s
    where s.workspace_id = v_workspace and s.user_id = auth.uid() and s.time_in >= p_from and s.time_in < p_to);
end;
$$;

-- The owner adds forgotten hours or corrects wrong ones. The reason and the old times are kept in the audit log.
create function app_private.save_attendance(p_id uuid, p_user_id uuid, p_time_in timestamptz, p_time_out timestamptz, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_reason text := trim(coalesce(p_reason, ''));
  v_old public.staff_attendance%rowtype;
  v_id uuid := p_id;
  v_user uuid := p_user_id;
begin
  if p_time_in is null or p_time_out is null or p_time_out <= p_time_in then raise exception 'Time Out must be after Time In.' using errcode = '22023'; end if;
  if p_time_out > now() then raise exception 'The time cannot be in the future.' using errcode = '22023'; end if;
  if p_time_out - p_time_in > app_private.longest_shift() then raise exception 'One shift cannot be longer than 14 hours.' using errcode = '22023'; end if;
  if length(v_reason) not between 3 and 300 then raise exception 'Enter the reason.' using errcode = '22023'; end if;
  if v_id is not null then
    select * into v_old from public.staff_attendance s where s.id = v_id and s.workspace_id = v_workspace for update;
    if not found then raise exception 'This record was not found.' using errcode = 'P0002'; end if;
    v_user := v_old.user_id;
  elsif not exists (select 1 from public.staff_role_assignments r where r.user_id = v_user and r.workspace_id = v_workspace and r.role = 'clinical_therapist') then
    raise exception 'Choose a clinical therapist.' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_attendance s where s.user_id = v_user and s.id is distinct from v_id and not s.missed_time_out
             and s.time_in < p_time_out and coalesce(s.time_out, now()) > p_time_in) then
    raise exception 'These hours overlap with another shift of the same person.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.staff_attendance (workspace_id, user_id, time_in, time_out, corrected_by, correction_reason)
    values (v_workspace, v_user, p_time_in, p_time_out, auth.uid(), v_reason) returning id into v_id;
  else
    update public.staff_attendance set time_in = p_time_in, time_out = p_time_out, missed_time_out = false, corrected_by = auth.uid(), correction_reason = v_reason
    where id = v_id;
  end if;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data, after_data, reason)
  values (v_workspace, auth.uid(), 'staff_attendance', v_id, case when p_id is null then 'attendance_added' else 'attendance_corrected' end,
    case when p_id is not null then jsonb_build_object('time_in', v_old.time_in, 'time_out', v_old.time_out) end,
    jsonb_build_object('user_id', v_user, 'time_in', p_time_in, 'time_out', p_time_out), v_reason);
end;
$$;

-- ---------------------------------------------------------------------------
-- Home-visit check-in
-- ---------------------------------------------------------------------------

create function app_private.therapist_check_in(p_appointment_id uuid, p_photo_path text,
  p_latitude double precision, p_longitude double precision, p_accuracy double precision, p_location_problem text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_role('visiting_therapist');
  v_visit public.appointments%rowtype;
  v_check public.visit_check_ins%rowtype;
  v_gps boolean := p_latitude is not null and p_longitude is not null;
  v_message text;
begin
  select * into v_visit from public.appointments a
  where a.id = p_appointment_id and a.workspace_id = v_workspace and a.therapist_id = auth.uid() and a.visit_type = 'home' for update;
  if not found then raise exception 'This visit is not assigned to you.' using errcode = '42501'; end if;
  if v_visit.status not in ('requested', 'confirmed') then raise exception 'This visit is already closed.' using errcode = '22023'; end if;
  if app_private.clinic_day(v_workspace, v_visit.scheduled_start) <> app_private.clinic_day(v_workspace, now()) then
    raise exception 'You can check in only on the day of the visit.' using errcode = '22023';
  end if;
  select * into v_check from app_private.visit_check_in(v_visit);
  if found then raise exception 'You have already checked in for this visit.' using errcode = '22023'; end if;
  if p_photo_path is null or split_part(p_photo_path, '/', 1) <> v_visit.id::text or not exists (
    select 1 from storage.objects o where o.bucket_id = 'visit-check-ins' and o.name = p_photo_path) then
    raise exception 'The photo did not arrive. Please send it again.' using errcode = '22023';
  end if;

  insert into public.visit_check_ins (workspace_id, appointment_id, therapist_id, photo_path, gps_captured, latitude, longitude, accuracy_m, location_problem, evidence_expires_at)
  values (v_workspace, v_visit.id, auth.uid(), p_photo_path, v_gps,
    case when v_gps then p_latitude end, case when v_gps then p_longitude end, case when v_gps then p_accuracy end,
    case when not v_gps then coalesce(p_location_problem, 'unavailable') end,
    now() + make_interval(days => coalesce((select s.visit_evidence_days from public.clinic_settings s where s.workspace_id = v_workspace), 30)))
  returning * into v_check;
  update public.appointments set visit_progress = 'started', started_at = now(), visit_progress_updated_at = now(), updated_at = now() where id = v_visit.id;

  select p.full_name || ' has reached ' || pt.full_name || '''s home. Checked in at '
    || to_char(now() at time zone coalesce((select s.timezone from public.clinic_settings s where s.workspace_id = v_workspace), 'Asia/Kolkata'), 'FMHH12:MI am, FMDD Mon')
    || case when v_gps then '.' else '. The location was not captured.' end
  into v_message from public.profiles p, public.patients pt where p.id = auth.uid() and pt.id = v_visit.patient_id;
  insert into public.notifications (workspace_id, user_id, title, message, notification_type, entity_id)
  select v_workspace, p.id, 'Home visit check-in', v_message, 'visit_check_in', v_visit.id
  from public.profiles p where p.workspace_id = v_workspace and p.id <> auth.uid() and app_private.is_workspace_owner(p.id, v_workspace);
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'visit_check_in', v_check.id, 'visit_checked_in',
    jsonb_build_object('appointment_id', v_visit.id, 'gps_captured', v_gps));
  return jsonb_build_object('checked_in_at', v_check.checked_in_at, 'gps_captured', v_gps);
end;
$$;

-- Same as in 20261224060000_clinic_roles, plus the check-in of the visit.
create or replace function app_private.therapist_visits(p_role text, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_phone boolean;
  v_diagnosis boolean;
begin
  if p_role not in ('clinical_therapist', 'visiting_therapist') then raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  v_workspace := app_private.require_role(p_role);
  v_phone := app_private.role_allows(v_workspace, p_role, 'patients.phone');
  v_diagnosis := app_private.role_allows(v_workspace, p_role, 'patients.diagnosis');
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'patient_id', a.patient_id, 'patient_name', pt.full_name,
      'scheduled_start', a.scheduled_start, 'scheduled_end', a.scheduled_end, 'status', a.status, 'treatment', a.service_type,
      -- Contact details are for doing the visit. Old visits show only what the history needs.
      'phone', case when v_phone and live.is_live then pt.phone end,
      'visit_address', case when live.is_live then a.visit_address end,
      'diagnosis', case when v_diagnosis then (select tp.diagnosis from public.treatment_plans tp
        where tp.patient_id = a.patient_id and tp.workspace_id = v_workspace and tp.status = 'active' order by tp.created_at desc limit 1) end,
      'checked_in_at', c.checked_in_at, 'gps_captured', c.gps_captured
    ) order by a.scheduled_start), '[]')
    from public.appointments a
    join public.patients pt on pt.id = a.patient_id
    left join lateral app_private.visit_check_in(a) c on a.visit_type = 'home'
    cross join lateral (select a.status in ('requested', 'confirmed') or (a.status = 'completed' and a.scheduled_start > now() - interval '1 day') as is_live) live
    where a.workspace_id = v_workspace and a.therapist_id = auth.uid()
      and app_private.therapist_role_for(a.visit_type) = p_role
      and a.scheduled_start >= p_from and a.scheduled_start < p_to);
end;
$$;

-- Same as in 20261224060000_clinic_roles, plus the owner's rule that a home visit needs a check-in first.
create or replace function app_private.therapist_complete_visit(p_role text, p_appointment_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_visit public.appointments%rowtype;
  v_fee numeric;
begin
  if p_role not in ('clinical_therapist', 'visiting_therapist') then raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  v_workspace := app_private.require_role(p_role, 'visits.complete');
  select * into v_visit from public.appointments a
  where a.id = p_appointment_id and a.workspace_id = v_workspace and a.therapist_id = auth.uid()
    and app_private.therapist_role_for(a.visit_type) = p_role for update;
  if not found then raise exception 'This visit is not assigned to you.' using errcode = '42501'; end if;
  if v_visit.status not in ('requested', 'confirmed') then raise exception 'This visit is already closed.' using errcode = '22023'; end if;
  if v_visit.scheduled_start > now() then raise exception 'You can complete this visit after its start time.' using errcode = '22023'; end if;
  if v_visit.visit_type = 'home' and app_private.role_allows(v_workspace, p_role, 'checkin.required')
     and not exists (select 1 from app_private.visit_check_in(v_visit)) then
    raise exception 'Check in at the patient''s home first. If you could not, ask the clinic owner to complete this visit.' using errcode = '22023';
  end if;
  select pt.default_session_fee into v_fee from public.patients pt where pt.id = v_visit.patient_id;
  insert into public.session_records (workspace_id, appointment_id, patient_id, therapist_id, session_date, session_charge, billing_status)
  values (v_workspace, v_visit.id, v_visit.patient_id, auth.uid(), v_visit.scheduled_start, v_fee, case when v_fee is null then 'unbilled' else 'billed' end);
  update public.appointments set status = 'completed', updated_at = now() where id = v_visit.id;
  return jsonb_build_object('session_number', (select count(*) from public.session_records s
    where s.patient_id = v_visit.patient_id and s.session_date <= v_visit.scheduled_start));
end;
$$;

-- ---------------------------------------------------------------------------
-- Owner: attendance and home visits of the team, kept as two separate lists
-- ---------------------------------------------------------------------------

create function app_private.team_activity(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(auth.uid());
begin
  return jsonb_build_object(
    'clinical_therapists', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name) order by p.full_name), '[]')
      from public.profiles p where p.workspace_id = v_workspace and (
        (p.is_active and exists (select 1 from public.staff_role_assignments r where r.user_id = p.id and r.role = 'clinical_therapist'))
        or exists (select 1 from public.staff_attendance s where s.user_id = p.id and s.workspace_id = v_workspace and s.time_in >= p_from and s.time_in < p_to))),
    'attendance', (select coalesce(jsonb_agg(app_private.attendance_json(s) order by s.time_in), '[]') from public.staff_attendance s
      where s.workspace_id = v_workspace and s.time_in >= p_from and s.time_in < p_to),
    'home_visits', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'patient_name', pt.full_name, 'therapist_id', a.therapist_id, 'therapist_name', t.full_name,
        'scheduled_start', a.scheduled_start, 'status', a.status,
        'completed_at', (select max(s.created_at) from public.session_records s where s.appointment_id = a.id),
        'check_in', case when c.id is not null then jsonb_build_object(
          'therapist_name', ct.full_name, 'checked_in_at', c.checked_in_at, 'gps_captured', c.gps_captured, 'location_problem', c.location_problem,
          'expires_at', c.evidence_expires_at, 'expired', c.evidence_expires_at <= now(),
          'photo_path', case when c.evidence_expires_at > now() then c.photo_path end,
          'latitude', case when c.evidence_expires_at > now() then c.latitude end,
          'longitude', case when c.evidence_expires_at > now() then c.longitude end,
          'accuracy_m', case when c.evidence_expires_at > now() then c.accuracy_m end) end
      ) order by a.scheduled_start), '[]')
      from public.appointments a
      join public.patients pt on pt.id = a.patient_id
      left join public.profiles t on t.id = a.therapist_id
      left join lateral (select x.* from public.visit_check_ins x where x.appointment_id = a.id order by x.checked_in_at desc limit 1) c on true
      left join public.profiles ct on ct.id = c.therapist_id
      where a.workspace_id = v_workspace and a.visit_type = 'home' and a.scheduled_start >= p_from and a.scheduled_start < p_to
        and (a.status <> 'cancelled' or c.id is not null)),
    -- Above zero only when the hourly clean-up has not worked for a day. The app then warns the owner.
    'evidence_overdue', (select count(*) from public.visit_check_ins c where c.workspace_id = v_workspace
      and c.evidence_deleted_at is null and c.evidence_expires_at < now() - interval '1 day')
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Clean-up. Runs from worker.js every hour with the secret key.
-- The files themselves can be removed only through the storage service, so this returns their names. A photo
-- counts as deleted only when the storage service no longer has it, so a failed run is repeated the next hour.
-- ---------------------------------------------------------------------------

create function public.purge_visit_evidence()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  update public.visit_check_ins set latitude = null, longitude = null, accuracy_m = null
  where evidence_expires_at <= now() and latitude is not null;
  with done as (
    update public.visit_check_ins c set photo_path = null, evidence_deleted_at = now()
    where c.evidence_expires_at <= now() and c.evidence_deleted_at is null
      and not exists (select 1 from storage.objects o where o.bucket_id = 'visit-check-ins' and o.name = c.photo_path)
    returning c.id, c.workspace_id, c.appointment_id
  )
  insert into public.workspace_audit_log (workspace_id, entity_type, entity_id, action, after_data)
  select d.workspace_id, 'visit_check_in', d.id, 'visit_evidence_deleted', jsonb_build_object('appointment_id', d.appointment_id) from done d;
  return (select coalesce(jsonb_agg(f.name), '[]') from (
    select o.name from storage.objects o left join public.visit_check_ins c on c.photo_path = o.name
    where o.bucket_id = 'visit-check-ins'
      -- Expired, or sent by a phone that never finished its check-in.
      and (c.evidence_expires_at <= now() or (c.id is null and o.created_at < now() - interval '1 day'))
    order by o.created_at limit 100) f);
end;
$$;

-- ---------------------------------------------------------------------------
-- What the app can call
-- ---------------------------------------------------------------------------

create function public.attendance_time_in() returns jsonb language sql set search_path = '' as $$ select app_private.attendance_time_in() $$;
create function public.attendance_time_out() returns jsonb language sql set search_path = '' as $$ select app_private.attendance_time_out() $$;
create function public.my_attendance(p_from timestamptz, p_to timestamptz) returns jsonb language sql stable set search_path = '' as $$
  select app_private.my_attendance(p_from, p_to) $$;
create function public.save_attendance(p_id uuid, p_user_id uuid, p_time_in timestamptz, p_time_out timestamptz, p_reason text) returns void language sql set search_path = '' as $$
  select app_private.save_attendance(p_id, p_user_id, p_time_in, p_time_out, p_reason) $$;
create function public.therapist_check_in(p_appointment_id uuid, p_photo_path text, p_latitude double precision default null,
  p_longitude double precision default null, p_accuracy double precision default null, p_location_problem text default null)
  returns jsonb language sql set search_path = '' as $$
  select app_private.therapist_check_in(p_appointment_id, p_photo_path, p_latitude, p_longitude, p_accuracy, p_location_problem) $$;
create function public.team_activity(p_from timestamptz, p_to timestamptz) returns jsonb language sql stable set search_path = '' as $$
  select app_private.team_activity(p_from, p_to) $$;

-- Close everything first (new functions are open by default), then open only what is needed.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, n.nspname, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.proname in (
      'clinic_day', 'visit_check_in', 'can_add_check_in_photo', 'can_view_check_in_photo', 'longest_shift', 'attendance_json',
      'attendance_time_in', 'attendance_time_out', 'my_attendance', 'save_attendance', 'therapist_check_in', 'team_activity', 'purge_visit_evidence')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname = 'purge_visit_evidence' then
      execute format('grant execute on function %s to service_role', f.sig);
    elsif f.proname in ('attendance_time_in', 'attendance_time_out', 'my_attendance', 'save_attendance', 'therapist_check_in', 'team_activity',
        'can_add_check_in_photo', 'can_view_check_in_photo') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end;
$$;
