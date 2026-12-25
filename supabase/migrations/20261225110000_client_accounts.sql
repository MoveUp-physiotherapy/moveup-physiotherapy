-- Accounts for new clients: a sales team, one-time setup links, and one login for more than one account.
--
-- How it works
--   * The software team (the software owner and sales people) keeps a list of clients. A salesman sees only
--     the clients that they added. The list says how far a client has come, and never shows a patient.
--   * An approved client gets a one-time link and chooses their own password with it. Only the hash of the
--     link is stored, so nobody can read a working link from the database.
--   * Each account (workspace) keeps its own row in profiles and its own user in auth.users, as before. That
--     is why no rule on patients, visits or money changes here: every existing check still sees one person
--     in one clinic. A person with more accounts signs in with one login, and linked_accounts says which
--     other accounts that login may open. The server (places-api.js) then opens the chosen one.
--
-- Safe for existing records: it adds tables, functions and one column with a default. No row is changed.
-- The present version of the app keeps working after this runs.
-- To undo: deploy the app version before this one. The new tables can stay.

alter table public.workspaces add column kind text not null default 'clinic'
  constraint workspaces_kind_check check (kind in ('solo', 'clinic'));

create table app_private.software_team (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null, -- empty until the setup link is used
  full_name text not null,
  email text not null unique check (email = lower(email)),
  phone text,
  is_owner boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table app_private.software_settings (
  only_row boolean primary key default true check (only_row),
  approve_clients boolean not null default true
);
insert into app_private.software_settings default values;

create table app_private.clients (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('solo', 'clinic')),
  owner_name text not null,
  clinic_name text not null,
  phone text not null,
  email text not null check (email = lower(email)),
  city text not null,
  note text,
  added_by uuid not null references app_private.software_team(id),
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid references app_private.software_team(id),
  declined_at timestamptz,
  paid_until date,
  used_at timestamptz,
  workspace_id uuid unique references public.workspaces(id) on delete set null,
  is_active boolean not null default true,
  switched_off_users uuid[] not null default '{}' -- the people to switch on again when the client comes back
);
create unique index clients_email_kind_idx on app_private.clients (email, kind) where declined_at is null;
create index clients_added_by_idx on app_private.clients (added_by);

