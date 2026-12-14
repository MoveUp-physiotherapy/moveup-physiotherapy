create or replace function app_private.enforce_visit_progress_changes()
returns trigger
language plpgsql
set search_path=pg_catalog,public,app_private
as $function$
begin
  if (
    old.visit_progress is distinct from new.visit_progress
    or old.on_the_way_at is distinct from new.on_the_way_at
    or old.started_at is distinct from new.started_at
    or old.visit_progress_updated_at is distinct from new.visit_progress_updated_at
  ) and not (
    old.status is distinct from new.status
    and (new.status='completed' or old.status='completed')
  ) and coalesce(current_setting('app.allow_visit_progress_change',true),'') <> 'yes' then
    raise exception 'Use the authorised visit progress workflow to update travel status' using errcode='42501';
  end if;
  return new;
end;
$function$;

drop trigger if exists enforce_visit_progress_changes on public.appointments;
create trigger enforce_visit_progress_changes
before update of visit_progress,on_the_way_at,started_at,visit_progress_updated_at,status
on public.appointments
for each row execute function app_private.enforce_visit_progress_changes();

create or replace function public.set_appointment_visit_progress(p_appointment_id uuid,p_progress text)
returns public.appointments
language plpgsql
security invoker
set search_path=pg_catalog,public,app_private
as $function$
declare
  v_user uuid:=auth.uid();
  v_workspace uuid:=app_private.current_workspace_id();
  v_role text;
  v_row public.appointments%rowtype;
begin
  select p.role into v_role from public.profiles p
  where p.id=v_user and p.workspace_id=v_workspace and p.is_active=true;
  if v_role is null or v_role not in ('admin','physiotherapist') then
    raise exception 'Not authorised to update visit progress' using errcode='42501';
  end if;
  if p_progress not in ('on_the_way','started') then
    raise exception 'Unsupported visit progress step' using errcode='22023';
  end if;
  select * into v_row from public.appointments
  where id=p_appointment_id and workspace_id=v_workspace for update;
  if not found then raise exception 'Appointment not found' using errcode='P0002'; end if;
  if v_role='physiotherapist' and v_row.therapist_id is distinct from v_user then
    raise exception 'Therapists can update progress only for their assigned visits' using errcode='42501';
  end if;
  if v_row.status not in ('requested','confirmed') then
    raise exception 'Only open visits can change travel progress' using errcode='22023';
  end if;
  if p_progress='on_the_way' and v_row.visit_progress not in ('scheduled','on_the_way') then
    raise exception 'Visit progress cannot move backwards' using errcode='22023';
  end if;
  if p_progress='started' and v_row.visit_progress not in ('on_the_way','started') then
    raise exception 'Mark On the way before starting the visit' using errcode='22023';
  end if;
  perform set_config('app.allow_visit_progress_change','yes',true);
  update public.appointments set visit_progress=p_progress,
    on_the_way_at=case when p_progress='on_the_way' then coalesce(on_the_way_at,now()) else on_the_way_at end,
    started_at=case when p_progress='started' then coalesce(started_at,now()) else started_at end,
    visit_progress_updated_at=now(),updated_at=now()
  where id=p_appointment_id and workspace_id=v_workspace returning * into v_row;
  return v_row;
end;
$function$;

revoke all on function public.set_appointment_visit_progress(uuid,text) from public,anon;
grant execute on function public.set_appointment_visit_progress(uuid,text) to authenticated;