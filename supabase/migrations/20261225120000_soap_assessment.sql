-- Every new patient is assessed before treatment.
--
--   * A therapist writes a SOAP assessment, or adds the report of another physiotherapist with a short check of their own.
--   * Until one of them is finished, the treatment cannot be saved and no visit can be marked completed. This holds for
--     the owner too, and for app pages that were opened before this change.
--   * Patients who already had a visit before this migration runs are not blocked. They can be assessed at any time.
--   * The owner and the patient's therapist read and write assessments. Reception never does.
--   * A change to a finished assessment keeps the earlier text, with the name and the time.
--   * The diagnosis comes from part A and goes to treatment_plans, where the rest of the app already reads it.
--
-- The answers are one JSON object. The questions of each speciality are listed in src/lib/assessment.js, so a question or
-- a speciality can be added without a database change. The database checks only the answers that the rule depends on.
--
-- The table clinical_assessments already existed and was never used. No existing row is changed.
-- Needs 20261224150000_booking_pipeline.
-- To undo: drop the triggers assessed_before_session and assessed_before_completion, and put back
-- require_treatment_access and save_patient_treatment from 20261224100000. The rest can stay.

alter table public.clinical_assessments
  add column kind text not null default 'soap' constraint clinical_assessments_kind_check check (kind in ('soap', 'outside')),
  add column answers jsonb not null default '{}' constraint clinical_assessments_answers_check check (jsonb_typeof(answers) = 'object' and length(answers::text) <= 40000),
  add column version integer not null default 1,
  add column finished_at timestamptz,
  add column saved_by uuid references public.profiles (id),
  add column saved_at timestamptz not null default now();
create unique index clinical_assessments_one_unfinished_idx on public.clinical_assessments (patient_id) where finished_at is null;

-- The earlier text of a finished assessment. saved_by and saved_at say who wrote that text, and when.
create table public.clinical_assessment_versions (
  assessment_id uuid not null references public.clinical_assessments (id) on delete cascade,
  version integer not null,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  answers jsonb not null,
  saved_by uuid references public.profiles (id),
  saved_at timestamptz not null,
  primary key (assessment_id, version)
);
create index clinical_assessment_versions_workspace_idx on public.clinical_assessment_versions (workspace_id);
alter table public.clinical_assessment_versions enable row level security;

-- Only the functions below reach these tables, so nobody can change an assessment without keeping the earlier text.
revoke all on public.clinical_assessments, public.clinical_assessment_versions from anon, authenticated;

insert into app_private.role_permission_catalogue (role, permission, label, description, default_allowed, sort_order) values
  ('clinical_therapist', 'assessments.write', 'Assess patients', 'Read and write the assessment of patients assigned to them, with the diagnosis. Without it, the owner has to assess each new patient.', true, 32),
  ('visiting_therapist', 'assessments.write', 'Assess patients', 'Read and write the assessment of patients assigned to them, with the diagnosis. Without it, the owner has to assess each new patient.', true, 32);

-- ---------------------------------------------------------------------------
-- The rule. These helpers do no access check, so nobody can call them directly.
-- ---------------------------------------------------------------------------

