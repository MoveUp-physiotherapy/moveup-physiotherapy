# MoveUp Physiotherapy — Handover for the Next AI Engineer

Prepared: 8 December 2026  
Repository: https://github.com/MoveUp-Physio/moveup-physiotherapy  
Working branch: `pre-sale-hardening-2026-12-08`  
Open PR: https://github.com/MoveUp-Physio/moveup-physiotherapy/pull/15

## 1. Objective

Continue implementation and verification of the MoveUp Physiotherapy home-visit practice website and staff dashboard. The owner is a physiotherapist, is not an experienced React/Supabase developer, and expects direct implementation, clear explanations, and honest reporting. Avoid asking them to repeat information already in this document. Do not claim a task is complete until code, database state, automated tests, and relevant manual checks have been verified.

## 2. Non-negotiable operating rules

1. Work on `pre-sale-hardening-2026-12-08` and keep changes in PR #15 unless the owner explicitly directs otherwise.
2. **Do not merge or deploy to production without explicit owner approval.**
3. Do not expose Supabase keys, tokens, passwords, patient identifiers, clinical records, or other secrets in this file, logs, screenshots, or prompts.
4. Never use production patient data for test cases. Use synthetic data and rollback test transactions.
5. Treat database changes carefully. Inspect the existing schema, policies, functions, triggers and migration history before modifying them.
6. Report separately: code implemented, database migration applied, automated tests passed, CI passed, manual QA completed, deployment performed.
7. Do not claim that WhatsApp messages are sent automatically. The current intended workflow opens a prefilled draft; a staff member reviews it and taps Send in WhatsApp.
8. The app handles sensitive clinical information. Keep clinical files private, avoid caching clinical data in the PWA, and enforce access in database RLS, not only in React UI conditions.

## 3. Technology and deployment context

- Front end: React 18, Vite 6, JavaScript.
- Backend/data/auth: Supabase.
- Hosting/edge configuration: Cloudflare Wrangler; do not deploy during this handover.
- Package manager scripts include `npm run build` and `npm run test:pre-sale`.
- Supabase project reference: `hiqvknqtqgbneqoitdtz`. This is an identifier, not a secret.
- Domain purchased through Hostinger: `twochai.com`.
- Cloudflare zone lookup previously did not find the domain. Do not assume DNS/hosting is fully configured.
- Supabase URL and publishable key are environment variables. Obtain them through the owner's approved secret-management route; never request or paste service-role credentials into chat.

## 4. Current Git state and latest completed work

PR #15 is open: **Pre-sale hardening: booking safeguards, payment audit and dashboard UX**.

Latest known branch commit: `bf27ca79bc66141cc1d4b16f97ed770799c259ce`.

### WhatsApp workflow implemented in the branch

Files changed:
- `src/AdminDashboard.jsx`
- `src/lib/whatsappMessaging.js`
- `src/lib/whatsappMessaging.test.js`
- `package.json`
- `.github/workflows/validate-dashboard.yml`

Behavior:
- When an appointment is successfully changed to `confirmed`, the dashboard opens a prefilled visit-confirmation WhatsApp composer if the patient has a valid Indian mobile number.
- The confirmation draft includes patient name, appointment date/time, and assigned physiotherapist.
- When a visit is successfully completed, the dashboard opens a treatment-day check-in draft.
- The treatment day is based on calendar days from the earliest completed session date to the current clinic date, using the clinic timezone (default `Asia/Kolkata`). Verify this behavior against the owner's intended meaning if they want treatment-session count rather than elapsed calendar-day count.
- English, Hindi and Gujarati templates are present.
- Staff can review/edit the draft and open WhatsApp. Staff still must tap Send.
- If no valid patient mobile is present, the status action still completes and the UI displays a notice to add a valid number.
- The completion flow still opens the payment recording workflow as before.

### Latest CI result

GitHub Actions run `48061916803` completed successfully:
- Unit tests: passed.
- Vite production build: passed.
- Cloudflare Worker config dry-run: passed.

This is a CI result for the branch, **not** proof of live deployment or physical-device QA.

## 5. Previously implemented work (review before changing)

The following feature groups have been implemented in PR #15 and were reported as completed in earlier work. Re-open the relevant files and verify current branch state before relying on them.

### Booking, visits and billing
- Prevent actual overlapping appointments for the same therapist; cancelled visits do not block.
- Monthly recurring schedule generation skips occupied dates and reports skipped visits.
- Completion/no-show controls respect scheduled start time; admin override requires a reason.
- Completion opens payment recording; supports record now or Pay later.
- Payment methods include cash, UPI, card, bank transfer and other.
- Refund actor/reason/time and void reasons are recorded.
- Daily closing and reports use the refund payout date.
- Appointment status edits, cancellation/no-show reasons, confirmation and short undo workflow.
- Completion undo is constrained if clinical notes or linked payment exist.

### Workspace isolation and audit
- RLS enabled on the 16 public tables audited earlier.
- Cross-workspace visibility tests were previously run for core operational tables.
- Audit events cover appointment status, payment receipt, refund, void and other operational changes.
- Workspace-specific clinic settings drive branding, fee, timezone and related report settings.
- Do not assume these checks prove every new clinical table or storage policy is secure; test those separately.

### Dashboard UX and reporting
- Role-aware navigation and therapist Today view.
- Today visit list, call/WhatsApp links, per-address navigation and combined route link in scheduled order.
- Appointment, patient, payment, daily and report workflows.
- Clinic-timezone date ranges and shared billable-session aggregation.
- Mobile/tablet responsive refinements are implemented; physical device QA remains outstanding.

