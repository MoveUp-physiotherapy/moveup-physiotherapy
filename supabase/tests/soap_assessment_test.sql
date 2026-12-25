-- Checks that every new patient is assessed before treatment, and who can read and change an assessment.
-- Uses made-up people and rolls everything back. Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/soap_assessment_test.sql
begin;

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


-- 101 clinic patient of 03 with a provisional diagnosis, 102 home patient of 04, 103 under treatment since before the rule, 104 of nobody, 109 clinic B
insert into public.patients (id, workspace_id, full_name, phone, assigned_therapist)
select ('00000000-0000-4000-8000-000000000' || n)::uuid, ('b1e6cfc2-41d9-4e51-8aa0-6848c79f000' || w)::uuid, 'Patient ' || n, '1111111' || n, t::uuid
from (values ('101', '1', '00000000-0000-4000-8000-000000000003'), ('102', '1', null), ('103', '1', '00000000-0000-4000-8000-000000000003'), ('104', '1', null), ('109', '2', null)) v(n, w, t);
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type, created_at)
select ('00000000-0000-4000-8000-000000000' || n)::uuid, 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', ('00000000-0000-4000-8000-000000000' || p)::uuid, t::uuid, now() + s, now() + s + interval '30 min', 'Place', 'Assessment', 'confirmed', k, now() + c
from (values ('201', '101', '00000000-0000-4000-8000-000000000003', interval '-1 hour', 'clinic', interval '0'), ('202', '102', '00000000-0000-4000-8000-000000000004', interval '-2 hour', 'home', interval '0'),
  ('203', '103', '00000000-0000-4000-8000-000000000003', interval '-20 day', 'clinic', interval '-21 day'), ('204', '104', '00000000-0000-4000-8000-000000000001', interval '-3 hour', 'clinic', interval '0'),
  ('205', '101', '00000000-0000-4000-8000-000000000003', interval '2 day', 'clinic', interval '0')) v(n, p, t, s, k, c);
insert into public.workspace_role_permissions (workspace_id, role, permission, allowed) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'visiting_therapist', 'checkin.required', false);
insert into public.treatment_plans (workspace_id, patient_id, therapist_id, diagnosis) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000001', 'Neck pain');

create function pg_temp.p(p text) returns uuid language sql as $$ select ('00000000-0000-4000-8000-000000000' || p)::uuid $$;
create function pg_temp.save(p_role text, p_patient text, p_kind text, p_answers jsonb, p_finish boolean, p_id uuid default null, p_version integer default null) returns jsonb language sql as $$
  select public.save_assessment(p_role, pg_temp.p(p_patient), p_id, p_version, p_kind, p_answers, p_finish) $$;
create function pg_temp.first(p_role text, p_patient text) returns jsonb language sql as $$ select public.patient_assessments(p_role, pg_temp.p(p_patient))->'items'->0 $$;
create function pg_temp.plans(p text) returns text language sql security definer as $$
  select string_agg(diagnosis || case when assessment_id is null then '' else '*' end, ';' order by created_at, diagnosis) from public.treatment_plans where patient_id = pg_temp.p(p) $$;
create function pg_temp.status(p text) returns text language sql security definer as $$ select status from public.appointments where id = pg_temp.p(p) $$;
create function pg_temp.put_file(p_name text) returns void language sql as $$ insert into storage.objects (bucket_id, name) values ('clinical-files', p_name) $$;
create function pg_temp.good(p_more jsonb default '{}') returns jsonb language sql as $$
  select '{"speciality": "ortho", "complaint": "Knee pain", "diagnosis": "Knee osteoarthritis", "goal": "Climb stairs", "pain_now": "6", "warnings": ["none"]}'::jsonb || p_more $$;

set local role authenticated;

