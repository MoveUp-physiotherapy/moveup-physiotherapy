-- Separate logins for clinic roles: receptionist, clinical therapist, visiting therapist.
--
-- How access works
--   * Clinic owners keep profiles.role 'admin' (or 'physiotherapist' for a practice they own).
--     Every existing table policy continues to work for them without any change.
--   * All other staff get profiles.role 'staff'. app_private.current_workspace_id() returns null for
--     them, so every existing table policy, and every later one built the same way, denies them.
--     They reach data only through the functions below, which check the role, the owner's on/off
--     switches and the assignment, and return only the columns that role needs.
--   * One person has one login and can hold several roles in staff_role_assignments.
--
-- Safe for existing records: it adds tables, functions and two columns with a default. No row is
-- removed, and the version of the app that is live today keeps working for the owner after this runs.

-- ---------------------------------------------------------------------------
-- Tables and columns
-- ---------------------------------------------------------------------------

alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'physiotherapist', 'staff', 'patient'));

create table public.staff_role_assignments (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('receptionist', 'clinical_therapist', 'visiting_therapist')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);
create index staff_role_assignments_workspace_idx on public.staff_role_assignments (workspace_id, role);

-- Only the owner's changes are stored. A missing row means the default from the catalogue.
create table public.workspace_role_permissions (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  role text not null,
  permission text not null,
  allowed boolean not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, role, permission)
);

create table app_private.role_permission_catalogue (
  role text not null,
  permission text not null,
  label text not null,
  description text not null,
  default_allowed boolean not null,
  sort_order integer not null,
  primary key (role, permission)
);
alter table public.workspace_role_permissions add constraint workspace_role_permissions_known
  foreign key (role, permission) references app_private.role_permission_catalogue (role, permission) on delete cascade;

insert into app_private.role_permission_catalogue (role, permission, label, description, default_allowed, sort_order) values
  ('receptionist', 'bookings.manage', 'Website bookings', 'See new requests from the website, mark them contacted, or dismiss them.', true, 10),
  ('receptionist', 'patients.manage', 'Register and edit patients', 'Add patients and change their contact details, referral source and session fee.', true, 20),
  ('receptionist', 'appointments.create', 'Add appointments', 'Book a visit and choose the therapist.', true, 30),
  ('receptionist', 'appointments.edit', 'Reschedule appointments', 'Change the date, time, therapist or place, and confirm a visit.', true, 40),
  ('receptionist', 'appointments.cancel', 'Cancel appointments', 'Cancel a visit or mark a no-show. A reason is always asked.', true, 50),
  ('receptionist', 'payments.record', 'Record payments', 'Enter money received from a patient. Totals and reports stay hidden.', false, 60),
  ('clinical_therapist', 'patients.view', 'See assigned patients', 'A list of the patients assigned to them.', true, 10),
  ('clinical_therapist', 'patients.phone', 'See phone number', 'Phone number of patients assigned to them.', true, 20),
  ('clinical_therapist', 'patients.diagnosis', 'See diagnosis', 'Diagnosis of patients assigned to them.', true, 30),
  ('clinical_therapist', 'visits.complete', 'Mark sessions completed', 'Close their own clinic sessions. The charge is not shown to them.', true, 40),
  ('visiting_therapist', 'patients.view', 'See assigned patients', 'A list of the patients assigned to them.', true, 10),
  ('visiting_therapist', 'patients.phone', 'See phone number', 'Phone number of patients assigned to them.', true, 20),
  ('visiting_therapist', 'patients.diagnosis', 'See diagnosis', 'Diagnosis of patients assigned to them.', true, 30),
  ('visiting_therapist', 'visits.complete', 'Mark visits completed', 'Close their own home visits. The charge is not shown to them.', true, 40);

-- The hash of the temporary password. While the account still has it, a new password is needed.
create table app_private.staff_temporary_passwords (
  user_id uuid primary key references auth.users(id) on delete cascade,
  password_hash text not null,
  created_at timestamptz not null default now()
);

alter table app_private.role_permission_catalogue enable row level security;
alter table app_private.staff_temporary_passwords enable row level security;
revoke all on app_private.role_permission_catalogue, app_private.staff_temporary_passwords from public, anon, authenticated;

alter table public.staff_role_assignments enable row level security;
alter table public.workspace_role_permissions enable row level security;
revoke all on public.staff_role_assignments, public.workspace_role_permissions from anon, authenticated;
grant select on public.staff_role_assignments, public.workspace_role_permissions to authenticated;
create policy staff_role_assignments_owner_read on public.staff_role_assignments for select to authenticated
  using (workspace_id = (select app_private.current_workspace_id()));
create policy workspace_role_permissions_owner_read on public.workspace_role_permissions for select to authenticated
  using (workspace_id = (select app_private.current_workspace_id()));

