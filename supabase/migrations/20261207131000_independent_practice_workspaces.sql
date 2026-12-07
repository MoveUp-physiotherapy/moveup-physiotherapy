BEGIN;

-- Each independent clinician has a separate practice workspace.
CREATE TABLE IF NOT EXISTS public.workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
  name text NOT NULL,
  subscription_tier text NOT NULL DEFAULT 'free',
  subscription_status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.workspaces TO authenticated;
GRANT SELECT ON public.workspaces TO authenticated;

-- The existing MoveUp data stays together in its original workspace.
INSERT INTO public.workspaces
  (id, owner_user_id, name, subscription_tier, subscription_status)
VALUES
  ('b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid,
   'ecb1a5a6-eaf0-49b3-a9fd-7f0df982a3c8'::uuid,
   'MoveUp Physiotherapy', 'internal', 'active')
ON CONFLICT (owner_user_id) DO UPDATE
SET name = EXCLUDED.name,
    subscription_tier = EXCLUDED.subscription_tier,
    subscription_status = EXCLUDED.subscription_status;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS workspace_id uuid
  REFERENCES public.workspaces(id) ON DELETE RESTRICT;

CREATE SCHEMA IF NOT EXISTS app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA app_private TO authenticated;

-- Create a separate free workspace for the first independent trial account.
INSERT INTO public.workspaces
  (owner_user_id, name, subscription_tier, subscription_status)
VALUES
  ('a5f0aaed-cbc8-4a46-9127-0da32f5c049e'::uuid,
   'Vruti Motiramani Practice', 'free', 'active')
ON CONFLICT (owner_user_id) DO UPDATE
SET name = EXCLUDED.name,
    subscription_tier = EXCLUDED.subscription_tier,
    subscription_status = EXCLUDED.subscription_status;

UPDATE public.profiles
SET workspace_id = (
      SELECT w.id FROM public.workspaces w
      WHERE w.owner_user_id = 'ecb1a5a6-eaf0-49b3-a9fd-7f0df982a3c8'::uuid
    ),
    role = 'admin',
    is_active = true,
    greeting_name = 'Dr. Nilesh',
    updated_at = now()
WHERE id = 'ecb1a5a6-eaf0-49b3-a9fd-7f0df982a3c8'::uuid;

UPDATE public.profiles
SET workspace_id = (
      SELECT w.id FROM public.workspaces w
      WHERE w.owner_user_id = 'a5f0aaed-cbc8-4a46-9127-0da32f5c049e'::uuid
    ),
    role = 'physiotherapist',
    is_active = true,
    full_name = 'Vruti Motiramani',
    greeting_name = 'Dr. Vruti',
    updated_at = now()
WHERE id = 'a5f0aaed-cbc8-4a46-9127-0da32f5c049e'::uuid;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_workspace_required;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_workspace_required
  CHECK (role = 'patient' OR workspace_id IS NOT NULL);

CREATE OR REPLACE FUNCTION app_private.current_workspace_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT p.workspace_id
  FROM public.profiles AS p
  WHERE p.id = (SELECT auth.uid())
    AND p.is_active = true
    AND p.role IN ('admin', 'physiotherapist')
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION app_private.current_profile_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT p.role
  FROM public.profiles AS p
  WHERE p.id = (SELECT auth.uid())
    AND p.is_active = true
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION app_private.current_workspace_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.current_profile_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.current_workspace_id() TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.current_profile_role() TO authenticated;

-- Future free physiotherapist accounts receive a private workspace on profile creation.
CREATE OR REPLACE FUNCTION app_private.provision_physio_workspace()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_workspace_id uuid;
BEGIN
  IF NEW.role = 'physiotherapist' AND NEW.workspace_id IS NULL THEN
    INSERT INTO public.workspaces
      (owner_user_id, name, subscription_tier, subscription_status)
    VALUES
      (NEW.id,
       COALESCE(NULLIF(TRIM(NEW.full_name), ''), 'Physiotherapist') || ' Practice',
       'free',
       'active')
    ON CONFLICT (owner_user_id) DO UPDATE
      SET owner_user_id = EXCLUDED.owner_user_id
    RETURNING id INTO v_workspace_id;

    NEW.workspace_id := v_workspace_id;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.provision_physio_workspace() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS provision_physio_workspace_on_profile_insert ON public.profiles;
