-- Workspace-scoped expense register. Access is restricted to active workspace admins.
create table if not exists public.expense_records (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  expense_date date not null default current_date,
  category text not null check (category in ('Rent / workspace','Travel and fuel','Equipment','Supplies','Software and subscriptions','Marketing','Utilities','Professional services','Therapist fee','Consultant fee','Staff salary','Other')),
  description text not null check (char_length(trim(description)) between 1 and 180),
  payee text,
  amount numeric(12,2) not null check (amount > 0),
  payment_method text not null default 'other' check (payment_method in ('cash','upi','bank_transfer','card','other')),
  reference text,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists expense_records_workspace_date_idx on public.expense_records(workspace_id,expense_date desc);
alter table public.expense_records enable row level security;
drop policy if exists expense_records_admin_all on public.expense_records;
create policy expense_records_admin_all on public.expense_records
for all to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active and p.role='admin' and p.workspace_id=expense_records.workspace_id)
)
with check (
  workspace_id = (select app_private.current_workspace_id())
  and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active and p.role='admin' and p.workspace_id=expense_records.workspace_id)
);

revoke all on public.expense_records from anon;
grant select,insert,update,delete on public.expense_records to authenticated;
