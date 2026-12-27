-- A patient who stops treatment before it is finished can be marked, with a reason, by the owner or by reception.
--
-- What stopping does, all in one step: every coming open visit is cancelled, the monthly schedule is switched off, and
-- the stop is saved with its date and reason. Completed visits, payments, the balance and past visits that nobody
-- closed stay as they are. A visit that has already begun, or where the therapist has checked in, also stays.
-- Restarting happens by a button, or by itself when somebody books a new visit or sets a monthly schedule again.
--
-- Adds one table, one empty column and functions. No record changes and no existing function is replaced.
-- To undo: drop the triggers restart_on_new_visit and restart_on_schedule. The rest can stay.

create table public.treatment_stops (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete restrict,
  patient_id uuid not null references public.patients(id) on delete cascade,
  stopped_on date not null,
  reason text not null constraint treatment_stops_reason_check check (length(reason) between 3 and 300),
  visits_cancelled integer not null default 0,
  schedule_paused boolean not null default false,
  stopped_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  restarted_at timestamptz,
  restarted_by uuid references public.profiles(id) on delete set null
);
comment on table public.treatment_stops is 'One row each time a patient stops treatment. Without restarted_at the patient is stopped now.';
create unique index treatment_stops_one_open on public.treatment_stops (patient_id) where restarted_at is null;
create index treatment_stops_patient_idx on public.treatment_stops (patient_id);
create index treatment_stops_workspace_idx on public.treatment_stops (workspace_id);

-- Written only by the functions below. Staff read through stopped_patients.
alter table public.treatment_stops enable row level security;
revoke all on public.treatment_stops from anon, authenticated;
grant select on public.treatment_stops to authenticated;
create policy treatment_stops_owner_read on public.treatment_stops for select to authenticated
  using (workspace_id = (select app_private.current_workspace_id()));

alter table public.appointments add column treatment_stop_id uuid references public.treatment_stops(id) on delete set null;
comment on column public.appointments.treatment_stop_id is 'Set when the visit was cancelled because the patient stopped treatment.';
create index appointments_treatment_stop_idx on public.appointments (treatment_stop_id) where treatment_stop_id is not null;

-- Without this link the monthly schedule can make a visit again at the same day and time.
create function app_private.unlink_stopped_visits(p_stop uuid)
returns void language sql security definer set search_path = '' as $$
  update public.appointments set visit_schedule_id = null
  where treatment_stop_id = p_stop and status = 'cancelled' and visit_schedule_id is not null;
$$;

-- Ends the open stop of a patient, if there is one, and returns it.
create function app_private.close_treatment_stop(p_patient uuid)
returns public.treatment_stops language plpgsql security definer set search_path = '' as $$
declare v_stop public.treatment_stops%rowtype;
begin
  update public.treatment_stops set restarted_at = now(), restarted_by = (select p.id from public.profiles p where p.id = auth.uid())
  where patient_id = p_patient and restarted_at is null returning * into v_stop;
  if v_stop.id is not null then
    perform app_private.log_staff_action(v_stop.workspace_id, auth.uid(), 'patients', p_patient, 'treatment_restarted', jsonb_build_object('stop_id', v_stop.id));
  end if;
  return v_stop;
end;
$$;

create function app_private.stop_treatment(p_role text, p_patient_id uuid, p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_reason text := trim(coalesce(p_reason, ''));
  v_stop uuid;
  v_count integer;
  v_paused boolean;
begin
  if p_role = 'owner' then v_workspace := app_private.require_owner(auth.uid());
  elsif p_role = 'receptionist' then
    v_workspace := app_private.require_role('receptionist', 'patients.manage');
    perform app_private.require_role('receptionist', 'appointments.cancel');
  else raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  if length(v_reason) not between 3 and 300 then raise exception 'Write the reason in 3 to 300 characters.' using errcode = '22023'; end if;
  perform 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace for update;
  if not found then raise exception 'Choose a patient.' using errcode = '22023'; end if;
  if app_private.is_lead(p_patient_id) then
    raise exception 'This person has not completed a visit yet. Cancel the visit or dismiss the booking instead.' using errcode = '22023';
  end if;
  if exists (select 1 from public.treatment_stops s where s.patient_id = p_patient_id and s.restarted_at is null) then
    raise exception 'This patient is already marked as stopped. Refresh the page.' using errcode = '22023';
  end if;

  update public.patient_visit_schedules set is_active = false, updated_at = now()
  where patient_id = p_patient_id and workspace_id = v_workspace and is_active;
  v_paused := found;
  insert into public.treatment_stops (workspace_id, patient_id, stopped_on, reason, schedule_paused, stopped_by)
  values (v_workspace, p_patient_id, app_private.clinic_today(v_workspace), v_reason, v_paused, auth.uid()) returning id into v_stop;

  perform set_config('app.audit_reason', 'Treatment stopped: ' || v_reason, true);
  update public.appointments a set status = 'cancelled', status_reason = 'Treatment stopped: ' || v_reason,
    cancellation_reason = 'Treatment stopped: ' || v_reason, treatment_stop_id = v_stop, updated_at = now()
  where a.patient_id = p_patient_id and a.workspace_id = v_workspace and a.status in ('requested', 'confirmed') and a.scheduled_start > now()
    and not exists (select 1 from public.visit_check_ins c where c.appointment_id = a.id);
  get diagnostics v_count = row_count;
  perform set_config('app.audit_reason', '', true);
  update public.treatment_stops set visits_cancelled = v_count where id = v_stop;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'patients', p_patient_id, 'treatment_stopped',
    jsonb_build_object('stop_id', v_stop, 'reason', v_reason, 'visits_cancelled', v_count));
  return v_count;
