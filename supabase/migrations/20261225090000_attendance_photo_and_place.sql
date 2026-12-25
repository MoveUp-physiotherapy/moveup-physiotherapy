-- Live photo and location for attendance, and firmer location rules for the home check-in.
-- Needs 20261224090000_attendance_and_check_ins and 20261224130000_clinic_analytics first.
--
--   * Time In takes a live photo and the location. Time Out takes the location only.
--   * Both therapist roles can record attendance. The owner can switch it off for either role.
--   * The location is read only at the press. Nobody is followed during the day.
--   * The therapist can check out when leaving a home: time and location, no photo. The owner sees the time spent there.
--   * If the phone gives no location, a typed reason is needed. The owner sees the reason.
--   * The owner can save the place of one check-in as the patient's home. Check-ins far from it get a mark, but are
--     never blocked. No address is sent to a map service.
--   * Attendance photos and places follow the same 30-day rule and the same hourly clean-up as home check-ins.
--
-- Safe for existing records: it adds tables, columns and functions, and changes no existing row. An app page opened
-- before this change must be refreshed once before Time In, or before a check-in without a location.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- The kind of work the shift was for. Older shifts were all at the clinic.
alter table public.staff_attendance add column role text not null default 'clinical_therapist'
  constraint staff_attendance_role_check check (role in ('clinical_therapist', 'visiting_therapist'));

alter table public.visit_check_ins add column location_reason text
  constraint visit_check_ins_location_reason_check check (length(location_reason) between 3 and 200);

-- Leaving the patient's home. The place is evidence and goes away together with the check-in photo.
alter table public.visit_check_ins
  add column checked_out_at timestamptz,
  add column out_gps_captured boolean,
  add column out_location_problem text check (out_location_problem in ('denied', 'unavailable', 'timeout', 'unsupported')),
  add column out_location_reason text check (length(out_location_reason) between 3 and 200),
  add column out_latitude double precision check (out_latitude between -90 and 90),
  add column out_longitude double precision check (out_longitude between -180 and 180),
  add column out_accuracy_m double precision check (out_accuracy_m >= 0),
  add constraint visit_check_ins_out_check check ((checked_out_at is null) = (out_gps_captured is null) and checked_out_at >= checked_in_at),
  add constraint visit_check_ins_out_location_check check ((out_latitude is null) = (out_longitude is null) and (out_latitude is null or out_gps_captured));

-- Photo and place of a Time In or Time Out. Hours that the owner enters by hand have none.
create table public.attendance_marks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  attendance_id uuid not null references public.staff_attendance(id) on delete cascade,
  kind text not null check (kind in ('in', 'out')),
  marked_at timestamptz not null default now(),
  gps_captured boolean not null,
  location_problem text check (location_problem in ('denied', 'unavailable', 'timeout', 'unsupported')),
  location_reason text check (length(location_reason) between 3 and 200),
  -- Evidence. These four are cleared after evidence_expires_at.
  photo_path text unique,
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  accuracy_m double precision check (accuracy_m >= 0),
  evidence_expires_at timestamptz not null,
  evidence_deleted_at timestamptz,
  constraint attendance_marks_one_of_each unique (attendance_id, kind),
  constraint attendance_marks_location_check check ((latitude is null) = (longitude is null)),
  constraint attendance_marks_gps_check check (latitude is null or gps_captured)
);
create index attendance_marks_workspace_idx on public.attendance_marks (workspace_id);
create index attendance_marks_expiry_idx on public.attendance_marks (evidence_expires_at) where evidence_deleted_at is null;

