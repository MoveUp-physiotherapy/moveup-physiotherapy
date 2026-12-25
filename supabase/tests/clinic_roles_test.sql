-- Checks that each role can reach only its own data. Uses made-up people and rolls everything back.
-- Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/clinic_roles_test.sql
begin;
-- These patients have no assessment. That rule has its own test, soap_assessment_test.sql.
create or replace function app_private.require_assessed(p_patient uuid) returns void language plpgsql stable security definer set search_path = '' as $$ begin end $$;

create temp table results (name text);
grant all on results to authenticated;

create function pg_temp.act_as(p uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true) $$;
create function pg_temp.ok(p_name text, p_pass boolean) returns void language plpgsql as $$
begin if p_pass is not true then raise exception 'FAILED: %', p_name; end if; insert into results values (p_name); end $$;
create function pg_temp.denied(p_name text, p_sql text, p_match text default null) returns void language plpgsql as $$
declare v_message text;
begin
  begin execute p_sql; exception when others then v_message := sqlerrm; end;
  if v_message is null then raise exception 'FAILED, this was allowed: %', p_name; end if;
  if p_match is not null and v_message not ilike '%' || p_match || '%' then raise exception 'FAILED: % (wrong error: %)', p_name, v_message; end if;
  insert into results values (p_name);
end $$;

-- Two clinics. 01 owner A, 02 reception, 03 clinic therapist, 04 visiting therapist, 05 both, 09 owner B.
insert into auth.users (id, email, encrypted_password)
select ('00000000-0000-4000-8000-0000000000' || n)::uuid, 'person' || n || '@example.test', 'hash-' || n
from unnest(array['01', '02', '03', '04', '05', '09']) n;
insert into public.workspaces (id, owner_user_id, name) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000001', 'Clinic A'),
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', '00000000-0000-4000-8000-000000000009', 'Clinic B');
insert into public.profiles (id, full_name, role, workspace_id) values
  ('00000000-0000-4000-8000-000000000001', 'Owner A', 'admin', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'),
  ('00000000-0000-4000-8000-000000000009', 'Owner B', 'physiotherapist', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002');
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'Reception', '', array['receptionist']);
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 'Clinic Therapist', '', array['clinical_therapist']);
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000004', 'Visiting Therapist', '', array['visiting_therapist']);
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000005', 'Both Roles', '', array['clinical_therapist', 'visiting_therapist']);