CREATE TRIGGER provision_physio_workspace_on_profile_insert
BEFORE INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION app_private.provision_physio_workspace();

-- Add workspace ownership to all patient and practice records.
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);
ALTER TABLE public.booking_requests ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);
ALTER TABLE public.clinical_assessments ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);
ALTER TABLE public.treatment_plans ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);
ALTER TABLE public.session_records ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);
ALTER TABLE public.patient_packages ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);
ALTER TABLE public.payment_allocations ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);
ALTER TABLE public.patient_leave_days ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id);

-- Preserve the existing MoveUp clinical and financial records without exposing them to trial accounts.
UPDATE public.patients SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;
UPDATE public.appointments SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;
UPDATE public.booking_requests SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;
UPDATE public.clinical_assessments SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;
UPDATE public.treatment_plans SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;
UPDATE public.session_records SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;
UPDATE public.patient_packages SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;
UPDATE public.payments SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;
UPDATE public.payment_allocations SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;
UPDATE public.notifications SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;
UPDATE public.patient_leave_days SET workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid WHERE workspace_id IS NULL;

-- New records are automatically assigned to the signed-in user's workspace.
ALTER TABLE public.patients ALTER COLUMN workspace_id SET DEFAULT app_private.current_workspace_id();
ALTER TABLE public.appointments ALTER COLUMN workspace_id SET DEFAULT app_private.current_workspace_id();
ALTER TABLE public.clinical_assessments ALTER COLUMN workspace_id SET DEFAULT app_private.current_workspace_id();
ALTER TABLE public.treatment_plans ALTER COLUMN workspace_id SET DEFAULT app_private.current_workspace_id();
ALTER TABLE public.session_records ALTER COLUMN workspace_id SET DEFAULT app_private.current_workspace_id();
ALTER TABLE public.patient_packages ALTER COLUMN workspace_id SET DEFAULT app_private.current_workspace_id();
ALTER TABLE public.payments ALTER COLUMN workspace_id SET DEFAULT app_private.current_workspace_id();
ALTER TABLE public.payment_allocations ALTER COLUMN workspace_id SET DEFAULT app_private.current_workspace_id();
ALTER TABLE public.notifications ALTER COLUMN workspace_id SET DEFAULT app_private.current_workspace_id();
ALTER TABLE public.patient_leave_days ALTER COLUMN workspace_id SET DEFAULT app_private.current_workspace_id();

-- Anonymous website booking requests are routed only to the public MoveUp workspace.
ALTER TABLE public.booking_requests
  ALTER COLUMN workspace_id
  SET DEFAULT 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid;

ALTER TABLE public.patients ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.appointments ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.booking_requests ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.clinical_assessments ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.treatment_plans ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.session_records ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.patient_packages ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.payments ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.payment_allocations ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.notifications ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.patient_leave_days ALTER COLUMN workspace_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS patients_workspace_id_idx ON public.patients(workspace_id);
CREATE INDEX IF NOT EXISTS appointments_workspace_id_idx ON public.appointments(workspace_id);
CREATE INDEX IF NOT EXISTS booking_requests_workspace_id_idx ON public.booking_requests(workspace_id);
CREATE INDEX IF NOT EXISTS clinical_assessments_workspace_id_idx ON public.clinical_assessments(workspace_id);
CREATE INDEX IF NOT EXISTS treatment_plans_workspace_id_idx ON public.treatment_plans(workspace_id);
CREATE INDEX IF NOT EXISTS session_records_workspace_id_idx ON public.session_records(workspace_id);
CREATE INDEX IF NOT EXISTS patient_packages_workspace_id_idx ON public.patient_packages(workspace_id);
CREATE INDEX IF NOT EXISTS payments_workspace_id_idx ON public.payments(workspace_id);
CREATE INDEX IF NOT EXISTS payment_allocations_workspace_id_idx ON public.payment_allocations(workspace_id);
CREATE INDEX IF NOT EXISTS notifications_workspace_id_idx ON public.notifications(workspace_id);
CREATE INDEX IF NOT EXISTS patient_leave_days_workspace_id_idx ON public.patient_leave_days(workspace_id);

