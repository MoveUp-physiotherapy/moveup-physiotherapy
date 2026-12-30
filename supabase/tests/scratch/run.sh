#!/usr/bin/env bash
# Builds a scratch database, applies every migration since the roles, and runs all database tests.
# Uses the usual PGHOST, PGPORT, PGUSER and PGPASSWORD. It drops and creates the database "moveup_scratch".
set -euo pipefail
cd "$(dirname "$0")/../.."

if [[ "${PGHOST:-}" == *supabase* ]]; then echo "This is for a scratch server only, not for Supabase."; exit 1; fi

db=moveup_scratch
run() { PGOPTIONS='-c client_min_messages=warning' psql -X -q -v ON_ERROR_STOP=1 "$@"; }

run -d postgres -c "drop database if exists $db with (force)" -c "create database $db"
run -d "$db" -f tests/scratch/schema.sql > /dev/null

for file in migrations/*.sql; do
  # Older migrations are already part of schema.sql.
  [[ "$(basename "$file")" < "20261224060000" ]] && continue
  echo "migration  $(basename "$file")"
  run -d "$db" -1 -f "$file" > /dev/null
done

failed=0
for file in tests/*_test.sql; do
  name=$(basename "$file" _test.sql)
  if output=$(run -At -d "$db" -f "$file" 2>&1) && summary=$(grep -oE '[0-9]+ checks passed' <<< "$output"); then
    echo "ok         $name: $summary"
  else
    echo "FAILED     $name"; echo "$output" | tail -20; failed=1
  fi
done

if output=$(tests/scratch/same_time_bookings.sh "$db" 2>&1); then echo "ok         same_time_bookings: $output"
else echo "FAILED     same_time_bookings"; echo "$output" | tail -20; failed=1; fi
exit $failed