-- The moment this migration runs.
do $$ begin
  execute format('create function app_private.assessment_rule_start() returns timestamptz language sql immutable set search_path = '''' as %L', format('select timestamptz %L', now()));
end $$;

-- 'done', 'draft' (started, not finished), 'needed', or 'earlier': no assessment, but under treatment since before the rule.
create function app_private.assessment_state(p_patient uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.clinical_assessments c where c.patient_id = p_patient and c.finished_at is not null) then 'done'
    when exists (select 1 from public.appointments a where a.patient_id = p_patient and a.status not in ('cancelled', 'no_show')
      and a.scheduled_start < app_private.assessment_rule_start() and a.created_at < app_private.assessment_rule_start()) then 'earlier'
    when exists (select 1 from public.clinical_assessments c where c.patient_id = p_patient) then 'draft'
    else 'needed' end;
$$;

create function app_private.require_assessed(p_patient uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if app_private.assessment_state(p_patient) in ('needed', 'draft') then
    raise exception 'Finish the assessment of this patient first. Treatment starts after it.' using errcode = '22023';
  end if;
end;
$$;

create function app_private.check_assessed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_assessed(new.patient_id);
  return new;
end;
$$;
create trigger assessed_before_session before insert on public.session_records for each row execute function app_private.check_assessed();
create trigger assessed_before_completion before update of status on public.appointments for each row
  when (new.status = 'completed' and old.status is distinct from 'completed') execute function app_private.check_assessed();

-- ---------------------------------------------------------------------------
-- Who may work with a patient. Taken out of require_treatment_access, so that assessments use the same rule.
-- ---------------------------------------------------------------------------

-- Returns the clinic if this person may do this for this patient in this role, or stops. Reception never passes.
create function app_private.require_patient_access(p_role text, p_patient_id uuid, p_permission text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_user uuid := auth.uid();
begin
  if p_role = 'owner' then
    v_workspace := app_private.require_owner(v_user);
  elsif p_role in ('clinical_therapist', 'visiting_therapist') then
    v_workspace := app_private.require_role(p_role, p_permission);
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

create or replace function app_private.require_treatment_access(p_role text, p_patient_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select app_private.require_patient_access(p_role, p_patient_id, 'treatments.edit');
$$;

-- The same as before, with the rule added.
create or replace function app_private.save_patient_treatment(p_role text, p_patient_id uuid, p_diagnosis text, p_replace boolean, p_treatment text)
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
  perform app_private.require_assessed(p_patient_id);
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

-- ---------------------------------------------------------------------------
-- Files of an earlier report: <clinic>/<patient>/assessment/<random id>.jpg or .pdf in the private bucket clinical-files
-- ---------------------------------------------------------------------------

create function app_private.can_use_assessment_file(p_name text, p_add boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_patient uuid;
  v_role text;
  v_workspace uuid;
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/assessment/[0-9a-f-]{36}\.(jpg|pdf)$' then return false; end if;
  v_patient := split_part(p_name, '/', 2)::uuid;
  foreach v_role in array array['owner', 'clinical_therapist', 'visiting_therapist'] loop
    begin
      v_workspace := app_private.require_patient_access(v_role, v_patient, 'assessments.write');
      -- Leaves room for failed tries and several reports, but nobody can fill the storage.
      return split_part(p_name, '/', 1) = v_workspace::text
        and (not p_add or (select count(*) from storage.objects o where o.bucket_id = 'clinical-files' and o.name like v_workspace || '/' || v_patient || '/assessment/%') < 40);
    exception when insufficient_privilege then null;
    end;
  end loop;
  return false;
end;
$$;

create policy assessment_files_add on storage.objects for insert to authenticated
  with check (bucket_id = 'clinical-files' and app_private.can_use_assessment_file(name, true));
create policy assessment_files_read on storage.objects for select to authenticated
  using (bucket_id = 'clinical-files' and app_private.can_use_assessment_file(name, false));

-- ---------------------------------------------------------------------------
-- What the app calls
-- ---------------------------------------------------------------------------

-- One word per patient, for the buttons on the lists. A therapist gets only their own patients.
create function app_private.assessment_states(p_role text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_user uuid := auth.uid();
begin
  if p_role = 'owner' then v_workspace := app_private.require_owner(v_user);
  elsif p_role in ('clinical_therapist', 'visiting_therapist') then v_workspace := app_private.require_role(p_role);
  else raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(pt.id, app_private.assessment_state(pt.id)), '{}') from public.patients pt
    where pt.workspace_id = v_workspace and (p_role = 'owner' or pt.assigned_therapist = v_user or exists (
      select 1 from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user
        and a.status in ('requested', 'confirmed') and app_private.therapist_role_for(a.visit_type) = p_role)));
end;
$$;

create function app_private.patient_assessments(p_role text, p_patient_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_patient_access(p_role, p_patient_id, 'assessments.write');
begin
  return jsonb_build_object(
    'state', app_private.assessment_state(p_patient_id),
    'folder', v_workspace || '/' || p_patient_id || '/assessment/',
    'diagnosis', (select tp.diagnosis from public.treatment_plans tp where tp.patient_id = p_patient_id and tp.workspace_id = v_workspace
      and tp.status = 'active' order by tp.created_at desc limit 1),
    'booking', (select to_jsonb(card) from app_private.booking_card(p_patient_id) card),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'kind', c.kind, 'answers', c.answers, 'version', c.version, 'finished_at', c.finished_at,
        'assessed_by', t.full_name, 'saved_by', s.full_name, 'saved_at', c.saved_at,
        'earlier', (select coalesce(jsonb_agg(jsonb_build_object('version', v.version, 'answers', v.answers, 'saved_by', p.full_name, 'saved_at', v.saved_at) order by v.version desc), '[]')
          from public.clinical_assessment_versions v left join public.profiles p on p.id = v.saved_by where v.assessment_id = c.id)
      ) order by c.finished_at desc nulls first), '[]')
      from public.clinical_assessments c left join public.profiles t on t.id = c.therapist_id left join public.profiles s on s.id = c.saved_by
      where c.patient_id = p_patient_id and c.workspace_id = v_workspace));
end;
$$;

-- Stops when an answer is missing without which the patient does not count as assessed.
create function app_private.check_assessment(p_kind text, p_answers jsonb, p_folder text)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_warnings jsonb := p_answers->'warnings';
  v_file text;
  v_need text[] := case when p_kind = 'soap'
    then array['speciality', 'Choose the speciality.', 'complaint', 'Write the complaint.', 'diagnosis', 'Choose or type the diagnosis.', 'goal', 'Write the goal of the treatment.']
    else array['outside_by', 'Write who did the earlier assessment.', 'outside_date', 'Enter the date of the earlier assessment.', 'outside_findings', 'Write the main findings of the report.',
      'check_movement', 'Write what you found when you checked the movement today.', 'diagnosis', 'Choose or type the diagnosis.'] end;
begin
  for i in 1 .. array_length(v_need, 1) by 2 loop
    if length(trim(coalesce(p_answers->>v_need[i], ''))) < 2 then raise exception '%', v_need[i + 1] using errcode = '22023'; end if;
  end loop;
  if length(p_answers->>'diagnosis') > 120 then raise exception 'This diagnosis is too long.' using errcode = '22023'; end if;
  if p_answers->>'pain_now' !~ '^([0-9]|10)?$' then raise exception 'Choose the pain now, from 0 to 10.' using errcode = '22023'; end if;
  if v_warnings is null or jsonb_typeof(v_warnings) <> 'array' or jsonb_array_length(v_warnings) = 0 then
    raise exception 'Check the warning signs. Choose “None of these” if there are none.' using errcode = '22023';
  end if;
  if v_warnings <> '["none"]' and length(trim(coalesce(p_answers->>'warning_action', ''))) < 3 then
    raise exception 'Write what you decided about the warning signs.' using errcode = '22023';
  end if;
  if p_kind = 'outside' then
    if p_answers->>'outside_date' !~ '^\d{4}-\d\d-\d\d$' or (p_answers->>'outside_date')::date > current_date + 1 then
      raise exception 'The date of the earlier assessment cannot be in the future.' using errcode = '22023';
    end if;
    if jsonb_typeof(p_answers->'files') is distinct from 'array' or jsonb_array_length(p_answers->'files') = 0 then
      raise exception 'Add a photo or PDF of the report. Without the report, do a full assessment.' using errcode = '22023';
    end if;
    for v_file in select jsonb_array_elements_text(p_answers->'files') loop
      if left(v_file, length(p_folder)) <> p_folder or not exists (select 1 from storage.objects o where o.bucket_id = 'clinical-files' and o.name = v_file) then
        raise exception 'The report did not arrive. Please add it again.' using errcode = '22023';
      end if;
    end loop;
  end if;
end;
$$;

-- p_id null starts a new one. p_version is the version the person was looking at.
create function app_private.save_assessment(p_role text, p_patient_id uuid, p_id uuid, p_version integer, p_kind text, p_answers jsonb, p_finish boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_patient_access(p_role, p_patient_id, 'assessments.write');
  v_user uuid := auth.uid();
  v_old public.clinical_assessments%rowtype;
  v_plan public.treatment_plans%rowtype;
  v_id uuid := p_id;
  v_diagnosis text := trim(p_answers->>'diagnosis');
  v_new_finish boolean;
begin
  if p_kind is null or p_kind not in ('soap', 'outside') then raise exception 'Unsupported assessment.' using errcode = '22023'; end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then raise exception 'The assessment is empty.' using errcode = '22023'; end if;
  if length(p_answers::text) > 40000 then raise exception 'This assessment is too long.' using errcode = '22023'; end if;

  -- Two people saving at the same time wait for each other here.
  perform 1 from public.patients pt where pt.id = p_patient_id for update;
  if v_id is not null then
    select * into v_old from public.clinical_assessments c where c.id = v_id and c.patient_id = p_patient_id and c.workspace_id = v_workspace;
    if not found then raise exception 'This assessment was not found.' using errcode = 'P0002'; end if;
    if v_old.version is distinct from p_version then raise exception 'Somebody else has changed this assessment. Close it and open it again.' using errcode = '40001'; end if;
  elsif exists (select 1 from public.clinical_assessments c where c.patient_id = p_patient_id and c.finished_at is null) then
    raise exception 'An assessment of this patient is already started. Close this one and continue the other.' using errcode = '40001';
  end if;
  if v_old.finished_at is not null and v_old.kind <> p_kind then raise exception 'Start a new assessment for this.' using errcode = '22023'; end if;
  if p_finish or v_old.finished_at is not null then
    perform app_private.check_assessment(p_kind, p_answers, v_workspace || '/' || p_patient_id || '/assessment/');
  end if;
  v_new_finish := p_finish and v_old.finished_at is null;

  if v_id is null then
    insert into public.clinical_assessments (workspace_id, patient_id, therapist_id, kind, answers, saved_by, finished_at)
    values (v_workspace, p_patient_id, v_user, p_kind, p_answers, v_user, case when p_finish then now() end) returning id into v_id;
  else
    if v_old.finished_at is not null then
      if v_old.answers = p_answers then return jsonb_build_object('id', v_id, 'version', v_old.version, 'finished', true); end if;
      insert into public.clinical_assessment_versions (assessment_id, version, workspace_id, answers, saved_by, saved_at)
      values (v_id, v_old.version, v_workspace, v_old.answers, v_old.saved_by, v_old.saved_at);
    end if;
    update public.clinical_assessments set kind = p_kind, answers = p_answers, version = version + 1, saved_by = v_user, saved_at = now(),
      -- The person who finishes it is the person who assessed.
      therapist_id = case when v_new_finish then v_user else therapist_id end,
      assessment_date = case when v_new_finish then now() else assessment_date end,
      finished_at = coalesce(finished_at, case when p_finish then now() end)
    where id = v_id;
  end if;

  -- Part A decides the diagnosis. A correction of an older assessment does not touch the newer one.
  if (v_new_finish or (v_old.finished_at is not null and v_diagnosis is distinct from trim(v_old.answers->>'diagnosis')))
     and not exists (select 1 from public.clinical_assessments c where c.patient_id = p_patient_id and c.id <> v_id
       and c.finished_at > coalesce(v_old.finished_at, now())) then
    select * into v_plan from public.treatment_plans tp
    where tp.patient_id = p_patient_id and tp.workspace_id = v_workspace and tp.status = 'active' order by tp.created_at desc limit 1;
    if v_plan.id is not null and (v_plan.diagnosis = v_diagnosis or v_plan.assessment_id = v_id
       -- A provisional diagnosis from the booking, before any treatment, is replaced.
       or (v_plan.assessment_id is null and not exists (select 1 from public.session_records s where s.patient_id = p_patient_id))) then
      update public.treatment_plans set diagnosis = v_diagnosis, assessment_id = v_id where id = v_plan.id;
    else
      insert into public.treatment_plans (workspace_id, patient_id, therapist_id, assessment_id, diagnosis, interventions, start_date)
      values (v_workspace, p_patient_id, v_user, v_id, v_diagnosis, v_plan.interventions, app_private.clinic_today(v_workspace));
    end if;
  end if;

  -- The log says who did it and when, without the clinical text.
  if v_new_finish or v_old.finished_at is not null then
    perform app_private.log_staff_action(v_workspace, v_user, 'clinical_assessments', v_id, case when v_new_finish then 'assessment_finished' else 'assessment_changed' end,
      jsonb_build_object('patient_id', p_patient_id, 'kind', p_kind));
  end if;
  return (select jsonb_build_object('id', c.id, 'version', c.version, 'finished', c.finished_at is not null) from public.clinical_assessments c where c.id = v_id);
end;
$$;

create function public.assessment_states(p_role text) returns jsonb language sql stable set search_path = '' as $$ select app_private.assessment_states(p_role) $$;
create function public.patient_assessments(p_role text, p_patient_id uuid) returns jsonb language sql stable set search_path = '' as $$
  select app_private.patient_assessments(p_role, p_patient_id) $$;
create function public.save_assessment(p_role text, p_patient_id uuid, p_id uuid, p_version integer, p_kind text, p_answers jsonb, p_finish boolean) returns jsonb language sql set search_path = '' as $$
  select app_private.save_assessment(p_role, p_patient_id, p_id, p_version, p_kind, p_answers, p_finish) $$;

-- New functions are open by default, so close them and open only what the app and the storage rules call.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.proname in ('assessment_rule_start', 'assessment_state', 'require_assessed', 'check_assessed',
      'require_patient_access', 'can_use_assessment_file', 'assessment_states', 'patient_assessments', 'check_assessment', 'save_assessment')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname in ('can_use_assessment_file', 'assessment_states', 'patient_assessments', 'save_assessment') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end;
$$;
