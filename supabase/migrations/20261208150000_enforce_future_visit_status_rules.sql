create or replace function app_private.enforce_appointment_status_rules()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app_private
as $function$
declare
  v_override_reason text;
  v_role text;
begin
  if tg_op <> 'UPDATE' or old.status is not distinct from new.status then return new; end if;
  if new.status in ('cancelled', 'no_show')
     and length(trim(coalesce(new.cancellation_reason, new.status_reason, ''))) < 3 then
    raise exception 'A reason of at least 3 characters is required for cancellation or no-show'
      using errcode = '22023';
  end if;
  if new.status in ('completed', 'no_show') and old.scheduled_start > now() then
    v_override_reason := nullif(trim(coalesce(current_setting('app.allow_early_visit_close_reason', true), '')), '');
    select p.role into v_role from public.profiles p
    where p.id = auth.uid() and p.workspace_id = new.workspace_id and p.is_active = true;
    if v_role <> 'admin' or length(coalesce(v_override_reason, '')) < 5 then
      raise exception 'APPOINTMENT_NOT_STARTED: Future visits cannot be completed or marked no-show without an admin override reason'
        using errcode = '22023';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists enforce_appointment_status_rules on public.appointments;
create trigger enforce_appointment_status_rules
before update of status on public.appointments
for each row execute function app_private.enforce_appointment_status_rules();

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
  perform set_config('app.allow_early_visit_close_reason', coalesce(v_override, ''), true);
  update public.appointments set status = p_status,
    status_reason = case when p_status in ('cancelled', 'no_show') then v_reason else null end,
    cancellation_reason = case when p_status in ('cancelled', 'no_show') then v_reason else null end,
    updated_at = now()
  where id = p_appointment_id and workspace_id = v_workspace returning * into v_row;
  return v_row;
end;
$function$;
