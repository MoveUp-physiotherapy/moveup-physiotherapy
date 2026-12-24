-- One card per person, from the first call to the first completed visit.
--
--   1. Bookings: a lead needs only name, phone, problem area and side. If the person is not ready, a call-back date.
--   2. Appointments: the same card gets the patient details, therapist, date and time.
--   3. Patients: the person joins this list after the first completed visit.
-- If the first visit is cancelled or missed, the card is open in Bookings again, so nobody is forgotten.
--
-- The card is the row in booking_requests, which already held the website requests. This migration adds four columns to
-- it and lets the area stay empty. No existing row is changed: patients registered before today have no linked card, so
-- they stay in Patients. Pages of the app that are already open keep working. Needs 20261224120000_session_billing.
-- To undo: put back reception_data, reception_save_patient, therapist_visits and therapist_patients from 20261224120000
-- and reception_set_booking_status from 20261224060000, then drop the new functions. The columns can stay.

alter table public.booking_requests
  alter column area drop not null,
  add column body_side text constraint booking_requests_body_side_check check (body_side in ('right', 'left', 'both')),
  add column call_back_on date,
  add column source text not null default 'website' constraint booking_requests_source_check check (source in ('website', 'clinic')),
  add column patient_id uuid references public.patients (id) on delete set null;
create index booking_requests_patient_idx on public.booking_requests (patient_id) where patient_id is not null;
comment on column public.booking_requests.notes is 'The complaint in the patient''s words, or the message from the website.';

update app_private.role_permission_catalogue set label = 'Bookings and call-backs',
  description = 'Add people who call, see website requests, set the day to call back, or dismiss them.'
  where role = 'receptionist' and permission = 'bookings.manage';
update app_private.role_permission_catalogue
  set description = 'Save patient details, referral source and session fee. The first appointment of a new patient also needs “Add appointments”.'
  where role = 'receptionist' and permission = 'patients.manage';

-- ---------------------------------------------------------------------------
-- Helpers. They do no access check, so nobody can call them directly.
-- ---------------------------------------------------------------------------

-- Open: somebody still has to call or set an appointment. src/lib/bookings.js has the same rule for the owner.
create function app_private.booking_is_open(p_booking public.booking_requests)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when p_booking.patient_id is null then p_booking.status in ('pending', 'contacted')
    else p_booking.status <> 'cancelled' and not exists (select 1 from public.appointments a
      where a.patient_id = p_booking.patient_id and a.status in ('requested', 'confirmed', 'completed')) end;
$$;

-- A person who came through Bookings and has not completed a visit yet.
create function app_private.is_lead(p_patient uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.booking_requests b where b.patient_id = p_patient)
    and not exists (select 1 from public.appointments a where a.patient_id = p_patient and a.status = 'completed');
$$;

create function app_private.booking_card(p_patient uuid)
returns table (problem text, body_side text, complaint text) language sql stable security definer set search_path = '' as $$
  select b.service, b.body_side, b.notes from public.booking_requests b where b.patient_id = p_patient order by b.created_at desc limit 1;
$$;

create function app_private.clinic_today(p_workspace uuid)
returns date language sql stable security definer set search_path = '' as $$
  select (now() at time zone coalesce((select s.timezone from public.clinic_settings s where s.workspace_id = p_workspace), 'Asia/Kolkata'))::date;
$$;

