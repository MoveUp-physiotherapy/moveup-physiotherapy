-- Measurements that can be repeated, so that the clinic sees the change since the start.
--
--   * The table clinical_outcome_measures already existed and was never used (0 rows). One row is one value of one side.
--   * The unit and the limits come from the database, so two units can never be mixed in one measure.
--   * A saved value is never changed. A wrong one is taken out with a reason, and the row stays.
--   * The first values come from the finished assessments, and the pain also from signed visit notes. They are read, not copied.
--   * Same people as the assessment: the owner, and the therapist of the patient with the switch "Assess patients". Never reception.
--
-- The list of measures is in src/lib/measures.js. A new kind also needs one line in measure_rule below.
-- No stored record is changed. Needs 20261230120000_visit_notes.
-- To undo: drop the new functions. The new columns can stay.

alter table public.clinical_outcome_measures
  add column set_id uuid,
  add column measure_key text,
  add column method text,
  add column instrument_version smallint not null default 1,
  add column removed_at timestamptz,
  add column removed_by uuid references public.profiles (id),
  add column removed_reason text,
  add constraint outcome_measure_side_check check (laterality in ('right', 'left'));
create unique index clinical_outcome_measures_once_idx on public.clinical_outcome_measures (set_id, measure_key, coalesce(laterality, ''));

-- Only the functions below reach the table.
revoke all on public.clinical_outcome_measures from anon, authenticated;

update app_private.role_permission_catalogue
set description = 'Read and write the assessment and the measurements of patients assigned to them, with the diagnosis. Without it, the owner has to assess each new patient.'
where permission = 'assessments.write';

-- The first word of the key is the kind of measure.
create function app_private.measure_rule(p_kind text, out unit text, out low numeric, out high numeric)
language sql immutable set search_path = '' as $$
  select v.unit, v.low, v.high from (values
    ('pain', 'out of 10', 0, 10), ('rom', 'degrees', -60, 200), ('strength', 'grade, 0 to 5', 0, 5),
    ('walk6', 'metres', 0, 1500), ('walk10', 'seconds', 0, 600), ('tug', 'seconds', 0, 600), ('chair30', 'times', 0, 100), ('onefoot', 'seconds', 0, 600),
    ('berg', 'out of 56', 0, 56), ('barthel', 'out of 100', 0, 100), ('grip', 'kg', 0, 150), ('hop', 'cm', 0, 1500), ('girth', 'cm', 0, 250), ('floor', 'cm', -40, 150), ('spo2', '%', 0, 100)
  ) v(kind, unit, low, high) where v.kind = p_kind;
$$;