-- Reception and other people
select pg_temp.act_as(pg_temp.p('002'));
select pg_temp.denied('reception cannot read as reception', $q$select public.patient_assessments('receptionist', pg_temp.p('101'))$q$, 'do not have access');
select pg_temp.denied('reception cannot read as therapist', $q$select public.patient_assessments('clinical_therapist', pg_temp.p('101'))$q$, 'do not have access');
select pg_temp.denied('reception cannot read as owner', $q$select public.patient_assessments('owner', pg_temp.p('101'))$q$, 'Only the clinic owner');
select pg_temp.denied('reception cannot save', $q$select pg_temp.save('receptionist', '101', 'soap', pg_temp.good(), true)$q$, 'do not have access');
select pg_temp.denied('reception gets no list', $q$select public.assessment_states('receptionist')$q$, 'do not have access');
select pg_temp.act_as(pg_temp.p('009'));
select pg_temp.denied('another clinic cannot read', $q$select public.patient_assessments('owner', pg_temp.p('101'))$q$, 'not assigned');
select pg_temp.denied('another clinic cannot save', $q$select pg_temp.save('owner', '101', 'soap', pg_temp.good(), true)$q$, 'not assigned');
select pg_temp.act_as(pg_temp.p('004'));
select pg_temp.denied('another therapist cannot read', $q$select public.patient_assessments('visiting_therapist', pg_temp.p('101'))$q$, 'not assigned');
select pg_temp.denied('nobody reads the table directly', $q$select 1 from public.clinical_assessments$q$, 'permission denied');
select pg_temp.denied('nobody reads the versions directly', $q$select 1 from public.clinical_assessment_versions$q$, 'permission denied');
select pg_temp.denied('nobody calls the helper', $q$select app_private.assessment_state(pg_temp.p('101'))$q$, 'permission denied');

-- No treatment before the assessment
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.ok('the states', public.assessment_states('clinical_therapist') = jsonb_build_object(pg_temp.p('101'), 'needed', pg_temp.p('103'), 'earlier'));
select pg_temp.denied('a visit cannot be completed', $q$select public.therapist_complete_visit('clinical_therapist', pg_temp.p('201'))$q$, 'Finish the assessment');
select pg_temp.denied('the treatment cannot be saved', $q$select public.save_patient_treatment('clinical_therapist', pg_temp.p('101'), 'Neck pain', false, 'Taping')$q$, 'Finish the assessment');
select pg_temp.ok('an earlier patient is not blocked', public.therapist_complete_visit('clinical_therapist', pg_temp.p('203')) is not null);
select pg_temp.act_as(pg_temp.p('001'));
select pg_temp.denied('the owner cannot complete by a session', $q$insert into public.session_records (appointment_id, patient_id, therapist_id) values (pg_temp.p('204'), pg_temp.p('104'), pg_temp.p('001'))$q$, 'Finish the assessment');
select pg_temp.denied('the owner cannot complete by the status', $q$update public.appointments set status = 'completed' where id = pg_temp.p('204')$q$, 'Finish the assessment');
select pg_temp.denied('the owner cannot save the treatment', $q$select public.save_patient_treatment('owner', pg_temp.p('104'), 'Stroke', false, 'Taping')$q$, 'Finish the assessment');
update public.appointments set status = 'cancelled', cancellation_reason = 'Patient is unwell' where id = pg_temp.p('205');
select pg_temp.ok('a visit can still be cancelled', pg_temp.status('205') = 'cancelled');