create table app_private.setup_links (
  token_hash text primary key,
  client_id uuid references app_private.clients(id) on delete cascade,
  member_id uuid references app_private.software_team(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '3 days',
  sent_at timestamptz,
  opened_at timestamptz,
  used_at timestamptz,
  replaced_at timestamptz,
  check (num_nonnulls(client_id, member_id) = 1)
);
create index setup_links_client_idx on app_private.setup_links (client_id, created_at desc);
create index setup_links_member_idx on app_private.setup_links (member_id, created_at desc);

create table app_private.linked_accounts (
  account_user_id uuid primary key references auth.users(id) on delete cascade,
  login_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (account_user_id <> login_user_id)
);
create index linked_accounts_login_idx on app_private.linked_accounts (login_user_id);

alter table app_private.software_team enable row level security;
alter table app_private.software_settings enable row level security;
alter table app_private.clients enable row level security;
alter table app_private.setup_links enable row level security;
alter table app_private.linked_accounts enable row level security;
revoke all on app_private.software_team, app_private.software_settings, app_private.clients, app_private.setup_links, app_private.linked_accounts
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Checks
-- ---------------------------------------------------------------------------

-- The user that holds the email and password of this person.
create function app_private.login_of(p_user uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce((select l.login_user_id from app_private.linked_accounts l where l.account_user_id = p_user), p_user);
$$;

create function app_private.require_software(p_owner_only boolean default false)
returns app_private.software_team language plpgsql stable security definer set search_path = '' as $$
declare v_member app_private.software_team;
begin
  select * into v_member from app_private.software_team t where t.user_id = auth.uid() and t.is_active and (t.is_owner or not p_owner_only);
  if not found or app_private.must_change_password(auth.uid()) then
    raise exception 'You do not have access to this.' using errcode = '42501';
  end if;
  return v_member;
end;
$$;

create function app_private.check_person(p_name text, p_phone text, p_email text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if length(trim(coalesce(p_name, ''))) not between 2 and 100 then raise exception 'Enter the full name.' using errcode = '22023'; end if;
  if trim(coalesce(p_phone, '')) !~ '^[+0-9() -]{8,20}$' then raise exception 'Enter a valid phone number.' using errcode = '22023'; end if;
  if length(p_email) > 254 or coalesce(trim(p_email), '') !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'Enter a valid email address.' using errcode = '22023'; end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Software team: clients
-- ---------------------------------------------------------------------------

create function app_private.clients_data()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me app_private.software_team := app_private.require_software();
begin
  return jsonb_build_object(
    'me', jsonb_build_object('id', v_me.id, 'name', v_me.full_name, 'is_owner', v_me.is_owner),
    'approve_clients', (select s.approve_clients from app_private.software_settings s),
    'clients', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'kind', c.kind, 'owner_name', c.owner_name, 'clinic_name', c.clinic_name, 'phone', c.phone, 'email', c.email,
        'city', c.city, 'note', c.note, 'added_by', t.full_name, 'created_at', c.created_at, 'approved_at', c.approved_at,
        'declined_at', c.declined_at, 'used_at', c.used_at, 'is_active', c.is_active,
        'paid_until', case when v_me.is_owner then c.paid_until end,
        'link', (select jsonb_build_object('sent_at', l.sent_at, 'opened_at', l.opened_at, 'expires_at', l.expires_at)
                 from app_private.setup_links l where l.client_id = c.id and l.replaced_at is null order by l.created_at desc limit 1),
        -- Only yes or no. Nothing about any patient leaves this function.
        'has_patient', c.workspace_id is not null and exists (select 1 from public.patients p where p.workspace_id = c.workspace_id)
      ) order by c.created_at desc), '[]')
      from app_private.clients c join app_private.software_team t on t.id = c.added_by
      where v_me.is_owner or c.added_by = v_me.id),
    'team', case when v_me.is_owner then (select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.full_name, 'email', t.email, 'phone', t.phone, 'is_owner', t.is_owner, 'is_active', t.is_active, 'has_login', t.user_id is not null,
        'clients', (select count(*) from app_private.clients c where c.added_by = t.id and c.declined_at is null),
        'working', (select count(*) from app_private.clients c where c.added_by = t.id and c.workspace_id is not null
                    and exists (select 1 from public.patients p where p.workspace_id = c.workspace_id))
      ) order by t.is_owner desc, t.created_at) from app_private.software_team t) end);
end;
$$;

create function app_private.client_add(p_details jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me app_private.software_team := app_private.require_software();
  v_kind text := p_details->>'kind';
  v_name text := trim(coalesce(p_details->>'owner_name', ''));
  v_email text := lower(trim(coalesce(p_details->>'email', '')));
  v_clinic text := trim(coalesce(p_details->>'clinic_name', ''));
  v_city text := trim(coalesce(p_details->>'city', ''));
  v_ready boolean := v_me.is_owner or not (select s.approve_clients from app_private.software_settings s);
  v_id uuid;
begin
  if v_kind is null or v_kind not in ('solo', 'clinic') then raise exception 'Choose solo practitioner or clinic.' using errcode = '22023'; end if;
  perform app_private.check_person(v_name, p_details->>'phone', v_email);
  if v_kind = 'solo' and v_clinic = '' then v_clinic := v_name; end if;
  if length(v_clinic) not between 2 and 100 then raise exception 'Enter the clinic name.' using errcode = '22023'; end if;
  if length(v_city) not between 2 and 60 then raise exception 'Enter the city.' using errcode = '22023'; end if;
  if length(p_details->>'note') > 300 then raise exception 'The note is too long.' using errcode = '22023'; end if;
  insert into app_private.clients (kind, owner_name, clinic_name, phone, email, city, note, added_by, approved_at, approved_by, paid_until)
  values (v_kind, v_name, v_clinic, trim(p_details->>'phone'), v_email, v_city, nullif(trim(p_details->>'note'), ''), v_me.id,
    case when v_ready then now() end, case when v_ready then v_me.id end, case when v_me.is_owner then nullif(p_details->>'paid_until', '')::date end)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'approved', v_ready);
exception when unique_violation then
  raise exception 'This email is already in the client list.' using errcode = '22023';
end;
$$;

create function app_private.client_decide(p_client_id uuid, p_approve boolean, p_paid_until date)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me app_private.software_team := app_private.require_software(true);
begin
  update app_private.clients set approved_at = case when p_approve then now() end, approved_by = case when p_approve then v_me.id end,
    declined_at = case when p_approve then null else now() end, paid_until = p_paid_until
  where id = p_client_id and approved_at is null and declined_at is null;
  if not found then raise exception 'This client is already decided.' using errcode = '22023'; end if;
