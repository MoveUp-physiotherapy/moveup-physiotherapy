-- Checks session counts, charges, patient numbers, balances and who can see them. Uses made-up people and rolls everything back.
-- Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/session_billing_test.sql
begin;
-- These patients have no assessment. That rule has its own test, soap_assessment_test.sql.
create or replace function app_private.require_assessed(p_patient uuid) returns void language plpgsql stable security definer set search_path = '' as $$ begin end $$;

create temp table results (name text);
grant all on results to authenticated;
create function pg_temp.act_as(p text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000000' || p, 'role', 'authenticated')::text, true) $$;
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
create function pg_temp.id(p text) returns uuid language sql as $$ select ('00000000-0000-4000-8000-000000000' || p)::uuid $$;
create function pg_temp.reception_patient(p text) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.reception_data(now(), now())->'patients') x where x->>'id' = pg_temp.id(p)::text $$;
create function pg_temp.complete(p text) returns jsonb language sql as $$ select public.therapist_complete_visit('clinical_therapist', pg_temp.id(p)) $$;

-- Clinic A: 01 owner, 02 reception, 03 clinic therapist. Clinic B: 09 owner with role 'physiotherapist', 08 clinic therapist.
insert into auth.users (id, email, encrypted_password)
select pg_temp.id('0' || n), 'person' || n || '@example.test', 'hash-' || n from unnest(array['01', '02', '03', '08', '09']) n;
insert into public.workspaces (id, owner_user_id, name) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('001'), 'Clinic A'), ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', pg_temp.id('009'), 'Clinic B');
insert into public.profiles (id, full_name, role, workspace_id) values
  (pg_temp.id('001'), 'Owner A', 'admin', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'), (pg_temp.id('009'), 'Owner B', 'physiotherapist', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002');
select public.staff_admin_register(pg_temp.id('001'), pg_temp.id('002'), 'Reception', '', array['receptionist']);
select public.staff_admin_register(pg_temp.id('001'), pg_temp.id('003'), 'Therapist', '', array['clinical_therapist']);
select public.staff_admin_register(pg_temp.id('009'), pg_temp.id('008'), 'Therapist B', '', array['clinical_therapist']);
update auth.users set encrypted_password = 'own-' || id;

