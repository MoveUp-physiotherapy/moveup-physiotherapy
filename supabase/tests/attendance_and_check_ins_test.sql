-- Checks attendance, home-visit check-in and the deletion of old evidence. Uses made-up people and rolls everything back.
-- Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/attendance_and_check_ins_test.sql
-- Files are only rows in storage.objects here. The storage service itself is not part of this test.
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
create function pg_temp.photo(p_visit text, p_file text default '01') returns text language sql as $$
  select '00000000-0000-4000-8000-000000000' || p_visit || '/00000000-0000-4000-8000-0000000009' || p_file || '.jpg' $$;
create function pg_temp.upload(p_visit text, p_file text default '01') returns void language sql as $$
  insert into storage.objects (bucket_id, name) values ('visit-check-ins', pg_temp.photo(p_visit, p_file)) $$;
create function pg_temp.check_in(p_visit text, p_file text default '01', p_lat float8 default 23.0225, p_lng float8 default 72.5714) returns jsonb language sql as $$
  select public.therapist_check_in(('00000000-0000-4000-8000-000000000' || p_visit)::uuid, pg_temp.photo(p_visit, p_file), p_lat, p_lng, 12, case when p_lat is null then 'denied' end, case when p_lat is null then 'Location is blocked' end) $$;
-- A Time In with a new photo and a place, for the person who is signed in.
create sequence pg_temp.shots;
grant all on sequence pg_temp.shots to authenticated;
create function pg_temp.selfie() returns text language sql as $$
  insert into storage.objects (bucket_id, name) values ('visit-check-ins', 'attendance/' || (current_setting('request.jwt.claims')::json->>'sub') || '/00000000-0000-4000-8000-' || lpad(nextval('pg_temp.shots')::text, 12, '0') || '.jpg');
  select 'attendance/' || (current_setting('request.jwt.claims')::json->>'sub') || '/00000000-0000-4000-8000-' || lpad(currval('pg_temp.shots')::text, 12, '0') || '.jpg' $$;
create function pg_temp.time_in(p_role text default 'clinical_therapist') returns jsonb language sql as $$
  select public.attendance_time_in(p_role, pg_temp.selfie(), 23.03, 72.58, 10) $$;
create function pg_temp.time_out() returns jsonb language sql as $$ select public.attendance_time_out(23.03, 72.58, 10) $$;

