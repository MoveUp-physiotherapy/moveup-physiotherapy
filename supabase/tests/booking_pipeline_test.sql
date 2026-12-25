-- Checks the way from a lead in Bookings to a patient. Uses made-up people and rolls everything back.
-- Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/booking_pipeline_test.sql
begin;
-- These patients have no assessment. That rule has its own test, soap_assessment_test.sql.
create or replace function app_private.require_assessed(p_patient uuid) returns void language plpgsql stable security definer set search_path = '' as $$ begin end $$;

create temp table results (name text);
grant all on results to authenticated;
create function pg_temp.act_as(p uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true) $$;
create function pg_temp.ok(p_name text, p_pass boolean) returns void language plpgsql as $$
begin if p_pass is not true then raise exception 'FAILED: %', p_name; end if; insert into results values (p_name); end $$;
create function pg_temp.denied(p_name text, p_sql text, p_match text) returns void language plpgsql as $$
declare v_message text;
begin
  begin execute p_sql; exception when others then v_message := sqlerrm; end;
  if v_message is null then raise exception 'FAILED, this was allowed: %', p_name; end if;
  if v_message not ilike '%' || p_match || '%' then raise exception 'FAILED: % (wrong error: %)', p_name, v_message; end if;
  insert into results values (p_name);
end $$;

-- 01 owner A, 02 reception, 03 clinic therapist, 04 visiting therapist, 09 owner B (role physiotherapist)
insert into auth.users (id, email, encrypted_password)
select ('00000000-0000-4000-8000-0000000000' || n)::uuid, 'person' || n || '@example.test', 'hash-' || n from unnest(array['01', '02', '03', '04', '09']) n;
insert into public.workspaces (id, owner_user_id, name) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000001', 'Clinic A'),
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', '00000000-0000-4000-8000-000000000009', 'Clinic B');
insert into public.profiles (id, full_name, role, workspace_id) values
  ('00000000-0000-4000-8000-000000000001', 'Owner A', 'admin', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'),
  ('00000000-0000-4000-8000-000000000009', 'Owner B', 'physiotherapist', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002');
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'Reception', '', array['receptionist']);
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 'Clinic Therapist', '', array['clinical_therapist']);
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000004', 'Visiting Therapist', '', array['visiting_therapist']);
update auth.users set encrypted_password = 'own-' || id where email like 'person0_@example.test';