-- Writing one
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.denied('the complaint is needed', $q$select pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good('{"complaint": " "}'), true)$q$, 'complaint');
select pg_temp.denied('the speciality is needed', $q$select pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good() - 'speciality', true)$q$, 'speciality');
select pg_temp.denied('the diagnosis is needed', $q$select pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good() - 'diagnosis', true)$q$, 'diagnosis');
select pg_temp.denied('the goal is needed', $q$select pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good() - 'goal', true)$q$, 'goal');
select pg_temp.denied('the pain is 0 to 10', $q$select pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good('{"pain_now": "11"}'), true)$q$, '0 to 10');
select pg_temp.denied('the warning signs are needed', $q$select pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good() - 'warnings', true)$q$, 'warning signs');
select pg_temp.denied('a warning sign needs a decision', $q$select pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good('{"warnings": ["fever"]}'), true)$q$, 'what you decided');
select pg_temp.denied('a very long text is refused', $q$select pg_temp.save('clinical_therapist', '101', 'soap', jsonb_build_object('look', repeat('x', 41000)), false)$q$, 'too long');
select pg_temp.denied('an unknown kind is refused', $q$select pg_temp.save('clinical_therapist', '101', 'later', pg_temp.good(), true)$q$, 'Unsupported');
select pg_temp.ok('an unfinished one is kept', (pg_temp.save('clinical_therapist', '101', 'soap', '{"speciality": "ortho", "complaint": "Knee"}', false)->>'finished')::boolean is false);
select pg_temp.ok('the state is draft', public.assessment_states('clinical_therapist')->>pg_temp.p('101')::text = 'draft');
select pg_temp.denied('an unfinished one does not open the treatment', $q$select public.therapist_complete_visit('clinical_therapist', pg_temp.p('201'))$q$, 'Finish the assessment');
select pg_temp.denied('only one unfinished at a time', $q$select pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good(), true)$q$, 'already started');
select pg_temp.denied('an old version cannot overwrite', $q$select pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good(), true, (pg_temp.first('clinical_therapist', '101')->>'id')::uuid, 7)$q$, 'Somebody else');
select pg_temp.ok('finished', (pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good(), true, (pg_temp.first('clinical_therapist', '101')->>'id')::uuid, 1)->>'finished')::boolean);
select pg_temp.ok('the provisional diagnosis is replaced', pg_temp.plans('101') = 'Knee osteoarthritis*');
select pg_temp.ok('no earlier text yet', pg_temp.first('clinical_therapist', '101')->'earlier' = '[]' and pg_temp.first('clinical_therapist', '101')->>'assessed_by' = 'Clinic Therapist');
select pg_temp.ok('the treatment opens', public.save_patient_treatment('clinical_therapist', pg_temp.p('101'), 'Knee osteoarthritis', false, 'Strengthening exercises') is not null);
select pg_temp.ok('the visit can be completed', public.therapist_complete_visit('clinical_therapist', pg_temp.p('201')) is not null and pg_temp.status('201') = 'completed');

-- Changing it
select pg_temp.denied('a change cannot empty a needed answer', $q$select pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good() - 'goal', false, (pg_temp.first('clinical_therapist', '101')->>'id')::uuid, 2)$q$, 'goal');
select pg_temp.ok('saving the same text adds no version', pg_temp.save('clinical_therapist', '101', 'soap', pg_temp.good(), false, (pg_temp.first('clinical_therapist', '101')->>'id')::uuid, 2)->>'version' = '2');
select pg_temp.act_as(pg_temp.p('001'));
select pg_temp.ok('the owner changes it', pg_temp.save('owner', '101', 'soap', pg_temp.good('{"goal": "Run", "diagnosis": "Meniscus tear"}'), false, (pg_temp.first('owner', '101')->>'id')::uuid, 2)->>'version' = '3');
select pg_temp.ok('the earlier text stays with its writer', pg_temp.first('owner', '101')#>>'{earlier,0,answers,goal}' = 'Climb stairs' and pg_temp.first('owner', '101')#>>'{earlier,0,saved_by}' = 'Clinic Therapist' and pg_temp.first('owner', '101')->>'saved_by' = 'Owner A');
select pg_temp.ok('the therapist who assessed stays', pg_temp.first('owner', '101')->>'assessed_by' = 'Clinic Therapist');
select pg_temp.ok('a corrected diagnosis is corrected in the plan', pg_temp.plans('101') = 'Meniscus tear*');
select pg_temp.ok('a new assessment', (pg_temp.save('owner', '101', 'soap', pg_temp.good('{"diagnosis": "Neck pain"}'), true)->>'finished')::boolean);
select pg_temp.ok('a new diagnosis keeps the earlier one', pg_temp.plans('101') in ('Meniscus tear*;Neck pain*', 'Neck pain*;Meniscus tear*'));
select pg_temp.ok('the owner sees the state of all', public.assessment_states('owner') = jsonb_build_object(pg_temp.p('101'), 'done', pg_temp.p('102'), 'needed', pg_temp.p('103'), 'earlier', pg_temp.p('104'), 'needed'));
select pg_temp.ok('the log has no clinical text', (select count(*) = 3 and bool_and(after_data::text !~ 'Meniscus|Knee|Run') from public.workspace_audit_log where action in ('assessment_finished', 'assessment_changed')));

-- The report of another physiotherapist
select pg_temp.act_as(pg_temp.p('004'));
create function pg_temp.report(p_more jsonb default '{}') returns jsonb language sql as $$
  select '{"outside_by": "City Clinic", "outside_date": "2026-12-01", "outside_findings": "Stiff knee", "check_movement": "Bends to 90", "diagnosis": "Knee osteoarthritis", "pain_now": "4", "warnings": ["none"],
    "files": ["b1e6cfc2-41d9-4e51-8aa0-6848c79f0001/00000000-0000-4000-8000-000000000102/assessment/00000000-0000-4000-8000-0000000000aa.jpg"]}'::jsonb || p_more $$;
