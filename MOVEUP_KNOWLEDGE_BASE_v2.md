# MOVEUP PHYSIOTHERAPY — COMPLETE KNOWLEDGE BASE (v2)

**Written:** 29 November 2026 (IST) · **Covers:** the whole project, with full detail on the Claude build session that followed the earlier ChatGPT phase
**Audience:** the next AI engineer. Read this file first. It replaces the earlier handover package (`MASTER_PROJECT_KNOWLEDGE_BASE`, `PROJECT_STATE.json`, `AI_HANDOVER_PROMPT`, `CODEBASE_REFERENCE`, `NEXT_STEPS`) wherever they disagree. Those older files describe a state in which admin login was blocked and only a read-only dashboard existed. That is no longer true.

---

## 0. How to use this document and how far to trust it

Evidence labels used throughout:

- **[VERIFIED-LIVE]** the owner showed a screenshot of the live site or Supabase confirming it.
- **[VERIFIED-BUILD]** the code compiled with `vite build`, but no live test was seen.
- **[REPORTED]** the owner or earlier history said so; not independently seen.
- **[UNVERIFIED]** code exists, but end-to-end behaviour has not been observed.
- **[UNKNOWN]** not established.

Rules for the next engine:

1. A table, a button, or compiling code is not proof a workflow works. Reproduce it.
2. Never ask the owner for passwords, reset links, OTPs, or secret/service-role keys. Never place secrets in `VITE_` variables or in this repo.
3. Do not rebuild the website, logo, or database. Extend what exists.
4. This snapshot is **not** a git clone. Pull `MoveUp-Physio/moveup-physiotherapy` (`main`) and diff before editing.
5. Treat patient data as confidential. Use fake patients for tests.

---

## 1. The business and the owner

- **MoveUp Physiotherapy** is a home-visit physiotherapy business in Ahmedabad, Gujarat, India. Services: musculoskeletal, post-operative, neurological and sports physiotherapy.
- **Owner:** Dr. Nilesh Parmar, a sports physiotherapist and S&C coach. He is from the medical field, **not a developer**. He deploys by uploading files through the GitHub web UI.
- **Admin account:** a single Supabase Auth user, `explicitnilesh@gmail.com`, with `profiles.role = 'admin'`. Display name in the app: "Nilesh Parmar".
- **Constraints the owner stated:**
  - Complete the site fast. He was frustrated by a slow earlier ChatGPT process and wanted the whole system in one run.
  - **Does not want to pay for any service except the AI assistant and his domain.** This ruled out the WhatsApp Business API and paid SMTP. Every design choice since then keeps to free tiers (Supabase Free, Cloudflare Workers, GitHub).
  - Wants short, step-by-step instructions, a finishing "next action", and mobile-friendly answers. He often reviews on a Windows PC and an iPad.
  - Domain `twochai.com` is owned but **not connected** to the site.
- **Working style that succeeded:** one explicit action at a time ("click X, then send me a screenshot"), confirmed by screenshots, with a recommended default offered when a choice was needed.

---

## 2. Current state in one paragraph

The address opens the sign-in form directly; the public website and its booking form were removed on 25 December 2026 (the last version is in Git commit `4854696`). The private workspace lets the owner sign in, register patients (from website requests or directly), schedule and complete home visits, record payments and see patient balances, view a dashboard of key figures, print or export visit statements, and open prefilled WhatsApp messages in English, Hindi or Gujarati. Public Privacy Policy and Terms pages exist at `/#privacy` and `/#terms`. There is one user (the owner). Therapist logins, prepaid packages, automatic WhatsApp sending, and the custom domain are not done.

---

## 3. Infrastructure and access

