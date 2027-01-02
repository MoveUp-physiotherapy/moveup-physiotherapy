-- Courses of treatment. A patient who comes back with another problem gets a new course, so that the two are not mixed.
--
--   * A course is one row of session_plans, which until now held only the planned sessions. Sessions are counted per course
--     by the same rule as before: a course runs from its first day until the next course starts.
--   * A course can have the name of the problem, and a date on which the patient should be assessed again.
--   * A new problem needs its own assessment before the next treatment. The earlier diagnosis and treatment are closed, not erased.
--   * When a treatment ends, the result can be written: goals reached, better, no change, worse, or sent to a doctor.
--   * The owner, and the therapist of the patient with the switch "Assess patients". Reception sees none of this.
--     Only the owner sets the number of planned sessions.
--
-- A patient has one course at a time. No stored record is changed. Needs 20261231090000_repeat_measurements.
-- To undo: put back assessment_state from 20261225120000, delete_session_plan from 20261224120000 and patient_measures from
-- 20261231090000, and drop the new functions. The new columns can stay.

alter table public.session_plans
  alter column total_sessions drop not null,
  add column problem text constraint session_plans_problem_check check (length(problem) between 2 and 120),
  add column new_problem boolean not null default false,
  add column review_on date;
comment on table public.session_plans is 'One row for each course of treatment: its problem, first day and planned sessions.';

alter table public.treatment_stops
  add column result text constraint treatment_stops_result_check check (result in ('goals_met', 'better', 'same', 'worse', 'referred')),
  add column result_note text constraint treatment_stops_result_note_check check (length(result_note) <= 1000),
  add column result_by uuid references public.profiles (id),
  add column result_at timestamptz;

-- Diagnosis and treatment that were closed because this course started, so that removing the course brings them back.
alter table public.treatment_plans add column closed_by_course uuid references public.session_plans (id) on delete set null;
create index treatment_plans_closed_by_course_idx on public.treatment_plans (closed_by_course) where closed_by_course is not null;

-- ---------------------------------------------------------------------------
-- Helpers. They do no access check, so nobody can call them directly.
-- ---------------------------------------------------------------------------

-- The moment a course begins: the moment it was written, or the first minute of its day when that is another day.
create function app_private.course_start(p_course public.session_plans)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select case when p_course.starts_on = app_private.clinic_day(p_course.workspace_id, p_course.created_at) then p_course.created_at
    else p_course.starts_on::timestamp at time zone app_private.clinic_zone(p_course.workspace_id) end;
$$;

-- The course that started the present problem. Empty for a patient who only had one problem.
create function app_private.problem_course(p_patient uuid)
returns public.session_plans language sql stable security definer set search_path = '' as $$
  select sp from public.session_plans sp where sp.patient_id = p_patient and sp.new_problem order by sp.starts_on desc limit 1;
$$;

-- The same as before, but for a new problem only an assessment since its start counts.
create or replace function app_private.assessment_state(p_patient uuid)
returns text language sql stable security definer set search_path = '' as $$
  with problem as (select app_private.course_start(app_private.problem_course(p_patient)) as since)
  select case
    when exists (select 1 from public.clinical_assessments c, problem where c.patient_id = p_patient and c.finished_at is not null
      and (problem.since is null or c.finished_at >= problem.since)) then 'done'
    when (select since from problem) is null and exists (select 1 from public.appointments a where a.patient_id = p_patient and a.status not in ('cancelled', 'no_show')
      and a.scheduled_start < app_private.assessment_rule_start() and a.created_at < app_private.assessment_rule_start()) then 'earlier'
    when exists (select 1 from public.clinical_assessments c where c.patient_id = p_patient and c.finished_at is null) then 'draft'
    else 'needed' end;
$$;