-- All visits recorded so far are home visits.
alter table public.appointments add column visit_type text not null default 'home'
  constraint appointments_visit_type_check check (visit_type in ('home', 'clinic'));
alter table public.patient_visit_schedules add column visit_type text not null default 'home'
  constraint patient_visit_schedules_visit_type_check check (visit_type in ('home', 'clinic'));
create index if not exists appointments_therapist_start_idx on public.appointments (therapist_id, scheduled_start);

-- Row level security does not cover TRUNCATE, and the app never needs these three rights.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Checks used by every function
-- ---------------------------------------------------------------------------

create function app_private.is_workspace_owner(p_user uuid, p_workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    join public.workspaces w on w.id = p.workspace_id
    where p.id = p_user and p.workspace_id = p_workspace and p.is_active
      and (p.role = 'admin' or (p.role = 'physiotherapist' and w.owner_user_id = p.id))
  );
$$;

create function app_private.require_owner(p_user uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid;
begin
  select p.workspace_id into v_workspace from public.profiles p where p.id = p_user;
  if v_workspace is null or not app_private.is_workspace_owner(p_user, v_workspace) then
    raise exception 'Only the clinic owner can do this.' using errcode = '42501';
  end if;
  return v_workspace;
end;
$$;

create function app_private.must_change_password(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from app_private.staff_temporary_passwords t
    join auth.users u on u.id = t.user_id
    where t.user_id = p_user and u.encrypted_password = t.password_hash
  );
$$;

create function app_private.role_allows(p_workspace uuid, p_role text, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select coalesce(o.allowed, c.default_allowed)
    from app_private.role_permission_catalogue c
    left join public.workspace_role_permissions o
      on o.workspace_id = p_workspace and o.role = c.role and o.permission = c.permission
    where c.role = p_role and c.permission = p_permission
  ), false);
$$;

-- Returns the clinic of the signed-in person, or stops if they do not hold this role right now.
create function app_private.require_role(p_role text, p_permission text default null)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_workspace uuid;
begin
  select p.workspace_id into v_workspace
  from public.profiles p
  join public.staff_role_assignments r on r.user_id = p.id and r.workspace_id = p.workspace_id
  where p.id = v_user and p.is_active and r.role = p_role;
  if v_workspace is null then
    raise exception 'You do not have access to this.' using errcode = '42501';
  end if;
  if app_private.must_change_password(v_user) then
    raise exception 'Please set your own password first.' using errcode = '42501';
  end if;
  if p_permission is not null and not app_private.role_allows(v_workspace, p_role, p_permission) then
    raise exception 'The clinic owner has switched this off for your role.' using errcode = '42501';
  end if;
  return v_workspace;
end;
$$;

create function app_private.therapist_role_for(p_visit_type text)
returns text language sql immutable set search_path = '' as $$
  select case p_visit_type when 'clinic' then 'clinical_therapist' else 'visiting_therapist' end;
$$;

create function app_private.log_staff_action(p_workspace uuid, p_actor uuid, p_entity text, p_id uuid, p_action text, p_after jsonb default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, entity_id, action, after_data)
  values (p_workspace, p_actor, p_entity, p_id, p_action, p_after);
$$;

-- A visit or a patient can be given only to a person who will see it on their own screen.
create function app_private.enforce_therapist_assignment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_therapist uuid;
  v_name text;
  v_active boolean;
begin
  if tg_table_name = 'patients' then
    v_therapist := new.assigned_therapist;
    if tg_op = 'UPDATE' and new.assigned_therapist is not distinct from old.assigned_therapist then return new; end if;
  else
    v_therapist := new.therapist_id;
    if tg_op = 'UPDATE' and new.therapist_id is not distinct from old.therapist_id
       and new.visit_type is not distinct from old.visit_type then return new; end if;
  end if;
  if v_therapist is null or app_private.is_workspace_owner(v_therapist, new.workspace_id) then return new; end if;

  select p.full_name, p.is_active into v_name, v_active
  from public.profiles p where p.id = v_therapist and p.workspace_id = new.workspace_id;
  if not found or not v_active then
    raise exception 'This therapist is not active in your clinic.' using errcode = '23514';
  end if;
  if tg_table_name = 'patients' then
    if not exists (select 1 from public.staff_role_assignments r where r.user_id = v_therapist
                   and r.role in ('clinical_therapist', 'visiting_therapist')) then
      raise exception '% is not a therapist.', v_name using errcode = '23514';
    end if;
  elsif not exists (select 1 from public.staff_role_assignments r where r.user_id = v_therapist
                    and r.role = app_private.therapist_role_for(new.visit_type)) then
    raise exception '% does not have the % role.', v_name,
      case new.visit_type when 'clinic' then 'clinical therapist' else 'visiting therapist' end using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger enforce_therapist_assignment before insert or update of therapist_id, visit_type on public.appointments
  for each row execute function app_private.enforce_therapist_assignment();
