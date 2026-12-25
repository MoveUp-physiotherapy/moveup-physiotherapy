-- Checks the live photo and location of Time In and Time Out, the reason for a missing location, and the "far from home" mark.
-- Uses made-up people and rolls everything back. Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/attendance_photo_and_place_test.sql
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
-- 210 is a later visit to the same home, 211 to the same patient at another address.
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type)
select ('00000000-0000-4000-8000-000000000' || n)::uuid, 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '00000000-0000-4000-8000-000000000101', ('00000000-0000-4000-8000-0000000000' || t)::uuid,
  now() + s, now() + s + interval '30 min', 'Address', 'Exercise', 'confirmed', v
from (values ('201', '04', interval '-10 min', 'home'), ('202', '05', interval '-10 min', 'clinic'), ('203', '05', interval '2 hour', 'home'),
  ('204', '04', interval '1 day', 'home'), ('205', '04', interval '-1 hour', 'home'), ('210', '05', interval '-2 hour', 'home'), ('211', '05', interval '-3 hour', 'home')) x(n, t, s, v);

update public.appointments set visit_address = 'Another address' where id = '00000000-0000-4000-8000-000000000211';
set local role authenticated;

-- Time In: photo, place or reason
select pg_temp.act_as('04');
select pg_temp.denied('an old app page is told to refresh', 'select public.attendance_time_in()', 'access');
select pg_temp.denied('time in needs a photo', $q$select public.attendance_time_in('visiting_therapist', null, 23, 72, 5)$q$, 'live photo');
select pg_temp.denied('no upload in the folder of another person', $q$insert into storage.objects (bucket_id, name) values ('visit-check-ins', 'attendance/00000000-0000-4000-8000-000000000003/00000000-0000-4000-8000-000000000001.jpg')$q$, 'row-level security');
select pg_temp.denied('no other file names', $q$insert into storage.objects (bucket_id, name) values ('visit-check-ins', 'attendance/00000000-0000-4000-8000-000000000004/me.png')$q$, 'row-level security');
create temp table shot as select pg_temp.selfie() as path;
select pg_temp.denied('no location needs a reason', format($q$select public.attendance_time_in('visiting_therapist', %L, null, null, null, 'denied', '  ')$q$, path), 'why the location') from shot;
select pg_temp.denied('half a location is no location', format($q$select public.attendance_time_in('visiting_therapist', %L, 23, null)$q$, path), 'why the location') from shot;
select pg_temp.denied('a role the person does not have', format($q$select public.attendance_time_in('clinical_therapist', %L, 23, 72, 5)$q$, path), 'access') from shot;
select pg_temp.denied('no made-up role', format($q$select public.attendance_time_in('receptionist', %L, 23, 72, 5)$q$, path), 'access') from shot;
select pg_temp.ok('visiting therapist can time in without a location, with a reason', (select s->>'state' = 'open' and s->>'role' = 'visiting_therapist' and not (s->>'in_gps')::boolean
  from (select public.attendance_time_in('visiting_therapist', path, null, null, null, 'denied', ' Location is broken ') s from shot) x));
reset role; update public.staff_attendance set time_in = now() - interval '2 hours'; set local role authenticated;
select pg_temp.denied('time out without a location needs a reason', 'select public.attendance_time_out()', 'why the location');
select pg_temp.ok('a refused time out changes nothing', public.my_attendance(now() - interval '1 day', now() + interval '1 day')->0->>'state' = 'open');
select pg_temp.ok('time out saves the place', (select s->>'state' = 'closed' and (s->>'out_gps')::boolean from (select pg_temp.time_out() s) x));
select pg_temp.denied('a photo works once', format($q$select public.attendance_time_in('visiting_therapist', %L, 23, 72, 5)$q$, path), 'photo did not arrive') from shot;
select pg_temp.ok('own history has no photo and no place', public.my_attendance(now() - interval '1 day', now() + interval '1 day')::text !~ 'attendance/|23\.03|Location is broken');
select pg_temp.ok('therapist cannot open the photo again', (select count(*) from storage.objects) = 0);
select pg_temp.act_as('03');
select pg_temp.denied('an old app page in the clinic is told to refresh', 'select public.attendance_time_in()', 'Refresh the app');
select pg_temp.denied('no time in with the photo of another person', format($q$select public.attendance_time_in('clinical_therapist', %L, 23, 72, 5)$q$, path), 'photo did not arrive') from shot;
select pg_temp.act_as('02');
select pg_temp.denied('reception cannot time in', $q$select public.attendance_time_in('visiting_therapist', 'x', 23, 72, 5)$q$, 'access');
select pg_temp.denied('reception cannot upload a photo', 'select pg_temp.selfie()', 'access');
-- One day has one open shift, whatever the role.
select pg_temp.act_as('05');
create temp table spare as select pg_temp.selfie() as path;
select pg_temp.ok('a person with both roles times in for home visits', pg_temp.time_in('visiting_therapist')->>'role' = 'visiting_therapist');
select pg_temp.denied('and not for the clinic at the same time', format($q$select public.attendance_time_in('clinical_therapist', %L, 23, 72, 5)$q$, path), 'already pressed') from spare;
reset role; update public.staff_attendance set time_in = now() - interval '1 hour' where time_out is null; set local role authenticated;
select pg_temp.time_out();

