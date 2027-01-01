-- Checks that two problems of one patient stay apart: sessions, diagnosis, assessment and measurements, and that the result is kept.
-- Uses made-up people and rolls everything back. Run on a scratch copy of the database, never on the live one.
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
create function pg_temp.p(p text) returns uuid language sql as $$ select ('00000000-0000-4000-8000-000000000' || p)::uuid $$;
insert into public.patients (id, workspace_id, full_name, phone, assigned_therapist, created_at)
select pg_temp.p(n), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Patient ' || n, '1111111' || n, pg_temp.p('003'), now() - interval '90 day' from unnest(array['101', '102', '103']) n;
insert into public.clinical_assessments (workspace_id, patient_id, therapist_id, kind, answers, finished_at)
select 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.p(n), pg_temp.p('003'), 'soap', '{"pain_now": "7", "diagnosis": "Knee osteoarthritis", "goal": "Climb stairs"}', now() - interval '60 day' from unnest(array['101', '102', '103']) n;
insert into public.treatment_plans (workspace_id, patient_id, therapist_id, diagnosis, interventions, created_at) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.p('101'), pg_temp.p('003'), 'Knee osteoarthritis', 'Manual therapy', now() - interval '60 day');
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type)
select pg_temp.p((200 + d)::text), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.p('101'), pg_temp.p('003'), now() - d * interval '1 day', now() - d * interval '1 day' + interval '30 minute', 'Place', 'Manual therapy', 'completed', 'clinic' from unnest(array[50, 45, 40]) d;
insert into public.session_records (workspace_id, patient_id, therapist_id, appointment_id, session_date)
select a.workspace_id, a.patient_id, a.therapist_id, a.id, a.scheduled_start from public.appointments a where a.patient_id = pg_temp.p('101');
create function pg_temp.day(p integer) returns date language sql as $$ select (now() at time zone 'Asia/Kolkata')::date + p $$;
grant execute on all functions in schema pg_temp to authenticated;
create function pg_temp.course(p_role text, p_patient text, p_back integer) returns jsonb language sql as $$ select public.patient_courses(p_role, pg_temp.p(p_patient)) -> p_back $$;
set local role authenticated;

-- Who may not
select pg_temp.act_as(pg_temp.p('002'));
select pg_temp.denied('reception cannot read courses', $q$select public.patient_courses('receptionist', pg_temp.p('101'))$q$, 'do not have access');
select pg_temp.denied('reception cannot start a course', $q$select public.save_course('receptionist', pg_temp.p('101'), null, 'new', 'Neck pain', pg_temp.day(0), null, null)$q$, 'do not have access');
select pg_temp.denied('reception cannot finish with a result', $q$select public.finish_course(pg_temp.p('101'), 'better', '')$q$, '');
select pg_temp.denied('reception cannot see reviews', $q$select public.due_reviews('receptionist')$q$, 'do not have access');
select pg_temp.act_as(pg_temp.p('004'));
select pg_temp.denied('another therapist cannot start a course', $q$select public.save_course('visiting_therapist', pg_temp.p('101'), null, 'new', 'Neck pain', pg_temp.day(0), null, null)$q$, 'not assigned');
select pg_temp.act_as(pg_temp.p('009'));
select pg_temp.denied('another clinic cannot read', $q$select public.patient_courses('owner', pg_temp.p('101'))$q$, 'not assigned');
select pg_temp.denied('the helper is closed', $q$select app_private.course_list(pg_temp.p('101'))$q$, 'permission denied');

-- The course that nobody wrote down
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.ok('one course without a row', jsonb_array_length(public.patient_courses('clinical_therapist', pg_temp.p('101'))) = 1
  and c->>'id' is null and c->>'done' = '3' and c->>'diagnosis' = 'Knee osteoarthritis' and c->>'goal' = 'Climb stairs' and (c->>'starts_on')::date = pg_temp.day(-50)) from pg_temp.course('clinical_therapist', '101', 0) c;
