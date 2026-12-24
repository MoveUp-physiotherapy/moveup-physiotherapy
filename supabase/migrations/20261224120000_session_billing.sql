-- Session counts, clinic and patient charges, patient numbers and the figures for session reports.
-- Needs 20261224060000_clinic_roles and 20261224090000_attendance_and_check_ins first.
--
-- Rules
--   * Charge of a session: the patient's own fee, or else the clinic's usual fee. The charge is copied to the
--     session when it is completed, so a later change of a fee never changes an old session.
--   * A clinic fee of 0 means "not set", because 0 is the value every clinic starts with. A session without any
--     fee is recorded as 'unbilled' with no amount, and the owner's screen asks for the amount.
--   * Planned sessions belong to a course (session_plans). A course runs from its first day until the next course
--     starts. Session number and sessions done are always counted from session_records, never stored.
--   * Money that a patient paid is not tied to one session. The app settles the oldest sessions first.
--
-- Existing records: every patient gets a patient number. No other stored value changes. No fee, session or payment
-- is touched.

-- ---------------------------------------------------------------------------
-- Patient number: 1, 2, 3 ... in each clinic. It never changes and is never given again.
-- ---------------------------------------------------------------------------

alter table public.patients add column patient_number integer;
update public.patients pt set patient_number = x.n
from (select id, row_number() over (partition by workspace_id order by created_at, id) n from public.patients) x where x.id = pt.id;
alter table public.patients alter column patient_number set not null;
create unique index patients_number_idx on public.patients (workspace_id, patient_number);

create table app_private.patient_counters (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  last_number integer not null
);
alter table app_private.patient_counters enable row level security;
revoke all on app_private.patient_counters from public, anon, authenticated;
insert into app_private.patient_counters (workspace_id, last_number)
select workspace_id, max(patient_number) from public.patients group by workspace_id;

create function app_private.set_patient_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then new.patient_number := old.patient_number; return new; end if;
  insert into app_private.patient_counters as c (workspace_id, last_number) values (new.workspace_id, 1)
  on conflict (workspace_id) do update set last_number = c.last_number + 1
  returning c.last_number into new.patient_number;
  return new;
end;
$$;
create trigger set_patient_number before insert or update of patient_number on public.patients
  for each row execute function app_private.set_patient_number();

-- ---------------------------------------------------------------------------
-- Planned sessions
-- ---------------------------------------------------------------------------

create table public.session_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  total_sessions integer not null constraint session_plans_total_check check (total_sessions between 1 and 500),
  starts_on date not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (patient_id, starts_on)
);
create index session_plans_workspace_idx on public.session_plans (workspace_id);
create index if not exists session_records_patient_date_idx on public.session_records (patient_id, session_date);

-- Owners read this table directly. Changes go through save_session_plan, which writes the audit log.
alter table public.session_plans enable row level security;
revoke all on public.session_plans from anon, authenticated;
grant select on public.session_plans to authenticated;
create policy session_plans_owner_read on public.session_plans for select to authenticated
  using (workspace_id = (select app_private.current_workspace_id()));

-- An owner whose profile role is 'physiotherapist' could read only the sessions and diagnoses of patients assigned
-- to them, so totals would miss the work of their staff. These rules give every owner the whole clinic.
create function app_private.owned_workspace_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select p.workspace_id from public.profiles p where p.id = (select auth.uid()) and app_private.is_workspace_owner(p.id, p.workspace_id);
$$;
create policy session_records_owner_read on public.session_records for select to authenticated
  using (workspace_id = (select app_private.owned_workspace_id()));
create policy treatment_plans_owner_read on public.treatment_plans for select to authenticated
  using (workspace_id = (select app_private.owned_workspace_id()));

insert into app_private.role_permission_catalogue (role, permission, label, description, default_allowed, sort_order) values
  ('receptionist', 'balances.view', 'See balance due', 'Show how much each patient still has to pay. Clinic totals and reports stay hidden.', false, 70);