insert into public.patients (id, workspace_id, full_name, phone, default_session_fee) values
  ('00000000-0000-4000-8000-000000000101', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Patient One', '1111111', 700),
  ('00000000-0000-4000-8000-000000000102', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Patient Two', '2222222', 500),
  ('00000000-0000-4000-8000-000000000109', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', 'Patient Of B', '9999999', 900);
insert into public.treatment_plans (workspace_id, patient_id, therapist_id, diagnosis) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000001', 'Private diagnosis');
-- 201 home visit now (04), 202 clinic visit now (05), 203 home visit later (05), 204 home visit tomorrow (04), 209 clinic B
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type) values
  ('00000000-0000-4000-8000-000000000201', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000004', now() - interval '10 min', now() + interval '50 min', 'Home One', 'Exercise', 'confirmed', 'home'),
  ('00000000-0000-4000-8000-000000000202', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000005', now() - interval '10 min', now() + interval '20 min', 'Clinic', 'Exercise', 'confirmed', 'clinic'),
  ('00000000-0000-4000-8000-000000000203', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000005', now() + interval '3 hour', now() + interval '4 hour', 'Home One', 'Exercise', 'confirmed', 'home'),
  ('00000000-0000-4000-8000-000000000204', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000004', now() + interval '1 day', now() + interval '25 hour', 'Home Two', 'Exercise', 'confirmed', 'home'),
  ('00000000-0000-4000-8000-000000000209', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', '00000000-0000-4000-8000-000000000109', '00000000-0000-4000-8000-000000000009', now(), now() + interval '1 hour', 'Home B', 'Exercise', 'confirmed', 'home');
insert into public.booking_requests (id, workspace_id, patient_name, phone, area, service) values
  ('00000000-0000-4000-8000-000000000301', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Web Person', '3333333', 'Area', 'Service'),
  ('00000000-0000-4000-8000-000000000309', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', 'Web Person B', '3333339', 'Area', 'Service');
insert into public.payments (workspace_id, patient_id, amount, payment_method) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', 1234, 'cash');

-- The check-in rule has its own test in attendance_and_check_ins_test.sql.
insert into public.workspace_role_permissions (workspace_id, role, permission, allowed) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'visiting_therapist', 'checkin.required', false);

set local role authenticated;

-- Temporary password blocks work until it is changed
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select pg_temp.ok('new staff must change password', (public.my_access()->>'must_change_password')::boolean);
select pg_temp.denied('no data on a temporary password', 'select public.reception_data(now() - interval ''1 day'', now() + interval ''2 day'')', 'own password');
reset role;
update auth.users set encrypted_password = 'own-' || id where email in ('person02@example.test', 'person03@example.test', 'person04@example.test', 'person05@example.test');
set local role authenticated;
select pg_temp.ok('own password opens the account', not (public.my_access()->>'must_change_password')::boolean);

-- Staff cannot read or write any table directly
do $$
declare t record; v_count bigint; v_user text;
begin
  foreach v_user in array array['02', '03', '04', '05'] loop
    perform pg_temp.act_as(('00000000-0000-4000-8000-0000000000' || v_user)::uuid);
    for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'subscription_plans' loop
      begin execute format('select count(*) from public.%I', t.tablename) into v_count;
      exception when insufficient_privilege then v_count := 0; end;
      perform pg_temp.ok(format('staff %s reads nothing from %s', v_user, t.tablename), v_count = 0);
    end loop;
    perform pg_temp.denied('staff ' || v_user || ' cannot insert a payment', $q$insert into public.payments (workspace_id, patient_id, amount, payment_method) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', 1, 'cash')$q$, 'row-level security');
    perform pg_temp.denied('staff ' || v_user || ' cannot give themselves a role', format($q$insert into public.staff_role_assignments (workspace_id, user_id, role) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-0000000000%s', 'receptionist')$q$, v_user), 'permission denied');
    perform pg_temp.denied('staff ' || v_user || ' cannot open the team page', 'select public.team_overview()', 'owner');
    perform pg_temp.denied('staff ' || v_user || ' cannot change switches', $q$select public.set_role_permission('receptionist', 'payments.record', true)$q$, 'owner');
    perform pg_temp.denied('staff ' || v_user || ' cannot call the server functions', format($q$select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000%s', 'x', '', array['receptionist'])$q$, v_user), 'permission denied');
    perform pg_temp.denied('staff ' || v_user || ' cannot use the old appointment function', $q$select public.save_appointment(null, '00000000-0000-4000-8000-000000000101', null, now(), now() + interval '1 hour', 'abc', 'abc')$q$, 'Not authorised');
  end loop;
end $$;
do $$ declare v integer; begin
  perform pg_temp.act_as('00000000-0000-4000-8000-000000000004');
  update public.profiles set role = 'admin' where id = '00000000-0000-4000-8000-000000000004'; get diagnostics v = row_count;
  perform pg_temp.ok('staff cannot make themselves owner', v = 0);
end $$;

-- Reception
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
create temp table rec as select public.reception_data(now() - interval '1 day', now() + interval '2 day') d;
select pg_temp.ok('reception sees only own clinic appointments', jsonb_array_length(d->'appointments') = 4) from rec;
select pg_temp.ok('reception sees only own clinic patients', jsonb_array_length(d->'patients') = 2) from rec;
select pg_temp.ok('reception sees only own clinic bookings', jsonb_array_length(d->'bookings') = 1) from rec;
select pg_temp.ok('reception gets no diagnosis or payment data', d::text not ilike '%diagnosis%' and d::text not like '%1234%') from rec;
select pg_temp.denied('payments are off by default', $q$select public.reception_record_payment('00000000-0000-4000-8000-000000000101', 10, 'cash')$q$, 'switched this off');
select pg_temp.denied('reception cannot use another clinic''s patient', $q$select public.reception_save_appointment(null, '00000000-0000-4000-8000-000000000109', '00000000-0000-4000-8000-000000000004', now() + interval '2 day', now() + interval '49 hour', 'home', 'Address', 'Exercise')$q$, 'Choose a patient');
select pg_temp.denied('reception cannot edit another clinic''s patient', $q$select public.reception_save_patient('00000000-0000-4000-8000-000000000109', '{"full_name":"Changed","phone":"1234567","referral_source":"Doctor","referring_doctor":"Dr. Test","default_session_fee":"1"}')$q$, 'not found');
select pg_temp.denied('reception cannot close another clinic''s booking', $q$select public.reception_set_booking_status('00000000-0000-4000-8000-000000000309', 'cancelled')$q$, 'not found');
select pg_temp.denied('home visit needs a visiting therapist', $q$select public.reception_save_appointment(null, '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000003', now() + interval '2 day', now() + interval '49 hour', 'home', 'Address', 'Exercise')$q$, 'visiting therapist');
select pg_temp.denied('receptionist is not a therapist', $q$select public.reception_save_appointment(null, '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000002', now() + interval '2 day', now() + interval '49 hour', 'clinic', 'Address', 'Exercise')$q$, 'clinical therapist');
select pg_temp.denied('clash is refused', $q$select public.reception_save_appointment(null, '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000004', now() + interval '1 day', now() + interval '25 hour', 'home', 'Address', 'Exercise')$q$, 'already has a visit');
create temp table made as select public.reception_save_appointment(null, '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000003', now() + interval '2 day', now() + interval '49 hour', 'clinic', 'Clinic', 'Exercise') id;
select public.reception_save_appointment(id, '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000005', now() + interval '3 day', now() + interval '73 hour', 'home', 'Home One', 'Exercise') from made;
select pg_temp.denied('cancelling needs a reason', format($q$select public.reception_set_appointment_status(%L, 'cancelled', '')$q$, id), 'reason') from made;
select pg_temp.denied('no early no-show', format($q$select public.reception_set_appointment_status(%L, 'no_show', 'Did not come')$q$, id), 'after the visit time') from made;
select pg_temp.denied('reception cannot complete a visit', format($q$select public.reception_set_appointment_status(%L, 'completed', 'Done')$q$, id), 'Unsupported') from made;
select public.reception_set_appointment_status(id, 'cancelled', 'Patient travelling') from made;
select pg_temp.ok('reception cancelled with reason', exists (select 1 from jsonb_array_elements(public.reception_data(now(), now() + interval '9 day')->'appointments') a where a->>'status' = 'cancelled' and a->>'reason' = 'Patient travelling'));
select pg_temp.denied('closed appointment stays closed', format($q$select public.reception_set_appointment_status(%L, 'confirmed')$q$, id), 'open appointment') from made;
create temp table reg as select public.reception_save_patient(null, '{"full_name":"Web Person","phone":"3333333","address":"Area","referral_source":"Doctor","referring_doctor":"Dr. Test","default_session_fee":"600"}', '00000000-0000-4000-8000-000000000301') id;
select pg_temp.ok('a registered person without an appointment stays in Bookings', d->0->>'patient_id' = id::text and jsonb_array_length(d) = 1) from reg, (select public.reception_data(now(), now())->'bookings' d) x;

-- Visiting therapist
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
create temp table vis as select public.therapist_visits('visiting_therapist', now() - interval '1 day', now() + interval '9 day') d;
select pg_temp.ok('visiting therapist sees own two visits', jsonb_array_length(d) = 2) from vis;
select pg_temp.ok('phone and diagnosis for assigned visit', d->0->>'phone' = '1111111' and d->0->>'diagnosis' = 'Private diagnosis') from vis;
select pg_temp.ok('therapist never gets a fee', d::text not like '%700%' and d::text not ilike '%fee%' and d::text not ilike '%charge%') from vis;
select pg_temp.denied('visiting therapist cannot open the clinical screen', $q$select public.therapist_visits('clinical_therapist', now(), now())$q$, 'access');
select pg_temp.denied('visiting therapist cannot open reception', $q$select public.reception_data(now(), now())$q$, 'access');
select pg_temp.denied('cannot complete another person''s visit', $q$select public.therapist_complete_visit('visiting_therapist', '00000000-0000-4000-8000-000000000203')$q$, 'not assigned');
select pg_temp.denied('cannot complete early', $q$select public.therapist_complete_visit('visiting_therapist', '00000000-0000-4000-8000-000000000204')$q$, 'start time');
select pg_temp.ok('completes own visit', (public.therapist_complete_visit('visiting_therapist', '00000000-0000-4000-8000-000000000201')->>'session_number')::int = 1);
select pg_temp.denied('cannot complete twice', $q$select public.therapist_complete_visit('visiting_therapist', '00000000-0000-4000-8000-000000000201')$q$, 'already closed');
select pg_temp.ok('patient list is only assigned patients', (select count(*) from jsonb_array_elements(public.therapist_patients('visiting_therapist'))) = 1);

-- One person, two roles, kept apart
select pg_temp.act_as('00000000-0000-4000-8000-000000000005');
select pg_temp.ok('two roles offered', jsonb_array_length(public.my_access()->'roles') = 2);
select pg_temp.ok('clinical screen has only the clinic visit', (select jsonb_agg(v->>'id') from jsonb_array_elements(public.therapist_visits('clinical_therapist', now() - interval '1 day', now() + interval '1 day')) v) = '["00000000-0000-4000-8000-000000000202"]');
select pg_temp.ok('visiting screen has only the home visit', (select jsonb_agg(v->>'id') from jsonb_array_elements(public.therapist_visits('visiting_therapist', now() - interval '1 day', now() + interval '1 day')) v) = '["00000000-0000-4000-8000-000000000203"]');
select pg_temp.denied('clinic visit cannot be completed from the visiting role', $q$select public.therapist_complete_visit('visiting_therapist', '00000000-0000-4000-8000-000000000202')$q$, 'not assigned');

-- Owner
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select pg_temp.ok('owner flag', (public.my_access()->>'is_owner')::boolean);
select pg_temp.ok('owner still reads own tables only', (select count(*) from public.patients) = 3 and (select count(*) from public.payments) = 1);
select pg_temp.ok('charge was recorded for the owner', (select session_charge = 700 and billing_status = 'billed' from public.session_records));
select pg_temp.ok('team lists five people of own clinic', jsonb_array_length(public.team_overview()->'staff') = 5);
select pg_temp.denied('role with open visits cannot be removed', $q$select public.save_staff_member('00000000-0000-4000-8000-000000000004', 'Visiting Therapist', '', array['receptionist'], true)$q$, 'open home visit');
select pg_temp.denied('owner cannot touch another clinic''s person', $q$select public.save_staff_member('00000000-0000-4000-8000-000000000009', 'Name', '', array['receptionist'], true)$q$, 'not in your team');
select pg_temp.denied('unknown switch is refused', $q$select public.set_role_permission('receptionist', 'everything', true)$q$);
select pg_temp.denied('unknown role is refused', $q$select public.save_staff_member('00000000-0000-4000-8000-000000000002', 'Reception', '', array['boss'], true)$q$);
update public.patients set assigned_therapist = '00000000-0000-4000-8000-000000000004' where id = '00000000-0000-4000-8000-000000000101';
select pg_temp.denied('patient cannot be assigned to reception', $q$update public.patients set assigned_therapist = '00000000-0000-4000-8000-000000000002'$q$, 'not a therapist');
select public.set_role_permission('receptionist', 'payments.record', true);
select public.set_role_permission('receptionist', 'bookings.manage', false);
select public.set_role_permission('visiting_therapist', 'patients.phone', false);
select public.set_role_permission('visiting_therapist', 'patients.diagnosis', false);
select public.set_role_permission('visiting_therapist', 'visits.complete', false);
select pg_temp.ok('changes are in the audit log', (select count(*) from public.workspace_audit_log where action = 'role_permission_changed') = 5);

select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select pg_temp.ok('payment works after the switch is on', public.reception_record_payment('00000000-0000-4000-8000-000000000101', 10, 'cash') is not null);
select pg_temp.denied('bookings stop after the switch is off', $q$select public.reception_set_booking_status('00000000-0000-4000-8000-000000000301', 'cancelled')$q$, 'switched this off');
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.ok('phone and diagnosis disappear after the switch is off', public.therapist_visits('visiting_therapist', now() - interval '1 day', now() + interval '9 day')::text not like '%1111111%'
  and (public.therapist_visits('visiting_therapist', now() - interval '1 day', now() + interval '9 day')->0->>'diagnosis') is null);
select pg_temp.ok('assigned patient appears without a visit', public.therapist_patients('visiting_therapist')::text like '%Patient One%' and public.therapist_patients('visiting_therapist')::text not like '%1111111%');
select pg_temp.denied('completing stops after the switch is off', $q$select public.therapist_complete_visit('visiting_therapist', '00000000-0000-4000-8000-000000000204')$q$, 'switched this off');

-- Switches of one clinic do not change another clinic, and owner B sees nothing of clinic A
select pg_temp.act_as('00000000-0000-4000-8000-000000000009');
select pg_temp.ok('second clinic is isolated', (select count(*) from public.patients) = 1 and jsonb_array_length(public.team_overview()->'staff') = 1
  and (select count(*) from public.staff_role_assignments) = 0 and (select count(*) from public.workspace_role_permissions) = 0);
select pg_temp.ok('second clinic keeps default switches', exists (select 1 from jsonb_array_elements(public.team_overview()->'permissions') x where x->>'permission' = 'payments.record' and not (x->>'allowed')::boolean));

-- An owner whose profile role is 'physiotherapist' (Owner B) has the full owner view and can use every owner action
select pg_temp.ok('physiotherapist owner is the owner', (public.my_access()->>'is_owner')::boolean and not (public.my_access()->>'must_change_password')::boolean);
select public.set_role_permission('receptionist', 'payments.record', true);
select pg_temp.ok('physiotherapist owner can change a switch', exists (select 1 from jsonb_array_elements(public.team_overview()->'permissions') x where x->>'permission' = 'payments.record' and (x->>'allowed')::boolean));
select pg_temp.denied('a normal booking cannot overlap', $q$insert into public.appointments (patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type) values ('00000000-0000-4000-8000-000000000109', '00000000-0000-4000-8000-000000000009', now(), now() + interval '30 min', 'Home', 'Exercise')$q$, 'CONFLICT');
select pg_temp.denied('overlap needs a reason', $q$select public.owner_book_overlap(null, '00000000-0000-4000-8000-000000000109', '00000000-0000-4000-8000-000000000009', now(), now() + interval '30 min', 'home', 'Same place', 'Exercise', 'abc')$q$, 'reason');
select pg_temp.denied('overlap stays in the own clinic', $q$select public.owner_book_overlap(null, '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000009', now(), now() + interval '30 min', 'home', 'Same place', 'Exercise', 'Same family')$q$, 'patient');
select pg_temp.denied('overlap cannot change a visit of another clinic', $q$select public.owner_book_overlap('00000000-0000-4000-8000-000000000204', '00000000-0000-4000-8000-000000000109', '00000000-0000-4000-8000-000000000009', now(), now() + interval '30 min', 'home', 'Same place', 'Exercise', 'Same family')$q$, 'not found');
select public.owner_book_overlap(null, '00000000-0000-4000-8000-000000000109', '00000000-0000-4000-8000-000000000009', now(), now() + interval '30 min', 'clinic', 'Same place', 'Exercise', 'Same family');
select pg_temp.ok('physiotherapist owner booked an overlap and the place is kept', (select count(*) from public.appointments where visit_type = 'clinic' and visit_address = 'Same place') = 1);
select pg_temp.denied('one overlap does not open the next', $q$insert into public.appointments (patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type) values ('00000000-0000-4000-8000-000000000109', '00000000-0000-4000-8000-000000000009', now(), now() + interval '30 min', 'Home', 'Exercise')$q$, 'CONFLICT');
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select pg_temp.denied('overlap still needs the matching role', $q$select public.owner_book_overlap(null, '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000004', now(), now() + interval '30 min', 'clinic', 'Same place', 'Exercise', 'Same family')$q$, 'clinical therapist role');
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select pg_temp.denied('reception cannot book an overlap', $q$select public.owner_book_overlap(null, '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000004', now(), now() + interval '30 min', 'home', 'Same place', 'Exercise', 'Same family')$q$, 'owner');

-- Deactivated staff lose access at once
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select public.save_staff_member('00000000-0000-4000-8000-000000000004', 'Visiting Therapist', '', array['visiting_therapist'], false);
select pg_temp.denied('no new visit for a deactivated therapist', $q$insert into public.appointments (patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type) values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000004', now() + interval '20 day', now() + interval '481 hour', 'Home', 'Exercise')$q$, 'not active');
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.ok('deactivated person has no access', public.my_access() is null);
select pg_temp.denied('deactivated person gets no visits', $q$select public.therapist_visits('visiting_therapist', now(), now())$q$, 'access');

-- Signed-out visitors
reset role;
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$ begin
  begin perform public.my_access(); raise exception 'FAILED: anon can call my_access'; exception when insufficient_privilege then null; end;
  begin perform public.reception_data(now(), now()); raise exception 'FAILED: anon can call reception_data'; exception when insufficient_privilege then null; end;
  begin perform public.staff_admin_register(null, null, '', '', '{}'); raise exception 'FAILED: anon can add staff'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.staff_role_assignments; raise exception 'FAILED: anon can read roles'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- The server functions refuse a person who is not an owner, and a person of another clinic
select pg_temp.denied('server refuses a non-owner', $q$select public.staff_admin_check('00000000-0000-4000-8000-000000000002')$q$, 'owner');
select pg_temp.denied('server refuses a reset in another clinic', $q$select public.staff_admin_check('00000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-000000000003')$q$, 'not in your team');
select pg_temp.denied('server refuses a reset of an owner', $q$select public.staff_admin_check('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001')$q$, 'not in your team');

select count(*) || ' checks passed' as result from results;
rollback;
