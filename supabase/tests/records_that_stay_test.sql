-- Checks one-step completion, undo of a completion, and that payments, sessions and the audit log cannot be removed or rewritten. Uses made-up people and rolls everything back.
-- Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/records_that_stay_test.sql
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

-- Complete in one step
select pg_temp.act_as('01');
select pg_temp.denied('a charge is needed', $q$select public.owner_complete_visit(pg_temp.id('201'), null, 'billed')$q$, 'Enter the charge');
select pg_temp.denied('a charge below 0 is refused', $q$select public.owner_complete_visit(pg_temp.id('201'), -1, 'billed')$q$, 'Enter the charge');
select pg_temp.denied('an unknown billing choice is refused', $q$select public.owner_complete_visit(pg_temp.id('201'), 1, 'later')$q$, 'Choose charged');
select public.owner_complete_visit(pg_temp.id('201'), 700, 'billed');
select pg_temp.ok('the visit is completed', (select status from public.appointments where id = pg_temp.id('201')) = 'completed');
select pg_temp.ok('its session has the charge and the therapist', (select (session_charge, billing_status, therapist_id) = (700, 'billed', pg_temp.id('003')) from public.session_records where appointment_id = pg_temp.id('201')));
select pg_temp.denied('not twice', $q$select public.owner_complete_visit(pg_temp.id('201'), 700, 'billed')$q$, 'already marked completed');
select public.owner_complete_visit(pg_temp.id('202'), null, 'waived');
select pg_temp.ok('no charge works', (select billing_status from public.session_records where appointment_id = pg_temp.id('202')) = 'waived');
select pg_temp.denied('a visit of another clinic is not found', $q$select public.owner_complete_visit(pg_temp.id('219'), 1, 'billed')$q$, 'not found');
reset role;
update public.appointments set scheduled_start = now() + interval '1 day', scheduled_end = now() + interval '25 hour' where id = pg_temp.id('204');
create function pg_temp.fail() returns trigger language plpgsql as $f$ begin raise exception 'second half failed'; end $f$;
create trigger a_fail before update of status on public.appointments for each row when (new.id = '00000000-0000-4000-8000-000000000211') execute function pg_temp.fail();
-- 212: an older version of the app saved the session and not the visit.
insert into public.session_records (workspace_id, appointment_id, patient_id, therapist_id, session_date, billing_status) select workspace_id, id, patient_id, therapist_id, scheduled_start, 'unbilled' from public.appointments where id = pg_temp.id('212');
set local role authenticated;
select pg_temp.denied('a visit that has not started stays open', $q$select public.owner_complete_visit(pg_temp.id('204'), 1, 'billed')$q$, 'APPOINTMENT_NOT_STARTED');
select pg_temp.denied('when the second half fails', $q$select public.owner_complete_visit(pg_temp.id('211'), 1, 'billed')$q$, 'second half failed');
select pg_temp.ok('no session is left behind', not exists (select 1 from public.session_records where appointment_id = pg_temp.id('211')));
select public.owner_complete_visit(pg_temp.id('212'), 500, 'billed');
select pg_temp.ok('a half saved visit can be finished', (select a.status = 'completed' and s.session_charge = 500 from public.appointments a join public.session_records s on s.appointment_id = a.id where a.id = pg_temp.id('212')));
select pg_temp.act_as('02');
select pg_temp.denied('reception cannot use it', $q$select public.owner_complete_visit(pg_temp.id('203'), 1, 'billed')$q$, 'Only the clinic owner');
select pg_temp.act_as('03');
select pg_temp.denied('a therapist cannot use it', $q$select public.owner_complete_visit(pg_temp.id('203'), 1, 'billed')$q$, 'Only the clinic owner');
select pg_temp.denied('a therapist cannot undo', $q$select public.owner_undo_completion(pg_temp.id('201'), 'By mistake')$q$, 'Only the clinic owner');
select pg_temp.complete('203');
select pg_temp.ok('the therapist still completes as before', true);
select pg_temp.act_as('09');
select public.owner_complete_visit(pg_temp.id('219'), 900, 'billed');
select pg_temp.ok('an owner with role physiotherapist completes the visit of a therapist', (select status from public.appointments where id = pg_temp.id('219')) = 'completed');
select pg_temp.denied('undo in another clinic is not found', $q$select public.owner_undo_completion(pg_temp.id('201'), 'By mistake')$q$, 'not found');

