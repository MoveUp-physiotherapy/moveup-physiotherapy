BEGIN;

-- Remove the abandoned reviewer feature.
DROP TABLE IF EXISTS public.feedback_reports CASCADE;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role = ANY (ARRAY['admin'::text, 'physiotherapist'::text, 'patient'::text]));

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS greeting_name text;

UPDATE public.profiles
SET greeting_name = 'Dr. Nilesh'
WHERE id = 'ecb1a5a6-eaf0-49b3-a9fd-7f0df982a3c8'::uuid;

-- Staff can see the directory, but only administrators can manage profiles/roles.
DROP POLICY IF EXISTS profiles_staff_read ON public.profiles;
CREATE POLICY profiles_staff_read
  ON public.profiles FOR SELECT TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'));

-- Admins and physiotherapists share the operational workspace.
DROP POLICY IF EXISTS appointments_admin_all ON public.appointments;
DROP POLICY IF EXISTS appointments_therapist_insert ON public.appointments;
DROP POLICY IF EXISTS appointments_therapist_read ON public.appointments;
DROP POLICY IF EXISTS appointments_therapist_update ON public.appointments;
CREATE POLICY appointments_staff_all ON public.appointments
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

DROP POLICY IF EXISTS booking_requests_admin_all ON public.booking_requests;
CREATE POLICY booking_requests_staff_all ON public.booking_requests
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

DROP POLICY IF EXISTS assessments_admin_all ON public.clinical_assessments;
DROP POLICY IF EXISTS assessments_therapist_all ON public.clinical_assessments;
CREATE POLICY assessments_staff_all ON public.clinical_assessments
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

DROP POLICY IF EXISTS plans_admin_all ON public.treatment_plans;
DROP POLICY IF EXISTS plans_therapist_all ON public.treatment_plans;
CREATE POLICY plans_staff_all ON public.treatment_plans
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

DROP POLICY IF EXISTS sessions_admin_all ON public.session_records;
DROP POLICY IF EXISTS sessions_therapist_all ON public.session_records;
CREATE POLICY sessions_staff_all ON public.session_records
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

DROP POLICY IF EXISTS patients_admin_all ON public.patients;
DROP POLICY IF EXISTS patients_therapist_insert ON public.patients;
DROP POLICY IF EXISTS patients_therapist_read ON public.patients;
DROP POLICY IF EXISTS patients_therapist_update ON public.patients;
CREATE POLICY patients_staff_all ON public.patients
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

DROP POLICY IF EXISTS packages_admin_all ON public.patient_packages;
DROP POLICY IF EXISTS packages_therapist_read ON public.patient_packages;
CREATE POLICY packages_staff_all ON public.patient_packages
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

DROP POLICY IF EXISTS payments_admin_all ON public.payments;
DROP POLICY IF EXISTS payments_therapist_insert ON public.payments;
DROP POLICY IF EXISTS payments_therapist_read ON public.payments;
CREATE POLICY payments_staff_all ON public.payments
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

DROP POLICY IF EXISTS allocations_admin_all ON public.payment_allocations;
CREATE POLICY allocations_staff_all ON public.payment_allocations
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

DROP POLICY IF EXISTS notifications_admin_all ON public.notifications;
CREATE POLICY notifications_staff_all ON public.notifications
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

DROP POLICY IF EXISTS patient_leave_days_select ON public.patient_leave_days;
DROP POLICY IF EXISTS patient_leave_days_insert ON public.patient_leave_days;
DROP POLICY IF EXISTS patient_leave_days_delete ON public.patient_leave_days;
CREATE POLICY patient_leave_days_staff_all ON public.patient_leave_days
  FOR ALL TO authenticated
  USING (current_profile_role() IN ('admin', 'physiotherapist'))
  WITH CHECK (current_profile_role() IN ('admin', 'physiotherapist'));

COMMIT;
