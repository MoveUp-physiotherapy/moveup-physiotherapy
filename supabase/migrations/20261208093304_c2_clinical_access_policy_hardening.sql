-- C2 clinical-record access hardening.
-- Scope clinicians to patients explicitly assigned to them on the patient record
-- or through a non-cancelled appointment. Admins retain workspace-wide access.

alter table public.clinical_assessments enable row level security;
alter table public.treatment_plans enable row level security;
alter table public.session_records enable row level security;
alter table public.clinical_outcome_measures enable row level security;
alter table public.patient_consents enable row level security;

drop policy if exists assessments_workspace_all on public.clinical_assessments;
drop policy if exists clinical_assessments_staff_scope on public.clinical_assessments;
drop policy if exists plans_workspace_all on public.treatment_plans;
drop policy if exists treatment_plans_staff_scope on public.treatment_plans;
drop policy if exists sessions_workspace_all on public.session_records;
drop policy if exists session_records_staff_scope on public.session_records;
drop policy if exists clinical_outcome_measures_staff_scope on public.clinical_outcome_measures;
drop policy if exists patient_consents_staff_scope on public.patient_consents;

-- Clinical assessment records.
create policy clinical_assessments_read on public.clinical_assessments
for select to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
        and p.is_active and p.workspace_id = clinical_assessments.workspace_id
    )
    or exists (
      select 1 from public.profiles p
      join public.patients pt on pt.workspace_id = p.workspace_id
      where p.id = (select auth.uid()) and p.role = 'physiotherapist'
        and p.is_active and p.workspace_id = clinical_assessments.workspace_id
        and pt.id = clinical_assessments.patient_id
        and (
          pt.assigned_therapist = p.id
          or exists (
            select 1 from public.appointments a
            where a.patient_id = pt.id and a.workspace_id = p.workspace_id
              and a.therapist_id = p.id and a.status <> 'cancelled'
          )
        )
    )
  )
);

create policy clinical_assessments_insert on public.clinical_assessments
for insert to authenticated
with check (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
        and p.is_active and p.workspace_id = clinical_assessments.workspace_id
    )
    or (
      therapist_id = (select auth.uid())
      and exists (
        select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist'
          and p.is_active and p.workspace_id = clinical_assessments.workspace_id
          and pt.id = clinical_assessments.patient_id
          and (
            pt.assigned_therapist = p.id
            or exists (
              select 1 from public.appointments a
              where a.patient_id = pt.id and a.workspace_id = p.workspace_id
                and a.therapist_id = p.id and a.status <> 'cancelled'
            )
          )
      )
    )
  )
);

create policy clinical_assessments_update on public.clinical_assessments
for update to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = clinical_assessments.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist'
          and p.is_active and p.workspace_id = clinical_assessments.workspace_id
          and pt.id = clinical_assessments.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          )))
    )
  )
)
with check (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = clinical_assessments.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist'
          and p.is_active and p.workspace_id = clinical_assessments.workspace_id
          and pt.id = clinical_assessments.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          )))
    )
  )
);

create policy clinical_assessments_delete_admin on public.clinical_assessments
for delete to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and exists (select 1 from public.profiles p where p.id = (select auth.uid())
    and p.role = 'admin' and p.is_active and p.workspace_id = clinical_assessments.workspace_id)
);

-- Treatment plans.
create policy treatment_plans_read on public.treatment_plans
for select to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = treatment_plans.workspace_id)
    or exists (
      select 1 from public.profiles p join public.patients pt on pt.workspace_id = p.workspace_id
      where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
        and p.workspace_id = treatment_plans.workspace_id and pt.id = treatment_plans.patient_id
        and (pt.assigned_therapist = p.id or exists (
          select 1 from public.appointments a where a.patient_id = pt.id
            and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
        ))
    )
  )
);
create policy treatment_plans_insert on public.treatment_plans
for insert to authenticated
with check (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = treatment_plans.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
          and p.workspace_id = treatment_plans.workspace_id and pt.id = treatment_plans.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          ))
      )
    )
  )
);
create policy treatment_plans_update on public.treatment_plans
for update to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = treatment_plans.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
          and p.workspace_id = treatment_plans.workspace_id and pt.id = treatment_plans.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          ))
      )
    )
  )
)
with check (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = treatment_plans.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
          and p.workspace_id = treatment_plans.workspace_id and pt.id = treatment_plans.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          ))
      )
    )
  )
);
create policy treatment_plans_delete_admin on public.treatment_plans
for delete to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and exists (select 1 from public.profiles p where p.id = (select auth.uid())
    and p.role = 'admin' and p.is_active and p.workspace_id = treatment_plans.workspace_id)
);