-- Two clinics. 01 owner A, 02 reception, 03 clinic therapist, 04 visiting therapist, 05 both, 09 owner B.
insert into auth.users (id, email, encrypted_password)
select ('00000000-0000-4000-8000-0000000000' || n)::uuid, 'person' || n || '@example.test', 'hash-' || n from unnest(array['01', '02', '03', '04', '05', '09']) n;
insert into public.workspaces (id, owner_user_id, name) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000001', 'Clinic A'),
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', '00000000-0000-4000-8000-000000000009', 'Clinic B');
insert into public.profiles (id, full_name, role, workspace_id) values
  ('00000000-0000-4000-8000-000000000001', 'Owner A', 'admin', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'),
  ('00000000-0000-4000-8000-000000000009', 'Owner B', 'physiotherapist', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002');
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'Reception', '', array['receptionist']);
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 'Clinic Therapist', '', array['clinical_therapist']);
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000004', 'Rahul', '', array['visiting_therapist']);
select public.staff_admin_register('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000005', 'Both Roles', '', array['clinical_therapist', 'visiting_therapist']);
update auth.users set encrypted_password = 'own-' || id;
insert into public.patients (id, workspace_id, full_name, phone, default_session_fee) values
  ('00000000-0000-4000-8000-000000000101', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Amit', '1111111', 700),
  ('00000000-0000-4000-8000-000000000109', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', 'Patient Of B', '9999999', 900);
-- The clinic day follows the clinic's time zone. Choosing one where it is about noon keeps this test valid at every hour.
insert into public.clinic_settings (workspace_id, clinic_name, timezone)
select id, name, (select 'Etc/GMT' || case when h > 0 then '+' || h when h < 0 then '' || h else '' end from (select extract(hour from now() at time zone 'UTC')::int - 12 h) x) from public.workspaces
on conflict (workspace_id) do update set timezone = excluded.timezone;
-- 201 home now (04), 202 clinic now (05), 203 home later today (05), 204 home tomorrow (04), 205 home today without GPS (04)
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type)
select ('00000000-0000-4000-8000-000000000' || n)::uuid, 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', ('00000000-0000-4000-8000-0000000000' || t)::uuid,
  now() + s, now() + s + interval '30 min', 'Address', 'Exercise', 'confirmed', v
from (values ('201', '04', interval '-10 min', 'home'), ('202', '05', interval '-10 min', 'clinic'), ('203', '05', interval '2 hour', 'home'),
  ('204', '04', interval '1 day', 'home'), ('205', '04', interval '-1 hour', 'home')) x(n, t, s, v);

set local role authenticated;

-- Attendance
select pg_temp.act_as('03');
select pg_temp.ok('time in opens a shift', pg_temp.time_in()->>'state' = 'open');
select pg_temp.denied('no photo while timed in', 'select pg_temp.selfie()', 'row-level security');
select pg_temp.denied('no time in without its photo', $q$select public.attendance_time_in('clinical_therapist', 'attendance/00000000-0000-4000-8000-000000000003/x.jpg')$q$, 'photo did not arrive');
select pg_temp.denied('therapist cannot correct hours', $q$select public.save_attendance(null, '00000000-0000-4000-8000-000000000003', now() - interval '5 hour', now() - interval '4 hour', 'Wrong')$q$, 'owner');
select pg_temp.denied('therapist cannot see the team', 'select public.team_activity(now(), now())', 'owner');
reset role; update public.staff_attendance set time_in = now() - interval '3 hours'; set local role authenticated;
select pg_temp.ok('time out closes it', pg_temp.time_out()->>'state' = 'closed');
select pg_temp.denied('no time out without time in', 'select public.attendance_time_out()', 'no open Time In');
select pg_temp.ok('own history', jsonb_array_length(public.my_attendance(now() - interval '1 day', now() + interval '1 day')) = 1);
select pg_temp.act_as('05');
select pg_temp.ok('history shows only own shifts', jsonb_array_length(public.my_attendance(now() - interval '1 day', now() + interval '1 day')) = 0);
select pg_temp.time_in();
reset role; update public.staff_attendance set time_in = now() - interval '20 hours' where time_out is null; set local role authenticated;
select pg_temp.denied('a forgotten shift cannot be closed the next day', 'select public.attendance_time_out()', 'no open Time In');
select pg_temp.ok('a new day can start after a forgotten time out', pg_temp.time_in()->>'state' = 'open');
select pg_temp.ok('the forgotten shift is marked', (select count(*) from jsonb_array_elements(public.my_attendance(now() - interval '2 day', now() + interval '1 day')) s where s->>'state' = 'missed') = 1);
select pg_temp.act_as('04');
select pg_temp.denied('visiting therapist has no clinic attendance', $q$select pg_temp.time_in('clinical_therapist')$q$, 'access');
select pg_temp.act_as('02');
select pg_temp.denied('reception has no clinic attendance', 'select public.attendance_time_in()', 'access');

select pg_temp.act_as('01');
create temp table missed as select (s->>'id')::uuid id from jsonb_array_elements(public.team_activity(now() - interval '2 day', now() + interval '1 day')->'attendance') s where s->>'state' = 'missed';
select pg_temp.denied('correction needs a reason', format($q$select public.save_attendance(%L, null, now() - interval '20 hour', now() - interval '12 hour', '')$q$, id), 'reason') from missed;
select pg_temp.denied('time out after time in', format($q$select public.save_attendance(%L, null, now() - interval '12 hour', now() - interval '13 hour', 'Forgot')$q$, id), 'after Time In') from missed;
select pg_temp.denied('no future hours', format($q$select public.save_attendance(%L, null, now() - interval '1 hour', now() + interval '1 hour', 'Forgot')$q$, id), 'future') from missed;
select public.save_attendance(id, null, now() - interval '20 hour', now() - interval '12 hour', 'Forgot to press') from missed;
select pg_temp.ok('correction is saved', (select s->>'state' = 'closed' and (s->>'corrected')::boolean from missed, jsonb_array_elements(public.team_activity(now() - interval '2 day', now() + interval '1 day')->'attendance') s where (s->>'id')::uuid = missed.id));
select pg_temp.ok('correction is in the audit log', (select reason = 'Forgot to press' from public.workspace_audit_log where action = 'attendance_corrected'));
select pg_temp.denied('hours cannot overlap', $q$select public.save_attendance(null, '00000000-0000-4000-8000-000000000005', now() - interval '13 hour', now() - interval '11 hour', 'Extra')$q$, 'overlap');
select pg_temp.denied('hours only for therapists', $q$select public.save_attendance(null, '00000000-0000-4000-8000-000000000002', now() - interval '13 hour', now() - interval '11 hour', 'Extra')$q$, 'Choose a therapist');
select pg_temp.act_as('09');
select pg_temp.denied('another owner cannot correct', format($q$select public.save_attendance(%L, null, now() - interval '20 hour', now() - interval '12 hour', 'Other')$q$, id), 'not found') from missed;

-- Photo upload rules
select pg_temp.act_as('05');
select pg_temp.denied('no photo for another person''s visit', $q$select pg_temp.upload('201')$q$, 'row-level security');
select pg_temp.denied('no photo for a clinic visit', $q$select pg_temp.upload('202')$q$, 'row-level security');
select pg_temp.act_as('02');
select pg_temp.denied('reception cannot upload', $q$select pg_temp.upload('201')$q$, 'row-level security');
select pg_temp.act_as('04');
select pg_temp.denied('no photo for tomorrow', $q$select pg_temp.upload('204')$q$, 'row-level security');
select pg_temp.denied('no other file names', $q$insert into storage.objects (bucket_id, name) values ('visit-check-ins', '00000000-0000-4000-8000-000000000201/../x.jpg')$q$, 'row-level security');
select pg_temp.denied('no upload to the clinical files', $q$insert into storage.objects (bucket_id, name) values ('clinical-files', pg_temp.photo('201'))$q$, 'row-level security');

-- Check-in
select pg_temp.denied('completion needs a check-in', $q$select public.therapist_complete_visit('visiting_therapist', '00000000-0000-4000-8000-000000000201')$q$, 'Check in at');
select pg_temp.denied('check-in needs the photo', $q$select pg_temp.check_in('201')$q$, 'photo did not arrive');
select pg_temp.denied('check-in cannot use the photo of another visit', $q$select public.therapist_check_in('00000000-0000-4000-8000-000000000205', pg_temp.photo('201'))$q$, 'photo did not arrive');
select pg_temp.upload('201');
select pg_temp.denied('no check-in for tomorrow', $q$select pg_temp.check_in('204')$q$, 'on the day');
select pg_temp.denied('no check-in for another person', $q$select pg_temp.check_in('203')$q$, 'not assigned');
select pg_temp.denied('impossible place is refused', $q$select pg_temp.check_in('201', '01', 123, 72)$q$, 'latitude');
select pg_temp.ok('check-in saves the location', (pg_temp.check_in('201')->>'gps_captured')::boolean);
select pg_temp.denied('no second check-in', $q$select pg_temp.check_in('201')$q$, 'already checked in');
select pg_temp.denied('no second photo after check-in', $q$select pg_temp.upload('201', '02')$q$, 'row-level security');
select pg_temp.ok('check-in does not complete the visit', (select v->>'status' = 'confirmed' and v->>'checked_in_at' is not null
  from jsonb_array_elements(public.therapist_visits('visiting_therapist', now() - interval '1 day', now() + interval '1 day')) v where v->>'id' like '%201'));
select pg_temp.upload('205');
select pg_temp.ok('check-in works without a location and says so', not (pg_temp.check_in('205', '01', null, null)->>'gps_captured')::boolean);
select pg_temp.ok('therapist cannot read the photo again', (select count(*) from storage.objects) = 0);
select pg_temp.ok('completion works after check-in', public.therapist_complete_visit('visiting_therapist', '00000000-0000-4000-8000-000000000201') ? 'session_number');
select pg_temp.denied('visiting therapist cannot run the clean-up', 'select public.purge_visit_evidence()', 'permission denied');

-- Owner
select pg_temp.act_as('01');
create temp table seen as select v from jsonb_array_elements(public.team_activity(now() - interval '1 day', now() + interval '2 day')->'home_visits') v;
select pg_temp.ok('owner sees home visits only', (select count(*) from seen) = 4);
select pg_temp.ok('owner sees photo, place and both times', (select v->'check_in'->>'latitude' = '23.0225' and v->'check_in'->>'photo_path' = pg_temp.photo('201') and v->>'completed_at' is not null from seen where v->>'id' like '%201'));
select pg_temp.ok('missing location is visible', (select not (v->'check_in'->>'gps_captured')::boolean and v->'check_in'->>'location_problem' = 'denied' and v->'check_in'->>'latitude' is null from seen where v->>'id' like '%205'));
select pg_temp.ok('owner can open both photos', (select count(*) from storage.objects where name not like 'attendance/%') = 2);
select pg_temp.ok('owner was notified', (select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-000000000001' and message like 'Rahul has reached Amit''s home.%') = 2);
select pg_temp.ok('notification has no clinical detail', (select count(*) from public.notifications where message ilike '%Exercise%' or message like '%1111111%') = 0);
select pg_temp.ok('no place in the audit log', (select count(*) from public.workspace_audit_log where to_jsonb(workspace_audit_log)::text like '%23.0225%') = 0);
select pg_temp.act_as('09');
select pg_temp.ok('another clinic sees nothing', (select count(*) from storage.objects) = 0 and (select count(*) from public.notifications) = 0
  and jsonb_array_length(public.team_activity(now() - interval '9 day', now() + interval '9 day')->'home_visits') = 0
  and jsonb_array_length(public.team_activity(now() - interval '9 day', now() + interval '9 day')->'attendance') = 0);
do $$ declare t text; u text; begin
  foreach u in array array['01', '03', '04'] loop
    perform pg_temp.act_as(u);
    foreach t in array array['staff_attendance', 'visit_check_ins'] loop
      perform pg_temp.denied(format('%s cannot read %s directly', u, t), format('select * from public.%I', t), 'permission denied');
    end loop;
  end loop;
end $$;

-- A visit moved to another day needs a new check-in
reset role;
update public.appointments set scheduled_start = scheduled_start + interval '1 day', scheduled_end = scheduled_end + interval '1 day' where id = '00000000-0000-4000-8000-000000000205';
set local role authenticated;
select pg_temp.act_as('04');
select pg_temp.ok('an old check-in does not count after a move', (select v->>'checked_in_at' is null from jsonb_array_elements(public.therapist_visits('visiting_therapist', now(), now() + interval '2 day')) v where v->>'id' like '%205'));

-- Switches
select pg_temp.act_as('01');
select public.set_role_permission('visiting_therapist', 'checkin.required', false);
select public.set_role_permission('clinical_therapist', 'attendance.record', false);
reset role;
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status)
values ('00000000-0000-4000-8000-000000000206', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000004', now() - interval '3 hour', now() - interval '2 hour', 'Address', 'Exercise', 'confirmed');
set local role authenticated;
select pg_temp.act_as('04');
select pg_temp.ok('completion without check-in when the owner allows it', public.therapist_complete_visit('visiting_therapist', '00000000-0000-4000-8000-000000000206') ? 'session_number');
select pg_temp.act_as('03');
select pg_temp.denied('attendance stops after the switch is off', 'select public.attendance_time_in()', 'switched this off');

-- Clean-up after 30 days
reset role;
select pg_temp.ok('evidence is kept for 30 days', (select bool_and(evidence_expires_at = checked_in_at + interval '30 days') from public.visit_check_ins));
select pg_temp.ok('nothing is deleted early', public.purge_visit_evidence() = '[]' and (select count(*) from public.visit_check_ins where photo_path is not null) = 2);
insert into storage.objects (bucket_id, name, created_at) values ('visit-check-ins', pg_temp.photo('204', '07'), now() - interval '2 days'), ('visit-check-ins', pg_temp.photo('204', '08'), now()), ('clinical-files', 'keep.pdf', now() - interval '90 days');
update public.visit_check_ins set evidence_expires_at = now() - interval '2 days' where appointment_id = '00000000-0000-4000-8000-000000000201';
set local role authenticated; select pg_temp.act_as('01');
select pg_temp.ok('expired evidence is hidden before the clean-up runs', (select (v->'check_in'->>'expired')::boolean and v->'check_in'->>'latitude' is null and v->'check_in'->>'photo_path' is null
  from jsonb_array_elements(public.team_activity(now() - interval '1 day', now() + interval '1 day')->'home_visits') v where v->>'id' like '%201') and (select count(*) from storage.objects where name not like 'attendance/%') = 1);
select pg_temp.ok('owner is warned when the clean-up is late', (public.team_activity(now(), now())->>'evidence_overdue')::int = 1);
reset role;
select pg_temp.ok('clean-up asks for the expired and the unfinished photo only', (select jsonb_agg(x order by x) from jsonb_array_elements(public.purge_visit_evidence()) x) = to_jsonb(array[pg_temp.photo('201'), pg_temp.photo('204', '07')]));
select pg_temp.ok('place is deleted at once', (select latitude is null and longitude is null and accuracy_m is null from public.visit_check_ins where appointment_id = '00000000-0000-4000-8000-000000000201'));
select pg_temp.ok('photo is not called deleted while the file exists', (select evidence_deleted_at is null and photo_path is not null from public.visit_check_ins where appointment_id = '00000000-0000-4000-8000-000000000201'));
select pg_temp.ok('a failed run is repeated', jsonb_array_length(public.purge_visit_evidence()) = 2);
delete from storage.objects where name in (pg_temp.photo('201'), pg_temp.photo('204', '07'));
select pg_temp.ok('nothing is left to delete', public.purge_visit_evidence() = '[]');
select pg_temp.ok('deletion is confirmed and logged once', (select evidence_deleted_at is not null and photo_path is null from public.visit_check_ins where appointment_id = '00000000-0000-4000-8000-000000000201')
  and (select count(*) = 1 and bool_and(after_data::text not like '%.jpg%') from public.workspace_audit_log where action = 'visit_evidence_deleted'));
select pg_temp.ok('the visit, the session and the check-in time stay', (select status = 'completed' from public.appointments where id = '00000000-0000-4000-8000-000000000201')
  and exists (select 1 from public.session_records where appointment_id = '00000000-0000-4000-8000-000000000201')
  and (select checked_in_at is not null and gps_captured from public.visit_check_ins where appointment_id = '00000000-0000-4000-8000-000000000201'));
select pg_temp.ok('other files are not touched', exists (select 1 from storage.objects where name = 'keep.pdf'));

-- Signed-out visitors
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$ begin
  begin perform public.team_activity(now(), now()); raise exception 'FAILED: anon can call team_activity'; exception when insufficient_privilege then null; end;
  begin perform public.therapist_check_in(null, null); raise exception 'FAILED: anon can check in'; exception when insufficient_privilege then null; end;
  begin perform public.purge_visit_evidence(); raise exception 'FAILED: anon can run the clean-up'; exception when insufficient_privilege then null; end;
end $$;
reset role;

select count(*) || ' checks passed' as result from results;
rollback;
