-- A short note for every visit.
--
--   * The therapist of the visit, or the owner, writes the note. Reception never sees it.
--   * A draft is saved again and again while the person types. Signing locks it.
--   * A signed note is only corrected with a reason. The earlier text, the name and the time stay.
--   * The note is separate from the visit. A visit can be completed without a note, and undoing a completion keeps the note.
--   * Notes to finish: completed visits since this migration without a signed note, and every draft. Older visits are not asked for.
--
-- The answers are one JSON object. The questions are listed in src/lib/visitNote.js. The database checks only what a signed note needs.
-- This only adds: two tables, two switches for the owner and new functions. No stored record is changed.
-- Needs 20261225120000_soap_assessment. The monthly backup takes in both tables by itself.
-- To undo: drop the functions and the two tables. That also deletes the notes, so download a backup first.

create table public.visit_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  appointment_id uuid not null unique references public.appointments (id),
  patient_id uuid not null references public.patients (id),
  answers jsonb not null constraint visit_notes_answers_check check (jsonb_typeof(answers) = 'object' and length(answers::text) <= 20000),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  saved_by uuid references public.profiles (id),
  saved_at timestamptz not null default now(),
  signed_by uuid references public.profiles (id),
  signed_at timestamptz,
  constraint visit_notes_signed_check check ((signed_at is null) = (signed_by is null))
);
create index visit_notes_patient_idx on public.visit_notes (patient_id);
create index visit_notes_workspace_idx on public.visit_notes (workspace_id);

-- One row for each correction of a signed note. answers is the text before it.
create table public.visit_note_corrections (
  note_id uuid not null references public.visit_notes (id),
  version integer not null,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  answers jsonb not null,
  reason text not null,
  corrected_by uuid not null references public.profiles (id),
  corrected_at timestamptz not null default now(),
  primary key (note_id, version)
);
create index visit_note_corrections_workspace_idx on public.visit_note_corrections (workspace_id);

-- Only the functions below reach these tables, so nobody can change a signed note without a trace.
alter table public.visit_notes enable row level security;
alter table public.visit_note_corrections enable row level security;
revoke all on public.visit_notes, public.visit_note_corrections from public, anon, authenticated;

insert into app_private.role_permission_catalogue (role, permission, label, description, default_allowed, sort_order) values
  ('clinical_therapist', 'notes.write', 'Write visit notes', 'Write and sign the note of their own visits, and read the notes of patients assigned to them.', true, 33),
  ('visiting_therapist', 'notes.write', 'Write visit notes', 'Write and sign the note of their own visits, and read the notes of patients assigned to them.', true, 33);