-- Writes the card. p_booking_id null adds a new one.
create function app_private.write_booking(p_workspace uuid, p_booking_id uuid, p_card jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_booking_id;
  v_name text := trim(coalesce(p_card->>'patient_name', ''));
  v_phone text := trim(coalesce(p_card->>'phone', ''));
  v_problem text := trim(coalesce(p_card->>'service', ''));
  v_area text := nullif(trim(p_card->>'area'), '');
  v_note text := nullif(trim(p_card->>'notes'), '');
  v_side text := nullif(p_card->>'body_side', '');
begin
  if length(v_name) not between 2 and 100 then raise exception 'Enter the full name.' using errcode = '22023'; end if;
  if v_phone !~ '^[+0-9() -]{7,20}$' then raise exception 'Enter a valid phone number.' using errcode = '22023'; end if;
  if length(v_problem) not between 2 and 120 then raise exception 'Choose the problem area.' using errcode = '22023'; end if;
  if v_side not in ('right', 'left', 'both') then raise exception 'Choose right, left or both.' using errcode = '22023'; end if;
  if length(v_note) > 1000 then raise exception 'The complaint is too long.' using errcode = '22023'; end if;
  if length(v_area) not between 2 and 120 then raise exception 'Write the area in 2 to 120 letters.' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.booking_requests (workspace_id, patient_name, phone, service, area, notes, body_side, source, status)
    values (p_workspace, v_name, v_phone, v_problem, v_area, v_note, v_side, 'clinic', 'contacted') returning id into v_id;
  else
    update public.booking_requests set patient_name = v_name, phone = v_phone, service = v_problem, area = v_area, notes = v_note, body_side = v_side
    where id = v_id and workspace_id = p_workspace;
    if not found then raise exception 'Booking not found.' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end;
$$;

-- The checks and the saving of reception_save_patient, now shared with the owner.
create function app_private.write_patient(p_workspace uuid, p_patient_id uuid, p_details jsonb, p_booking_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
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
  if v_fee is null and app_private.clinic_session_fee(p_workspace) is null then
    raise exception 'Enter the session fee. The clinic has no usual fee yet.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.patients (workspace_id, full_name, phone, address, date_of_birth, referral_source, referral_source_other, referring_doctor, default_session_fee, assigned_therapist, created_by)
    values (p_workspace, v_name, v_phone, nullif(trim(p_details->>'address'), ''), nullif(p_details->>'date_of_birth', '')::date, v_source,
      nullif(trim(p_details->>'referral_source_other'), ''), nullif(trim(p_details->>'referring_doctor'), ''), v_fee,
      nullif(p_details->>'assigned_therapist', '')::uuid, auth.uid())
    returning id into v_id;
  else
    update public.patients set full_name = v_name, phone = v_phone, address = nullif(trim(p_details->>'address'), ''),
      date_of_birth = nullif(p_details->>'date_of_birth', '')::date, referral_source = v_source,
      referral_source_other = nullif(trim(p_details->>'referral_source_other'), ''),
      referring_doctor = nullif(trim(p_details->>'referring_doctor'), ''), default_session_fee = v_fee, updated_at = now()
    where id = v_id and workspace_id = p_workspace;
    if not found then raise exception 'Patient not found.' using errcode = 'P0002'; end if;
  end if;
  if p_booking_id is not null then
    update public.booking_requests set status = 'confirmed', patient_id = v_id, call_back_on = null where id = p_booking_id and workspace_id = p_workspace;
    if not found then raise exception 'Booking not found.' using errcode = 'P0002'; end if;
  end if;
  perform app_private.log_staff_action(p_workspace, auth.uid(), 'patients', v_id,
    case when p_patient_id is null then 'patient_registered' else 'patient_updated' end);
  return v_id;
end;
$$;

create or replace function app_private.reception_save_patient(p_patient_id uuid, p_details jsonb, p_booking_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_role('receptionist', 'patients.manage');
begin
  if p_booking_id is not null then perform app_private.require_role('receptionist', 'bookings.manage'); end if;
  -- Only the owner assigns a therapist to a patient.
  return app_private.write_patient(v_workspace, p_patient_id, p_details - 'assigned_therapist', p_booking_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- What the booking form calls
-- ---------------------------------------------------------------------------

-- Saves a lead with the day to call back.
create function app_private.save_lead(p_role text, p_booking_id uuid, p_card jsonb, p_call_back_on date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_id uuid;
begin
  if p_role = 'owner' then v_workspace := app_private.require_owner(auth.uid());
  elsif p_role = 'receptionist' then v_workspace := app_private.require_role('receptionist', 'bookings.manage');
  else raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  if p_call_back_on is null or p_call_back_on < app_private.clinic_today(v_workspace) then
    raise exception 'Choose the day to call back, today or later.' using errcode = '22023';
  end if;
  if p_booking_id is not null and not exists (select 1 from public.booking_requests b where b.id = p_booking_id and b.workspace_id = v_workspace and app_private.booking_is_open(b)) then
    raise exception 'This booking is already closed. Refresh the page.' using errcode = 'P0002';
  end if;
  v_id := app_private.write_booking(v_workspace, p_booking_id, p_card);
  update public.booking_requests set status = 'contacted', call_back_on = p_call_back_on where id = v_id;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'booking_requests', v_id, case when p_booking_id is null then 'lead_added' else 'call_back_set' end);
  return v_id;
end;
$$;

-- Saves the card, the patient and the first appointment together: everything or nothing.
-- p_visit: therapist_id, start, end, visit_type, address, and for the owner also treatment, overlap_reason, diagnosis, planned_sessions.
create function app_private.register_patient(p_role text, p_booking_id uuid, p_card jsonb, p_patient jsonb, p_visit jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_booking uuid;
  v_patient uuid;
  v_visit uuid;
  v_therapist uuid := nullif(p_visit->>'therapist_id', '')::uuid;
  v_start timestamptz := nullif(p_visit->>'start', '')::timestamptz;
  v_end timestamptz := nullif(p_visit->>'end', '')::timestamptz;
  v_type text := coalesce(p_visit->>'visit_type', 'home');
  v_address text := trim(coalesce(p_visit->>'address', ''));
  v_treatment text := trim(coalesce(p_visit->>'treatment', ''));
  v_reason text := trim(coalesce(p_visit->>'overlap_reason', ''));
  v_diagnosis text := nullif(trim(p_visit->>'diagnosis'), '');
  v_details jsonb := p_patient || jsonb_build_object('full_name', p_card->>'patient_name', 'phone', p_card->>'phone');
begin
  if p_role = 'owner' then
    v_workspace := app_private.require_owner(auth.uid());
  elsif p_role = 'receptionist' then
    v_workspace := app_private.require_role('receptionist', 'patients.manage');
    perform app_private.require_role('receptionist', 'appointments.create');
    if p_booking_id is not null then perform app_private.require_role('receptionist', 'bookings.manage'); end if;
    if v_diagnosis is not null then raise exception 'The owner or the therapist writes the diagnosis.' using errcode = '42501'; end if;
  else
    raise exception 'You do not have access to this.' using errcode = '42501';
  end if;
  if v_therapist is null then raise exception 'Choose a therapist.' using errcode = '22023'; end if;
  if length(v_diagnosis) > 120 then raise exception 'This diagnosis is too long.' using errcode = '22023'; end if;
  -- Two people pressing save on the same request wait for each other here, so the patient is not added twice.
  if p_booking_id is not null then
    perform 1 from public.booking_requests b where b.id = p_booking_id and b.workspace_id = v_workspace and b.patient_id is null and b.status in ('pending', 'contacted') for update;
    if not found then raise exception 'This booking is already closed. Refresh the page.' using errcode = 'P0002'; end if;
  end if;

  v_booking := app_private.write_booking(v_workspace, p_booking_id, p_card);
  if p_role = 'receptionist' then
    v_patient := app_private.write_patient(v_workspace, null, v_details - 'assigned_therapist', v_booking);
    -- Reception does not choose the treatment, so the first visit is an assessment.
    v_visit := app_private.reception_save_appointment(null, v_patient, v_therapist, v_start, v_end, v_type, v_address, 'Assessment');
  else
    if v_start is null or v_end is null or v_end <= v_start then raise exception 'Choose a date and time.' using errcode = '22023'; end if;
    if length(v_treatment) not between 2 and 600 then raise exception 'Choose the treatment.' using errcode = '22023'; end if;
    if length(v_address) not between 3 and 500 then raise exception 'Enter the visit address.' using errcode = '22023'; end if;
    v_patient := app_private.write_patient(v_workspace, null, v_details || jsonb_build_object('assigned_therapist', v_therapist), v_booking);
    if v_reason <> '' then
      v_visit := app_private.owner_book_overlap(null, v_patient, v_therapist, v_start, v_end, v_type, v_address, v_treatment, v_reason);
    else
      begin
        insert into public.appointments (workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_type, visit_address, service_type, status)
        values (v_workspace, v_patient, v_therapist, v_start, v_end, v_type, v_address, v_treatment, 'confirmed') returning id into v_visit;
      exception when exclusion_violation then
        raise exception 'This therapist already has a visit at that time.' using errcode = '23P01';
      end;
    end if;
    if nullif(p_visit->>'planned_sessions', '') is not null then
      perform app_private.save_session_plan(null, v_patient, (p_visit->>'planned_sessions')::integer, app_private.clinic_today(v_workspace));
    end if;
    if v_diagnosis is not null then
      insert into public.treatment_plans (workspace_id, patient_id, therapist_id, diagnosis, start_date)
      values (v_workspace, v_patient, v_therapist, v_diagnosis, app_private.clinic_today(v_workspace));
    end if;
  end if;
  return jsonb_build_object('patient_id', v_patient, 'appointment_id', v_visit);
end;
$$;

-- ---------------------------------------------------------------------------
-- The same functions as before, with the card added.
-- ---------------------------------------------------------------------------
create or replace function app_private.reception_set_booking_status(p_booking_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_role('receptionist', 'bookings.manage');
begin
  if p_status not in ('contacted', 'cancelled') then raise exception 'Unsupported status.' using errcode = '22023'; end if;
  update public.booking_requests b set status = p_status
  where b.id = p_booking_id and b.workspace_id = v_workspace and app_private.booking_is_open(b);
  if not found then raise exception 'Booking not found.' using errcode = 'P0002'; end if;
end;
$$;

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
        'visit_address', a.visit_address, 'treatment', a.service_type, 'status', a.status, 'reason', a.cancellation_reason,
        'problem', card.problem, 'body_side', card.body_side, 'complaint', card.complaint
      ) order by a.scheduled_start), '[]')
      from public.appointments a join public.patients pt on pt.id = a.patient_id left join public.profiles t on t.id = a.therapist_id
      left join lateral app_private.booking_card(a.patient_id) card on true
      where a.workspace_id = v_workspace and a.scheduled_start >= p_from and a.scheduled_start < p_to),
    'patients', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', pt.id, 'patient_number', pt.patient_number, 'full_name', pt.full_name, 'phone', pt.phone, 'address', pt.address, 'date_of_birth', pt.date_of_birth,
        'referral_source', pt.referral_source, 'referral_source_other', pt.referral_source_other, 'referring_doctor', pt.referring_doctor,
        'default_session_fee', pt.default_session_fee, 'assigned_therapist', pt.assigned_therapist,
        'sessions_done', g.done, 'sessions_planned', g.planned, 'is_lead', app_private.is_lead(pt.id),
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
        'preferred_date', b.preferred_date, 'notes', b.notes, 'status', b.status, 'created_at', b.created_at,
        'body_side', b.body_side, 'call_back_on', b.call_back_on, 'source', b.source, 'patient_id', b.patient_id
      ) order by b.created_at desc), '[]')
      from public.booking_requests b where b.workspace_id = v_workspace and app_private.booking_is_open(b)) else '[]' end
  );
