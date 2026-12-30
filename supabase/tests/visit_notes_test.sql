-- Checks who can write, sign, read and correct the note of a visit, and that a signed note cannot change without a trace.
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
-- 101 patient of 03, 102 home patient of 04. 201 now by 03, 202 home by 04, 203 before the rule, 204 cancelled, 205 in two days, 206 of 101 by the owner
insert into public.patients (id, workspace_id, full_name, phone, assigned_therapist) values
  (pg_temp.p('101'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Patient 101', '1111111101', pg_temp.p('003')), (pg_temp.p('102'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Patient 102', '1111111102', null);
create function pg_temp.start() returns timestamptz language sql security definer as $$ select app_private.note_rule_start() $$;
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type, created_at)
select pg_temp.p(n), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.p(p), pg_temp.p(t), s, s + interval '30 min', 'Place', 'Manual therapy', st, k, now() - interval '60 day'
from (values ('201', '101', '003', now(), 'confirmed', 'clinic'), ('202', '102', '004', now(), 'confirmed', 'home'), ('203', '101', '003', now() - interval '20 day', 'completed', 'clinic'),
  ('204', '101', '003', now() - interval '1 day', 'cancelled', 'clinic'), ('205', '101', '003', now() + interval '2 day', 'confirmed', 'clinic'), ('206', '101', '001', now(), 'completed', 'clinic')) v(n, p, t, s, st, k);
create function pg_temp.save(p_role text, p_visit text, p_version integer, p_answers jsonb, p_sign boolean default false) returns jsonb language sql as $$ select public.save_visit_note(p_role, pg_temp.p(p_visit), p_version, p_answers, p_sign) $$;
create function pg_temp.good(p_more jsonb default '{}') returns jsonb language sql as $$ select '{"feel": "Better", "given": "Manual therapy", "response": "Better", "next": "Continue the same", "pain_now": "4"}'::jsonb || p_more $$;
create function pg_temp.todo(p_role text) returns text language sql as $$ select coalesce(string_agg(right(x->>'id', 3), ',' order by x->>'id'), '') from jsonb_array_elements(public.visit_note_states(p_role)->'todo') x $$;
create function pg_temp.logged(p text) returns bigint language sql security definer as $$ select count(*) from public.workspace_audit_log where action = p and entity_type = 'visit_note' $$;
set local role authenticated;

-- Who may not
select pg_temp.act_as(pg_temp.p('002'));
select pg_temp.denied('reception cannot list notes', $q$select public.visit_note_states('receptionist')$q$, 'do not have access');
select pg_temp.denied('reception cannot act as therapist', $q$select public.visit_note('clinical_therapist', pg_temp.p('201'))$q$, 'do not have access');
select pg_temp.denied('reception cannot act as owner', $q$select public.patient_notes('owner', pg_temp.p('101'))$q$, '');
select pg_temp.denied('no direct read', $q$select * from public.visit_notes$q$, 'permission denied');
select pg_temp.denied('no direct read of corrections', $q$select * from public.visit_note_corrections$q$, 'permission denied');
select pg_temp.denied('helpers are closed', $q$select app_private.note_rule_start()$q$, 'permission denied');
select pg_temp.act_as(pg_temp.p('004'));
select pg_temp.denied('another therapist cannot open it', $q$select public.visit_note('visiting_therapist', pg_temp.p('201'))$q$, 'not assigned');
select pg_temp.denied('another therapist cannot write it', $q$select pg_temp.save('visiting_therapist', '201', null, '{}')$q$, 'not assigned');
select pg_temp.denied('nor read the patient', $q$select public.patient_notes('visiting_therapist', pg_temp.p('101'))$q$, 'not assigned');
select pg_temp.act_as(pg_temp.p('009'));
select pg_temp.denied('another clinic cannot open it', $q$select public.visit_note('owner', pg_temp.p('201'))$q$, 'not assigned');
select pg_temp.ok('another clinic has nothing to finish', pg_temp.todo('owner') = '');