insert into public.clinic_settings (workspace_id, clinic_name) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Clinic A') on conflict do nothing;
insert into public.booking_requests (id, workspace_id, patient_name, phone, area, service) values
  ('00000000-0000-4000-8000-000000000301', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Web One', '9000000301', 'Area', 'Neck pain'),
  ('00000000-0000-4000-8000-000000000302', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Web Two', '9000000302', 'Area', 'Neck pain'),
  ('00000000-0000-4000-8000-000000000309', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', 'Web Of B', '9000000309', 'Area', 'Neck pain');

insert into public.patients (workspace_id, full_name, phone) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Older Patient', '9000000999');

create function pg_temp.card(p_name text, p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('patient_name', p_name, 'phone', '9000000001', 'service', 'Knee', 'body_side', 'right', 'notes', 'Pain on stairs') || p_more $$;
create function pg_temp.visit(p_day integer, p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('therapist_id', '00000000-0000-4000-8000-000000000004', 'start', date_trunc('hour', now()) + p_day * interval '1 day',
    'end', date_trunc('hour', now()) + p_day * interval '1 day' + interval '1 hour', 'visit_type', 'home', 'address', 'Home', 'treatment', 'Taping') || p_more $$;
create function pg_temp.book(p_role text, p_name text, p_day integer, p_more jsonb default '{}', p_booking text default null, p_patient jsonb default '{}') returns jsonb language sql as $$
  select public.register_patient(p_role, ('00000000-0000-4000-8000-000000000' || p_booking)::uuid, pg_temp.card(p_name),
    '{"address": "Home", "referral_source": "Website", "default_session_fee": "500"}'::jsonb || p_patient, pg_temp.visit(p_day, p_more)) $$;
create function pg_temp.patient(p text) returns public.patients language sql security definer as $$ select * from public.patients where full_name = p $$;
create function pg_temp.booked(p text) returns public.appointments language sql security definer as $$ select a.* from public.appointments a join public.patients pt on pt.id = a.patient_id where pt.full_name = p $$;
create function pg_temp.lead(p text) returns public.booking_requests language sql security definer as $$ select * from public.booking_requests where patient_name = p $$;
create function pg_temp.diagnosis(p text) returns text language sql security definer as $$ select tp.diagnosis from public.treatment_plans tp join public.patients pt on pt.id = tp.patient_id where pt.full_name = p $$;
create function pg_temp.set_status(p text, p_status text) returns void language sql security definer as $$ update public.appointments set status = p_status, status_reason = 'Travelling', cancellation_reason = 'Travelling' where id = (pg_temp.booked(p)).id $$;
create function pg_temp.switch(p_permission text, p_on boolean) returns void language plpgsql as $$
declare v_before text := current_setting('request.jwt.claims', true);
begin
  perform pg_temp.act_as('00000000-0000-4000-8000-000000000001'); perform public.set_role_permission('receptionist', p_permission, p_on);
  perform set_config('request.jwt.claims', v_before, true);
end $$;
create function pg_temp.desk(p_list text) returns jsonb language sql as $$ select public.reception_data(now() - interval '1 day', now() + interval '30 day')->p_list $$;
create function pg_temp.in_bookings(p text) returns boolean language sql as $$ select exists (select 1 from jsonb_array_elements(pg_temp.desk('bookings')) x where x->>'patient_name' = p) $$;
create function pg_temp.is_lead(p text) returns boolean language sql as $$ select (x->>'is_lead')::boolean from jsonb_array_elements(pg_temp.desk('patients')) x where x->>'full_name' = p $$;

set local role authenticated;

-- 1. A lead
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select public.save_lead('receptionist', null, pg_temp.card('Lead'), current_date + 3);
select pg_temp.ok('a lead needs no area, address or fee', (pg_temp.lead('Lead')).status = 'contacted' and (pg_temp.lead('Lead')).source = 'clinic' and (pg_temp.lead('Lead')).body_side = 'right' and (pg_temp.lead('Lead')).call_back_on = current_date + 3);
select pg_temp.ok('the lead is in Bookings and not a patient', pg_temp.in_bookings('Lead') and (pg_temp.patient('Lead')).id is null);
select public.save_lead('receptionist', (pg_temp.lead('Lead')).id, pg_temp.card('Lead', '{"notes": "Call after 6"}'), current_date + 5);
select pg_temp.ok('the call can be moved', (pg_temp.lead('Lead')).call_back_on = current_date + 5 and (pg_temp.lead('Lead')).notes = 'Call after 6');
select pg_temp.denied('a call-back day is needed', $q$select public.save_lead('receptionist', null, pg_temp.card('Nobody'), null)$q$, 'day to call back');
select pg_temp.denied('the day cannot be in the past', $q$select public.save_lead('receptionist', null, pg_temp.card('Nobody'), current_date - 2)$q$, 'day to call back');
select pg_temp.denied('a problem area is needed', $q$select public.save_lead('receptionist', null, pg_temp.card('Nobody', '{"service": ""}'), current_date + 3)$q$, 'problem area');
select pg_temp.denied('an unknown side is refused', $q$select public.save_lead('receptionist', null, pg_temp.card('Nobody', '{"body_side": "up"}'), current_date + 3)$q$, 'right, left or both');
select pg_temp.denied('letters in the phone number are refused', $q$select public.save_lead('receptionist', null, pg_temp.card('Nobody', '{"phone": "98abc12345"}'), current_date + 3)$q$, 'phone');
select pg_temp.denied('a lead of another clinic cannot be changed', $q$select public.save_lead('receptionist', '00000000-0000-4000-8000-000000000309', pg_temp.card('Nobody'), current_date + 3)$q$, 'already closed');
select pg_temp.denied('reception cannot act as the owner', $q$select public.save_lead('owner', null, pg_temp.card('Nobody'), current_date + 3)$q$, 'owner');

-- 2. The appointment
select pg_temp.book('receptionist', 'Asha', 1, '{"planned_sessions": "9", "overlap_reason": "not allowed"}', '301', '{"assigned_therapist": "00000000-0000-4000-8000-000000000004"}');
select pg_temp.ok('the visit is booked and confirmed', (pg_temp.booked('Asha')).status = 'confirmed' and (pg_temp.booked('Asha')).therapist_id = '00000000-0000-4000-8000-000000000004');
select pg_temp.ok('reception books an assessment, whatever the page sends', (pg_temp.booked('Asha')).service_type = 'Assessment');
select pg_temp.ok('reception does not assign the therapist', (pg_temp.patient('Asha')).assigned_therapist is null and (pg_temp.patient('Asha')).patient_number is not null);
select pg_temp.ok('the website request became the card of this patient', (pg_temp.lead('Asha')).id = '00000000-0000-4000-8000-000000000301' and (pg_temp.lead('Asha')).patient_id = (pg_temp.patient('Asha')).id and (pg_temp.lead('Asha')).source = 'website');
select pg_temp.ok('the appointment shows the filled details', x->>'problem' = 'Knee' and x->>'body_side' = 'right' and x->>'complaint' = 'Pain on stairs') from (select pg_temp.desk('appointments')->0 x) y;
select pg_temp.ok('the card left Bookings, and is not in Patients yet', not pg_temp.in_bookings('Asha') and pg_temp.is_lead('Asha'));
select pg_temp.ok('a patient from before today stays in Patients', not pg_temp.is_lead('Older Patient'));
select pg_temp.denied('one request cannot be booked twice', $q$select pg_temp.book('receptionist', 'Again', 3, '{}', '301')$q$, 'already closed');
select pg_temp.denied('reception cannot write a diagnosis', $q$select pg_temp.book('receptionist', 'Nobody', 3, '{"diagnosis": "Stroke"}')$q$, 'writes the diagnosis');
select pg_temp.denied('a busy therapist stops the booking', $q$select pg_temp.book('receptionist', 'Clash', 1, '{}', '302')$q$, 'already has a visit');
select pg_temp.ok('and the request stays as it was, with no half-made patient', (pg_temp.patient('Clash')).id is null and (pg_temp.lead('Web Two')).status = 'pending' and (pg_temp.lead('Web Two')).patient_id is null);
select pg_temp.denied('a time is needed', $q$select pg_temp.book('receptionist', 'Nobody', 2, '{"start": ""}')$q$, 'date and time');
select pg_temp.denied('a therapist is needed', $q$select pg_temp.book('receptionist', 'Nobody', 2, '{"therapist_id": ""}')$q$, 'Choose a therapist');
select pg_temp.denied('the therapist must do this kind of visit', $q$select pg_temp.book('receptionist', 'Nobody', 2, '{"visit_type": "clinic"}')$q$, 'role');
select pg_temp.denied('a request of another clinic cannot be used', $q$select pg_temp.book('receptionist', 'Nobody', 2, '{}', '309')$q$, 'already closed');
select pg_temp.denied('reception cannot book as the owner', $q$select pg_temp.book('owner', 'Nobody', 2)$q$, 'owner');
select pg_temp.ok('nothing stays from a refused booking', (pg_temp.patient('Nobody')).id is null and (pg_temp.lead('Nobody')).id is null);

-- 3. The first visit fails: the card comes back
select pg_temp.set_status('Asha', 'cancelled');
select pg_temp.ok('a cancelled first visit opens the card again', pg_temp.in_bookings('Asha') and pg_temp.is_lead('Asha'));
select public.save_lead('receptionist', '00000000-0000-4000-8000-000000000301', pg_temp.card('Asha'), current_date + 1);
select pg_temp.ok('a call-back can be set for it', pg_temp.in_bookings('Asha') and (pg_temp.lead('Asha')).patient_id is not null);
select pg_temp.denied('but it cannot be registered again', $q$select pg_temp.book('receptionist', 'Asha', 4, '{}', '301')$q$, 'already closed');
select public.reception_save_appointment(null, (pg_temp.patient('Asha')).id, '00000000-0000-4000-8000-000000000004', now() + interval '4 day', now() + interval '4 day 1 hour', 'home', 'Home', 'Assessment');
select pg_temp.ok('a new appointment closes it', not pg_temp.in_bookings('Asha'));
select public.reception_set_booking_status((pg_temp.lead('Lead')).id, 'cancelled');
select pg_temp.ok('a lead can be dismissed', not pg_temp.in_bookings('Lead'));

-- Switches
select pg_temp.switch('appointments.create', false);
select pg_temp.denied('booking needs the appointment switch', $q$select pg_temp.book('receptionist', 'Nobody', 3)$q$, 'switched this off');
select pg_temp.switch('appointments.create', true); select pg_temp.switch('patients.manage', false);
select pg_temp.denied('booking needs the patient switch', $q$select pg_temp.book('receptionist', 'Nobody', 3)$q$, 'switched this off');
select pg_temp.switch('patients.manage', true); select pg_temp.switch('bookings.manage', false);
select pg_temp.denied('leads need the bookings switch', $q$select public.save_lead('receptionist', null, pg_temp.card('Nobody'), current_date + 3)$q$, 'switched this off');
select pg_temp.switch('bookings.manage', true);

-- Owner
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select pg_temp.book('owner', 'Bharat', 5, '{"planned_sessions": "10", "diagnosis": "Knee osteoarthritis"}');
select pg_temp.ok('the owner chooses treatment and diagnosis, and the therapist is assigned', (pg_temp.booked('Bharat')).service_type = 'Taping' and pg_temp.diagnosis('Bharat') = 'Knee osteoarthritis' and (pg_temp.patient('Bharat')).assigned_therapist = '00000000-0000-4000-8000-000000000004');
select pg_temp.ok('the planned sessions are saved', total_sessions = 10) from public.session_plans where patient_id = (pg_temp.patient('Bharat')).id;
select pg_temp.denied('the owner is told about a busy therapist', $q$select pg_temp.book('owner', 'Chirag', 5)$q$, 'already has a visit');
select pg_temp.denied('a short reason is not enough', $q$select pg_temp.book('owner', 'Chirag', 5, '{"overlap_reason": "ok"}')$q$, 'at least 5');
select pg_temp.book('owner', 'Chirag', 5, '{"overlap_reason": "Same home"}');
select pg_temp.ok('the owner can book over it with a reason', (pg_temp.booked('Chirag')).id is not null);
select pg_temp.denied('the therapist must be of this clinic', $q$select pg_temp.book('owner', 'Nobody', 6, '{"therapist_id": "00000000-0000-4000-8000-000000000009"}')$q$, 'not active in your clinic');

-- Therapist
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.denied('a therapist cannot register', $q$select pg_temp.book('visiting_therapist', 'Nobody', 3)$q$, 'access');
select pg_temp.ok('the therapist sees the complaint and the side', bool_and(x->>'problem' = 'Knee' and x->>'body_side' = 'right' and x->>'complaint' = 'Pain on stairs') and count(*) > 0)
  from jsonb_array_elements(public.therapist_visits('visiting_therapist', now(), now() + interval '30 day')) x;
select pg_temp.ok('the patient list has them too', x->>'problem' = 'Knee') from (select public.therapist_patients('visiting_therapist')->0 x) y;
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select public.set_role_permission('visiting_therapist', 'patients.diagnosis', false);
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.ok('the diagnosis switch hides the complaint too', x->>'problem' is null and x->>'complaint' is null) from (select public.therapist_visits('visiting_therapist', now(), now() + interval '30 day')->0 x) y;

-- After the first completed visit
reset role;
update public.appointments set scheduled_start = now() - interval '2 hour', scheduled_end = now() - interval '1 hour' where id = (pg_temp.booked('Bharat')).id;
update public.appointments set status = 'completed' where id = (pg_temp.booked('Bharat')).id;
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select pg_temp.ok('the person is a patient after the first completed visit', not pg_temp.is_lead('Bharat') and pg_temp.is_lead('Chirag'));
select pg_temp.act_as('00000000-0000-4000-8000-000000000009');
select pg_temp.ok('the other clinic sees none of these people', (select count(*) from public.patients) = 0 and (select count(*) from public.booking_requests) = 1);


-- WhatsApp agreement
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select public.save_lead('receptionist', null, pg_temp.card('Agrees', '{"whatsapp_consent": true, "phone": "9000000071"}'), current_date + 3);
select public.save_lead('receptionist', null, pg_temp.card('Silent', '{"phone": "9000000072"}'), current_date + 3);
select pg_temp.ok('the agreement is saved', (pg_temp.lead('Agrees')).whatsapp_consent);
select pg_temp.ok('no answer means not agreed', not (pg_temp.lead('Silent')).whatsapp_consent);
select pg_temp.ok('reception sees the answer', (select (x->>'whatsapp_consent')::boolean from jsonb_array_elements(pg_temp.desk('bookings')) x where x->>'patient_name' = 'Agrees'));
select public.save_lead('receptionist', (pg_temp.lead('Agrees')).id, pg_temp.card('Agrees', '{"phone": "9000000071"}'), current_date + 4);
select pg_temp.ok('an older app page keeps the answer', (pg_temp.lead('Agrees')).whatsapp_consent);
select public.save_lead('receptionist', (pg_temp.lead('Agrees')).id, pg_temp.card('Agrees', '{"whatsapp_consent": false, "phone": "9000000071"}'), current_date + 4);
select pg_temp.ok('the answer can be taken back', not (pg_temp.lead('Agrees')).whatsapp_consent);
select public.register_patient('receptionist', (pg_temp.lead('Agrees')).id, pg_temp.card('Agrees', '{"whatsapp_consent": true, "phone": "9000000071"}'),
  '{"address": "Home", "referral_source": "Website", "default_session_fee": "500"}', pg_temp.visit(21));
select public.register_patient('receptionist', (pg_temp.lead('Silent')).id, pg_temp.card('Silent', '{"phone": "9000000072"}'),
  '{"address": "Home", "referral_source": "Website", "default_session_fee": "500"}', pg_temp.visit(22));
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.ok('the therapist sees who agreed', (select count(*) = 2 and bool_and((x->>'whatsapp_agreed')::boolean = (x->>'patient_name' = 'Agrees'))
  from jsonb_array_elements(public.therapist_visits('visiting_therapist', now(), now() + interval '30 day')) x where x->>'patient_name' in ('Agrees', 'Silent')));

-- The same answer in "Edit patient"
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
create function pg_temp.edit(p text, p_more jsonb) returns uuid language sql as $$
  select public.reception_save_patient((pg_temp.patient(p)).id, jsonb_build_object('full_name', p, 'phone', (pg_temp.patient(p)).phone, 'address', 'Home', 'referral_source', 'Website', 'default_session_fee', '500') || p_more) $$;
create function pg_temp.agreed(p text) returns boolean language sql as $$ select (x->>'whatsapp_consent')::boolean from jsonb_array_elements(pg_temp.desk('patients')) x where x->>'full_name' = p $$;
select pg_temp.ok('the booking answer counts until it is changed', pg_temp.agreed('Agrees') and not pg_temp.agreed('Silent') and not pg_temp.agreed('Older Patient'));
select pg_temp.edit('Older Patient', '{"whatsapp_consent": "true"}');
select pg_temp.ok('an older patient can agree', pg_temp.agreed('Older Patient'));
select pg_temp.edit('Older Patient', '{}');
select pg_temp.ok('an older app page keeps the patient answer', pg_temp.agreed('Older Patient'));
select pg_temp.edit('Agrees', '{"whatsapp_consent": "false"}');
select pg_temp.ok('the patient can take it back', not pg_temp.agreed('Agrees'));
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.ok('the therapist sees the changed answer', (select bool_and(not (x->>'whatsapp_agreed')::boolean) from jsonb_array_elements(public.therapist_visits('visiting_therapist', now(), now() + interval '30 day')) x where x->>'patient_name' = 'Agrees'));

reset role;
select pg_temp.ok('the agreement helper is closed', not has_function_privilege('authenticated', 'app_private.whatsapp_agreed(public.patients)', 'execute'));
select pg_temp.ok('visitors cannot call the functions', not has_function_privilege('anon', 'public.register_patient(text,uuid,jsonb,jsonb,jsonb)', 'execute') and not has_function_privilege('anon', 'public.save_lead(text,uuid,jsonb,date)', 'execute'));
select pg_temp.ok('the inner functions are closed', not has_function_privilege('authenticated', f, 'execute')) from unnest(array['app_private.write_patient(uuid,uuid,jsonb,uuid)', 'app_private.write_booking(uuid,uuid,jsonb)', 'app_private.booking_card(uuid)', 'app_private.is_lead(uuid)', 'app_private.booking_is_open(public.booking_requests)']) f;
select count(*) || ' checks passed' as result from results;
rollback;
