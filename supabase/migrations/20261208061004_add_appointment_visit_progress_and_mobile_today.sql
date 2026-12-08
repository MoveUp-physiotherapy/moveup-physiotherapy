alter table public.appointments
  add column if not exists visit_progress text not null default 'scheduled',
  add column if not exists on_the_way_at timestamptz,
  add column if not exists started_at timestamptz,
  add column if not exists visit_progress_updated_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.appointments'::regclass and conname='appointments_visit_progress_check') then
    alter table public.appointments add constraint appointments_visit_progress_check
      check (visit_progress in ('scheduled','on_the_way','started','done'));
  end if;
end $$;

update public.appointments set visit_progress='done',visit_progress_updated_at=coalesce(updated_at,now())
where status='completed' and visit_progress<>'done';

create or replace function public.set_appointment_visit_progress(p_appointment_id uuid,p_progress text)
returns public.appointments language plpgsql security invoker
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

create or replace function app_private.sync_appointment_visit_progress()
returns trigger language plpgsql
set search_path=pg_catalog,public,app_private
as $function$
begin
  if old.status is distinct from new.status and new.status='completed' then
    new.visit_progress:='done'; new.visit_progress_updated_at:=now();
  elsif old.status='completed' and new.status is distinct from old.status and old.visit_progress='done' then
    new.visit_progress:=case when old.started_at is not null then 'started' else 'scheduled' end;
    new.visit_progress_updated_at:=now();
  end if;
  return new;
end;
$function$;

drop trigger if exists sync_appointment_visit_progress on public.appointments;
create trigger sync_appointment_visit_progress before update of status on public.appointments
for each row execute function app_private.sync_appointment_visit_progress();

create or replace function app_private.audit_financial_and_appointment_changes()
returns trigger language plpgsql security definer
set search_path to 'pg_catalog','public','app_private'
as $function$
declare
  v_workspace uuid; v_action text; v_reason text:=nullif(current_setting('app.audit_reason',true),'');
  v_old jsonb; v_new jsonb; v_id uuid;
begin
  if tg_op in ('UPDATE','DELETE') then
    if tg_table_name='appointments' then
      v_old:=jsonb_build_object('status',old.status,'patient_id',old.patient_id,'therapist_id',old.therapist_id,
        'scheduled_start',old.scheduled_start,'scheduled_end',old.scheduled_end,'service_type',old.service_type,
        'visit_progress',old.visit_progress,'on_the_way_at',old.on_the_way_at,'started_at',old.started_at);
    else
      v_old:=jsonb_build_object('amount',old.amount,'payment_method',old.payment_method,'payment_date',old.payment_date,
        'status',old.status,'received_by',old.received_by,'refunded_at',old.refunded_at,'refunded_by',old.refunded_by,
        'refund_reason',old.refund_reason,'appointment_id',old.appointment_id,'transaction_reference',old.transaction_reference);
    end if;
  end if;
  if tg_op in ('INSERT','UPDATE') then
    if tg_table_name='appointments' then
      v_new:=jsonb_build_object('status',new.status,'patient_id',new.patient_id,'therapist_id',new.therapist_id,
        'scheduled_start',new.scheduled_start,'scheduled_end',new.scheduled_end,'service_type',new.service_type,
        'visit_progress',new.visit_progress,'on_the_way_at',new.on_the_way_at,'started_at',new.started_at);
    else
      v_new:=jsonb_build_object('amount',new.amount,'payment_method',new.payment_method,'payment_date',new.payment_date,
        'status',new.status,'received_by',new.received_by,'refunded_at',new.refunded_at,'refunded_by',new.refunded_by,
        'refund_reason',new.refund_reason,'appointment_id',new.appointment_id,'transaction_reference',new.transaction_reference);
    end if;
  end if;
  v_workspace:=coalesce((case when tg_op<>'DELETE' then to_jsonb(new)->>'workspace_id' end)::uuid,
                        (case when tg_op<>'INSERT' then to_jsonb(old)->>'workspace_id' end)::uuid);
  v_id:=coalesce((case when tg_op<>'DELETE' then to_jsonb(new)->>'id' end)::uuid,
                 (case when tg_op<>'INSERT' then to_jsonb(old)->>'id' end)::uuid);
  if tg_op='INSERT' then
    v_action:=case when tg_table_name='payments' and new.status='completed' then 'payment_received'
      when tg_table_name='payments' then 'payment_created' else 'appointment_created' end;
  elsif tg_op='DELETE' then
    v_action:=case when tg_table_name='payments' then 'payment_deleted' else 'appointment_deleted' end;
  elsif tg_table_name='appointments' and old.status is distinct from new.status then
    v_action:='appointment_status_changed';
  elsif tg_table_name='payments' and old.status is distinct from new.status then
    v_action:=case when new.status='refunded' then 'payment_refunded' when new.status='void' then 'payment_voided' else 'payment_status_changed' end;
  elsif tg_table_name='appointments' and old.visit_progress is distinct from new.visit_progress then
    v_action:='appointment_visit_progress_changed';
  elsif tg_table_name='appointments' then v_action:='appointment_updated';
  else v_action:='payment_updated';
  end if;
  insert into public.workspace_audit_log(workspace_id,actor_user_id,entity_type,entity_id,action,before_data,after_data,reason)
  values(v_workspace,auth.uid(),tg_table_name,v_id,v_action,v_old,v_new,v_reason);
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$function$;