| Item | Value |
|---|---|
| Live site | `https://moveup-web-app.explicitnilesh.workers.dev` |
| Admin | `https://moveup-web-app.explicitnilesh.workers.dev/#admin` |
| Legal pages | `/#privacy`, `/#terms` |
| Source | private GitHub repo `MoveUp-Physio/moveup-physiotherapy`, branch `main` |
| Hosting | Cloudflare Worker `moveup-web-app`, auto-deploys from `main`. Each deploy takes about 30–40 s and shows "Ready" in Cloudflare → Workers & Pages → Deployments. |
| Backend | Supabase project "MoveUp Physiotherapy" (Free plan, environment labelled `main`/PRODUCTION): Postgres + Auth. No custom server API. The browser talks to Supabase directly. |
| Stack | React 18.3.1, Vite 6, `@supabase/supabase-js` ^2.57, `lucide-react` ^0.468, plain CSS, DM Sans + Manrope. No router, no state library, no Tailwind, no TypeScript. |
| Browser env vars | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (names only; values live in Cloudflare build settings) |
| Cloudflare history | A runtime secret named `SUPABASE_SECRET_KEY` was added, deleted, and re-added as a secret. The frontend does not use it. [REPORTED] Confirm it is a secret, not a plain variable, and remove it if unused. |
| Deployment method | Owner uploads files in GitHub → `src` → Add file → Upload files → Commit. Cloudflare builds. There is no CI, no tests, and no package lockfile. |

---

## 4. Timeline: what was done, in order

### Phase A: earlier work (ChatGPT; summarised, [REPORTED] unless noted)
- Redesigned the public site (warm off-white, deep green, teal; official black MoveUp wordmark).
- Booking form inserts into `public.booking_requests` — **[VERIFIED-LIVE]** (a test row appeared and was deleted; the real row "MEENA" remains and must not be deleted).
- Created 11 Supabase tables and ran an RLS migration (`public.is_moveup_admin()` + `moveup_admin_full_access` policies).
- Built a first read-only admin UI, then password-recovery variants. **Admin login never worked in that phase.**
  - Symptoms: `Invalid login credentials`; recovery links gave `otp_expired`; then `email rate limit exceeded`; Supabase will not allow template editing without custom SMTP.
  - The OTP-code recovery prototype was never deployed.

### Phase B: this session (Claude), in order

1. **Read the handover**, then confirmed the real blocker: login.
2. **Bypassed email recovery.** The owner ran, in the Supabase SQL Editor, an `update auth.users set encrypted_password = crypt('<new password>', gen_salt('bf')), updated_at = now() where email = '<admin email>'`. It succeeded. **Login worked at once** — **[VERIFIED-LIVE]** (dashboard showed signed-in state with booking rows). This also proved RLS lets the admin read `booking_requests`, `patients`, and `profiles`.
   - ⚠ The owner's chosen password appeared in a screenshot. He was told to rotate it. **[UNKNOWN] whether he did.** Tell him again.
3. **Exported the live schema** (columns, constraints, policies, grants) with one SQL query. Section 6 is built from it.
4. **Found a permissions problem and fixed it.** `anon` had full table privileges (INSERT/SELECT/UPDATE/DELETE/TRUNCATE…) on 10 private tables. RLS was blocking access, but this was fragile. The owner ran:
   ```sql
   revoke all on public.profiles, public.patients, public.appointments,
     public.clinical_assessments, public.treatment_plans, public.session_records,
     public.patient_packages, public.payments, public.payment_allocations,
     public.notifications from anon;
   revoke truncate, references, trigger on all tables in schema public from authenticated;
   ```
   Result "Success. No rows returned" — **[VERIFIED-LIVE]**. `booking_requests` was left alone: anon keeps INSERT only, so the public form still works. No post-revoke anon penetration test has been run — **[UNVERIFIED]**.
5. **Patient registration** (add patient, "Add as patient" from a request, duplicate-phone warning). **[VERIFIED-LIVE]** — patients were created and listed.
6. **UI fixes from screenshots:** fee spinner arrows removed; success notice turned green; toolbar layout fixed. **[VERIFIED-LIVE]** after a cache hard-refresh (an early screenshot looked stale because the new files had not been committed yet; the owner re-uploaded).
7. **Appointments + sessions:** schedule a visit, assign therapist, edit, confirm, cancel (with reason), no-show, mark completed (creates `session_records`). **[VERIFIED-LIVE]** — one completed visit with charge ₹800 appears on the dashboard, in Payments (balance due ₹800), and in Reports.
8. **Payments, balances, dashboard, reports, required patient fields** (built in one run). **[VERIFIED-LIVE]** rendering: Dashboard KPIs, Payments balances table, Reports table. **[UNVERIFIED]:** recording a payment, Refund/Void, Print, CSV.
9. **Owner feedback → latest changes** (**[VERIFIED-BUILD]** only; the owner had not yet confirmed them live when this was written):
   - Removed the separate "Booking requests" tab. New website requests are listed at the top of the **Patients** tab with Register patient / Mark contacted / Dismiss.
   - Added **Edit patient** and an optional date of birth.
   - Added **WhatsApp message** modal with templates (thank-you, follow-up, birthday, festival) in English, Hindi, Gujarati, plus a "Birthdays today" strip on the Dashboard.
   - Added public **Privacy Policy** and **Terms of Use** pages (original text, India/DPDP-oriented), footer links, and links in the booking form.