-- Session records: therapists may edit their own notes only; admins can manage all.
create policy session_records_read on public.session_records
for select to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = session_records.workspace_id)
    or exists (
      select 1 from public.profiles p join public.patients pt on pt.workspace_id = p.workspace_id
      where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
        and p.workspace_id = session_records.workspace_id and pt.id = session_records.patient_id
        and (pt.assigned_therapist = p.id or exists (
          select 1 from public.appointments a where a.patient_id = pt.id
            and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
        ))
    )
  )
);
create policy session_records_insert on public.session_records
for insert to authenticated
with check (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = session_records.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
          and p.workspace_id = session_records.workspace_id and pt.id = session_records.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          ))
      )
    )
  )
);
create policy session_records_update on public.session_records
for update to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = session_records.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
          and p.workspace_id = session_records.workspace_id and pt.id = session_records.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          ))
      )
    )
  )
)
with check (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = session_records.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
          and p.workspace_id = session_records.workspace_id and pt.id = session_records.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          ))
      )
    )
  )
);
create policy session_records_delete_admin on public.session_records
for delete to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and exists (select 1 from public.profiles p where p.id = (select auth.uid())
    and p.role = 'admin' and p.is_active and p.workspace_id = session_records.workspace_id)
);

-- Outcome measures follow the same patient assignment scope.
create policy clinical_outcome_measures_read on public.clinical_outcome_measures
for select to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = clinical_outcome_measures.workspace_id)
    or exists (
      select 1 from public.profiles p join public.patients pt on pt.workspace_id = p.workspace_id
      where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
        and p.workspace_id = clinical_outcome_measures.workspace_id and pt.id = clinical_outcome_measures.patient_id
        and (pt.assigned_therapist = p.id or exists (
          select 1 from public.appointments a where a.patient_id = pt.id
            and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
        ))
    )
  )
);
create policy clinical_outcome_measures_insert on public.clinical_outcome_measures
for insert to authenticated
with check (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = clinical_outcome_measures.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
          and p.workspace_id = clinical_outcome_measures.workspace_id and pt.id = clinical_outcome_measures.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          ))
      )
    )
  )
);
create policy clinical_outcome_measures_update on public.clinical_outcome_measures
for update to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = clinical_outcome_measures.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
          and p.workspace_id = clinical_outcome_measures.workspace_id and pt.id = clinical_outcome_measures.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          ))
      )
    )
  )
)
with check (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = clinical_outcome_measures.workspace_id)
    or (
      therapist_id = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
          and p.workspace_id = clinical_outcome_measures.workspace_id and pt.id = clinical_outcome_measures.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          ))
      )
    )
  )
);
create policy clinical_outcome_measures_delete_admin on public.clinical_outcome_measures
for delete to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and exists (select 1 from public.profiles p where p.id = (select auth.uid())
    and p.role = 'admin' and p.is_active and p.workspace_id = clinical_outcome_measures.workspace_id)
);

-- Consent is an append-only event log: staff can read within assignment and insert events.
create policy patient_consents_read on public.patient_consents
for select to authenticated
using (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = patient_consents.workspace_id)
    or exists (
      select 1 from public.profiles p join public.patients pt on pt.workspace_id = p.workspace_id
      where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
        and p.workspace_id = patient_consents.workspace_id and pt.id = patient_consents.patient_id
        and (pt.assigned_therapist = p.id or exists (
          select 1 from public.appointments a where a.patient_id = pt.id
            and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
        ))
    )
  )
);
create policy patient_consents_insert on public.patient_consents
for insert to authenticated
with check (
  workspace_id = (select app_private.current_workspace_id())
  and (
    exists (select 1 from public.profiles p where p.id = (select auth.uid())
      and p.role = 'admin' and p.is_active and p.workspace_id = patient_consents.workspace_id)
    or (
      recorded_by = (select auth.uid())
      and exists (select 1 from public.profiles p
        join public.patients pt on pt.workspace_id = p.workspace_id
        where p.id = (select auth.uid()) and p.role = 'physiotherapist' and p.is_active
          and p.workspace_id = patient_consents.workspace_id and pt.id = patient_consents.patient_id
          and (pt.assigned_therapist = p.id or exists (
            select 1 from public.appointments a where a.patient_id = pt.id
              and a.workspace_id = p.workspace_id and a.therapist_id = p.id and a.status <> 'cancelled'
          ))
      )
    )
  )
);

revoke update, delete on public.patient_consents from authenticated;

-- Keep the clinical-file bucket private and restricted to PDF/JPEG/PNG up to 15 MB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clinical-files', 'clinical-files', false, 15728640,
        array['application/pdf','image/jpeg','image/png']::text[])
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists clinical_files_read on storage.objects;
drop policy if exists clinical_files_insert on storage.objects;
drop policy if exists clinical_files_update on storage.objects;
drop policy if exists clinical_files_delete on storage.objects;

