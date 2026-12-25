-- Checks client accounts, setup links and one login for more accounts. Made-up people, everything is rolled back.
-- Run on a scratch copy of the database, never on the live one:
--   psql -v ON_ERROR_STOP=1 -d <scratch database> -f supabase/tests/client_accounts_test.sql
begin;
create temp table results (name text); create temp table t (k text primary key, v text);
grant all on results, t to authenticated, service_role;
create function pg_temp.act_as(p uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true) $$;
create function pg_temp.ok(p_name text, p_pass boolean) returns void language plpgsql as $$
begin if p_pass is not true then raise exception 'FAILED: %', p_name; end if; insert into results values (p_name); end $$;
create function pg_temp.denied(p_name text, p_sql text, p_match text default null) returns void language plpgsql as $$
declare v_message text;
begin
  begin execute p_sql; exception when others then v_message := sqlerrm; end;
  if v_message is null then raise exception 'FAILED, this was allowed: %', p_name; end if;
  if p_match is not null and v_message not ilike '%' || p_match || '%' then raise exception 'FAILED: % (wrong error: %)', p_name, v_message; end if;
  insert into results values (p_name);
end $$;
create function pg_temp.u(n text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-0000000000' || n)::uuid $$;
create function pg_temp.put(p_k text, p_v text) returns void language sql as $$ insert into t values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.get(p_k text) returns text language sql as $$ select v from t where k = p_k $$;
create function pg_temp.client(p_name text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.clients_data()->'clients') x where x->>'owner_name' = p_name $$;

-- 01 clinic owner, 04 visiting therapist there, 09 owner of another clinic, 20 software owner, 21 and 22 sales, 3x users made by the server
insert into auth.users (id, email, encrypted_password)
select pg_temp.u(n), 'person' || n || '@example.test', 'hash-' || n from unnest(array['01', '04', '09', '20', '21', '22']) n;
insert into public.workspaces (id, owner_user_id, name) values
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', pg_temp.u('01'), 'Clinic A'), ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0002', pg_temp.u('09'), 'Clinic B');
insert into public.profiles (id, full_name, role, workspace_id) values
  (pg_temp.u('01'), 'Owner A', 'admin', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'), (pg_temp.u('09'), 'Owner B', 'admin', 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0002');
