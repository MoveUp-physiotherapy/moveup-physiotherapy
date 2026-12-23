create or replace function app_private.prevent_future_session_record()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app_private
as $function$
declare
  v_start timestamptz;
  v_status text;
begin
  if new.appointment_id is null then return new; end if;
  select a.scheduled_start, a.status into v_start, v_status
  from public.appointments a
  where a.id = new.appointment_id and a.workspace_id = new.workspace_id;
  if v_start is null then return new; end if;
  if v_start > now() and v_status <> 'completed' then
    raise exception 'APPOINTMENT_NOT_STARTED: A session record cannot be created before the scheduled visit start time'
      using errcode = '22023';
  end if;
  return new;
end;
$function$;

drop trigger if exists prevent_future_session_record on public.session_records;
create trigger prevent_future_session_record
before insert on public.session_records
for each row execute function app_private.prevent_future_session_record();