-- ---------------------------------------------------------------------------
-- Figures used by several functions. They do no access check, so nobody can call them directly.
-- ---------------------------------------------------------------------------

create function app_private.clinic_session_fee(p_workspace uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select nullif(s.default_session_fee, 0) from public.clinic_settings s where s.workspace_id = p_workspace;
$$;

create function app_private.session_fee(p_patient uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(pt.default_session_fee, app_private.clinic_session_fee(pt.workspace_id)) from public.patients pt where pt.id = p_patient;
$$;

-- For the course that covers this moment: number = sessions up to that moment, done = all its sessions,
-- planned = its size (null when no plan covers that day).
create function app_private.session_progress(p_patient uuid, p_at timestamptz)
returns table (number integer, done integer, planned integer) language sql stable security definer set search_path = '' as $$
  with here as (select pt.workspace_id, app_private.clinic_day(pt.workspace_id, p_at) as day from public.patients pt where pt.id = p_patient),
  course as (
    select h.workspace_id,
      (select max(sp.starts_on) from public.session_plans sp where sp.patient_id = p_patient and sp.starts_on <= h.day) as first_day,
      (select min(sp.starts_on) from public.session_plans sp where sp.patient_id = p_patient and sp.starts_on > h.day) as next_day
    from here h)
  select (count(s.id) filter (where s.session_date <= p_at))::integer, count(s.id)::integer,
    (select sp.total_sessions from public.session_plans sp where sp.patient_id = p_patient and sp.starts_on = c.first_day)
  from course c
  left join public.session_records s on s.patient_id = p_patient
    and (c.first_day is null or app_private.clinic_day(c.workspace_id, s.session_date) >= c.first_day)
    and (c.next_day is null or app_private.clinic_day(c.workspace_id, s.session_date) < c.next_day)
  group by c.first_day;
$$;

create function app_private.patient_balance(p_patient uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(s.session_charge) from public.session_records s where s.patient_id = p_patient and s.billing_status in ('unbilled', 'billed')), 0)
    - coalesce((select sum(p.amount) from public.payments p where p.patient_id = p_patient and p.status = 'completed'), 0);
$$;

-- ---------------------------------------------------------------------------
-- Owner
-- ---------------------------------------------------------------------------

create function app_private.save_billing_settings(p_session_fee numeric, p_address text, p_phone text, p_registration_number text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_old numeric;
begin
  if p_session_fee < 0 or p_session_fee > 1000000 then raise exception 'Enter a fee of 0 or more.' using errcode = '22023'; end if;
  if length(p_address) > 300 or length(p_phone) > 40 or length(p_registration_number) > 60 then raise exception 'This text is too long.' using errcode = '22023'; end if;
  insert into public.clinic_settings (workspace_id, clinic_name) select w.id, w.name from public.workspaces w where w.id = v_workspace
  on conflict (workspace_id) do nothing;
  select s.default_session_fee into v_old from public.clinic_settings s where s.workspace_id = v_workspace for update;
  update public.clinic_settings set default_session_fee = coalesce(p_session_fee, 0), address = nullif(trim(p_address), ''),
    phone = nullif(trim(p_phone), ''), registration_number = nullif(trim(p_registration_number), ''), updated_at = now()
  where workspace_id = v_workspace;
  if v_old <> coalesce(p_session_fee, 0) then
    insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
    values (v_workspace, auth.uid(), 'clinic_settings', v_workspace, 'clinic_fee_changed',
      jsonb_build_object('default_session_fee', v_old), jsonb_build_object('default_session_fee', coalesce(p_session_fee, 0)));
  end if;
end;
$$;

-- p_id null starts a new course. Otherwise that course is corrected.
create function app_private.save_session_plan(p_id uuid, p_patient_id uuid, p_total_sessions integer, p_starts_on date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_old public.session_plans%rowtype;
  v_id uuid := p_id;
begin
  if p_total_sessions is null or p_total_sessions not between 1 and 500 then raise exception 'Enter the number of sessions, from 1 to 500.' using errcode = '22023'; end if;
  if p_starts_on is null then raise exception 'Choose the first day of this course.' using errcode = '22023'; end if;
  if not exists (select 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace) then
    raise exception 'Choose a patient.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.session_plans (workspace_id, patient_id, total_sessions, starts_on, created_by)
    values (v_workspace, p_patient_id, p_total_sessions, p_starts_on, auth.uid()) returning id into v_id;
  else
    select * into v_old from public.session_plans sp where sp.id = v_id and sp.workspace_id = v_workspace and sp.patient_id = p_patient_id for update;
    if not found then raise exception 'This plan was not found.' using errcode = 'P0002'; end if;
    update public.session_plans set total_sessions = p_total_sessions, starts_on = p_starts_on, updated_at = now() where id = v_id;
  end if;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
  values (v_workspace, auth.uid(), 'session_plan', v_id, case when p_id is null then 'session_plan_added' else 'session_plan_changed' end,
    case when p_id is not null then jsonb_build_object('total_sessions', v_old.total_sessions, 'starts_on', v_old.starts_on) end,
    jsonb_build_object('patient_id', p_patient_id, 'total_sessions', p_total_sessions, 'starts_on', p_starts_on));
  return v_id;
exception when unique_violation then
  raise exception 'Another course of this patient starts on the same day.' using errcode = '22023';
end;
$$;

create function app_private.delete_session_plan(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_old public.session_plans%rowtype;
begin
  delete from public.session_plans sp where sp.id = p_id and sp.workspace_id = v_workspace returning * into v_old;
  if not found then raise exception 'This plan was not found.' using errcode = 'P0002'; end if;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data)
  values (v_workspace, auth.uid(), 'session_plan', p_id, 'session_plan_removed',
    jsonb_build_object('patient_id', v_old.patient_id, 'total_sessions', v_old.total_sessions, 'starts_on', v_old.starts_on));
end;
$$;

-- Corrects the charge of one completed session. The old charge and the reason stay in the audit log.
create function app_private.set_session_charge(p_session_id uuid, p_charge numeric, p_billing_status text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_old public.session_records%rowtype;
begin
  if p_billing_status is null or p_billing_status not in ('billed', 'waived') then raise exception 'Choose charged or no charge.' using errcode = '22023'; end if;
  if p_billing_status = 'billed' and p_charge is null or p_charge < 0 or p_charge > 1000000 then raise exception 'Enter the charge, 0 or more.' using errcode = '22023'; end if;
  select * into v_old from public.session_records s where s.id = p_session_id and s.workspace_id = v_workspace for update;
  if not found then raise exception 'This session was not found.' using errcode = 'P0002'; end if;
  -- A first charge needs no reason. A change of an existing one does.
  if v_old.session_charge is not null and length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Enter the reason for the change.' using errcode = '22023'; end if;
  update public.session_records set session_charge = p_charge, billing_status = p_billing_status where id = p_session_id;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data, after_data, reason)
  values (v_workspace, auth.uid(), 'session_record', p_session_id, 'session_charge_changed',
    jsonb_build_object('session_charge', v_old.session_charge, 'billing_status', v_old.billing_status),
    jsonb_build_object('session_charge', p_charge, 'billing_status', p_billing_status), nullif(trim(p_reason), ''));
end;
$$;

create function app_private.owner_session_progress(p_patient_id uuid, p_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(auth.uid());
begin
  if not exists (select 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace) then
    raise exception 'Choose a patient.' using errcode = '22023';
  end if;
  return (select to_jsonb(g) from app_private.session_progress(p_patient_id, p_at) g);
end;
$$;

-- ---------------------------------------------------------------------------
-- Reception. Same as in 20261224060000_clinic_roles, plus the patient number, session count, clinic fee and,
-- when the owner allows it, the balance.
-- ---------------------------------------------------------------------------

create or replace function app_private.reception_data(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_role('receptionist');
  v_balance boolean := app_private.role_allows(v_workspace, 'receptionist', 'balances.view');
begin
  return jsonb_build_object(
    'clinic_session_fee', app_private.clinic_session_fee(v_workspace),
    'appointments', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'patient_id', a.patient_id, 'patient_name', pt.full_name, 'phone', pt.phone,
        'therapist_id', a.therapist_id, 'therapist_name', t.full_name,
        'scheduled_start', a.scheduled_start, 'scheduled_end', a.scheduled_end, 'visit_type', a.visit_type,
        'visit_address', a.visit_address, 'treatment', a.service_type, 'status', a.status, 'reason', a.cancellation_reason
      ) order by a.scheduled_start), '[]')
      from public.appointments a join public.patients pt on pt.id = a.patient_id left join public.profiles t on t.id = a.therapist_id
      where a.workspace_id = v_workspace and a.scheduled_start >= p_from and a.scheduled_start < p_to),
    'patients', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', pt.id, 'patient_number', pt.patient_number, 'full_name', pt.full_name, 'phone', pt.phone, 'address', pt.address, 'date_of_birth', pt.date_of_birth,
        'referral_source', pt.referral_source, 'referral_source_other', pt.referral_source_other, 'referring_doctor', pt.referring_doctor,
        'default_session_fee', pt.default_session_fee, 'assigned_therapist', pt.assigned_therapist,
        'sessions_done', g.done, 'sessions_planned', g.planned,
        'balance', case when v_balance then app_private.patient_balance(pt.id) end,
        'last_treatment', (select a.service_type from public.appointments a where a.patient_id = pt.id and a.workspace_id = v_workspace
          and a.status not in ('cancelled', 'no_show') order by a.scheduled_start desc limit 1)
      ) order by pt.full_name), '[]')
      from public.patients pt cross join lateral app_private.session_progress(pt.id, now()) g where pt.workspace_id = v_workspace),
    'therapists', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'full_name', p.full_name,
        'visit_types', case when app_private.is_workspace_owner(p.id, v_workspace) then '["home","clinic"]'::jsonb else (
          select coalesce(jsonb_agg(v), '[]') from unnest(array['home', 'clinic']) v
          where exists (select 1 from public.staff_role_assignments r where r.user_id = p.id and r.role = app_private.therapist_role_for(v))) end
      ) order by p.full_name), '[]')
      from public.profiles p where p.workspace_id = v_workspace and p.is_active
        and (app_private.is_workspace_owner(p.id, v_workspace) or exists (
          select 1 from public.staff_role_assignments r where r.user_id = p.id and r.role in ('clinical_therapist', 'visiting_therapist')))),
    'bookings', case when app_private.role_allows(v_workspace, 'receptionist', 'bookings.manage') then (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'patient_name', b.patient_name, 'phone', b.phone, 'area', b.area, 'treatment', b.service,
        'preferred_date', b.preferred_date, 'notes', b.notes, 'status', b.status, 'created_at', b.created_at
      ) order by b.created_at desc), '[]')
      from public.booking_requests b where b.workspace_id = v_workspace and b.status in ('pending', 'contacted')) else '[]' end
  );