create policy clinical_files_read on storage.objects
for select to authenticated
using (
  bucket_id = 'clinical-files'
  and (storage.foldername(name))[1] = (select app_private.current_workspace_id())::text
  and (storage.foldername(name))[3] = 'shared'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.is_active
      and p.workspace_id = (storage.foldername(objects.name))[1]::uuid
      and (
        p.role = 'admin'
        or (p.role = 'physiotherapist' and exists (
          select 1 from public.patients pt
          where pt.id = (storage.foldername(objects.name))[2]::uuid
            and pt.workspace_id = p.workspace_id
            and (
              pt.assigned_therapist = p.id
              or exists (
                select 1 from public.appointments a
                where a.patient_id = pt.id and a.workspace_id = p.workspace_id
                  and a.therapist_id = p.id and a.status <> 'cancelled'
              )
            )
        ))
      )
  )
);

create policy clinical_files_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'clinical-files'
  and (storage.foldername(name))[1] = (select app_private.current_workspace_id())::text
  and (storage.foldername(name))[3] = 'shared'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.is_active
      and p.workspace_id = (storage.foldername(objects.name))[1]::uuid
      and (
        p.role = 'admin'
        or (p.role = 'physiotherapist' and exists (
          select 1 from public.patients pt
          where pt.id = (storage.foldername(objects.name))[2]::uuid
            and pt.workspace_id = p.workspace_id
            and (
              pt.assigned_therapist = p.id
              or exists (
                select 1 from public.appointments a
                where a.patient_id = pt.id and a.workspace_id = p.workspace_id
                  and a.therapist_id = p.id and a.status <> 'cancelled'
              )
            )
        ))
      )
  )
);

create policy clinical_files_update_admin on storage.objects
for update to authenticated
using (
  bucket_id = 'clinical-files'
  and (storage.foldername(name))[1] = (select app_private.current_workspace_id())::text
  and exists (select 1 from public.profiles p where p.id = (select auth.uid())
    and p.role = 'admin' and p.is_active
    and p.workspace_id = (storage.foldername(objects.name))[1]::uuid)
)
with check (
  bucket_id = 'clinical-files'
  and (storage.foldername(name))[1] = (select app_private.current_workspace_id())::text
  and exists (select 1 from public.profiles p where p.id = (select auth.uid())
    and p.role = 'admin' and p.is_active
    and p.workspace_id = (storage.foldername(objects.name))[1]::uuid)
);

create policy clinical_files_delete_admin on storage.objects
for delete to authenticated
using (
  bucket_id = 'clinical-files'
  and (storage.foldername(name))[1] = (select app_private.current_workspace_id())::text
  and exists (select 1 from public.profiles p where p.id = (select auth.uid())
    and p.role = 'admin' and p.is_active
    and p.workspace_id = (storage.foldername(objects.name))[1]::uuid)
);

-- Prevent a plan or outcome from being linked to another patient's assessment/session.
create or replace function app_private.validate_clinical_reference_links()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if tg_table_name = 'treatment_plans' and new.assessment_id is not null then
    if not exists (
      select 1 from public.clinical_assessments ca
      where ca.id = new.assessment_id
        and ca.patient_id = new.patient_id
        and ca.workspace_id = new.workspace_id
    ) then
      raise exception 'The linked assessment must belong to this patient and workspace'
        using errcode = '23514';
    end if;
  elsif tg_table_name = 'clinical_outcome_measures' then
    if new.assessment_id is not null and not exists (
      select 1 from public.clinical_assessments ca
      where ca.id = new.assessment_id
        and ca.patient_id = new.patient_id
        and ca.workspace_id = new.workspace_id
    ) then
      raise exception 'The linked assessment must belong to this patient and workspace'
        using errcode = '23514';
    end if;
    if new.session_record_id is not null and not exists (
      select 1 from public.session_records sr
      where sr.id = new.session_record_id
        and sr.patient_id = new.patient_id
        and sr.workspace_id = new.workspace_id
    ) then
      raise exception 'The linked session must belong to this patient and workspace'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists validate_treatment_plan_assessment_link on public.treatment_plans;
create trigger validate_treatment_plan_assessment_link
before insert or update of assessment_id, patient_id, workspace_id
on public.treatment_plans
for each row execute function app_private.validate_clinical_reference_links();

drop trigger if exists validate_outcome_measure_reference_links on public.clinical_outcome_measures;
create trigger validate_outcome_measure_reference_links
before insert or update of assessment_id, session_record_id, patient_id, workspace_id
on public.clinical_outcome_measures
for each row execute function app_private.validate_clinical_reference_links();