---

## 4b. Update, 30 Nov 2026 (latest change, [VERIFIED-BUILD] only)

The owner found that two "add patient" entry points were confusing and asked for a patient pipeline ("where is each patient?"). Result: the Bookings tab was restored as the single intake point; the Patients tab became a stage-based pipeline; the Dashboard shows pipeline counts. **Patient profile (also 30 Nov, [VERIFIED-BUILD]):** clicking a patient's name (Patients, Appointments, Payments balances) opens a profile inside the Patients tab (`profileId` state; `goTab` closes it). It shows contact/referral/fee header, KPI cards (visits completed, upcoming, cancelled/no-show, total charged, total paid, balance due or advance), an **Account statement** (chronological visits charged and payments, with a running balance; void/refunded payments are listed but not counted) and an **All visits** table (every appointment with status and charge, with Mark completed / Edit on open ones). Buttons: Schedule visit, Record payment, WhatsApp, Edit, Print statement (print CSS hides controls). Dialogs opened from a profile keep the user on the profile (`keep` flag on the form state).

Packages, calendar view, structured visit notes and patient timeline were recommended by an external image-analysis AI (Grok, comparing screenshots of Dr.Pad and a dental app) and are **not built**. Reasonable next builds, in order: visit notes (uses existing `session_records` SOAP columns), patient timeline, prepaid packages, calendar view.

---

## 5. Product behaviour (what the owner can do now)

Navigation (sidebar): **Dashboard · Bookings · Appointments · Patients · Payments · Reports**. Default tab: Dashboard. *(Updated 30 Nov 2026: the earlier merged-tab layout was replaced. See "Patients pipeline" below.)*

**Bookings tab = the only place patients are registered.**
- Lists `booking_requests` with a filter: Needs action (pending + contacted), Registered, Dismissed, All. Actions on open rows: *Register patient* (opens the shared patient form prefilled; on save the request becomes `confirmed`, shown as "Registered"), *Mark contacted*, *Dismiss* (status `cancelled`, with confirm).
- Button *Add walk-in patient* opens the same form with no prefill (for phone calls, walk-ins, doctor referrals).
- Patient form required fields: full name, phone, address, referral source, default session fee; referring doctor is required only if the source is "Doctor"; "Other" requires a description. Optional: date of birth. A duplicate phone number gives a warning that can be overridden by pressing Save again (families may share numbers).
- Referral options (**the owner has not approved this list**): Doctor, Friend or family, Google / online, Social media, Walk-in, Other.

**Patients tab = pipeline of registered patients (no "Add" button by design).** Stage chips with counts filter the list; the Dashboard shows the same chips, and clicking one opens the Patients tab on that stage. The stage is **derived from data, never stored**:
- *Awaiting first visit*: no completed session and no open appointment.
- *First visit scheduled*: no completed session, at least one open appointment (`requested` or `confirmed`).
- *In treatment*: at least one completed session, and either an upcoming open appointment or a completed visit within the last 21 days (`STAGE_DAYS` constant).
- *No visit in 3 weeks*: completed sessions exist, nothing upcoming, last visit older than 21 days (the WhatsApp button then defaults to the follow-up template).
- Pipeline start: website requests are the "New requests" chip on the Dashboard and the Bookings tab, not patients yet.
- Columns: patient, stage, next visit, last visit, visits done, balance, actions (*Schedule visit*, *Edit*, *WhatsApp*). A warning line appears when an open appointment is in the past (should be completed or marked no-show).
- There is no discharge status. The owner has not defined one. Adding a `patients.status` column would be needed for "discharged/archived".