-- The patient's home on the map, saved by the owner. It is part of the address, so it stays with the patient.
-- It counts only for visits to the same written address.
create table public.patient_home_points (
  patient_id uuid primary key references public.patients(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  address text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  saved_by uuid references auth.users(id) on delete set null,
  saved_at timestamptz not null default now()
);
create index patient_home_points_workspace_idx on public.patient_home_points (workspace_id);

alter table public.attendance_marks enable row level security;
alter table public.patient_home_points enable row level security;
revoke all on public.attendance_marks, public.patient_home_points from anon, authenticated;

insert into app_private.role_permission_catalogue (role, permission, label, description, default_allowed, sort_order) values
  ('visiting_therapist', 'attendance.record', 'Time In and Time Out', 'Record their own working hours with a photo and location, and see their own history.', true, 5);
update app_private.role_permission_catalogue set description = 'Record their own working hours with a photo and location, and see their own history.'
where role = 'clinical_therapist' and permission = 'attendance.record';

-- ---------------------------------------------------------------------------
-- Location
-- ---------------------------------------------------------------------------

-- Returns the reason to store: nothing when there is a location, otherwise what the person wrote.
create function app_private.location_reason(p_has_place boolean, p_reason text)
returns text language plpgsql immutable set search_path = '' as $$
declare v_reason text := trim(coalesce(p_reason, ''));
begin
  if p_has_place then return null; end if;
  if length(v_reason) not between 3 and 200 then
    raise exception 'Write why the location is missing. If you do not see a box for it, refresh the app.' using errcode = '22023';
  end if;
  return v_reason;
end;
$$;

-- Straight distance on the ground, by the haversine formula.
create function app_private.metres_between(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
returns double precision language sql immutable set search_path = '' as $$
  select 2 * 6371000 * asin(least(1, sqrt(power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2))));
$$;

-- A check-in farther than this from the saved home gets a mark, after the phone's own error is taken off.
create function app_private.far_from_home_metres() returns double precision language sql immutable set search_path = '' as $$ select 200::double precision $$;

-- Metres from the saved home. Empty when there is no saved home for this address or no place left to compare.
create function app_private.metres_from_home(p_check public.visit_check_ins)
returns double precision language sql stable security definer set search_path = '' as $$
  select app_private.metres_between(h.latitude, h.longitude, p_check.latitude, p_check.longitude)
  from public.appointments a join public.patient_home_points h on h.patient_id = a.patient_id and h.workspace_id = a.workspace_id
  where a.id = p_check.appointment_id and p_check.latitude is not null
    and lower(trim(h.address)) = lower(trim(coalesce(a.visit_address, '')));
$$;
create function app_private.is_far_from_home(p_check public.visit_check_ins)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(app_private.metres_from_home(p_check) - coalesce(p_check.accuracy_m, 0) > app_private.far_from_home_metres(), false);
$$;

create function app_private.save_patient_home(p_check_in_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_check public.visit_check_ins%rowtype;
  v_visit public.appointments%rowtype;
begin
  select * into v_check from public.visit_check_ins c where c.id = p_check_in_id and c.workspace_id = v_workspace;
  if not found then raise exception 'This check-in was not found.' using errcode = 'P0002'; end if;
  if v_check.latitude is null or v_check.evidence_expires_at <= now() then raise exception 'This check-in has no location.' using errcode = '22023'; end if;
  select * into v_visit from public.appointments a where a.id = v_check.appointment_id;
  insert into public.patient_home_points (patient_id, workspace_id, address, latitude, longitude, saved_by)
  values (v_visit.patient_id, v_workspace, coalesce(v_visit.visit_address, ''), v_check.latitude, v_check.longitude, auth.uid())
  on conflict (patient_id) do update set address = excluded.address, latitude = excluded.latitude, longitude = excluded.longitude,
    saved_by = excluded.saved_by, saved_at = now();
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'patient', v_visit.patient_id, 'patient_home_saved', jsonb_build_object('check_in_id', v_check.id));
end;
$$;

-- ---------------------------------------------------------------------------
-- Photo storage: the same private place as before
-- ---------------------------------------------------------------------------

-- The clinic of the signed-in therapist, if the owner allows attendance for at least one of their roles.
create function app_private.require_attendance()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_role text;
begin
  select r.role into v_role from public.staff_role_assignments r
  where r.user_id = auth.uid() and r.role in ('clinical_therapist', 'visiting_therapist')
  order by app_private.role_allows(r.workspace_id, r.role, 'attendance.record') desc limit 1;
  return app_private.require_role(coalesce(v_role, 'clinical_therapist'), 'attendance.record');
end;
$$;

-- Attendance photos are named attendance/<user id>/<random id>.jpg. Only that person can add one, while not timed in.
create function app_private.can_add_attendance_photo(p_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if p_name !~ '^attendance/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$'
     or split_part(p_name, '/', 2) is distinct from auth.uid()::text then return false; end if;
  perform app_private.require_attendance();
  return not exists (select 1 from public.staff_attendance s where s.user_id = auth.uid() and s.time_out is null
      and not s.missed_time_out and s.time_in >= now() - app_private.longest_shift())
    -- Leaves room for failed tries, but nobody can fill the storage.
    and (select count(*) from storage.objects o where o.bucket_id = 'visit-check-ins'
      and o.name like 'attendance/' || auth.uid() || '/%' and o.created_at > now() - interval '1 day') < 10;
end;
$$;
create policy attendance_photos_add on storage.objects for insert to authenticated
  with check (bucket_id = 'visit-check-ins' and app_private.can_add_attendance_photo(name));

create or replace function app_private.can_view_check_in_photo(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.visit_check_ins c where c.photo_path = p_name and c.evidence_expires_at > now()
      and app_private.is_workspace_owner(auth.uid(), c.workspace_id))
    or exists (select 1 from public.attendance_marks m where m.photo_path = p_name and m.evidence_expires_at > now()
      and app_private.is_workspace_owner(auth.uid(), m.workspace_id));
$$;

-- ---------------------------------------------------------------------------
-- Attendance
-- ---------------------------------------------------------------------------

-- What the therapist sees. The owner gets the photo and place on top of this in team_activity.
create or replace function app_private.attendance_json(s public.staff_attendance)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'user_id', s.user_id, 'role', s.role, 'time_in', s.time_in, 'time_out', s.time_out,
    'state', case when s.time_out is not null then 'closed'
                  when s.missed_time_out or s.time_in < now() - app_private.longest_shift() then 'missed' else 'open' end,
    'corrected', s.correction_reason is not null, 'correction_reason', s.correction_reason,
    -- true, false, or empty when there was no Time In or Time Out press.
    'in_gps', (select m.gps_captured from public.attendance_marks m where m.attendance_id = s.id and m.kind = 'in'),
    'out_gps', (select m.gps_captured from public.attendance_marks m where m.attendance_id = s.id and m.kind = 'out'));
$$;

create function app_private.add_attendance_mark(p_shift public.staff_attendance, p_kind text, p_photo_path text,
  p_latitude double precision, p_longitude double precision, p_accuracy double precision, p_location_problem text, p_location_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_gps boolean := p_latitude is not null and p_longitude is not null;
begin
  insert into public.attendance_marks (workspace_id, attendance_id, kind, photo_path, gps_captured, latitude, longitude, accuracy_m,
    location_problem, location_reason, evidence_expires_at)
  values (p_shift.workspace_id, p_shift.id, p_kind, p_photo_path, v_gps,
    case when v_gps then p_latitude end, case when v_gps then p_longitude end, case when v_gps then p_accuracy end,
    case when not v_gps then coalesce(p_location_problem, 'unavailable') end, app_private.location_reason(v_gps, p_location_reason),
    now() + make_interval(days => coalesce((select s.visit_evidence_days from public.clinic_settings s where s.workspace_id = p_shift.workspace_id), 30)));
end;
$$;

drop function public.attendance_time_in();
drop function app_private.attendance_time_in();
create function app_private.attendance_time_in(p_role text, p_photo_path text, p_latitude double precision, p_longitude double precision,
  p_accuracy double precision, p_location_problem text, p_location_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_row public.staff_attendance%rowtype;
begin
  if p_role is null or p_role not in ('clinical_therapist', 'visiting_therapist') then raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  v_workspace := app_private.require_role(p_role, 'attendance.record');
  if p_photo_path is null then raise exception 'Time In now needs a live photo. Refresh the app and try again.' using errcode = '22023'; end if;
  if split_part(p_photo_path, '/', 1) <> 'attendance' or split_part(p_photo_path, '/', 2) <> auth.uid()::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'visit-check-ins' and o.name = p_photo_path)
     or exists (select 1 from public.attendance_marks m where m.photo_path = p_photo_path) then
    raise exception 'The photo did not arrive. Please send it again.' using errcode = '22023';
  end if;
  update public.staff_attendance s set missed_time_out = true
  where s.user_id = auth.uid() and s.time_out is null and not s.missed_time_out and s.time_in < now() - app_private.longest_shift();
  begin
    insert into public.staff_attendance (workspace_id, user_id, role) values (v_workspace, auth.uid(), p_role) returning * into v_row;
  exception when unique_violation then
    raise exception 'You have already pressed Time In.' using errcode = '22023';
  end;
  perform app_private.add_attendance_mark(v_row, 'in', p_photo_path, p_latitude, p_longitude, p_accuracy, p_location_problem, p_location_reason);
  return app_private.attendance_json(v_row);
end;
$$;

drop function public.attendance_time_out();
drop function app_private.attendance_time_out();
create function app_private.attendance_time_out(p_latitude double precision, p_longitude double precision, p_accuracy double precision,
  p_location_problem text, p_location_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_row public.staff_attendance%rowtype;
begin
  perform app_private.require_attendance();
  update public.staff_attendance s set time_out = now()
  where s.user_id = auth.uid() and s.time_out is null and not s.missed_time_out and s.time_in >= now() - app_private.longest_shift()
  returning * into v_row;
  if not found then raise exception 'There is no open Time In. If you forgot it, ask the clinic owner to add the hours.' using errcode = '22023'; end if;
  perform app_private.add_attendance_mark(v_row, 'out', null, p_latitude, p_longitude, p_accuracy, p_location_problem, p_location_reason);
  return app_private.attendance_json(v_row);
end;
$$;

create or replace function app_private.my_attendance(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_attendance();
begin
  return (select coalesce(jsonb_agg(app_private.attendance_json(s) order by s.time_in desc), '[]') from public.staff_attendance s
    where s.workspace_id = v_workspace and s.user_id = auth.uid() and s.time_in >= p_from and s.time_in < p_to);
end;
$$;

-- Same as in 20261224090000_attendance_and_check_ins, but for both therapist roles.
create or replace function app_private.save_attendance(p_id uuid, p_user_id uuid, p_time_in timestamptz, p_time_out timestamptz, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_reason text := trim(coalesce(p_reason, ''));
  v_old public.staff_attendance%rowtype;
  v_id uuid := p_id;
  v_user uuid := p_user_id;
  v_role text;
begin
  if p_time_in is null or p_time_out is null or p_time_out <= p_time_in then raise exception 'Time Out must be after Time In.' using errcode = '22023'; end if;
  if p_time_out > now() then raise exception 'The time cannot be in the future.' using errcode = '22023'; end if;
  if p_time_out - p_time_in > app_private.longest_shift() then raise exception 'One shift cannot be longer than 14 hours.' using errcode = '22023'; end if;
  if length(v_reason) not between 3 and 300 then raise exception 'Enter the reason.' using errcode = '22023'; end if;
  if v_id is not null then
    select * into v_old from public.staff_attendance s where s.id = v_id and s.workspace_id = v_workspace for update;
    if not found then raise exception 'This record was not found.' using errcode = 'P0002'; end if;
    v_user := v_old.user_id;
  else
    -- A person with both roles gets clinic hours here.
    select min(r.role) into v_role from public.staff_role_assignments r
    where r.user_id = v_user and r.workspace_id = v_workspace and r.role in ('clinical_therapist', 'visiting_therapist');
    if v_role is null then raise exception 'Choose a therapist.' using errcode = '22023'; end if;
  end if;
  if exists (select 1 from public.staff_attendance s where s.user_id = v_user and s.id is distinct from v_id and not s.missed_time_out
             and s.time_in < p_time_out and coalesce(s.time_out, now()) > p_time_in) then
    raise exception 'These hours overlap with another shift of the same person.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.staff_attendance (workspace_id, user_id, role, time_in, time_out, corrected_by, correction_reason)
    values (v_workspace, v_user, v_role, p_time_in, p_time_out, auth.uid(), v_reason) returning id into v_id;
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

-- Same as before, plus the reason for a missing location and the "far from home" words in the owner's message.
drop function public.therapist_check_in(uuid, text, double precision, double precision, double precision, text);
drop function app_private.therapist_check_in(uuid, text, double precision, double precision, double precision, text);
create function app_private.therapist_check_in(p_appointment_id uuid, p_photo_path text,
  p_latitude double precision, p_longitude double precision, p_accuracy double precision, p_location_problem text, p_location_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_role('visiting_therapist');
  v_visit public.appointments%rowtype;
  v_check public.visit_check_ins%rowtype;
  v_gps boolean := p_latitude is not null and p_longitude is not null;
  v_far boolean;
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

  insert into public.visit_check_ins (workspace_id, appointment_id, therapist_id, photo_path, gps_captured, latitude, longitude, accuracy_m, location_problem, location_reason, evidence_expires_at)
  values (v_workspace, v_visit.id, auth.uid(), p_photo_path, v_gps,
    case when v_gps then p_latitude end, case when v_gps then p_longitude end, case when v_gps then p_accuracy end,
    case when not v_gps then coalesce(p_location_problem, 'unavailable') end, app_private.location_reason(v_gps, p_location_reason),
    now() + make_interval(days => coalesce((select s.visit_evidence_days from public.clinic_settings s where s.workspace_id = v_workspace), 30)))
  returning * into v_check;
  v_far := app_private.is_far_from_home(v_check);
  update public.appointments set visit_progress = 'started', started_at = now(), visit_progress_updated_at = now(), updated_at = now() where id = v_visit.id;

  select p.full_name || ' has reached ' || pt.full_name || '''s home. Checked in at '
    || to_char(now() at time zone coalesce((select s.timezone from public.clinic_settings s where s.workspace_id = v_workspace), 'Asia/Kolkata'), 'FMHH12:MI am, FMDD Mon')
    || case when v_far then ', far from the saved home.' when v_gps then '.' else '. No location. Reason: ' || v_check.location_reason end
  into v_message from public.profiles p, public.patients pt where p.id = auth.uid() and pt.id = v_visit.patient_id;
  insert into public.notifications (workspace_id, user_id, title, message, notification_type, entity_id)
  select v_workspace, p.id, 'Home visit check-in', v_message, 'visit_check_in', v_visit.id
  from public.profiles p where p.workspace_id = v_workspace and p.id <> auth.uid() and app_private.is_workspace_owner(p.id, v_workspace);
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'visit_check_in', v_check.id, 'visit_checked_in',
    jsonb_build_object('appointment_id', v_visit.id, 'gps_captured', v_gps));
  return jsonb_build_object('checked_in_at', v_check.checked_in_at, 'gps_captured', v_gps);
end;
$$;

-- Leaving the home. It does not complete the visit, and a visit can be completed without it.
create function app_private.therapist_check_out(p_appointment_id uuid, p_latitude double precision, p_longitude double precision,
  p_accuracy double precision, p_location_problem text, p_location_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_role('visiting_therapist');
  v_check public.visit_check_ins%rowtype;
  v_gps boolean := p_latitude is not null and p_longitude is not null;
begin
  select * into v_check from public.visit_check_ins c
  where c.appointment_id = p_appointment_id and c.workspace_id = v_workspace and c.therapist_id = auth.uid()
  order by c.checked_in_at desc limit 1 for update;
  if not found then raise exception 'Check in at this visit first.' using errcode = '22023'; end if;
  if v_check.checked_out_at is not null then raise exception 'You have already checked out of this visit.' using errcode = '22023'; end if;
  if v_check.checked_in_at < now() - app_private.longest_shift() then raise exception 'It is too late to check out of this visit.' using errcode = '22023'; end if;
  update public.visit_check_ins set checked_out_at = now(), out_gps_captured = v_gps,
    out_latitude = case when v_gps then p_latitude end, out_longitude = case when v_gps then p_longitude end, out_accuracy_m = case when v_gps then p_accuracy end,
    out_location_problem = case when not v_gps then coalesce(p_location_problem, 'unavailable') end,
    out_location_reason = app_private.location_reason(v_gps, p_location_reason)
  where id = v_check.id returning * into v_check;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'visit_check_in', v_check.id, 'visit_checked_out',
    jsonb_build_object('appointment_id', p_appointment_id, 'gps_captured', v_gps));
  return jsonb_build_object('checked_out_at', v_check.checked_out_at, 'gps_captured', v_gps);
end;
$$;

-- The therapist's own check-outs in a period, as { visit id: time }.
create function app_private.my_check_outs(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_role('visiting_therapist');
begin
  return (select coalesce(jsonb_object_agg(c.appointment_id, c.checked_out_at order by c.checked_in_at), '{}')
    from public.visit_check_ins c join public.appointments a on a.id = c.appointment_id
    where c.workspace_id = v_workspace and c.therapist_id = auth.uid() and c.checked_out_at is not null
      and a.scheduled_start >= p_from and a.scheduled_start < p_to);
end;
$$;

-- ---------------------------------------------------------------------------
-- Owner
-- ---------------------------------------------------------------------------

create function app_private.attendance_marks_json(p_attendance uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(m.kind, jsonb_build_object('marked_at', m.marked_at, 'gps_captured', m.gps_captured,
    'location_problem', m.location_problem, 'location_reason', m.location_reason, 'expires_at', m.evidence_expires_at, 'expired', m.evidence_expires_at <= now(),
    'photo_path', case when m.evidence_expires_at > now() then m.photo_path end,
    'latitude', case when m.evidence_expires_at > now() then m.latitude end,
    'longitude', case when m.evidence_expires_at > now() then m.longitude end,
    'accuracy_m', case when m.evidence_expires_at > now() then m.accuracy_m end)), '{}')
  from public.attendance_marks m where m.attendance_id = p_attendance;
$$;

-- Same as before, plus both therapist roles, attendance photos and places, the reason, and the distance from home.
create or replace function app_private.team_activity(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_people jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name) order by p.full_name), '[]') into v_people
  from public.profiles p where p.workspace_id = v_workspace and (
    (p.is_active and exists (select 1 from public.staff_role_assignments r where r.user_id = p.id and r.role in ('clinical_therapist', 'visiting_therapist')))
    or exists (select 1 from public.staff_attendance s where s.user_id = p.id and s.workspace_id = v_workspace and s.time_in >= p_from and s.time_in < p_to));
  return jsonb_build_object(
    'people', v_people,
    -- The name of the list before this change. An app page that is still open from then reads it.
    'clinical_therapists', v_people,
    'attendance', (select coalesce(jsonb_agg(app_private.attendance_json(s) || jsonb_build_object('marks', app_private.attendance_marks_json(s.id)) order by s.time_in), '[]') from public.staff_attendance s
      where s.workspace_id = v_workspace and s.time_in >= p_from and s.time_in < p_to),
    'home_visits', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'patient_name', pt.full_name, 'therapist_id', a.therapist_id, 'therapist_name', t.full_name,
        'scheduled_start', a.scheduled_start, 'status', a.status,
        'completed_at', (select max(s.created_at) from public.session_records s where s.appointment_id = a.id),
        'check_in', case when c.id is not null then jsonb_build_object(
          'id', c.id, 'therapist_name', ct.full_name, 'checked_in_at', c.checked_in_at, 'gps_captured', c.gps_captured, 'location_problem', c.location_problem, 'location_reason', c.location_reason,
          'expires_at', c.evidence_expires_at, 'expired', c.evidence_expires_at <= now(),
          'photo_path', case when c.evidence_expires_at > now() then c.photo_path end,
          'latitude', case when c.evidence_expires_at > now() then c.latitude end,
          'longitude', case when c.evidence_expires_at > now() then c.longitude end,
          'accuracy_m', case when c.evidence_expires_at > now() then c.accuracy_m end,
          -- Distance from the saved home. It disappears together with the place it was measured from.
          'metres_from_home', case when c.evidence_expires_at > now() then round(app_private.metres_from_home(c)) end,
          'check_out', case when c.checked_out_at is not null then jsonb_build_object('marked_at', c.checked_out_at, 'gps_captured', c.out_gps_captured,
            'location_problem', c.out_location_problem, 'location_reason', c.out_location_reason,
            'latitude', case when c.evidence_expires_at > now() then c.out_latitude end,
            'longitude', case when c.evidence_expires_at > now() then c.out_longitude end,
            'accuracy_m', case when c.evidence_expires_at > now() then c.out_accuracy_m end) end,
          'far_from_home', c.evidence_expires_at > now() and app_private.is_far_from_home(c)) end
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
      + (select count(*) from public.attendance_marks m where m.workspace_id = v_workspace
        and m.evidence_deleted_at is null and m.evidence_expires_at < now() - interval '1 day')
  );
end;
$$;

-- Same as in 20261224130000_clinic_analytics, but counts only clinic shifts as clinic time.
create or replace function app_private.team_workload(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_zone text := app_private.clinic_zone(v_workspace);
  v_start timestamptz;
  v_end timestamptz;
begin
  perform app_private.check_period(p_from, p_to);
  v_start := p_from::timestamp at time zone v_zone;
  v_end := (p_to + 1)::timestamp at time zone v_zone;
  return (select coalesce(jsonb_agg(to_jsonb(w) order by w.place, w.name), '[]') from (
    select p.id, p.full_name as name, v.place, a.visits, a.completed, a.open, a.no_show, a.cancelled, a.patients, a.treatment_minutes,
      n.next_visits, n.next_minutes, c.clinic_minutes, c.missing_time_out,
      (select count(*) from public.patients pt where pt.assigned_therapist = p.id and pt.workspace_id = v_workspace) as assigned_patients
    from public.profiles p
    cross join unnest(array['clinic', 'home']) v(place)
    cross join lateral (
      select count(*) filter (where x.status in ('requested', 'confirmed', 'completed', 'no_show')) as visits,
        count(*) filter (where x.status = 'completed') as completed, count(*) filter (where x.status in ('requested', 'confirmed')) as open,
        count(*) filter (where x.status = 'no_show') as no_show, count(*) filter (where x.status = 'cancelled') as cancelled,
        count(distinct x.patient_id) filter (where x.status = 'completed') as patients,
        coalesce(round(sum(extract(epoch from x.scheduled_end - x.scheduled_start)) filter (where x.status = 'completed') / 60), 0)::integer as treatment_minutes
      from public.appointments x where x.workspace_id = v_workspace and x.therapist_id = p.id and x.visit_type = v.place
        and x.scheduled_start >= v_start and x.scheduled_start < v_end) a
    cross join lateral (
      select count(*) as next_visits, coalesce(round(sum(extract(epoch from x.scheduled_end - x.scheduled_start)) / 60), 0)::integer as next_minutes
      from public.appointments x where x.workspace_id = v_workspace and x.therapist_id = p.id and x.visit_type = v.place
        and x.status in ('requested', 'confirmed') and x.scheduled_start >= now() and x.scheduled_start < now() + interval '7 days') n
    -- Same rule as on the attendance page: only closed shifts have a known length. Home-visit duty is not clinic time.
    cross join lateral (
      select case when v.place = 'clinic' then coalesce(round(sum(extract(epoch from s.time_out - s.time_in)) / 60), 0)::integer end as clinic_minutes,
        count(*) filter (where s.time_out is null and (s.missed_time_out or s.time_in < now() - app_private.longest_shift())) as missing_time_out
      from public.staff_attendance s where v.place = 'clinic' and s.role = 'clinical_therapist' and s.workspace_id = v_workspace and s.user_id = p.id and s.time_in >= v_start and s.time_in < v_end) c
    where p.workspace_id = v_workspace and p.role <> 'patient'
      and (a.visits + a.cancelled + n.next_visits > 0 or c.clinic_minutes > 0 or c.missing_time_out > 0
        or (p.is_active and exists (select 1 from public.staff_role_assignments r where r.user_id = p.id and r.role = app_private.therapist_role_for(v.place))))
  ) w);
end;
$$;

-- ---------------------------------------------------------------------------
-- Clean-up. Same as before, plus attendance photos and places.
-- ---------------------------------------------------------------------------

create or replace function public.purge_visit_evidence()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  update public.visit_check_ins set latitude = null, longitude = null, accuracy_m = null, out_latitude = null, out_longitude = null, out_accuracy_m = null
  where evidence_expires_at <= now() and (latitude is not null or out_latitude is not null);
  update public.attendance_marks set latitude = null, longitude = null, accuracy_m = null
  where evidence_expires_at <= now() and latitude is not null;
  with done as (
    update public.visit_check_ins c set photo_path = null, evidence_deleted_at = now()
    where c.evidence_expires_at <= now() and c.evidence_deleted_at is null
      and not exists (select 1 from storage.objects o where o.bucket_id = 'visit-check-ins' and o.name = c.photo_path)
    returning c.id, c.workspace_id, c.appointment_id
  )
  insert into public.workspace_audit_log (workspace_id, entity_type, entity_id, action, after_data)
  select d.workspace_id, 'visit_check_in', d.id, 'visit_evidence_deleted', jsonb_build_object('appointment_id', d.appointment_id) from done d;
  with done as (
    update public.attendance_marks m set photo_path = null, evidence_deleted_at = now()
    where m.evidence_expires_at <= now() and m.evidence_deleted_at is null
      and not exists (select 1 from storage.objects o where o.bucket_id = 'visit-check-ins' and o.name = m.photo_path)
    returning m.id, m.workspace_id, m.attendance_id
  )
  insert into public.workspace_audit_log (workspace_id, entity_type, entity_id, action, after_data)
  select d.workspace_id, 'attendance_mark', d.id, 'attendance_evidence_deleted', jsonb_build_object('attendance_id', d.attendance_id) from done d;
  return (select coalesce(jsonb_agg(f.name), '[]') from (
    select o.name from storage.objects o left join public.visit_check_ins c on c.photo_path = o.name
      left join public.attendance_marks m on m.photo_path = o.name
    where o.bucket_id = 'visit-check-ins'
      -- Expired, or sent by a phone that never finished its check-in or Time In.
      and (c.evidence_expires_at <= now() or m.evidence_expires_at <= now() or (c.id is null and m.id is null and o.created_at < now() - interval '1 day'))
    order by o.created_at limit 100) f);
end;
$$;

-- ---------------------------------------------------------------------------
-- What the app can call
-- ---------------------------------------------------------------------------

create function public.attendance_time_in(p_role text default 'clinical_therapist', p_photo_path text default null, p_latitude double precision default null,
  p_longitude double precision default null, p_accuracy double precision default null, p_location_problem text default null, p_location_reason text default null)
  returns jsonb language sql set search_path = '' as $$
  select app_private.attendance_time_in(p_role, p_photo_path, p_latitude, p_longitude, p_accuracy, p_location_problem, p_location_reason) $$;
create function public.attendance_time_out(p_latitude double precision default null, p_longitude double precision default null,
  p_accuracy double precision default null, p_location_problem text default null, p_location_reason text default null)
  returns jsonb language sql set search_path = '' as $$
  select app_private.attendance_time_out(p_latitude, p_longitude, p_accuracy, p_location_problem, p_location_reason) $$;
create function public.therapist_check_in(p_appointment_id uuid, p_photo_path text, p_latitude double precision default null,
  p_longitude double precision default null, p_accuracy double precision default null, p_location_problem text default null, p_location_reason text default null)
  returns jsonb language sql set search_path = '' as $$
  select app_private.therapist_check_in(p_appointment_id, p_photo_path, p_latitude, p_longitude, p_accuracy, p_location_problem, p_location_reason) $$;
create function public.therapist_check_out(p_appointment_id uuid, p_latitude double precision default null, p_longitude double precision default null,
  p_accuracy double precision default null, p_location_problem text default null, p_location_reason text default null)
  returns jsonb language sql set search_path = '' as $$
  select app_private.therapist_check_out(p_appointment_id, p_latitude, p_longitude, p_accuracy, p_location_problem, p_location_reason) $$;
create function public.my_check_outs(p_from timestamptz, p_to timestamptz) returns jsonb language sql stable set search_path = '' as $$
  select app_private.my_check_outs(p_from, p_to) $$;
create function public.save_patient_home(p_check_in_id uuid) returns void language sql set search_path = '' as $$
  select app_private.save_patient_home(p_check_in_id) $$;

-- Close every new function first (they are open by default), then open only what is needed.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.proname in (
      'location_reason', 'metres_between', 'far_from_home_metres', 'metres_from_home', 'is_far_from_home', 'save_patient_home', 'require_attendance',
      'can_add_attendance_photo', 'add_attendance_mark', 'attendance_marks_json', 'attendance_time_in', 'attendance_time_out', 'therapist_check_in',
      'therapist_check_out', 'my_check_outs')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname in ('save_patient_home', 'can_add_attendance_photo', 'attendance_time_in', 'attendance_time_out', 'therapist_check_in',
        'therapist_check_out', 'my_check_outs') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end;
$$;
