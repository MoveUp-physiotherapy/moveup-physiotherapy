-- Checks who can measure, that values and units are right, that nothing is overwritten, and that a wrong value is taken out with a reason.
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
insert into public.patients (id, workspace_id, full_name, phone, assigned_therapist) values
  (pg_temp.p('101'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Patient 101', '1111111101', pg_temp.p('003')), (pg_temp.p('102'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Patient 102', '1111111102', null);
insert into public.clinical_assessments (workspace_id, patient_id, therapist_id, kind, answers, finished_at) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.p('101'), pg_temp.p('003'), 'soap', '{"pain_now": "7"}', now() - interval '9 day'), ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.p('101'), pg_temp.p('003'), 'soap', '{"pain_now": "1"}', null);
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type) values
  (pg_temp.p('201'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.p('101'), pg_temp.p('003'), now() - interval '1 hour', now(), 'Place', 'Manual therapy', 'confirmed', 'clinic'),
  (pg_temp.p('202'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.p('101'), pg_temp.p('001'), now() - interval '3 hour', now() - interval '2 hour', 'Place', 'Manual therapy', 'confirmed', 'clinic');
create function pg_temp.one(p_key text, p_value text, p_side text default null) returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('key', p_key, 'name', 'Knee flexion', 'area', 'Knee', 'side', p_side, 'value', p_value, 'method', 'Active')) $$;
create function pg_temp.save(p_role text, p_set text, p_items jsonb, p_patient text default '101') returns integer language sql as $$ select public.save_measures(p_role, pg_temp.p(p_patient), pg_temp.p(p_set), p_items) $$;
create function pg_temp.list(p_role text) returns jsonb language sql as $$ select public.patient_measures(p_role, pg_temp.p('101'))->'measured' $$;
create function pg_temp.kept(p text) returns bigint language sql security definer as $$ select count(*) from public.clinical_outcome_measures where removed_reason = p $$;
set local role authenticated;

-- Who may not
select pg_temp.act_as(pg_temp.p('002'));
select pg_temp.denied('reception cannot read', $q$select public.patient_measures('receptionist', pg_temp.p('101'))$q$, 'do not have access');
select pg_temp.denied('reception cannot act as owner', $q$select public.patient_measures('owner', pg_temp.p('101'))$q$, '');
select pg_temp.denied('no direct read', $q$select * from public.clinical_outcome_measures$q$, 'permission denied');
select pg_temp.denied('no direct write', $q$update public.clinical_outcome_measures set value_numeric = 1$q$, 'permission denied');
select pg_temp.denied('the helper is closed', $q$select app_private.measure_rule('pain')$q$, 'permission denied');
select pg_temp.act_as(pg_temp.p('004'));
select pg_temp.denied('another therapist cannot measure', $q$select pg_temp.save('visiting_therapist', '901', pg_temp.one('pain', '3'))$q$, 'not assigned');
select pg_temp.act_as(pg_temp.p('009'));
select pg_temp.denied('another clinic cannot read', $q$select public.patient_measures('owner', pg_temp.p('101'))$q$, 'not assigned');

-- Measuring
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.denied('nothing to save', $q$select pg_temp.save('clinical_therapist', '901', '[]')$q$, 'at least one');
select pg_temp.denied('words are no number', $q$select pg_temp.save('clinical_therapist', '901', pg_temp.one('rom:Knee:Flexion', 'full'))$q$, 'write a number');
select pg_temp.denied('empty is no number', $q$select pg_temp.save('clinical_therapist', '901', pg_temp.one('rom:Knee:Flexion', null))$q$, 'write a number');
select pg_temp.denied('too high', $q$select pg_temp.save('clinical_therapist', '901', pg_temp.one('pain', '11'))$q$, '0 to 10');
select pg_temp.denied('unknown kind', $q$select pg_temp.save('clinical_therapist', '901', pg_temp.one('magic', '1'))$q$, 'Unknown');
select pg_temp.denied('no key', $q$select pg_temp.save('clinical_therapist', '901', '[{"name": "x", "value": "1"}]')$q$, 'Unknown');
select pg_temp.denied('wrong side', $q$select pg_temp.save('clinical_therapist', '901', pg_temp.one('rom:Knee:Flexion', '90', 'middle'))$q$, 'right or left');
select pg_temp.denied('one wrong value stops all', $q$select pg_temp.save('clinical_therapist', '901', pg_temp.one('pain', '3') || pg_temp.one('berg', '57'))$q$, '0 to 56');
select pg_temp.ok('and nothing was saved', pg_temp.list('clinical_therapist') = '[]');
select pg_temp.ok('two sides', pg_temp.save('clinical_therapist', '901', pg_temp.one('rom:Knee:Flexion', '90', 'right') || pg_temp.one('rom:Knee:Flexion', '120.5', 'left')) = 2);
select pg_temp.ok('sent twice, saved once', pg_temp.save('clinical_therapist', '901', pg_temp.one('rom:Knee:Flexion', '90', 'right') || pg_temp.one('rom:Knee:Flexion', '120.5', 'left')) = 2 and jsonb_array_length(pg_temp.list('clinical_therapist')) = 2);
select pg_temp.denied('one side twice', $q$select pg_temp.save('clinical_therapist', '902', pg_temp.one('pain', '3') || pg_temp.one('pain', '4'))$q$, 'duplicate');
select pg_temp.save('clinical_therapist', '903', pg_temp.one('rom:Knee:Flexion', '105', 'right'));
select pg_temp.ok('measured again, both stay', (select count(*) from jsonb_array_elements(pg_temp.list('clinical_therapist')) x where x->>'side' = 'right' and x->>'value' in ('90', '105')) = 2);
select pg_temp.ok('unit, side, method and name come back', (select x->>'unit' = 'degrees' and x->>'method' = 'Active' and x->>'by' = 'Clinic Therapist' and (x->>'mine')::boolean from jsonb_array_elements(pg_temp.list('clinical_therapist')) x limit 1));

-- First values from the assessment, pain from signed notes only
select public.save_visit_note('clinical_therapist', pg_temp.p('201'), null, '{"feel": "Better", "given": "Manual therapy", "response": "Better", "next": "Continue the same", "pain_now": "4"}', true);
select pg_temp.act_as(pg_temp.p('001'));
select public.save_visit_note('owner', pg_temp.p('202'), null, '{"pain_now": "9"}', false);
select pg_temp.ok('only the finished assessment', jsonb_array_length(public.patient_measures('owner', pg_temp.p('101'))->'assessments') = 1 and public.patient_measures('owner', pg_temp.p('101'))->'assessments'->0->'answers'->>'pain_now' = '7');
select pg_temp.ok('only the signed note', jsonb_array_length(public.patient_measures('owner', pg_temp.p('101'))->'notes') = 1 and public.patient_measures('owner', pg_temp.p('101'))->'notes'->0->>'pain' = '4');
select pg_temp.ok('the note names the patient', public.visit_note('owner', pg_temp.p('201'))->>'patient_id' = pg_temp.p('101')::text and public.visit_note('owner', pg_temp.p('201'))->'note'->>'signed_at' is not null);

-- Taking out a wrong value
select pg_temp.ok('the owner measures too', pg_temp.save('owner', '904', pg_temp.one('pain', '3')) = 1);
create temp table ids as select x->>'key' as key, (x->>'id')::uuid as id from jsonb_array_elements(pg_temp.list('owner')) x;
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.denied('not the value of somebody else', $q$select public.remove_measure('clinical_therapist', (select id from ids where key = 'pain'), 'Wrong value')$q$, 'Only the person');
select pg_temp.denied('a reason is needed', $q$select public.remove_measure('clinical_therapist', (select id from ids where key <> 'pain' limit 1), '')$q$, 'reason');
select public.remove_measure('clinical_therapist', (select id from ids where key <> 'pain' limit 1), 'Wrong value');
select pg_temp.ok('gone from the list, kept in the records', jsonb_array_length(pg_temp.list('clinical_therapist')) = 3 and pg_temp.kept('Wrong value') = 1);
select pg_temp.act_as(pg_temp.p('004'));
select pg_temp.denied('another therapist cannot take it out', $q$select public.remove_measure('visiting_therapist', (select id from ids where key = 'pain'), 'Wrong value')$q$, 'not assigned');

-- Switches of the owner
select pg_temp.act_as(pg_temp.p('001'));
select public.set_role_permission('clinical_therapist', 'notes.write', false);
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.ok('without notes, no pain from notes', public.patient_measures('clinical_therapist', pg_temp.p('101'))->'notes' = '[]');
select pg_temp.act_as(pg_temp.p('001'));
select public.set_role_permission('clinical_therapist', 'assessments.write', false);
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.denied('switched off', $q$select public.patient_measures('clinical_therapist', pg_temp.p('101'))$q$, 'switched this off');

reset role;
select pg_temp.ok('a visitor cannot call the functions', not has_function_privilege('anon', 'public.save_measures(text,uuid,uuid,jsonb)', 'execute') and not has_function_privilege('anon', 'public.patient_measures(text,uuid)', 'execute'));
select count(*) || ' checks passed' from results;
rollback;
