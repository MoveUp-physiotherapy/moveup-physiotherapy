-- Analytics for the clinic owner: diagnoses, patients, referral sources, team workload and research.
-- Needs 20261224060000_clinic_roles and 20261224090000_attendance_and_check_ins first. It does not need the
-- session billing migration, and works the same before and after it.
--
-- What is counted
--   * A patient counts in a period when they completed at least one session in it (session_records).
--   * The diagnosis of a session is the one that was recorded on that day. When the diagnosis was written only
--     after the first sessions, those sessions take the first diagnosis. A patient whose diagnosis changed counts
--     once under each, so the diagnoses can add up to more than the number of patients.
--   * Days follow the clinic's time zone.
--
-- Privacy
--   * Every function checks that the person is the owner of the clinic. All other roles are refused.
--   * analytics_overview and team_workload return counts only, never a patient's name or phone number.
--   * analytics_patients returns names, and each call is written to workspace_audit_log.
--   * analytics_export has no names, phone numbers, addresses, exact dates or record ids. It hides a diagnosis,
--     age group or year shared by fewer than 5 patients in the file, and a treatment that fewer than 5 patients of
--     the clinic ever had. A rare or hand-written text can point to one person.
--
-- Safe for existing records: it adds one table and new functions, and changes no existing row.
-- To undo: drop the functions named at the end of this file and public.patient_research_consents.