### PWA
- Manifest, service worker, offline shell and app icons added.
- Service worker avoids caching Supabase/API/auth/clinical records.
- Offline shell only; live patient records and actions still require internet.
- Android install prompt is conditional on browser support; iOS uses Share → Add to Home Screen.
- Physical installation/offline behavior still needs device QA.

## 6. Clinical records (C2) — important unfinished work

The branch contains `src/ClinicalRecords.jsx` and a patient-profile integration in `src/AdminDashboard.jsx`.

The screen includes:
- Clinical assessment.
- Treatment plan.
- SOAP notes on session records.
- Outcome measures (including NPRS, PSFS, QuickDASH, LEFS, KOOS, HOOS, FAAM, SPADI, ODI, TUG, 10m walk, 6MWT, ROM, MMT, grip strength and Other).
- Consent records.
- Private clinical file upload and short-lived signed URL access.

Database tables previously identified:
- `clinical_assessments`
- `treatment_plans`
- `session_records`
- `clinical_outcome_measures`
- `patient_consents`
- private storage bucket `clinical-files`

### Security issue and direct database action already taken

Older broad workspace-level permissive policies were found to coexist with newer therapist-assignment policies. Since permissive PostgreSQL RLS policies can OR together, the broad policies could bypass assignment-level restrictions.

The following legacy policies were removed directly from the connected Supabase project:
- `assessments_workspace_all`
- `sessions_workspace_all`
- `plans_workspace_all`

The removal was applied through a Supabase migration operation named:
`c2_remove_legacy_workspace_wide_clinical_policies`

A follow-up policy query confirmed those three broad policies were absent and command-specific/assignment policies remained.

**Repository parity is not yet complete:** the corresponding migration SQL has not yet been committed as a migration file in the Git branch. Do not mark C2 complete until the repository contains a reproducible migration matching the live database change and all tests pass.

### Remaining C2 tasks

1. Inspect the actual migration directory and naming convention in the repo; do not guess paths. Inspect migration history on the connected Supabase project.
2. Add a migration file that drops the three legacy policies with `DROP POLICY IF EXISTS` and document why.
3. Verify the migration history and repository migration sequence are consistent. Avoid reapplying destructive operations unnecessarily.
4. Review every clinical table's SELECT/INSERT/UPDATE/DELETE RLS policy, helper function and trigger. Confirm that:
   - workspace boundary is enforced;
   - admins have the intended workspace-wide permissions;
   - physiotherapists can access only assigned patients (and any explicitly authorized historical records);
   - unassigned physiotherapists cannot read or mutate clinical data;
   - a patient with no assigned therapist does not accidentally become visible to all staff;
   - consent and outcomes follow the intended role policy;
   - storage upload/read/update/delete all enforce workspace and patient assignment.
5. Test with synthetic identities for: admin, assigned physiotherapist, unassigned physiotherapist, and a user from another workspace. Assert both allowed and denied cases. Do not rely on UI visibility alone.
6. Review `ClinicalRecords.jsx` for UI/DB permission consistency and errors, including whether historical session access should allow write access.
7. Run `npm run test:pre-sale`, `npm run build`, and GitHub Actions.
8. Manually test assessment creation, plan creation, SOAP update, outcome entry/chart, consent record, private file upload/download, and denied access.
9. Do not claim C2 secure/complete until all above checks pass.

### Important database notes

- `clinical-files` bucket was found private with a 15 MB maximum and PDF/JPEG/PNG MIME allowlist.
- Storage policies use workspace and assigned-patient checks.
- A privileged helper `app_private.current_workspace_id()` is used.
- Some actual role-assignment tests were not fully verified because there were no suitable open assigned visits in the tested workspace.
- Initial audited row counts included 5 patients and 3 session records; do not assume counts remain unchanged.
- Supabase Auth leaked-password protection warning was previously observed. Do not change auth settings without owner approval.

## 7. Verification still required outside C2

- Manual Android Chrome and iOS Safari responsive checks.
- PWA install and offline-shell behavior on a physical device.
- WhatsApp confirmation and treatment-day flow with synthetic patient/phone data; verify the composer opens only after a successful status update and that the draft language/date/time are correct.
- Verify duplicate/repeated status clicks do not unexpectedly create repeated message drafts.
- Confirm that message templates do not make clinical claims or imply that a clinician is monitoring a patient continuously.
- Confirm time zone and treatment-day semantics with owner if the phrase "4th day" is intended to mean 4th treatment session instead of fourth calendar day.
- Check PR #15 review comments and branch conflicts before merging.

## 8. Next actions, in order

1. Inspect current branch, PR #15, changed files and CI status.
2. Finish C2 migration parity and clinical RLS tests.
3. Review and test WhatsApp workflow; specifically confirm treatment-day semantics and avoid opening a draft after failed/unchanged operations.
4. Run full test suite/build/CI.
5. Complete manual QA checklist with the owner or synthetic test accounts.
6. Present a concise change summary, test evidence, remaining risks and explicit deployment request.
7. Wait for owner approval before merge/deploy.

## 9. Instructions for the next AI engine

You are taking over an existing implementation, not starting a new project. First inspect the live repository branch and PR rather than trusting this document blindly. Check the latest commit, CI, migrations, policies and code. Preserve existing functionality. Work in small, reviewable commits. Do not rewrite large components unnecessarily. Do not fabricate test results or claim device testing that was not done. If you cannot access GitHub/Supabase, state that limitation and ask the owner to connect the appropriate tools; do not ask for secrets in plain chat.

Owner's immediate expectation: finish the unfinished implementation and verification work, especially C2 clinical-record access security and WhatsApp workflow QA, without deploying until explicitly approved.
