-- Records that cannot be lost.
--   1. The owner completes a visit in one step: the session and the visit are saved together, or neither is.
--   2. The owner can undo a completion with a reason. The removed session stays, complete, in the audit log.
--   3. The app can no longer delete payments, sessions, visits, patients and other records, or write in the audit log.
--      A saved payment keeps its amount, patient, method and date. A mistake is corrected with void or refund.
--   4. A visitor without a login has no right on any table, except to read the list of subscription plans.
--
-- No stored record is changed. The app version before this one keeps working: it only loses rights that it never used.
-- To undo: drop the four new functions, their two public wrappers and the two new triggers, then grant the rights in
-- section 3 and 4 again. The change in audit_financial_and_appointment_changes can stay.

-- ---------------------------------------------------------------------------
-- 1. Complete a visit in one step
-- ---------------------------------------------------------------------------

create function app_private.owner_complete_visit(p_appointment_id uuid, p_charge numeric, p_billing_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_visit public.appointments%rowtype;
  v_old public.session_records%rowtype;
begin
  if p_billing_status is null or p_billing_status not in ('billed', 'waived') then raise exception 'Choose charged or no charge.' using errcode = '22023'; end if;
  if p_billing_status = 'billed' and p_charge is null or p_charge < 0 or p_charge > 1000000 then raise exception 'Enter the charge, 0 or more.' using errcode = '22023'; end if;
  select * into v_visit from public.appointments a where a.id = p_appointment_id and a.workspace_id = v_workspace for update;
  if not found then raise exception 'This visit was not found.' using errcode = 'P0002'; end if;
  if v_visit.status = 'completed' then raise exception 'This visit is already marked completed.' using errcode = '22023'; end if;
  if v_visit.status not in ('requested', 'confirmed') then raise exception 'This visit is already closed.' using errcode = '22023'; end if;
  if v_visit.scheduled_start > now() then raise exception 'APPOINTMENT_NOT_STARTED: This visit has not started yet.' using errcode = '22023'; end if;

  -- A session can exist already when an older version of the app saved only the first half.
  select * into v_old from public.session_records s where s.appointment_id = v_visit.id for update;
  if found then
    update public.session_records set session_charge = p_charge, billing_status = p_billing_status where id = v_old.id;
    insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data, after_data, reason)
    values (v_workspace, auth.uid(), 'session_record', v_old.id, 'session_charge_changed',
      jsonb_build_object('session_charge', v_old.session_charge, 'billing_status', v_old.billing_status),
      jsonb_build_object('session_charge', p_charge, 'billing_status', p_billing_status), 'The visit was still open');
  else
    insert into public.session_records (workspace_id, appointment_id, patient_id, therapist_id, session_date, session_charge, billing_status)
    values (v_workspace, v_visit.id, v_visit.patient_id, coalesce(v_visit.therapist_id, auth.uid()), v_visit.scheduled_start, p_charge, p_billing_status);
  end if;
  update public.appointments set status = 'completed', updated_at = now() where id = v_visit.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Undo a completion. Payments of the patient are not touched.
-- ---------------------------------------------------------------------------

create function app_private.owner_undo_completion(p_appointment_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_status text;
begin
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Write a reason of at least 5 characters.' using errcode = '22023'; end if;
  select a.status into v_status from public.appointments a where a.id = p_appointment_id and a.workspace_id = v_workspace for update;
  if not found then raise exception 'This visit was not found.' using errcode = 'P0002'; end if;
  if v_status <> 'completed' then raise exception 'This visit is not completed.' using errcode = '22023'; end if;
  perform set_config('app.audit_reason', trim(p_reason), true);
  delete from public.session_records s where s.appointment_id = p_appointment_id and s.workspace_id = v_workspace;
  update public.appointments set status = 'confirmed', updated_at = now() where id = p_appointment_id;
  perform set_config('app.audit_reason', '', true);
end;
$$;

-- Whoever removes a session, and in whatever way, the full session goes to the audit log first.
create function app_private.keep_removed_session()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data, reason)
  values (old.workspace_id, auth.uid(), 'session_record', old.id, 'session_removed', to_jsonb(old), nullif(current_setting('app.audit_reason', true), ''));
  return old;