insert into public.patients (id, workspace_id, full_name, phone, default_session_fee) values
  (pg_temp.id('101'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Asha One', '1111111', 700),
  (pg_temp.id('102'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Bharat Two', '2222222', null),
  (pg_temp.id('109'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', 'Patient Of B', '9999999', 900);
-- 2x1 to 2x4: visits of patient 101 on four days. 211 to 213: patient 102. 219: clinic B.
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type)
select pg_temp.id(n), w::uuid, pg_temp.id(p), pg_temp.id(t), now() - d, now() - d + interval '30 min', 'Clinic', 'Exercise', 'confirmed', 'clinic'
from (values ('201', '101', '003', interval '40 day', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'), ('202', '101', '003', interval '30 day', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'),
  ('203', '101', '003', interval '5 day', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'), ('204', '101', '003', interval '1 hour', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'),
  ('211', '102', '003', interval '3 day', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'), ('212', '102', '003', interval '2 day', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'),
  ('219', '109', '008', interval '2 day', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002')) x(n, p, t, d, w);
insert into public.treatment_plans (workspace_id, patient_id, therapist_id, diagnosis) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', pg_temp.id('109'), pg_temp.id('008'), 'Neck pain');

set local role authenticated;

-- Patient numbers
select pg_temp.act_as('01');
select pg_temp.ok('numbers count up inside one clinic', (select array_agg(patient_number order by id) from public.patients) = array[1, 2]);
update public.patients set patient_number = 77 where id = pg_temp.id('101');
select pg_temp.ok('a patient number cannot be changed', (select patient_number from public.patients where id = pg_temp.id('101')) = 1);
insert into public.patients (id, full_name, phone, patient_number) values (pg_temp.id('103'), 'Third', '3333333', 1);
select pg_temp.ok('the server chooses the number', (select patient_number from public.patients where id = pg_temp.id('103')) = 3);
reset role;
delete from public.patients where id = pg_temp.id('103');
set local role authenticated;
insert into public.patients (id, full_name, phone) values (pg_temp.id('104'), 'Fourth', '4444444');
select pg_temp.ok('a deleted number is not given again', (select patient_number from public.patients where id = pg_temp.id('104')) = 4);
select pg_temp.act_as('09');
select pg_temp.ok('another clinic has its own numbers', (select patient_number from public.patients) = 1);

-- Fees
select pg_temp.act_as('03');
select pg_temp.ok('no plan: counts all sessions', pg_temp.complete('211') = '{"session_number": 1, "sessions_planned": null}');
select pg_temp.act_as('01');
select pg_temp.ok('no fee anywhere: unbilled, no amount', (select billing_status = 'unbilled' and session_charge is null from public.session_records where appointment_id = pg_temp.id('211')));
select public.save_billing_settings(500, ' 1 Sample Road ', '', null);
select pg_temp.ok('clinic fee and address are saved', (select default_session_fee = 500 and address = '1 Sample Road' and phone is null from public.clinic_settings));
select pg_temp.ok('fee change is in the audit log', (select count(*) from public.workspace_audit_log where action = 'clinic_fee_changed') = 1);
select pg_temp.denied('no negative clinic fee', 'select public.save_billing_settings(-1, null, null, null)', '0 or more');
select pg_temp.act_as('03');
select pg_temp.complete('212'); select pg_temp.complete('201'); select pg_temp.complete('202'); select pg_temp.complete('203');
select pg_temp.act_as('01');
select pg_temp.ok('clinic fee is used when the patient has none', (select billing_status = 'billed' and session_charge = 500 from public.session_records where appointment_id = pg_temp.id('212')));
select pg_temp.ok('own fee wins over the clinic fee', (select session_charge = 700 from public.session_records where appointment_id = pg_temp.id('201')));
select public.save_billing_settings(650, null, null, null);
update public.patients set default_session_fee = 800 where id = pg_temp.id('101');
select pg_temp.ok('a new fee does not change old sessions', (select array_agg(session_charge order by session_date) from public.session_records where patient_id = pg_temp.id('101')) = array[700, 700, 700]::numeric[]
  and (select session_charge from public.session_records where appointment_id = pg_temp.id('212')) = 500);

-- Charge of one session
select public.set_session_charge((select id from public.session_records where appointment_id = pg_temp.id('211')), 450, 'billed');
select pg_temp.ok('a missing charge can be filled', (select session_charge = 450 and billing_status = 'billed' from public.session_records where appointment_id = pg_temp.id('211')));
select pg_temp.denied('a change needs a reason', $q$select public.set_session_charge((select id from public.session_records where appointment_id = pg_temp.id('211')), 400, 'billed')$q$, 'reason');
select pg_temp.denied('charged needs an amount', $q$select public.set_session_charge((select id from public.session_records where appointment_id = pg_temp.id('211')), null, 'billed', 'Because')$q$, 'Enter the charge');
select pg_temp.denied('no other billing status', $q$select public.set_session_charge((select id from public.session_records where appointment_id = pg_temp.id('211')), 1, 'package_covered', 'Because')$q$, 'Choose');
select public.set_session_charge((select id from public.session_records where appointment_id = pg_temp.id('203')), 700, 'waived', 'Goodwill');
select pg_temp.ok('old charge and reason are in the audit log', (select before_data->>'billing_status' = 'billed' and reason = 'Goodwill' from public.workspace_audit_log where action = 'session_charge_changed' order by id desc limit 1));

-- Courses
select public.save_session_plan(null, pg_temp.id('101'), 10, (now() - interval '45 day')::date);
select pg_temp.ok('progress in the first course', public.owner_session_progress(pg_temp.id('101'), now()) = '{"number": 3, "done": 3, "planned": 10}');
select public.save_session_plan(null, pg_temp.id('101'), 6, (now() - interval '10 day')::date);
select pg_temp.ok('a new course starts again at 1', public.owner_session_progress(pg_temp.id('101'), now()) = '{"number": 1, "done": 1, "planned": 6}');
select pg_temp.ok('the old course keeps its numbers', public.owner_session_progress(pg_temp.id('101'), now() - interval '40 day') = '{"number": 1, "done": 2, "planned": 10}');
select pg_temp.denied('two courses cannot start on one day', $q$select public.save_session_plan(null, pg_temp.id('101'), 5, (now() - interval '10 day')::date)$q$, 'same day');
select pg_temp.denied('a plan needs a real number', $q$select public.save_session_plan(null, pg_temp.id('101'), 0, now()::date)$q$, '1 to 500');
select public.save_session_plan((select id from public.session_plans where total_sessions = 6), pg_temp.id('101'), 8, (now() - interval '10 day')::date);
select pg_temp.ok('a plan can be corrected', public.owner_session_progress(pg_temp.id('101'), now())->>'planned' = '8');
select pg_temp.denied('no direct change of a plan', 'update public.session_plans set total_sessions = 1', 'permission denied');
select pg_temp.denied('no plan for a patient of another clinic', $q$select public.save_session_plan(null, pg_temp.id('109'), 5, now()::date)$q$, 'Choose a patient');
select pg_temp.denied('no count for a patient of another clinic', $q$select public.owner_session_progress(pg_temp.id('109'), now())$q$, 'Choose a patient');

-- Therapist: counts, never money
select pg_temp.act_as('03');
select pg_temp.ok('completing a visit moves the count', pg_temp.complete('204') = '{"session_number": 2, "sessions_planned": 8}');
select pg_temp.ok('visit list has the number of its own course', (select x->>'session_number' = '2' and x->>'sessions_planned' = '10' from jsonb_array_elements(public.therapist_visits('clinical_therapist', now() - interval '50 day', now())) x where x->>'id' = pg_temp.id('202')::text));
select pg_temp.ok('no amount in the visit list', public.therapist_visits('clinical_therapist', now() - interval '50 day', now())::text !~* 'fee|charge|balance|"(500|700|800)"');
select pg_temp.ok('no amount in the patient list', public.therapist_patients('clinical_therapist')::text !~* 'fee|charge|balance');
select pg_temp.ok('therapist cannot read sessions, plans or fees', (select count(*) from public.session_records) + (select count(*) from public.session_plans) + (select count(*) from public.clinic_settings) = 0);
select pg_temp.denied('therapist cannot change a charge', $q$select public.set_session_charge(pg_temp.id('201'), 1, 'billed', 'Because')$q$, 'owner');
select pg_temp.denied('therapist cannot change the plan', $q$select public.save_session_plan(null, pg_temp.id('101'), 5, now()::date)$q$, 'owner');
select pg_temp.denied('therapist cannot change the clinic fee', 'select public.save_billing_settings(1, null, null, null)', 'owner');
select pg_temp.denied('helpers are closed', $q$select app_private.patient_balance(pg_temp.id('101'))$q$, 'permission denied');
select pg_temp.denied('progress helper is closed', $q$select * from app_private.session_progress(pg_temp.id('109'), now())$q$, 'permission denied');

-- Reception
select pg_temp.act_as('02');
select pg_temp.ok('reception sees the count and number', pg_temp.reception_patient('101') @> '{"sessions_done": 2, "sessions_planned": 8, "patient_number": 1}');
select pg_temp.ok('balance is hidden by default', pg_temp.reception_patient('101')->'balance' = 'null');
select pg_temp.ok('clinic fee is offered', (public.reception_data(now(), now())->>'clinic_session_fee')::numeric = 650);
select pg_temp.denied('other source needs words', $q$select public.reception_save_patient(null, '{"full_name":"New One","phone":"5555555","referral_source":"Other"}')$q$, 'Describe');
select pg_temp.denied('doctor referral needs the doctor', $q$select public.reception_save_patient(null, '{"full_name":"New One","phone":"5555555","referral_source":"Doctor referral"}')$q$, 'doctor');
select pg_temp.ok('empty fee is accepted when the clinic has one', public.reception_save_patient(null, '{"full_name":"New One","phone":"5555555","referral_source":"Website","default_session_fee":""}') is not null);
select pg_temp.act_as('01');
select pg_temp.ok('and stays empty', (select default_session_fee is null and referral_source = 'Website' from public.patients where full_name = 'New One'));
select public.set_role_permission('receptionist', 'balances.view', true);
insert into public.payments (patient_id, amount, payment_method) values (pg_temp.id('101'), 1000, 'cash');
insert into public.payments (patient_id, amount, payment_method, status) values (pg_temp.id('101'), 9000, 'cash', 'void');
select public.save_billing_settings(0, null, null, null);
select pg_temp.act_as('02');
-- 700 + 700 + waived + 800 - 1000
select pg_temp.ok('balance leaves out waived sessions and void payments', (pg_temp.reception_patient('101')->>'balance')::numeric = 1200);
select pg_temp.denied('empty fee is refused when the clinic has none', $q$select public.reception_save_patient(null, '{"full_name":"New Two","phone":"6666666","referral_source":"Website","default_session_fee":""}')$q$, 'no usual fee');

-- Owner whose role is 'physiotherapist' sees the work of staff
select pg_temp.act_as('01');
select set_config('test.session_of_a', (select id::text from public.session_records where appointment_id = pg_temp.id('201')), true);
select pg_temp.act_as('08'); select pg_temp.complete('219');
select pg_temp.act_as('09');
select pg_temp.ok('owner B sees the session and diagnosis of staff', (select count(*) from public.session_records) = 1 and (select count(*) from public.treatment_plans) = 1);
select public.save_billing_settings(300, null, null, null);
select pg_temp.ok('owner B sets a fee where no settings row existed', (select default_session_fee from public.clinic_settings) = 300);
select public.set_session_charge((select id from public.session_records), 850, 'billed', 'Discount');
select pg_temp.ok('owner B corrects a charge of staff', (select session_charge from public.session_records) = 850);
select pg_temp.denied('owner B cannot change a charge of clinic A', $q$select public.set_session_charge(current_setting('test.session_of_a')::uuid, 1, 'billed', 'Because')$q$, 'not found');
select pg_temp.ok('owner B sees no plan of clinic A', (select count(*) from public.session_plans) = 0);
select pg_temp.act_as('01');
select public.delete_session_plan((select id from public.session_plans where total_sessions = 8));
select pg_temp.ok('without the second course the first one goes on', public.owner_session_progress(pg_temp.id('101'), now()) = '{"number": 4, "done": 4, "planned": 10}');

reset role;
select count(*) || ' checks passed' as result from results;
rollback;
