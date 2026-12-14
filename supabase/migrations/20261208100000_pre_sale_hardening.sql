-- MoveUp pre-sale hardening: additive, workspace-scoped safeguards.
-- Existing appointment rows are deliberately not modified: legacy overlaps are preserved for review.

create extension if not exists btree_gist;

alter table public.payments
  add column if not exists refunded_at timestamptz,
  add column if not exists refunded_by uuid references auth.users(id),
  add column if not exists refund_reason text;

create table if not exists public.clinic_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  clinic_name text not null default 'MoveUp Physiotherapy',
  logo_url text,
  primary_colour text not null default '#173f38',
  address text,
  phone text,
  registration_number text,
  currency_code text not null default 'INR',
  timezone text not null default 'Asia/Kolkata',
  working_hours jsonb not null default '{}'::jsonb,
  slot_length_minutes integer not null default 60 check (slot_length_minutes between 15 and 240),
  default_session_fee numeric(12,2) not null default 0 check (default_session_fee >= 0),
  travel_buffer_minutes integer not null default 30 check (travel_buffer_minutes between 0 and 240),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.clinic_settings(workspace_id, clinic_name)
select id, name from public.workspaces
on conflict (workspace_id) do nothing;

alter table public.clinic_settings enable row level security;
drop policy if exists "workspace members can read clinic settings" on public.clinic_settings;
create policy "workspace members can read clinic settings"
on public.clinic_settings for select to authenticated
using (workspace_id = app_private.current_workspace_id());
drop policy if exists "workspace admins can manage clinic settings" on public.clinic_settings;
create policy "workspace admins can manage clinic settings"
on public.clinic_settings for all to authenticated
using (
  workspace_id = app_private.current_workspace_id()
  and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and p.is_active)
)
with check (
  workspace_id = app_private.current_workspace_id()
  and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and p.is_active)
);

create table if not exists public.workspace_audit_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_user_id uuid references auth.users(id),
  entity_type text not null,
  entity_id uuid,
  action text not null,
  before_data jsonb,
  after_data jsonb,
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists workspace_audit_log_workspace_created_idx
  on public.workspace_audit_log(workspace_id, created_at desc);
alter table public.workspace_audit_log enable row level security;
drop policy if exists "workspace admins can read audit log" on public.workspace_audit_log;
create policy "workspace admins can read audit log"
on public.workspace_audit_log for select to authenticated
using (
  workspace_id = app_private.current_workspace_id()
  and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and p.is_active)
);

create or replace function app_private.audit_financial_and_appointment_changes()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app_private
as $$
declare
  v_workspace uuid;
  v_action text;
  v_reason text;
  v_old jsonb;
  v_new jsonb;