select pg_temp.denied('a therapist cannot set planned sessions', $q$select public.save_course('clinical_therapist', pg_temp.p('101'), null, 'first', 'Knee', pg_temp.day(-50), 10, null)$q$, 'Only the owner');
select pg_temp.denied('a new problem needs a name', $q$select public.save_course('clinical_therapist', pg_temp.p('101'), null, 'new', ' ', pg_temp.day(0), null, null)$q$, 'new problem');
select pg_temp.denied('a new problem cannot start later', $q$select public.save_course('clinical_therapist', pg_temp.p('101'), null, 'new', 'Neck pain', pg_temp.day(2), null, null)$q$, 'today or earlier');
select pg_temp.denied('the kind must be known', $q$select public.save_course('clinical_therapist', pg_temp.p('101'), null, 'other', 'Neck pain', pg_temp.day(0), null, null)$q$, 'what this course is for');
select pg_temp.denied('assessing again comes after the first day', $q$select public.save_course('clinical_therapist', pg_temp.p('101'), null, 'new', 'Neck pain', pg_temp.day(0), null, pg_temp.day(-1))$q$, 'after the first day');

-- Finishing with a result
select pg_temp.act_as(pg_temp.p('001'));
select pg_temp.denied('the result must be known', $q$select public.finish_course(pg_temp.p('101'), 'great', '')$q$, 'Choose the result');
select pg_temp.ok('nothing is ended when the result is wrong', pg_temp.course('owner', '101', 0)->>'end' is null);
select pg_temp.ok('no coming visit was cancelled', public.finish_course(pg_temp.p('101'), 'better', 'Walks 2 km') = 0);
select pg_temp.ok('the result is kept', e->>'kind' = 'completed' and e->>'result' = 'better' and e->>'note' = 'Walks 2 km' and e->>'by' = 'Owner A') from (select pg_temp.course('owner', '101', 0)->'end' e) x;
select pg_temp.act_as(pg_temp.p('003'));
select public.save_course_result('clinical_therapist', (pg_temp.course('clinical_therapist', '101', 0)->'end'->>'id')::uuid, 'goals_met', '');
select pg_temp.ok('the therapist can correct the result', e->>'result' = 'goals_met' and e->>'note' is null) from (select pg_temp.course('clinical_therapist', '101', 0)->'end' e) x;
select pg_temp.act_as(pg_temp.p('004'));
select pg_temp.denied('another therapist cannot write the result', format($q$select public.save_course_result('visiting_therapist', %L, 'worse', '')$q$, (select pg_temp.p('101'))), 'not assigned');

-- A new problem, by the therapist
reset role;
update public.treatment_stops set created_at = now() - interval '5 day', stopped_on = pg_temp.day(-5);
set local role authenticated;
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.ok('assessed for the knee', public.assessment_states('clinical_therapist')->>pg_temp.p('101')::text = 'done');
select public.save_course('clinical_therapist', pg_temp.p('101'), null, 'new', 'Neck pain', pg_temp.day(0), null, pg_temp.day(14));
select pg_temp.ok('the new problem is not assessed', public.assessment_states('clinical_therapist')->>pg_temp.p('101')::text = 'needed');
select pg_temp.ok('the patient is back in treatment', public.stopped_patients('clinical_therapist') = '{}');
select pg_temp.ok('the new course is empty', c->>'no' = '2' and c->>'problem' = 'Neck pain' and c->>'done' = '0' and c->>'diagnosis' is null and c->>'goal' is null and c->>'end' is null) from pg_temp.course('clinical_therapist', '101', 0) c;
select pg_temp.ok('the knee keeps its sessions, diagnosis and result', c->>'no' = '1' and c->>'done' = '3' and c->>'diagnosis' = 'Knee osteoarthritis' and c->'end'->>'result' = 'goals_met') from pg_temp.course('clinical_therapist', '101', 1) c;
select pg_temp.denied('no treatment before the new assessment', $q$select public.save_patient_treatment('clinical_therapist', pg_temp.p('101'), null, false, 'Neck exercises')$q$, 'Finish the assessment');
select pg_temp.ok('measurements start again', (public.patient_measures('clinical_therapist', pg_temp.p('101'))->>'since')::timestamptz > now() - interval '25 hour');
select pg_temp.denied('two courses cannot start on one day', $q$select public.save_course('clinical_therapist', pg_temp.p('101'), null, 'new', 'Back pain', pg_temp.day(0), null, null)$q$, 'Choose a later day');
select pg_temp.denied('a running course is written down only once', $q$select public.save_course('clinical_therapist', pg_temp.p('101'), null, 'first', 'Back pain', pg_temp.day(0), null, null)$q$, 'already has a course');
reset role;
select pg_temp.ok('the earlier diagnosis is closed, not erased', status = 'completed' and closed_by_course is not null and interventions = 'Manual therapy') from public.treatment_plans where patient_id = pg_temp.p('101');
set local role authenticated;