create table public.patient_research_consents (
  patient_id uuid primary key references public.patients(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  may_use_data boolean not null,
  may_contact boolean not null,
  asked_on date not null,
  note text check (length(note) <= 300),
  recorded_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index patient_research_consents_workspace_idx on public.patient_research_consents (workspace_id);
alter table public.patient_research_consents enable row level security;
revoke all on public.patient_research_consents from anon, authenticated;

create index if not exists session_records_workspace_date_idx on public.session_records (workspace_id, session_date);
create index if not exists session_records_patient_date_idx on public.session_records (patient_id, session_date);
create index if not exists treatment_plans_patient_idx on public.treatment_plans (patient_id);

-- ---------------------------------------------------------------------------
-- Helpers. They do no access check, so nobody can call them directly.
-- ---------------------------------------------------------------------------

-- Fewer patients than this could point to one person, so such a group never leaves in an export.
create function app_private.analytics_smallest_group() returns integer language sql immutable set search_path = '' as $$ select 5 $$;

create function app_private.clinic_zone(p_workspace uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select s.timezone from public.clinic_settings s where s.workspace_id = p_workspace), 'Asia/Kolkata');
$$;

-- Hand-written names differ in capital letters and spaces, but mean the same diagnosis. The most used spelling is shown.
create function app_private.name_key(p_name text)
returns text language sql immutable set search_path = '' as $$ select lower(regexp_replace(trim(p_name), '\s+', ' ', 'g')) $$;

-- Older records use other words for the same source.
create function app_private.referral_name(p_source text)
returns text language sql immutable set search_path = '' as $$
  select case trim(p_source) when 'Doctor' then 'Doctor referral' when 'Friend or family' then 'Family or friend'
    when '' then 'Not recorded' else coalesce(trim(p_source), 'Not recorded') end;
$$;

create function app_private.check_period(p_from date, p_to date)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Choose a first day and a last day.' using errcode = '22023'; end if;
end;
$$;

-- Every completed session of the clinic that matches the filters. An empty filter means all.
create function app_private.analytics_sessions(p_workspace uuid, p_from date, p_to date, p_diagnoses text[], p_therapist uuid, p_referral text)
returns table (session_id uuid, patient_id uuid, therapist_id uuid, day date, diagnosis text, diagnosis_key text, treatment text, referral text)
language sql stable security definer set search_path = '' as $$
  with zone as (select app_private.clinic_zone(p_workspace) as name)
  select s.id, s.patient_id, s.therapist_id, d.day, dx.diagnosis, app_private.name_key(dx.diagnosis), a.service_type, app_private.referral_name(pt.referral_source)
  from public.session_records s
  cross join zone z
  cross join lateral (select (s.session_date at time zone z.name)::date as day) d
  join public.patients pt on pt.id = s.patient_id
  join public.appointments a on a.id = s.appointment_id
  left join lateral (
    select tp.diagnosis from public.treatment_plans tp
    cross join lateral (select coalesce(tp.start_date, (tp.created_at at time zone z.name)::date) as since) b
    where tp.patient_id = s.patient_id and tp.workspace_id = p_workspace and tp.status <> 'draft' and trim(tp.diagnosis) <> ''
    order by b.since <= d.day desc, case when b.since <= d.day then b.since end desc nulls last, case when b.since <= d.day then tp.created_at end desc nulls last, b.since, tp.created_at
    limit 1) dx on true
  where s.workspace_id = p_workspace
    and s.session_date >= p_from::timestamp at time zone z.name and s.session_date < (p_to + 1)::timestamp at time zone z.name
    and (p_therapist is null or s.therapist_id = p_therapist)
    and (p_referral is null or app_private.referral_name(pt.referral_source) = app_private.referral_name(p_referral))
    and (p_diagnoses is null or app_private.name_key(dx.diagnosis) in (select app_private.name_key(x) from unnest(p_diagnoses) x));
$$;

-- ---------------------------------------------------------------------------
-- Counts only
-- ---------------------------------------------------------------------------

create function app_private.analytics_overview(p_from date, p_to date, p_diagnoses text[], p_therapist uuid, p_referral text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_zone text := app_private.clinic_zone(v_workspace);
begin
  perform app_private.check_period(p_from, p_to);
  return (
    with hit as materialized (select * from app_private.analytics_sessions(v_workspace, p_from, p_to, p_diagnoses, p_therapist, p_referral)),
    -- New means that the very first session at this clinic, with any therapist, is in this period.
    fresh as materialized (
      select h.patient_id from (select distinct x.patient_id from hit x) h
      where (select (min(s.session_date) at time zone v_zone)::date from public.session_records s where s.patient_id = h.patient_id) >= p_from)
    select jsonb_build_object(
      'patients', (select count(distinct h.patient_id) from hit h),
      'new_patients', (select count(*) from fresh),
      'sessions', (select count(*) from hit),
      'without_diagnosis', (select count(distinct h.patient_id) from hit h where h.diagnosis is null),
      'diagnoses', (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'patients', g.patients, 'new_patients', g.fresh, 'sessions', g.sessions) order by g.patients desc, g.sessions desc, g.name), '[]')
        from (select mode() within group (order by trim(h.diagnosis)) as name, count(distinct h.patient_id) as patients, count(*) as sessions,
            count(distinct h.patient_id) filter (where h.patient_id in (select f.patient_id from fresh f)) as fresh
          from hit h where h.diagnosis is not null group by h.diagnosis_key) g),
      'months', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(m.first_day, 'YYYY-MM'), 'patients', coalesce(g.patients, 0), 'sessions', coalesce(g.sessions, 0)) order by m.first_day), '[]')
        from (select generate_series(date_trunc('month', greatest(p_from, (select min(h.day) from hit h))::timestamp), date_trunc('month', p_to::timestamp), interval '1 month')::date as first_day) m
        left join (select date_trunc('month', h.day::timestamp)::date as first_day, count(distinct h.patient_id) as patients, count(*) as sessions from hit h group by 1) g using (first_day)),
      'therapists', (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'patients', g.patients, 'sessions', g.sessions) order by g.patients desc, g.sessions desc, g.name), '[]')
        from (select p.full_name as name, count(distinct h.patient_id) as patients, count(*) as sessions
          from hit h join public.profiles p on p.id = h.therapist_id group by p.id, p.full_name) g),
      'referrals', (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'patients', g.patients, 'new_patients', g.fresh, 'sessions', g.sessions) order by g.patients desc, g.sessions desc, g.name), '[]')
        from (select h.referral as name, count(distinct h.patient_id) as patients, count(*) as sessions,
            count(distinct h.patient_id) filter (where h.patient_id in (select f.patient_id from fresh f)) as fresh
          from hit h group by h.referral) g),
      'treatments', (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'patients', g.patients, 'sessions', g.sessions) order by g.patients desc, g.sessions desc, g.name), '[]')
        from (select mode() within group (order by trim(t)) as name, count(distinct h.patient_id) as patients, count(distinct h.session_id) as sessions
          from hit h cross join lateral unnest(string_to_array(h.treatment, ', ')) t where trim(t) <> '' group by app_private.name_key(t)) g),
      -- Choices for the filters. They do not depend on the filters.
      'choices', jsonb_build_object(
        'diagnoses', (select coalesce(jsonb_agg(d.name order by d.name), '[]') from (select mode() within group (order by trim(tp.diagnosis)) as name from public.treatment_plans tp
          where tp.workspace_id = v_workspace and tp.status <> 'draft' and trim(tp.diagnosis) <> '' group by app_private.name_key(tp.diagnosis)) d),
        'therapists', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]') from public.profiles p
          where p.workspace_id = v_workspace and exists (select 1 from public.session_records s where s.therapist_id = p.id and s.workspace_id = v_workspace)),
        'referrals', (select coalesce(jsonb_agg(r.name order by r.name), '[]') from (select distinct app_private.referral_name(pt.referral_source) as name
          from public.patients pt where pt.workspace_id = v_workspace) r))));