end;
$$;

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
      'problem', case when v_diagnosis then card.problem end, 'body_side', case when v_diagnosis then card.body_side end, 'complaint', case when v_diagnosis then card.complaint end,
      'checked_in_at', c.checked_in_at, 'gps_captured', c.gps_captured,
      'session_number', case when a.status = 'completed' then g.number end, 'sessions_done', g.done, 'sessions_planned', g.planned
    ) order by a.scheduled_start), '[]')
    from public.appointments a
    join public.patients pt on pt.id = a.patient_id
    left join lateral app_private.booking_card(a.patient_id) card on true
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
      'problem', case when v_diagnosis then card.problem end, 'body_side', case when v_diagnosis then card.body_side end, 'complaint', case when v_diagnosis then card.complaint end,
      'sessions_done', (select count(*) from public.session_records s join public.appointments a on a.id = s.appointment_id
        where s.patient_id = pt.id and s.therapist_id = v_user and app_private.therapist_role_for(a.visit_type) = p_role),
      'course_done', g.done, 'course_planned', g.planned,
      'next_visit', (select min(a.scheduled_start) from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user
        and a.status in ('requested', 'confirmed') and a.scheduled_end > now() and app_private.therapist_role_for(a.visit_type) = p_role)
    ) order by pt.full_name), '[]')
    from public.patients pt
    left join lateral app_private.booking_card(pt.id) card on true
    cross join lateral app_private.session_progress(pt.id, now()) g
    where pt.workspace_id = v_workspace and (pt.assigned_therapist = v_user or exists (
      select 1 from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user
        and a.status in ('requested', 'confirmed') and app_private.therapist_role_for(a.visit_type) = p_role)));
