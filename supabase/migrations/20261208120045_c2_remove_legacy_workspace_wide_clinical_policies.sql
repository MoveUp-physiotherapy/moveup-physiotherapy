-- C2 follow-up: remove legacy workspace-wide permissive policies.
-- The assignment-scoped policies introduced by the C2 hardening migration
-- must be the only policies that govern these clinical tables.
drop policy if exists assessments_workspace_all on public.clinical_assessments;
drop policy if exists plans_workspace_all on public.treatment_plans;
drop policy if exists sessions_workspace_all on public.session_records;