end;
$$;

-- One row for each person and each place of work, so clinic work and home visits are never mixed.
create function app_private.team_workload(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_zone text := app_private.clinic_zone(v_workspace);
  v_start timestamptz;
  v_end timestamptz;
begin
  perform app_private.check_period(p_from, p_to);
  v_start := p_from::timestamp at time zone v_zone;
  v_end := (p_to + 1)::timestamp at time zone v_zone;
  return (select coalesce(jsonb_agg(to_jsonb(w) order by w.place, w.name), '[]') from (
    select p.id, p.full_name as name, v.place, a.visits, a.completed, a.open, a.no_show, a.cancelled, a.patients, a.treatment_minutes,
      n.next_visits, n.next_minutes, c.clinic_minutes, c.missing_time_out,
      (select count(*) from public.patients pt where pt.assigned_therapist = p.id and pt.workspace_id = v_workspace) as assigned_patients
    from public.profiles p
    cross join unnest(array['clinic', 'home']) v(place)
    cross join lateral (
      select count(*) filter (where x.status in ('requested', 'confirmed', 'completed', 'no_show')) as visits,
        count(*) filter (where x.status = 'completed') as completed, count(*) filter (where x.status in ('requested', 'confirmed')) as open,
        count(*) filter (where x.status = 'no_show') as no_show, count(*) filter (where x.status = 'cancelled') as cancelled,
        count(distinct x.patient_id) filter (where x.status = 'completed') as patients,
        coalesce(round(sum(extract(epoch from x.scheduled_end - x.scheduled_start)) filter (where x.status = 'completed') / 60), 0)::integer as treatment_minutes
      from public.appointments x where x.workspace_id = v_workspace and x.therapist_id = p.id and x.visit_type = v.place
        and x.scheduled_start >= v_start and x.scheduled_start < v_end) a
    cross join lateral (
      select count(*) as next_visits, coalesce(round(sum(extract(epoch from x.scheduled_end - x.scheduled_start)) / 60), 0)::integer as next_minutes
      from public.appointments x where x.workspace_id = v_workspace and x.therapist_id = p.id and x.visit_type = v.place
        and x.status in ('requested', 'confirmed') and x.scheduled_start >= now() and x.scheduled_start < now() + interval '7 days') n
    -- Same rule as on the attendance page: only closed shifts have a known length.
    cross join lateral (
      select case when v.place = 'clinic' then coalesce(round(sum(extract(epoch from s.time_out - s.time_in)) / 60), 0)::integer end as clinic_minutes,
        count(*) filter (where s.time_out is null and (s.missed_time_out or s.time_in < now() - app_private.longest_shift())) as missing_time_out
      from public.staff_attendance s where v.place = 'clinic' and s.workspace_id = v_workspace and s.user_id = p.id and s.time_in >= v_start and s.time_in < v_end) c
    where p.workspace_id = v_workspace and p.role <> 'patient'
      and (a.visits + a.cancelled + n.next_visits > 0 or c.clinic_minutes > 0 or c.missing_time_out > 0
        or (p.is_active and exists (select 1 from public.staff_role_assignments r where r.user_id = p.id and r.role = app_private.therapist_role_for(v.place))))
  ) w);
end;
$$;

-- ---------------------------------------------------------------------------
-- Names. Every call is written to the audit log.
-- ---------------------------------------------------------------------------

create function app_private.analytics_filters(p_from date, p_to date, p_diagnoses text[], p_therapist uuid, p_referral text)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('from', p_from, 'to', p_to, 'diagnoses', p_diagnoses, 'therapist_id', p_therapist, 'referral', p_referral));
$$;

