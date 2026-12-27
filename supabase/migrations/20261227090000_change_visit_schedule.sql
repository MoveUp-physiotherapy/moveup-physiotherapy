-- Changing the weekly days of a patient replaces the coming visits of the old days. Before this, the old visits stayed
-- and the new ones were added beside them.
--
-- The app now saves a monthly schedule with one function, so the whole change happens or nothing happens. When visits
-- fall outside the new days, the function changes nothing and returns them, and the owner chooses which ones to cancel.
-- Visits that somebody changed by hand, visits with a check-in and visits before the first date of the schedule stay.
--
-- Adds one column and functions. No record changes and no existing function is replaced.
-- To undo: put the previous version of the app back. The rest can stay.

alter table public.appointments add column cancelled_by_schedule boolean not null default false;
comment on column public.appointments.cancelled_by_schedule is 'True when the visit was cancelled because the weekly days changed or ended. The patient did not miss it, and its date is free again.';

-- The coming visits of a schedule that nobody has begun.
create function app_private.coming_schedule_visits(p_schedule uuid, p_from date, p_zone text)
returns table (id uuid, starts timestamptz, ends timestamptz, day date) language sql stable security definer set search_path = '' as $$
  select a.id, a.scheduled_start, a.scheduled_end, (a.scheduled_start at time zone p_zone)::date
  from public.appointments a
  where a.visit_schedule_id = p_schedule and a.status in ('requested', 'confirmed') and a.scheduled_start > now()
    and a.visit_progress = 'scheduled' and (a.scheduled_start at time zone p_zone)::date >= p_from
    and not exists (select 1 from public.visit_check_ins c where c.appointment_id = a.id);
$$;

