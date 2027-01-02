-- Checks the hours, the days off, the free times and the waiting list, and who may see and change them.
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
insert into public.patients (id, workspace_id, full_name, phone, assigned_therapist)
select pg_temp.p(n), case when n = '109' then 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002' else 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001' end::uuid, 'Patient ' || n, '1111111' || n, case when n = '109' then null else pg_temp.p('003') end from unnest(array['101', '102', '109']) n;
-- The next Monday after this week, so that the whole day is still to come.
create function pg_temp.day(p integer) returns date language sql as $$ select date_trunc('week', now() at time zone 'Asia/Kolkata')::date + 7 + p $$;
create function pg_temp.at(p integer, t time) returns timestamptz language sql as $$ select (pg_temp.day(p) + t) at time zone 'Asia/Kolkata' $$;
create function pg_temp.free(p_role text, p integer, p_minutes integer, p_person text, p_ignore uuid default null, p_type text default 'clinic') returns jsonb language sql as $$
  select x from jsonb_array_elements(public.free_times(p_role, pg_temp.day(p), p_minutes, p_type, p_ignore)) x where x->>'id' = pg_temp.p(p_person)::text $$;
insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type) values
  (pg_temp.p('201'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.p('101'), pg_temp.p('003'), pg_temp.at(0, '10:00'), pg_temp.at(0, '11:00'), 'Place', 'Manual therapy', 'confirmed', 'clinic'),
  (pg_temp.p('202'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.p('102'), pg_temp.p('003'), pg_temp.at(0, '12:00'), pg_temp.at(0, '12:30'), 'Place', 'Manual therapy', 'cancelled', 'clinic');
grant execute on all functions in schema pg_temp to authenticated;
set local role authenticated;

-- Who may not
select pg_temp.act_as(pg_temp.p('002'));
select pg_temp.denied('reception cannot change hours', $q$select public.save_team_hours(pg_temp.p('003'), '[]')$q$, 'Only the clinic owner');
select pg_temp.denied('reception cannot add a day off', $q$select public.save_time_off(pg_temp.p('003'), pg_temp.day(0), pg_temp.day(0), null, null, '')$q$, 'Only the clinic owner');
select pg_temp.denied('no direct read', $q$select * from public.waiting_list$q$, 'permission denied');
select pg_temp.denied('the helper is closed', $q$select app_private.free_starts(pg_temp.p('003'), pg_temp.day(0), 30, 'Asia/Kolkata')$q$, 'permission denied');
select pg_temp.act_as(pg_temp.p('003'));
select pg_temp.denied('a therapist cannot read the waiting list', $q$select public.waiting_patients('clinical_therapist')$q$, 'do not have access');
select pg_temp.denied('a therapist cannot act as reception', $q$select public.waiting_patients('receptionist')$q$, 'do not have access');
select pg_temp.act_as(pg_temp.p('009'));
select pg_temp.denied('another clinic cannot change these hours', $q$select public.save_team_hours(pg_temp.p('003'), '[]')$q$, 'your team');
select pg_temp.denied('another clinic cannot put this patient on the list', $q$select public.save_waiting('owner', pg_temp.p('101'), null, 'clinic', 30, '{}', null, null, '')$q$, 'Choose a patient');

-- Hours
select pg_temp.act_as(pg_temp.p('001'));
select pg_temp.ok('without hours nothing is said', pg_temp.free('owner', 0, 30, '003')->>'state' = 'unset' and pg_temp.free('owner', 0, 30, '003')->'times' = '[]');
select pg_temp.denied('the end is later than the start', $q$select public.save_team_hours(pg_temp.p('003'), '[{"day": 1, "from": "13:00", "to": "09:00"}]')$q$, 'later than the start');
select pg_temp.denied('both times are needed', $q$select public.save_team_hours(pg_temp.p('003'), '[{"day": 1, "from": "09:00", "to": ""}]')$q$, 'both times');
select pg_temp.denied('no overlap in one day', $q$select public.save_team_hours(pg_temp.p('003'), '[{"day": 1, "from": "09:00", "to": "13:00"}, {"day": 1, "from": "12:00", "to": "15:00"}]')$q$, 'overlap');
select public.save_team_hours(pg_temp.p('003'), '[{"day": 1, "from": "09:00", "to": "13:00"}, {"day": 1, "from": "16:00", "to": "18:00"}, {"day": 2, "from": "09:00", "to": "11:00"}]');
select pg_temp.ok('a booked hour and the break are not free', pg_temp.free('owner', 0, 60, '003')->'times' = '["09:00", "11:00", "11:30", "12:00", "16:00", "16:30", "17:00"]');
select pg_temp.ok('a moved visit does not block itself', pg_temp.free('owner', 0, 60, '003', pg_temp.p('201'))->'times' ? '10:00');
select pg_temp.ok('a day without hours is closed', pg_temp.free('owner', 2, 30, '003')->>'state' = 'closed');
select pg_temp.ok('a clinic therapist is not offered for a home visit', pg_temp.free('owner', 0, 30, '003', null, 'home') is null and pg_temp.free('owner', 0, 30, '004', null, 'home') is not null);

-- Days off
select pg_temp.denied('the last day is not before the first', $q$select public.save_time_off(pg_temp.p('003'), pg_temp.day(1), pg_temp.day(0), null, null, '')$q$, 'last day');
select pg_temp.denied('hours are for one day', $q$select public.save_time_off(pg_temp.p('003'), pg_temp.day(0), pg_temp.day(1), '09:00', '10:00', '')$q$, 'one day only');
select pg_temp.ok('the booked visit is named', jsonb_array_length(v) = 1 and v->0->>'patient' = 'Patient 101') from public.save_time_off(pg_temp.p('003'), pg_temp.day(0), pg_temp.day(0), '09:30', '12:00', 'Dentist') v;
select pg_temp.ok('time off is not free', pg_temp.free('owner', 0, 30, '003')->'times' = '["09:00", "12:00", "12:30", "16:00", "16:30", "17:00", "17:30"]');
select pg_temp.ok('a whole day off', public.save_time_off(pg_temp.p('003'), pg_temp.day(1), pg_temp.day(3), null, null, '') = '[]');
select pg_temp.ok('the day is off', pg_temp.free('owner', 1, 30, '003')->>'state' = 'off');
select pg_temp.ok('the day off says how many visits are still booked', (public.team_hours('owner', pg_temp.day(0), pg_temp.day(6))->'off'->0->>'visits') = '1' and (public.team_hours('owner', pg_temp.day(0), pg_temp.day(6))->'off'->1->>'visits') = '0');
select pg_temp.ok('the owner sees the reason', public.team_hours('owner', pg_temp.day(0), pg_temp.day(6))->'off'->0->>'note' = 'Dentist');
select pg_temp.act_as(pg_temp.p('002'));
select pg_temp.ok('reception sees the days and not the reason', jsonb_array_length(v->'off') = 2 and v->'off'->0->>'note' is null and jsonb_array_length(v->'hours') = 3) from public.team_hours('receptionist', pg_temp.day(0), pg_temp.day(6)) v;
select pg_temp.act_as(pg_temp.p('001'));
select public.remove_time_off((public.team_hours('owner', pg_temp.day(1), pg_temp.day(3))->'off'->0->>'id')::uuid);
select pg_temp.ok('a removed day off is open again', pg_temp.free('owner', 1, 30, '003')->>'state' = 'open');
reset role;
select pg_temp.ok('the booked visit did not change', status = 'confirmed') from public.appointments where id = pg_temp.p('201');
select pg_temp.ok('the removed day off stays in the records', count(*) = 1) from public.staff_time_off where removed_at is not null;
set local role authenticated;

-- Waiting list
select pg_temp.act_as(pg_temp.p('002'));
select pg_temp.denied('the therapist must do these visits', $q$select public.save_waiting('receptionist', pg_temp.p('102'), pg_temp.p('003'), 'home', 30, '{}', null, null, '')$q$, 'does not do');
select pg_temp.denied('the days must be real', $q$select public.save_waiting('receptionist', pg_temp.p('102'), null, 'clinic', 30, '{8}', null, null, '')$q$, 'Choose the days');
select public.save_waiting('receptionist', pg_temp.p('102'), null, 'clinic', 30, '{}', null, null, 'Call first');
select public.save_waiting('receptionist', pg_temp.p('102'), pg_temp.p('003'), 'clinic', 60, '{1}', '16:00', '18:00', 'Call first');
create temp table waiting as select public.waiting_patients('receptionist') as list;
select pg_temp.ok('a patient waits once, with the last wish', jsonb_array_length(list) = 1 and list->0->>'minutes' = '60' and list->0->>'therapist' = 'Clinic Therapist' and list->0->>'note' = 'Call first') from waiting;
select pg_temp.ok('the free time suits the wish', jsonb_array_length(list->0->'openings') between 1 and 2
  and not exists (select 1 from jsonb_array_elements(list->0->'openings') o where extract(dow from (o->>'start')::timestamptz at time zone 'Asia/Kolkata') <> 1 or ((o->>'start')::timestamptz at time zone 'Asia/Kolkata')::time not between '16:00' and '17:00')) from waiting;
select public.close_waiting('receptionist', (list->0->>'id')::uuid, 'booked') from waiting;
select pg_temp.ok('after booking the list is empty', public.waiting_patients('receptionist') = '[]');
select pg_temp.denied('closing twice is refused', $q$select public.close_waiting('receptionist', (list->0->>'id')::uuid, 'booked') from waiting$q$, 'no longer');
select pg_temp.ok('the patient can wait again', public.save_waiting('receptionist', pg_temp.p('102'), null, 'clinic', 30, '{}', null, null, '') is not null);
select pg_temp.act_as(pg_temp.p('009'));
select pg_temp.ok('another clinic sees nothing', public.waiting_patients('owner') = '[]' and public.team_hours('owner', pg_temp.day(0), pg_temp.day(6)) = '{"hours": [], "off": []}');
select pg_temp.act_as(pg_temp.p('001'));
select public.set_role_permission('receptionist', 'appointments.create', false);
select pg_temp.act_as(pg_temp.p('002'));
select pg_temp.denied('reception without booking rights cannot add', $q$select public.save_waiting('receptionist', pg_temp.p('101'), null, 'clinic', 30, '{}', null, null, '')$q$, '');
reset role;
select pg_temp.ok('a visitor cannot call the functions', not bool_or(has_function_privilege('anon', p.oid, 'execute'))) from pg_proc p where p.proname in ('team_hours', 'save_team_hours', 'save_time_off', 'remove_time_off', 'free_times', 'waiting_patients', 'save_waiting', 'close_waiting');
select count(*) || ' checks passed' from results;
rollback;