create trigger enforce_therapist_assignment before insert or update of therapist_id, visit_type on public.patient_visit_schedules
  for each row execute function app_private.enforce_therapist_assignment();
create trigger enforce_therapist_assignment before insert or update of assigned_therapist on public.patients
  for each row execute function app_private.enforce_therapist_assignment();

-- ---------------------------------------------------------------------------
-- Everyone: who am I and what can I open?
-- ---------------------------------------------------------------------------

create function app_private.my_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', p.id,
    'name', coalesce(nullif(p.greeting_name, ''), p.full_name),
    'full_name', p.full_name,
    'clinic_name', coalesce(s.clinic_name, w.name),
    'is_owner', app_private.is_workspace_owner(p.id, p.workspace_id),
    'must_change_password', app_private.must_change_password(p.id),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'role', r.role,
        'permissions', (select coalesce(jsonb_agg(c.permission order by c.sort_order), '[]') from app_private.role_permission_catalogue c
                        where c.role = r.role and app_private.role_allows(p.workspace_id, r.role, c.permission))
      ) order by r.role)
      from public.staff_role_assignments r where r.user_id = p.id and r.workspace_id = p.workspace_id
    ), '[]'))
  from public.profiles p
  join public.workspaces w on w.id = p.workspace_id
  left join public.clinic_settings s on s.workspace_id = p.workspace_id
  where p.id = auth.uid() and p.is_active;
$$;

-- ---------------------------------------------------------------------------
-- Owner: team and role switches
-- ---------------------------------------------------------------------------

create function app_private.team_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(auth.uid());
begin
  return jsonb_build_object(
    'staff', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'full_name', p.full_name, 'phone', p.phone, 'email', u.email,
        'is_active', p.is_active, 'last_sign_in_at', u.last_sign_in_at,
        'is_owner', app_private.is_workspace_owner(p.id, v_workspace),
        'must_change_password', app_private.must_change_password(p.id),
        'roles', (select coalesce(jsonb_agg(r.role order by r.role), '[]') from public.staff_role_assignments r where r.user_id = p.id),
        'open_visits', (select count(*) from public.appointments a where a.therapist_id = p.id and a.workspace_id = v_workspace and a.status in ('requested', 'confirmed')),
        'assigned_patients', (select count(*) from public.patients pt where pt.assigned_therapist = p.id and pt.workspace_id = v_workspace)
      ) order by p.is_active desc, p.created_at), '[]')
      from public.profiles p join auth.users u on u.id = p.id
      where p.workspace_id = v_workspace and p.role <> 'patient'),
    'permissions', (select jsonb_agg(jsonb_build_object(
        'role', c.role, 'permission', c.permission, 'label', c.label, 'description', c.description,
        'allowed', app_private.role_allows(v_workspace, c.role, c.permission)
      ) order by c.role, c.sort_order) from app_private.role_permission_catalogue c)
  );
end;
$$;

create function app_private.set_role_permission(p_role text, p_permission text, p_allowed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(auth.uid());
begin
  insert into public.workspace_role_permissions (workspace_id, role, permission, allowed, updated_by)
  values (v_workspace, p_role, p_permission, p_allowed, auth.uid())
  on conflict (workspace_id, role, permission)
    do update set allowed = excluded.allowed, updated_by = excluded.updated_by, updated_at = now();
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'role_permission', null, 'role_permission_changed',
    jsonb_build_object('role', p_role, 'permission', p_permission, 'allowed', p_allowed));
end;
$$;

