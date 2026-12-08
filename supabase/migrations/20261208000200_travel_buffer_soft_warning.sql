-- Chunk 1 / A1: enforce actual time overlap in the database.
-- Travel time is a soft warning in the dashboard, not a hard booking block.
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
