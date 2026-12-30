-- Two people who booked the same therapist for the same time at the same moment were both accepted: each check ran before
-- the other booking was saved. Now the second one waits until the first is saved, and then gets the usual "time is taken" answer.
--
-- Replaces one function and adds one line to it (the lock). No table, right or record changes.
-- To undo: create the function again without the "perform pg_advisory_xact_lock" line.

create or replace function app_private.prevent_therapist_overlap()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app_private
as $function$
declare
  v_conflict public.appointments%rowtype;
  v_override_reason text;
begin
  if tg_op = 'UPDATE' and old.status is distinct from new.status
     and new.status in ('completed', 'cancelled', 'no_show') then return new; end if;
  if new.status = 'cancelled' or new.therapist_id is null then return new; end if;

  -- Bookings of the same therapist wait for each other here, so the check below sees the one that came first.
  perform pg_advisory_xact_lock(hashtextextended('therapist_schedule:' || new.therapist_id, 0));

  select a.* into v_conflict
  from public.appointments a
  where a.workspace_id = new.workspace_id
    and a.therapist_id = new.therapist_id
    and a.id is distinct from new.id
    and a.status <> 'cancelled'
    and new.scheduled_start < a.scheduled_end
    and new.scheduled_end > a.scheduled_start
  order by a.scheduled_start
  limit 1;

  if found then
    v_override_reason := nullif(current_setting('app.allow_appointment_overlap_reason', true), '');
    if v_override_reason is null then
      raise exception using errcode = '23P01', message = 'THERAPIST_TIME_CONFLICT',
        detail = format('Overlaps with appointment %s.', v_conflict.id);
    end if;
    insert into public.workspace_audit_log(
      workspace_id, actor_user_id, entity_type, entity_id, action, after_data, reason
    )
    values (
      new.workspace_id, auth.uid(), 'appointments', new.id, 'overlap_override',
      jsonb_build_object('conflicting_appointment_id', v_conflict.id), v_override_reason
    );
  end if;
  return new;
end;
$function$;
