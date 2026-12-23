-- C2 assignment-scope baseline for clinical data.
drop policy if exists assessments_workspace_all on public.clinical_assessments;
drop policy if exists plans_workspace_all on public.treatment_plans;
drop policy if exists sessions_workspace_all on public.session_records;
drop policy if exists clinical_outcome_measures_workspace_all on public.clinical_outcome_measures;
drop policy if exists patient_consents_workspace_all on public.patient_consents;

create policy clinical_assessments_staff_scope on public.clinical_assessments
for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=clinical_assessments.workspace_id)
  or exists(select 1 from public.patients pt where pt.id=clinical_assessments.patient_id and pt.workspace_id=clinical_assessments.workspace_id and pt.assigned_therapist=(select auth.uid()))
 )
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=clinical_assessments.workspace_id)
  or (therapist_id=(select auth.uid()) and exists(select 1 from public.patients pt where pt.id=clinical_assessments.patient_id and pt.workspace_id=clinical_assessments.workspace_id and pt.assigned_therapist=(select auth.uid())))
 )
);

create policy treatment_plans_staff_scope on public.treatment_plans
for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=treatment_plans.workspace_id)
  or exists(select 1 from public.patients pt where pt.id=treatment_plans.patient_id and pt.workspace_id=treatment_plans.workspace_id and pt.assigned_therapist=(select auth.uid()))
 )
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=treatment_plans.workspace_id)
  or (therapist_id=(select auth.uid()) and exists(select 1 from public.patients pt where pt.id=treatment_plans.patient_id and pt.workspace_id=treatment_plans.workspace_id and pt.assigned_therapist=(select auth.uid())))
 )
);

create policy session_records_staff_scope on public.session_records
for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=session_records.workspace_id)
  or exists(select 1 from public.patients pt where pt.id=session_records.patient_id and pt.workspace_id=session_records.workspace_id and pt.assigned_therapist=(select auth.uid()))
 )
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=session_records.workspace_id)
  or (therapist_id=(select auth.uid()) and exists(select 1 from public.patients pt where pt.id=session_records.patient_id and pt.workspace_id=session_records.workspace_id and pt.assigned_therapist=(select auth.uid())))
 )
);

create policy clinical_outcome_measures_staff_scope on public.clinical_outcome_measures
for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=clinical_outcome_measures.workspace_id)
  or exists(select 1 from public.patients pt where pt.id=clinical_outcome_measures.patient_id and pt.workspace_id=clinical_outcome_measures.workspace_id and pt.assigned_therapist=(select auth.uid()))
 )
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=clinical_outcome_measures.workspace_id)
  or (therapist_id=(select auth.uid()) and exists(select 1 from public.patients pt where pt.id=clinical_outcome_measures.patient_id and pt.workspace_id=clinical_outcome_measures.workspace_id and pt.assigned_therapist=(select auth.uid())))
 )
);

create policy patient_consents_staff_scope on public.patient_consents
for all to authenticated
using (
 workspace_id=(select app_private.current_workspace_id())
 and (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_consents.workspace_id)
  or exists(select 1 from public.patients pt where pt.id=patient_consents.patient_id and pt.workspace_id=patient_consents.workspace_id and pt.assigned_therapist=(select auth.uid()))
 )
)
with check (
 workspace_id=(select app_private.current_workspace_id())
 and (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin' and p.is_active and p.workspace_id=patient_consents.workspace_id)
  or (recorded_by=(select auth.uid()) and exists(select 1 from public.patients pt where pt.id=patient_consents.patient_id and pt.workspace_id=patient_consents.workspace_id and pt.assigned_therapist=(select auth.uid())))
 )
);