-- Check-in: reason and distance
select pg_temp.upload('210'); select pg_temp.upload('211');
select pg_temp.denied('home check-in without a location needs a reason', $q$select public.therapist_check_in('00000000-0000-4000-8000-000000000210', pg_temp.photo('210'), null, null, null, 'timeout')$q$, 'why the location');
select pg_temp.act_as('04');
select pg_temp.upload('201');
select pg_temp.ok('first check-in', (pg_temp.check_in('201')->>'gps_captured')::boolean);
select pg_temp.denied('therapist cannot save the home', $q$select public.save_patient_home('00000000-0000-4000-8000-000000000201')$q$, 'owner');
select pg_temp.denied('no check-out before a check-in', $q$select public.therapist_check_out('00000000-0000-4000-8000-000000000205', 23, 72, 5)$q$, 'Check in at');
select pg_temp.upload('205'); select pg_temp.check_in('205', '01', null, null);
select pg_temp.denied('check-out without a location needs a reason', $q$select public.therapist_check_out('00000000-0000-4000-8000-000000000201')$q$, 'why the location');
select pg_temp.ok('check-out saves the place', (public.therapist_check_out('00000000-0000-4000-8000-000000000201', 23.0226, 72.5714, 8)->>'gps_captured')::boolean);
select pg_temp.denied('no second check-out', $q$select public.therapist_check_out('00000000-0000-4000-8000-000000000201', 23, 72, 5)$q$, 'already checked out');
select pg_temp.ok('therapist sees the own check-out', (select count(*) = 1 from jsonb_object_keys(public.my_check_outs(now() - interval '1 day', now() + interval '1 day'))));
select pg_temp.ok('check-out does not complete the visit', (select v->>'status' = 'confirmed' from jsonb_array_elements(public.therapist_visits('visiting_therapist', now() - interval '1 day', now() + interval '1 day')) v where v->>'id' like '%201'));
select pg_temp.ok('a completed visit can still be checked out', public.therapist_complete_visit('visiting_therapist', '00000000-0000-4000-8000-000000000205') is not null
  and not (public.therapist_check_out('00000000-0000-4000-8000-000000000205', null, null, null, 'timeout', 'In the lift')->>'gps_captured')::boolean);
select pg_temp.act_as('05');
select pg_temp.denied('no check-out of another person''s visit', $q$select public.therapist_check_out('00000000-0000-4000-8000-000000000201', 23, 72, 5)$q$, 'Check in at');
select pg_temp.ok('no check-outs of another person', public.my_check_outs(now() - interval '1 day', now() + interval '1 day') = '{}');
select pg_temp.act_as('03');
select pg_temp.denied('clinic therapist has no check-out', $q$select public.therapist_check_out('00000000-0000-4000-8000-000000000201', 23, 72, 5)$q$, 'access');

select pg_temp.act_as('01');
create function pg_temp.seen(p_visit text) returns jsonb language sql as $$
  select v->'check_in' from jsonb_array_elements(public.team_activity(now() - interval '1 day', now() + interval '1 day')->'home_visits') v where v->>'id' like '%' || p_visit $$;