begin
  if tg_op in ('UPDATE','DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_new := to_jsonb(new); end if;
  v_workspace := coalesce((v_new->>'workspace_id')::uuid, (v_old->>'workspace_id')::uuid);
  v_action := case when tg_op = 'INSERT' then 'created' when tg_op = 'DELETE' then 'deleted' else 'updated' end;
  v_reason := nullif(current_setting('app.audit_reason', true), '');
  insert into public.workspace_audit_log(
    workspace_id, actor_user_id, entity_type, entity_id, action,
    before_data, after_data, reason
  ) values (
    v_workspace, auth.uid(), tg_table_name,
    coalesce((v_new->>'id')::uuid, (v_old->>'id')::uuid), v_action,
    v_old, v_new, v_reason
  );
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists audit_appointments on public.appointments;
create trigger audit_appointments
after insert or update or delete on public.appointments
for each row execute function app_private.audit_financial_and_appointment_changes();

drop trigger if exists audit_payments on public.payments;
create trigger audit_payments
after insert or update or delete on public.payments
for each row execute function app_private.audit_financial_and_appointment_changes();

create or replace function app_private.prevent_therapist_overlap()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app_private
as $$
declare
  v_buffer integer := 0;
  v_conflict public.appointments%rowtype;
  v_override_reason text;
begin
  if new.status = 'cancelled' or new.therapist_id is null then
    return new;
  end if;

  select coalesce(cs.travel_buffer_minutes, 30) into v_buffer
  from public.clinic_settings cs
  where cs.workspace_id = new.workspace_id;
  v_buffer := coalesce(v_buffer, 30);

  select a.* into v_conflict
  from public.appointments a
  where a.workspace_id = new.workspace_id
    and a.therapist_id = new.therapist_id
    and a.id is distinct from new.id
    and a.status <> 'cancelled'
    and new.scheduled_start < a.scheduled_end + make_interval(mins => v_buffer)
    and new.scheduled_end > a.scheduled_start - make_interval(mins => v_buffer)
  order by a.scheduled_start
  limit 1;

  if found then
    v_override_reason := nullif(current_setting('app.allow_appointment_overlap_reason', true), '');
    if v_override_reason is null then
      raise exception using
        errcode = '23P01',
        message = 'THERAPIST_TIME_CONFLICT',
        detail = format('Conflicts with appointment %s. Travel buffer: %s minutes.', v_conflict.id, v_buffer);
    end if;
    insert into public.workspace_audit_log(
      workspace_id, actor_user_id, entity_type, entity_id, action, after_data, reason
    ) values (
      new.workspace_id, auth.uid(), 'appointments', new.id,
      'overlap_override', jsonb_build_object('conflicting_appointment_id', v_conflict.id), v_override_reason
    );
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_therapist_schedule on public.appointments;
create trigger enforce_therapist_schedule
before insert or update of therapist_id, scheduled_start, scheduled_end, status
on public.appointments
for each row execute function app_private.prevent_therapist_overlap();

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
security definer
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
  if p_scheduled_end <= p_scheduled_start then
    raise exception 'Appointment end must be after start' using errcode = '22007';
  end if;
  if p_override_reason is not null and (v_role <> 'admin' or length(trim(p_override_reason)) < 5) then
    raise exception 'Only an admin can override a conflict, with a reason of at least 5 characters' using errcode = '42501';
  end if;

  perform set_config('app.allow_appointment_overlap_reason', coalesce(nullif(trim(p_override_reason),''), ''), true);
  perform set_config('app.audit_reason', coalesce(nullif(trim(p_override_reason),''), ''), true);

  if p_appointment_id is null then
    insert into public.appointments(
      patient_id, therapist_id, scheduled_start, scheduled_end,
      visit_address, service_type, status, workspace_id
    ) values (
      p_patient_id, p_therapist_id, p_scheduled_start, p_scheduled_end,
      trim(p_visit_address), trim(p_service_type), p_status, v_workspace
    ) returning * into v_row;
  else
    update public.appointments
    set patient_id = p_patient_id,
        therapist_id = p_therapist_id,
        scheduled_start = p_scheduled_start,
        scheduled_end = p_scheduled_end,
        visit_address = trim(p_visit_address),
        service_type = trim(p_service_type),
        updated_at = now()
    where id = p_appointment_id and workspace_id = v_workspace
    returning * into v_row;
    if not found then raise exception 'Appointment not found' using errcode = 'P0002'; end if;
  end if;
  return v_row;
end;
$$;

revoke all on function public.save_appointment(uuid,uuid,uuid,timestamptz,timestamptz,text,text,text,text) from public, anon;
grant execute on function public.save_appointment(uuid,uuid,uuid,timestamptz,timestamptz,text,text,text,text) to authenticated;

create or replace function public.set_payment_refund(
  p_payment_id uuid,
  p_refund_reason text
)
returns public.payments
language plpgsql
security definer
set search_path = pg_catalog, public, app_private
as $$
declare
  v_user uuid := auth.uid();
  v_workspace uuid := app_private.current_workspace_id();
  v_row public.payments%rowtype;
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = v_user and p.workspace_id = v_workspace and p.role = 'admin' and p.is_active
  ) then
    raise exception 'Only an active workspace admin can issue a refund' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_refund_reason,''))) < 5 then
    raise exception 'Enter a refund reason (at least 5 characters)' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', trim(p_refund_reason), true);
  update public.payments
  set status='refunded', refunded_at=now(), refunded_by=v_user,
      refund_reason=trim(p_refund_reason)
  where id=p_payment_id and workspace_id=v_workspace and status='completed'
  returning * into v_row;
  if not found then raise exception 'Payment not found or is not refundable' using errcode = 'P0002'; end if;
  return v_row;
end;
$$;
revoke all on function public.set_payment_refund(uuid,text) from public, anon;
grant execute on function public.set_payment_refund(uuid,text) to authenticated;