-- Started by mistake
select pg_temp.act_as(pg_temp.p('001'));
select public.delete_session_plan((pg_temp.course('owner', '101', 0)->>'id')::uuid);
select pg_temp.ok('removing brings the diagnosis back', public.assessment_states('owner')->>pg_temp.p('101')::text = 'done' and jsonb_array_length(public.patient_courses('owner', pg_temp.p('101'))) = 1);
reset role;
select pg_temp.ok('the plan is active again', status = 'active' and closed_by_course is null) from public.treatment_plans where patient_id = pg_temp.p('101');
set local role authenticated;

-- Started again, assessed
select pg_temp.act_as(pg_temp.p('001'));
select public.save_course('owner', pg_temp.p('101'), null, 'new', 'Neck pain', pg_temp.day(-3), 8, pg_temp.day(-1));
select pg_temp.ok('the date to assess again has come', public.due_reviews('owner') ? pg_temp.p('101')::text);
select pg_temp.act_as(pg_temp.p('003'));
select public.save_assessment('clinical_therapist', pg_temp.p('101'), null, null, 'soap', '{"speciality": "ortho", "complaint": "Neck", "diagnosis": "Neck strain", "goal": "Turn the head", "warnings": ["none"]}', true);
select pg_temp.ok('the new problem has its own diagnosis', a->>'diagnosis' = 'Neck strain' and a->>'planned' = '8' and b->>'diagnosis' = 'Knee osteoarthritis')
  from (select pg_temp.course('clinical_therapist', '101', 0) a, pg_temp.course('clinical_therapist', '101', 1) b) x;
select pg_temp.ok('treatment opens', public.assessment_states('clinical_therapist')->>pg_temp.p('101')::text = 'done');
select pg_temp.ok('an assessment answers the reminder', not public.due_reviews('clinical_therapist') ? pg_temp.p('101')::text);
select pg_temp.ok('the therapist changes the name and keeps the plan', public.save_course('clinical_therapist', pg_temp.p('101'), (pg_temp.course('clinical_therapist', '101', 0)->>'id')::uuid, null, 'Neck strain', pg_temp.day(-3), 8, pg_temp.day(10)) is not null);
select pg_temp.denied('the therapist cannot change the number', $q$select public.save_course('clinical_therapist', pg_temp.p('101'), (pg_temp.course('clinical_therapist', '101', 0)->>'id')::uuid, null, 'Neck strain', pg_temp.day(-3), 9, null)$q$, 'Only the owner');
select pg_temp.act_as(pg_temp.p('001'));
select pg_temp.denied('an assessed problem stays', $q$select public.delete_session_plan((pg_temp.course('owner', '101', 0)->>'id')::uuid)$q$, 'already assessed');

-- More sessions of the same problem
select public.save_course('owner', pg_temp.p('102'), null, 'first', 'Knee', pg_temp.day(-20), 5, null);
select public.save_course('owner', pg_temp.p('102'), null, 'more', null, pg_temp.day(3), 6, null);
select pg_temp.ok('the same problem needs no new assessment', public.assessment_states('owner')->>pg_temp.p('102')::text = 'done' and jsonb_array_length(public.patient_courses('owner', pg_temp.p('102'))) = 2
  and public.patient_measures('owner', pg_temp.p('102'))->>'since' is null);
select pg_temp.denied('a course stays before the next one', $q$select public.save_course('owner', pg_temp.p('102'), (pg_temp.course('owner', '102', 1)->>'id')::uuid, null, 'Knee', pg_temp.day(4), 5, null)$q$, 'next course');
select public.save_session_plan(null, pg_temp.p('103'), 12, pg_temp.day(-10));
select pg_temp.ok('planned sessions from an older page still work', c->>'planned' = '12' and c->>'problem' is null and c->>'no' = '1') from pg_temp.course('owner', '103', 0) c;
reset role;
select pg_temp.ok('a visitor cannot call the functions', not bool_or(has_function_privilege('anon', p.oid, 'execute'))) from pg_proc p where p.proname in ('patient_courses', 'save_course', 'save_course_result', 'finish_course', 'due_reviews');
select pg_temp.ok('the work is in the history', count(*) filter (where action = 'course_started') = 4 and count(*) filter (where action = 'treatment_result') = 2) from public.workspace_audit_log;
select count(*) || ' checks passed' from results;
rollback;
