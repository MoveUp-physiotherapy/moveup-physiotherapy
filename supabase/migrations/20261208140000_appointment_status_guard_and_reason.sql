alter table public.appointments add column if not exists status_reason text;

create or replace function app_private.prevent_therapist_overlap()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, app_private
as $function$
declare
  v_buffer integer := 30;
  v_conflict public.appointments%rowtype;
  v_override_reason text;
begin
  if tg_op = 'UPDATE' and old.status is distinct from new.status
     and new.status in ('completed', 'cancelled', 'no_show') then return new; end if;
  if new.status = 'cancelled' or new.therapist_id is null then return new; end if;
  select coalesce(cs.travel_buffer_minutes, 30) into v_buffer
  from public.clinic_settings cs where cs.workspace_id = new.workspace_id;
  v_buffer := coalesce(v_buffer, 30);
  select a.* into v_conflict from public.appointments a
  where a.workspace_id = new.workspace_id and a.therapist_id = new.therapist_id
    and a.id is distinct from new.id and a.status <> 'cancelled'
    and new.scheduled_start < a.scheduled_end + make_interval(mins => v_buffer)
    and new.scheduled_end > a.scheduled_start - make_interval(mins => v_buffer)
  order by a.scheduled_start limit 1;
  if found then
    v_override_reason := nullif(current_setting('app.allow_appointment_overlap_reason', true), '');
    if v_override_reason is null then
      raise exception using errcode = '23P01', message = 'THERAPIST_TIME_CONFLICT',
        detail = format('Conflicts with appointment %s. Travel buffer: %s minutes.', v_conflict.id, v_buffer);
    end if;
    insert into public.workspace_audit_log(workspace_id, actor_user_id, entity_type, entity_id, action, after_data, reason)
    values (new.workspace_id, auth.uid(), 'appointments', new.id, 'overlap_override',
      jsonb_build_object('conflicting_appointment_id', v_conflict.id), v_override_reason);
  end if;
  return new;
end;
$function$;

create or replace function public.set_appointment_status(
  p_appointment_id uuid, p_status text, p_reason text default null, p_override_reason text default null
) returns public.appointments
language plpgsql set search_path = pg_catalog, public, app_private
as $function$
declare
  v_user uuid := auth.uid();
  v_workspace uuid := app_private.current_workspace_id();
  v_role text;
  v_row public.appointments%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_override text := nullif(trim(coalesce(p_override_reason, '')), '');
begin
  select p.role into v_role from public.profiles p
  where p.id = v_user and p.workspace_id = v_workspace and p.is_active = true;
  if v_role is null or v_role not in ('admin', 'physiotherapist') then
    raise exception 'Not authorised to manage appointments' using errcode = '42501';
  end if;
  if p_status not in ('requested', 'confirmed', 'completed', 'cancelled', 'no_show') then
    raise exception 'Unsupported appointment status' using errcode = '22023';
  end if;
  select * into v_row from public.appointments
  where id = p_appointment_id and workspace_id = v_workspace for update;
  if not found then raise exception 'Appointment not found' using errcode = 'P0002'; end if;
  if p_status in ('cancelled', 'no_show') and length(coalesce(v_reason, '')) < 3 then
    raise exception 'Enter a reason of at least 3 characters' using errcode = '22023';
  end if;
  if p_status in ('completed', 'no_show') and v_row.scheduled_start > now() then
    if v_role <> 'admin' or length(coalesce(v_override, '')) < 5 then
      raise exception 'APPOINTMENT_NOT_STARTED: This visit cannot be completed or marked no-show before its scheduled start. An admin override requires a reason of at least 5 characters.' using errcode = '22023';
    end if;
  elsif v_override is not null and (v_role <> 'admin' or length(v_override) < 5) then
    raise exception 'Only an admin can provide an override reason of at least 5 characters' using errcode = '42501';
  end if;
  perform set_config('app.audit_reason', coalesce(v_override, v_reason, ''), true);
  update public.appointments set status = p_status,
    status_reason = case when p_status in ('cancelled', 'no_show') then v_reason else null end,
    cancellation_reason = case when p_status in ('cancelled', 'no_show') then v_reason else null end,
    updated_at = now()
  where id = p_appointment_id and workspace_id = v_workspace returning * into v_row;
  return v_row;
end;
$function$;

revoke all on function public.set_appointment_status(uuid, text, text, text) from public, anon;
grant execute on function public.set_appointment_status(uuid, text, text, text) to authenticated;
