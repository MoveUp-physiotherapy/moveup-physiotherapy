-- MoveUp CRM expansion: packages, invoices, exercise prescriptions, staff permissions and provider payouts.
-- This migration is committed for review; it is not applied to the production database.

-- Granular workspace capabilities. Admin status remains authoritative and cannot be granted through this table.
create table if not exists public.staff_permissions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  permissions jsonb not null default '{}'::jsonb check (jsonb_typeof(permissions)='object'),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique(workspace_id,user_id)
);
alter table public.staff_permissions enable row level security;
drop policy if exists staff_permissions_read on public.staff_permissions;
drop policy if exists staff_permissions_admin_write on public.staff_permissions;
create policy staff_permissions_read on public.staff_permissions for select to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (user_id=(select auth.uid()) or exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=staff_permissions.workspace_id)));
create policy staff_permissions_admin_write on public.staff_permissions for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=staff_permissions.workspace_id))
with check (workspace_id=(select app_private.current_workspace_id()) and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=staff_permissions.workspace_id));
grant select,insert,update,delete on public.staff_permissions to authenticated;

create or replace function app_private.current_staff_can(permission_name text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select (sp.permissions ->> permission_name)::boolean
    from public.staff_permissions sp
    join public.profiles p on p.id=sp.user_id
    where sp.user_id=(select auth.uid())
      and sp.workspace_id=(select app_private.current_workspace_id())
      and p.workspace_id=sp.workspace_id
      and p.role='physiotherapist'
      and p.is_active
  ), false);
$$;
revoke all on function app_private.current_staff_can(text) from public, anon;
grant execute on function app_private.current_staff_can(text) to authenticated;

insert into public.staff_permissions(workspace_id,user_id,permissions)
select p.workspace_id,p.id,
  case when p.role='admin' then
    '{"manage_patients":true,"manage_appointments":true,"manage_billing":true,"manage_clinical":true,"manage_exercises":true,"view_reports":true,"manage_staff":true,"manage_finance":true}'::jsonb
  else
    '{"manage_patients":true,"manage_appointments":true,"manage_billing":true,"manage_clinical":true,"manage_exercises":true,"view_reports":false,"manage_staff":false,"manage_finance":false}'::jsonb
  end
from public.profiles p
where p.workspace_id is not null and p.role in ('admin','physiotherapist')
on conflict(workspace_id,user_id) do nothing;

-- Package accounting: session usage is maintained transactionally by triggers.
alter table public.patient_packages
  add column if not exists sessions_used integer not null default 0;
update public.patient_packages pp
set sessions_used = (
  select count(*)::integer from public.session_records sr
  where sr.patient_package_id=pp.id and sr.workspace_id=pp.workspace_id
);
create index if not exists patient_packages_patient_status_idx
  on public.patient_packages(workspace_id,patient_id,status,purchased_at);

create or replace function app_private.consume_package_for_session()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  selected_package public.patient_packages%rowtype;
begin
  if new.patient_package_id is null then
    if not (app_private.current_staff_can('manage_billing') or exists(
      select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active
    )) then
      return new;
    end if;
    select * into selected_package
    from public.patient_packages pp
    where pp.workspace_id=new.workspace_id
      and pp.patient_id=new.patient_id
      and pp.status='active'
      and pp.sessions_used < pp.total_sessions
      and (pp.valid_until is null or pp.valid_until >= current_date)
    order by pp.purchased_at asc, pp.created_at asc
    limit 1
    for update skip locked;
    if found then new.patient_package_id := selected_package.id; end if;
  end if;

  if new.patient_package_id is not null then
    update public.patient_packages
    set sessions_used=sessions_used+1,
        status=case when sessions_used+1 >= total_sessions then 'completed' else status end
    where id=new.patient_package_id
      and workspace_id=new.workspace_id
      and patient_id=new.patient_id
      and status='active'
      and sessions_used < total_sessions
      and (valid_until is null or valid_until >= current_date);
    if not found then
      raise exception 'Selected patient package is expired, exhausted, inactive or does not belong to this patient.';
    end if;
    new.session_charge := 0;
    new.billing_status := 'package_covered';
  end if;
  return new;
end;
$$;
revoke all on function app_private.consume_package_for_session() from public, anon;
grant execute on function app_private.consume_package_for_session() to authenticated;