-- The visit loses its link to the schedule, so that the schedule can use the same day and time again.
create function app_private.cancel_schedule_visits(p_ids uuid[], p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  perform set_config('app.audit_reason', p_reason, true);
  update public.appointments set status = 'cancelled', status_reason = p_reason, cancellation_reason = p_reason,
    cancelled_by_schedule = true, visit_schedule_id = null, updated_at = now()
  where id = any (p_ids);
  get diagnostics v_count = row_count;
  perform set_config('app.audit_reason', '', true);
  return v_count;
end;
$$;

-- Makes the missing visits of one month. A leave day, or a day on which the patient already has a visit, is left out.
-- busy holds the days on which the therapist has another visit at that time.
create function app_private.fill_visit_schedule(p_schedule public.patient_visit_schedules, p_month date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_zone text := app_private.clinic_zone(p_schedule.workspace_id);
  v_day date;
  v_start timestamptz;
  v_rows integer;
  v_created integer := 0;
  v_busy date[] := '{}';
begin
  for v_day in
    select d::date from generate_series(date_trunc('month', p_month::timestamp), date_trunc('month', p_month::timestamp) + interval '1 month - 1 day', interval '1 day') d
    where extract(dow from d)::smallint = any (p_schedule.weekdays)
      and d::date >= greatest(p_schedule.starts_on, app_private.clinic_today(p_schedule.workspace_id))
      and not exists (select 1 from public.patient_leave_days l where l.patient_id = p_schedule.patient_id and l.leave_date = d::date)
      and not exists (select 1 from public.appointments a where a.patient_id = p_schedule.patient_id
        and (a.scheduled_start at time zone v_zone)::date = d::date and a.treatment_stop_id is null and not (a.cancelled_by_schedule and a.status = 'cancelled'))
  loop
    v_start := (v_day + p_schedule.visit_time) at time zone v_zone;
    continue when v_start <= now();
    begin
      insert into public.appointments (workspace_id, visit_schedule_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_type, visit_address, service_type, status)
      values (p_schedule.workspace_id, p_schedule.id, p_schedule.patient_id, p_schedule.therapist_id, v_start, v_start + make_interval(mins => p_schedule.duration_minutes),
        p_schedule.visit_type, p_schedule.visit_address, p_schedule.service_type, 'confirmed')
      on conflict (visit_schedule_id, scheduled_start) do nothing;
      get diagnostics v_rows = row_count;
      v_created := v_created + v_rows;
    exception when exclusion_violation then v_busy := v_busy || v_day;
    end;
  end loop;
  return jsonb_build_object('created', v_created, 'busy', to_jsonb(v_busy));
end;
$$;

-- With p_cancel null, visits outside the new days are returned in "ask" and nothing is saved. "removed" is true when
-- the day was one of the saved days until now; other visits were probably moved there by hand.
create function app_private.save_visit_schedule(p_patient_id uuid, p_schedule jsonb, p_month date, p_cancel uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_zone text := app_private.clinic_zone(v_workspace);
  v_today date := app_private.clinic_today(v_workspace);
  v_old public.patient_visit_schedules%rowtype;
  v_new public.patient_visit_schedules%rowtype;
  v_from date;
  v_off uuid[];
  v_months date[];
  v_month date;
  v_visit public.appointments%rowtype;
  v_now public.appointments%rowtype;
  v_length interval;
  v_by_hand boolean;
  v_fill jsonb;
  v_cancelled integer := 0;
  v_updated integer := 0;
  v_kept integer := 0;
  v_late integer := 0;
  v_created integer := 0;
  v_busy jsonb := '[]';
begin
  perform 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace for update;
  if not found then raise exception 'Choose a patient.' using errcode = '22023'; end if;

  v_new.weekdays := array(select distinct d::smallint from jsonb_array_elements_text(p_schedule -> 'weekdays') d order by 1);
  v_new.visit_time := (p_schedule ->> 'visit_time')::time;
  v_new.duration_minutes := (p_schedule ->> 'duration_minutes')::integer;
  v_new.therapist_id := (p_schedule ->> 'therapist_id')::uuid;
  v_new.service_type := trim(p_schedule ->> 'service_type');
  v_new.visit_type := p_schedule ->> 'visit_type';
  v_new.visit_address := trim(p_schedule ->> 'visit_address');
  v_new.starts_on := (p_schedule ->> 'starts_on')::date;
  if cardinality(v_new.weekdays) = 0 or not v_new.weekdays <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[] then
    raise exception 'Choose at least one weekday.' using errcode = '22023'; end if;
  if v_new.visit_time is null or v_new.therapist_id is null or coalesce(v_new.service_type, '') = '' then
    raise exception 'Complete the time, therapist and treatment.' using errcode = '22023'; end if;
  if v_new.duration_minutes is null or v_new.duration_minutes not between 15 and 240 then raise exception 'Choose a duration of 15 to 240 minutes.' using errcode = '22023'; end if;
  if v_new.visit_type is null or v_new.visit_type not in ('home', 'clinic') then raise exception 'Choose home or clinic.' using errcode = '22023'; end if;
  if coalesce(v_new.visit_address, '') = '' then raise exception 'Enter the visit address.' using errcode = '22023'; end if;
  if v_new.starts_on is null then raise exception 'Choose the first appointment date.' using errcode = '22023'; end if;
  if p_month is null or p_month < date_trunc('month', v_today::timestamp) then raise exception 'Choose the current month or a future month.' using errcode = '22023'; end if;

  select s.* into v_old from public.patient_visit_schedules s where s.patient_id = p_patient_id for update;
  v_from := greatest(v_new.starts_on, v_today);
  v_off := array(select v.id from app_private.coming_schedule_visits(v_old.id, v_from, v_zone) v where extract(dow from v.day)::smallint <> all (v_new.weekdays));
  if p_cancel is null and cardinality(v_off) > 0 then
    return jsonb_build_object('ask', (select jsonb_agg(jsonb_build_object('id', a.id, 'start', a.scheduled_start,
        'removed', extract(dow from a.scheduled_start at time zone v_zone)::smallint = any (v_old.weekdays)) order by a.scheduled_start)
      from public.appointments a where a.id = any (v_off)));
  end if;

  -- Every month that already has visits gets the new days too, not only the chosen month.
  v_months := array(select date_trunc('month', p_month::timestamp)::date union
    select date_trunc('month', v.day::timestamp)::date from app_private.coming_schedule_visits(v_old.id, v_from, v_zone) v order by 1);
  if cardinality(v_off) > 0 then
    v_cancelled := app_private.cancel_schedule_visits(array(select unnest(v_off) intersect select unnest(p_cancel)), 'Weekly visit days changed');
  end if;

  insert into public.patient_visit_schedules (workspace_id, patient_id, therapist_id, weekdays, visit_time, duration_minutes, service_type, visit_address, starts_on, visit_type, is_active, created_by)
  values (v_workspace, p_patient_id, v_new.therapist_id, v_new.weekdays, v_new.visit_time, v_new.duration_minutes, v_new.service_type, v_new.visit_address, v_new.starts_on, v_new.visit_type, true, auth.uid())
  on conflict (patient_id) do update set therapist_id = excluded.therapist_id, weekdays = excluded.weekdays, visit_time = excluded.visit_time,
    duration_minutes = excluded.duration_minutes, service_type = excluded.service_type, visit_address = excluded.visit_address,
    starts_on = excluded.starts_on, visit_type = excluded.visit_type, is_active = true, updated_at = now()
  returning * into v_new;

  -- The visits that stay follow the new time, therapist, place and treatment, unless somebody gave that visit its own.
  for v_visit in select a.* from app_private.coming_schedule_visits(v_old.id, v_from, v_zone) v join public.appointments a on a.id = v.id
    where extract(dow from v.day)::smallint = any (v_new.weekdays) order by a.scheduled_start
  loop
    v_now := v_visit;
    v_by_hand := false;
    v_length := v_visit.scheduled_end - v_visit.scheduled_start;
    if v_new.duration_minutes <> v_old.duration_minutes then
      if v_length = make_interval(mins => v_old.duration_minutes) then v_length := make_interval(mins => v_new.duration_minutes); else v_by_hand := true; end if;
    end if;
    if v_new.visit_time <> v_old.visit_time then
      if (v_visit.scheduled_start at time zone v_zone)::time <> v_old.visit_time then v_by_hand := true;
      else
        v_now.scheduled_start := ((v_visit.scheduled_start at time zone v_zone)::date + v_new.visit_time) at time zone v_zone;
        if v_now.scheduled_start <= now() then v_now.scheduled_start := v_visit.scheduled_start; v_late := v_late + 1; end if;
      end if;
    end if;
    v_now.scheduled_end := v_now.scheduled_start + v_length;
    if v_new.therapist_id is distinct from v_old.therapist_id then
      if v_visit.therapist_id is not distinct from v_old.therapist_id then v_now.therapist_id := v_new.therapist_id; else v_by_hand := true; end if;
    end if;
    if (v_new.visit_type, v_new.visit_address) <> (v_old.visit_type, v_old.visit_address) then
      if (v_visit.visit_type, v_visit.visit_address) = (v_old.visit_type, v_old.visit_address) then
        v_now.visit_type := v_new.visit_type; v_now.visit_address := v_new.visit_address;
      else v_by_hand := true; end if;
    end if;
    if v_new.service_type <> v_old.service_type then
      if v_visit.service_type = v_old.service_type then v_now.service_type := v_new.service_type; else v_by_hand := true; end if;
    end if;
    if v_now is distinct from v_visit then
      begin
        update public.appointments set scheduled_start = v_now.scheduled_start, scheduled_end = v_now.scheduled_end, therapist_id = v_now.therapist_id,
          visit_type = v_now.visit_type, visit_address = v_now.visit_address, service_type = v_now.service_type, updated_at = now()
        where id = v_visit.id;
        v_updated := v_updated + 1;
      exception
        when exclusion_violation or unique_violation then
          v_busy := v_busy || to_jsonb((v_visit.scheduled_start at time zone v_zone)::date);
          v_by_hand := false;
        -- The therapist that was chosen by hand does not do this kind of visit.
        when check_violation then v_by_hand := true;
      end;
    end if;
    if v_by_hand then v_kept := v_kept + 1; end if;
  end loop;

  foreach v_month in array v_months loop
    v_fill := app_private.fill_visit_schedule(v_new, v_month);
    v_created := v_created + (v_fill ->> 'created')::integer;
    v_busy := v_busy || (v_fill -> 'busy');
  end loop;
  v_fill := jsonb_build_object('cancelled', v_cancelled, 'updated', v_updated, 'by_hand', v_kept, 'late', v_late, 'created', v_created,
    'busy', (select coalesce(jsonb_agg(distinct b order by b), '[]') from jsonb_array_elements(v_busy) b));
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'patients', p_patient_id, 'visit_schedule_saved',
    v_fill || jsonb_build_object('weekdays_before', v_old.weekdays, 'weekdays', v_new.weekdays));
  return v_fill;
end;
$$;

-- Ends the weekly visits. With p_cancel null the coming visits are returned in "ask" and nothing is saved.
create function app_private.stop_visit_schedule(p_patient_id uuid, p_cancel uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_zone text := app_private.clinic_zone(v_workspace);
  v_today date := app_private.clinic_today(v_workspace);
  v_schedule uuid;
  v_cancelled integer;
begin
  perform 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace for update;
  if not found then raise exception 'Choose a patient.' using errcode = '22023'; end if;
  select s.id into v_schedule from public.patient_visit_schedules s where s.patient_id = p_patient_id and s.is_active for update;
  if not found then raise exception 'This patient has no weekly visits now. Refresh the page.' using errcode = 'P0002'; end if;
  if p_cancel is null then
    return jsonb_build_object('ask', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'start', v.starts, 'removed', true) order by v.starts), '[]')
      from app_private.coming_schedule_visits(v_schedule, v_today, v_zone) v));
  end if;
  v_cancelled := app_private.cancel_schedule_visits(array(select v.id from app_private.coming_schedule_visits(v_schedule, v_today, v_zone) v where v.id = any (p_cancel)), 'Weekly visits stopped');
  update public.patient_visit_schedules set is_active = false, updated_at = now() where id = v_schedule;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'patients', p_patient_id, 'visit_schedule_stopped', jsonb_build_object('cancelled', v_cancelled));
  return jsonb_build_object('cancelled', v_cancelled);