create function app_private.write_staff_roles(p_workspace uuid, p_actor uuid, p_user uuid, p_roles text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_removed text;
  v_open integer;
begin
  for v_removed in select r.role from public.staff_role_assignments r where r.user_id = p_user and r.role <> all (p_roles) loop
    select count(*) into v_open from public.appointments a
    where a.workspace_id = p_workspace and a.therapist_id = p_user and a.status in ('requested', 'confirmed')
      and app_private.therapist_role_for(a.visit_type) = v_removed
      and not app_private.is_workspace_owner(p_user, p_workspace);
    if v_open > 0 then
      raise exception 'This person still has % open % visit(s). Give those visits to someone else first, then remove the role.',
        v_open, case v_removed when 'clinical_therapist' then 'clinic' else 'home' end using errcode = '23514';
    end if;
  end loop;
  delete from public.staff_role_assignments r where r.user_id = p_user and r.role <> all (p_roles);
  insert into public.staff_role_assignments (workspace_id, user_id, role, created_by)
  select p_workspace, p_user, x, p_actor from (select distinct unnest(p_roles) x) roles
  on conflict (user_id, role) do nothing;
end;
$$;

create function app_private.save_staff_member(p_user_id uuid, p_full_name text, p_phone text, p_roles text[], p_is_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_is_owner boolean := app_private.is_workspace_owner(p_user_id, v_workspace);
begin
  if not exists (select 1 from public.profiles p where p.id = p_user_id and p.workspace_id = v_workspace and (p.role = 'staff' or v_is_owner)) then
    raise exception 'This person is not in your team.' using errcode = 'P0002';
  end if;
  if length(trim(coalesce(p_full_name, ''))) not between 2 and 100 then
    raise exception 'Enter the full name.' using errcode = '22023';
  end if;
  if v_is_owner and not p_is_active then
    raise exception 'An owner cannot be deactivated here.' using errcode = '22023';
  end if;
  if not v_is_owner and coalesce(cardinality(p_roles), 0) = 0 then
    raise exception 'Choose at least one role.' using errcode = '22023';
  end if;
  update public.profiles set full_name = trim(p_full_name), phone = nullif(trim(p_phone), ''), is_active = p_is_active, updated_at = now()
  where id = p_user_id;
  perform app_private.write_staff_roles(v_workspace, auth.uid(), p_user_id, coalesce(p_roles, '{}'));
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'staff', p_user_id, 'staff_updated',
    jsonb_build_object('roles', p_roles, 'is_active', p_is_active));
end;
$$;

-- The next three run only from the website server (worker.js) with the secret key, because creating a
-- login needs that key. p_actor is the signed-in owner, whom the server has already identified.
create function public.staff_admin_check(p_actor uuid, p_user_id uuid default null)
returns void language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(p_actor);
begin
  if p_user_id is not null and not exists (
    select 1 from public.profiles p where p.id = p_user_id and p.workspace_id = v_workspace and p.role = 'staff'
  ) then
    raise exception 'This person is not in your team.' using errcode = '42501';
  end if;
end;
$$;

create function public.staff_admin_password_issued(p_actor uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_workspace uuid;
begin
  perform public.staff_admin_check(p_actor, p_user_id);
  v_workspace := app_private.require_owner(p_actor);
  insert into app_private.staff_temporary_passwords (user_id, password_hash)
  select u.id, u.encrypted_password from auth.users u where u.id = p_user_id
  on conflict (user_id) do update set password_hash = excluded.password_hash, created_at = now();
  perform app_private.log_staff_action(v_workspace, p_actor, 'staff', p_user_id, 'staff_temporary_password_issued');
end;
$$;

create function public.staff_admin_register(p_actor uuid, p_user_id uuid, p_full_name text, p_phone text, p_roles text[])
returns void language plpgsql security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(p_actor);
begin
  if coalesce(cardinality(p_roles), 0) = 0 then raise exception 'Choose at least one role.' using errcode = '22023'; end if;
  insert into public.profiles (id, full_name, phone, role, workspace_id)
  values (p_user_id, trim(p_full_name), nullif(trim(p_phone), ''), 'staff', v_workspace);
  perform app_private.write_staff_roles(v_workspace, p_actor, p_user_id, p_roles);
  perform app_private.log_staff_action(v_workspace, p_actor, 'staff', p_user_id, 'staff_added', jsonb_build_object('roles', p_roles));
  perform public.staff_admin_password_issued(p_actor, p_user_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Reception
-- ---------------------------------------------------------------------------

create function app_private.reception_data(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_role('receptionist');
begin
  return jsonb_build_object(
    'appointments', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'patient_id', a.patient_id, 'patient_name', pt.full_name, 'phone', pt.phone,
        'therapist_id', a.therapist_id, 'therapist_name', t.full_name,
        'scheduled_start', a.scheduled_start, 'scheduled_end', a.scheduled_end, 'visit_type', a.visit_type,
        'visit_address', a.visit_address, 'treatment', a.service_type, 'status', a.status, 'reason', a.cancellation_reason
      ) order by a.scheduled_start), '[]')
      from public.appointments a join public.patients pt on pt.id = a.patient_id left join public.profiles t on t.id = a.therapist_id
      where a.workspace_id = v_workspace and a.scheduled_start >= p_from and a.scheduled_start < p_to),
    'patients', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', pt.id, 'full_name', pt.full_name, 'phone', pt.phone, 'address', pt.address, 'date_of_birth', pt.date_of_birth,
        'referral_source', pt.referral_source, 'referral_source_other', pt.referral_source_other, 'referring_doctor', pt.referring_doctor,
        'default_session_fee', pt.default_session_fee, 'assigned_therapist', pt.assigned_therapist,
        'last_treatment', (select a.service_type from public.appointments a where a.patient_id = pt.id and a.workspace_id = v_workspace
          and a.status not in ('cancelled', 'no_show') order by a.scheduled_start desc limit 1)
      ) order by pt.full_name), '[]')
      from public.patients pt where pt.workspace_id = v_workspace),
    'therapists', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'full_name', p.full_name,
        'visit_types', case when app_private.is_workspace_owner(p.id, v_workspace) then '["home","clinic"]'::jsonb else (
          select coalesce(jsonb_agg(v), '[]') from unnest(array['home', 'clinic']) v
          where exists (select 1 from public.staff_role_assignments r where r.user_id = p.id and r.role = app_private.therapist_role_for(v))) end
      ) order by p.full_name), '[]')
      from public.profiles p where p.workspace_id = v_workspace and p.is_active
        and (app_private.is_workspace_owner(p.id, v_workspace) or exists (
          select 1 from public.staff_role_assignments r where r.user_id = p.id and r.role in ('clinical_therapist', 'visiting_therapist')))),
    'bookings', case when app_private.role_allows(v_workspace, 'receptionist', 'bookings.manage') then (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'patient_name', b.patient_name, 'phone', b.phone, 'area', b.area, 'treatment', b.service,
        'preferred_date', b.preferred_date, 'notes', b.notes, 'status', b.status, 'created_at', b.created_at
      ) order by b.created_at desc), '[]')
      from public.booking_requests b where b.workspace_id = v_workspace and b.status in ('pending', 'contacted')) else '[]' end
  );