end;
$$;

-- p_bring_back also puts back the coming visits that the stop cancelled, for example after a wrong press.
-- A visit stays cancelled if its therapist has got another visit at that time.
create function app_private.restart_treatment(p_role text, p_patient_id uuid, p_bring_back boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_stop public.treatment_stops%rowtype;
  v_visit record;
  v_back integer := 0;
  v_taken integer := 0;
begin
  if p_role = 'owner' then v_workspace := app_private.require_owner(auth.uid());
  elsif p_role = 'receptionist' then
    v_workspace := app_private.require_role('receptionist', 'patients.manage');
    if p_bring_back then perform app_private.require_role('receptionist', 'appointments.create'); end if;
  else raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  select s.* into v_stop from public.treatment_stops s
  where s.patient_id = p_patient_id and s.workspace_id = v_workspace and s.restarted_at is null for update;
  if not found then raise exception 'This patient is not marked as stopped. Refresh the page.' using errcode = 'P0002'; end if;

  perform app_private.close_treatment_stop(p_patient_id);
  if p_bring_back then
    for v_visit in select a.id from public.appointments a
      where a.treatment_stop_id = v_stop.id and a.status = 'cancelled' and a.scheduled_start > now() order by a.scheduled_start
    loop
      begin
        update public.appointments set status = 'confirmed', status_reason = null, cancellation_reason = null, treatment_stop_id = null, updated_at = now()
        where id = v_visit.id;
        v_back := v_back + 1;
      exception when exclusion_violation then v_taken := v_taken + 1;
      end;
    end loop;
    if v_stop.schedule_paused then
      update public.patient_visit_schedules set is_active = true, updated_at = now() where patient_id = p_patient_id and workspace_id = v_workspace;
    end if;
  end if;
  perform app_private.unlink_stopped_visits(v_stop.id);
  return jsonb_build_object('back', v_back, 'taken', v_taken);
end;
$$;

-- The patients who are stopped now, for the lists. A therapist gets only their own patients.
create function app_private.stopped_patients(p_role text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_user uuid := auth.uid();
begin
  if p_role = 'owner' then v_workspace := app_private.require_owner(v_user);
  elsif p_role = 'receptionist' then v_workspace := app_private.require_role(p_role);
  elsif p_role in ('clinical_therapist', 'visiting_therapist') then v_workspace := app_private.require_role(p_role, 'patients.view');
  else raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(s.patient_id, jsonb_build_object('stopped_on', s.stopped_on, 'reason', s.reason,
      'visits_cancelled', s.visits_cancelled, 'can_return', (select count(*) from public.appointments a
        where a.treatment_stop_id = s.id and a.status = 'cancelled' and a.scheduled_start > now()))), '{}')
    from public.treatment_stops s join public.patients pt on pt.id = s.patient_id
    where s.workspace_id = v_workspace and s.restarted_at is null and (p_role in ('owner', 'receptionist') or pt.assigned_therapist = v_user or exists (
      select 1 from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user and app_private.therapist_role_for(a.visit_type) = p_role)));
end;
$$;

-- A new coming visit means that the patient is back, whichever screen it was booked from.
create function app_private.restart_on_new_visit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.treatment_stops s where s.patient_id = new.patient_id and s.restarted_at is null) then return new; end if;
  -- A page that was open before the stop may still try to fill the month from the old schedule. Those visits are not made.
  if tg_op = 'INSERT' and exists (select 1 from public.patient_visit_schedules v where v.id = new.visit_schedule_id and not v.is_active) then return null; end if;
  perform app_private.unlink_stopped_visits((app_private.close_treatment_stop(new.patient_id)).id);
  return new;
end;
$$;
create trigger restart_on_new_visit before insert or update of status, scheduled_start, patient_id on public.appointments
  for each row when (new.status in ('requested', 'confirmed') and new.scheduled_start > now()) execute function app_private.restart_on_new_visit();

create function app_private.restart_on_schedule()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.unlink_stopped_visits((app_private.close_treatment_stop(new.patient_id)).id);
  return new;
end;
$$;
create trigger restart_on_schedule after insert or update of is_active on public.patient_visit_schedules
  for each row when (new.is_active) execute function app_private.restart_on_schedule();

create function public.stop_treatment(p_role text, p_patient_id uuid, p_reason text) returns integer language sql set search_path = '' as $$
  select app_private.stop_treatment(p_role, p_patient_id, p_reason) $$;
create function public.restart_treatment(p_role text, p_patient_id uuid, p_bring_back boolean default false) returns jsonb language sql set search_path = '' as $$
  select app_private.restart_treatment(p_role, p_patient_id, p_bring_back) $$;
create function public.stopped_patients(p_role text) returns jsonb language sql stable set search_path = '' as $$ select app_private.stopped_patients(p_role) $$;

revoke all on function app_private.close_treatment_stop(uuid), app_private.unlink_stopped_visits(uuid), app_private.restart_on_new_visit(), app_private.restart_on_schedule() from public, anon, authenticated, service_role;
revoke all on function app_private.stop_treatment(text, uuid, text), app_private.restart_treatment(text, uuid, boolean), app_private.stopped_patients(text),
  public.stop_treatment(text, uuid, text), public.restart_treatment(text, uuid, boolean), public.stopped_patients(text) from public, anon, service_role;
grant execute on function app_private.stop_treatment(text, uuid, text), app_private.restart_treatment(text, uuid, boolean), app_private.stopped_patients(text),
  public.stop_treatment(text, uuid, text), public.restart_treatment(text, uuid, boolean), public.stopped_patients(text) to authenticated;
