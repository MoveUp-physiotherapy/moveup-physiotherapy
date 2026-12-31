-- Starting point for the scratch database of the tests: the tables, rules and functions that were live on 24 December 2026,
-- before 20261224060000_clinic_roles.sql. Structure only, no records. It is a stand-in, not a full copy of the live database:
-- some checks and old policies are left out. Never run it on the live database.

do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role bypassrls; exception when duplicate_object then null; end $$;
create schema auth; create schema app_private; create schema storage;
grant usage on schema auth, app_private, public, storage to authenticated, anon, service_role;
create table auth.users(id uuid primary key, email text, encrypted_password text, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid $$;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now());
alter table storage.objects enable row level security; grant all on storage.objects to authenticated, service_role;
create table workspaces(id uuid primary key default gen_random_uuid(), owner_user_id uuid not null, name text not null, subscription_tier text not null default 'free', subscription_status text not null default 'active', created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table profiles(id uuid primary key references auth.users(id), full_name text not null, phone text, role text not null default 'patient', is_active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), greeting_name text, workspace_id uuid references workspaces,
  constraint profiles_role_check check (role in ('admin','physiotherapist','patient')), constraint profiles_workspace_required check (role = 'patient' or workspace_id is not null));
create function app_private.current_workspace_id() returns uuid language sql stable security definer set search_path to '' as $$
  select p.workspace_id from public.profiles p where p.id = (select auth.uid()) and p.is_active and p.role in ('admin','physiotherapist') limit 1 $$;
