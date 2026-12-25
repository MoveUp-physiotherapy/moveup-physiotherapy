-- "Edit patient" can save if the patient agrees to WhatsApp messages. Older patients have no booking card, so the answer
-- needs a place on the patient. Adds one empty column. No record changes.
--
-- Empty means nobody changed the answer in "Edit patient", so the answer from the booking form counts.
-- Replaces write_patient (from 20261224150000), reception_data and therapist_visits (from 20261225060000).
-- App pages that are already open do not send the answer. Then the saved answer stays as it is.
-- To undo: run those three functions again from the files named above, then drop whatsapp_agreed. The column can stay.

alter table public.patients add column whatsapp_consent boolean;
comment on column public.patients.whatsapp_consent is 'Agrees to WhatsApp messages. Empty: use the answer from the booking form.';

-- The same rule as whatsappAgreed in src/lib/bookings.js.
create function app_private.whatsapp_agreed(p_patient public.patients)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p_patient.whatsapp_consent,
    (select b.whatsapp_consent from public.booking_requests b where b.patient_id = p_patient.id order by b.created_at desc limit 1), false);
$$;
revoke all on function app_private.whatsapp_agreed(public.patients) from public, anon, authenticated, service_role;

create or replace function app_private.write_patient(p_workspace uuid, p_patient_id uuid, p_details jsonb, p_booking_id uuid)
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
      referring_doctor = nullif(trim(p_details->>'referring_doctor'), ''), default_session_fee = v_fee,
      whatsapp_consent = coalesce((p_details->>'whatsapp_consent')::boolean, whatsapp_consent), updated_at = now()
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
        'sessions_done', g.done, 'sessions_planned', g.planned, 'is_lead', app_private.is_lead(pt.id), 'whatsapp_consent', app_private.whatsapp_agreed(pt),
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
        'body_side', b.body_side, 'call_back_on', b.call_back_on, 'source', b.source, 'patient_id', b.patient_id, 'whatsapp_consent', b.whatsapp_consent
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
      'whatsapp_agreed', app_private.whatsapp_agreed(pt),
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
