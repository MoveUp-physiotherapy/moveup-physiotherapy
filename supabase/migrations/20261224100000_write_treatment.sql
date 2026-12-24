-- Diagnosis and treatment of a patient, edited from the patient profile by the owner or the assigned therapist.
--
-- It adds five functions and one owner switch per therapist role. No table, column or existing row is changed,
-- and the app that is live today keeps working after this runs. Needs 20261224060000_clinic_roles.
-- To undo: drop the five functions and delete the 'treatments.edit' rows from app_private.role_permission_catalogue.
--
-- The patient's current treatment is kept in treatment_plans.interventions, beside the diagnosis.
-- Each visit keeps its own copy in appointments.service_type, so completed visits never change.

insert into app_private.role_permission_catalogue (role, permission, label, description, default_allowed, sort_order) values
  ('clinical_therapist', 'treatments.edit', 'Write diagnosis and treatment', 'Change the treatment of patients assigned to them. The diagnosis too, if they can see it.', true, 35),
  ('visiting_therapist', 'treatments.edit', 'Write diagnosis and treatment', 'Change the treatment of patients assigned to them. The diagnosis too, if they can see it.', true, 35);

-- Returns the clinic if this person may edit this patient's treatment in this role, or stops. Reception never passes.
create function app_private.require_treatment_access(p_role text, p_patient_id uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_user uuid := auth.uid();
begin
  if p_role = 'owner' then
    v_workspace := app_private.require_owner(v_user);
  elsif p_role in ('clinical_therapist', 'visiting_therapist') then
    v_workspace := app_private.require_role(p_role, 'treatments.edit');
  else
    raise exception 'You do not have access to this.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.patients pt
    where pt.id = p_patient_id and pt.workspace_id = v_workspace
      and (p_role = 'owner' or pt.assigned_therapist = v_user or exists (
        select 1 from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user
          and a.status in ('requested', 'confirmed') and app_private.therapist_role_for(a.visit_type) = p_role))
  ) then
    raise exception 'This patient is not assigned to you.' using errcode = '42501';
  end if;
  return v_workspace;
end;
$$;

create function app_private.patient_treatment(p_role text, p_patient_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_treatment_access(p_role, p_patient_id);
  v_diagnosis boolean := p_role = 'owner' or app_private.role_allows(v_workspace, p_role, 'patients.diagnosis');
  v_plan public.treatment_plans%rowtype;
begin
  select * into v_plan from public.treatment_plans tp
  where tp.patient_id = p_patient_id and tp.workspace_id = v_workspace and tp.status = 'active' order by tp.created_at desc limit 1;
  return jsonb_build_object(
    'can_see_diagnosis', v_diagnosis,
    'diagnosis', case when v_diagnosis then v_plan.diagnosis end,
    'treatment', coalesce(nullif(v_plan.interventions, ''),
      (select s.service_type from public.patient_visit_schedules s where s.patient_id = p_patient_id and s.workspace_id = v_workspace),
      (select a.service_type from public.appointments a where a.patient_id = p_patient_id and a.workspace_id = v_workspace
        and a.status <> 'cancelled' order by a.scheduled_start desc limit 1)));
end;
$$;

-- Saves the plan, then copies the treatment to open visits from today on and to the monthly schedule.
-- A therapist changes only their own visits. Returns how many visits were changed.
create function app_private.save_patient_treatment(p_role text, p_patient_id uuid, p_diagnosis text, p_replace boolean, p_treatment text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_treatment_access(p_role, p_patient_id);
  v_user uuid := auth.uid();
  v_diagnosis text := nullif(trim(p_diagnosis), '');
  v_treatment text := nullif(trim(p_treatment), '');
  v_plan public.treatment_plans%rowtype;
  v_zone text := coalesce((select s.timezone from public.clinic_settings s where s.workspace_id = v_workspace), 'Asia/Kolkata');
  v_today date := (now() at time zone v_zone)::date;
  v_visits integer;
begin
  if v_treatment is null then raise exception 'Choose or write at least one treatment.' using errcode = '22023'; end if;
  if length(v_treatment) > 1000 or length(v_diagnosis) > 120 then raise exception 'This text is too long.' using errcode = '22023'; end if;
  if v_diagnosis is not null and p_role <> 'owner' and not app_private.role_allows(v_workspace, p_role, 'patients.diagnosis') then
    raise exception 'The clinic owner has switched off the diagnosis for your role.' using errcode = '42501';
  end if;

  -- Two people saving at the same time wait for each other here, so no plan is added twice.
  perform 1 from public.patients pt where pt.id = p_patient_id for update;
  select * into v_plan from public.treatment_plans tp
  where tp.patient_id = p_patient_id and tp.workspace_id = v_workspace and tp.status = 'active' order by tp.created_at desc limit 1;

  if v_plan.id is not null and (v_diagnosis is null or v_diagnosis = v_plan.diagnosis or p_replace) then
    update public.treatment_plans set diagnosis = coalesce(v_diagnosis, diagnosis), interventions = v_treatment where id = v_plan.id;
  elsif v_diagnosis is not null then
    insert into public.treatment_plans (workspace_id, patient_id, therapist_id, diagnosis, interventions, start_date)
    values (v_workspace, p_patient_id, v_user, v_diagnosis, v_treatment, v_today);
  elsif p_role = 'owner' or app_private.role_allows(v_workspace, p_role, 'patients.diagnosis') then
    raise exception 'Choose or type the diagnosis first.' using errcode = '22023';
  end if;

  update public.patient_visit_schedules s set service_type = v_treatment, updated_at = now()
  where s.patient_id = p_patient_id and s.workspace_id = v_workspace
    and (p_role = 'owner' or (s.therapist_id = v_user and app_private.therapist_role_for(s.visit_type) = p_role));
  update public.appointments a set service_type = v_treatment, updated_at = now()
  where a.patient_id = p_patient_id and a.workspace_id = v_workspace and a.status in ('requested', 'confirmed')
    and a.scheduled_start >= v_today::timestamp at time zone v_zone
    and (p_role = 'owner' or (a.therapist_id = v_user and app_private.therapist_role_for(a.visit_type) = p_role));
  get diagnostics v_visits = row_count;

  -- The log says that it changed and who changed it, without the clinical text.
  perform app_private.log_staff_action(v_workspace, v_user, 'patient', p_patient_id, 'treatment_changed', jsonb_build_object('visits', v_visits));
  return v_visits;
end;
$$;

create function public.patient_treatment(p_role text, p_patient_id uuid) returns jsonb language sql stable set search_path = '' as $$
  select app_private.patient_treatment(p_role, p_patient_id) $$;
create function public.save_patient_treatment(p_role text, p_patient_id uuid, p_diagnosis text, p_replace boolean, p_treatment text) returns integer language sql set search_path = '' as $$
  select app_private.save_patient_treatment(p_role, p_patient_id, p_diagnosis, p_replace, p_treatment) $$;

revoke all on function app_private.require_treatment_access(text, uuid), app_private.patient_treatment(text, uuid),
  app_private.save_patient_treatment(text, uuid, text, boolean, text), public.patient_treatment(text, uuid),
  public.save_patient_treatment(text, uuid, text, boolean, text) from public, anon, authenticated, service_role;
grant execute on function app_private.patient_treatment(text, uuid), app_private.save_patient_treatment(text, uuid, text, boolean, text),
  public.patient_treatment(text, uuid), public.save_patient_treatment(text, uuid, text, boolean, text) to authenticated;