-- The moment this migration runs.
do $$ begin
  execute format('create function app_private.note_rule_start() returns timestamptz language sql immutable set search_path = '''' as %L', format('select timestamptz %L', now()));
end $$;

-- ---------------------------------------------------------------------------
-- Helpers. They are closed to the app.
-- ---------------------------------------------------------------------------

-- The clinic of this person in this role. Reception never passes.
create function app_private.note_workspace(p_role text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if p_role = 'owner' then return app_private.require_owner(auth.uid()); end if;
  if p_role in ('clinical_therapist', 'visiting_therapist') then return app_private.require_role(p_role, 'notes.write'); end if;
  raise exception 'You do not have access to this.' using errcode = '42501';
end;
$$;

-- The visit, if this person may write its note: the owner, or the therapist of the visit.
create function app_private.note_visit(p_role text, p_appointment_id uuid)
returns public.appointments language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.note_workspace(p_role);
  v_visit public.appointments%rowtype;
begin
  select * into v_visit from public.appointments a where a.id = p_appointment_id and a.workspace_id = v_workspace
    and (p_role = 'owner' or (a.therapist_id = auth.uid() and app_private.therapist_role_for(a.visit_type) = p_role));
  if not found then raise exception 'This visit is not assigned to you.' using errcode = '42501'; end if;
  return v_visit;
end;
$$;

create function app_private.check_note(p_answers jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  v_need text[] := array['feel', 'Choose how the patient is today.', 'given', 'Write the treatment that you gave.', 'response', 'Choose how the patient was after the treatment.', 'next', 'Choose what comes next.'];
begin
  for i in 1 .. array_length(v_need, 1) by 2 loop
    if length(trim(coalesce(p_answers->>v_need[i], ''))) < 2 then raise exception '%', v_need[i + 1] using errcode = '22023'; end if;
  end loop;
  if p_answers->>'response' = 'Worse' and length(trim(coalesce(p_answers->>'response_note', ''))) < 3 then
    raise exception 'Write what got worse and what you did.' using errcode = '22023';
  end if;
  if p_answers->>'pain_now' !~ '^([0-9]|10)?$' or p_answers->>'pain_after' !~ '^([0-9]|10)?$' then
    raise exception 'Choose the pain from 0 to 10.' using errcode = '22023';
  end if;
end;
$$;

-- One note as the app reads it. The corrections are newest first.
create function app_private.note_card(p_note public.visit_notes)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p_note.id is null then null else jsonb_build_object(
    'answers', p_note.answers, 'version', p_note.version, 'saved_at', p_note.saved_at,
    'saved_by', (select p.full_name from public.profiles p where p.id = p_note.saved_by),
    'signed_at', p_note.signed_at, 'signed_by', (select p.full_name from public.profiles p where p.id = p_note.signed_by),
    'corrections', (select coalesce(jsonb_agg(jsonb_build_object('version', c.version, 'answers', c.answers, 'reason', c.reason, 'by', p.full_name, 'at', c.corrected_at) order by c.version desc), '[]')
      from public.visit_note_corrections c left join public.profiles p on p.id = c.corrected_by where c.note_id = p_note.id)) end;
$$;

-- ---------------------------------------------------------------------------
-- What the app calls
-- ---------------------------------------------------------------------------

-- states: 'signed' or 'draft' for each visit of the last 100 days that has a note. todo: the notes to finish, oldest first.
create function app_private.visit_note_states(p_role text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.note_workspace(p_role);
begin
  return jsonb_build_object(
    'states', (select coalesce(jsonb_object_agg(a.id, case when n.signed_at is null then 'draft' else 'signed' end), '{}')
      from public.visit_notes n join public.appointments a on a.id = n.appointment_id
      where n.workspace_id = v_workspace and a.scheduled_start > now() - interval '100 days'
        and (p_role = 'owner' or (a.therapist_id = auth.uid() and app_private.therapist_role_for(a.visit_type) = p_role))),
    'todo', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'patient_id', a.patient_id, 'patient_name', pt.full_name, 'scheduled_start', a.scheduled_start,
        'therapist', t.full_name, 'started', n.id is not null) order by a.scheduled_start), '[]')
      from public.appointments a join public.patients pt on pt.id = a.patient_id
      left join public.profiles t on t.id = a.therapist_id left join public.visit_notes n on n.appointment_id = a.id
      where a.workspace_id = v_workspace and n.signed_at is null
        and ((a.status = 'completed' and a.scheduled_start >= app_private.note_rule_start()) or (n.id is not null and a.status in ('requested', 'confirmed', 'completed')))
        and (p_role = 'owner' or (a.therapist_id = auth.uid() and app_private.therapist_role_for(a.visit_type) = p_role))));
end;
$$;

-- What the note window needs: the visit, its note, and the last signed note before it.
create function app_private.visit_note(p_role text, p_appointment_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_visit public.appointments%rowtype := app_private.note_visit(p_role, p_appointment_id);
begin
  return jsonb_build_object(
    'me', auth.uid(), 'scheduled_start', v_visit.scheduled_start, 'status', v_visit.status, 'planned', v_visit.service_type,
    'patient_name', (select pt.full_name from public.patients pt where pt.id = v_visit.patient_id),
    'note', (select app_private.note_card(n) from public.visit_notes n where n.appointment_id = v_visit.id),
    'last', (select jsonb_build_object('scheduled_start', a.scheduled_start, 'answers', n.answers, 'signed_by', p.full_name)
      from public.visit_notes n join public.appointments a on a.id = n.appointment_id left join public.profiles p on p.id = n.signed_by
      where n.patient_id = v_visit.patient_id and n.workspace_id = v_visit.workspace_id and n.signed_at is not null and a.scheduled_start < v_visit.scheduled_start
      order by a.scheduled_start desc limit 1));
end;
$$;

-- All notes of one patient, newest visit first. A therapist sees the signed notes, and drafts only of their own visits.
create function app_private.patient_notes(p_role text, p_patient_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_patient_access(p_role, p_patient_id, 'notes.write');
begin
  return (select coalesce(jsonb_agg(app_private.note_card(n) || jsonb_build_object('appointment_id', a.id, 'scheduled_start', a.scheduled_start,
      'therapist', t.full_name, 'mine', mine.yes) order by a.scheduled_start desc), '[]')
    from public.visit_notes n join public.appointments a on a.id = n.appointment_id left join public.profiles t on t.id = a.therapist_id
    cross join lateral (select p_role = 'owner' or (a.therapist_id = auth.uid() and app_private.therapist_role_for(a.visit_type) = p_role) as yes) mine
    where n.patient_id = p_patient_id and n.workspace_id = v_workspace and (n.signed_at is not null or mine.yes));
end;
$$;

-- Saves the draft, or signs it. p_version is the version that this page saved or read last, null for a new note.
create function app_private.save_visit_note(p_role text, p_appointment_id uuid, p_version integer, p_answers jsonb, p_sign boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_visit public.appointments%rowtype := app_private.note_visit(p_role, p_appointment_id);
  v_user uuid := auth.uid();
  v_old public.visit_notes%rowtype;
  v_new public.visit_notes%rowtype;
  v_sign boolean := coalesce(p_sign, false);
begin
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then raise exception 'The note is empty.' using errcode = '22023'; end if;
  if length(p_answers::text) > 20000 then raise exception 'This note is too long.' using errcode = '22023'; end if;
  if v_visit.scheduled_start > now() + interval '1 hour' then raise exception 'You can write the note when the visit starts.' using errcode = '22023'; end if;
  if v_visit.status not in ('requested', 'confirmed', 'completed') then raise exception 'This visit did not take place, so it has no note.' using errcode = '22023'; end if;
  if v_sign then perform app_private.check_note(p_answers); end if;

  -- Two pages saving at the same time wait for each other here.
  perform 1 from public.appointments a where a.id = v_visit.id for update;
  select * into v_old from public.visit_notes n where n.appointment_id = v_visit.id;
  -- The answer to an earlier save can get lost on a weak connection. The same text sent again is not a conflict.
  if v_old.id is not null and v_old.answers = p_answers and (v_old.signed_at is not null) = v_sign then
    return jsonb_build_object('version', v_old.version, 'saved_at', v_old.saved_at);
  end if;
  if v_old.signed_at is not null then raise exception 'This note is already signed. Use “Correct this note”.' using errcode = '40001'; end if;
  if v_old.version is distinct from p_version and v_old.answers is distinct from p_answers then
    raise exception 'This note was changed on another phone or computer.' using errcode = '40001';
  end if;

  if v_old.id is null then
    insert into public.visit_notes (workspace_id, appointment_id, patient_id, answers, saved_by, signed_by, signed_at)
    values (v_visit.workspace_id, v_visit.id, v_visit.patient_id, p_answers, v_user, case when v_sign then v_user end, case when v_sign then now() end) returning * into v_new;
  else
    update public.visit_notes set answers = p_answers, version = version + 1, saved_by = v_user, saved_at = now(),
      signed_by = case when v_sign then v_user end, signed_at = case when v_sign then now() end
    where id = v_old.id returning * into v_new;
  end if;
  -- The log says who did it and when, without the clinical text.
  if v_sign then perform app_private.log_staff_action(v_visit.workspace_id, v_user, 'visit_note', v_new.id, 'note_signed', jsonb_build_object('patient_id', v_visit.patient_id)); end if;
  return jsonb_build_object('version', v_new.version, 'saved_at', v_new.saved_at);
end;
$$;

create function app_private.correct_visit_note(p_role text, p_appointment_id uuid, p_version integer, p_answers jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_visit public.appointments%rowtype := app_private.note_visit(p_role, p_appointment_id);
  v_user uuid := auth.uid();
  v_old public.visit_notes%rowtype;
begin
  select * into v_old from public.visit_notes n where n.appointment_id = v_visit.id for update;
  if v_old.signed_at is null then raise exception 'This note is not signed yet.' using errcode = '22023'; end if;
  if v_old.version is distinct from p_version then raise exception 'Somebody else has corrected this note. Close it and open it again.' using errcode = '40001'; end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then raise exception 'The note is empty.' using errcode = '22023'; end if;
  if length(p_answers::text) > 20000 then raise exception 'This note is too long.' using errcode = '22023'; end if;
  if v_old.answers = p_answers then raise exception 'Nothing is changed.' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Write a reason of at least 5 characters.' using errcode = '22023'; end if;
  if length(p_reason) > 500 then raise exception 'This reason is too long.' using errcode = '22023'; end if;
  perform app_private.check_note(p_answers);

  insert into public.visit_note_corrections (note_id, version, workspace_id, answers, reason, corrected_by)
  values (v_old.id, v_old.version, v_old.workspace_id, v_old.answers, trim(p_reason), v_user);
  update public.visit_notes set answers = p_answers, version = version + 1, saved_by = v_user, saved_at = now() where id = v_old.id;
  perform app_private.log_staff_action(v_visit.workspace_id, v_user, 'visit_note', v_old.id, 'note_corrected', jsonb_build_object('patient_id', v_visit.patient_id));
  return jsonb_build_object('version', v_old.version + 1);
end;
$$;

create function public.visit_note_states(p_role text) returns jsonb language sql stable set search_path = '' as $$ select app_private.visit_note_states(p_role) $$;
create function public.visit_note(p_role text, p_appointment_id uuid) returns jsonb language sql stable set search_path = '' as $$ select app_private.visit_note(p_role, p_appointment_id) $$;
create function public.patient_notes(p_role text, p_patient_id uuid) returns jsonb language sql stable set search_path = '' as $$ select app_private.patient_notes(p_role, p_patient_id) $$;
create function public.save_visit_note(p_role text, p_appointment_id uuid, p_version integer, p_answers jsonb, p_sign boolean) returns jsonb language sql set search_path = '' as $$
  select app_private.save_visit_note(p_role, p_appointment_id, p_version, p_answers, p_sign) $$;
create function public.correct_visit_note(p_role text, p_appointment_id uuid, p_version integer, p_answers jsonb, p_reason text) returns jsonb language sql set search_path = '' as $$
  select app_private.correct_visit_note(p_role, p_appointment_id, p_version, p_answers, p_reason) $$;

-- New functions are open by default, so close them and open only what the app calls.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.proname in ('note_rule_start', 'note_workspace', 'note_visit', 'check_note', 'note_card',
      'visit_note_states', 'visit_note', 'patient_notes', 'save_visit_note', 'correct_visit_note')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname in ('visit_note_states', 'visit_note', 'patient_notes', 'save_visit_note', 'correct_visit_note') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end;
$$;