end;
$$;

-- Same as before, but an empty fee means the clinic's usual fee, and the server checks the referral details too.
create or replace function app_private.reception_save_patient(p_patient_id uuid, p_details jsonb, p_booking_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_role('receptionist', 'patients.manage');
  v_id uuid := p_patient_id;
  v_name text := trim(coalesce(p_details->>'full_name', ''));
  v_phone text := trim(coalesce(p_details->>'phone', ''));
  v_source text := nullif(trim(p_details->>'referral_source'), '');
  v_fee numeric := nullif(p_details->>'default_session_fee', '')::numeric;
begin
  if length(v_name) not between 2 and 100 then raise exception 'Enter the patient''s full name.' using errcode = '22023'; end if;
  if v_phone !~ '^[+0-9() -]{7,20}$' then raise exception 'Enter a valid phone number.' using errcode = '22023'; end if;
  if v_source is null then raise exception 'Choose how the patient found the clinic.' using errcode = '22023'; end if;
  if v_source = 'Other' and nullif(trim(p_details->>'referral_source_other'), '') is null then raise exception 'Describe how the patient found the clinic.' using errcode = '22023'; end if;
  if v_source in ('Doctor', 'Doctor referral') and nullif(trim(p_details->>'referring_doctor'), '') is null then raise exception 'Enter the referring doctor''s name.' using errcode = '22023'; end if;
  if v_fee < 0 then raise exception 'Enter the session fee.' using errcode = '22023'; end if;
  if v_fee is null and app_private.clinic_session_fee(v_workspace) is null then
    raise exception 'Enter the session fee. The clinic has no usual fee yet.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.patients (workspace_id, full_name, phone, address, date_of_birth, referral_source, referral_source_other, referring_doctor, default_session_fee, created_by)
    values (v_workspace, v_name, v_phone, nullif(trim(p_details->>'address'), ''), nullif(p_details->>'date_of_birth', '')::date, v_source,
      nullif(trim(p_details->>'referral_source_other'), ''), nullif(trim(p_details->>'referring_doctor'), ''), v_fee, auth.uid())
    returning id into v_id;
  else
    update public.patients set full_name = v_name, phone = v_phone, address = nullif(trim(p_details->>'address'), ''),
      date_of_birth = nullif(p_details->>'date_of_birth', '')::date, referral_source = v_source,
      referral_source_other = nullif(trim(p_details->>'referral_source_other'), ''),
      referring_doctor = nullif(trim(p_details->>'referring_doctor'), ''), default_session_fee = v_fee, updated_at = now()
    where id = v_id and workspace_id = v_workspace;
    if not found then raise exception 'Patient not found.' using errcode = 'P0002'; end if;
  end if;
  if p_booking_id is not null then
    perform app_private.require_role('receptionist', 'bookings.manage');
    update public.booking_requests set status = 'confirmed' where id = p_booking_id and workspace_id = v_workspace;
    if not found then raise exception 'Booking not found.' using errcode = 'P0002'; end if;
  end if;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'patients', v_id,
    case when p_patient_id is null then 'patient_registered' else 'patient_updated' end);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Therapists. Same as in 20261224090000_attendance_and_check_ins and 20261224060000_clinic_roles, plus session