-- All courses of a patient, the newest first. The first one may have no row, when nobody planned it: then id is empty.
create function app_private.course_list(p_patient uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with pt as (select p.id, p.workspace_id, p.created_at from public.patients p where p.id = p_patient),
  done as (select s.therapist_id, app_private.clinic_day(pt.workspace_id, s.session_date) as day from public.session_records s join pt on pt.id = s.patient_id),
  saved as (select sp.id, sp.problem, sp.new_problem, sp.total_sessions, sp.review_on, sp.starts_on, app_private.course_start(sp) as since from public.session_plans sp where sp.patient_id = p_patient),
  listed as (
    select * from saved
    union all
    select null, null, false, null, null, coalesce((select min(day) from done), app_private.clinic_day(pt.workspace_id, pt.created_at)), '-infinity'::timestamptz from pt
    where not exists (select 1 from saved) or exists (select 1 from done where day < (select min(starts_on) from saved))
  ),
  course as (
    select l.*, row_number() over w as no, case when row_number() over w = 1 then '-infinity'::date else l.starts_on end as from_day,
      case when row_number() over w = 1 then '-infinity'::timestamptz else l.since end as from_at,
      coalesce(lead(l.starts_on) over w, 'infinity') as next_day, coalesce(lead(l.since) over w, 'infinity') as next_at
    from listed l window w as (order by l.starts_on, l.id nulls first)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'no', c.no, 'problem', c.problem, 'new_problem', c.new_problem, 'starts_on', c.starts_on,
    'next_on', case when c.next_day <> 'infinity' then c.next_day end, 'planned', c.total_sessions, 'review_on', c.review_on,
    'done', (select count(*) from done where done.day >= c.from_day and done.day < c.next_day),
    'therapists', (select coalesce(jsonb_agg(distinct p.full_name), '[]') from done join public.profiles p on p.id = done.therapist_id where done.day >= c.from_day and done.day < c.next_day),
    'diagnosis', coalesce(a.answers->>'diagnosis', (select tp.diagnosis from public.treatment_plans tp where tp.patient_id = p_patient and tp.status <> 'draft'
      and tp.created_at >= c.from_at and tp.created_at < c.next_at order by tp.created_at desc limit 1)),
    'goal', a.answers->>'goal', 'end', e.item) order by c.no desc), '[]')
  from course c
  left join lateral (select x.answers from public.clinical_assessments x where x.patient_id = p_patient and x.finished_at >= c.from_at and x.finished_at < c.next_at
    order by x.finished_at desc limit 1) a on true
  -- A restarted treatment has not ended, unless another course came after it.
  left join lateral (select jsonb_build_object('id', s.id, 'kind', s.kind, 'on', s.stopped_on, 'reason', s.reason, 'result', s.result, 'note', s.result_note, 'by', p.full_name) as item
    from public.treatment_stops s left join public.profiles p on p.id = s.result_by
    where s.patient_id = p_patient and s.created_at >= c.from_at and s.created_at < c.next_at
      and (s.restarted_at is null or (c.next_day <> 'infinity' and not exists (select 1 from done where done.day > s.stopped_on and done.day < c.next_day)))
    order by s.created_at desc limit 1) e on true;
$$;

-- ---------------------------------------------------------------------------
-- What the app calls
-- ---------------------------------------------------------------------------

