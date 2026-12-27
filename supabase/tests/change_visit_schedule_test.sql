-- Checks what happens to the coming visits when the weekly days of a patient change. Uses made-up people and rolls everything back.
-- Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/change_visit_schedule_test.sql
begin;
-- These patients have no assessment. That rule has its own test, soap_assessment_test.sql.
create or replace function app_private.require_assessed(p_patient uuid) returns void language plpgsql stable security definer set search_path = '' as $$ begin end $$;

create temp table results (name text);
grant all on results to authenticated;
create function pg_temp.id(p text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-000000000' || p)::uuid $$;
create function pg_temp.act_as(p text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(p), 'role', 'authenticated')::text, true) $$;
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

-- 001 owner A, 002 reception, 003 clinic therapist, 004 visiting therapist, 009 owner B
insert into auth.users (id, email, encrypted_password) select pg_temp.id(n), 'person' || n || '@example.test', 'hash-' || n from unnest(array['001', '002', '003', '004', '009']) n;
insert into public.workspaces (id, owner_user_id, name) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('001'), 'Clinic A'), ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', pg_temp.id('009'), 'Clinic B');
insert into public.profiles (id, full_name, role, workspace_id) values
  (pg_temp.id('001'), 'Owner A', 'admin', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'), (pg_temp.id('009'), 'Owner B', 'physiotherapist', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002');