**Appointments tab**
- Filters: Upcoming/open, Completed, Cancelled/no-show, All. "Schedule visit" form: patient, date, start time, length (30–120 min), therapist, service, visit address (prefilled from the patient). A therapist overlap check warns but allows override.
- New visits are saved with status `confirmed`. Actions on open visits: Mark completed, Edit, Confirm (if `requested`), Cancel (asks for an optional reason), No-show.
- **Mark completed** asks for the charge (prefilled with the patient's default fee) and billing choice: *Charge this visit* (`billed`) or *Waived* (`waived`). It inserts a `session_records` row, then sets the appointment to `completed`. A unique constraint on `session_records.appointment_id` prevents completing twice.
- The visit's `session_date` is stored as the appointment's scheduled start (not the moment of clicking).

**Payments tab**
- "Patient balances": charged, paid, balance due (or "advance"). "All payments": date, patient, amount, method, reference, status, Refund/Void.
- "Record payment": patient, amount, method (cash, upi, bank_transfer, card, other), date, optional reference and note. `received_by` = the signed-in admin.

**Dashboard:** period filter (this month, last month, this year, all time). KPIs: new patients, patients seen, visits completed, collected, charged for visits, outstanding (all time), collected per patient seen, cancelled/no-show. Tables by referral source (new patients, visits, collected) and by therapist (visits, charged). "Birthdays today" strip.

**Reports:** date range, optional patient and referring-doctor filters; Print (print stylesheet hides the menus) and CSV export. Shows completed visits with charge, plus totals.

**Accounting rules implemented (defaults chosen by the assistant; the owner has not formally approved them):**
- Charged = sum of `session_charge` over sessions whose `billing_status` is `billed` or `unbilled`. `waived` and `package_covered` count as 0.
- Paid = sum of `payments.amount` where `status = 'completed'`. `refunded` and `void` are excluded.
- Balance due = charged − paid (negative = advance). It is computed on the client from rows. It is **not** stored.
- Collected KPIs use `payment_date` (cash basis). Charged KPIs use `session_date` (billed basis). They are deliberately separate.
- The `payment_allocations` table is **unused**; allocation to individual sessions is not modelled.

**WhatsApp:** "click-to-chat". It builds `https://wa.me/<number>?text=<message>` (10-digit numbers get `91` prepended). The owner edits the text and presses Send in WhatsApp. It is free, manual, and sends nothing automatically. Consent is **not stored on patients**. The only recorded consent is `booking_requests.whatsapp_consent`, so the modal reminds the owner to message only patients who agreed.

**Addresses:** `#privacy` and `#terms` open the legal pages. Every other address, including the older `#admin`, opens the sign-in form or the signed-in person's screen. There is no public booking form; new people are added in Bookings.

---

## 6. Database (from the live schema export, 29 Nov 2026)

All tables are in `public`. Row-level security is enabled on all 11.

**appointments** — `id` uuid PK default gen_random_uuid(); `patient_id` uuid NOT NULL → patients; `therapist_id` uuid null → profiles; `scheduled_start`, `scheduled_end` timestamptz NOT NULL (`CHECK scheduled_end > scheduled_start`); `visit_address` text NOT NULL; `service_type` text NOT NULL; `status` text NOT NULL default `'requested'` (`CHECK IN requested, confirmed, cancelled, completed, rescheduled, no_show`); `cancellation_reason` text; `created_at`, `updated_at` timestamptz default now().

**booking_requests** — `id`; `patient_name`, `phone`, `area`, `service` text NOT NULL; `preferred_date` date; `notes` text (≤1000); `status` text NOT NULL default `'pending'` (**`CHECK IN pending, contacted, confirmed, cancelled`**. "completed" is NOT allowed); `whatsapp_consent` boolean NOT NULL default false; `created_at`. Length checks on name (2–100), phone (7–20), area (2–120), service (2–120).

**patients** — `id`; `user_id` uuid UNIQUE null → profiles (for a future patient login); `full_name` NOT NULL (**the column is `full_name`, not `patient_name`**); `date_of_birth` date; `phone` NOT NULL; `email`; `address`; `emergency_contact`; `assigned_therapist` → profiles; `created_by` → profiles; `created_at`, `updated_at`; `referral_source`, `referral_source_other`, `referring_doctor` text; `default_session_fee` numeric.

**session_records** — `id`; `appointment_id` NOT NULL **UNIQUE** → appointments; `patient_id`, `therapist_id` NOT NULL (→ patients, profiles); SOAP-style text fields `subjective`, `objective`, `treatment_provided`, `assessment`, `plan_for_next_session`, `patient_response` (unused by the UI); `session_date` timestamptz NOT NULL default now(); `session_charge` numeric; `patient_package_id` → patient_packages; `billing_status` NOT NULL default `'unbilled'` (`CHECK IN unbilled, billed, package_covered, waived`); `created_at`.

**payments** — `id`; `patient_id` NOT NULL; `amount` numeric NOT NULL (`> 0`); `payment_method` (`CHECK IN cash, upi, bank_transfer, card, other`); `payment_date` default now(); `transaction_reference`; `notes`; `received_by` → profiles; `status` default `'completed'` (`CHECK IN completed, refunded, void`); `created_at`.

**patient_packages** — `id`; `patient_id`; `package_name`; `total_sessions` (`> 0`); `package_price` (`>= 0`); `purchased_at`; `valid_until` date; `status` default `'active'` (`CHECK IN active, completed, expired, cancelled`); `notes`; `created_at`. **No UI yet.**

**payment_allocations** — `id`; `payment_id` NOT NULL; `session_record_id` or `patient_package_id` (**exactly one** must be set: CHECK); `allocated_amount` (`> 0`); `created_at`. **Unused.**

**profiles** — `id` uuid PK = `auth.users.id` (cascade delete); `full_name` NOT NULL; `phone`; `role` NOT NULL default `'patient'` (`CHECK IN admin, physiotherapist, patient`); `is_active` default true; `created_at`, `updated_at`.

**clinical_assessments** (patient_id, therapist_id, assessment_date, presenting_complaint, history_of_present_condition, medical_history, pain_score 0–10, objective_findings, clinical_impression, goals), **treatment_plans** (patient_id, therapist_id, assessment_id, diagnosis NOT NULL, treatment_goals, interventions, frequency, duration_weeks, start_date, review_date, status `draft/active/completed/discontinued`), **notifications** (user_id → profiles, title, message, notification_type, is_read) — **no UI for any of these.**

**Policies seen (names only; expressions were not exported).** Every table has an admin "all" policy plus `moveup_admin_full_access` (from the Phase A migration), i.e. duplicate admin policies, which is harmless but untidy. Also present: `profiles_self_read`/`moveup_read_own_profile`; therapist-scoped policies `patients_therapist_insert/read/update`, `appointments_therapist_insert/read/update`, `assessments_therapist_all`, `plans_therapist_all`, `sessions_therapist_all`, `packages_therapist_read`, `payments_therapist_insert/read`; `notifications_self_read/update`; and **`booking_requests`: `"Public can submit booking requests"` INSERT for `anon`**.
⚠ **The therapist policies' expressions have not been reviewed.** They may be broad (e.g. any physiotherapist can read all patients). Review them before creating any non-admin user.

**Grants (after the 29 Nov revoke):** `anon` has only INSERT on `booking_requests`. `authenticated` has full DML on all tables but no TRUNCATE/REFERENCES/TRIGGER. Check `ALTER DEFAULT PRIVILEGES` so that future tables do not silently re-grant to `anon`/`authenticated`. [UNKNOWN]

**Helper:** `public.is_moveup_admin()` is SECURITY DEFINER with `search_path = public`, checking `profiles.role = 'admin'` for `auth.uid()`. Owner/ACL not re-inspected.

**Test data presently in the live database — delete before real use** (all created by the owner for testing): patients "Website Test" (phone 6544327654, fee 750, source Doctor, doctor "sudhir shah", address Motera), "Shebon", "Niesh", "dghgfh", "Venkat"; at least one completed visit for Shebon (₹800). Keep the real booking request "MEENA" (phone 8134509876) and, for history, the "Website Test" request's status is now `confirmed`.

---

## 7. Code map

Repo layout (final, `src/`):

```
index.html                 vite.config.js          package.json
src/main.jsx               React StrictMode → <App/>, imports styles.css
src/App.jsx                public site + hash routing + booking form
src/AdminDashboard.jsx     ENTIRE admin app (auth, data, all tabs, all modals) ≈ 600 long lines (about 59 KB)
src/admin-patients.css     admin extras: modals, KPI grid, report/print styles, status chips (imported by AdminDashboard)
src/styles.css             original global public + admin base styles (not modified this session)
src/LegalPages.jsx         Privacy + Terms content (arrays) and <LegalPage kind>
src/legal.css              legal page styling
src/lib/supabase.js        exports `supabase` and `isSupabaseConfigured` (env-driven client; auth: persistSession, autoRefreshToken, detectSessionInUrl)
src/moveup-logo.png
```

**App.jsx routing:** `const [hash, setHash] = useState(window.location.hash)`; `#privacy`/`#terms` → `<LegalPage kind=…/>`, otherwise `<Portal/>`. There is no react-router.

**AdminDashboard.jsx structure (top to bottom):**
1. Constants/helpers: `blankPatient`, `waTemplates` (en/hi/gu), `waText`, `waLink`, option lists, status/billing labels, `money`, `isCharged`, `periodRange`, date formatters.
2. Auth state: `getSession`, `onAuthStateChange` (`PASSWORD_RECOVERY` → recovery form), `signIn`, `sendPasswordReset`, `saveNewPassword`, `signOut`. Admin gate: reads `profiles.role === 'admin'` for `session.user.id`. **This gate is UI-side only; real protection is RLS.**
3. `loadData()` runs six parallel queries: `booking_requests` (200), `patients` (500), `appointments` (1000), `session_records` (3000), `profiles` (active admin/physiotherapist) and `payments` (3000). The booking query failing aborts everything; the others add a notice and empty arrays. Result sets are capped. Large clinics will need pagination or server-side aggregation.
4. Derived data (`useMemo`): `patientById`, `staffById`, `sessionByAppt`, `sessionCount`, `ledger` (per-patient charged/paid), `balanceRows`, `dash` (all dashboard figures), `reportRows`, `filteredAppts`, `openRequests`, `birthdaysToday`.
5. Actions: `savePatient` (insert or update; duplicate-phone warning via `dupAck`), `saveAppt`, `changeStatus`, `saveComplete`, `savePayment`, `markPayment`, `updateStatus` (booking request), `openMsg`/`setMsgField`, `exportCsv`.
6. Render: early returns for loading / recovery / login / admin-check, then the sidebar, tabs, and modals (patient form, appointment form, complete-visit, payment, WhatsApp).

Design/brand: ink `#193630`, deep green `#153f37`/`#173f38`, teal `#3eaa91`/`#279b85`, off-white `#fbfcf9`/`#f5f6f2`, border `#dce5df`/`#e5ece6`, clay `#bf876b`.

⚠ **Source-of-truth risk:** the owner's GitHub repo may differ from what is in this package. `src/lib/supabase.js`, `styles.css`, `package.json`, `index.html`, `vite.config.js`, `wrangler.jsonc` and the lockfile status should be read from the real repo. The `supabase.js` in this package's zip was reconstructed from the earlier documentation, and the real one wins.

---

## 8. Known gaps, risks and cleanup (prioritised)

**Do first**
1. **Rotate the admin password** (it was exposed in a screenshot), using the SQL Editor `update auth.users … crypt()` method, or Supabase's Auth UI.
2. **Pull the real repo**, diff, run a clean `npm ci`/`npm run build`, and add a lockfile if missing.
3. **Delete the test patients, visits and payments** listed in §6.
4. **Confirm the last deployment works:** merged Patients tab, Edit patient, WhatsApp modal, `/#privacy`, `/#terms`.
5. **Test the unverified flows:** record payment, refund/void, print, CSV, edit patient, WhatsApp link, duplicate-phone warning, "Mark contacted"/"Dismiss".
6. **Run role tests:** (a) anon cannot SELECT any private table through the REST API using the publishable key; (b) a non-admin authenticated user cannot read patients.

**Security and compliance**
- Review the therapist RLS policy expressions and the `is_moveup_admin()` owner/ACL. Remove duplicate policies.
- Check default privileges so that new tables do not re-grant to `anon`.
- Public booking has **no spam protection** (no CAPTCHA, no rate limit). Add a honeypot field or Cloudflare Turnstile (free) before promoting the site.
- No audit log of edits to fees, payments, or sessions. Payments can be voided but not edited.
- The Privacy Policy and Terms were written by an AI as generic India-oriented text. **A lawyer must review them.** The contact email in `LegalPages.jsx` (`EMAIL` constant) is the owner's personal Gmail. Replace it with a business email. Retention periods are described in general terms only.
- No consent field on `patients` for WhatsApp, and no stop/opt-out register.
- Browser-only validation for most fields; DB constraints exist for some (see §6).

**Product gaps**
- Therapist/staff logins and scoped access (owner said "only me" for now). The schema already has `profiles.role='physiotherapist'`, `appointments.therapist_id`, `session_records.therapist_id`, and `patients.assigned_therapist`.
- Prepaid packages (`patient_packages` table exists; the completion flow does not yet use `package_covered`).
- Clinical records UI (`clinical_assessments`, `treatment_plans`, session SOAP fields), in-app notifications (`notifications`), appointment reschedule history (`rescheduled` status is unused), and payment-to-session allocation.
- Password recovery by email remains unreliable (Supabase default SMTP is rate-limited and templates are locked without custom SMTP). The "Forgot password" UI exists but should not be depended on.
- Custom domain `twochai.com` (Hostinger DNS → Cloudflare; then update Supabase Site URL and Redirect URLs).
- Monthly trend charts, per-therapist financial reports, referral-source conversion funnel, and a per-patient statement/ledger print.
- Automatic WhatsApp: needs the paid WhatsApp Business API via a provider. The owner declined it. Do not add it without explicit approval of the cost.
- Performance: all data loads client-side with caps (see §7). Time handling uses the browser's local time (IST for the owner); store/compare consistently if other time zones appear.
- No automated tests, monitoring, or backup/restore drill. Supabase Free has limited backups.

---

## 9. SQL that was run by hand (no migration files exist in the repo)

1. Phase A (earlier): created `is_moveup_admin()`, enabled RLS on 11 tables, created `moveup_admin_full_access` and `moveup_read_own_profile` policies. [REPORTED]
2. 28 Nov 2026: reset admin password via `update auth.users set encrypted_password = crypt(…)`. [VERIFIED-LIVE]
3. 28 Nov 2026: schema export (a read-only `json_build_object` query over `information_schema`, `pg_constraint`, `pg_policies`, `role_table_grants`). [VERIFIED-LIVE]
4. 28 Nov 2026: the `revoke` statements in §4.4. [VERIFIED-LIVE]

Recommendation: commit these as versioned migrations (`supabase/migrations/*.sql`) so that the database can be rebuilt.

---

## 10. Suggested roadmap for the next engineer

1. **Stabilise** (items 1–6 under "Do first").
2. **Security hardening:** policy review, anti-spam on the booking form, default privileges, optional audit table with triggers.
3. **Packages:** sell package → create `patient_packages` → completion offers "Use package" (`billing_status='package_covered'`, set `patient_package_id`) → show sessions remaining. Count package price as charged once, at purchase.
4. **Therapist accounts:** invite flow (Supabase Auth admin API needs a server-side function or Edge Function; the secret key must never reach the browser), then RLS scoped by `assigned_therapist`/`therapist_id`, plus tests that therapist A cannot read therapist B's patients.
5. **Clinical notes** (assessment, plan, SOAP on completion) with minimum necessary exposure in printable reports.
6. **Domain + production hygiene:** `twochai.com`, Supabase redirect URLs, monitoring, backups, staging project.
7. **Optional:** consent register and opt-out list for WhatsApp, in-app notifications for new requests (free; polling or a Supabase trigger), trend charts.

---

## 11. Interaction guide for the next AI

- The owner is non-technical and pressed for time. Give **one** numbered, click-level instruction set at a time. Say exactly what to send back (a screenshot is best).
- Always end with one concrete **Next action**.
- Prefer to deliver **complete replacement files** (he cannot apply patches) and name every file to upload. He has to commit them through the GitHub web UI.
- Provide SQL as ready-to-paste blocks and say where to paste it (Supabase → SQL Editor → New query → Run).
- State plainly what is verified and what is not. Ask before adding anything that costs money.
- Never request passwords, OTPs, reset links, or secret keys. If he pastes one, tell him to rotate it.
- Keep replies short. He is mindful of usage limits.