create or replace function app_private.restore_package_session_on_delete()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.patient_package_id is not null then
    update public.patient_packages
    set sessions_used=greatest(0,sessions_used-1),
        status=case when status='completed' and sessions_used-1 < total_sessions then 'active' else status end
    where id=old.patient_package_id and workspace_id=old.workspace_id;
  end if;
  return old;
end;
$$;
revoke all on function app_private.restore_package_session_on_delete() from public, anon;
grant execute on function app_private.restore_package_session_on_delete() to authenticated;

drop trigger if exists session_records_consume_package on public.session_records;
create trigger session_records_consume_package
before insert on public.session_records
for each row execute function app_private.consume_package_for_session();
drop trigger if exists session_records_restore_package on public.session_records;
create trigger session_records_restore_package
after delete on public.session_records
for each row execute function app_private.restore_package_session_on_delete();

-- Invoice records retain the exact line items and tax inputs used when issued.
create table if not exists public.invoice_records (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete restrict,
  invoice_number text not null,
  invoice_date date not null default current_date,
  due_date date,
  status text not null default 'draft' check (status in ('draft','issued','paid','void')),
  line_items jsonb not null check (jsonb_typeof(line_items)='array'),
  subtotal numeric(12,2) not null check (subtotal >= 0),
  tax_rate numeric(5,2) not null default 0 check (tax_rate >= 0 and tax_rate <= 100),
  tax_amount numeric(12,2) not null default 0 check (tax_amount >= 0),
  total numeric(12,2) not null check (total >= 0),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,invoice_number)
);
create index if not exists invoice_records_workspace_date_idx on public.invoice_records(workspace_id,invoice_date desc);
alter table public.invoice_records enable row level security;
drop policy if exists invoice_records_access on public.invoice_records;
create policy invoice_records_access on public.invoice_records for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.patients pt where pt.id=invoice_records.patient_id and pt.workspace_id=invoice_records.workspace_id)
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=invoice_records.workspace_id) or app_private.current_staff_can('manage_billing'))
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.patients pt where pt.id=invoice_records.patient_id and pt.workspace_id=invoice_records.workspace_id)
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=invoice_records.workspace_id) or app_private.current_staff_can('manage_billing'))
);
grant select,insert,update,delete on public.invoice_records to authenticated;
drop policy if exists invoice_records_reports_read on public.invoice_records;
create policy invoice_records_reports_read on public.invoice_records for select to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and exists(select 1 from public.patients pt where pt.id=invoice_records.patient_id and pt.workspace_id=invoice_records.workspace_id) and (app_private.current_staff_can('view_reports') and app_private.current_staff_can('manage_patients') and app_private.current_staff_can('manage_appointments') and app_private.current_staff_can('manage_clinical') and app_private.current_staff_can('manage_billing')));

-- Link actual collections to issued invoices so paid status and cashbook reconcile.
alter table public.payments
  add column if not exists invoice_id uuid references public.invoice_records(id) on delete set null;
create index if not exists payments_invoice_id_idx on public.payments(invoice_id) where invoice_id is not null;

create or replace function app_private.record_invoice_payment(
  p_invoice_id uuid,
  p_payment_method text,
  p_reference text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_invoice public.invoice_records%rowtype;
  v_payment_id uuid;
begin
  if p_payment_method not in ('cash','upi','bank_transfer','card','other') then
    raise exception 'Unsupported payment method.';
  end if;

  select * into v_invoice
  from public.invoice_records i
  where i.id=p_invoice_id
    and i.workspace_id=(select app_private.current_workspace_id())
  for update;

  if not found then
    raise exception 'Invoice not found or access denied.';
  end if;
  if v_invoice.status <> 'issued' then
    raise exception 'Only issued invoices can be settled.';
  end if;
  if v_invoice.total <= 0 then
    raise exception 'Invoice total must be greater than zero before recording payment.';
  end if;

  insert into public.payments(
    workspace_id,patient_id,invoice_id,amount,payment_method,payment_date,
    transaction_reference,notes,received_by,status
  ) values (
    v_invoice.workspace_id,v_invoice.patient_id,v_invoice.id,v_invoice.total,
    p_payment_method,now(),nullif(trim(p_reference),''),'Payment against invoice '||v_invoice.invoice_number,
    (select auth.uid()),'completed'
  ) returning id into v_payment_id;

  update public.invoice_records
  set status='paid',updated_at=now()
  where id=v_invoice.id and workspace_id=v_invoice.workspace_id;

  return v_payment_id;
end;
$$;
grant execute on function app_private.record_invoice_payment(uuid,text,text) to authenticated;

-- Exercise library and patient-specific home exercise prescriptions.
create table if not exists public.exercise_library (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  exercise_name text not null check (char_length(trim(exercise_name)) between 1 and 160),
  category text,
  body_region text,
  equipment text,
  setup_instructions text,
  exercise_instructions text not null,
  dosage_guidance text,
  precautions text,
  demonstration_url text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists exercise_library_workspace_name_idx on public.exercise_library(workspace_id,exercise_name);
alter table public.exercise_library enable row level security;
drop policy if exists exercise_library_read on public.exercise_library;
drop policy if exists exercise_library_write on public.exercise_library;
create policy exercise_library_read on public.exercise_library for select to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=exercise_library.workspace_id) or app_private.current_staff_can('manage_exercises')));
create policy exercise_library_write on public.exercise_library for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=exercise_library.workspace_id) or app_private.current_staff_can('manage_exercises')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=exercise_library.workspace_id) or app_private.current_staff_can('manage_exercises')));
grant select,insert,update,delete on public.exercise_library to authenticated;