end;
$$;

-- Switching a client off uses the same switch as a person who leaves a clinic, so every existing rule obeys it.
create function app_private.client_save(p_client_id uuid, p_paid_until date, p_is_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_client app_private.clients;
  v_users uuid[] := '{}';
begin
  perform app_private.require_software(true);
  select * into v_client from app_private.clients c where c.id = p_client_id and c.approved_at is not null for update;
  if not found then raise exception 'Client not found.' using errcode = 'P0002'; end if;
  if v_client.workspace_id is not null and v_client.is_active and not p_is_active then
    with off as (update public.profiles set is_active = false, updated_at = now() where workspace_id = v_client.workspace_id and is_active and role <> 'patient' returning id)
    select coalesce(array_agg(id), '{}') into v_users from off;
  elsif v_client.workspace_id is not null and p_is_active and not v_client.is_active then
    update public.profiles set is_active = true, updated_at = now() where workspace_id = v_client.workspace_id and id = any (v_client.switched_off_users);
  end if;
  update app_private.clients set paid_until = p_paid_until, is_active = p_is_active,
    switched_off_users = case when p_is_active then '{}'::uuid[] when v_client.is_active then v_users else switched_off_users end
  where id = p_client_id;
end;
$$;

-- A new link stops the older one. The link itself is returned once and is not stored.
create function app_private.new_setup_link(p_client uuid, p_member uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_expires timestamptz;
begin
  update app_private.setup_links set replaced_at = now()
  where used_at is null and replaced_at is null and (client_id = p_client or member_id = p_member);
  insert into app_private.setup_links (token_hash, client_id, member_id) values (encode(sha256(v_token::bytea), 'hex'), p_client, p_member)
  returning expires_at into v_expires;
  return jsonb_build_object('token', v_token, 'expires_at', v_expires);
end;
$$;

create function app_private.client_link(p_client_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me app_private.software_team := app_private.require_software();
  v_client app_private.clients;
begin
  select * into v_client from app_private.clients c where c.id = p_client_id and (v_me.is_owner or c.added_by = v_me.id) for update;
  if not found then raise exception 'Client not found.' using errcode = 'P0002'; end if;
  if v_client.used_at is not null then raise exception 'This client has already started. They sign in with their own password.' using errcode = '22023'; end if;
  if v_client.approved_at is null then raise exception 'This client is not approved yet.' using errcode = '22023'; end if;
  if not v_client.is_active then raise exception 'This client is switched off.' using errcode = '22023'; end if;
  return app_private.new_setup_link(v_client.id, null)
    || jsonb_build_object('has_login', exists (select 1 from auth.users u where lower(u.email) = v_client.email));
end;
$$;

create function app_private.client_link_sent(p_client_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me app_private.software_team := app_private.require_software();
begin
  update app_private.setup_links l set sent_at = now() from app_private.clients c
  where c.id = p_client_id and l.client_id = c.id and l.replaced_at is null and l.sent_at is null and (v_me.is_owner or c.added_by = v_me.id);
end;
$$;

create function app_private.software_member_add(p_name text, p_phone text, p_email text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_id uuid;
begin
  perform app_private.require_software(true);
  perform app_private.check_person(p_name, p_phone, v_email);
  insert into app_private.software_team (full_name, email, phone) values (trim(p_name), v_email, trim(p_phone)) returning id into v_id;
  return jsonb_build_object('id', v_id);
exception when unique_violation then
  raise exception 'This email is already in the sales team.' using errcode = '22023';
end;
$$;

create function app_private.software_member_link(p_member_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_member app_private.software_team;
begin
  perform app_private.require_software(true);
  select * into v_member from app_private.software_team t where t.id = p_member_id and t.is_active and t.user_id is null for update;
  if not found then raise exception 'This person already has a login or is switched off.' using errcode = '22023'; end if;
  return app_private.new_setup_link(null, v_member.id)
    || jsonb_build_object('has_login', exists (select 1 from auth.users u where lower(u.email) = v_member.email));
end;
$$;

create function app_private.software_member_switch(p_member_id uuid, p_is_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_software(true);
  update app_private.software_team set is_active = p_is_active where id = p_member_id and not is_owner;
  if not found then raise exception 'This person cannot be switched off.' using errcode = '22023'; end if;
end;
$$;

create function app_private.software_set_approval(p_approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_software(true);
  update app_private.software_settings set approve_clients = p_approve where only_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Everyone: which accounts can my login open?
-- ---------------------------------------------------------------------------

create function app_private.my_places()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_login uuid := app_private.login_of(auth.uid());
begin
  -- Somebody else still knows a temporary password, so it opens only the account it was made for.
  if auth.uid() is null or app_private.must_change_password(v_login) then return '[]'; end if;
  return (
    select coalesce(jsonb_agg(x.place order by x.sort, x.made), '[]') from (
      select 1 as sort, t.created_at as made, jsonb_build_object('user_id', t.user_id, 'software', true, 'is_owner', t.is_owner, 'current', t.user_id = auth.uid()) as place
      from app_private.software_team t where t.user_id = v_login and t.is_active
      union all
      select 2, p.created_at, jsonb_build_object(
        'user_id', p.id, 'software', false, 'clinic_name', coalesce(s.clinic_name, w.name), 'kind', w.kind, 'current', p.id = auth.uid(),
        'is_owner', app_private.is_workspace_owner(p.id, p.workspace_id),
        'roles', (select coalesce(jsonb_agg(r.role order by r.role), '[]') from public.staff_role_assignments r where r.user_id = p.id and r.workspace_id = p.workspace_id),
        'visits_today', (select count(*) from public.appointments a where a.workspace_id = p.workspace_id and a.therapist_id = p.id
          and a.status not in ('cancelled', 'no_show') and (a.scheduled_start at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date))
      from public.profiles p join public.workspaces w on w.id = p.workspace_id left join public.clinic_settings s on s.workspace_id = p.workspace_id
      where p.is_active and p.role <> 'patient'
        and (p.id = v_login or p.id in (select l.account_user_id from app_private.linked_accounts l where l.login_user_id = v_login))
    ) x);
end;
$$;

-- The same as before, with the kind of account.
create or replace function app_private.my_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', p.id,
    'name', coalesce(nullif(p.greeting_name, ''), p.full_name),
    'full_name', p.full_name,
    'clinic_name', coalesce(s.clinic_name, w.name),
    'kind', w.kind,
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

-- The same as before, but a person with one login for more accounts is shown with the email they sign in with.
create or replace function app_private.team_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(auth.uid());
begin
  return jsonb_build_object(
    'staff', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'full_name', p.full_name, 'phone', p.phone, 'email', lu.email,
        'is_active', p.is_active, 'last_sign_in_at', u.last_sign_in_at,
        'is_owner', app_private.is_workspace_owner(p.id, v_workspace),
        'must_change_password', app_private.must_change_password(p.id),
        'own_login', app_private.has_other_account(p.id),
        'roles', (select coalesce(jsonb_agg(r.role order by r.role), '[]') from public.staff_role_assignments r where r.user_id = p.id),
        'open_visits', (select count(*) from public.appointments a where a.therapist_id = p.id and a.workspace_id = v_workspace and a.status in ('requested', 'confirmed')),
        'assigned_patients', (select count(*) from public.patients pt where pt.assigned_therapist = p.id and pt.workspace_id = v_workspace)
      ) order by p.is_active desc, p.created_at), '[]')
      from public.profiles p join auth.users u on u.id = p.id join auth.users lu on lu.id = app_private.login_of(p.id)
      where p.workspace_id = v_workspace and p.role <> 'patient'),
    'permissions', (select jsonb_agg(jsonb_build_object(
        'role', c.role, 'permission', c.permission, 'label', c.label, 'description', c.description,
        'allowed', app_private.role_allows(v_workspace, c.role, c.permission)
      ) order by c.role, c.sort_order) from app_private.role_permission_catalogue c)
  );
end;
$$;

create function app_private.has_other_account(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app_private.linked_accounts l where p_user in (l.account_user_id, l.login_user_id))
      or exists (select 1 from app_private.software_team t where t.user_id = p_user);
$$;

-- A clinic owner must not be able to make a password that also opens the person's other accounts.
create or replace function public.staff_admin_check(p_actor uuid, p_user_id uuid default null)
returns void language plpgsql stable security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(p_actor);
begin
  if p_user_id is not null and not exists (
    select 1 from public.profiles p where p.id = p_user_id and p.workspace_id = v_workspace and p.role = 'staff'
  ) then
    raise exception 'This person is not in your team.' using errcode = '42501';
  end if;
  if p_user_id is not null and app_private.has_other_account(p_user_id) then
    raise exception 'This person has their own login. They can make a new password with “Forgot your password?” on the sign-in page.' using errcode = '22023';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Only for the website server, with the secret key
-- ---------------------------------------------------------------------------

-- An owner adds somebody whose email already has a login.
create function public.staff_admin_find_login(p_actor uuid, p_email text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(p_actor);
  v_login uuid;
begin
  select u.id into v_login from auth.users u where lower(u.email) = lower(trim(p_email));
  return jsonb_build_object('user_id', v_login, 'in_team', exists (
    select 1 from public.profiles p where p.workspace_id = v_workspace
      and (p.id = v_login or p.id in (select l.account_user_id from app_private.linked_accounts l where l.login_user_id = v_login))));
end;
$$;

create function public.staff_admin_register_linked(p_actor uuid, p_user_id uuid, p_login uuid, p_full_name text, p_phone text, p_roles text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.staff_admin_register(p_actor, p_user_id, p_full_name, p_phone, p_roles);
  delete from app_private.staff_temporary_passwords where user_id = p_user_id;
  insert into app_private.linked_accounts (account_user_id, login_user_id) values (p_user_id, app_private.login_of(p_login));
end;
$$;

create function public.setup_admin_info(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_link app_private.setup_links;
  v_client app_private.clients;
  v_member app_private.software_team;
  v_email text;
begin
  select * into v_link from app_private.setup_links l where l.token_hash = encode(sha256(p_token::bytea), 'hex');
  if not found then return jsonb_build_object('state', 'unknown'); end if;
  if v_link.used_at is not null then return jsonb_build_object('state', 'used'); end if;
  if v_link.replaced_at is not null then return jsonb_build_object('state', 'replaced'); end if;
  if v_link.expires_at < now() then return jsonb_build_object('state', 'expired'); end if;
  select * into v_client from app_private.clients c where c.id = v_link.client_id;
  select * into v_member from app_private.software_team t where t.id = v_link.member_id;
  if v_client.used_at is not null or v_member.user_id is not null then return jsonb_build_object('state', 'used'); end if;
  if not (case when v_link.client_id is null then v_member.is_active else v_client.is_active and v_client.approved_at is not null end) then return jsonb_build_object('state', 'unknown'); end if;
  update app_private.setup_links set opened_at = coalesce(opened_at, now()), sent_at = coalesce(sent_at, now()) where token_hash = v_link.token_hash;
  v_email := coalesce(v_client.email, v_member.email);
  return jsonb_build_object('state', 'open', 'kind', coalesce(v_client.kind, 'software'), 'name', coalesce(v_client.owner_name, v_member.full_name),
    'clinic_name', v_client.clinic_name, 'email', v_email, 'expires_at', v_link.expires_at,
    'has_login', exists (select 1 from auth.users u where lower(u.email) = v_email));
end;
$$;

-- p_user_id: the user made for the new account. p_login: the person's present login, if they have one.
-- A sales person who already has a login gets no new user, so p_user_id is then empty.
create function public.setup_admin_finish(p_token text, p_user_id uuid, p_login uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_info jsonb := public.setup_admin_info(p_token);
  v_link app_private.setup_links;
  v_client app_private.clients;
  v_workspace uuid;
  v_owner uuid := coalesce(p_login, p_user_id);
begin
  select * into v_link from app_private.setup_links l where l.token_hash = encode(sha256(p_token::bytea), 'hex') for update;
  if v_info->>'state' is distinct from 'open' or v_link.used_at is not null or v_link.replaced_at is not null then
    raise exception 'This link cannot be used any more.' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = v_owner and lower(u.email) = v_info->>'email') then
    raise exception 'This link is for another email address.' using errcode = '42501';
  end if;
  if p_login is not null and app_private.must_change_password(p_login) then
    raise exception 'Please sign in and set your own password first. Then open this link again.' using errcode = '22023';
  end if;
  update app_private.setup_links set used_at = now() where token_hash = v_link.token_hash;
  if v_link.member_id is not null then
    update app_private.software_team set user_id = v_owner where id = v_link.member_id;
    return;
  end if;
  select * into v_client from app_private.clients c where c.id = v_link.client_id for update;
  insert into public.workspaces (owner_user_id, name, kind, subscription_tier, subscription_status)
  values (p_user_id, v_client.clinic_name, v_client.kind, v_client.kind, 'active') returning id into v_workspace;
  insert into public.profiles (id, full_name, phone, role, workspace_id) values (p_user_id, v_client.owner_name, v_client.phone, 'admin', v_workspace);
  insert into public.clinic_settings (workspace_id, clinic_name, phone) values (v_workspace, v_client.clinic_name, v_client.phone);
  if p_login is not null then insert into app_private.linked_accounts (account_user_id, login_user_id) values (p_user_id, p_login); end if;
  update app_private.clients set used_at = now(), workspace_id = v_workspace where id = v_client.id;
  perform app_private.log_staff_action(v_workspace, p_user_id, 'workspace', v_workspace, 'account_started', jsonb_build_object('kind', v_client.kind));
end;
$$;

-- Returns the address of the account that the signed-in person wants to open, or stops if it is not theirs.
create function public.places_admin_check(p_actor uuid, p_target uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_login uuid := app_private.login_of(p_actor);
begin
  if app_private.login_of(p_target) is distinct from v_login or app_private.must_change_password(v_login) then
    raise exception 'You do not have access to this account.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_target and p.is_active)
     and not exists (select 1 from app_private.software_team t where t.user_id = p_target and t.is_active) then
    raise exception 'This account is switched off.' using errcode = '42501';
  end if;
  return (select u.email::text from auth.users u where u.id = p_target);
end;
$$;

-- ---------------------------------------------------------------------------
-- What the app can call
-- ---------------------------------------------------------------------------

create function public.my_places() returns jsonb language sql stable set search_path = '' as $$ select app_private.my_places() $$;
create function public.clients_data() returns jsonb language sql stable set search_path = '' as $$ select app_private.clients_data() $$;
create function public.client_add(p_details jsonb) returns jsonb language sql set search_path = '' as $$ select app_private.client_add(p_details) $$;
create function public.client_decide(p_client_id uuid, p_approve boolean, p_paid_until date default null) returns void language sql set search_path = '' as $$
  select app_private.client_decide(p_client_id, p_approve, p_paid_until) $$;
create function public.client_save(p_client_id uuid, p_paid_until date, p_is_active boolean) returns void language sql set search_path = '' as $$
  select app_private.client_save(p_client_id, p_paid_until, p_is_active) $$;
create function public.client_link(p_client_id uuid) returns jsonb language sql set search_path = '' as $$ select app_private.client_link(p_client_id) $$;
create function public.client_link_sent(p_client_id uuid) returns void language sql set search_path = '' as $$ select app_private.client_link_sent(p_client_id) $$;
create function public.software_member_add(p_name text, p_phone text, p_email text) returns jsonb language sql set search_path = '' as $$
  select app_private.software_member_add(p_name, p_phone, p_email) $$;
create function public.software_member_link(p_member_id uuid) returns jsonb language sql set search_path = '' as $$ select app_private.software_member_link(p_member_id) $$;
create function public.software_member_switch(p_member_id uuid, p_is_active boolean) returns void language sql set search_path = '' as $$
  select app_private.software_member_switch(p_member_id, p_is_active) $$;
create function public.software_set_approval(p_approve boolean) returns void language sql set search_path = '' as $$ select app_private.software_set_approval(p_approve) $$;

-- Close everything first (new functions are open by default), then open only what is needed.
do $$
declare
  f record;
  app_calls text[] := array['my_places', 'clients_data', 'client_add', 'client_decide', 'client_save', 'client_link', 'client_link_sent',
    'software_member_add', 'software_member_link', 'software_member_switch', 'software_set_approval'];
  server_calls text[] := array['staff_admin_check', 'staff_admin_find_login', 'staff_admin_register_linked', 'setup_admin_info', 'setup_admin_finish', 'places_admin_check'];
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_private', 'public') and p.proname = any (app_calls || server_calls
      || array['login_of', 'require_software', 'check_person', 'new_setup_link', 'has_other_account'])
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname = any (app_calls) then execute format('grant execute on function %s to authenticated', f.sig);
    elsif f.proname = any (server_calls) then execute format('grant execute on function %s to service_role', f.sig); end if;
  end loop;
end;
$$;