-- counts and the clinic fee. No amount is ever sent to a therapist.
-- ---------------------------------------------------------------------------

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
      'checked_in_at', c.checked_in_at, 'gps_captured', c.gps_captured,
      'session_number', case when a.status = 'completed' then g.number end, 'sessions_done', g.done, 'sessions_planned', g.planned
    ) order by a.scheduled_start), '[]')
    from public.appointments a
    join public.patients pt on pt.id = a.patient_id
    left join lateral app_private.visit_check_in(a) c on a.visit_type = 'home'
    cross join lateral app_private.session_progress(a.patient_id, a.scheduled_start) g
    cross join lateral (select a.status in ('requested', 'confirmed') or (a.status = 'completed' and a.scheduled_start > now() - interval '1 day') as is_live) live
    where a.workspace_id = v_workspace and a.therapist_id = auth.uid()
      and app_private.therapist_role_for(a.visit_type) = p_role
      and a.scheduled_start >= p_from and a.scheduled_start < p_to);
end;
$$;

create or replace function app_private.therapist_patients(p_role text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_user uuid := auth.uid();
  v_phone boolean;
  v_diagnosis boolean;
begin
  if p_role not in ('clinical_therapist', 'visiting_therapist') then raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  v_workspace := app_private.require_role(p_role, 'patients.view');
  v_phone := app_private.role_allows(v_workspace, p_role, 'patients.phone');
  v_diagnosis := app_private.role_allows(v_workspace, p_role, 'patients.diagnosis');
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', pt.id, 'full_name', pt.full_name,
      'age', case when pt.date_of_birth is not null then extract(year from age(pt.date_of_birth))::int end,
      'phone', case when v_phone then pt.phone end,
      'diagnosis', case when v_diagnosis then (select tp.diagnosis from public.treatment_plans tp
        where tp.patient_id = pt.id and tp.workspace_id = v_workspace and tp.status = 'active' order by tp.created_at desc limit 1) end,
      'sessions_done', (select count(*) from public.session_records s join public.appointments a on a.id = s.appointment_id
        where s.patient_id = pt.id and s.therapist_id = v_user and app_private.therapist_role_for(a.visit_type) = p_role),
      'course_done', g.done, 'course_planned', g.planned,
      'next_visit', (select min(a.scheduled_start) from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user
        and a.status in ('requested', 'confirmed') and a.scheduled_end > now() and app_private.therapist_role_for(a.visit_type) = p_role)
    ) order by pt.full_name), '[]')
    from public.patients pt
    cross join lateral app_private.session_progress(pt.id, now()) g
    where pt.workspace_id = v_workspace and (pt.assigned_therapist = v_user or exists (
      select 1 from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user
        and a.status in ('requested', 'confirmed') and app_private.therapist_role_for(a.visit_type) = p_role)));
