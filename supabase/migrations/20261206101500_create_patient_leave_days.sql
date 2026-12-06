create table public.patient_leave_days (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id) on delete cascade,
  leave_date date not null,
  note text,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  constraint patient_leave_days_patient_date_key unique (patient_id, leave_date),
  constraint patient_leave_days_note_length check (note is null or char_length(note) <= 500)
);

create index patient_leave_days_patient_date_idx
  on public.patient_leave_days (patient_id, leave_date);

alter table public.patient_leave_days enable row level security;

revoke all on table public.patient_leave_days from anon;
grant select, insert, delete on table public.patient_leave_days to authenticated;

create policy patient_leave_days_select
on public.patient_leave_days
for select to authenticated
using (
  current_profile_role() = 'admin'
  or (
    current_profile_role() = 'physiotherapist'
    and exists (
      select 1 from public.patients p
      where p.id = patient_leave_days.patient_id
        and (p.assigned_therapist = auth.uid() or p.created_by = auth.uid())
    )
  )
);

create policy patient_leave_days_insert
on public.patient_leave_days
for insert to authenticated
with check (
  created_by = auth.uid()
  and (
    current_profile_role() = 'admin'
    or (
      current_profile_role() = 'physiotherapist'
      and exists (
        select 1 from public.patients p
        where p.id = patient_leave_days.patient_id
          and (p.assigned_therapist = auth.uid() or p.created_by = auth.uid())
      )
    )
  )
);

create policy patient_leave_days_delete
on public.patient_leave_days
for delete to authenticated
using (
  current_profile_role() = 'admin'
  or (
    current_profile_role() = 'physiotherapist'
    and exists (
      select 1 from public.patients p
      where p.id = patient_leave_days.patient_id
        and (p.assigned_therapist = auth.uid() or p.created_by = auth.uid())
    )
  )
);