create table if not exists public.exercise_prescriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  therapist_id uuid not null references public.profiles(id) on delete restrict,
  title text not null check (char_length(trim(title)) between 1 and 180),
  exercise_items jsonb not null check (jsonb_typeof(exercise_items)='array'),
  frequency text,
  start_date date not null default current_date,
  review_date date,
  status text not null default 'active' check (status in ('active','completed','discontinued')),
  patient_instructions text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists exercise_prescriptions_patient_date_idx on public.exercise_prescriptions(workspace_id,patient_id,start_date desc);
alter table public.exercise_prescriptions enable row level security;
drop policy if exists exercise_prescriptions_read on public.exercise_prescriptions;
drop policy if exists exercise_prescriptions_write on public.exercise_prescriptions;
create policy exercise_prescriptions_read on public.exercise_prescriptions for select to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.patients pt where pt.id=exercise_prescriptions.patient_id and pt.workspace_id=exercise_prescriptions.workspace_id)
 and exists(select 1 from public.profiles t where t.id=exercise_prescriptions.therapist_id and t.workspace_id=exercise_prescriptions.workspace_id and t.role in ('admin','physiotherapist') and t.is_active)
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=exercise_prescriptions.workspace_id)
 or (app_private.current_staff_can('manage_exercises') and exists(select 1 from public.profiles p join public.patients pt on pt.workspace_id=p.workspace_id where p.id=(select auth.uid()) and p.role='physiotherapist' and p.is_active and p.workspace_id=exercise_prescriptions.workspace_id and pt.id=exercise_prescriptions.patient_id and (pt.assigned_therapist=p.id or exists(select 1 from public.appointments a where a.patient_id=pt.id and a.workspace_id=p.workspace_id and a.therapist_id=p.id and a.status<>'cancelled'))))
);
create policy exercise_prescriptions_write on public.exercise_prescriptions for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.patients pt where pt.id=exercise_prescriptions.patient_id and pt.workspace_id=exercise_prescriptions.workspace_id)
 and exists(select 1 from public.profiles t where t.id=exercise_prescriptions.therapist_id and t.workspace_id=exercise_prescriptions.workspace_id and t.role in ('admin','physiotherapist') and t.is_active)
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=exercise_prescriptions.workspace_id)
 or (therapist_id=(select auth.uid()) and app_private.current_staff_can('manage_exercises') and exists(select 1 from public.profiles p join public.patients pt on pt.workspace_id=p.workspace_id where p.id=(select auth.uid()) and p.role='physiotherapist' and p.is_active and p.workspace_id=exercise_prescriptions.workspace_id and pt.id=exercise_prescriptions.patient_id and (pt.assigned_therapist=p.id or exists(select 1 from public.appointments a where a.patient_id=pt.id and a.workspace_id=p.workspace_id and a.therapist_id=p.id and a.status<>'cancelled'))))
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.patients pt where pt.id=exercise_prescriptions.patient_id and pt.workspace_id=exercise_prescriptions.workspace_id)
 and exists(select 1 from public.profiles t where t.id=exercise_prescriptions.therapist_id and t.workspace_id=exercise_prescriptions.workspace_id and t.role in ('admin','physiotherapist') and t.is_active)
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=exercise_prescriptions.workspace_id)
 or (therapist_id=(select auth.uid()) and app_private.current_staff_can('manage_exercises') and exists(select 1 from public.profiles p join public.patients pt on pt.workspace_id=p.workspace_id where p.id=(select auth.uid()) and p.role='physiotherapist' and p.is_active and p.workspace_id=exercise_prescriptions.workspace_id and pt.id=exercise_prescriptions.patient_id and (pt.assigned_therapist=p.id or exists(select 1 from public.appointments a where a.patient_id=pt.id and a.workspace_id=p.workspace_id and a.therapist_id=p.id and a.status<>'cancelled'))))
);
grant select,insert,update,delete on public.exercise_prescriptions to authenticated;