select pg_temp.ok('no mark before a home is saved', pg_temp.seen('201')->>'metres_from_home' is null and not (pg_temp.seen('201')->>'far_from_home')::boolean);
select pg_temp.ok('owner sees both check-outs', pg_temp.seen('201')->'check_out'->>'latitude' = '23.0226' and pg_temp.seen('205')->'check_out'->>'location_reason' = 'In the lift');
select pg_temp.ok('owner reads the reason', pg_temp.seen('205')->>'location_reason' = 'Location is blocked');
select pg_temp.ok('the reason is in the message', (select count(*) from public.notifications where message like '%No location. Reason: Location is blocked') = 1);
select pg_temp.denied('a check-in without a place cannot be the home', format('select public.save_patient_home(%L)', pg_temp.seen('205')->>'id'), 'no location');
select public.save_patient_home((pg_temp.seen('201')->>'id')::uuid);
select pg_temp.ok('distance from the home is zero there', (pg_temp.seen('201')->>'metres_from_home')::float = 0);
select pg_temp.ok('no place in the audit log', (select count(*) from public.workspace_audit_log where to_jsonb(workspace_audit_log)::text ~ '23\.022|23\.03') = 0);
create temp table first_check as select (pg_temp.seen('201')->>'id') as id;
select pg_temp.act_as('09');
select pg_temp.denied('another owner cannot save the home', format('select public.save_patient_home(%L)', id), 'not found') from first_check;
select pg_temp.act_as('05');
-- 0.02 degrees of latitude is about 2.2 km.
select pg_temp.ok('a far check-in is not blocked', (pg_temp.check_in('210', '01', 23.0425, 72.5714)->>'gps_captured')::boolean);
select pg_temp.ok('a check-in at another address', (pg_temp.check_in('211', '01', 23.0425, 72.5714)->>'gps_captured')::boolean);
select pg_temp.act_as('01');
select pg_temp.ok('the far check-in is marked with its distance', (pg_temp.seen('210')->>'far_from_home')::boolean and (pg_temp.seen('210')->>'metres_from_home')::float between 2200 and 2250);
select pg_temp.ok('the owner gets the words in the message', (select count(*) from public.notifications where message like '%far from the saved home.') = 1);
select pg_temp.ok('another address is not compared', pg_temp.seen('211')->>'metres_from_home' is null and not (pg_temp.seen('211')->>'far_from_home')::boolean);
reset role; update public.visit_check_ins set latitude = 23.0240, accuracy_m = 10 where appointment_id = '00000000-0000-4000-8000-000000000210'; set local role authenticated;
select pg_temp.ok('about 170 m is not far', not (pg_temp.seen('210')->>'far_from_home')::boolean);
reset role; update public.visit_check_ins set latitude = 23.0245, accuracy_m = 50 where appointment_id = '00000000-0000-4000-8000-000000000210'; set local role authenticated;
select pg_temp.ok('the phone''s own error is taken off', not (pg_temp.seen('210')->>'far_from_home')::boolean and (pg_temp.seen('210')->>'metres_from_home')::float > 200);

-- Owner's attendance list
create temp table shifts as select s from jsonb_array_elements(public.team_activity(now() - interval '1 day', now() + interval '1 day')->'attendance') s;
select pg_temp.ok('owner sees the Time In photo and the reason', (select s->'marks'->'in'->>'photo_path' like 'attendance/%' and s->'marks'->'in'->>'location_reason' = 'Location is broken'
  and s->'marks'->'out'->>'latitude' = '23.03' and s->'marks'->'out'->>'photo_path' is null from shifts where s->>'user_id' like '%04'));
select pg_temp.ok('owner can open the Time In photo', (select count(*) from storage.objects o where o.name in (select s->'marks'->'in'->>'photo_path' from shifts)) = 2);
select pg_temp.ok('owner sees therapists of both roles', (select jsonb_agg(p->>'full_name') from jsonb_array_elements(public.team_activity(now(), now())->'people') p) = '["Both Roles", "Clinic Therapist", "Rahul"]');
select public.save_attendance(null, '00000000-0000-4000-8000-000000000004', now() - interval '20 hour', now() - interval '15 hour', 'Phone was off');
select pg_temp.ok('owner can add hours for a visiting therapist, without a mark', (select s->>'role' = 'visiting_therapist' and s->'marks' = '{}' and s->>'in_gps' is null
  from jsonb_array_elements(public.team_activity(now() - interval '1 day', now() + interval '1 day')->'attendance') s where s->>'correction_reason' = 'Phone was off'));
select pg_temp.ok('home-visit duty is not counted as clinic time', (select coalesce(sum((w->>'clinic_minutes')::int), 0) = 0
  from jsonb_array_elements(public.team_workload((now() - interval '2 day')::date, (now() + interval '1 day')::date)) w where w->>'name' = 'Both Roles'));
select pg_temp.act_as('09');
select pg_temp.ok('another clinic sees no attendance photo', (select count(*) from storage.objects) = 0 and jsonb_array_length(public.team_activity(now() - interval '1 day', now() + interval '1 day')->'attendance') = 0);
do $$ declare t text; u text; begin
  foreach u in array array['01', '03', '04'] loop
    perform pg_temp.act_as(u);
    foreach t in array array['attendance_marks', 'patient_home_points'] loop
      perform pg_temp.denied(format('%s cannot read %s directly', u, t), format('select * from public.%I', t), 'permission denied');
    end loop;
  end loop;