end;
$$;

create function app_private.reception_save_patient(p_patient_id uuid, p_details jsonb, p_booking_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_role('receptionist', 'patients.manage');
  v_id uuid := p_patient_id;
  v_name text := trim(coalesce(p_details->>'full_name', ''));
  v_phone text := trim(coalesce(p_details->>'phone', ''));
  v_source text := nullif(trim(p_details->>'referral_source'), '');
  v_fee numeric := nullif(p_details->>'default_session_fee', '')::numeric;
begin
  if length(v_name) not between 2 and 100 then raise exception 'Enter the patient''s full name.' using errcode = '22023'; end if;
  if v_phone !~ '^[+0-9() -]{7,20}$' then raise exception 'Enter a valid phone number.' using errcode = '22023'; end if;
  if v_source is null then raise exception 'Choose how the patient found the clinic.' using errcode = '22023'; end if;
  if v_fee is null or v_fee < 0 then raise exception 'Enter the session fee.' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.patients (workspace_id, full_name, phone, address, date_of_birth, referral_source, referral_source_other, referring_doctor, default_session_fee, created_by)
    values (v_workspace, v_name, v_phone, nullif(trim(p_details->>'address'), ''), nullif(p_details->>'date_of_birth', '')::date, v_source,
      nullif(trim(p_details->>'referral_source_other'), ''), nullif(trim(p_details->>'referring_doctor'), ''), v_fee, auth.uid())
    returning id into v_id;
  else
    update public.patients set full_name = v_name, phone = v_phone, address = nullif(trim(p_details->>'address'), ''),
      date_of_birth = nullif(p_details->>'date_of_birth', '')::date, referral_source = v_source,
      referral_source_other = nullif(trim(p_details->>'referral_source_other'), ''),
      referring_doctor = nullif(trim(p_details->>'referring_doctor'), ''), default_session_fee = v_fee, updated_at = now()
    where id = v_id and workspace_id = v_workspace;
    if not found then raise exception 'Patient not found.' using errcode = 'P0002'; end if;
  end if;
  if p_booking_id is not null then
    perform app_private.require_role('receptionist', 'bookings.manage');
    update public.booking_requests set status = 'confirmed' where id = p_booking_id and workspace_id = v_workspace;
    if not found then raise exception 'Booking not found.' using errcode = 'P0002'; end if;
  end if;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'patients', v_id,
    case when p_patient_id is null then 'patient_registered' else 'patient_updated' end);
  return v_id;
end;
$$;