-- Replace all previous broad staff policies with tenant-bound policies.
DO $policies$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = ANY (ARRAY[
        'workspaces','profiles','patients','appointments','booking_requests',
        'clinical_assessments','treatment_plans','session_records','patient_packages',
        'payments','payment_allocations','notifications','patient_leave_days'
      ])
  LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
  END LOOP;
END;
$policies$;

CREATE POLICY workspaces_read_own
ON public.workspaces FOR SELECT TO authenticated
USING (id = (SELECT app_private.current_workspace_id()));

CREATE POLICY profiles_read_workspace
ON public.profiles FOR SELECT TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY profiles_admin_insert_workspace
ON public.profiles FOR INSERT TO authenticated
WITH CHECK (
  (SELECT app_private.current_profile_role()) = 'admin'
  AND workspace_id = (SELECT app_private.current_workspace_id())
);

CREATE POLICY profiles_admin_update_workspace
ON public.profiles FOR UPDATE TO authenticated
USING (
  (SELECT app_private.current_profile_role()) = 'admin'
  AND workspace_id = (SELECT app_private.current_workspace_id())
)
WITH CHECK (
  (SELECT app_private.current_profile_role()) = 'admin'
  AND workspace_id = (SELECT app_private.current_workspace_id())
);

CREATE POLICY profiles_admin_delete_workspace
ON public.profiles FOR DELETE TO authenticated
USING (
  (SELECT app_private.current_profile_role()) = 'admin'
  AND workspace_id = (SELECT app_private.current_workspace_id())
);

CREATE POLICY patients_workspace_all
ON public.patients FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY appointments_workspace_all
ON public.appointments FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY booking_requests_workspace_all
ON public.booking_requests FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY booking_requests_public_insert_moveup
ON public.booking_requests FOR INSERT TO anon
WITH CHECK (
  workspace_id = 'b1e6cfc2-41d9-4e51-8aa0-6848c79f0001'::uuid
  AND char_length(trim(patient_name)) BETWEEN 2 AND 100
  AND char_length(trim(phone)) BETWEEN 7 AND 20
  AND char_length(trim(area)) BETWEEN 2 AND 120
  AND char_length(trim(service)) BETWEEN 2 AND 120
  AND (notes IS NULL OR char_length(notes) <= 1000)
);

CREATE POLICY assessments_workspace_all
ON public.clinical_assessments FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY plans_workspace_all
ON public.treatment_plans FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY sessions_workspace_all
ON public.session_records FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY packages_workspace_all
ON public.patient_packages FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY payments_workspace_all
ON public.payments FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY allocations_workspace_all
ON public.payment_allocations FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY notifications_workspace_all
ON public.notifications FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));

CREATE POLICY patient_leave_days_workspace_all
ON public.patient_leave_days FOR ALL TO authenticated
USING (workspace_id = (SELECT app_private.current_workspace_id()))
WITH CHECK (workspace_id = (SELECT app_private.current_workspace_id()));


-- Remove the old public-schema helper after all tenant policies have moved
-- to the non-exposed app_private schema.
REVOKE ALL ON FUNCTION public.current_profile_role() FROM PUBLIC, anon, authenticated;
DROP FUNCTION IF EXISTS public.current_profile_role();
DROP FUNCTION IF EXISTS public.current_workspace_id();
DROP FUNCTION IF EXISTS public.provision_physio_workspace();

COMMIT;
