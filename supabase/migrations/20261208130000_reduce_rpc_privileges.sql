-- These RPCs enforce workspace and role checks and operate under caller RLS.
-- The trigger functions remain SECURITY DEFINER so audit/conflict enforcement is reliable.
create or replace function public.save_appointment(
  p_appointment_id uuid,
  p_patient_id uuid,
  p_therapist_id uuid,
  p_scheduled_start timestamptz,
  p_scheduled_end timestamptz,
  p_visit_address text,
  p_service_type text,
  p_status text default 'confirmed',
  p_override_reason text default null
)
returns public.appointments
language plpgsql
security invoker
set search_path = pg_catalog, public, app_private
as $$
declare
  v_user uuid := auth.uid();
  v_workspace uuid := app_private.current_workspace_id();
  v_role text;
  v_row public.appointments%rowtype;
begin
  select p.role into v_role
  from public.profiles p
  where p.id = v_user and p.is_active = true and p.workspace_id = v_workspace;
  if v_role is null or v_role not in ('admin','physiotherapist') then
    raise exception 'Not authorised to manage appointments' using errcode = '42501';
  end if;
  if not exists (select 1 from public.patients pt where pt.id=p_patient_id and pt.workspace_id=v_workspace) then
    raise exception 'Patient does not belong to the active workspace' using errcode = '42501';
  end if;
  if p_therapist_id is not null and not exists (
    select 1 from public.profiles t where t.id=p_therapist_id and t.workspace_id=v_workspace
      and t.is_active=true and t.role in ('admin','physiotherapist')
  ) then raise exception 'Therapist does not belong to the active workspace' using errcode = '42501'; end if;
  if p_scheduled_end <= p_scheduled_start then raise exception 'Appointment end must be after start' using errcode = '22007'; end if;
  if p_status not in ('requested','confirmed') then raise exception 'Unsupported appointment status' using errcode = '22023'; end if;
  if p_override_reason is not null and (v_role <> 'admin' or length(trim(p_override_reason)) < 5) then
    raise exception 'Only an admin can override a conflict, with a reason of at least 5 characters' using errcode = '42501';
  end if;
  perform set_config('app.allow_appointment_overlap_reason', coalesce(nullif(trim(p_override_reason),''), ''), true);
  perform set_config('app.audit_reason', coalesce(nullif(trim(p_override_reason),''), ''), true);
  if p_appointment_id is null then
    insert into public.appointments(patient_id,therapist_id,scheduled_start,scheduled_end,visit_address,service_type,status,workspace_id)
    values(p_patient_id,p_therapist_id,p_scheduled_start,p_scheduled_end,trim(p_visit_address),trim(p_service_type),p_status,v_workspace)
    returning * into v_row;
  else
    update public.appointments set patient_id=p_patient_id,therapist_id=p_therapist_id,
      scheduled_start=p_scheduled_start,scheduled_end=p_scheduled_end,visit_address=trim(p_visit_address),
      service_type=trim(p_service_type),updated_at=now()
    where id=p_appointment_id and workspace_id=v_workspace returning * into v_row;
    if not found then raise exception 'Appointment not found' using errcode = 'P0002'; end if;
  end if;
  return v_row;
end;
$$;
revoke all on function public.save_appointment(uuid,uuid,uuid,timestamptz,timestamptz,text,text,text,text) from public, anon;
grant execute on function public.save_appointment(uuid,uuid,uuid,timestamptz,timestamptz,text,text,text,text) to authenticated;

create or replace function public.set_payment_refund(p_payment_id uuid,p_refund_reason text)
returns public.payments
language plpgsql
security invoker
set search_path = pg_catalog, public, app_private
as $$
declare
  v_user uuid := auth.uid();
  v_workspace uuid := app_private.current_workspace_id();
  v_row public.payments%rowtype;
begin
  if not exists (
    select 1 from public.profiles p
    where p.id=v_user and p.workspace_id=v_workspace and p.role='admin' and p.is_active
  ) then raise exception 'Only an active workspace admin can issue a refund' using errcode = '42501'; end if;
  if length(trim(coalesce(p_refund_reason,''))) < 5 then raise exception 'Enter a refund reason (at least 5 characters)' using errcode = '22023'; end if;
  perform set_config('app.audit_reason',trim(p_refund_reason),true);
  update public.payments set status='refunded',refunded_at=now(),refunded_by=v_user,refund_reason=trim(p_refund_reason)
  where id=p_payment_id and workspace_id=v_workspace and status='completed' returning * into v_row;
  if not found then raise exception 'Payment not found or is not refundable' using errcode = 'P0002'; end if;
  return v_row;
end;
$$;
revoke all on function public.set_payment_refund(uuid,text) from public, anon;
grant execute on function public.set_payment_refund(uuid,text) to authenticated;

drop extension if exists btree_gist;