create function app_private.reception_save_appointment(p_appointment_id uuid, p_patient_id uuid, p_therapist_id uuid,
  p_start timestamptz, p_end timestamptz, p_visit_type text, p_address text, p_treatment text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_role('receptionist',
    case when p_appointment_id is null then 'appointments.create' else 'appointments.edit' end);
  v_id uuid := p_appointment_id;
begin
  if not exists (select 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace) then
    raise exception 'Choose a patient.' using errcode = '22023';
  end if;
  if p_therapist_id is null then raise exception 'Choose a therapist.' using errcode = '22023'; end if;
  if p_end is null or p_start is null or p_end <= p_start then raise exception 'Choose a date and time.' using errcode = '22023'; end if;
  if length(trim(coalesce(p_treatment, ''))) not between 2 and 600 then raise exception 'Choose the treatment.' using errcode = '22023'; end if;
  if length(trim(coalesce(p_address, ''))) not between 3 and 500 then raise exception 'Enter the visit address.' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.appointments (workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_type, visit_address, service_type, status)
    values (v_workspace, p_patient_id, p_therapist_id, p_start, p_end, p_visit_type, trim(p_address), trim(p_treatment), 'confirmed')
    returning id into v_id;
  else
    update public.appointments set therapist_id = p_therapist_id, scheduled_start = p_start, scheduled_end = p_end,
      visit_type = p_visit_type, visit_address = trim(p_address), service_type = trim(p_treatment), updated_at = now()
    where id = v_id and workspace_id = v_workspace and patient_id = p_patient_id and status in ('requested', 'confirmed');
    if not found then raise exception 'Only an open appointment can be changed.' using errcode = 'P0002'; end if;
  end if;
  return v_id;
exception when exclusion_violation then
  raise exception 'This therapist already has a visit at that time. Choose another time or therapist.' using errcode = '23P01';
end;
$$;

-- The owner may put two visits at the same time, with a reason that goes to the audit log.
-- The older save_appointment allows this only for the 'admin' profile role and does not know staff therapists or the visit place.
create function app_private.owner_book_overlap(p_appointment_id uuid, p_patient_id uuid, p_therapist_id uuid,
  p_start timestamptz, p_end timestamptz, p_visit_type text, p_address text, p_treatment text, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_id uuid := p_appointment_id;
begin
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Write a reason of at least 5 characters.' using errcode = '22023'; end if;
  if p_therapist_id is null then raise exception 'Choose a therapist.' using errcode = '22023'; end if;
  if not exists (select 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace) then
    raise exception 'Choose a patient.' using errcode = '22023';
  end if;
  if p_end is null or p_start is null or p_end <= p_start then raise exception 'Choose a date and time.' using errcode = '22023'; end if;
  perform set_config('app.allow_appointment_overlap_reason', trim(p_reason), true);
  perform set_config('app.audit_reason', trim(p_reason), true);
  if v_id is null then
    insert into public.appointments (workspace_id, patient_id, therapist_id, scheduled_start, scheduled_end, visit_type, visit_address, service_type, status)
    values (v_workspace, p_patient_id, p_therapist_id, p_start, p_end, p_visit_type, trim(p_address), trim(p_treatment), 'confirmed')
    returning id into v_id;
  else
    update public.appointments set patient_id = p_patient_id, therapist_id = p_therapist_id, scheduled_start = p_start, scheduled_end = p_end,
      visit_type = p_visit_type, visit_address = trim(p_address), service_type = trim(p_treatment), updated_at = now()
    where id = v_id and workspace_id = v_workspace;
    if not found then raise exception 'Appointment not found.' using errcode = 'P0002'; end if;
  end if;
  perform set_config('app.allow_appointment_overlap_reason', '', true);
  perform set_config('app.audit_reason', '', true);
  return v_id;
end;
$$;

create function app_private.reception_set_appointment_status(p_appointment_id uuid, p_status text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_role('receptionist',
    case when p_status = 'confirmed' then 'appointments.edit' else 'appointments.cancel' end);
  v_reason text := nullif(trim(p_reason), '');
begin
  if p_status not in ('confirmed', 'cancelled', 'no_show') then raise exception 'Unsupported status.' using errcode = '22023'; end if;
  if p_status <> 'confirmed' and length(coalesce(v_reason, '')) < 3 then raise exception 'Enter the reason.' using errcode = '22023'; end if;
  if p_status = 'no_show' and exists (select 1 from public.appointments a where a.id = p_appointment_id and a.workspace_id = v_workspace and a.scheduled_start > now()) then
    raise exception 'A no-show can be marked only after the visit time.' using errcode = '22023';
  end if;
  perform set_config('app.audit_reason', coalesce(v_reason, ''), true);
  update public.appointments set status = p_status, status_reason = v_reason, cancellation_reason = v_reason, updated_at = now()
  where id = p_appointment_id and workspace_id = v_workspace and status in ('requested', 'confirmed');
  if not found then raise exception 'Only an open appointment can be changed.' using errcode = 'P0002'; end if;
end;
$$;

create function app_private.reception_set_booking_status(p_booking_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_role('receptionist', 'bookings.manage');
begin
  if p_status not in ('contacted', 'cancelled') then raise exception 'Unsupported status.' using errcode = '22023'; end if;
  update public.booking_requests set status = p_status
  where id = p_booking_id and workspace_id = v_workspace and status in ('pending', 'contacted');
  if not found then raise exception 'Booking not found.' using errcode = 'P0002'; end if;
end;
$$;

create function app_private.reception_record_payment(p_patient_id uuid, p_amount numeric, p_method text, p_reference text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_role('receptionist', 'payments.record');
  v_id uuid;
begin
  if not exists (select 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace) then
    raise exception 'Choose a patient.' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount above 0.' using errcode = '22023'; end if;
  insert into public.payments (workspace_id, patient_id, amount, payment_method, transaction_reference, received_by, status)
  values (v_workspace, p_patient_id, p_amount, p_method, nullif(trim(p_reference), ''), auth.uid(), 'completed')
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Therapists. p_role decides the kind of visit, so the two roles never mix.
-- ---------------------------------------------------------------------------

create function app_private.therapist_visits(p_role text, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_phone boolean;
  v_diagnosis boolean;
begin
  if p_role not in ('clinical_therapist', 'visiting_therapist') then raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  v_workspace := app_private.require_role(p_role);
  v_phone := app_private.role_allows(v_workspace, p_role, 'patients.phone');
  v_diagnosis := app_private.role_allows(v_workspace, p_role, 'patients.diagnosis');
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'patient_id', a.patient_id, 'patient_name', pt.full_name,
      'scheduled_start', a.scheduled_start, 'scheduled_end', a.scheduled_end, 'status', a.status, 'treatment', a.service_type,
      -- Contact details are for doing the visit. Old visits show only what the history needs.
      'phone', case when v_phone and live.is_live then pt.phone end,
      'visit_address', case when live.is_live then a.visit_address end,
      'diagnosis', case when v_diagnosis then (select tp.diagnosis from public.treatment_plans tp
        where tp.patient_id = a.patient_id and tp.workspace_id = v_workspace and tp.status = 'active' order by tp.created_at desc limit 1) end
    ) order by a.scheduled_start), '[]')
    from public.appointments a
    join public.patients pt on pt.id = a.patient_id
    cross join lateral (select a.status in ('requested', 'confirmed') or (a.status = 'completed' and a.scheduled_start > now() - interval '1 day') as is_live) live
    where a.workspace_id = v_workspace and a.therapist_id = auth.uid()
      and app_private.therapist_role_for(a.visit_type) = p_role
      and a.scheduled_start >= p_from and a.scheduled_start < p_to);
end;
$$;

create function app_private.therapist_patients(p_role text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_user uuid := auth.uid();
  v_phone boolean;
  v_diagnosis boolean;
begin
  if p_role not in ('clinical_therapist', 'visiting_therapist') then raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  v_workspace := app_private.require_role(p_role, 'patients.view');
  v_phone := app_private.role_allows(v_workspace, p_role, 'patients.phone');
  v_diagnosis := app_private.role_allows(v_workspace, p_role, 'patients.diagnosis');
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', pt.id, 'full_name', pt.full_name,
      'age', case when pt.date_of_birth is not null then extract(year from age(pt.date_of_birth))::int end,
      'phone', case when v_phone then pt.phone end,
      'diagnosis', case when v_diagnosis then (select tp.diagnosis from public.treatment_plans tp
        where tp.patient_id = pt.id and tp.workspace_id = v_workspace and tp.status = 'active' order by tp.created_at desc limit 1) end,
      'sessions_done', (select count(*) from public.session_records s join public.appointments a on a.id = s.appointment_id
        where s.patient_id = pt.id and s.therapist_id = v_user and app_private.therapist_role_for(a.visit_type) = p_role),
      'next_visit', (select min(a.scheduled_start) from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user
        and a.status in ('requested', 'confirmed') and a.scheduled_end > now() and app_private.therapist_role_for(a.visit_type) = p_role)
    ) order by pt.full_name), '[]')
    from public.patients pt
    where pt.workspace_id = v_workspace and (pt.assigned_therapist = v_user or exists (
      select 1 from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user
        and a.status in ('requested', 'confirmed') and app_private.therapist_role_for(a.visit_type) = p_role)));