-- Provider compensation / payout ledger. A completed visit can be linked only once.
create table if not exists public.provider_payouts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider_profile_id uuid references public.profiles(id) on delete set null,
  provider_name text not null check (char_length(trim(provider_name)) between 1 and 160),
  session_record_id uuid references public.session_records(id) on delete set null,
  payout_date date not null default current_date,
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','paid','void')),
  payment_method text check (payment_method in ('cash','upi','bank_transfer','card','other')),
  transaction_reference text,
  paid_at timestamptz,
  paid_by uuid references auth.users(id) on delete set null,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists provider_payouts_session_unique on public.provider_payouts(workspace_id,session_record_id) where session_record_id is not null;
create index if not exists provider_payouts_workspace_date_idx on public.provider_payouts(workspace_id,payout_date desc);
alter table public.provider_payouts enable row level security;
drop policy if exists provider_payouts_admin_all on public.provider_payouts;
create policy provider_payouts_admin_all on public.provider_payouts for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and (provider_profile_id is null or exists(select 1 from public.profiles pp where pp.id=provider_payouts.provider_profile_id and pp.workspace_id=provider_payouts.workspace_id and pp.role in ('admin','physiotherapist')))
 and (session_record_id is null or exists(select 1 from public.session_records sr where sr.id=provider_payouts.session_record_id and sr.workspace_id=provider_payouts.workspace_id))
 and (provider_profile_id is null or session_record_id is null or exists(select 1 from public.session_records sr where sr.id=provider_payouts.session_record_id and sr.therapist_id=provider_payouts.provider_profile_id))
 and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=provider_payouts.workspace_id)
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and (provider_profile_id is null or exists(select 1 from public.profiles pp where pp.id=provider_payouts.provider_profile_id and pp.workspace_id=provider_payouts.workspace_id and pp.role in ('admin','physiotherapist')))
 and (session_record_id is null or exists(select 1 from public.session_records sr where sr.id=provider_payouts.session_record_id and sr.workspace_id=provider_payouts.workspace_id))
 and (provider_profile_id is null or session_record_id is null or exists(select 1 from public.session_records sr where sr.id=provider_payouts.session_record_id and sr.therapist_id=provider_payouts.provider_profile_id))
 and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=provider_payouts.workspace_id)
);
grant select,insert,update,delete on public.provider_payouts to authenticated;
drop policy if exists provider_payouts_reports_read on public.provider_payouts;
create policy provider_payouts_reports_read on public.provider_payouts for select to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (app_private.current_staff_can('view_reports') and app_private.current_staff_can('manage_patients') and app_private.current_staff_can('manage_appointments') and app_private.current_staff_can('manage_clinical') and app_private.current_staff_can('manage_billing')));