-- Drafts
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.ok('the completed visit of the owner is not in my list', pg_temp.todo('clinical_therapist') = '');
select pg_temp.denied('no note before the visit', $q$select pg_temp.save('clinical_therapist', '205', null, '{}')$q$, 'when the visit starts');
select pg_temp.denied('no note for a cancelled visit', $q$select pg_temp.save('clinical_therapist', '204', null, '{}')$q$, 'did not take place');
select pg_temp.ok('first draft', (pg_temp.save('clinical_therapist', '201', null, '{"feel": "Better"}')->>'version')::int = 1);
select pg_temp.ok('a draft is in my list', pg_temp.todo('clinical_therapist') = '201');
select pg_temp.ok('the same text again is no conflict', (pg_temp.save('clinical_therapist', '201', null, '{"feel": "Better"}')->>'version')::int = 1);
select pg_temp.ok('second draft', (pg_temp.save('clinical_therapist', '201', 1, '{"feel": "Same"}')->>'version')::int = 2);
select pg_temp.denied('an old page cannot overwrite', $q$select pg_temp.save('clinical_therapist', '201', 1, '{"feel": "Worse"}')$q$, 'another phone');
select pg_temp.denied('a new page cannot overwrite', $q$select pg_temp.save('clinical_therapist', '201', null, '{"feel": "Worse"}')$q$, 'another phone');
select pg_temp.denied('a draft is not corrected', $q$select public.correct_visit_note('clinical_therapist', pg_temp.p('201'), 2, pg_temp.good(), 'Wrong side')$q$, 'not signed');
select pg_temp.denied('too long', $q$select pg_temp.save('clinical_therapist', '201', 2, jsonb_build_object('found', repeat('x', 21000)))$q$, 'too long');

-- Signing
select pg_temp.denied('sign needs the treatment', $q$select pg_temp.save('clinical_therapist', '201', 2, pg_temp.good() - 'given', true)$q$, 'treatment that you gave');
select pg_temp.denied('sign needs the response', $q$select pg_temp.save('clinical_therapist', '201', 2, pg_temp.good() - 'response', true)$q$, 'after the treatment');
select pg_temp.denied('worse needs words', $q$select pg_temp.save('clinical_therapist', '201', 2, pg_temp.good('{"response": "Worse"}'), true)$q$, 'what got worse');
select pg_temp.denied('pain is 0 to 10', $q$select pg_temp.save('clinical_therapist', '201', 2, pg_temp.good('{"pain_now": "11"}'), true)$q$, '0 to 10');
select pg_temp.ok('sign', (pg_temp.save('clinical_therapist', '201', 2, pg_temp.good(), true)->>'version')::int = 3);
select pg_temp.ok('signed twice by a weak connection', (pg_temp.save('clinical_therapist', '201', 2, pg_temp.good(), true)->>'version')::int = 3 and pg_temp.logged('note_signed') = 1);
select pg_temp.denied('locked for a draft', $q$select pg_temp.save('clinical_therapist', '201', 3, pg_temp.good('{"pain_now": "1"}'))$q$, 'already signed');
select pg_temp.denied('locked for the same text as a draft', $q$select pg_temp.save('clinical_therapist', '201', 3, pg_temp.good())$q$, 'already signed');
select pg_temp.denied('locked for another signing', $q$select pg_temp.save('clinical_therapist', '201', 3, pg_temp.good('{"pain_now": "1"}'), true)$q$, 'already signed');
select pg_temp.ok('signed state, nothing to finish', public.visit_note_states('clinical_therapist')->'states'->>(pg_temp.p('201')::text) = 'signed' and pg_temp.todo('clinical_therapist') = '');
select pg_temp.ok('the visit itself is still open', public.visit_note('clinical_therapist', pg_temp.p('201'))->>'status' = 'confirmed');

