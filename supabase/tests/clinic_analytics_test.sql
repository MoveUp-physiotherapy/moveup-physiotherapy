-- Checks the analytics numbers, who can see them, and that exports cannot point to a person.
-- Uses made-up people and rolls everything back. Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/clinic_analytics_test.sql
begin;
-- These patients have no assessment. That rule has its own test, soap_assessment_test.sql.
create or replace function app_private.require_assessed(p_patient uuid) returns void language plpgsql stable security definer set search_path = '' as $$ begin end $$;

create temp table results (name text);
create temp table saved (name text primary key, value jsonb);
grant all on results, saved to authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select ('00000000-0000-4000-8000-000000000' || p)::uuid $$;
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
create function pg_temp.item(p_list jsonb, p_name text) returns jsonb language sql as $$ select x from jsonb_array_elements(p_list) x where x->>'name' = p_name $$;

-- Two clinics. 001 owner A, 002 reception, 003 clinic therapist, 004 visiting therapist, 009 owner B.
insert into auth.users (id, email, encrypted_password) select pg_temp.id(n), 'person' || n || '@example.test', 'hash-' || n from unnest(array['001', '002', '003', '004', '009']) n;
insert into public.workspaces (id, owner_user_id, name) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('001'), 'Clinic A'), ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', pg_temp.id('009'), 'Clinic B');
insert into public.profiles (id, full_name, role, workspace_id) values
  (pg_temp.id('001'), 'Owner A', 'admin', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'), (pg_temp.id('009'), 'Owner B', 'physiotherapist', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002');
select public.staff_admin_register(pg_temp.id('001'), pg_temp.id('002'), 'Reception', '', array['receptionist']),
  public.staff_admin_register(pg_temp.id('001'), pg_temp.id('003'), 'Clinic Therapist', '', array['clinical_therapist']),
  public.staff_admin_register(pg_temp.id('001'), pg_temp.id('004'), 'Visiting Therapist', '', array['visiting_therapist']);
update auth.users set encrypted_password = 'own-' || id;
insert into public.clinic_settings (workspace_id, clinic_name, timezone) values ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Clinic A', 'Asia/Kolkata')
on conflict (workspace_id) do update set timezone = excluded.timezone;

-- Patients 101 to 106: low back pain, aged about 45. 107: stroke. 108: a hand-written diagnosis. 109: none. 199: clinic B.
insert into public.patients (id, workspace_id, full_name, phone, date_of_birth, referral_source, assigned_therapist, created_at)
select pg_temp.id(n::text), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Secret Name ' || n, '98765' || n, '1981-01-15',
  case when n < 104 then 'Doctor' when n < 107 then 'Doctor referral' when n = 107 then 'Friend or family' end, pg_temp.id('003'), '2026-01-01' from generate_series(101, 109) n;
insert into public.patients (id, workspace_id, full_name, phone) values (pg_temp.id('199'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', 'Patient Of B', '9999999');

create function pg_temp.visit(p_patient text, p_therapist text, p_at timestamptz, p_type text default 'clinic', p_treatment text default 'Core strengthening, Manual therapy', p_status text default 'completed')
returns void language plpgsql as $$
declare v_id uuid := gen_random_uuid(); v_workspace uuid := (select workspace_id from public.patients where id = pg_temp.id(p_patient));
begin
  insert into public.appointments (id, workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type)
  values (v_id, v_workspace, pg_temp.id(p_patient), pg_temp.id(p_therapist), p_at, p_at + interval '45 min', 'Address', p_treatment, p_status, p_type);
  if p_status = 'completed' then
    insert into public.session_records (workspace_id, appointment_id, patient_id, therapist_id, session_date) values (v_workspace, v_id, pg_temp.id(p_patient), pg_temp.id(p_therapist), p_at);
  end if;
end $$;
-- March 2026: 101 to 106, three sessions each. 101 also came in January, so 101 is not new in March.
select pg_temp.visit('101', '003', '2026-01-10 10:00+05:30');
select pg_temp.visit(n::text, '003', ('2026-03-0' || d || ' ' || (n - 92) || ':00+05:30')::timestamptz) from generate_series(101, 106) n, generate_series(2, 4) d;
select pg_temp.visit('107', '004', '2026-03-10 10:00+05:30', 'home', 'Balance training');
select pg_temp.visit('108', '004', '2026-03-10 12:00+05:30', 'home', 'Balance training, Rare Hand Written Thing');
select pg_temp.visit('109', '003', '2026-03-11 10:00+05:30', 'clinic', 'Assessment');
-- 1 April 00:30 in India is still 31 March in UTC. It belongs to April.
select pg_temp.visit('107', '004', '2026-04-01 00:30+05:30', 'home', 'Balance training');
select pg_temp.visit('102', '003', '2026-03-20 10:00+05:30', 'clinic', 'Core strengthening', 'cancelled');
select pg_temp.visit('102', '003', '2026-03-21 10:00+05:30', 'clinic', 'Core strengthening', 'no_show');
select pg_temp.visit('103', '003', now() + interval '2 days', 'clinic', 'Core strengthening', 'confirmed');
select pg_temp.visit('199', '009', '2026-03-10 10:00+05:30');
insert into public.staff_attendance (workspace_id, user_id, time_in, time_out, missed_time_out) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('003'), '2026-03-02 09:00+05:30', '2026-03-02 17:30+05:30', false),
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('003'), '2026-03-03 09:00+05:30', null, true);