-- Keep package access workspace-scoped. Package purchase and manual changes require billing capability.
drop policy if exists packages_workspace_all on public.patient_packages;
create policy patient_packages_read on public.patient_packages for select to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and exists(select 1 from public.patients pt where pt.id=patient_packages.patient_id and pt.workspace_id=patient_packages.workspace_id) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_packages.workspace_id) or app_private.current_staff_can('manage_billing')));
create policy patient_packages_billing_write on public.patient_packages for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.patients pt where pt.id=patient_packages.patient_id and pt.workspace_id=patient_packages.workspace_id)
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_packages.workspace_id) or app_private.current_staff_can('manage_billing'))
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.patients pt where pt.id=patient_packages.patient_id and pt.workspace_id=patient_packages.workspace_id)
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_packages.workspace_id) or app_private.current_staff_can('manage_billing'))
);
drop policy if exists allocations_workspace_all on public.payment_allocations;
create policy payment_allocations_read on public.payment_allocations for select to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.payments pay where pay.id=payment_allocations.payment_id and pay.workspace_id=payment_allocations.workspace_id)
 and (
  (payment_allocations.patient_package_id is not null and exists(select 1 from public.patient_packages pp join public.payments pay on pay.id=payment_allocations.payment_id where pp.id=payment_allocations.patient_package_id and pp.workspace_id=payment_allocations.workspace_id and pp.patient_id=pay.patient_id))
  or (payment_allocations.session_record_id is not null and exists(select 1 from public.session_records sr join public.payments pay on pay.id=payment_allocations.payment_id where sr.id=payment_allocations.session_record_id and sr.workspace_id=payment_allocations.workspace_id and sr.patient_id=pay.patient_id))
 )
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=payment_allocations.workspace_id) or app_private.current_staff_can('manage_billing'))
);
create policy payment_allocations_write on public.payment_allocations for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.payments pay where pay.id=payment_allocations.payment_id and pay.workspace_id=payment_allocations.workspace_id)
 and (
   (payment_allocations.patient_package_id is not null and exists(
     select 1 from public.patient_packages pp join public.payments pay on pay.id=payment_allocations.payment_id
     where pp.id=payment_allocations.patient_package_id and pp.workspace_id=payment_allocations.workspace_id and pp.patient_id=pay.patient_id
   ))
   or (payment_allocations.session_record_id is not null and exists(
     select 1 from public.session_records sr join public.payments pay on pay.id=payment_allocations.payment_id
     where sr.id=payment_allocations.session_record_id and sr.workspace_id=payment_allocations.workspace_id and sr.patient_id=pay.patient_id
   ))
 )
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=payment_allocations.workspace_id) or app_private.current_staff_can('manage_billing'))
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.payments pay where pay.id=payment_allocations.payment_id and pay.workspace_id=payment_allocations.workspace_id)
 and (
   (payment_allocations.patient_package_id is not null and exists(
     select 1 from public.patient_packages pp join public.payments pay on pay.id=payment_allocations.payment_id
     where pp.id=payment_allocations.patient_package_id and pp.workspace_id=payment_allocations.workspace_id and pp.patient_id=pay.patient_id
   ))
   or (payment_allocations.session_record_id is not null and exists(
     select 1 from public.session_records sr join public.payments pay on pay.id=payment_allocations.payment_id
     where sr.id=payment_allocations.session_record_id and sr.workspace_id=payment_allocations.workspace_id and sr.patient_id=pay.patient_id
   ))
 )
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=payment_allocations.workspace_id) or app_private.current_staff_can('manage_billing'))
);


-- Capability enforcement is restrictive: it ANDs with existing row-assignment/workspace policies.
-- Administrators retain access; individual staff capability switches cannot grant administrator status.
drop policy if exists staff_cap_patients on public.patients;
create policy staff_cap_patients on public.patients as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patients.workspace_id) or app_private.current_staff_can('manage_patients')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patients.workspace_id) or app_private.current_staff_can('manage_patients')));

drop policy if exists staff_cap_appointments on public.appointments;
create policy staff_cap_appointments on public.appointments as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=appointments.workspace_id) or app_private.current_staff_can('manage_appointments')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=appointments.workspace_id) or app_private.current_staff_can('manage_appointments')));

drop policy if exists staff_cap_booking_requests on public.booking_requests;
create policy staff_cap_booking_requests on public.booking_requests as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=booking_requests.workspace_id) or app_private.current_staff_can('manage_patients')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=booking_requests.workspace_id) or app_private.current_staff_can('manage_patients')));

drop policy if exists staff_cap_patient_visit_schedules on public.patient_visit_schedules;
create policy staff_cap_patient_visit_schedules on public.patient_visit_schedules as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_visit_schedules.workspace_id) or app_private.current_staff_can('manage_appointments')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_visit_schedules.workspace_id) or app_private.current_staff_can('manage_appointments')));

drop policy if exists staff_cap_patient_leave_days on public.patient_leave_days;
create policy staff_cap_patient_leave_days on public.patient_leave_days as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_leave_days.workspace_id) or app_private.current_staff_can('manage_appointments')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_leave_days.workspace_id) or app_private.current_staff_can('manage_appointments')));

