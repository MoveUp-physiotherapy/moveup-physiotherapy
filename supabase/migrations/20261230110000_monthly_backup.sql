-- A backup that the owner downloads: every record of the clinic, and a reminder on the last date of each month.
--
-- Rules
--   * Only the owner can download it or see the reminder. Each download is written in the audit log.
--   * The reminder starts on the last date of the month and stays until a backup is downloaded.
--     To change how often it comes, change last_backup_day. Nothing else depends on it.
--   * A new table with a workspace_id is part of the backup by itself.
--   * Photos and locations of check-ins are left out, because they are deleted after some days and a file would keep them.
--
-- Adds functions and one index. No table, right or stored record changes.
-- To undo: drop the functions named below and the index workspace_audit_log_backup_idx.

-- The newest day, today included, on which a backup was due.
create function app_private.last_backup_day(p_today date)
returns date language sql immutable set search_path = '' as $$
  select case when extract(month from p_today + 1) <> extract(month from p_today) then p_today
    else (date_trunc('month', p_today::timestamp) - interval '1 day')::date end;
$$;

create index workspace_audit_log_backup_idx on public.workspace_audit_log (workspace_id, created_at desc) where action = 'backup_downloaded';

create function app_private.backup_state(p_at timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_day date := app_private.last_backup_day((p_at at time zone 'Asia/Kolkata')::date);
  v_from timestamptz := v_day::timestamp at time zone 'Asia/Kolkata';
  v_last timestamptz;
begin
  select max(l.created_at) into v_last from public.workspace_audit_log l where l.workspace_id = v_workspace and l.action = 'backup_downloaded';
  return jsonb_build_object('last_at', v_last, 'due_since', v_day,
    -- The first reminder comes on 31 December 2026. A clinic without patients has nothing to save.
    'due', v_day >= date '2026-12-31' and (v_last is null or v_last < v_from)
      and exists (select 1 from public.patients pt where pt.workspace_id = v_workspace and pt.created_at < v_from + interval '1 day'));
end;
$$;

create function app_private.clinic_backup()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid := app_private.require_owner(auth.uid());
  v_tables jsonb := '{}';
  v_rows jsonb;
  t record;
begin
  for t in
    select c.relname::text as name from pg_catalog.pg_class c
    join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'workspace_id' and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and c.relname not in ('notifications', 'workspace_subscriptions', 'workspace_subscription_events')
    order by c.relname
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)%s), ''[]'') from public.%I x where x.workspace_id = $1',
      case when t.name in ('attendance_marks', 'visit_check_ins') then
        $q$ - array['photo_path', 'latitude', 'longitude', 'accuracy_m', 'out_latitude', 'out_longitude', 'out_accuracy_m']$q$ else '' end, t.name)
    into v_rows using v_workspace;
    v_tables := v_tables || jsonb_build_object(t.name, v_rows);
  end loop;
  return jsonb_build_object(
    'made_at', now(),
    'clinic', (select to_jsonb(w) from public.workspaces w where w.id = v_workspace),
    -- The sign-in email of each person. Never a password, not even in its stored form.
    'emails', (select coalesce(jsonb_object_agg(p.id, u.email), '{}') from public.profiles p join auth.users u on u.id = p.id where p.workspace_id = v_workspace),
    'tables', v_tables);
end;
$$;

-- The app calls this after the file is made.
create function app_private.backup_downloaded(p_counts jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_workspace uuid := app_private.require_owner(auth.uid());
begin
  if jsonb_typeof(p_counts) is distinct from 'object' or length(p_counts::text) > 5000 then raise exception 'Unknown backup.' using errcode = '22023'; end if;
  insert into public.workspace_audit_log (workspace_id, actor_user_id, entity_type, action, after_data)
  values (v_workspace, auth.uid(), 'backup', 'backup_downloaded', p_counts);
  return app_private.backup_state();
end;
$$;

create function public.backup_state() returns jsonb language sql stable set search_path = '' as $$ select app_private.backup_state() $$;
create function public.clinic_backup() returns jsonb language sql stable set search_path = '' as $$ select app_private.clinic_backup() $$;
create function public.backup_downloaded(p_counts jsonb) returns jsonb language sql set search_path = '' as $$ select app_private.backup_downloaded(p_counts) $$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_private', 'public') and p.proname in ('last_backup_day', 'backup_state', 'clinic_backup', 'backup_downloaded')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname <> 'last_backup_day' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end;
$$;