select pg_temp.ok('the folder', public.patient_assessments('visiting_therapist', pg_temp.p('102'))->>'folder' = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001/00000000-0000-4000-8000-000000000102/assessment/');
select pg_temp.denied('the file must have arrived', $q$select pg_temp.save('visiting_therapist', '102', 'outside', pg_temp.report(), true)$q$, 'did not arrive');
select pg_temp.put_file('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001/00000000-0000-4000-8000-000000000102/assessment/00000000-0000-4000-8000-0000000000aa.jpg');
select pg_temp.denied('no file for a patient of others', $q$select pg_temp.put_file('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001/00000000-0000-4000-8000-000000000101/assessment/00000000-0000-4000-8000-0000000000aa.jpg')$q$, 'row-level security');
select pg_temp.denied('no file in the folder of another clinic', $q$select pg_temp.put_file('b1e6cfc2-41d9-4e51-8aa0-6848c79f0002/00000000-0000-4000-8000-000000000102/assessment/00000000-0000-4000-8000-0000000000aa.jpg')$q$, 'row-level security');
select pg_temp.denied('no other kind of file', $q$select pg_temp.put_file('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001/00000000-0000-4000-8000-000000000102/assessment/00000000-0000-4000-8000-0000000000aa.html')$q$, 'row-level security');
select pg_temp.denied('a report without a file is not enough', $q$select pg_temp.save('visiting_therapist', '102', 'outside', pg_temp.report('{"files": []}'), true)$q$, 'full assessment');
select pg_temp.denied('a file of another patient is refused', $q$select pg_temp.save('visiting_therapist', '102', 'outside', pg_temp.report('{"files": ["b1e6cfc2-41d9-4e51-8aa0-6848c79f0001/x.jpg"]}'), true)$q$, 'did not arrive');
select pg_temp.denied('the own check is needed', $q$select pg_temp.save('visiting_therapist', '102', 'outside', pg_temp.report() - 'check_movement', true)$q$, 'movement today');
select pg_temp.denied('the date is in the past', $q$select pg_temp.save('visiting_therapist', '102', 'outside', pg_temp.report('{"outside_date": "2099-01-01"}'), true)$q$, 'future');
select pg_temp.ok('the report counts', (pg_temp.save('visiting_therapist', '102', 'outside', pg_temp.report(), true)->>'finished')::boolean and pg_temp.plans('102') = 'Knee osteoarthritis*');
select pg_temp.ok('the visit can be completed after the report', public.therapist_complete_visit('visiting_therapist', pg_temp.p('202')) is not null);
select pg_temp.ok('the therapist does not see the file after the visit', (select count(*) = 0 from storage.objects));
select pg_temp.act_as(pg_temp.p('001'));
select pg_temp.ok('the owner sees the file', (select count(*) = 1 from storage.objects));
select pg_temp.act_as(pg_temp.p('002'));
select pg_temp.ok('reception does not see the file', (select count(*) = 0 from storage.objects));

-- The owner's switch
select pg_temp.act_as(pg_temp.p('001'));
select public.set_role_permission('clinical_therapist', 'assessments.write', false);
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.denied('the switch closes it', $q$select public.patient_assessments('clinical_therapist', pg_temp.p('101'))$q$, 'switched');

reset role;
select count(*) || ' checks passed' as result from results;
rollback;