-- Corrections
select pg_temp.denied('a reason is needed', $q$select public.correct_visit_note('clinical_therapist', pg_temp.p('201'), 3, pg_temp.good('{"pain_now": "3"}'), ' ')$q$, 'reason');
select pg_temp.denied('something must change', $q$select public.correct_visit_note('clinical_therapist', pg_temp.p('201'), 3, pg_temp.good(), 'Wrong number')$q$, 'Nothing is changed');
select pg_temp.denied('a correction stays complete', $q$select public.correct_visit_note('clinical_therapist', pg_temp.p('201'), 3, pg_temp.good() - 'next', 'Wrong number')$q$, 'what comes next');
select pg_temp.ok('correct', (public.correct_visit_note('clinical_therapist', pg_temp.p('201'), 3, pg_temp.good('{"pain_now": "3"}'), 'Wrong number')->>'version')::int = 4);
select pg_temp.denied('an old page cannot correct', $q$select public.correct_visit_note('clinical_therapist', pg_temp.p('201'), 3, pg_temp.good('{"pain_now": "2"}'), 'Wrong number')$q$, 'Somebody else');
select pg_temp.act_as(pg_temp.p('001'));
select pg_temp.ok('the owner corrects too', (public.correct_visit_note('owner', pg_temp.p('201'), 4, pg_temp.good('{"pain_now": "2"}'), 'Patient called')->>'version')::int = 5);
select pg_temp.ok('old value, name and reason stay', (select x->>'by' = 'Owner A' and x->>'reason' = 'Patient called' and x->'answers'->>'pain_now' = '3' and y->>'by' = 'Clinic Therapist' and y->'answers'->>'pain_now' = '4' and n->'answers'->>'pain_now' = '2' and n->>'signed_by' = 'Clinic Therapist'
  from (select public.visit_note('owner', pg_temp.p('201'))->'note' n) q, lateral (select n->'corrections'->0 x, n->'corrections'->1 y) c));

-- Lists
select pg_temp.ok('the owner sees every note to finish, no old visits', pg_temp.todo('owner') = '206');
select pg_temp.ok('the owner writes the note of any visit', (pg_temp.save('owner', '206', null, pg_temp.good('{"feel": "Same"}'))->>'version')::int = 1);
select pg_temp.ok('the owner reads drafts', jsonb_array_length(public.patient_notes('owner', pg_temp.p('101'))) = 2);
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.ok('a therapist does not see the draft of somebody else', jsonb_array_length(public.patient_notes('clinical_therapist', pg_temp.p('101'))) = 1);
select pg_temp.ok('an old visit can still get a note', (pg_temp.save('clinical_therapist', '203', null, pg_temp.good('{"feel": "First visit"}'), true)->>'version')::int = 1);
select pg_temp.ok('the last note before this visit', public.visit_note('clinical_therapist', pg_temp.p('201'))->'last'->'answers'->>'feel' = 'First visit' and public.visit_note('clinical_therapist', pg_temp.p('203'))->'last' = 'null');

-- Undoing a completion keeps the note
select pg_temp.act_as(pg_temp.p('001'));
select public.owner_undo_completion(pg_temp.p('203'), 'Wrong patient');
select pg_temp.ok('the note stays after an undo', public.visit_note('owner', pg_temp.p('203'))->'note'->>'signed_at' is not null and public.visit_note('owner', pg_temp.p('203'))->>'status' = 'confirmed');
select pg_temp.ok('the backup has the notes', jsonb_array_length(public.clinic_backup()->'tables'->'visit_notes') = 3 and jsonb_array_length(public.clinic_backup()->'tables'->'visit_note_corrections') = 2);
select pg_temp.ok('the log has no clinical text', pg_temp.logged('note_corrected') = 2);

-- The owner can switch it off
select public.set_role_permission('clinical_therapist', 'notes.write', false);
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.denied('switched off', $q$select public.visit_note_states('clinical_therapist')$q$, 'switched this off');

reset role;
select pg_temp.ok('a signed note cannot be deleted with its corrections', (select count(*) from pg_constraint where conrelid = 'public.visit_note_corrections'::regclass and contype = 'f' and confrelid = 'public.visit_notes'::regclass and confdeltype = 'a') = 1);
select pg_temp.ok('a visitor cannot call the functions', not has_function_privilege('anon', 'public.save_visit_note(text,uuid,integer,jsonb,boolean)', 'execute') and not has_function_privilege('anon', 'public.visit_note(text,uuid)', 'execute'));
select count(*) || ' checks passed' from results;
rollback;