select public.staff_admin_register(pg_temp.id('001'), pg_temp.id('002'), 'Reception', '', array['receptionist']);
select public.staff_admin_register(pg_temp.id('001'), pg_temp.id('003'), 'Clinic Therapist', '', array['clinical_therapist']);
select public.staff_admin_register(pg_temp.id('001'), pg_temp.id('004'), 'Visiting Therapist', '', array['visiting_therapist']);
update auth.users set encrypted_password = 'own-' || id where email like 'person0__@example.test';
insert into public.patients (id, workspace_id, full_name, phone) values
  (pg_temp.id('101'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Asha', '9000000101'), (pg_temp.id('102'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Bharat', '9000000102'),
  (pg_temp.id('109'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', 'Of B', '9000000109');

-- Everything happens in the month after next, so that the day on which the test runs does not matter.
create function pg_temp.m() returns date language sql stable as $$ select (date_trunc('month', now() at time zone 'Asia/Kolkata') + interval '2 month')::date $$;
create function pg_temp.days(p_days text, p_month date default pg_temp.m()) returns bigint language sql stable as $$
  select count(*) from generate_series(p_month, p_month + interval '1 month - 1 day', interval '1 day') d where extract(dow from d)::smallint = any (p_days::smallint[]) $$;
create function pg_temp.visits(p text) returns table (id uuid, day date, dow smallint, at time, mins integer, therapist uuid, place text, service text, status text, by_schedule boolean, linked boolean, reason text)
  language sql stable security definer as $$
  select id, (scheduled_start at time zone 'Asia/Kolkata')::date, extract(dow from scheduled_start at time zone 'Asia/Kolkata')::smallint, (scheduled_start at time zone 'Asia/Kolkata')::time,
    (extract(epoch from scheduled_end - scheduled_start) / 60)::integer, therapist_id, visit_type || ' ' || visit_address, service_type, status, cancelled_by_schedule, visit_schedule_id is not null, cancellation_reason
  from public.appointments where patient_id = pg_temp.id(p) $$;
create function pg_temp.open(p text, p_days text) returns bigint language sql stable as $$ select count(*) from pg_temp.visits(p) where status = 'confirmed' and dow = any (p_days::smallint[]) $$;
create function pg_temp.day(p_dow integer, p_nth integer) returns date language sql stable as $$
  select d::date from generate_series(pg_temp.m(), pg_temp.m() + interval '1 month - 1 day', interval '1 day') d where extract(dow from d) = p_dow order by 1 offset p_nth - 1 limit 1 $$;
create function pg_temp.save(p text, p_days text, p_cancel uuid[] default null, p_more jsonb default '{}', p_month date default pg_temp.m()) returns jsonb language sql as $$
  select public.save_visit_schedule(pg_temp.id(p), jsonb_build_object('weekdays', to_jsonb(p_days::smallint[]), 'visit_time', '10:00', 'duration_minutes', 60, 'therapist_id', pg_temp.id('004'),
    'service_type', 'Taping', 'visit_type', 'home', 'visit_address', 'Home', 'starts_on', pg_temp.m()) || p_more, p_month, p_cancel) $$;
create function pg_temp.ticked(p_answer jsonb) returns uuid[] language sql as $$ select array(select (x ->> 'id')::uuid from jsonb_array_elements(p_answer -> 'ask') x where (x ->> 'removed')::boolean) $$;
create function pg_temp.active(p text) returns boolean language sql stable security definer as $$ select is_active from public.patient_visit_schedules where patient_id = pg_temp.id(p) $$;
create function pg_temp.force(p_sql text) returns void language plpgsql security definer as $$ begin execute p_sql; end $$;
grant all on all tables in schema pg_temp to authenticated;

set local role authenticated;
-- Who may do it
select pg_temp.act_as('002');
select pg_temp.denied('reception cannot save a schedule', $$ select pg_temp.save('101', '{1}') $$, 'Only the clinic owner');
select pg_temp.denied('reception cannot stop a schedule', $$ select public.stop_visit_schedule(pg_temp.id('101')) $$, 'Only the clinic owner');
select pg_temp.denied('reception cannot fill a month', $$ select public.fill_visit_schedules(pg_temp.m()) $$, 'Only the clinic owner');
select pg_temp.act_as('009');
select pg_temp.denied('another clinic cannot save it', $$ select pg_temp.save('101', '{1}') $$, 'Choose a patient');
select pg_temp.denied('another clinic cannot stop it', $$ select public.stop_visit_schedule(pg_temp.id('101')) $$, 'Choose a patient');
select pg_temp.act_as('001');
select pg_temp.denied('helpers are not open', $$ select app_private.cancel_schedule_visits('{}', 'test') $$, 'permission denied');
select pg_temp.denied('no days', $$ select pg_temp.save('101', '{}') $$, 'at least one weekday');
select pg_temp.denied('wrong day', $$ select pg_temp.save('101', '{7}') $$, 'at least one weekday');
select pg_temp.denied('days missing', $$ select pg_temp.save('101', '{1}', null, '{"weekdays": []}') $$, 'at least one weekday');
select pg_temp.denied('no time', $$ select pg_temp.save('101', '{1}', null, '{"visit_time": null}') $$, 'Complete the time');
select pg_temp.denied('no address', $$ select pg_temp.save('101', '{1}', null, '{"visit_address": " "}') $$, 'address');
select pg_temp.denied('too short', $$ select pg_temp.save('101', '{1}', null, '{"duration_minutes": 5}') $$, '15 to 240');
select pg_temp.denied('old month', $$ select pg_temp.save('101', '{1}', null, '{}', (pg_temp.m() - interval '3 month')::date) $$, 'current month');
select pg_temp.denied('therapist without the role', $$ select pg_temp.save('101', '{1}', null, jsonb_build_object('therapist_id', pg_temp.id('003'))) $$, 'visiting therapist');
select pg_temp.ok('nothing was saved', (select count(*) = 0 from pg_temp.visits('101')));

-- A new schedule
create temp table a (v jsonb);
insert into a select pg_temp.save('101', '{1,3,5}');
select pg_temp.ok('no question for a new schedule', (select not v ? 'ask' and (v ->> 'created')::int = pg_temp.days('{1,3,5}') from a));
select pg_temp.ok('visits are as set', (select bool_and(at = '10:00' and mins = 60 and therapist = pg_temp.id('004') and place = 'home Home' and linked) from pg_temp.visits('101')));
select pg_temp.ok('saving again makes nothing new', (pg_temp.save('101', '{1,3,5}') ->> 'created') = '0');

-- One Monday visit gets its own time, one Wednesday visit is moved to a Sunday, one Friday visit has a check-in
select pg_temp.force(format($$ update public.appointments set scheduled_start = scheduled_start + interval '3 hour', scheduled_end = scheduled_end + interval '3 hour' where id = %L $$, (select id from pg_temp.visits('101') where day = pg_temp.day(1, 2))));
select pg_temp.force(format('update public.appointments set scheduled_start = scheduled_start + %L::interval, scheduled_end = scheduled_end + %L::interval where id = %L',
  (pg_temp.day(0, 2) - pg_temp.day(3, 2)) || ' day', (pg_temp.day(0, 2) - pg_temp.day(3, 2)) || ' day', (select id from pg_temp.visits('101') where day = pg_temp.day(3, 2))));
select pg_temp.force(format($$ insert into public.visit_check_ins (workspace_id, appointment_id, therapist_id, gps_captured, evidence_expires_at)
  values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', %L, pg_temp.id('004'), false, now() + interval '30 day') $$, (select id from pg_temp.visits('101') where day = pg_temp.day(5, 1))));

-- Monday, Wednesday, Friday becomes Monday, Tuesday, Thursday
truncate a; insert into a select pg_temp.save('101', '{1,2,4}');
select pg_temp.ok('asks about the old days', (select jsonb_array_length(v -> 'ask') = pg_temp.days('{3,5}') - 1 from a));
select pg_temp.ok('the moved visit is asked but not ticked', (select count(*) = 1 from a, jsonb_array_elements(v -> 'ask') x where not (x ->> 'removed')::boolean));
select pg_temp.ok('the visit with a check-in is not in the question', (select not exists (select 1 from jsonb_array_elements(v -> 'ask') x join pg_temp.visits('101') s on s.id = (x ->> 'id')::uuid where s.day = pg_temp.day(5, 1)) from a));
select pg_temp.ok('asking changes nothing', pg_temp.open('101', '{2,4}') = 0 and (select weekdays = '{1,3,5}' from public.patient_visit_schedules where patient_id = pg_temp.id('101')));
create temp table b (v jsonb);
insert into b select pg_temp.save('101', '{1,2,4}', pg_temp.ticked(v)) from a;
select pg_temp.ok('the old days are cancelled', (select (v ->> 'cancelled')::int = pg_temp.days('{3,5}') - 2 from b) and pg_temp.open('101', '{3,5}') = 1);
select pg_temp.ok('the new days are made', (select (v ->> 'created')::int = pg_temp.days('{2,4}') from b) and pg_temp.open('101', '{2,4}') = pg_temp.days('{2,4}'));
select pg_temp.ok('the common day stays once', pg_temp.open('101', '{1}') = pg_temp.days('{1}'));
select pg_temp.ok('the moved visit stays', pg_temp.open('101', '{0}') = 1);
select pg_temp.ok('cancelled visits are marked and unlinked', (select bool_and(by_schedule and not linked and reason = 'Weekly visit days changed') from pg_temp.visits('101') where status = 'cancelled'));
select pg_temp.ok('only cancelled visits are marked', (select count(*) = 0 from pg_temp.visits('101') where by_schedule and status <> 'cancelled'));
reset role;
select pg_temp.ok('the reason is in the history', (select count(*) > 0 from public.workspace_audit_log where action = 'appointment_status_changed' and reason = 'Weekly visit days changed'));
select pg_temp.ok('the change is in the history', (select count(*) > 0 from public.workspace_audit_log where action = 'visit_schedule_saved' and after_data -> 'weekdays_before' = '[1,3,5]'));
set local role authenticated;

-- Back again: the freed dates can be used, except the one that kept its visit
truncate a; insert into a select pg_temp.save('101', '{1,3,5}');
truncate b; insert into b select pg_temp.save('101', '{1,3,5}', pg_temp.ticked(v)) from a;
select pg_temp.ok('the old days come back', pg_temp.open('101', '{1,3,5}') = pg_temp.days('{1,3,5}') and pg_temp.open('101', '{2,4}') = 0);
-- The owner may keep all of them
insert into b select pg_temp.save('101', '{1}', '{}');
select pg_temp.ok('an empty choice keeps all', pg_temp.open('101', '{1,3,5}') = pg_temp.days('{1,3,5}'));
truncate a; insert into a select pg_temp.save('101', '{1}');
select pg_temp.ok('left over visits are asked again, not ticked', (select cardinality(pg_temp.ticked(v)) = 0 and jsonb_array_length(v -> 'ask') > 5 from a));
select pg_temp.ok('ids of another visit are ignored', (pg_temp.save('101', '{1}', array(select id from pg_temp.visits('101') where dow = 1)) ->> 'cancelled') = '0');
select pg_temp.ok('no Monday visit was cancelled', pg_temp.open('101', '{1}') = pg_temp.days('{1}'));
select pg_temp.save('101', '{1}', array(select id from pg_temp.visits('101') where dow <> 1));

-- Time, length, therapist, place and treatment follow the schedule, but not on a visit with its own time
truncate b; insert into b select pg_temp.save('101', '{1}', null, jsonb_build_object('visit_time', '11:30', 'duration_minutes', 45, 'therapist_id', pg_temp.id('001'), 'visit_type', 'clinic', 'visit_address', 'Clinic', 'service_type', 'Core'));
select pg_temp.ok('all Monday visits are updated', (select (v ->> 'updated')::int = pg_temp.days('{1}') and (v ->> 'by_hand')::int = 1 and (v ->> 'created')::int = 0 from b));
select pg_temp.ok('each value follows', (select bool_and(at = '11:30') filter (where day <> pg_temp.day(1, 2)) and bool_and(mins = 45 and therapist = pg_temp.id('001') and place = 'clinic Clinic' and service = 'Core') from pg_temp.visits('101') where status = 'confirmed' and dow = 1));
select pg_temp.ok('its own time stays', (select at = '13:00' from pg_temp.visits('101') where day = pg_temp.day(1, 2)));

-- A later first date keeps the visits before it
truncate a; insert into a select pg_temp.save('101', '{2}', null, jsonb_build_object('starts_on', pg_temp.day(1, 3)));
select pg_temp.ok('only visits from the first date are asked', (select jsonb_array_length(v -> 'ask') = pg_temp.days('{1}') - 2 from a));
select pg_temp.save('101', '{2}', pg_temp.ticked(v), jsonb_build_object('starts_on', pg_temp.day(1, 3))) from a;
select pg_temp.ok('the first two Mondays stay', pg_temp.open('101', '{1}') = 2);
select pg_temp.ok('Tuesdays start later', (select min(day) > pg_temp.day(1, 3) from pg_temp.visits('101') where status = 'confirmed' and dow = 2));

-- A busy therapist, a leave day, a visit that was cancelled by hand, and a second month
select pg_temp.save('102', '{4}');
select pg_temp.force(format($$ insert into public.patient_leave_days (workspace_id, patient_id, leave_date, created_by) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('102'), %L, pg_temp.id('001')) $$, pg_temp.day(6, 1)));
select pg_temp.force(format($$ update public.appointments set status = 'cancelled', cancellation_reason = 'Patient is unwell' where id = %L $$, (select id from pg_temp.visits('102') where day = pg_temp.day(4, 1))));
select pg_temp.ok('the next month is filled', (pg_temp.save('102', '{4}', null, '{}', (pg_temp.m() + interval '1 month')::date) ->> 'created')::int = pg_temp.days('{4}', (pg_temp.m() + interval '1 month')::date));
select pg_temp.ok('a visit cancelled by hand is not made again', (select count(*) = 1 from pg_temp.visits('102') where day = pg_temp.day(4, 1)));
truncate b; insert into b select pg_temp.save('102', '{4,6}');
select pg_temp.ok('a new day is added in both months', (select (v ->> 'created')::int = pg_temp.days('{6}') - 1 + pg_temp.days('{6}', (pg_temp.m() + interval '1 month')::date) from b));
select pg_temp.ok('the leave day has no visit', (select count(*) = 0 from pg_temp.visits('102') where day = pg_temp.day(6, 1)));
select pg_temp.save('101', '{6}', '{}', jsonb_build_object('starts_on', pg_temp.m(), 'visit_time', '15:00'));
truncate b; insert into b select pg_temp.save('102', '{4,6}', null, '{"visit_time": "14:30"}');
select pg_temp.ok('busy days are reported and stay as they were', (select jsonb_array_length(v -> 'busy') = pg_temp.days('{6}') - 1 from b)
  and (select bool_and(at = '10:00') from pg_temp.visits('102') where dow = 6 and day < pg_temp.m() + interval '1 month'));
select pg_temp.ok('the free days moved', (select bool_and(at = '14:30') from pg_temp.visits('102') where dow = 4 and status = 'confirmed'));

-- Fill for everybody
truncate b; insert into b select public.fill_visit_schedules((pg_temp.m() + interval '2 month')::date);
select pg_temp.ok('everybody is filled, clashes are named', (select (v ->> 'patients')::int = 2 and v -> 'problems' -> 0 ->> 'name' = 'Bharat' and jsonb_array_length(v -> 'problems') = 1 from b));
select pg_temp.ok('a second press makes nothing', (public.fill_visit_schedules((pg_temp.m() + interval '2 month')::date) ->> 'created') = '0');
select pg_temp.denied('not for an old month', $$ select public.fill_visit_schedules((pg_temp.m() - interval '3 month')::date) $$, 'current month');

-- Stop the weekly visits
truncate a; insert into a select public.stop_visit_schedule(pg_temp.id('102'));
select pg_temp.ok('stop asks first', (select jsonb_array_length(v -> 'ask') = pg_temp.open('102', '{4,6}') from a) and pg_temp.active('102'));
truncate b; insert into b select public.stop_visit_schedule(pg_temp.id('102'), pg_temp.ticked(v)) from a;
select pg_temp.ok('stop cancels the visits', pg_temp.open('102', '{0,1,2,3,4,5,6}') = 0 and not pg_temp.active('102'));
select pg_temp.denied('stop twice', $$ select public.stop_visit_schedule(pg_temp.id('102')) $$, 'no weekly visits');
select pg_temp.ok('stopped schedules are not filled', (public.fill_visit_schedules(pg_temp.m()) ->> 'patients') = '1');
select pg_temp.ok('it can start again on the same dates', (pg_temp.save('102', '{4,6}') ->> 'created')::int = pg_temp.days('{4,6}') - 2);
select pg_temp.ok('and is switched on', pg_temp.active('102'));

reset role;
select count(*) || ' checks passed' from results;
rollback;