insert into public.treatment_plans (workspace_id, patient_id, therapist_id, diagnosis, start_date, status, treatment_goals, created_at)
select 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id(n::text), pg_temp.id('003'), case when n = 102 then ' low  back PAIN ' else 'Low back pain' end, '2026-01-01', 'active',
  case when n = 101 then 'Walk without pain' end, '2026-01-01' from generate_series(101, 106) n;
insert into public.treatment_plans (workspace_id, patient_id, therapist_id, diagnosis, start_date, status, created_at) values
  -- 106 changed on 4 March. 107 was written down only after the first visit. A draft never counts.
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('106'), pg_temp.id('003'), 'Sciatica (lumbar radiculopathy)', '2026-03-04', 'active', '2026-03-04'),
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('107'), pg_temp.id('004'), 'Stroke', '2026-03-15', 'completed', '2026-03-15'),
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('108'), pg_temp.id('004'), 'Pain of Mr Known Person', null, 'active', '2026-03-01'),
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.id('109'), pg_temp.id('003'), 'Only a draft', '2026-01-01', 'draft', '2026-01-01'),
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', pg_temp.id('199'), pg_temp.id('009'), 'Low back pain', '2026-01-01', 'active', '2026-01-01');

set local role authenticated;
select pg_temp.act_as('001');