-- p_contact_only returns only patients who agreed to be contacted about research.
create function app_private.analytics_patients(p_from date, p_to date, p_diagnoses text[], p_therapist uuid, p_referral text, p_contact_only boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_rows jsonb;
begin
  perform app_private.check_period(p_from, p_to);
  select coalesce(jsonb_agg(to_jsonb(r) order by r.last_day desc, r.full_name), '[]') into v_rows from (
    select pt.id, pt.full_name, pt.phone, g.diagnoses, g.treatments, g.sessions, g.first_day, g.last_day, g.therapists,
      (select nullif(trim(tp.treatment_goals), '') from public.treatment_plans tp where tp.patient_id = pt.id and tp.workspace_id = v_workspace
        and tp.status = 'active' order by tp.created_at desc limit 1) as goals,
      case when c.patient_id is not null then jsonb_build_object('may_use_data', c.may_use_data, 'may_contact', c.may_contact, 'asked_on', c.asked_on, 'note', c.note) end as consent
    from (
      select h.patient_id, count(*) as sessions, min(h.day) as first_day, max(h.day) as last_day,
        coalesce(jsonb_agg(distinct trim(h.diagnosis)) filter (where h.diagnosis is not null), '[]') as diagnoses,
        jsonb_agg(distinct p.full_name) as therapists,
        (select coalesce(jsonb_agg(t.name order by t.used desc, t.name), '[]') from (
          select trim(x) as name, count(*) as used from unnest(array_agg(h.treatment)) one cross join lateral unnest(string_to_array(one, ', ')) x where trim(x) <> '' group by trim(x)) t) as treatments
      from app_private.analytics_sessions(v_workspace, p_from, p_to, p_diagnoses, p_therapist, p_referral) h
      join public.profiles p on p.id = h.therapist_id group by h.patient_id) g
    join public.patients pt on pt.id = g.patient_id
    left join public.patient_research_consents c on c.patient_id = pt.id
    where not coalesce(p_contact_only, false) or c.may_contact) r;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, action, after_data)
  values (v_workspace, auth.uid(), 'analytics', case when p_contact_only then 'research_contacts_viewed' else 'patient_list_viewed' end,
    app_private.analytics_filters(p_from, p_to, p_diagnoses, p_therapist, p_referral) || jsonb_build_object('patients', jsonb_array_length(v_rows)));
  return v_rows;
end;
$$;