end;
$$;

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
  v_fee := app_private.session_fee(v_visit.patient_id);
  insert into public.session_records (workspace_id, appointment_id, patient_id, therapist_id, session_date, session_charge, billing_status)
  values (v_workspace, v_visit.id, v_visit.patient_id, auth.uid(), v_visit.scheduled_start, v_fee, case when v_fee is null then 'unbilled' else 'billed' end);
  update public.appointments set status = 'completed', updated_at = now() where id = v_visit.id;
  return (select jsonb_build_object('session_number', g.number, 'sessions_planned', g.planned)
    from app_private.session_progress(v_visit.patient_id, v_visit.scheduled_start) g);
end;
$$;

-- ---------------------------------------------------------------------------
-- What the app can call
-- ---------------------------------------------------------------------------

create function public.save_billing_settings(p_session_fee numeric, p_address text, p_phone text, p_registration_number text) returns void language sql set search_path = '' as $$
  select app_private.save_billing_settings(p_session_fee, p_address, p_phone, p_registration_number) $$;
create function public.save_session_plan(p_id uuid, p_patient_id uuid, p_total_sessions integer, p_starts_on date) returns uuid language sql set search_path = '' as $$
  select app_private.save_session_plan(p_id, p_patient_id, p_total_sessions, p_starts_on) $$;
create function public.delete_session_plan(p_id uuid) returns void language sql set search_path = '' as $$ select app_private.delete_session_plan(p_id) $$;
create function public.set_session_charge(p_session_id uuid, p_charge numeric, p_billing_status text, p_reason text default null) returns void language sql set search_path = '' as $$
  select app_private.set_session_charge(p_session_id, p_charge, p_billing_status, p_reason) $$;
create function public.owner_session_progress(p_patient_id uuid, p_at timestamptz) returns jsonb language sql stable set search_path = '' as $$
  select app_private.owner_session_progress(p_patient_id, p_at) $$;

-- New functions are open by default, so close them and open only what the app calls.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_private', 'public') and p.proname in ('save_billing_settings', 'save_session_plan', 'delete_session_plan', 'set_session_charge',
      'owner_session_progress', 'set_patient_number', 'clinic_session_fee', 'session_fee', 'session_progress', 'patient_balance', 'owned_workspace_id')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname in ('save_billing_settings', 'save_session_plan', 'delete_session_plan', 'set_session_charge', 'owner_session_progress', 'owned_workspace_id') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end;
$$;