create function app_private.patient_courses(p_role text, p_patient_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app_private.require_patient_access(p_role, p_patient_id, 'assessments.write');
  return app_private.course_list(p_patient_id);
end;
$$;

-- p_start: 'new' for another problem, 'more' for more sessions of the same problem, or 'first' to write down the course that is already running.
-- With p_id, that course is corrected and p_start is not used.
create function app_private.save_course(p_role text, p_patient_id uuid, p_id uuid, p_start text, p_problem text, p_starts_on date, p_planned integer, p_review_on date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_patient_access(p_role, p_patient_id, 'assessments.write');
  v_today date := app_private.clinic_today(v_workspace);
  v_problem text := nullif(trim(p_problem), '');
  v_old public.session_plans%rowtype;
  v_id uuid := p_id;
  v_new boolean := p_id is null and p_start = 'new';
  v_last date;
begin
  if p_id is null and (p_start is null or p_start not in ('new', 'more', 'first')) then raise exception 'Choose what this course is for.' using errcode = '22023'; end if;
  if p_starts_on is null then raise exception 'Choose the first day of this course.' using errcode = '22023'; end if;
  if length(v_problem) not between 2 and 120 then raise exception 'Write the problem in 2 to 120 characters.' using errcode = '22023'; end if;
  if p_planned not between 1 and 500 then raise exception 'Enter the number of sessions, from 1 to 500.' using errcode = '22023'; end if;
  if p_review_on < p_starts_on then raise exception 'The date to assess again must be after the first day.' using errcode = '22023'; end if;
  perform 1 from public.patients pt where pt.id = p_patient_id for update;

  if p_id is not null then
    select * into v_old from public.session_plans sp where sp.id = p_id and sp.patient_id = p_patient_id for update;
    if not found then raise exception 'This course was not found. Refresh the page.' using errcode = 'P0002'; end if;
  end if;
  if p_role <> 'owner' and p_planned is distinct from v_old.total_sessions then raise exception 'Only the owner can change the planned sessions.' using errcode = '42501'; end if;
  if (v_new or v_old.new_problem) and v_problem is null then raise exception 'Write the new problem.' using errcode = '22023'; end if;
  if (v_new or v_old.new_problem) and p_starts_on > v_today then raise exception 'A new problem starts today or earlier.' using errcode = '22023'; end if;
  select max(sp.starts_on) into v_last from public.session_plans sp where sp.patient_id = p_patient_id and sp.id is distinct from p_id
    and (p_id is null or sp.starts_on < v_old.starts_on);
  if p_id is null and p_start = 'first' and v_last is not null then raise exception 'This patient already has a course. Refresh the page.' using errcode = '22023'; end if;
  if p_starts_on <= v_last then
    raise exception 'The course before this one started on %. Choose a later day, or correct that course.', to_char(v_last, 'FMDD Mon YYYY') using errcode = '22023';
  end if;
  if p_id is not null and exists (select 1 from public.session_plans sp where sp.patient_id = p_patient_id and sp.starts_on > v_old.starts_on and sp.starts_on <= p_starts_on) then
    raise exception 'The next course starts before this day.' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.session_plans (workspace_id, patient_id, problem, new_problem, total_sessions, starts_on, review_on, created_by)
    values (v_workspace, p_patient_id, v_problem, v_new, p_planned, p_starts_on, p_review_on, auth.uid()) returning id into v_id;
    if p_start <> 'first' then
      -- A new course means that the patient is back.
      perform app_private.unlink_stopped_visits((app_private.close_treatment_stop(p_patient_id)).id);
    end if;
    if v_new then
      update public.treatment_plans tp set status = 'completed', closed_by_course = v_id
      where tp.patient_id = p_patient_id and tp.status = 'active'
        and tp.created_at < (select app_private.course_start(sp) from public.session_plans sp where sp.id = v_id);
    end if;
  else
    update public.session_plans set problem = v_problem, total_sessions = p_planned, starts_on = p_starts_on, review_on = p_review_on, updated_at = now() where id = p_id;
  end if;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
  values (v_workspace, auth.uid(), 'session_plan', v_id, case when p_id is null then 'course_started' else 'course_changed' end,
    case when p_id is not null then jsonb_build_object('total_sessions', v_old.total_sessions, 'starts_on', v_old.starts_on, 'review_on', v_old.review_on) end,
    jsonb_build_object('patient_id', p_patient_id, 'new_problem', v_new or v_old.new_problem, 'total_sessions', p_planned, 'starts_on', p_starts_on, 'review_on', p_review_on));
  return v_id;
end;
$$;

-- The same as before. A new problem that was started by mistake brings the earlier diagnosis and treatment back.
create or replace function app_private.delete_session_plan(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_old public.session_plans%rowtype;
begin
  select * into v_old from public.session_plans sp where sp.id = p_id and sp.workspace_id = v_workspace for update;
  if not found then raise exception 'This plan was not found.' using errcode = 'P0002'; end if;
  if v_old.new_problem then
    if exists (select 1 from public.clinical_assessments c where c.patient_id = v_old.patient_id and c.finished_at >= app_private.course_start(v_old)) then
      raise exception 'This problem is already assessed, so the course stays. You can correct its name and dates.' using errcode = '22023';
    end if;
    update public.treatment_plans set status = 'active' where closed_by_course = p_id and status = 'completed';
  end if;
  delete from public.session_plans sp where sp.id = p_id;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data)
  values (v_workspace, auth.uid(), 'session_plan', p_id, 'session_plan_removed',
    jsonb_build_object('patient_id', v_old.patient_id, 'total_sessions', v_old.total_sessions, 'starts_on', v_old.starts_on));
end;
$$;

-- The result of a treatment that has ended. It can be written later, and corrected.
create function app_private.save_course_result(p_role text, p_stop_id uuid, p_result text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_stop public.treatment_stops%rowtype;
  v_workspace uuid;
begin
  select * into v_stop from public.treatment_stops s where s.id = p_stop_id;
  if not found then raise exception 'This patient is not assigned to you.' using errcode = '42501'; end if;
  v_workspace := app_private.require_patient_access(p_role, v_stop.patient_id, 'assessments.write');
  if p_result is null or p_result not in ('goals_met', 'better', 'same', 'worse', 'referred') then raise exception 'Choose the result.' using errcode = '22023'; end if;
  if length(trim(p_note)) > 1000 then raise exception 'This note is too long.' using errcode = '22023'; end if;
  update public.treatment_stops set result = p_result, result_note = nullif(trim(p_note), ''), result_by = auth.uid(), result_at = now() where id = p_stop_id;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
  values (v_workspace, auth.uid(), 'treatment_stops', p_stop_id, 'treatment_result', case when v_stop.result is not null then jsonb_build_object('result', v_stop.result, 'note', v_stop.result_note) end,
    jsonb_build_object('patient_id', v_stop.patient_id, 'result', p_result));
end;
$$;

-- Ends the treatment and writes the result, in one step. Returns how many coming visits were cancelled.
create function app_private.finish_course(p_patient_id uuid, p_result text, p_note text)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer := app_private.end_treatment('owner', p_patient_id, 'completed', 'Treatment completed');
begin
  perform app_private.save_course_result('owner', (select s.id from public.treatment_stops s where s.patient_id = p_patient_id and s.restarted_at is null), p_result, p_note);
  return v_count;
end;
$$;

-- Patients in treatment whose date to assess again has come, and who were not assessed or measured since. Three days early is fine. { patient: date }
create function app_private.due_reviews(p_role text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_user uuid := auth.uid();
begin
  if p_role = 'owner' then v_workspace := app_private.require_owner(v_user);
  elsif p_role in ('clinical_therapist', 'visiting_therapist') then v_workspace := app_private.require_role(p_role, 'assessments.write');
  else raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(pt.id, sp.review_on), '{}')
    from public.patients pt
    join lateral (select x.review_on, greatest(x.starts_on + 1, x.review_on - 3) as from_day from public.session_plans x where x.patient_id = pt.id and x.starts_on <= app_private.clinic_today(v_workspace) order by x.starts_on desc limit 1) sp on true
    where pt.workspace_id = v_workspace and sp.review_on <= app_private.clinic_today(v_workspace)
      and not exists (select 1 from public.treatment_stops s where s.patient_id = pt.id and s.restarted_at is null)
      and not exists (select 1 from public.clinical_assessments c where c.patient_id = pt.id and app_private.clinic_day(v_workspace, c.finished_at) >= sp.from_day)
      and not exists (select 1 from public.clinical_outcome_measures m where m.patient_id = pt.id and m.removed_at is null and app_private.clinic_day(v_workspace, m.measured_at) >= sp.from_day)
      and (p_role = 'owner' or pt.assigned_therapist = v_user or exists (select 1 from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user
        and a.status in ('requested', 'confirmed') and app_private.therapist_role_for(a.visit_type) = p_role)));
end;
$$;

-- The same as before, with the first day of the present problem, so that the change is counted from there.
create or replace function app_private.patient_measures(p_role text, p_patient_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_patient_access(p_role, p_patient_id, 'assessments.write');
begin
  return jsonb_build_object(
    'since', (select sp.starts_on::timestamp at time zone app_private.clinic_zone(v_workspace) from app_private.problem_course(p_patient_id) sp),
    'assessments', (select coalesce(jsonb_agg(jsonb_build_object('at', c.finished_at, 'by', p.full_name, 'answers', c.answers) order by c.finished_at), '[]')
      from public.clinical_assessments c left join public.profiles p on p.id = c.therapist_id
      where c.patient_id = p_patient_id and c.workspace_id = v_workspace and c.finished_at is not null),
    'notes', case when p_role = 'owner' or app_private.role_allows(v_workspace, p_role, 'notes.write') then
      (select coalesce(jsonb_agg(jsonb_build_object('at', a.scheduled_start, 'by', p.full_name, 'pain', n.answers->>'pain_now') order by a.scheduled_start), '[]')
        from public.visit_notes n join public.appointments a on a.id = n.appointment_id left join public.profiles p on p.id = n.signed_by
        where n.patient_id = p_patient_id and n.workspace_id = v_workspace and n.signed_at is not null and n.answers->>'pain_now' <> '') else '[]' end,
    'measured', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'key', m.measure_key, 'name', m.measure_name, 'side', m.laterality, 'value', m.value_numeric, 'unit', m.unit,
        'method', m.method, 'at', m.measured_at, 'by', p.full_name, 'mine', p_role = 'owner' or m.therapist_id = auth.uid()) order by m.measured_at, m.measure_key, m.laterality desc), '[]')
      from public.clinical_outcome_measures m left join public.profiles p on p.id = m.therapist_id
      where m.patient_id = p_patient_id and m.workspace_id = v_workspace and m.measure_key is not null and m.removed_at is null));