-- What the patient answered when the clinic asked about research. Both null removes the answer.
create function app_private.save_research_consent(p_patient_id uuid, p_may_use_data boolean, p_may_contact boolean, p_asked_on date, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_old public.patient_research_consents%rowtype;
begin
  perform 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace for update;
  if not found then raise exception 'Patient not found.' using errcode = 'P0002'; end if;
  select * into v_old from public.patient_research_consents c where c.patient_id = p_patient_id;
  if p_may_use_data is null and p_may_contact is null then
    delete from public.patient_research_consents where patient_id = p_patient_id;
  else
    if p_asked_on is null or p_asked_on > app_private.clinic_day(v_workspace, now()) then raise exception 'Enter the day when the patient answered.' using errcode = '22023'; end if;
    if length(p_note) > 300 then raise exception 'This note is too long.' using errcode = '22023'; end if;
    insert into public.patient_research_consents (patient_id, workspace_id, may_use_data, may_contact, asked_on, note, recorded_by)
    values (p_patient_id, v_workspace, coalesce(p_may_use_data, false), coalesce(p_may_contact, false), p_asked_on, nullif(trim(p_note), ''), auth.uid())
    on conflict (patient_id) do update set may_use_data = excluded.may_use_data, may_contact = excluded.may_contact, asked_on = excluded.asked_on,
      note = excluded.note, recorded_by = excluded.recorded_by, updated_at = now();
  end if;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
  values (v_workspace, auth.uid(), 'patient', p_patient_id, 'research_consent_changed',
    case when v_old.patient_id is not null then jsonb_build_object('may_use_data', v_old.may_use_data, 'may_contact', v_old.may_contact, 'asked_on', v_old.asked_on) end,
    jsonb_build_object('may_use_data', p_may_use_data, 'may_contact', p_may_contact, 'asked_on', p_asked_on));
end;
$$;

-- ---------------------------------------------------------------------------
-- Research
-- ---------------------------------------------------------------------------

-- How many patients match, and what they answered. Counts only.
create function app_private.research_summary(p_from date, p_to date, p_diagnoses text[], p_therapist uuid, p_referral text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(auth.uid());
begin
  perform app_private.check_period(p_from, p_to);
  return (select jsonb_build_object('patients', count(*), 'may_use_data', count(*) filter (where c.may_use_data), 'may_contact', count(*) filter (where c.may_contact),
      'refused_data', count(*) filter (where not c.may_use_data), 'not_asked', count(*) filter (where c.patient_id is null), 'smallest_group', app_private.analytics_smallest_group())
    from (select distinct h.patient_id from app_private.analytics_sessions(v_workspace, p_from, p_to, p_diagnoses, p_therapist, p_referral) h) m
    left join public.patient_research_consents c on c.patient_id = m.patient_id);
end;
$$;

-- p_kind 'counts': totals for a report that can be shared.
-- p_kind 'cases': one line for each patient without anything that names them. It needs a study name, the ethics committee's
-- approval number and the ground for using the data: 'consent' (only patients who agreed) or 'waiver' (the committee waived
-- consent). A patient who refused is left out in both.
create function app_private.analytics_export(p_kind text, p_from date, p_to date, p_diagnoses text[], p_therapist uuid, p_referral text,
  p_study text, p_approval text, p_basis text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_min integer := app_private.analytics_smallest_group();
  v_study text := nullif(trim(p_study), '');
  v_approval text := nullif(trim(p_approval), '');
  v_result jsonb;
  v_patients integer;
begin
  perform app_private.check_period(p_from, p_to);
  if p_kind is null or p_kind not in ('counts', 'cases') then raise exception 'Choose what to download.' using errcode = '22023'; end if;
  if p_kind = 'cases' then
    if v_study is null or length(v_study) not between 3 and 200 then raise exception 'Enter the name of the study.' using errcode = '22023'; end if;
    if v_approval is null or length(v_approval) not between 3 and 100 then raise exception 'Enter the approval number from the ethics committee.' using errcode = '22023'; end if;
    if p_basis is null or p_basis not in ('consent', 'waiver') then raise exception 'Choose why the clinic may use this data.' using errcode = '22023'; end if;
  end if;

  if p_kind = 'counts' then
    with hit as materialized (select * from app_private.analytics_sessions(v_workspace, p_from, p_to, p_diagnoses, p_therapist, p_referral)),
    named as (
      select 'Diagnosis' as section, 1 as place, h.patient_id, h.diagnosis_key as key, trim(h.diagnosis) as name from hit h where h.diagnosis is not null
      union all select 'Treatment', 2, h.patient_id, app_private.name_key(t), trim(t) from hit h cross join lateral unnest(string_to_array(h.treatment, ', ')) t where trim(t) <> ''
      union all select 'Referral source', 3, h.patient_id, h.referral, h.referral from hit h),
    sized as (select n.*, (select count(distinct x.patient_id) from named x where x.section = n.section and x.key = n.key) >= v_min as large from named n),
    grouped as (
      select s.section, s.place, not s.large as small, case when s.large then mode() within group (order by s.name) else 'All smaller groups together' end as name, count(distinct s.patient_id) as patients
      from sized s group by s.section, s.place, s.large, case when s.large then s.key end)
    select jsonb_build_object('smallest_group', v_min,
      'patients', (select case when count(distinct h.patient_id) >= v_min and not exists (select 1 from grouped g where g.small and g.patients < v_min) then count(distinct h.patient_id) end from hit h),
      'rows', (select coalesce(jsonb_agg(jsonb_build_object('section', g.section, 'name', g.name, 'patients', case when g.patients >= v_min then g.patients end)
        order by g.place, g.small, g.patients desc, g.name), '[]') from grouped g)),
      (select count(distinct h.patient_id) from hit h) into v_result, v_patients;
  else
    with hit as materialized (
      select h.* from app_private.analytics_sessions(v_workspace, p_from, p_to, p_diagnoses, p_therapist, p_referral) h
      left join public.patient_research_consents c on c.patient_id = h.patient_id
      where case when p_basis = 'consent' then coalesce(c.may_use_data, false) else coalesce(c.may_use_data, true) end),
    one as (
      select h.patient_id, count(*) as sessions, min(h.day) as first_day, max(h.day) as last_day, (array_agg(h.diagnosis_key order by h.day desc, h.session_id))[1] as key
      from hit h group by h.patient_id),
    spelled as (select h.diagnosis_key as key, mode() within group (order by trim(h.diagnosis)) as name from hit h group by h.diagnosis_key),
    aged as (
      select o.*, sp.name, extract(year from o.first_day)::integer as year,
        case when a.years is null or a.years < 0 then null when a.years < 18 then 'Under 18' when a.years >= 80 then '80 and above'
          when a.years < 30 then '18 to 29' else (a.years / 10 * 10) || ' to ' || (a.years / 10 * 10 + 9) end as age
      from one o join public.patients pt on pt.id = o.patient_id left join spelled sp on sp.key = o.key
      cross join lateral (select extract(year from age(o.first_day, pt.date_of_birth))::integer as years) a),
    s1 as (select a.*, case when a.key is null then 'Not recorded' when count(*) over (partition by a.key) >= v_min then a.name else 'Other diagnosis' end as diagnosis from aged a),
    s2 as (select s.*, case when count(*) over (partition by s.diagnosis, s.age) >= v_min then s.age end as age_group from s1 s),
    s3 as (select s.*, case when count(*) over (partition by s.diagnosis, s.age_group, s.year) >= v_min then s.year end as start_year from s2 s),
    given as (select distinct h.patient_id, app_private.name_key(t) as key, trim(t) as name from hit h cross join lateral unnest(string_to_array(h.treatment, ', ')) t where trim(t) <> ''),
    -- A treatment is named when at least 5 patients of the clinic had it at any time. Hand-written text about one person never is.
    common as (
      select app_private.name_key(t) as key, mode() within group (order by trim(t)) as name
      from public.session_records s join public.appointments a on a.id = s.appointment_id cross join lateral unnest(string_to_array(a.service_type, ', ')) t
      where s.workspace_id = v_workspace group by 1 having count(distinct s.patient_id) >= v_min),
    listed as (select g.patient_id, jsonb_agg(distinct coalesce(c.name, 'Other treatment')) as treatments from given g left join common c on c.key = g.key group by g.patient_id)
    select coalesce(jsonb_agg(jsonb_build_object('case', r.number, 'diagnosis', r.diagnosis, 'age_group', r.age_group, 'start_year', r.start_year, 'sessions', r.sessions,
        'weeks', (r.last_day - r.first_day) / 7,
        'treatments', coalesce(l.treatments, '[]'))
      order by r.number), '[]'), count(*) into v_result, v_patients
    -- The order is drawn again for every download, so a case number leads back to nobody.
    from (select s.*, row_number() over (order by gen_random_uuid()) as number from s3 s) r left join listed l on l.patient_id = r.patient_id;
    if v_patients < v_min then
      raise exception 'Only % patient(s) can be used, and a file needs at least %. A smaller group could point to a person. Choose longer dates or more diagnoses.', v_patients, v_min using errcode = '22023';
    end if;
    v_result := jsonb_build_object('smallest_group', v_min, 'rows', v_result);
  end if;

  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, action, after_data, reason)
  values (v_workspace, auth.uid(), 'analytics', case p_kind when 'cases' then 'research_data_exported' else 'counts_exported' end,
    app_private.analytics_filters(p_from, p_to, p_diagnoses, p_therapist, p_referral)
      || jsonb_strip_nulls(jsonb_build_object('patients', v_patients, 'approval', case when p_kind = 'cases' then v_approval end, 'basis', case when p_kind = 'cases' then p_basis end)),
    case when p_kind = 'cases' then v_study end);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- What the app can call
-- ---------------------------------------------------------------------------

create function public.analytics_overview(p_from date, p_to date, p_diagnoses text[] default null, p_therapist uuid default null, p_referral text default null)
  returns jsonb language sql stable set search_path = '' as $$ select app_private.analytics_overview(p_from, p_to, p_diagnoses, p_therapist, p_referral) $$;
create function public.team_workload(p_from date, p_to date) returns jsonb language sql stable set search_path = '' as $$ select app_private.team_workload(p_from, p_to) $$;
create function public.analytics_patients(p_from date, p_to date, p_diagnoses text[] default null, p_therapist uuid default null, p_referral text default null, p_contact_only boolean default false)
  returns jsonb language sql set search_path = '' as $$ select app_private.analytics_patients(p_from, p_to, p_diagnoses, p_therapist, p_referral, p_contact_only) $$;
create function public.save_research_consent(p_patient_id uuid, p_may_use_data boolean, p_may_contact boolean, p_asked_on date, p_note text)
  returns void language sql set search_path = '' as $$ select app_private.save_research_consent(p_patient_id, p_may_use_data, p_may_contact, p_asked_on, p_note) $$;
create function public.research_summary(p_from date, p_to date, p_diagnoses text[] default null, p_therapist uuid default null, p_referral text default null)
  returns jsonb language sql stable set search_path = '' as $$ select app_private.research_summary(p_from, p_to, p_diagnoses, p_therapist, p_referral) $$;
create function public.analytics_export(p_kind text, p_from date, p_to date, p_diagnoses text[] default null, p_therapist uuid default null, p_referral text default null,
  p_study text default null, p_approval text default null, p_basis text default null)
  returns jsonb language sql set search_path = '' as $$ select app_private.analytics_export(p_kind, p_from, p_to, p_diagnoses, p_therapist, p_referral, p_study, p_approval, p_basis) $$;

-- Close everything first (new functions are open by default), then open only what is needed.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.proname in (
      'analytics_smallest_group', 'clinic_zone', 'name_key', 'referral_name', 'check_period', 'analytics_sessions', 'analytics_filters',
      'analytics_overview', 'team_workload', 'analytics_patients', 'save_research_consent', 'research_summary', 'analytics_export')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname in ('analytics_overview', 'team_workload', 'analytics_patients', 'save_research_consent', 'research_summary', 'analytics_export') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end;
$$;