end $$;

-- Switches
select pg_temp.act_as('01');
select public.set_role_permission('visiting_therapist', 'attendance.record', false);
select pg_temp.act_as('04');
select pg_temp.denied('no Time In after the switch is off', $q$select public.attendance_time_in('visiting_therapist', 'x', 23, 72, 5)$q$, 'switched this off');
select pg_temp.denied('no history after the switch is off', 'select public.my_attendance(now(), now())', 'switched this off');
select pg_temp.act_as('05');
select pg_temp.ok('the other role of the same person still works', pg_temp.time_in('clinical_therapist')->>'state' = 'open');

-- Clean-up after 30 days
reset role;
select pg_temp.ok('attendance evidence is kept for 30 days', (select bool_and(evidence_expires_at = marked_at + interval '30 days') from public.attendance_marks));
update public.attendance_marks m set evidence_expires_at = now() - interval '2 days' from public.staff_attendance s where s.id = m.attendance_id and s.user_id = '00000000-0000-4000-8000-000000000004';
insert into storage.objects (bucket_id, name, created_at) values ('visit-check-ins', 'attendance/00000000-0000-4000-8000-000000000004/00000000-0000-4000-8000-000000000777.jpg', now() - interval '2 days');
set local role authenticated; select pg_temp.act_as('01');
select pg_temp.ok('expired attendance evidence is hidden', (select (s->'marks'->'in'->>'expired')::boolean and s->'marks'->'in'->>'photo_path' is null and s->'marks'->'out'->>'latitude' is null
  from jsonb_array_elements(public.team_activity(now() - interval '1 day', now() + interval '1 day')->'attendance') s where s->>'user_id' like '%04' and s->>'in_gps' is not null)
  and (select count(*) from storage.objects o, shot where o.name = shot.path) = 0);
select pg_temp.ok('owner is warned when the clean-up is late', (public.team_activity(now(), now())->>'evidence_overdue')::int = 2);
reset role;
select pg_temp.ok('clean-up asks for the expired and the unfinished photo only', (select jsonb_agg(x order by x) from jsonb_array_elements(public.purge_visit_evidence()) x)
  = (select jsonb_agg(p order by p) from (select path from shot union select 'attendance/00000000-0000-4000-8000-000000000004/00000000-0000-4000-8000-000000000777.jpg') x(p)));
update public.visit_check_ins set evidence_expires_at = now() where appointment_id = '00000000-0000-4000-8000-000000000201';
select public.purge_visit_evidence();
select pg_temp.ok('both places of a visit are deleted, both times stay', (select latitude is null and out_latitude is null and out_accuracy_m is null and checked_out_at is not null from public.visit_check_ins where appointment_id = '00000000-0000-4000-8000-000000000201'));
delete from storage.objects where name = pg_temp.photo('201');
select pg_temp.ok('the place is deleted at once', (select count(*) from public.attendance_marks where evidence_expires_at <= now() and latitude is not null) = 0);
delete from storage.objects o using shot where o.name = shot.path or o.name like '%777.jpg';
select pg_temp.ok('nothing is left to delete', public.purge_visit_evidence() = '[]');
select pg_temp.ok('both deletions are confirmed and logged', (select count(*) from public.workspace_audit_log where action = 'attendance_evidence_deleted') = 2);
select pg_temp.ok('the hours stay', (select count(*) from public.staff_attendance where user_id = '00000000-0000-4000-8000-000000000004') = 2);
select pg_temp.ok('the saved home stays with the patient', (select count(*) from public.patient_home_points) = 1);
delete from public.session_records where patient_id = '00000000-0000-4000-8000-000000000101'; delete from public.appointments where patient_id = '00000000-0000-4000-8000-000000000101'; delete from public.patients where id = '00000000-0000-4000-8000-000000000101';
select pg_temp.ok('and goes away with the patient', (select count(*) from public.patient_home_points) = 0);

-- Signed-out visitors
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$ begin
  begin perform public.attendance_time_in(); raise exception 'FAILED: anon can time in'; exception when insufficient_privilege then null; end;
  begin perform public.attendance_time_out(); raise exception 'FAILED: anon can time out'; exception when insufficient_privilege then null; end;
  begin perform public.therapist_check_out(null); raise exception 'FAILED: anon can check out'; exception when insufficient_privilege then null; end;
  begin perform public.save_patient_home(null); raise exception 'FAILED: anon can save a home'; exception when insufficient_privilege then null; end;
end $$;
reset role;

select count(*) || ' checks passed' as result from results;
rollback;