end;
$$;

create function public.save_lead(p_role text, p_booking_id uuid, p_card jsonb, p_call_back_on date) returns uuid language sql set search_path = '' as $$
  select app_private.save_lead(p_role, p_booking_id, p_card, p_call_back_on) $$;
create function public.register_patient(p_role text, p_booking_id uuid, p_card jsonb, p_patient jsonb, p_visit jsonb) returns jsonb language sql set search_path = '' as $$
  select app_private.register_patient(p_role, p_booking_id, p_card, p_patient, p_visit) $$;

-- New functions are open by default, so close them and open only what the app calls.
revoke all on function app_private.booking_is_open(public.booking_requests), app_private.is_lead(uuid), app_private.booking_card(uuid),
  app_private.clinic_today(uuid), app_private.write_booking(uuid, uuid, jsonb), app_private.write_patient(uuid, uuid, jsonb, uuid),
  app_private.save_lead(text, uuid, jsonb, date), public.save_lead(text, uuid, jsonb, date),
  app_private.register_patient(text, uuid, jsonb, jsonb, jsonb), public.register_patient(text, uuid, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function app_private.save_lead(text, uuid, jsonb, date), public.save_lead(text, uuid, jsonb, date),
  app_private.register_patient(text, uuid, jsonb, jsonb, jsonb), public.register_patient(text, uuid, jsonb, jsonb, jsonb) to authenticated;