create function app_private.current_profile_role() returns text language sql stable security definer set search_path to '' as $$ select p.role from public.profiles p where p.id = (select auth.uid()) and p.is_active $$;
create table patients(id uuid primary key default gen_random_uuid(), user_id uuid unique references profiles, full_name text not null, date_of_birth date, phone text not null, email text, address text, emergency_contact text, assigned_therapist uuid references profiles, created_by uuid references profiles, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), referral_source text, referral_source_other text, referring_doctor text, default_session_fee numeric, workspace_id uuid not null default app_private.current_workspace_id() references workspaces);
create table patient_visit_schedules(id uuid primary key default gen_random_uuid(), patient_id uuid not null unique references patients, therapist_id uuid references profiles, weekdays smallint[] not null, visit_time time not null, duration_minutes integer not null default 60, service_type text not null, visit_address text not null, starts_on date not null, is_active boolean not null default true, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), workspace_id uuid not null default app_private.current_workspace_id());
create table appointments(id uuid primary key default gen_random_uuid(), patient_id uuid not null references patients, therapist_id uuid references profiles, scheduled_start timestamptz not null, scheduled_end timestamptz not null, visit_address text not null, service_type text not null, status text not null default 'requested' check (status in ('requested','confirmed','cancelled','completed','rescheduled','no_show')), cancellation_reason text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), workspace_id uuid not null default app_private.current_workspace_id(), visit_schedule_id uuid, status_reason text, visit_progress text not null default 'scheduled' check (visit_progress in ('scheduled','on_the_way','started','done')), on_the_way_at timestamptz, started_at timestamptz, visit_progress_updated_at timestamptz, check (scheduled_end > scheduled_start));
create table patient_packages(id uuid primary key default gen_random_uuid(), patient_id uuid not null references patients, package_name text not null, total_sessions integer not null, package_price numeric not null, purchased_at timestamptz not null default now(), valid_until date, status text not null default 'active', notes text, created_at timestamptz not null default now(), workspace_id uuid not null default app_private.current_workspace_id());
create table payments(id uuid primary key default gen_random_uuid(), patient_id uuid not null references patients, amount numeric not null check (amount > 0), payment_method text not null check (payment_method in ('cash','upi','bank_transfer','card','other')), payment_date timestamptz not null default now(), transaction_reference text, notes text, received_by uuid references profiles, status text not null default 'completed' check (status in ('completed','refunded','void')), created_at timestamptz not null default now(), workspace_id uuid not null default app_private.current_workspace_id(), refunded_at timestamptz, refunded_by uuid references auth.users, refund_reason text, appointment_id uuid references appointments on delete set null);
create table session_records(id uuid primary key default gen_random_uuid(), appointment_id uuid not null unique references appointments, patient_id uuid not null references patients, therapist_id uuid not null references profiles, subjective text, objective text, treatment_provided text, assessment text, plan_for_next_session text, patient_response text, session_date timestamptz not null default now(), created_at timestamptz not null default now(), session_charge numeric, patient_package_id uuid references patient_packages, billing_status text not null default 'unbilled' check (billing_status in ('unbilled','billed','package_covered','waived')), workspace_id uuid not null default app_private.current_workspace_id());
create table treatment_plans(id uuid primary key default gen_random_uuid(), patient_id uuid not null references patients, therapist_id uuid not null references profiles, assessment_id uuid, diagnosis text not null, treatment_goals text, interventions text, frequency text, duration_weeks integer, start_date date, review_date date, status text not null default 'active', created_at timestamptz not null default now(), workspace_id uuid not null default app_private.current_workspace_id());
create table clinic_settings(workspace_id uuid primary key references workspaces on delete cascade, clinic_name text not null default 'MoveUp Physiotherapy', logo_url text, primary_colour text not null default '#173f38', address text, phone text, registration_number text, currency_code text not null default 'INR', timezone text not null default 'Asia/Kolkata', working_hours jsonb not null default '{}', slot_length_minutes integer not null default 60, default_session_fee numeric not null default 0 check (default_session_fee >= 0), travel_buffer_minutes integer not null default 30, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table workspace_audit_log(id bigint generated always as identity primary key, workspace_id uuid not null, actor_user_id uuid, entity_type text not null, entity_id uuid, action text not null, before_data jsonb, after_data jsonb, reason text, created_at timestamptz not null default now());
create table notifications(id uuid primary key default gen_random_uuid(), user_id uuid not null, title text not null, message text not null, notification_type text default 'general', is_read boolean not null default false, created_at timestamptz not null default now(), workspace_id uuid not null default app_private.current_workspace_id());
create table patient_leave_days(id uuid primary key default gen_random_uuid(), patient_id uuid not null references patients, leave_date date not null, note text, created_by uuid not null, created_at timestamptz not null default now(), workspace_id uuid not null default app_private.current_workspace_id());
create table booking_requests(id uuid primary key default gen_random_uuid(), patient_name text not null, phone text not null, area text not null, service text not null, preferred_date date, notes text, status text not null default 'pending' check (status in ('pending','contacted','confirmed','cancelled')), whatsapp_consent boolean not null default false, created_at timestamptz not null default now(), workspace_id uuid not null default 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001');
set check_function_bodies = off;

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
  ) and current_user <> 'postgres' then
    raise exception 'Use the authorised visit progress workflow to update travel status' using errcode='42501';
  end if;
  return new;
end;
$function$;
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
create or replace function app_private.capture_payment_refund_metadata()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app_private
as $$
begin
  if new.status = 'refunded' and old.status is distinct from 'refunded' then
    new.refunded_at := coalesce(new.refunded_at, now());
    new.refunded_by := coalesce(new.refunded_by, auth.uid());
    new.refund_reason := coalesce(nullif(trim(new.refund_reason), ''), 'Reason not captured by the previous dashboard version');
    perform set_config('app.audit_reason', new.refund_reason, true);
  end if;
  return new;
end;
$$;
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

create trigger audit_appointments after insert or delete or update on appointments for each row execute function app_private.audit_financial_and_appointment_changes();
create trigger enforce_appointment_status_rules before update of status on appointments for each row execute function app_private.enforce_appointment_status_rules();
create trigger enforce_therapist_schedule before insert or update of therapist_id, scheduled_start, scheduled_end, status on appointments for each row execute function app_private.prevent_therapist_overlap();
create trigger enforce_visit_progress_changes before update of visit_progress, on_the_way_at, started_at, visit_progress_updated_at, status on appointments for each row execute function app_private.enforce_visit_progress_changes();
create trigger sync_appointment_visit_progress before update of status on appointments for each row execute function app_private.sync_appointment_visit_progress();
create trigger audit_payments after insert or delete or update on payments for each row execute function app_private.audit_financial_and_appointment_changes();
create trigger capture_payment_refund_metadata before update of status on payments for each row execute function app_private.capture_payment_refund_metadata();
create trigger prevent_future_session_record before insert on session_records for each row execute function app_private.prevent_future_session_record();
grant all on all tables in schema public to authenticated, service_role;
grant execute on all functions in schema public, app_private, auth to authenticated, service_role;
do $$ declare t text; begin
  foreach t in array array['appointments','payments','patients','patient_packages','patient_visit_schedules','patient_leave_days','notifications','booking_requests'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy w on %I for all to authenticated using (workspace_id = (select app_private.current_workspace_id())) with check (workspace_id = (select app_private.current_workspace_id()))', t);
  end loop;
  -- Live rule for clinical tables: an admin sees the clinic, a physiotherapist only assigned patients.
  foreach t in array array['session_records','treatment_plans'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy r on %1$I for select to authenticated using (workspace_id = (select app_private.current_workspace_id()) and (app_private.current_profile_role() = 'admin' or exists (select 1 from patients pt where pt.id = %1$I.patient_id and (pt.assigned_therapist = auth.uid() or exists (select 1 from appointments a where a.patient_id = pt.id and a.therapist_id = auth.uid() and a.status <> 'cancelled')))))$p$, t);
    execute format($p$create policy i on %1$I for insert to authenticated with check (workspace_id = (select app_private.current_workspace_id()) and (app_private.current_profile_role() = 'admin' or therapist_id = auth.uid()))$p$, t);
    execute format($p$create policy u on %1$I for update to authenticated using (workspace_id = (select app_private.current_workspace_id()) and (app_private.current_profile_role() = 'admin' or therapist_id = auth.uid()))$p$, t);
  end loop;
end $$;
-- The public booking form of that time. 20261225050000_close_public_booking.sql removes it.
create policy booking_requests_public_insert_moveup on booking_requests for insert to anon with check (workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001');
alter table clinic_settings enable row level security;
create policy r on clinic_settings for select to authenticated using (workspace_id = app_private.current_workspace_id());
create policy a on clinic_settings for update to authenticated using (workspace_id = app_private.current_workspace_id() and app_private.current_profile_role() = 'admin');
alter table profiles enable row level security;
create policy r on profiles for select to authenticated using (workspace_id = (select app_private.current_workspace_id()));
create policy u on profiles for update to authenticated using (app_private.current_profile_role() = 'admin' and workspace_id = app_private.current_workspace_id());
alter table workspaces enable row level security;
create policy r on workspaces for select to authenticated using (id = (select app_private.current_workspace_id()));
alter table workspace_audit_log enable row level security;
create policy r on workspace_audit_log for select to authenticated using (workspace_id = app_private.current_workspace_id());

create table clinical_assessments(id uuid primary key default gen_random_uuid(), patient_id uuid not null references patients, therapist_id uuid not null references profiles, assessment_date timestamptz not null default now(), presenting_complaint text, history_of_present_condition text, medical_history text, pain_score numeric(3,1), objective_findings text, clinical_impression text, goals text, created_at timestamptz not null default now(), workspace_id uuid not null default app_private.current_workspace_id() references workspaces);
alter table clinical_assessments enable row level security;
alter table treatment_plans add foreign key (assessment_id) references clinical_assessments(id);
create policy r on clinical_assessments for all to authenticated using (workspace_id = app_private.current_workspace_id());
create or replace function app_private.validate_clinical_reference_links() returns trigger language plpgsql set search_path='' as $$ begin
 if new.assessment_id is not null and not exists (select 1 from public.clinical_assessments ca where ca.id=new.assessment_id and ca.patient_id=new.patient_id and ca.workspace_id=new.workspace_id) then raise exception 'The linked assessment must belong to this patient and workspace' using errcode='23514'; end if; return new; end $$;
create trigger validate_treatment_plan_assessment_link before insert or update of assessment_id, patient_id, workspace_id on treatment_plans for each row execute function app_private.validate_clinical_reference_links();
insert into storage.buckets(id,name,public) values ('clinical-files','clinical-files',false);
grant all on clinical_assessments to authenticated, service_role;
create unique index appointments_visit_schedule_start_unique on appointments (visit_schedule_id, scheduled_start);

-- Tables without a screen, and the wide rights that live had before 20261230100000_records_that_stay.sql.
create table if not exists clinical_outcome_measures(id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces, patient_id uuid not null references patients on delete cascade,
  therapist_id uuid not null references profiles, assessment_id uuid references clinical_assessments on delete set null, session_record_id uuid references session_records on delete set null, measured_at timestamptz not null default now(),
  measure_name text not null, body_region text, laterality text, unit text, value_numeric numeric, value_text text, reference_value numeric, notes text, created_at timestamptz not null default now(),
  constraint outcome_measure_has_value check (value_numeric is not null or nullif(trim(value_text), '') is not null), constraint outcome_measure_name_nonempty check (length(trim(measure_name)) between 1 and 120));
create table if not exists patient_consents(id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces, patient_id uuid not null references patients on delete cascade);
create table if not exists payment_allocations(id uuid primary key default gen_random_uuid(), workspace_id uuid not null references workspaces, payment_id uuid not null references payments, session_record_id uuid not null references session_records);
create table if not exists subscription_plans(id uuid primary key default gen_random_uuid(), name text);
alter table clinical_outcome_measures enable row level security;
alter table patient_consents enable row level security;
alter table payment_allocations enable row level security;
alter table subscription_plans enable row level security;
grant all on clinical_outcome_measures, patient_consents, payment_allocations, subscription_plans to authenticated, service_role;
grant select, insert, update, delete on clinic_settings, clinical_outcome_measures, patient_consents, patient_visit_schedules, workspace_audit_log, workspaces to anon;
grant insert on booking_requests to anon;
grant select on subscription_plans to anon;
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
-- On live since before the roles and never called by the app. Only its rights matter here.
create function public.undo_appointment_completion(p_appointment_id uuid, p_session_record_id uuid, p_previous_status text) returns appointments language sql as $$ select null::appointments $$;
