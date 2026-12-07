BEGIN;

DROP INDEX IF EXISTS public.appointments_visit_schedule_start_unique;

CREATE UNIQUE INDEX appointments_visit_schedule_start_unique
ON public.appointments(visit_schedule_id, scheduled_start);

COMMIT;