-- Counts
insert into saved select 'march', public.analytics_overview('2026-03-01', '2026-03-31');
create function pg_temp.m() returns jsonb language sql as $$ select value from saved where name = 'march' $$;
select pg_temp.ok('patients and sessions of March, clinic A only', (pg_temp.m()->>'patients')::int = 9 and (pg_temp.m()->>'sessions')::int = 21);
select pg_temp.ok('new patients leave out an earlier one', (pg_temp.m()->>'new_patients')::int = 8);
select pg_temp.ok('no diagnosis is counted, a draft does not help', (pg_temp.m()->>'without_diagnosis')::int = 1);
select pg_temp.ok('same diagnosis in other letters is one', (pg_temp.item(pg_temp.m()->'diagnoses', 'Low back pain')->>'patients')::int = 6);
select pg_temp.ok('a changed diagnosis splits the sessions', (pg_temp.item(pg_temp.m()->'diagnoses', 'Sciatica (lumbar radiculopathy)')->>'sessions')::int = 1);
select pg_temp.ok('a late diagnosis covers the first session', (pg_temp.item(pg_temp.m()->'diagnoses', 'Stroke')->>'patients')::int = 1);
select pg_temp.ok('old and new referral words are one', (pg_temp.item(pg_temp.m()->'referrals', 'Doctor referral')->>'patients')::int = 6);
select pg_temp.ok('no referral source', (pg_temp.item(pg_temp.m()->'referrals', 'Not recorded')->>'patients')::int = 2);
select pg_temp.ok('treatments are split', (pg_temp.item(pg_temp.m()->'treatments', 'Manual therapy')->>'sessions')::int = 18);
select pg_temp.ok('therapists', (pg_temp.item(pg_temp.m()->'therapists', 'Visiting Therapist')->>'patients')::int = 2);
select pg_temp.ok('no name or phone in the counts', pg_temp.m()::text not like '%Secret Name%' and pg_temp.m()::text not like '%98765%');
select pg_temp.ok('month border follows the clinic', (public.analytics_overview('2026-04-01', '2026-04-30')->>'sessions')::int = 1);
select pg_temp.ok('months without visits are shown as zero', (select jsonb_agg((x->>'patients')::int) = '[1, 0, 9, 1]' from jsonb_array_elements(public.analytics_overview('2026-01-01', '2026-04-30')->'months') x));
select pg_temp.ok('long range starts at the first visit', jsonb_array_length(public.analytics_overview('1990-01-01', '2026-04-30')->'months') = 4);
select pg_temp.ok('filter by diagnosis', (public.analytics_overview('2026-03-01', '2026-03-31', array['Low back pain'])->>'patients')::int = 6);
select pg_temp.ok('filter by several diagnoses counts a person once', (public.analytics_overview('2026-03-01', '2026-03-31', array['Low back pain', 'Sciatica (lumbar radiculopathy)', 'Stroke'])->>'patients')::int = 7);
select pg_temp.ok('filter by therapist', (public.analytics_overview('2026-03-01', '2026-03-31', null, pg_temp.id('004'))->>'patients')::int = 2);
select pg_temp.ok('filter by referral', (public.analytics_overview('2026-03-01', '2026-03-31', null, null, 'Doctor referral')->>'patients')::int = 6);
select pg_temp.ok('nothing found is zero', (public.analytics_overview('2020-01-01', '2020-01-31')->>'patients')::int = 0);
select pg_temp.denied('dates in the wrong order', $q$select public.analytics_overview('2026-03-02', '2026-03-01')$q$, 'first day');

-- Team
insert into saved select 'team', public.team_workload('2026-03-01', '2026-03-31');
create function pg_temp.w(p_name text, p_place text) returns jsonb language sql as $$ select x from saved, jsonb_array_elements(value) x where saved.name = 'team' and x->>'name' = p_name and x->>'place' = p_place $$;
select pg_temp.ok('clinic work', pg_temp.w('Clinic Therapist', 'clinic') @> '{"completed": 19, "no_show": 1, "cancelled": 1, "visits": 20, "patients": 7, "treatment_minutes": 855, "clinic_minutes": 510, "missing_time_out": 1, "next_visits": 1, "next_minutes": 45, "assigned_patients": 9}');
select pg_temp.ok('home work is separate', pg_temp.w('Visiting Therapist', 'home') @> '{"completed": 2, "treatment_minutes": 90, "clinic_minutes": null}' and pg_temp.w('Visiting Therapist', 'clinic') is null);
select pg_temp.ok('reception is not in the workload', pg_temp.w('Reception', 'clinic') is null and pg_temp.w('Owner B', 'clinic') is null);

-- Names and the record of who looked
insert into saved select 'people', public.analytics_patients('2026-03-01', '2026-03-31');
create function pg_temp.p(p text) returns jsonb language sql as $$ select x from saved, jsonb_array_elements(value) x where saved.name = 'people' and x->>'id' = pg_temp.id(p)::text $$;
select pg_temp.ok('all patients of clinic A only', (select jsonb_array_length(value) = 9 and value::text not like '%Patient Of B%' from saved where name = 'people'));
select pg_temp.ok('one patient', pg_temp.p('101') @> '{"full_name": "Secret Name 101", "phone": "98765101", "sessions": 3, "first_day": "2026-03-02", "last_day": "2026-03-04", "goals": "Walk without pain", "diagnoses": ["Low back pain"], "therapists": ["Clinic Therapist"], "consent": null}');
select pg_temp.ok('two diagnoses of one patient', jsonb_array_length(pg_temp.p('106')->'diagnoses') = 2);
select pg_temp.ok('looking is recorded', (select count(*) = 1 from public.workspace_audit_log where action = 'patient_list_viewed' and actor_user_id = pg_temp.id('001') and after_data @> '{"patients": 9, "from": "2026-03-01"}'));