end;
$$;

create function public.patient_courses(p_role text, p_patient_id uuid) returns jsonb language sql stable set search_path = '' as $$ select app_private.patient_courses(p_role, p_patient_id) $$;
create function public.save_course(p_role text, p_patient_id uuid, p_id uuid, p_start text, p_problem text, p_starts_on date, p_planned integer, p_review_on date) returns uuid language sql set search_path = '' as $$
  select app_private.save_course(p_role, p_patient_id, p_id, p_start, p_problem, p_starts_on, p_planned, p_review_on) $$;
create function public.save_course_result(p_role text, p_stop_id uuid, p_result text, p_note text) returns void language sql set search_path = '' as $$
  select app_private.save_course_result(p_role, p_stop_id, p_result, p_note) $$;
create function public.finish_course(p_patient_id uuid, p_result text, p_note text) returns integer language sql set search_path = '' as $$ select app_private.finish_course(p_patient_id, p_result, p_note) $$;
create function public.due_reviews(p_role text) returns jsonb language sql stable set search_path = '' as $$ select app_private.due_reviews(p_role) $$;

-- New functions are open by default, so close them and open only what the app calls.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.proname in ('course_start', 'problem_course', 'course_list', 'patient_courses', 'save_course', 'save_course_result', 'finish_course', 'due_reviews')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname not in ('course_start', 'problem_course', 'course_list') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end;
$$;
