-- A patient who finished treatment properly can be marked as completed, by the owner or by reception.
--
-- Completing works like stopping (20261227060000): coming visits are cancelled, the monthly schedule is switched off, and
-- the same button, a new visit or a new schedule starts the treatment again. Only the mark and the wording differ.
--
-- Adds one column and two functions. Rows saved before are all stops, which is the default. Replaces stop_treatment, with
-- the same result as before, and stopped_patients, which now also gives the kind.
-- A completed row has the reason 'Treatment completed', so that a page that was open before still shows a true text.
-- To undo: run stop_treatment and stopped_patients again from 20261227060000. The column can stay.

alter table public.treatment_stops add column kind text not null default 'stopped'
  constraint treatment_stops_kind_check check (kind in ('stopped', 'completed'));
comment on table public.treatment_stops is 'One row each time a treatment ends, stopped early or completed. Without restarted_at it is ended now.';

create function app_private.end_treatment(p_role text, p_patient_id uuid, p_kind text, p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_reason text := trim(coalesce(p_reason, ''));
  v_note text;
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
  v_note := case when p_kind = 'stopped' then 'Treatment stopped: ' || v_reason else v_reason end;
  perform 1 from public.patients pt where pt.id = p_patient_id and pt.workspace_id = v_workspace for update;
  if not found then raise exception 'Choose a patient.' using errcode = '22023'; end if;
  if app_private.is_lead(p_patient_id) then
    raise exception 'This person has not completed a visit yet. Cancel the visit or dismiss the booking instead.' using errcode = '22023';
  end if;
  if exists (select 1 from public.treatment_stops s where s.patient_id = p_patient_id and s.restarted_at is null) then
    raise exception 'This patient is already marked as stopped or completed. Refresh the page.' using errcode = '22023';
  end if;

  update public.patient_visit_schedules set is_active = false, updated_at = now()
  where patient_id = p_patient_id and workspace_id = v_workspace and is_active;
  v_paused := found;
  insert into public.treatment_stops (workspace_id, patient_id, kind, stopped_on, reason, schedule_paused, stopped_by)
  values (v_workspace, p_patient_id, p_kind, app_private.clinic_today(v_workspace), v_reason, v_paused, auth.uid()) returning id into v_stop;

  perform set_config('app.audit_reason', v_note, true);
  update public.appointments a set status = 'cancelled', status_reason = v_note,
    cancellation_reason = v_note, treatment_stop_id = v_stop, updated_at = now()
  where a.patient_id = p_patient_id and a.workspace_id = v_workspace and a.status in ('requested', 'confirmed') and a.scheduled_start > now()
    and not exists (select 1 from public.visit_check_ins c where c.appointment_id = a.id);
  get diagnostics v_count = row_count;
  perform set_config('app.audit_reason', '', true);
  update public.treatment_stops set visits_cancelled = v_count where id = v_stop;
  perform app_private.log_staff_action(v_workspace, auth.uid(), 'patients', p_patient_id, 'treatment_' || p_kind,
    jsonb_build_object('stop_id', v_stop, 'reason', v_reason, 'visits_cancelled', v_count));
  return v_count;
end;
$$;

create or replace function app_private.stop_treatment(p_role text, p_patient_id uuid, p_reason text)
returns integer language sql security definer set search_path = '' as $$ select app_private.end_treatment(p_role, p_patient_id, 'stopped', p_reason) $$;

create function app_private.complete_treatment(p_role text, p_patient_id uuid)
returns integer language sql security definer set search_path = '' as $$ select app_private.end_treatment(p_role, p_patient_id, 'completed', 'Treatment completed') $$;

-- The patients whose treatment is ended now, for the lists. A therapist gets only their own patients.
create or replace function app_private.stopped_patients(p_role text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_user uuid := auth.uid();
begin
  if p_role = 'owner' then v_workspace := app_private.require_owner(v_user);
  elsif p_role = 'receptionist' then v_workspace := app_private.require_role(p_role);
  elsif p_role in ('clinical_therapist', 'visiting_therapist') then v_workspace := app_private.require_role(p_role, 'patients.view');
  else raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(s.patient_id, jsonb_build_object('kind', s.kind, 'stopped_on', s.stopped_on, 'reason', s.reason,
      'visits_cancelled', s.visits_cancelled, 'can_return', (select count(*) from public.appointments a
        where a.treatment_stop_id = s.id and a.status = 'cancelled' and a.scheduled_start > now()))), '{}')
    from public.treatment_stops s join public.patients pt on pt.id = s.patient_id
    where s.workspace_id = v_workspace and s.restarted_at is null and (p_role in ('owner', 'receptionist') or pt.assigned_therapist = v_user or exists (
      select 1 from public.appointments a where a.patient_id = pt.id and a.therapist_id = v_user and app_private.therapist_role_for(a.visit_type) = p_role)));
end;
$$;

create function public.complete_treatment(p_role text, p_patient_id uuid) returns integer language sql set search_path = '' as $$
  select app_private.complete_treatment(p_role, p_patient_id) $$;

revoke all on function app_private.end_treatment(text, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function app_private.complete_treatment(text, uuid), public.complete_treatment(text, uuid) from public, anon, service_role;
grant execute on function app_private.complete_treatment(text, uuid), public.complete_treatment(text, uuid) to authenticated;