-- Undo
select pg_temp.act_as('01');
insert into public.payments (id, patient_id, amount, payment_method, payment_date, status) values (pg_temp.id('301'), pg_temp.id('101'), 1000, 'upi', now(), 'completed'), (pg_temp.id('302'), pg_temp.id('101'), 200, 'cash', now(), 'completed');
select pg_temp.denied('undo needs a reason', $q$select public.owner_undo_completion(pg_temp.id('201'), 'no')$q$, 'reason');
select pg_temp.denied('an open visit has nothing to undo', $q$select public.owner_undo_completion(pg_temp.id('204'), 'By mistake')$q$, 'not completed');
select public.owner_undo_completion(pg_temp.id('201'), 'Marked by mistake');
select pg_temp.ok('the visit is open and the session is gone', (select status from public.appointments where id = pg_temp.id('201')) = 'confirmed' and not exists (select 1 from public.session_records where appointment_id = pg_temp.id('201')));
select pg_temp.ok('the full session, the person and the reason are kept', exists (select 1 from public.workspace_audit_log where action = 'session_removed' and actor_user_id = pg_temp.id('001') and reason = 'Marked by mistake' and before_data->>'appointment_id' = pg_temp.id('201')::text and (before_data->>'session_charge')::numeric = 700));
select pg_temp.ok('the reason is on the visit too', exists (select 1 from public.workspace_audit_log where action = 'appointment_status_changed' and entity_id = pg_temp.id('201') and reason = 'Marked by mistake'));
select pg_temp.ok('payments stay', (select sum(amount) from public.payments where patient_id = pg_temp.id('101')) = 1200);
select public.owner_complete_visit(pg_temp.id('201'), 650, 'billed');
select pg_temp.ok('it can be completed again', (select session_charge from public.session_records where appointment_id = pg_temp.id('201')) = 650);

-- Nothing can be deleted or rewritten from the app
select pg_temp.denied('the owner cannot delete from ' || t, format('delete from public.%I', t), 'permission denied')
from unnest(array['payments', 'session_records', 'appointments', 'patients', 'treatment_plans', 'patient_packages', 'patient_visit_schedules', 'booking_requests', 'profiles', 'clinic_settings', 'workspaces', 'workspace_audit_log', 'clinical_assessments']) t;
select pg_temp.denied('the audit log cannot be rewritten', $q$update public.workspace_audit_log set reason = 'x'$q$, 'permission denied');
select pg_temp.denied('nothing can be added to the audit log by hand', $q$insert into public.workspace_audit_log (workspace_id, entity_type, action) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'x', 'x')$q$, 'permission denied');
select pg_temp.denied('a session cannot be changed directly', $q$update public.session_records set session_charge = 1$q$, 'permission denied');
select public.set_session_charge((select id from public.session_records where appointment_id = pg_temp.id('201')), 600, 'billed', 'Wrong charge');
select pg_temp.ok('a charge is still changed with a reason', (select session_charge from public.session_records where appointment_id = pg_temp.id('201')) = 600);
select pg_temp.denied('the amount of a payment stays', $q$update public.payments set amount = 1 where id = pg_temp.id('301')$q$, 'cannot be changed');
select pg_temp.denied('the patient of a payment stays', $q$update public.payments set patient_id = pg_temp.id('102') where id = pg_temp.id('301')$q$, 'cannot be changed');
update public.payments set notes = 'Paid by the son' where id = pg_temp.id('301');
select pg_temp.ok('a note can be added and is logged', exists (select 1 from public.workspace_audit_log where action = 'payment_updated' and entity_id = pg_temp.id('301')));
update public.payments set status = 'void', notes = 'Void reason: twice' where id = pg_temp.id('301');
update public.payments set status = 'refunded', refund_reason = 'Paid extra' where id = pg_temp.id('302');
select pg_temp.ok('void and refund work as before', (select array_agg(status order by id) from public.payments where patient_id = pg_temp.id('101')) = array['void', 'refunded']);
select pg_temp.denied('a void payment stays void', $q$update public.payments set status = 'completed' where id = pg_temp.id('301')$q$, 'already refunded or void');
insert into public.patient_leave_days (patient_id, leave_date, created_by) values (pg_temp.id('101'), current_date, pg_temp.id('001'));
delete from public.patient_leave_days where patient_id = pg_temp.id('101');
select pg_temp.ok('a leave day can still be taken off', not exists (select 1 from public.patient_leave_days where patient_id = pg_temp.id('101')));

-- A visitor without a login
reset role;
select pg_temp.ok('no right on any table for a visitor', not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon' and table_name <> 'subscription_plans'));
create table public.made_later (id int);
select pg_temp.ok('also not on a table made later', not has_table_privilege('anon', 'public.made_later', 'select'));
select pg_temp.ok('a visitor cannot call the new functions', not has_function_privilege('anon', 'public.owner_complete_visit(uuid,numeric,text)', 'execute') and not has_function_privilege('anon', 'public.owner_undo_completion(uuid,text)', 'execute'));

select count(*) || ' checks passed' from results;
rollback;