end;
$$;
create trigger keep_removed_session before delete on public.session_records
  for each row execute function app_private.keep_removed_session();

-- ---------------------------------------------------------------------------
-- 3. Payments stay as they were saved
-- ---------------------------------------------------------------------------

create function app_private.keep_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.amount, new.patient_id, new.workspace_id, new.payment_method, new.payment_date, new.created_at)
     is distinct from (old.amount, old.patient_id, old.workspace_id, old.payment_method, old.payment_date, old.created_at) then
    raise exception 'A saved payment cannot be changed. Mark it void and enter it again.' using errcode = '22023';
  end if;
  if old.status <> 'completed' and new.status is distinct from old.status then
    raise exception 'This payment is already refunded or void.' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger keep_payment before update on public.payments
  for each row execute function app_private.keep_payment();

-- A change of a payment without a change of its status always failed here, because a payment has no visit_progress.
-- Only the part that chooses v_action for an update is different from before.
create or replace function app_private.audit_financial_and_appointment_changes()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'app_private'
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
        'service_type',old.service_type,'visit_progress',old.visit_progress,
        'on_the_way_at',old.on_the_way_at,'started_at',old.started_at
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
        'service_type',new.service_type,'visit_progress',new.visit_progress,
        'on_the_way_at',new.on_the_way_at,'started_at',new.started_at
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
  v_workspace := coalesce(
    (case when tg_op <> 'DELETE' then to_jsonb(new)->>'workspace_id' end)::uuid,
    (case when tg_op <> 'INSERT' then to_jsonb(old)->>'workspace_id' end)::uuid
  );
  v_id := coalesce(
    (case when tg_op <> 'DELETE' then to_jsonb(new)->>'id' end)::uuid,
    (case when tg_op <> 'INSERT' then to_jsonb(old)->>'id' end)::uuid
  );
  if tg_op = 'INSERT' then
    v_action := case when tg_table_name='payments' and new.status='completed' then 'payment_received'
                     when tg_table_name='payments' then 'payment_created' else 'appointment_created' end;
  elsif tg_op = 'DELETE' then
    v_action := case when tg_table_name='payments' then 'payment_deleted' else 'appointment_deleted' end;
  elsif tg_table_name='appointments' then
    if old.status is distinct from new.status then v_action := 'appointment_status_changed';
    elsif old.visit_progress is distinct from new.visit_progress then v_action := 'appointment_visit_progress_changed';
    else v_action := 'appointment_updated'; end if;
  elsif old.status is distinct from new.status then
    v_action := case when new.status='refunded' then 'payment_refunded'
                     when new.status='void' then 'payment_voided'
                     else 'payment_status_changed' end;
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

-- The app deletes only leave days. Everything else is cancelled, stopped, voided or refunded.
revoke delete on public.appointments, public.booking_requests, public.clinic_settings, public.clinical_assessments,
  public.clinical_outcome_measures, public.patient_consents, public.patient_packages, public.patient_visit_schedules,
  public.patients, public.payment_allocations, public.payments, public.profiles, public.session_records,
  public.treatment_plans from authenticated;
-- A charge is changed with set_session_charge, which asks for the reason.
revoke update on public.session_records from authenticated;
revoke insert, update, delete on public.workspace_audit_log, public.workspaces from authenticated;

-- ---------------------------------------------------------------------------
-- 4. Rights that nobody uses
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
grant select on public.subscription_plans to anon;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;

-- Not used by the app. owner_undo_completion replaces the first one.
revoke all on function public.undo_appointment_completion(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.set_payment_void(uuid, text) from public, anon;

-- What the app can call
create function public.owner_complete_visit(p_appointment_id uuid, p_charge numeric, p_billing_status text) returns void language sql set search_path = '' as $$
  select app_private.owner_complete_visit(p_appointment_id, p_charge, p_billing_status) $$;
create function public.owner_undo_completion(p_appointment_id uuid, p_reason text) returns void language sql set search_path = '' as $$
  select app_private.owner_undo_completion(p_appointment_id, p_reason) $$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_private', 'public') and p.proname in ('owner_complete_visit', 'owner_undo_completion', 'keep_removed_session', 'keep_payment')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname like 'owner%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end;
$$;