-- assessments and notes give the values that were written there. The app picks the numbers out of them.
create function app_private.patient_measures(p_role text, p_patient_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_patient_access(p_role, p_patient_id, 'assessments.write');
begin
  return jsonb_build_object(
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

-- Saves everything that was measured at one time, or nothing. p_set_id is made by the app, so that sending twice saves once.
create function app_private.save_measures(p_role text, p_patient_id uuid, p_set_id uuid, p_items jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_patient_access(p_role, p_patient_id, 'assessments.write');
  v_item jsonb;
  v_rule record;
  v_value numeric;
  v_name text;
  v_count integer;
begin
  if p_set_id is null then raise exception 'This page is too old. Refresh it and try again.' using errcode = '22023'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Write at least one value.' using errcode = '22023'; end if;
  if jsonb_array_length(p_items) > 120 then raise exception 'These are too many values at one time.' using errcode = '22023'; end if;
  perform 1 from public.patients pt where pt.id = p_patient_id for update;
  select count(*) into v_count from public.clinical_outcome_measures m where m.set_id = p_set_id and m.patient_id = p_patient_id;
  if v_count > 0 then return v_count; end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_name := trim(coalesce(v_item->>'name', ''));
    select * into v_rule from app_private.measure_rule(split_part(v_item->>'key', ':', 1));
    if v_rule.unit is null or length(v_item->>'key') > 120 or length(v_name) not between 1 and 120 then raise exception 'Unknown measurement.' using errcode = '22023'; end if;
    if coalesce(v_item->>'value', '') !~ '^-?\d{1,4}(\.\d{1,2})?$' then raise exception '%: write a number.', v_name using errcode = '22023'; end if;
    v_value := (v_item->>'value')::numeric;
    if v_value < v_rule.low or v_value > v_rule.high then raise exception '%: % to % is possible.', v_name, v_rule.low, v_rule.high using errcode = '22023'; end if;
    if v_item->>'side' not in ('right', 'left') then raise exception 'Choose right or left.' using errcode = '22023'; end if;
    insert into public.clinical_outcome_measures (workspace_id, patient_id, therapist_id, set_id, measure_key, measure_name, body_region, laterality, method, unit, value_numeric)
    values (v_workspace, p_patient_id, auth.uid(), p_set_id, v_item->>'key', v_name, left(v_item->>'area', 60), v_item->>'side', left(v_item->>'method', 120), v_rule.unit, v_value);
  end loop;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'patient', p_patient_id, 'measured', jsonb_build_object('values', jsonb_array_length(p_items)));
  return jsonb_array_length(p_items);
end;
$$;

create function app_private.remove_measure(p_role text, p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_row public.clinical_outcome_measures%rowtype;
  v_workspace uuid;
begin
  select * into v_row from public.clinical_outcome_measures m where m.id = p_id for update;
  if not found then raise exception 'This patient is not assigned to you.' using errcode = '42501'; end if;
  v_workspace := app_private.require_patient_access(p_role, v_row.patient_id, 'assessments.write');
  if p_role <> 'owner' and v_row.therapist_id <> auth.uid() then raise exception 'Only the person who measured, or the owner, can take this out.' using errcode = '42501'; end if;
  if v_row.removed_at is not null then return; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Write a reason of at least 5 characters.' using errcode = '22023'; end if;
  update public.clinical_outcome_measures set removed_at = now(), removed_by = auth.uid(), removed_reason = left(trim(p_reason), 500) where id = p_id;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'patient', v_row.patient_id, 'measure_removed', jsonb_build_object('measure_id', p_id));
end;
$$;

-- The same as before, with the patient, so that measuring opens from the note.
create or replace function app_private.visit_note(p_role text, p_appointment_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_visit public.appointments%rowtype := app_private.note_visit(p_role, p_appointment_id);
begin
  return jsonb_build_object(
    'me', auth.uid(), 'patient_id', v_visit.patient_id, 'scheduled_start', v_visit.scheduled_start, 'status', v_visit.status, 'planned', v_visit.service_type,
    'patient_name', (select pt.full_name from public.patients pt where pt.id = v_visit.patient_id),
    'note', (select app_private.note_card(n) from public.visit_notes n where n.appointment_id = v_visit.id),
    'last', (select jsonb_build_object('scheduled_start', a.scheduled_start, 'answers', n.answers, 'signed_by', p.full_name)
      from public.visit_notes n join public.appointments a on a.id = n.appointment_id left join public.profiles p on p.id = n.signed_by
      where n.patient_id = v_visit.patient_id and n.workspace_id = v_visit.workspace_id and n.signed_at is not null and a.scheduled_start < v_visit.scheduled_start
      order by a.scheduled_start desc limit 1));
end;
$$;

create function public.patient_measures(p_role text, p_patient_id uuid) returns jsonb language sql stable set search_path = '' as $$ select app_private.patient_measures(p_role, p_patient_id) $$;
create function public.save_measures(p_role text, p_patient_id uuid, p_set_id uuid, p_items jsonb) returns integer language sql set search_path = '' as $$
  select app_private.save_measures(p_role, p_patient_id, p_set_id, p_items) $$;
create function public.remove_measure(p_role text, p_id uuid, p_reason text) returns void language sql set search_path = '' as $$ select app_private.remove_measure(p_role, p_id, p_reason) $$;

-- New functions are open by default, so close them and open only what the app calls.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.proname in ('measure_rule', 'patient_measures', 'save_measures', 'remove_measure')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname <> 'measure_rule' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end;
$$;
