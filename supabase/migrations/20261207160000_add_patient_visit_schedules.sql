BEGIN;

CREATE TABLE IF NOT EXISTS public.patient_visit_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL UNIQUE REFERENCES public.patients(id) ON DELETE CASCADE,
  therapist_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  weekdays smallint[] NOT NULL,
  visit_time time NOT NULL,
  duration_minutes integer NOT NULL DEFAULT 60 CHECK (duration_minutes BETWEEN 15 AND 240),
  service_type text NOT NULL,
  visit_address text NOT NULL,
  starts_on date NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  workspace_id uuid NOT NULL DEFAULT app_private.current_workspace_id()
    REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  CONSTRAINT patient_visit_schedules_weekdays_check
    CHECK (
      cardinality(weekdays) BETWEEN 1 AND 7
      AND weekdays <@ ARRAY[0,1,2,3,4,5,6]::smallint[]
    )
);

ALTER TABLE public.patient_visit_schedules ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.patient_visit_schedules TO authenticated;

DROP POLICY IF EXISTS patient_visit_schedules_workspace_all ON public.patient_visit_schedules;
CREATE POLICY patient_visit_schedules_workspace_all
ON public.patient_visit_schedules
FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE INDEX IF NOT EXISTS patient_visit_schedules_workspace_idx
ON public.patient_visit_schedules(workspace_id);
CREATE INDEX IF NOT EXISTS patient_visit_schedules_active_idx
ON public.patient_visit_schedules(workspace_id, is_active);

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS visit_schedule_id uuid
  REFERENCES public.patient_visit_schedules(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS appointments_visit_schedule_idx
ON public.appointments(visit_schedule_id);

-- Initially partial; the follow-up migration widens this to a conventional
-- unique index so PostgREST upsert can target the exact column pair.
CREATE UNIQUE INDEX IF NOT EXISTS appointments_visit_schedule_start_unique
ON public.appointments(visit_schedule_id, scheduled_start)
WHERE visit_schedule_id IS NOT NULL;

COMMIT;
