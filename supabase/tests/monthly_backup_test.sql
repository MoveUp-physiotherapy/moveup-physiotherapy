-- Checks the monthly backup: when it is due, who can download it, and that it holds only this clinic's records. Uses made-up people and rolls everything back.
-- Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/monthly_backup_test.sql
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

-- When it is due
reset role;
select pg_temp.ok('the last day of a month counts itself', app_private.last_backup_day('2026-12-31') = '2026-12-31' and app_private.last_backup_day('2027-02-28') = '2027-02-28' and app_private.last_backup_day('2028-02-29') = '2028-02-29');
select pg_temp.ok('other days point to the end of the month before', app_private.last_backup_day('2027-01-01') = '2026-12-31' and app_private.last_backup_day('2027-01-30') = '2026-12-31' and app_private.last_backup_day('2028-02-28') = '2028-01-31' and app_private.last_backup_day('2027-03-30') = '2027-02-28');
update public.patients set created_at = '2026-12-01';
create function pg_temp.due(p_at timestamptz) returns boolean language sql as $f$ select (app_private.backup_state(p_at)->>'due')::boolean $f$;
select pg_temp.act_as('01');
select pg_temp.ok('nothing before 31 December 2026', not pg_temp.due('2026-12-30 23:59+05:30'));
select pg_temp.ok('due from midnight in India', pg_temp.due('2026-12-31 00:00+05:30'));
select pg_temp.ok('still due days later when nobody downloaded it', pg_temp.due('2027-01-09 10:00+05:30'));
insert into public.workspace_audit_log (workspace_id, entity_type, action, created_at) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'backup', 'backup_downloaded', '2027-01-09 10:05+05:30');
select pg_temp.ok('not due after the download', not pg_temp.due('2027-01-09 10:06+05:30') and not pg_temp.due('2027-01-30 23:00+05:30'));
select pg_temp.ok('due again on the last day of the next month', pg_temp.due('2027-01-31 08:00+05:30'));
insert into public.workspace_audit_log (workspace_id, entity_type, action, created_at) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'backup', 'backup_downloaded', '2027-01-30 10:00+05:30');
select pg_temp.ok('a download one day early does not count for the month', pg_temp.due('2027-01-31 08:00+05:30'));
select pg_temp.act_as('09');
select pg_temp.ok('a download of clinic A does not count for clinic B', pg_temp.due('2027-01-09 10:06+05:30'));
update public.patients set created_at = '2027-02-10' where workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002';
select pg_temp.ok('a clinic whose first patient came later is not asked', not pg_temp.due('2027-02-11 10:00+05:30'));
delete from public.workspace_audit_log where action = 'backup_downloaded';
insert into public.visit_check_ins (workspace_id, appointment_id, therapist_id, checked_in_at, gps_captured, photo_path, latitude, longitude, accuracy_m, evidence_expires_at)
  values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('201'), pg_temp.id('003'), now(), true, 'secret-photo.jpg', 23.0, 72.5, 10, now() + interval '30 day');
create table public.made_later (id int, workspace_id uuid);
insert into public.made_later values (7, 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'), (8, 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002');

-- What is in it
set local role authenticated;
select pg_temp.act_as('01');
create temp table file as select public.clinic_backup() b;
grant all on file to authenticated;
select pg_temp.ok('every patient and visit of the clinic is in it', (select jsonb_array_length(b->'tables'->'patients') = 2 and jsonb_array_length(b->'tables'->'appointments') = 6 from file));
select pg_temp.ok('nothing of the other clinic is in it', (select b::text not like '%b1e6cfc2-41d9-4e51-8aa0-6848c79f0002%' and b::text not like '%Patient Of B%' and b::text not like '%person09%' from file));
select pg_temp.ok('no password, also not in stored form', (select b::text not like '%encrypted_password%' and b::text not like '%own-0000%' from file));
select pg_temp.ok('sign-in emails are in it', (select b->'emails'->>pg_temp.id('002')::text = 'person02@example.test' from file));
select pg_temp.ok('a check-in is in it without its photo and location', (select jsonb_array_length(b->'tables'->'visit_check_ins') = 1 and b::text not like '%secret-photo%' and not (b->'tables'->'visit_check_ins'->0 ?| array['latitude', 'longitude', 'photo_path', 'out_latitude']) from file));
select pg_temp.ok('a table made later is in it by itself', (select b->'tables'->'made_later' = '[{"id": 7, "workspace_id": "b1e6cfc2-41d9-4e51-8aa0-6848c79f0001"}]' from file));
select pg_temp.ok('the answer has the new date', (public.backup_downloaded('{"patients": 2}')->>'last_at') is not null);
select pg_temp.ok('the download is noted', exists (select 1 from public.workspace_audit_log where action = 'backup_downloaded' and actor_user_id = pg_temp.id('001') and after_data->>'patients' = '2'));
select pg_temp.denied('only counts can be noted', $q$select public.backup_downloaded('[1]')$q$, 'Unknown backup');

-- Who
select pg_temp.act_as('02');
select pg_temp.denied('reception cannot use ' || call, 'select public.' || call, 'Only the clinic owner') from unnest(array['clinic_backup()', 'backup_state()', $q$backup_downloaded('{}')$q$]) call;
select pg_temp.act_as('03');
select pg_temp.denied('a therapist cannot use ' || call, 'select public.' || call, 'Only the clinic owner') from unnest(array['clinic_backup()', 'backup_state()', $q$backup_downloaded('{}')$q$]) call;
select pg_temp.act_as('09');
select pg_temp.ok('an owner with role physiotherapist gets the own clinic', (select b->'clinic'->>'name' = 'Clinic B' and jsonb_array_length(b->'tables'->'patients') = 1 from (select public.clinic_backup() b) x));
reset role;
select pg_temp.ok('a visitor cannot call it', not has_function_privilege('anon', 'public.clinic_backup()', 'execute') and not has_function_privilege('anon', 'public.backup_state()', 'execute'));

select count(*) || ' checks passed' from results;
rollback;
