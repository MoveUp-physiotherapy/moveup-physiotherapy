-- Checks who can write a patient's diagnosis and treatment. Uses made-up people and rolls everything back.
-- Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/write_treatment_test.sql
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

insert into public.patients (id, workspace_id, full_name, phone, assigned_therapist) values
  ('00000000-0000-4000-8000-000000000101', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Patient One', '1111111', null),
  ('00000000-0000-4000-8000-000000000102', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Patient Two', '2222222', '00000000-0000-4000-8000-000000000003'),
  ('00000000-0000-4000-8000-000000000109', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', 'Patient Of B', '9999999', null);
-- Patient One: 201 completed, 202 with therapist 04, 203 with the owner, 204 cancelled
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type)
select ('00000000-0000-4000-8000-000000000' || n)::uuid, 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', t::uuid,
  now() + d, now() + d + interval '30 min', 'Home One', 'Assessment', s, 'home'
from (values ('201', '00000000-0000-4000-8000-000000000004', interval '-3 day', 'completed'), ('202', '00000000-0000-4000-8000-000000000004', interval '1 day', 'confirmed'),
  ('203', '00000000-0000-4000-8000-000000000001', interval '2 day', 'requested'), ('204', '00000000-0000-4000-8000-000000000004', interval '3 day', 'cancelled')) v(n, t, d, s);
insert into public.patient_visit_schedules (workspace_id, patient_id, therapist_id, weekdays, visit_time, service_type, visit_address, starts_on) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000001', '{1}', '10:00', 'Assessment', 'Home One', current_date);
create function pg_temp.visit(p text) returns text language sql security definer as $$ select service_type from public.appointments where id = ('00000000-0000-4000-8000-000000000' || p)::uuid $$;
create function pg_temp.plans(p text) returns text language sql security definer as $$
  select string_agg(diagnosis || '=' || coalesce(interventions, ''), ';' order by diagnosis) from public.treatment_plans where patient_id = ('00000000-0000-4000-8000-000000000' || p)::uuid $$;
create function pg_temp.schedule() returns text language sql security definer as $$ select service_type from public.patient_visit_schedules where patient_id = '00000000-0000-4000-8000-000000000101' $$;
create function pg_temp.save(p_role text, p_patient text, p_diagnosis text, p_replace boolean, p_treatment text) returns integer language sql as $$
  select public.save_patient_treatment(p_role, ('00000000-0000-4000-8000-000000000' || p_patient)::uuid, p_diagnosis, p_replace, p_treatment) $$;

set local role authenticated;

-- Owner
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select pg_temp.ok('without a plan the last visit gives the treatment', public.patient_treatment('owner', '00000000-0000-4000-8000-000000000101')->>'treatment' = 'Assessment');
select pg_temp.denied('a diagnosis is needed', $q$select pg_temp.save('owner', '101', ' ', false, 'Taping')$q$, 'diagnosis first');
select pg_temp.denied('a treatment is needed', $q$select pg_temp.save('owner', '101', 'Stroke', false, ' ')$q$, 'at least one treatment');
select pg_temp.denied('very long text is refused', $q$select pg_temp.save('owner', '101', 'Stroke', false, repeat('x', 1001))$q$, 'too long');
select pg_temp.ok('owner saves for both open visits', pg_temp.save('owner', '101', 'Stroke', false, 'Dry needling, Balance training') = 2);
select pg_temp.ok('open visits changed', pg_temp.visit('202') = 'Dry needling, Balance training' and pg_temp.visit('203') = 'Dry needling, Balance training');
select pg_temp.ok('completed and cancelled visits did not change', pg_temp.visit('201') = 'Assessment' and pg_temp.visit('204') = 'Assessment');
select pg_temp.ok('monthly schedule changed', pg_temp.schedule() = 'Dry needling, Balance training');
select pg_temp.ok('same diagnosis keeps one plan', pg_temp.save('owner', '101', 'Stroke', false, 'Taping') = 2 and pg_temp.plans('101') = 'Stroke=Taping');
select pg_temp.ok('a correction replaces the diagnosis', pg_temp.save('owner', '101', 'Neck pain', true, 'Taping') = 2 and pg_temp.plans('101') = 'Neck pain=Taping');
select pg_temp.denied('owner cannot open another clinic''s patient', $q$select public.patient_treatment('owner', '00000000-0000-4000-8000-000000000109')$q$, 'not assigned');
select pg_temp.denied('owner cannot write for another clinic''s patient', $q$select pg_temp.save('owner', '109', 'Stroke', false, 'Taping')$q$, 'not assigned');

-- Owner whose profile role is physiotherapist
select pg_temp.act_as('00000000-0000-4000-8000-000000000009');
select pg_temp.ok('the other kind of owner can save', pg_temp.save('owner', '109', 'Stroke', false, 'Taping') = 0 and pg_temp.plans('109') = 'Stroke=Taping');

-- Reception
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
do $$ declare r text; begin foreach r in array array['owner', 'receptionist', 'clinical_therapist', 'visiting_therapist'] loop
  perform pg_temp.denied('reception cannot read as ' || r, format($q$select public.patient_treatment(%L, '00000000-0000-4000-8000-000000000101')$q$, r), case r when 'owner' then 'owner' else 'access' end);
  perform pg_temp.denied('reception cannot write as ' || r, format($q$select pg_temp.save(%L, '101', 'Stroke', false, 'Taping')$q$, r), case r when 'owner' then 'owner' else 'access' end);
end loop; end $$;
select pg_temp.denied('a role is required', $q$select pg_temp.save(null, '101', 'Stroke', false, 'Taping')$q$, 'access');

-- Therapists
select pg_temp.act_as('00000000-0000-4000-8000-000000000003');
select pg_temp.denied('a therapist cannot write for a patient of somebody else', $q$select pg_temp.save('clinical_therapist', '101', 'Stroke', false, 'Taping')$q$, 'not assigned');
select pg_temp.denied('a therapist cannot use the other therapist role', $q$select pg_temp.save('visiting_therapist', '102', 'Stroke', false, 'Taping')$q$, 'access');
select pg_temp.ok('an assigned patient without visits can be written', pg_temp.save('clinical_therapist', '102', 'Stroke', false, 'Taping') = 0 and pg_temp.plans('102') = 'Stroke=Taping');
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.ok('therapist sees the plan', public.patient_treatment('visiting_therapist', '00000000-0000-4000-8000-000000000101') = '{"can_see_diagnosis": true, "diagnosis": "Neck pain", "treatment": "Taping"}');
select pg_temp.ok('therapist changes only their own visit', pg_temp.save('visiting_therapist', '101', 'Stroke', false, 'Cupping') = 1 and pg_temp.visit('202') = 'Cupping' and pg_temp.visit('203') = 'Taping' and pg_temp.schedule() = 'Taping');
select pg_temp.ok('a new problem keeps the earlier plan', pg_temp.plans('101') = 'Neck pain=Taping;Stroke=Cupping');

-- Owner's switches
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select public.set_role_permission('visiting_therapist', 'patients.diagnosis', false);
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.ok('diagnosis is hidden when switched off', public.patient_treatment('visiting_therapist', '00000000-0000-4000-8000-000000000101') @> '{"can_see_diagnosis": false, "diagnosis": null}');
select pg_temp.denied('a hidden diagnosis cannot be changed', $q$select pg_temp.save('visiting_therapist', '101', 'Neck pain', true, 'Taping')$q$, 'switched off the diagnosis');
select pg_temp.ok('the treatment can still be changed', pg_temp.save('visiting_therapist', '101', null, false, 'Taping') = 1);
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select public.set_role_permission('visiting_therapist', 'treatments.edit', false);
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.denied('the switch stops writing', $q$select pg_temp.save('visiting_therapist', '101', null, false, 'Taping')$q$, 'switched this off');

reset role;
select pg_temp.ok('the log has no clinical text', count(*) > 0 and bool_and(after_data::text !~* 'taping|stroke|neck')) from public.workspace_audit_log where action = 'treatment_changed';
select pg_temp.ok('visitors cannot call the functions', not has_function_privilege('anon', 'public.save_patient_treatment(text,uuid,text,boolean,text)', 'execute') and not has_function_privilege('anon', 'public.patient_treatment(text,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app_private.require_treatment_access(text,uuid)', 'execute'));
select count(*) || ' checks passed' as result from results;
rollback;
