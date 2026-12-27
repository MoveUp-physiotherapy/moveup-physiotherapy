-- Checks what happens when a patient stops or completes treatment and comes back. Uses made-up people and rolls everything back.
-- Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/stopped_treatment_test.sql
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

insert into public.patients (id, workspace_id, full_name, phone, assigned_therapist) values
  (pg_temp.id('101'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Asha', '9000000101', pg_temp.id('004')),
  (pg_temp.id('102'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Bharat', '9000000102', pg_temp.id('003')),
  (pg_temp.id('103'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'New Lead', '9000000103', null),
  (pg_temp.id('109'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', 'Of B', '9000000109', null);
insert into public.booking_requests (workspace_id, patient_name, phone, area, service, status, patient_id) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'New Lead', '9000000103', 'Area', 'Knee', 'confirmed', pg_temp.id('103'));
insert into public.patient_visit_schedules (id, workspace_id, patient_id, therapist_id, weekdays, visit_time, service_type, visit_address, starts_on, visit_type) values
  (pg_temp.id('201'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('101'), pg_temp.id('004'), '{0,1,2,3,4,5,6}', '10:00', 'Taping', 'Home', current_date, 'home');
-- 301 completed, 302 past and never closed, 303 therapist already checked in, 304 to 306 coming
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_type, visit_address, service_type, status, visit_schedule_id)
select pg_temp.id(v.id), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('101'), pg_temp.id('004'), now() + v.start, now() + v.start + interval '30 min', 'home', 'Home', 'Taping', v.status,
  case when v.id > '303' then pg_temp.id('201') end
from (values ('301', interval '-5 day', 'completed'), ('302', interval '-3 day', 'confirmed'), ('303', interval '10 min', 'confirmed'),
  ('304', interval '1 day', 'confirmed'), ('305', interval '2 day', 'requested'), ('306', interval '3 day', 'confirmed')) v(id, start, status);
insert into public.visit_check_ins (workspace_id, appointment_id, therapist_id, gps_captured, evidence_expires_at)
  values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('303'), pg_temp.id('004'), false, now() + interval '30 day');

create function pg_temp.status(p text) returns text language sql security definer as $$ select status from public.appointments where id = pg_temp.id(p) $$;
create function pg_temp.visit(p text) returns public.appointments language sql security definer as $$ select * from public.appointments where id = pg_temp.id(p) $$;
create function pg_temp.schedule_on() returns boolean language sql security definer as $$ select is_active from public.patient_visit_schedules where id = pg_temp.id('201') $$;
create function pg_temp.stops(p text) returns bigint language sql security definer as $$ select count(*) from public.treatment_stops where patient_id = pg_temp.id(p) $$;
create function pg_temp.stopped(p text) returns boolean language sql security definer as $$ select exists (select 1 from public.treatment_stops where patient_id = pg_temp.id(p) and restarted_at is null) $$;
create function pg_temp.switch(p_permission text, p_on boolean) returns void language plpgsql as $$
begin perform pg_temp.act_as('001'); perform public.set_role_permission('receptionist', p_permission, p_on); perform pg_temp.act_as('002'); end $$;

set local role authenticated;

-- 1. Who may do it
select pg_temp.act_as('004');
select pg_temp.denied('a therapist cannot stop a treatment', $q$select public.stop_treatment('visiting_therapist', pg_temp.id('101'), 'Moved away')$q$, 'access');
select pg_temp.denied('a therapist cannot act as reception', $q$select public.stop_treatment('receptionist', pg_temp.id('101'), 'Moved away')$q$, 'access');
select pg_temp.act_as('009');
select pg_temp.denied('another clinic cannot stop it', $q$select public.stop_treatment('owner', pg_temp.id('101'), 'Moved away')$q$, 'Choose a patient');
select pg_temp.act_as('002');
select pg_temp.denied('reception cannot act as the owner', $q$select public.stop_treatment('owner', pg_temp.id('101'), 'Moved away')$q$, 'owner');
select pg_temp.denied('a reason is needed', $q$select public.stop_treatment('receptionist', pg_temp.id('101'), '  a ')$q$, 'reason');
select pg_temp.denied('a person before the first visit is a booking', $q$select public.stop_treatment('receptionist', pg_temp.id('103'), 'Moved away')$q$, 'not completed a visit');
select pg_temp.switch('appointments.cancel', false);
select pg_temp.denied('the owner can switch cancelling off for reception', $q$select public.stop_treatment('receptionist', pg_temp.id('101'), 'Moved away')$q$, 'switched this off');
select pg_temp.switch('appointments.cancel', true);
select pg_temp.denied('nobody writes the table directly', $q$insert into public.treatment_stops (workspace_id, patient_id, stopped_on, reason) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('101'), current_date, 'Moved away')$q$, 'permission denied');

-- 2. Stopping
select pg_temp.ok('three coming visits are cancelled', public.stop_treatment('receptionist', pg_temp.id('101'), 'Moved away') = 3);
select pg_temp.ok('the coming visits carry the reason', bool_and((pg_temp.visit(v)).status = 'cancelled' and (pg_temp.visit(v)).cancellation_reason = 'Treatment stopped: Moved away')) from unnest(array['304', '305', '306']) v;
select pg_temp.ok('completed, unclosed and checked-in visits stay', pg_temp.status('301') = 'completed' and pg_temp.status('302') = 'confirmed' and pg_temp.status('303') = 'confirmed');
select pg_temp.ok('the monthly schedule is off', not pg_temp.schedule_on());
select pg_temp.denied('it cannot be stopped twice', $q$select public.stop_treatment('receptionist', pg_temp.id('101'), 'Moved away')$q$, 'already marked');
select pg_temp.ok('reception sees it', x->>'reason' = 'Moved away' and x->>'visits_cancelled' = '3' and x->>'can_return' = '3') from (select public.stopped_patients('receptionist')->pg_temp.id('101')::text x) y;
select pg_temp.act_as('004');
select pg_temp.ok('the assigned therapist sees it', public.stopped_patients('visiting_therapist') ? pg_temp.id('101')::text);
select pg_temp.act_as('003');
select pg_temp.ok('another therapist does not', public.stopped_patients('clinical_therapist') = '{}');
select pg_temp.act_as('009');
select pg_temp.ok('another clinic does not', public.stopped_patients('owner') = '{}' and not exists (select 1 from public.treatment_stops));

-- 3. Things that must not restart it
select pg_temp.act_as('001');
select pg_temp.ok('the owner reads the log', exists (select 1 from public.workspace_audit_log where action = 'treatment_stopped' and entity_id = pg_temp.id('101')));
insert into public.appointments (patient_id, therapist_id, scheduled_start, scheduled_end, visit_type, visit_address, service_type, status, visit_schedule_id)
  values (pg_temp.id('101'), pg_temp.id('004'), now() + interval '9 day', now() + interval '9 day 1 hour', 'home', 'Home', 'Taping', 'confirmed', pg_temp.id('201'));
select pg_temp.ok('an old open page cannot fill the month', pg_temp.stopped('101') and not exists (select 1 from public.appointments where patient_id = pg_temp.id('101') and scheduled_start > now() + interval '8 day'));
update public.appointments set status = 'completed' where id = pg_temp.id('302');
select pg_temp.ok('a past visit can still be closed', pg_temp.status('302') = 'completed' and pg_temp.stopped('101'));

-- 4. Back again, with the visits. The therapist is busy at the time of one of them.
insert into public.appointments (patient_id, therapist_id, scheduled_start, scheduled_end, visit_type, visit_address, service_type, status)
  values (pg_temp.id('102'), pg_temp.id('004'), now() + interval '2 day', now() + interval '2 day 30 min', 'home', 'Home', 'Taping', 'confirmed');
select pg_temp.act_as('004');
select pg_temp.denied('a therapist cannot restart it', $q$select public.restart_treatment('visiting_therapist', pg_temp.id('101'))$q$, 'access');
select pg_temp.act_as('009');
select pg_temp.denied('another clinic cannot restart it', $q$select public.restart_treatment('owner', pg_temp.id('101'))$q$, 'not marked');
select pg_temp.act_as('002');
select pg_temp.ok('two visits come back, one time is taken', public.restart_treatment('receptionist', pg_temp.id('101'), true) = '{"back": 2, "taken": 1}');
select pg_temp.ok('the visits are open and in the schedule again', bool_and((pg_temp.visit(v)).status = 'confirmed' and (pg_temp.visit(v)).cancellation_reason is null and (pg_temp.visit(v)).treatment_stop_id is null and (pg_temp.visit(v)).visit_schedule_id is not null)) from unnest(array['304', '306']) v;
select pg_temp.ok('the taken one stays cancelled', pg_temp.status('305') = 'cancelled' and (pg_temp.visit('305')).visit_schedule_id is null);
select pg_temp.ok('nobody is stopped and the schedule is on', public.stopped_patients('receptionist') = '{}' and pg_temp.schedule_on());
select pg_temp.denied('it cannot be restarted twice', $q$select public.restart_treatment('receptionist', pg_temp.id('101'))$q$, 'not marked');

-- 5. Back again without the visits
select public.stop_treatment('receptionist', pg_temp.id('101'), 'Too costly');
select pg_temp.ok('restart alone brings no visit back', public.restart_treatment('receptionist', pg_temp.id('101')) = '{"back": 0, "taken": 0}' and pg_temp.status('304') = 'cancelled' and not pg_temp.schedule_on());
select pg_temp.ok('each stop is kept', pg_temp.stops('101') = 2);

-- 6. A new visit or schedule restarts it by itself
select public.stop_treatment('receptionist', pg_temp.id('101'), 'Too costly');
select public.reception_save_appointment(null, pg_temp.id('101'), pg_temp.id('004'), now() + interval '6 day', now() + interval '6 day 1 hour', 'home', 'Home', 'Taping');
select pg_temp.ok('a new appointment restarts it', not pg_temp.stopped('101'));
select pg_temp.ok('stopping again cancels it', public.stop_treatment('receptionist', pg_temp.id('101'), 'Too costly') = 1);
select pg_temp.act_as('001');
insert into public.patient_visit_schedules as s (patient_id, therapist_id, weekdays, visit_time, service_type, visit_address, starts_on, visit_type, is_active)
  values (pg_temp.id('101'), pg_temp.id('004'), '{1}', '10:00', 'Taping', 'Home', current_date, 'home', true) on conflict (patient_id) do update set is_active = true;
select pg_temp.ok('a monthly schedule restarts it', not pg_temp.stopped('101'));
insert into public.appointments (patient_id, therapist_id, scheduled_start, scheduled_end, visit_type, visit_address, service_type, status, visit_schedule_id)
  select patient_id, therapist_id, scheduled_start, scheduled_end, visit_type, visit_address, service_type, 'confirmed', pg_temp.id('201') from public.appointments where id = pg_temp.id('304')
  on conflict (visit_schedule_id, scheduled_start) do nothing;
select pg_temp.ok('the schedule can use the same time again', exists (select 1 from public.appointments where visit_schedule_id = pg_temp.id('201') and status = 'confirmed' and scheduled_start = (pg_temp.visit('304')).scheduled_start));

-- 7. Completed
select pg_temp.act_as('004');
select pg_temp.denied('a therapist cannot complete a treatment', $q$select public.complete_treatment('visiting_therapist', pg_temp.id('101'))$q$, 'access');
select pg_temp.act_as('009');
select pg_temp.denied('another clinic cannot complete it', $q$select public.complete_treatment('owner', pg_temp.id('101'))$q$, 'Choose a patient');
select pg_temp.switch('appointments.cancel', false);
select pg_temp.denied('the switch counts for completing too', $q$select public.complete_treatment('receptionist', pg_temp.id('101'))$q$, 'switched this off');
select pg_temp.switch('appointments.cancel', true);
select pg_temp.denied('a person before the first visit cannot be completed', $q$select public.complete_treatment('receptionist', pg_temp.id('103'))$q$, 'not completed a visit');
select pg_temp.ok('completing cancels the coming visits', public.complete_treatment('receptionist', pg_temp.id('101')) = 1 and not pg_temp.schedule_on());
select pg_temp.ok('the visit says why', exists (select 1 from public.reception_data(now(), now() + interval '30 day') d, jsonb_array_elements(d->'appointments') x where x->>'reason' = 'Treatment completed'));
select pg_temp.ok('the list says completed', public.stopped_patients('receptionist')->pg_temp.id('101')::text->>'kind' = 'completed');
select pg_temp.denied('a completed treatment cannot be stopped', $q$select public.stop_treatment('receptionist', pg_temp.id('101'), 'Too costly')$q$, 'already marked');
select pg_temp.ok('a wrong press can be put right', public.restart_treatment('receptionist', pg_temp.id('101'), true) = '{"back": 1, "taken": 0}');
select pg_temp.ok('then the patient is in treatment again', pg_temp.schedule_on() and public.stopped_patients('receptionist') = '{}');
select public.complete_treatment('receptionist', pg_temp.id('101'));
select public.reception_save_appointment(null, pg_temp.id('101'), pg_temp.id('004'), now() + interval '12 day', now() + interval '12 day 1 hour', 'home', 'Home', 'Taping');
select pg_temp.ok('a new appointment starts it again', not pg_temp.stopped('101'));
select public.stop_treatment('receptionist', pg_temp.id('101'), 'Moved away');
select pg_temp.ok('a stop is still a stop', x->>'kind' = 'stopped' and x->>'reason' = 'Moved away') from (select public.stopped_patients('receptionist')->pg_temp.id('101')::text x) y;
select pg_temp.act_as('001');
select pg_temp.ok('both are in the log', (select count(distinct action) from public.workspace_audit_log where action in ('treatment_stopped', 'treatment_completed') and entity_id = pg_temp.id('101')) = 2);

reset role;
select pg_temp.ok('visitors cannot call the functions', not has_function_privilege('anon', f, 'execute')) from unnest(array['public.complete_treatment(text,uuid)', 'public.stop_treatment(text,uuid,text)', 'public.restart_treatment(text,uuid,boolean)', 'public.stopped_patients(text)']) f;
select pg_temp.ok('the inner functions are closed', not has_function_privilege('authenticated', f, 'execute')) from unnest(array['app_private.end_treatment(text,uuid,text,text)', 'app_private.close_treatment_stop(uuid)', 'app_private.unlink_stopped_visits(uuid)', 'app_private.restart_on_new_visit()', 'app_private.restart_on_schedule()']) f;
select count(*) || ' checks passed' as result from results;
rollback;