select public.staff_admin_register(pg_temp.u('01'), pg_temp.u('04'), 'Visiting Therapist', '', array['visiting_therapist']);
insert into public.patients (id, workspace_id, full_name, phone) values (pg_temp.u('51'), 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001', 'Patient Of A', '1111111');
insert into app_private.software_team (user_id, full_name, email, is_owner) values (pg_temp.u('20'), 'Boss', 'person20@example.test', true);
insert into app_private.software_team (user_id, full_name, email) values (pg_temp.u('21'), 'Seller One', 'person21@example.test'), (pg_temp.u('22'), 'Seller Two', 'person22@example.test');

set local role authenticated;
-- Who may see the client list
select pg_temp.act_as(pg_temp.u('01'));
select pg_temp.denied('clinic owner cannot open clients', 'select public.clients_data()', 'do not have access');
select pg_temp.denied('clinic owner cannot add a client', $$select public.client_add('{"kind":"solo"}')$$, 'do not have access');
select pg_temp.denied('app cannot read the client table', 'select * from app_private.clients', 'permission denied');
select pg_temp.denied('app cannot read links', 'select * from app_private.setup_links', 'permission denied');
select pg_temp.denied('app cannot call the server functions', $$select public.setup_admin_info('x')$$, 'permission denied');
select pg_temp.denied('app cannot ask for another address', format('select public.places_admin_check(%L, %L)', pg_temp.u('01'), pg_temp.u('09')), 'permission denied');
select pg_temp.denied('app cannot link accounts', format($$select public.staff_admin_register_linked(%L, %L, %L, 'x', '', array['receptionist'])$$, pg_temp.u('01'), pg_temp.u('01'), pg_temp.u('01')), 'permission denied');
select set_config('request.jwt.claims', '', true);
select pg_temp.ok('nobody signed in has no accounts', public.my_places() = '[]');

-- A salesman adds
select pg_temp.act_as(pg_temp.u('21'));
select pg_temp.ok('salesman sees no team', public.clients_data()->'team' = 'null');
select pg_temp.denied('type is needed', $$select public.client_add('{"owner_name":"Dev Pathak","phone":"9000000001","email":"dev@example.test","city":"Surat"}')$$, 'solo practitioner or clinic');
select pg_temp.denied('email is checked', $$select public.client_add('{"kind":"solo","owner_name":"Dev Pathak","phone":"9000000001","email":"dev","city":"Surat"}')$$, 'valid email');
select pg_temp.denied('phone is checked', $$select public.client_add('{"kind":"solo","owner_name":"Dev Pathak","phone":"abc","email":"dev@example.test","city":"Surat"}')$$, 'valid phone');
select pg_temp.denied('clinic name is needed', $$select public.client_add('{"kind":"clinic","owner_name":"Dev Pathak","phone":"9000000001","email":"dev@example.test","city":"Surat"}')$$, 'clinic name');
select pg_temp.ok('salesman needs approval', (public.client_add('{"kind":"clinic","clinic_name":"Dev Clinic","owner_name":"Dev Pathak","phone":"9000000001","email":" DEV@example.test ","city":"Surat","paid_until":"2030-01-01"}')->>'approved')::boolean = false);
select pg_temp.denied('same email twice', $$select public.client_add('{"kind":"clinic","clinic_name":"Dev Clinic","owner_name":"Dev Pathak","phone":"9000000001","email":"dev@example.test","city":"Surat"}')$$, 'already in the client list');
select pg_temp.put('dev', pg_temp.client('Dev Pathak')->>'id');
select pg_temp.ok('email is stored in small letters', pg_temp.client('Dev Pathak')->>'email' = 'dev@example.test');
select pg_temp.denied('no link before approval', format('select public.client_link(%L)', pg_temp.get('dev')), 'not approved');
select pg_temp.denied('salesman cannot approve', format('select public.client_decide(%L, true)', pg_temp.get('dev')), 'do not have access');
select pg_temp.denied('salesman cannot switch off', format('select public.client_save(%L, null, false)', pg_temp.get('dev')), 'do not have access');
select pg_temp.denied('salesman cannot add a salesman', $$select public.software_member_add('Friend', '9000000009', 'f@example.test')$$, 'do not have access');
select pg_temp.denied('salesman cannot change approval', 'select public.software_set_approval(false)', 'do not have access');
select pg_temp.act_as(pg_temp.u('22'));
select pg_temp.ok('another salesman does not see this client', public.clients_data()->'clients' = '[]');
select pg_temp.denied('another salesman gets no link', format('select public.client_link(%L)', pg_temp.get('dev')), 'not found');

-- The software owner approves
select pg_temp.act_as(pg_temp.u('20'));
select pg_temp.ok('owner sees the client and the team', pg_temp.client('Dev Pathak') is not null and jsonb_array_length(public.clients_data()->'team') = 3);
select pg_temp.ok('salesman could not set the paid date', pg_temp.client('Dev Pathak')->'paid_until' = 'null');
select public.client_decide(pg_temp.get('dev')::uuid, true, '2027-01-24');
select pg_temp.denied('decided once', format('select public.client_decide(%L, false)', pg_temp.get('dev')), 'already decided');
select pg_temp.act_as(pg_temp.u('21'));
select pg_temp.ok('salesman does not see the paid date', pg_temp.client('Dev Pathak')->'paid_until' = 'null');
select pg_temp.put('old', public.client_link(pg_temp.get('dev')::uuid)->>'token');
select pg_temp.put('new', public.client_link(pg_temp.get('dev')::uuid)->>'token');
select pg_temp.ok('link is long', length(pg_temp.get('new')) = 64);
select public.client_link_sent(pg_temp.get('dev')::uuid);
select pg_temp.ok('sent is shown', pg_temp.client('Dev Pathak')->'link'->>'sent_at' is not null and pg_temp.client('Dev Pathak')->'link'->>'opened_at' is null);

reset role;
select pg_temp.ok('link itself is not stored', not exists (select 1 from app_private.setup_links where token_hash = pg_temp.get('new')));
insert into auth.users (id, email, encrypted_password) values (pg_temp.u('30'), 'dev@example.test', 'h'), (pg_temp.u('31'), 'other@example.test', 'h');
set local role service_role;
select pg_temp.ok('wrong link', public.setup_admin_info('nothing')->>'state' = 'unknown');
select pg_temp.ok('older link stops', public.setup_admin_info(pg_temp.get('old'))->>'state' = 'replaced');
select pg_temp.denied('older link cannot finish', format('select public.setup_admin_finish(%L, %L)', pg_temp.get('old'), pg_temp.u('30')), 'cannot be used');
select pg_temp.ok('link opens', (public.setup_admin_info(pg_temp.get('new'))->>'clinic_name') = 'Dev Clinic');
select pg_temp.denied('another email cannot take the account', format('select public.setup_admin_finish(%L, %L)', pg_temp.get('new'), pg_temp.u('31')), 'another email');
select public.setup_admin_finish(pg_temp.get('new'), pg_temp.u('30'));
select pg_temp.ok('link works once', public.setup_admin_info(pg_temp.get('new'))->>'state' = 'used');
select pg_temp.denied('second use refused', format('select public.setup_admin_finish(%L, %L)', pg_temp.get('new'), pg_temp.u('30')), 'cannot be used');

-- The new clinic is empty and closed to others
set local role authenticated;
select pg_temp.act_as(pg_temp.u('30'));
select pg_temp.ok('new owner has own clinic', public.my_access()->>'clinic_name' = 'Dev Clinic' and (public.my_access()->>'is_owner')::boolean and public.my_access()->>'kind' = 'clinic');
select pg_temp.ok('new owner sees no patient of others', (select count(*) from public.patients) = 0);
select pg_temp.ok('new owner sees only themselves in the team', jsonb_array_length(public.team_overview()->'staff') = 1);
insert into public.patients (full_name, phone) values ('Patient Of Dev', '2222222');
select pg_temp.act_as(pg_temp.u('01'));
select pg_temp.ok('old clinic does not see the new patient', (select count(*) from public.patients) = 1);
select pg_temp.act_as(pg_temp.u('21'));
select pg_temp.ok('salesman sees that the first patient is added', (pg_temp.client('Dev Pathak')->>'has_patient')::boolean);
select pg_temp.ok('salesman does not see the patient', public.clients_data()::text not like '%Patient Of Dev%');
select pg_temp.ok('salesman cannot read patients', (select count(*) from public.patients) = 0);
select pg_temp.denied('no new link after the start', format('select public.client_link(%L)', pg_temp.get('dev')), 'already started');
select pg_temp.act_as(pg_temp.u('20'));
select pg_temp.ok('software owner cannot read patients', (select count(*) from public.patients) = 0);

-- Switching a client off and on
reset role;
insert into auth.users (id, email, encrypted_password) values (pg_temp.u('32'), 'desk@example.test', 'h'), (pg_temp.u('33'), 'gone@example.test', 'h');
select public.staff_admin_register(pg_temp.u('30'), pg_temp.u('32'), 'Desk Person', '', array['receptionist']), public.staff_admin_register(pg_temp.u('30'), pg_temp.u('33'), 'Gone Person', '', array['receptionist']);
update auth.users set encrypted_password = 'own' where id in (pg_temp.u('32'), pg_temp.u('33')); update public.profiles set is_active = false where id = pg_temp.u('33');
set local role authenticated;
select pg_temp.act_as(pg_temp.u('20')); select public.client_save(pg_temp.get('dev')::uuid, '2027-01-24', false); select public.client_save(pg_temp.get('dev')::uuid, '2027-02-24', false);
select pg_temp.act_as(pg_temp.u('30')); select pg_temp.ok('switched off owner has no access', public.my_access() is null and (select count(*) from public.patients) = 0 and public.my_places() = '[]');
select pg_temp.act_as(pg_temp.u('32')); select pg_temp.denied('switched off staff has no access', 'select public.reception_data(now(), now())', 'do not have access');
select pg_temp.act_as(pg_temp.u('01')); select pg_temp.ok('other clinics keep working', public.my_access() is not null);
select pg_temp.act_as(pg_temp.u('20')); select public.client_save(pg_temp.get('dev')::uuid, '2027-02-24', true);
select pg_temp.act_as(pg_temp.u('30')); select pg_temp.ok('switched on again', public.my_access() is not null);
select pg_temp.act_as(pg_temp.u('32')); select pg_temp.ok('staff is on again', public.my_access() is not null);
select pg_temp.act_as(pg_temp.u('33')); select pg_temp.ok('a person who left stays out', public.my_access() is null);

-- One login, two accounts: the visiting therapist 04 also becomes a solo practitioner
select pg_temp.act_as(pg_temp.u('20'));
select pg_temp.put('solo', public.client_add('{"kind":"solo","owner_name":"Visiting Therapist","phone":"9000000004","email":"person04@example.test","city":"Surat","paid_until":"2027-01-01"}')->>'id');
select pg_temp.put('link', public.client_link(pg_temp.get('solo')::uuid)->>'token');
reset role; insert into auth.users (id, email, encrypted_password) values (pg_temp.u('34'), 'account-34@example.test', 'h'); set local role service_role;
select pg_temp.ok('page knows that a login exists', (public.setup_admin_info(pg_temp.get('link'))->>'has_login')::boolean);
select pg_temp.denied('temporary password must be changed first', format('select public.setup_admin_finish(%L, %L, %L)', pg_temp.get('link'), pg_temp.u('34'), pg_temp.u('04')), 'your own password first');
reset role; update auth.users set encrypted_password = 'own' where id = pg_temp.u('04'); set local role service_role;
select pg_temp.denied('another login cannot take it', format('select public.setup_admin_finish(%L, %L, %L)', pg_temp.get('link'), pg_temp.u('34'), pg_temp.u('32')), 'another email');
select public.setup_admin_finish(pg_temp.get('link'), pg_temp.u('34'), pg_temp.u('04'));
select pg_temp.ok('own account opens', public.places_admin_check(pg_temp.u('04'), pg_temp.u('34')) = 'account-34@example.test');
select pg_temp.ok('and back', public.places_admin_check(pg_temp.u('34'), pg_temp.u('04')) = 'person04@example.test');
select pg_temp.denied('not another person', format('select public.places_admin_check(%L, %L)', pg_temp.u('04'), pg_temp.u('30')), 'do not have access');
select pg_temp.denied('nobody else opens the solo account', format('select public.places_admin_check(%L, %L)', pg_temp.u('01'), pg_temp.u('34')), 'do not have access');
select pg_temp.denied('clinic owner cannot make a password for this login', format('select public.staff_admin_check(%L, %L)', pg_temp.u('01'), pg_temp.u('04')), 'own login');
select pg_temp.denied('nor record one', format('select public.staff_admin_password_issued(%L, %L)', pg_temp.u('01'), pg_temp.u('04')), 'own login');
set local role authenticated;
select pg_temp.act_as(pg_temp.u('04'));
select pg_temp.ok('two accounts', jsonb_array_length(public.my_places()) = 2 and public.my_places()->0->>'clinic_name' is not null);
select pg_temp.ok('the clinic side is still a staff member', not (public.my_access()->>'is_owner')::boolean and (select count(*) from public.patients) = 0);
select pg_temp.act_as(pg_temp.u('34'));
select pg_temp.ok('solo side is an owner', (public.my_access()->>'is_owner')::boolean and public.my_access()->>'kind' = 'solo' and jsonb_array_length(public.my_places()) = 2);
insert into public.patients (full_name, phone) values ('Own Patient', '3333333');
select pg_temp.ok('solo side sees only own patients', (select string_agg(full_name, ',') from public.patients) = 'Own Patient');
select pg_temp.act_as(pg_temp.u('01'));
select pg_temp.ok('clinic does not see the solo patient', (select count(*) from public.patients where full_name = 'Own Patient') = 0);
select pg_temp.ok('clinic is told to use forgot password', (select (x->>'own_login')::boolean from jsonb_array_elements(public.team_overview()->'staff') x where x->>'full_name' = 'Visiting Therapist'));
select public.save_staff_member(pg_temp.u('04'), 'Visiting Therapist', '', array['visiting_therapist'], false);
select pg_temp.act_as(pg_temp.u('04'));
select pg_temp.ok('leaving the clinic keeps the own account', public.my_access() is null and jsonb_array_length(public.my_places()) = 1 and public.my_places()->0->>'kind' = 'solo');
reset role; set local role service_role;
select pg_temp.denied('the left clinic cannot be opened', format('select public.places_admin_check(%L, %L)', pg_temp.u('34'), pg_temp.u('04')), 'switched off');

-- A clinic adds a person who already has a login
select pg_temp.ok('login is found', public.staff_admin_find_login(pg_temp.u('09'), 'PERSON04@example.test') = jsonb_build_object('user_id', pg_temp.u('04'), 'in_team', false));
reset role; insert into auth.users (id, email, encrypted_password) values (pg_temp.u('35'), 'account-35@example.test', 'h'); set local role service_role;
select public.staff_admin_register_linked(pg_temp.u('09'), pg_temp.u('35'), pg_temp.u('04'), 'Visiting Therapist', '', array['clinical_therapist']);
select pg_temp.ok('now in the team', (public.staff_admin_find_login(pg_temp.u('09'), 'person04@example.test')->>'in_team')::boolean);
set local role authenticated;
select pg_temp.act_as(pg_temp.u('35')); select pg_temp.ok('no temporary password for it', not (public.my_access()->>'must_change_password')::boolean and jsonb_array_length(public.my_places()) = 2);
select pg_temp.act_as(pg_temp.u('09')); select pg_temp.ok('team shows the real email', public.team_overview()::text like '%person04@example.test%' and public.team_overview()::text not like '%account-35%');

-- Sales team
select pg_temp.act_as(pg_temp.u('20'));
select pg_temp.put('member', public.software_member_add('New Seller', '9000000036', 'seller@example.test')->>'id');
select pg_temp.put('mlink', public.software_member_link(pg_temp.get('member')::uuid)->>'token');
reset role; insert into auth.users (id, email, encrypted_password) values (pg_temp.u('36'), 'seller@example.test', 'h'); set local role service_role;
select pg_temp.ok('sales link', public.setup_admin_info(pg_temp.get('mlink'))->>'kind' = 'software');
select public.setup_admin_finish(pg_temp.get('mlink'), pg_temp.u('36'));
set local role authenticated;
select pg_temp.act_as(pg_temp.u('36')); select pg_temp.ok('new salesman works', public.clients_data()->'clients' = '[]' and public.my_access() is null and (public.my_places()->0->>'software')::boolean);
select pg_temp.act_as(pg_temp.u('20')); select public.software_set_approval(false);
select pg_temp.act_as(pg_temp.u('36')); select pg_temp.ok('without approval the link is ready at once', (public.client_add('{"kind":"solo","owner_name":"Quick Person","phone":"9000000037","email":"quick@example.test","city":"Surat"}')->>'approved')::boolean);
select pg_temp.put('quick', public.client_link((pg_temp.client('Quick Person')->>'id')::uuid)->>'token');
select pg_temp.act_as(pg_temp.u('20')); select public.software_member_switch(pg_temp.get('member')::uuid, false);
select pg_temp.denied('the owner cannot be switched off', $$select public.software_member_switch((public.clients_data()->'me'->>'id')::uuid, false)$$, 'cannot be switched off');
select pg_temp.act_as(pg_temp.u('36')); select pg_temp.denied('switched off salesman', 'select public.clients_data()', 'do not have access');
reset role; update app_private.setup_links set expires_at = now() - interval '1 minute' where token_hash = encode(sha256(pg_temp.get('quick')::bytea), 'hex'); set local role service_role;
select pg_temp.ok('old link ends', public.setup_admin_info(pg_temp.get('quick'))->>'state' = 'expired');

reset role;
select count(*) || ' checks passed' from results;
rollback;