drop policy if exists staff_cap_payments on public.payments;
create policy staff_cap_payments on public.payments as restrictive for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.patients pt where pt.id=payments.patient_id and pt.workspace_id=payments.workspace_id)
 and (payments.appointment_id is null or exists(select 1 from public.appointments a where a.id=payments.appointment_id and a.workspace_id=payments.workspace_id and a.patient_id=payments.patient_id))
 and (payments.invoice_id is null or exists(select 1 from public.invoice_records i where i.id=payments.invoice_id and i.workspace_id=payments.workspace_id and i.patient_id=payments.patient_id))
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=payments.workspace_id) or app_private.current_staff_can('manage_billing'))
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and exists(select 1 from public.patients pt where pt.id=payments.patient_id and pt.workspace_id=payments.workspace_id)
 and (payments.appointment_id is null or exists(select 1 from public.appointments a where a.id=payments.appointment_id and a.workspace_id=payments.workspace_id and a.patient_id=payments.patient_id))
 and (payments.invoice_id is null or exists(select 1 from public.invoice_records i where i.id=payments.invoice_id and i.workspace_id=payments.workspace_id and i.patient_id=payments.patient_id))
 and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=payments.workspace_id) or app_private.current_staff_can('manage_billing'))
);

drop policy if exists staff_cap_payment_allocations on public.payment_allocations;
create policy staff_cap_payment_allocations on public.payment_allocations as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=payment_allocations.workspace_id) or app_private.current_staff_can('manage_billing')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=payment_allocations.workspace_id) or app_private.current_staff_can('manage_billing')));

drop policy if exists staff_cap_clinical_assessments on public.clinical_assessments;
create policy staff_cap_clinical_assessments on public.clinical_assessments as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=clinical_assessments.workspace_id) or app_private.current_staff_can('manage_clinical')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=clinical_assessments.workspace_id) or app_private.current_staff_can('manage_clinical')));

drop policy if exists staff_cap_treatment_plans on public.treatment_plans;
create policy staff_cap_treatment_plans on public.treatment_plans as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=treatment_plans.workspace_id) or app_private.current_staff_can('manage_clinical')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=treatment_plans.workspace_id) or app_private.current_staff_can('manage_clinical')));

drop policy if exists staff_cap_session_records on public.session_records;
create policy staff_cap_session_records on public.session_records as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=session_records.workspace_id) or app_private.current_staff_can('manage_clinical')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=session_records.workspace_id) or app_private.current_staff_can('manage_clinical')));

drop policy if exists staff_cap_clinical_outcomes on public.clinical_outcome_measures;
create policy staff_cap_clinical_outcomes on public.clinical_outcome_measures as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=clinical_outcome_measures.workspace_id) or app_private.current_staff_can('manage_clinical')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=clinical_outcome_measures.workspace_id) or app_private.current_staff_can('manage_clinical')));

drop policy if exists staff_cap_patient_consents on public.patient_consents;
create policy staff_cap_patient_consents on public.patient_consents as restrictive for all to authenticated
using (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_consents.workspace_id) or app_private.current_staff_can('manage_clinical')))
with check (workspace_id=(select app_private.current_workspace_id()) and (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_consents.workspace_id) or app_private.current_staff_can('manage_clinical')));

-- Existing packages at or above their session limit are marked completed for clarity.
update public.patient_packages
set status='completed'
where sessions_used >= total_sessions and status='active';


