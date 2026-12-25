-- The public website and its booking form are gone (PR 34), so nobody may add a booking without signing in.
-- Signed-in staff keep their own rules. No record changes.
-- Undo: create booking_requests_public_insert_moveup again, as in 20261207131000_independent_practice_workspaces.sql.
drop policy booking_requests_public_insert_moveup on public.booking_requests;