end;
$$;

-- Records the session with the patient's own fee. The therapist is never shown the charge.
create function app_private.therapist_complete_visit(p_role text, p_appointment_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_visit public.appointments%rowtype;
  v_fee numeric;
begin
  if p_role not in ('clinical_therapist', 'visiting_therapist') then raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  v_workspace := app_private.require_role(p_role, 'visits.complete');
  select * into v_visit from public.appointments a
  where a.id = p_appointment_id and a.workspace_id = v_workspace and a.therapist_id = auth.uid()
    and app_private.therapist_role_for(a.visit_type) = p_role for update;
  if not found then raise exception 'This visit is not assigned to you.' using errcode = '42501'; end if;
  if v_visit.status not in ('requested', 'confirmed') then raise exception 'This visit is already closed.' using errcode = '22023'; end if;
  if v_visit.scheduled_start > now() then raise exception 'You can complete this visit after its start time.' using errcode = '22023'; end if;
  select pt.default_session_fee into v_fee from public.patients pt where pt.id = v_visit.patient_id;
  insert into public.session_records (workspace_id, appointment_id, patient_id, therapist_id, session_date, session_charge, billing_status)
  values (v_workspace, v_visit.id, v_visit.patient_id, auth.uid(), v_visit.scheduled_start, v_fee, case when v_fee is null then 'unbilled' else 'billed' end);
  update public.appointments set status = 'completed', updated_at = now() where id = v_visit.id;
  return jsonb_build_object('session_number', (select count(*) from public.session_records s
    where s.patient_id = v_visit.patient_id and s.session_date <= v_visit.scheduled_start));
end;
$$;

-- ---------------------------------------------------------------------------
-- What the app can call. The work and the checks are in app_private, which the web API does not expose.
-- ---------------------------------------------------------------------------

create function public.my_access() returns jsonb language sql stable set search_path = '' as $$ select app_private.my_access() $$;
create function public.team_overview() returns jsonb language sql stable set search_path = '' as $$ select app_private.team_overview() $$;
create function public.set_role_permission(p_role text, p_permission text, p_allowed boolean) returns void language sql set search_path = '' as $$
  select app_private.set_role_permission(p_role, p_permission, p_allowed) $$;
create function public.save_staff_member(p_user_id uuid, p_full_name text, p_phone text, p_roles text[], p_is_active boolean) returns void language sql set search_path = '' as $$
  select app_private.save_staff_member(p_user_id, p_full_name, p_phone, p_roles, p_is_active) $$;
create function public.reception_data(p_from timestamptz, p_to timestamptz) returns jsonb language sql stable set search_path = '' as $$
  select app_private.reception_data(p_from, p_to) $$;
create function public.reception_save_patient(p_patient_id uuid, p_details jsonb, p_booking_id uuid default null) returns uuid language sql set search_path = '' as $$
  select app_private.reception_save_patient(p_patient_id, p_details, p_booking_id) $$;
create function public.reception_save_appointment(p_appointment_id uuid, p_patient_id uuid, p_therapist_id uuid, p_start timestamptz, p_end timestamptz, p_visit_type text, p_address text, p_treatment text)
  returns uuid language sql set search_path = '' as $$
  select app_private.reception_save_appointment(p_appointment_id, p_patient_id, p_therapist_id, p_start, p_end, p_visit_type, p_address, p_treatment) $$;
create function public.owner_book_overlap(p_appointment_id uuid, p_patient_id uuid, p_therapist_id uuid, p_start timestamptz, p_end timestamptz, p_visit_type text, p_address text, p_treatment text, p_reason text)
  returns uuid language sql set search_path = '' as $$
  select app_private.owner_book_overlap(p_appointment_id, p_patient_id, p_therapist_id, p_start, p_end, p_visit_type, p_address, p_treatment, p_reason) $$;
create function public.reception_set_appointment_status(p_appointment_id uuid, p_status text, p_reason text default null) returns void language sql set search_path = '' as $$
  select app_private.reception_set_appointment_status(p_appointment_id, p_status, p_reason) $$;
create function public.reception_set_booking_status(p_booking_id uuid, p_status text) returns void language sql set search_path = '' as $$
  select app_private.reception_set_booking_status(p_booking_id, p_status) $$;
create function public.reception_record_payment(p_patient_id uuid, p_amount numeric, p_method text, p_reference text default null) returns uuid language sql set search_path = '' as $$
  select app_private.reception_record_payment(p_patient_id, p_amount, p_method, p_reference) $$;
create function public.therapist_visits(p_role text, p_from timestamptz, p_to timestamptz) returns jsonb language sql stable set search_path = '' as $$
  select app_private.therapist_visits(p_role, p_from, p_to) $$;
create function public.therapist_patients(p_role text) returns jsonb language sql stable set search_path = '' as $$
  select app_private.therapist_patients(p_role) $$;
create function public.therapist_complete_visit(p_role text, p_appointment_id uuid) returns jsonb language sql set search_path = '' as $$
  select app_private.therapist_complete_visit(p_role, p_appointment_id) $$;

-- Close everything first (new functions are open by default), then open only what is needed.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, n.nspname, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'app_private' and p.proname in (
        'is_workspace_owner', 'require_owner', 'must_change_password', 'role_allows', 'require_role', 'therapist_role_for', 'log_staff_action',
        'enforce_therapist_assignment', 'write_staff_roles', 'my_access', 'team_overview', 'set_role_permission', 'save_staff_member',
        'owner_book_overlap', 'reception_data', 'reception_save_patient', 'reception_save_appointment', 'reception_set_appointment_status', 'reception_set_booking_status',
        'reception_record_payment', 'therapist_visits', 'therapist_patients', 'therapist_complete_visit'))
      or (n.nspname = 'public' and p.proname in (
        'staff_admin_check', 'staff_admin_register', 'staff_admin_password_issued', 'my_access', 'team_overview', 'set_role_permission', 'save_staff_member',
        'owner_book_overlap', 'reception_data', 'reception_save_patient', 'reception_save_appointment', 'reception_set_appointment_status', 'reception_set_booking_status',
        'reception_record_payment', 'therapist_visits', 'therapist_patients', 'therapist_complete_visit'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname like 'staff\_admin\_%' then
      execute format('grant execute on function %s to service_role', f.sig);
    elsif f.proname in ('my_access', 'owner_book_overlap', 'team_overview', 'set_role_permission', 'save_staff_member') or f.proname like 'reception\_%'
       or f.proname in ('therapist_visits', 'therapist_patients', 'therapist_complete_visit') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end;
$$;