-- Expose only the authenticated RPC wrapper through the public Data API.
revoke all on function app_private.record_invoice_payment(uuid,text,text) from public, anon;
create or replace function public.record_invoice_payment(
  p_invoice_id uuid,
  p_payment_method text,
  p_reference text default null
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select app_private.record_invoice_payment(p_invoice_id,p_payment_method,p_reference);
$$;
revoke all on function public.record_invoice_payment(uuid,text,text) from public, anon;
grant execute on function public.record_invoice_payment(uuid,text,text) to authenticated;


-- Re-open an issued invoice if its linked full-payment receipt is refunded or voided.
create or replace function app_private.reopen_invoice_after_payment_reversal()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.invoice_id is not null
     and old.status='completed'
     and new.status in ('refunded','void') then
    update public.invoice_records
    set status='issued',updated_at=now()
    where id=old.invoice_id
      and workspace_id=old.workspace_id
      and status='paid';
  end if;
  return new;
end;
$$;
revoke all on function app_private.reopen_invoice_after_payment_reversal() from public, anon;
grant execute on function app_private.reopen_invoice_after_payment_reversal() to authenticated;
drop trigger if exists payments_reopen_invoice_after_reversal on public.payments;
create trigger payments_reopen_invoice_after_reversal
after update of status on public.payments
for each row execute function app_private.reopen_invoice_after_payment_reversal();
create unique index if not exists payments_invoice_completed_unique
  on public.payments(invoice_id)
  where invoice_id is not null and status='completed';


-- Package + collection + allocation are recorded as one atomic operation.
create or replace function app_private.create_patient_package_purchase(
  p_patient_id uuid,
  p_package_name text,
  p_total_sessions integer,
  p_package_price numeric,
  p_valid_until date default null,
  p_amount_received numeric default 0,
  p_payment_method text default 'other',
  p_transaction_reference text default null,
  p_notes text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_workspace_id uuid := (select app_private.current_workspace_id());
  v_package_id uuid;
  v_payment_id uuid;
begin
  if v_workspace_id is null then raise exception 'Workspace could not be identified.'; end if;
  if p_patient_id is null or not exists (
    select 1 from public.patients pt
    where pt.id=p_patient_id and pt.workspace_id=v_workspace_id
  ) then raise exception 'Patient not found in this workspace.'; end if;
  if char_length(trim(coalesce(p_package_name,''))) not between 1 and 160 then raise exception 'Enter a valid package name.'; end if;
  if p_total_sessions is null or p_total_sessions < 1 then raise exception 'Package must include at least one session.'; end if;
  if p_package_price is null or p_package_price <= 0 then raise exception 'Package price must be greater than zero.'; end if;
  if coalesce(p_amount_received,0) < 0 or coalesce(p_amount_received,0) > p_package_price then raise exception 'Amount received must be between zero and the package price.'; end if;
  if p_valid_until is not null and p_valid_until < current_date then raise exception 'Package validity date cannot be in the past.'; end if;
  if coalesce(p_amount_received,0) > 0 and p_payment_method not in ('cash','upi','bank_transfer','card','other') then raise exception 'Choose a supported payment method.'; end if;

  insert into public.patient_packages(
    workspace_id,patient_id,package_name,total_sessions,package_price,valid_until,status,notes
  ) values (
    v_workspace_id,p_patient_id,trim(p_package_name),p_total_sessions,p_package_price,p_valid_until,'active',nullif(trim(p_notes),'')
  ) returning id into v_package_id;

  if coalesce(p_amount_received,0) > 0 then
    insert into public.payments(
      workspace_id,patient_id,amount,payment_method,payment_date,transaction_reference,notes,received_by,status
    ) values (
      v_workspace_id,p_patient_id,p_amount_received,p_payment_method,now(),
      nullif(trim(p_transaction_reference),''),'Package purchase: '||trim(p_package_name),
      (select auth.uid()),'completed'
    ) returning id into v_payment_id;

    insert into public.payment_allocations(workspace_id,payment_id,patient_package_id,allocated_amount)
    values(v_workspace_id,v_payment_id,v_package_id,p_amount_received);
  end if;

  return v_package_id;
end;
$$;
revoke all on function app_private.create_patient_package_purchase(uuid,text,integer,numeric,date,numeric,text,text,text) from public, anon;
grant execute on function app_private.create_patient_package_purchase(uuid,text,integer,numeric,date,numeric,text,text,text) to authenticated;

create or replace function public.create_patient_package_purchase(
  p_patient_id uuid,
  p_package_name text,
  p_total_sessions integer,
  p_package_price numeric,
  p_valid_until date default null,
  p_amount_received numeric default 0,
  p_payment_method text default 'other',
  p_transaction_reference text default null,
  p_notes text default null
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select app_private.create_patient_package_purchase(
    p_patient_id,p_package_name,p_total_sessions,p_package_price,p_valid_until,
    p_amount_received,p_payment_method,p_transaction_reference,p_notes
  );
$$;
revoke all on function public.create_patient_package_purchase(uuid,text,integer,numeric,date,numeric,text,text,text) from public, anon;
grant execute on function public.create_patient_package_purchase(uuid,text,integer,numeric,date,numeric,text,text,text) to authenticated;
