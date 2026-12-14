-- Chunk 3 / A7-A8: safe completion undo and privacy-conscious audit actions.
alter table public.payments
  add column if not exists appointment_id uuid references public.appointments(id) on delete set null;

create index if not exists payments_appointment_id_idx
  on public.payments(appointment_id) where appointment_id is not null;

create or replace function public.undo_appointment_completion(
  p_appointment_id uuid,
  p_session_record_id uuid,
  p_previous_status text
)
returns public.appointments
language plpgsql
set search_path = pg_catalog, public, app_private
as $function$
declare
  v_user uuid := auth.uid();
  v_workspace uuid := app_private.current_workspace_id();
  v_role text;
  v_appointment public.appointments%rowtype;
  v_session public.session_records%rowtype;
begin
  select p.role into v_role from public.profiles p
  where p.id=v_user and p.workspace_id=v_workspace and p.is_active=true;
  if v_role is null or v_role not in ('admin','physiotherapist') then
    raise exception 'Not authorised to undo this visit' using errcode='42501';
  end if;
  if p_previous_status not in ('requested','confirmed') then
    raise exception 'Unsupported previous appointment status' using errcode='22023';
  end if;
  select * into v_appointment from public.appointments
  where id=p_appointment_id and workspace_id=v_workspace for update;
  if not found or v_appointment.status <> 'completed' then
    raise exception 'This appointment is no longer eligible for undo' using errcode='P0002';
  end if;
  select * into v_session from public.session_records
  where id=p_session_record_id and appointment_id=p_appointment_id and workspace_id=v_workspace for update;
  if not found or v_session.created_at < now() - interval '10 seconds' then
    raise exception 'The 10-second undo period has expired' using errcode='22023';
  end if;
  if exists (select 1 from public.payments where appointment_id=p_appointment_id and workspace_id=v_workspace) then
    raise exception 'A payment has already been recorded for this visit; undo is no longer available' using errcode='22023';
  end if;
  if coalesce(v_session.subjective,'') <> '' or coalesce(v_session.objective,'') <> ''
     or coalesce(v_session.treatment_provided,'') <> '' or coalesce(v_session.assessment,'') <> ''
     or coalesce(v_session.plan_for_next_session,'') <> '' or coalesce(v_session.patient_response,'') <> '' then
    raise exception 'This visit has clinical notes; it cannot be undone from this shortcut' using errcode='22023';
  end if;
  perform set_config('app.audit_reason','10-second undo of visit completion',true);
  delete from public.session_records where id=p_session_record_id and workspace_id=v_workspace;
  update public.appointments
    set status=p_previous_status, status_reason=null, cancellation_reason=null, updated_at=now()
    where id=p_appointment_id and workspace_id=v_workspace
    returning * into v_appointment;
  return v_appointment;
end;
$function$;

revoke all on function public.undo_appointment_completion(uuid,uuid,text) from public;
grant execute on function public.undo_appointment_completion(uuid,uuid,text) to authenticated;

create or replace function app_private.audit_financial_and_appointment_changes()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app_private
as $function$
declare
  v_workspace uuid;
  v_action text;
  v_reason text := nullif(current_setting('app.audit_reason', true), '');
  v_old jsonb;
  v_new jsonb;
  v_id uuid;
begin
  if tg_op in ('UPDATE','DELETE') then
    if tg_table_name = 'appointments' then
      v_old := jsonb_build_object(
        'status',old.status,'patient_id',old.patient_id,'therapist_id',old.therapist_id,
        'scheduled_start',old.scheduled_start,'scheduled_end',old.scheduled_end,
        'service_type',old.service_type
      );
    else
      v_old := jsonb_build_object(
        'amount',old.amount,'payment_method',old.payment_method,'payment_date',old.payment_date,
        'status',old.status,'received_by',old.received_by,'refunded_at',old.refunded_at,
        'refunded_by',old.refunded_by,'refund_reason',old.refund_reason,
        'appointment_id',old.appointment_id,'transaction_reference',old.transaction_reference
      );
    end if;
  end if;
  if tg_op in ('INSERT','UPDATE') then
    if tg_table_name = 'appointments' then
      v_new := jsonb_build_object(
        'status',new.status,'patient_id',new.patient_id,'therapist_id',new.therapist_id,
        'scheduled_start',new.scheduled_start,'scheduled_end',new.scheduled_end,
        'service_type',new.service_type
      );
    else
      v_new := jsonb_build_object(
        'amount',new.amount,'payment_method',new.payment_method,'payment_date',new.payment_date,
        'status',new.status,'received_by',new.received_by,'refunded_at',new.refunded_at,
        'refunded_by',new.refunded_by,'refund_reason',new.refund_reason,
        'appointment_id',new.appointment_id,'transaction_reference',new.transaction_reference
      );
    end if;
  end if;
  v_workspace := coalesce((case when tg_op <> 'DELETE' then to_jsonb(new)->>'workspace_id' end)::uuid,
                           (case when tg_op <> 'INSERT' then to_jsonb(old)->>'workspace_id' end)::uuid);
  v_id := coalesce((case when tg_op <> 'DELETE' then to_jsonb(new)->>'id' end)::uuid,
                   (case when tg_op <> 'INSERT' then to_jsonb(old)->>'id' end)::uuid);
  if tg_op = 'INSERT' then
    v_action := case when tg_table_name='payments' and new.status='completed' then 'payment_received'
                     when tg_table_name='payments' then 'payment_created' else 'appointment_created' end;
  elsif tg_op = 'DELETE' then
    v_action := case when tg_table_name='payments' then 'payment_deleted' else 'appointment_deleted' end;
  elsif tg_table_name='appointments' and old.status is distinct from new.status then
    v_action := 'appointment_status_changed';
  elsif tg_table_name='payments' and old.status is distinct from new.status then
    v_action := case when new.status='refunded' then 'payment_refunded'
                     when new.status='void' then 'payment_voided'
                     else 'payment_status_changed' end;
  elsif tg_table_name='appointments' then
    v_action := 'appointment_updated';
  else
    v_action := 'payment_updated';
  end if;
  insert into public.workspace_audit_log(
    workspace_id,actor_user_id,entity_type,entity_id,action,before_data,after_data,reason
  ) values (
    v_workspace,auth.uid(),tg_table_name,v_id,v_action,v_old,v_new,v_reason
  );
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$function$;

create or replace function public.set_payment_void(p_payment_id uuid, p_void_reason text)
returns public.payments
language plpgsql
set search_path = pg_catalog, public, app_private
as $function$
declare
  v_user uuid := auth.uid();
  v_workspace uuid := app_private.current_workspace_id();
  v_row public.payments%rowtype;
begin
  if not exists (
    select 1 from public.profiles p
    where p.id=v_user and p.workspace_id=v_workspace and p.role='admin' and p.is_active
  ) then raise exception 'Only an active workspace admin can void a payment' using errcode='42501'; end if;
  if length(trim(coalesce(p_void_reason,''))) < 5 then
    raise exception 'Enter a void reason of at least 5 characters' using errcode='22023';
  end if;
  perform set_config('app.audit_reason',trim(p_void_reason),true);
  update public.payments set status='void',notes=concat_ws(E'\\n',nullif(notes,''),'Void reason: '||trim(p_void_reason))
  where id=p_payment_id and workspace_id=v_workspace and status='completed'
  returning * into v_row;
  if not found then raise exception 'Payment not found or is not voidable' using errcode='P0002'; end if;
  return v_row;
end;
$function$;
revoke all on function public.set_payment_void(uuid,text) from public;
grant execute on function public.set_payment_void(uuid,text) to authenticated;