end;
$$;

-- Fills one month for every patient with weekly visits. A problem with one patient does not stop the others.
create function app_private.fill_visit_schedules(p_month date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_schedule public.patient_visit_schedules%rowtype;
  v_name text;
  v_fill jsonb;
  v_created integer := 0;
  v_patients integer := 0;
  v_problems jsonb := '[]';
begin
  if p_month is null or p_month < date_trunc('month', app_private.clinic_today(v_workspace)::timestamp) then
    raise exception 'Choose the current month or a future month.' using errcode = '22023'; end if;
  for v_schedule in select s.* from public.patient_visit_schedules s where s.workspace_id = v_workspace and s.is_active order by s.created_at for update loop
    v_patients := v_patients + 1;
    select pt.full_name into v_name from public.patients pt where pt.id = v_schedule.patient_id;
    begin
      v_fill := app_private.fill_visit_schedule(v_schedule, p_month);
      v_created := v_created + (v_fill ->> 'created')::integer;
      if v_fill -> 'busy' <> '[]' then v_problems := v_problems || jsonb_build_object('name', v_name, 'busy', v_fill -> 'busy'); end if;
    exception when check_violation then v_problems := v_problems || jsonb_build_object('name', v_name, 'message', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('created', v_created, 'patients', v_patients, 'problems', v_problems);
end;
$$;

create function public.save_visit_schedule(p_patient_id uuid, p_schedule jsonb, p_month date, p_cancel uuid[] default null) returns jsonb language sql set search_path = '' as $$
  select app_private.save_visit_schedule(p_patient_id, p_schedule, p_month, p_cancel) $$;
create function public.stop_visit_schedule(p_patient_id uuid, p_cancel uuid[] default null) returns jsonb language sql set search_path = '' as $$
  select app_private.stop_visit_schedule(p_patient_id, p_cancel) $$;
create function public.fill_visit_schedules(p_month date) returns jsonb language sql set search_path = '' as $$ select app_private.fill_visit_schedules(p_month) $$;

revoke all on function app_private.coming_schedule_visits(uuid, date, text), app_private.cancel_schedule_visits(uuid[], text),
  app_private.fill_visit_schedule(public.patient_visit_schedules, date) from public, anon, authenticated, service_role;
revoke all on function app_private.save_visit_schedule(uuid, jsonb, date, uuid[]), app_private.stop_visit_schedule(uuid, uuid[]), app_private.fill_visit_schedules(date),
  public.save_visit_schedule(uuid, jsonb, date, uuid[]), public.stop_visit_schedule(uuid, uuid[]), public.fill_visit_schedules(date) from public, anon, service_role;
grant execute on function app_private.save_visit_schedule(uuid, jsonb, date, uuid[]), app_private.stop_visit_schedule(uuid, uuid[]), app_private.fill_visit_schedules(date),
  public.save_visit_schedule(uuid, jsonb, date, uuid[]), public.stop_visit_schedule(uuid, uuid[]), public.fill_visit_schedules(date) to authenticated;