-- Consent
select public.save_research_consent(pg_temp.id(n::text), true, n < 103, '2026-03-05', 'Signed form in file') from generate_series(101, 104) n;
select public.save_research_consent(pg_temp.id('105'), false, false, '2026-03-05', null);
select pg_temp.ok('summary', public.research_summary('2026-03-01', '2026-03-31') @> '{"patients": 9, "may_use_data": 4, "may_contact": 2, "refused_data": 1, "not_asked": 4}');
select pg_temp.ok('contacts are only those who agreed', jsonb_array_length(public.analytics_patients('2026-03-01', '2026-03-31', p_contact_only => true)) = 2);
select pg_temp.denied('consent of another clinic', $q$select public.save_research_consent(pg_temp.id('199'), true, true, '2026-03-05', null)$q$, 'not found');
select pg_temp.denied('consent needs a date', $q$select public.save_research_consent(pg_temp.id('106'), true, true, null, null)$q$, 'day');
select pg_temp.denied('consent not in the future', $q$select public.save_research_consent(pg_temp.id('106'), true, true, current_date + 5, null)$q$, 'day');
select pg_temp.denied('no direct reading of consents', 'select * from public.patient_research_consents', 'permission denied');
select pg_temp.denied('no direct writing of consents', $q$insert into public.patient_research_consents values (pg_temp.id('106'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', true, true, '2026-01-01')$q$, 'permission denied');

-- Research file
create function pg_temp.cases(p_basis text, p_study text default 'Back pain study', p_approval text default 'EC/2026/12', p_from date default '2026-03-01', p_diagnoses text[] default null) returns jsonb language sql as $$
  select public.analytics_export('cases', p_from, '2026-03-31', p_diagnoses, null, null, p_study, p_approval, p_basis) $$;
select pg_temp.denied('too few who agreed', $q$select pg_temp.cases('consent')$q$, 'needs at least 5');
select pg_temp.denied('no study name', $q$select pg_temp.cases('waiver', '')$q$, 'study');
select pg_temp.denied('no approval', $q$select pg_temp.cases('waiver', 'Study', ' ')$q$, 'approval');
select pg_temp.denied('no ground', 'select pg_temp.cases(null)', 'why');
select pg_temp.denied('unknown kind', $q$select public.analytics_export('all', '2026-03-01', '2026-03-31')$q$, 'Choose what');
insert into saved select 'cases', pg_temp.cases('waiver');
create function pg_temp.c() returns jsonb language sql as $$ select value from saved where name = 'cases' $$;
select pg_temp.ok('a refusal is respected with a waiver too', jsonb_array_length(pg_temp.c()->'rows') = 8);
select pg_temp.ok('nothing that names a person', pg_temp.c()::text !~* 'secret|98765|0000-4000|known person|hand written|stroke|sciatica|1981|2026-|address|therapist'
  and (select bool_and((select array_agg(k order by k) from jsonb_object_keys(x) k) = array['age_group', 'case', 'diagnosis', 'sessions', 'start_year', 'treatments', 'weeks']) from jsonb_array_elements(pg_temp.c()->'rows') x));
select pg_temp.ok('no group under 5 keeps a detail', not exists (select 1 from jsonb_array_elements(pg_temp.c()->'rows') x
  where x->>'age_group' is not null group by x->>'diagnosis', x->>'age_group' having count(*) < 5));
select pg_temp.ok('a rare treatment is hidden', pg_temp.c()::text like '%Other treatment%');
select public.save_research_consent(pg_temp.id('105'), true, false, '2026-03-06', null);
select pg_temp.ok('a changed answer counts at once', jsonb_array_length(pg_temp.cases('consent')->'rows') = 5);
select pg_temp.ok('a large enough group keeps its details', (select count(*) = 5 from jsonb_array_elements(pg_temp.cases('consent')->'rows') x
  where x->>'diagnosis' = 'Low back pain' and x->>'age_group' = '40 to 49' and x->>'start_year' = '2026'));
select pg_temp.ok('a usual treatment keeps its name in a small file', pg_temp.cases('consent')::text like '%Core strengthening%' and pg_temp.cases('consent')::text not like '%Other treatment%');
select public.save_research_consent(pg_temp.id('105'), null, null, null, null);
select pg_temp.ok('an answer can be removed', public.research_summary('2026-03-01', '2026-03-31') @> '{"not_asked": 5}');
select pg_temp.ok('each file is recorded with study and approval', (select count(*) >= 3 from public.workspace_audit_log where action = 'research_data_exported' and reason = 'Back pain study' and after_data->>'approval' = 'EC/2026/12' and after_data ? 'basis'));
select pg_temp.ok('consent changes are recorded', (select count(*) = 7 from public.workspace_audit_log where action = 'research_consent_changed'));

-- Counts to share
insert into saved select 'counts', public.analytics_export('counts', '2026-03-01', '2026-03-31');
create function pg_temp.s() returns jsonb language sql as $$ select value from saved where name = 'counts' $$;
select pg_temp.ok('small groups are joined', pg_temp.s()::text !~* 'stroke|known person|hand written|secret' and exists (select 1 from jsonb_array_elements(pg_temp.s()->'rows') x where x->>'section' = 'Diagnosis' and x->>'name' = 'All smaller groups together' and x->>'patients' is null));
select pg_temp.ok('no count under 5', not exists (select 1 from jsonb_array_elements(pg_temp.s()->'rows') x where (x->>'patients')::int < 5));
select pg_temp.ok('the total is hidden too, or it could be worked out', pg_temp.s()->>'patients' is null);
select pg_temp.ok('the total is shown when nothing is hidden', (public.analytics_export('counts', '2026-03-02', '2026-03-03', array['Low back pain'])->>'patients')::int = 6);

-- Everybody else
select pg_temp.act_as('009');
select pg_temp.ok('owner B sees only clinic B', (public.analytics_overview('2026-01-01', '2026-12-31')->>'patients')::int = 1 and public.analytics_overview('2026-01-01', '2026-12-31')::text not like '%Stroke%');
select pg_temp.ok('owner B cannot use a therapist of A', (public.analytics_overview('2026-01-01', '2026-12-31', null, pg_temp.id('003'))->>'patients')::int = 0);
select pg_temp.ok('owner B lists only own patients', jsonb_array_length(public.analytics_patients('2026-01-01', '2026-12-31')) = 1);
select pg_temp.ok('owner B has no team of A', public.team_workload('2026-01-01', '2026-12-31')::text not like '%Therapist%');
do $$
declare v_person text; v_call text;
begin
  foreach v_person in array array['002', '003', '004'] loop
    perform pg_temp.act_as(v_person);
    foreach v_call in array array[
      $q$public.analytics_overview('2026-01-01', '2026-12-31')$q$, $q$public.team_workload('2026-01-01', '2026-12-31')$q$,
      $q$public.analytics_patients('2026-01-01', '2026-12-31')$q$, $q$public.research_summary('2026-01-01', '2026-12-31')$q$,
      $q$public.analytics_export('counts', '2026-01-01', '2026-12-31')$q$, $q$public.analytics_export('cases', '2026-01-01', '2026-12-31', null, null, null, 'Study', 'EC-1', 'waiver')$q$,
      $q$public.save_research_consent(pg_temp.id('101'), true, true, '2026-03-05', null)$q$] loop
      perform pg_temp.denied(v_person || ' is refused ' || v_call, 'select ' || v_call, 'owner');
    end loop;
  end loop;
end $$;
select pg_temp.denied('helpers are closed', $q$select * from app_private.analytics_sessions('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', '2026-01-01', '2026-12-31', null, null, null)$q$, 'permission denied');
reset role; update public.profiles set is_active = false where id = pg_temp.id('001'); set local role authenticated;
select pg_temp.act_as('001');
select pg_temp.denied('an inactive owner is refused', $q$select public.analytics_overview('2026-01-01', '2026-12-31')$q$, 'owner');
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$ begin
  begin perform public.analytics_overview('2026-01-01', '2026-12-31'); exception when insufficient_privilege then return; end;
  raise exception 'FAILED: a visitor without login was allowed';
end $$;

reset role;
select count(*) || ' checks passed' as result from results;
rollback;
