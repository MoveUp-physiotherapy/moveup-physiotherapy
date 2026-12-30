#!/usr/bin/env bash
# Two people book the same therapist for the same time at the same moment. Exactly one booking may be saved.
# This needs two connections, so it cannot be one of the *_test.sql files. run.sh starts it on the scratch database.
set -euo pipefail
db=$1
sql() { PGOPTIONS='-c client_min_messages=warning' psql -X -q -At -v ON_ERROR_STOP=1 -d "$db" "$@"; }

sql > /dev/null <<'SQL'
create schema race;
create function race.id(p text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-9000-000000000' || p)::uuid $$;
insert into auth.users (id, email, encrypted_password) values (race.id('001'), 'race-owner@example.test', 'x'), (race.id('002'), 'race-therapist@example.test', 'x');
insert into public.workspaces (id, owner_user_id, name) values (race.id('900'), race.id('001'), 'Race Clinic');
insert into public.profiles (id, full_name, role, workspace_id) values (race.id('001'), 'Race Owner', 'admin', race.id('900'));
select public.staff_admin_register(race.id('001'), race.id('002'), 'Race Therapist', '', array['clinical_therapist']);
insert into public.patients (id, workspace_id, full_name, phone) values (race.id('101'), race.id('900'), 'Race One', '0000000101'), (race.id('102'), race.id('900'), 'Race Two', '0000000102');
create function race.book(p_patient text, p_start timestamptz) returns void language sql as $$
  insert into public.appointments (workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_address, service_type, status, visit_type)
  values (race.id('900'), race.id(p_patient), race.id('002'), p_start, p_start + interval '1 hour', 'At the clinic', 'Assessment', 'confirmed', 'clinic') $$;
SQL

# The first person's booking stays unsaved for two seconds. The second person books within that time.
sql -c "begin" -c "select race.book('101', '2030-01-07 10:00+05:30')" -c "select pg_sleep(2)" -c "commit" > /dev/null &
first=$!
sleep 0.7
second=$(sql -c "select race.book('102', '2030-01-07 10:30+05:30')" 2>&1 || true)
wait $first
saved=$(sql -c "select count(*) from public.appointments where workspace_id = race.id('900')")

if [[ $saved != 1 ]]; then echo "$saved bookings were saved for one therapist at the same time."; exit 1; fi
if [[ $second != *THERAPIST_TIME_CONFLICT* ]]; then echo "The second person did not get the usual answer: $second"; exit 1; fi
sql -c "select race.book('102', '2030-01-07 11:00+05:30')" > /dev/null
echo "3 checks passed"
