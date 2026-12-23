-- C2 baseline: clinical outcome tracking, consent events and private attachments.
create table if not exists public.clinical_outcome_measures (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  patient_id uuid not null references public.patients(id) on delete cascade,
  therapist_id uuid not null references public.profiles(id),
  assessment_id uuid references public.clinical_assessments(id) on delete set null,
  session_record_id uuid references public.session_records(id) on delete set null,
  measured_at timestamptz not null default now(),
  measure_name text not null,
  body_region text,
  laterality text,
  unit text,
  value_numeric numeric,
  value_text text,
  reference_value numeric,
  notes text,
  created_at timestamptz not null default now(),
  constraint outcome_measure_has_value check (
    value_numeric is not null or nullif(trim(value_text), '') is not null
  ),
  constraint outcome_measure_name_nonempty check (
    length(trim(measure_name)) between 1 and 120
  )
);

create table if not exists public.patient_consents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  patient_id uuid not null references public.patients(id) on delete cascade,
  recorded_by uuid not null references public.profiles(id),
  consent_type text not null,
  status text not null,
  obtained_from text not null default 'patient',
  representative_name text,
  scope text not null,
  notes text,
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint patient_consents_status_check check (status in ('granted','declined','withdrawn')),
  constraint patient_consents_obtained_from_check check (obtained_from in ('patient','guardian','representative')),
  constraint patient_consents_type_nonempty check (length(trim(consent_type)) between 1 and 100),
  constraint patient_consents_scope_nonempty check (length(trim(scope)) between 1 and 1000)
);

create index if not exists clinical_outcome_measures_patient_time_idx
  on public.clinical_outcome_measures (workspace_id, patient_id, measured_at desc);
create index if not exists patient_consents_patient_time_idx
  on public.patient_consents (workspace_id, patient_id, consented_at desc);

alter table public.clinical_outcome_measures enable row level security;
alter table public.patient_consents enable row level security;
revoke all on public.clinical_outcome_measures from anon;
revoke all on public.patient_consents from anon;
grant select, insert, update, delete on public.clinical_outcome_measures to authenticated;
grant select, insert, update, delete on public.patient_consents to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clinical-files','clinical-files',false,15728640,array['application/pdf','image/jpeg','image/png']::text[])
on conflict (id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create policy clinical_outcome_measures_workspace_all on public.clinical_outcome_measures
for all to authenticated
using (workspace_id = (select app_private.current_workspace_id()))
with check (workspace_id = (select app_private.current_workspace_id()));

create policy patient_consents_workspace_all on public.patient_consents
for all to authenticated
using (workspace_id = (select app_private.current_workspace_id()))
with check (workspace_id = (select app_private.current_workspace_id()));

create policy clinical_files_read on storage.objects
for select to authenticated
using (bucket_id='clinical-files' and (storage.foldername(name))[1]=(select app_private.current_workspace_id())::text);
create policy clinical_files_insert on storage.objects
for insert to authenticated
with check (bucket_id='clinical-files' and (storage.foldername(name))[1]=(select app_private.current_workspace_id())::text);
create policy clinical_files_update on storage.objects
for update to authenticated
using (bucket_id='clinical-files' and (storage.foldername(name))[1]=(select app_private.current_workspace_id())::text)
with check (bucket_id='clinical-files' and (storage.foldername(name))[1]=(select app_private.current_workspace_id())::text);
create policy clinical_files_delete on storage.objects
for delete to authenticated
using (bucket_id='clinical-files' and (storage.foldername(name))[1]=(select app_private.current_workspace_id())::text);
