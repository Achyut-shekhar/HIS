# 0005 Professional registration: verified by a second person, and clinical roles that need it

Date: 2026-12-15. Status: accepted.

Phase 0, slice B: HR enters a staff member's professional registration (medical, nursing or pharmacy), a second person verifies it through the approvals engine, and the clinical roles (`doctor`, `pharmacist`) can be granted, and keep working, only while a current verified registration backs them. After an independent review, a fixer changed some behaviour (the four findings below); this record describes the fixed behaviour. It covers what was Phase 0 "Next" item 1 before this slice; [phase-0-status.md](../phase-0-status.md) now lists it as done. This record keeps the decisions that matter later, the places where the code differs from the spec and why, and what is still open. All data in the repository is synthetic, the demo councils and registration numbers included.

What was built:
- **Database.** Two migrations: [`professional_registration`](../../backend/prisma/migrations/20261215151129_professional_registration/migration.sql) and [`registration_name_bound`](../../backend/prisma/migrations/20261215164233_registration_name_bound/migration.sql) (review finding 1). They add the enums `hr_profession` and `hr_registration_revoke_reason`, the column `role.required_profession`, the table `professional_registration` with its CHECKs, the guard triggers `professional_registration_guard` and `role_required_profession_guard` (`HIS08`) and `user_role_registration_guard` (new SQLSTATE `HIS10`), the functions `his_staff_has_current_registration` and `his_user_may_hold_role`, full audit and column-level grants. [database.md](../database.md#the-professional-registration-table-rules-in-sql) has the details; [registration-db.test.js](../../backend/test/registration-db.test.js) tries to break each rule.
- **The registrations feature** in the `hr` module: [backend/src/modules/hr/features/registrations/](../../backend/src/modules/hr/features/registrations/): the routes under `/hr/staff/:id/registrations` ([registrations.routes.js](../../backend/src/modules/hr/features/registrations/registrations.routes.js)), [registrations.service.js](../../backend/src/modules/hr/features/registrations/registrations.service.js), [registrations.repo.js](../../backend/src/modules/hr/features/registrations/registrations.repo.js), the pure rules in [registration.policy.js](../../backend/src/modules/hr/features/registrations/registration.policy.js), and the approval kind `hr.professional_registration` ([registration.kind.js](../../backend/src/modules/hr/features/registrations/registration.kind.js)). `createHrModule({ approvals })` registers the kind; `modules/index.js` passes the engine, as for billing and admin.
- **Clinical roles.** A role is clinical when `role.required_profession` is set. The rule is written once in JavaScript, in [platform/authz/registrations.js](../../backend/src/platform/authz/registrations.js) (`isCurrentRegistration`, `currentProfessions`, `needsRegistrations`, `grantsInEffect`, `notInEffect`, `isPastLastValidDay`), and once in SQL; a test compares the two on the same rows. The admin helpers are in [platform/admin/clinical.js](../../backend/src/platform/admin/clinical.js) (`assertMayHoldRole`, a login's current registrations, `professionsHeldByLogins`). `CLINICAL_ROLES` is gone; everything reads the role's column.
- **The permission loader.** [auth.repo.js](../../backend/src/platform/auth/auth.repo.js) gains `verifiedRegistrationsOf`, `grantsCountingNow` and `loadGrantsInEffect`; [auth.service.js](../../backend/src/platform/auth/auth.service.js) builds the permissions from the grants in effect, and `/auth/me` lists only those roles ([mfa.service.js](../../backend/src/platform/auth/mfa.service.js)).
- **Admin API.** Roles carry `requiredProfession`; grants and the logins list carry `notInEffect`; a login's page lists the staff member's current registrations; a clinical grant without one is refused ([grants.service.js](../../backend/src/platform/admin/grants.service.js)), at approval of a `platform.privileged_access` grant too ([privileged-access.kind.js](../../backend/src/platform/admin/privileged-access.kind.js)), and at the console ([admin-grant.js](../../backend/src/platform/admin/admin-grant.js)).
- **HR staff records.** Renaming a staff record that has a login now sends the access NOTIFY ([staff.service.js](../../backend/src/modules/hr/features/staff/staff.service.js)).
- **Billing.** Billing's doctor check reads the registration too ([doctors.js](../../backend/src/modules/billing/internal/doctors.js)).
- **Shared rules.** The registration contracts in [contracts/hr.js](../../shared/src/contracts/hr.js) (`PROFESSIONS`, `PROFESSION_WORDS`, `REGISTRATION_STATUSES`, `REGISTRATION_REVOKE_REASONS`, `REGISTRATION_EXPIRY_WARNING_DAYS`, `createRegistrationRequest`, `revokeRegistrationRequest`), the problem codes `registration_required` and `registration_expired` in [problems.js](../../shared/src/problems.js), and `NO_CURRENT_REGISTRATION` in `DOCTOR_INELIGIBLE_REASONS` ([contracts/billing.js](../../shared/src/contracts/billing.js)).
- **Seeds.** [platform-seed.js](../../backend/src/platform/seed/platform-seed.js) sets `requiredProfession` on `doctor` (MEDICAL) and `pharmacist` (PHARMACY) where none is set. The demo seed ([demo-seed.js](../../backend/src/demo-seed.js)) adds `demo_hr_exec` (`DEMO-0009`, `hr_executive`) and runs, in order: platform, demo staff (every role but the clinical ones), registrations ([demo-registrations.js](../../backend/src/modules/hr/seed/demo-registrations.js): entered as `demo_hr_exec`, approved as `demo_hr` through the engine), clinical grants (`grantDemoClinicalRoles` in [demo-staff.js](../../backend/src/platform/seed/demo-staff.js)), patients, billing. The demo registrations are invented: "Demo State Medical Council" `DEMO-MED-0003` for `demo_doctor` and "Demo State Pharmacy Council" `DEMO-PH-0004` for `demo_pharmacist`, registered two years before the first run and valid for five years after it.
- **Screens.** In [frontend/src/features/admin/](../../frontend/src/features/admin/): the staff page's registration card ([RegistrationsCard.jsx](../../frontend/src/features/admin/staff/RegistrationsCard.jsx)) with the add and revoke dialogs ([AddRegistrationDialog.jsx](../../frontend/src/features/admin/staff/AddRegistrationDialog.jsx), [RevokeRegistrationDialog.jsx](../../frontend/src/features/admin/staff/RevokeRegistrationDialog.jsx)); a warning on the staff edit form when a rename would stop a registration counting ([StaffFormPage.jsx](../../frontend/src/features/admin/staff/StaffFormPage.jsx)); the verifier's review ([ProfessionalRegistrationReview.jsx](../../frontend/src/features/admin/approvals/ProfessionalRegistrationReview.jsx)), wired in [approval-kinds.js](../../frontend/src/app/approval-kinds.js); the grant dialog, the login page and the logins list showing what a clinical role needs and whether it is in effect ([GrantRoleDialog.jsx](../../frontend/src/features/admin/logins/GrantRoleDialog.jsx), [LoginDetailPage.jsx](../../frontend/src/features/admin/logins/LoginDetailPage.jsx), [LoginsListPage.jsx](../../frontend/src/features/admin/logins/LoginsListPage.jsx)).
- **End-to-end journeys.** [professional-registration.spec.js](../../e2e/tests/professional-registration.spec.js) (four journeys: entry, verification by the HR manager, the doctor role granted, the registration revoked); the navigation and staff-and-logins specs now expect the HR manager's Approvals items. The e2e set-up seeds the demo registrations before the clinical roles ([seed-logins.js](../../e2e/support/seed-logins.js)).
- **A flaky fixture fixed.** `createTestRole` in [admin-fixtures.js](../../backend/test/admin-fixtures.js) mapped every digit to "x", so role codes collided about 1 run in 40; digits now map to distinct letters.

## Decisions

The spec numbers its decisions R1 to R13. They are defaults: the hospital may change them later.

### R1 Professions, and which roles are clinical

**What it is.** The professions are `MEDICAL`, `NURSING` and `PHARMACY` (enum `hr_profession`). A role needs one through `role.required_profession`, null for most roles: `doctor` needs MEDICAL and `pharmacist` PHARMACY. The migration sets both on databases seeded earlier, as the system user (audited); the platform seed sets them where none is set. `his_app` may set the column where it is null, never clear or change it: trigger `role_required_profession_guard` refuses that with `HIS08`; only the owner (a migration) may. The API's `clinical` is `requiredProfession !== null`.

**Why.** One place says which roles need which registration, instead of the hard-coded `CLINICAL_ROLES`. NURSING is recorded now, although no role needs it yet, so HR can enter nurses' registrations.

### R2 Who enters and who verifies

**What it is.** Entering needs `hr.staff.manage` and `hr.staff.read` hospital-wide (HR executive, HR manager). Verifying is approving the request of kind `hr.professional_registration` (`POST /approvals/:id/approve`), which needs `hr.registration.verify` hospital-wide; of the seeded roles, only `hr_manager` holds it. The verifier is never the person who entered it: the engine refuses the requester, `approval_request`'s CHECK does too, and CHECK `professional_registration_maker_checker` (`verified_by_id <> created_by_id`) refuses it on the registration itself. The verifier is never the registered person either: the kind's `checkDecider` answers 403 `self_change_forbidden`, `canDecideFor` gives that person `canDecide: false`, and the database guard refuses it (`HIS08`). The guard also requires the verifier to be the acting user and the decider of an APPROVED `hr.professional_registration` request for that row, which the engine records before the kind's `apply` runs, in the same transaction. Nobody enters, verifies or revokes a registration on their own staff record: 403 in the API, `HIS08` in the database (the database refuses self-entry on INSERT too).

**Why.** The plan's rule: "Registration verifier differs from the person who entered it". Reusing the engine gives the inbox, "my requests", withdraw, reject with a note and a signed payload hash.

### R3 Re-authentication for verifying and revoking

**What it is.** The kind sets `requiresRecentAuth: true`, so approving or rejecting a verification needs a re-authentication within the last 5 minutes (D6 in [decision 0004](0004-staff-logins-and-two-step-login.md)); withdrawing does not. Revoking is behind `requireRecentAuth()`. Entering needs none: nothing changes until someone verifies. Two-step login is not required for HR (`requiresTwoFactor: false`). The self check (403) runs before the re-authentication on revoke, and before the `Idempotency-Key` on add, so a mistake never costs a key or asks for the password.

**Why.** A walked-away HR PC cannot be used to make someone a doctor or to cut a doctor's access. Whether HR needs two-step login is a hospital decision still open.

### R4 What is entered

**What it is.** The profession; the issuing council as written on the certificate (clean text, 3 to 200 characters); the registration number, with spaces removed and upper-cased (CHECK `^[A-Z0-9][A-Z0-9/.-]{0,39}$`); the registration date (optional, not after today); and the last valid day (optional, empty when none is recorded; if given, not before today and after the registration date). Since the review, the database also records the staff member's name at entry (`registered_name`; R5). The certificate scan waits for the attachments engine.

**Why.** Councils and number formats differ by state; a fixed council list would need data nobody has given us yet.

### R5 Status, and what "current" means

**What it is.** The API reports one of `PENDING` (the request waits), `VERIFIED`, `REJECTED` or `WITHDRAWN` (the request's outcome), `EXPIRED` (verified, past its last valid day), `NAME_CHANGED` (verified, but the staff member's name is no longer the one it was entered under; added by the review) and `REVOKED`. **Current** means verified, not revoked, a last valid day of today or later in hospital time (or none recorded), and, since the review, entered under the staff member's name as it is now. A registration is valid through its last valid day in Asia/Kolkata: tests check 18:29:59 UTC (still valid) and 18:30:00 UTC (not). `expiringSoon` marks a current one whose last valid day is at most 30 days away (`REGISTRATION_EXPIRY_WARNING_DAYS`). The rule exists twice, `isCurrentRegistration` in JavaScript and `his_staff_has_current_registration` in SQL, and [registration-db.test.js](../../backend/test/registration-db.test.js) compares them on the same rows.

The name binding (review finding 1): `registered_name` is set by the database from the staff record on INSERT, whatever the writer sends, and never changes. It is part of the payload the verifier signs and of what the review screen shows. A rename makes a verified registration `NAME_CHANGED` and its clinical grants stop counting until HR enters it again under the new name and a second person verifies it; renaming back to the entered name makes it count again, since that is the name that was checked.

**Why.** One definition, used by the grant check, the permission loader, billing and the screens. The verifier checks the number against the council's register, which lists it under a name: without the name in what they signed, the maker could rename the staff record before approval or after verification and the registration stayed valid (the review proved it with a probe test).

### R6 One waiting registration per staff member and profession

**What it is.** A second entry while one of that profession waits is 409 `conflict` with the waiting request's `approvalId`. The check and the insert run under the named lock `hr.registration`. A new registration may be entered while a current one exists (a renewal), several verified ones may exist, and any current one counts.

**Why.** Renewals without a gap; no queue of duplicates for the verifier.

### R7 The same number on another staff member is shown, not refused

**What it is.** The verifier's view (`describe`) lists `sameNumberElsewhere`: registrations of other staff with the same profession and number, any status, at most 10.

**Why.** Numbers are unique per council, not across councils, and the verifier checks the council's register anyway.

### R8 Revoking

**What it is.** `POST /hr/staff/:id/registrations/:registrationId/revoke` with a reason (`ENTERED_IN_ERROR`, `SUSPENDED_BY_COUNCIL`, `REMOVED_FROM_REGISTER`, `OTHER` with a note): `hr.staff.manage` and `hr.staff.read`, re-authentication, never on your own staff record. Only a verified registration can be revoked (409 `conflict` otherwise: withdraw or reject the request instead); revoking a revoked one answers 200 and changes nothing. It takes effect at once: NOTIFY for the person's login in the same transaction, and this process's cached session check dropped after commit (D5). The database sets `revoked_at` to its own `now()`.

Since the review (finding 2), a council reason (`SUSPENDED_BY_COUNCIL`, `REMOVED_FROM_REGISTER`) revokes every verified, unrevoked registration of that staff member and profession, whatever its number, council or last valid day, expired and name-changed ones included; `ENTERED_IN_ERROR` and `OTHER` revoke only the chosen one. The answer is `{ registration, revoked: [ids], stillCurrent }`, and the screen says from `stillCurrent` whether the role keeps working. A registration of that profession still waiting for verification is not touched; the verifier rejects it.

**Why.** Taking access away needs one person, as disabling a login does. With a renewal there can be two current rows, and before the fix revoking one, even for a council suspension, left access in place while the screen said it had stopped (the review proved it). Expired and name-changed rows are revoked too because a rename back would revive a name-changed one.

### R9 A clinical grant needs a current registration

**What it is.** The admin API refuses a grant of a role whose profession the staff member has no current registration of: 409 `registration_required { profession }`, before anything is written and before a `platform.privileged_access` request is created. That kind's `apply` checks again at approval, and its `blockedBy` gains `registration_required`. The console command `admin:grant` refuses with an explanation. On every path that inserts a grant, the API, an approved privileged grant, the console (which runs as the owner) and the seeds, trigger `user_role_registration_guard` refuses it with SQLSTATE `HIS10` unless `his_user_may_hold_role(user, role)`. `HIS10` has no API mapping: a 500, logged, because the API refuses first. Grants made before the slice are not checked again by `HIS10` (R10 handles them).

**Why.** The plan's rule, with the database as the backstop. Accepted by the review: a revoke or midnight that lands between the API's check and the INSERT gives a 500 (`HIS10`) instead of a 409; the window is milliseconds.

### R10 A clinical grant stops counting without a current registration

**What it is.** The permission loader (`grantsCountingNow` in [auth.repo.js](../../backend/src/platform/auth/auth.repo.js)) drops a grant whose role needs a profession the user's staff record holds no current registration of, on the hospital date of `now`. It reads registrations only when some grant needs one. `/auth/me` and every permission check see the same grants. The grant row is kept and counts again when a renewed registration is verified (or the name is changed back). Verifying, revoking and a rename send NOTIFY, so they apply at once; an expiry at midnight applies within the session cache's 30 s. The admin screens mark such a grant: each `Grant` has `notInEffect: "registration"`, and since the review (finding 4) so does each role in `GET /admin/users` and on a login's page, which the logins list shows as "{role} (not in effect)". `mfaRequired` still counts every live grant, so a dormant clinical grant of a role flagged `requires_two_factor` keeps two-step login required. A dev database seeded before this slice keeps its demo clinical grants, which stop counting until `npm run db:seed:demo` runs again and adds the demo registrations.

**Why.** Expiry needs no job, and nobody has to remember to revoke grants.

### R11 IT sees whether a registration is current, not its details

**What it is.** `GET /admin/users/:id` gains `registrations: [{ profession, validUntil }]`: the staff member's current registrations only, sorted by profession and then by last valid day, latest first (no last valid day first). No council or number. HR's staff page shows everything. IT already holds `hr.staff.read`, so it may open the staff page too. A request's summary never holds the registration number ("Medical (doctor) registration for DEMO-0003"), and the routes log ids only.

**Why.** IT needs only what the grant decision needs.

### R12 Exited staff

**What it is.** No new registration for an EXITED staff member (409 `conflict`), and approving one is refused (409 `conflict { reason: "staff_exited" }`; `blockedBy` `staff_exited`). Revoking is still allowed.

**Why.** Nothing new for someone who has left.

### R13 Scope, and billing's doctor

**What it is.** Not in this slice: the certificate scan (attachments engine), renewal reminders (the alert engine, Phase 1), checking the council's register online, qualifications and specialities, nursing roles. The spec left billing's "doctor" as "holds the doctor role". Since the review (finding 3), [doctors.js](../../backend/src/modules/billing/internal/doctors.js) also asks `his_user_may_hold_role`: a doctor without a current MEDICAL registration cannot carry a doctor-specific price, with the new reason `NO_CURRENT_REGISTRATION`.

**Why.** Scope. The review found that billing ignored the registration, so the doctor role's being inert (R10) did not reach doctor-specific prices.

## The independent review

The review confirmed four findings; all were fixed, with tests.

| # | Severity | Finding | Fix |
| --- | --- | --- | --- |
| 1 | Medium | The verifier's signature did not cover who the person is: the maker could rename the staff record before approval or after verification, and the registration stayed valid (proved with a probe test). | `registered_name`, frozen at entry, in the signed payload and in `describe`. Approving is refused with 409 `conflict { reason: "staff_renamed" }` and `blockedBy` `staff_renamed`. "Current" requires the names to match, in SQL and JavaScript (parity-tested), with the new status `NAME_CHANGED`. A rename of a staff record with a login sends NOTIFY and clears the session cache (D5), and the staff edit form warns. |
| 2 | Medium | With a renewal there can be two current rows; revoking one, even as SUSPENDED_BY_COUNCIL, left access in place while the screen said it stopped (proved). | Council reasons revoke every verified, unrevoked registration of that staff member and profession; the others revoke only the chosen row. The answer adds `revoked` and `stillCurrent`, and the screen says truthfully whether the role keeps working (R8). |
| 3 | Low | Billing's doctor check ignored the registration. | The fact `registered` from `his_user_may_hold_role`, and the reason `NO_CURRENT_REGISTRATION` (R13). |
| 4 | Low | The logins list showed inert clinical roles as working. | Each role in `GET /admin/users` (and on a login's page) has `notInEffect`; the list shows "{role} (not in effect)" (R10). |

The review found sound: every grant path, the permission loader, `/auth/me`, the session cache, the date boundary (valid through the last valid day in Asia/Kolkata, in JavaScript and SQL), who may verify (the engine, `checkDecider`, the database's CHECK and trigger, one request per registration), the refusals of self-entry and self-revocation, the frozen columns, the lock order (`hr.registration` first; no deadlock with staff edits or grants), the stability of the payload hash, information exposure (IT sees only the profession and last valid day on the login page; summaries never hold the number; logs carry ids only), the frontend's problem handling and cache invalidation, and the seeds. It accepted the 500 instead of 409 in R9's race.

## Mutation checks

Each guard in spec section 8 (and some more) was broken on purpose in an isolated mirror of the repository, on separate test databases, running only the affected test files; a test had to fail.

| Step | Who | Mutants | Result |
| --- | --- | --- | --- |
| 1a: database, API, approval kind, permission loader, seeds | Backend builder | 59 | 59 killed. Six survived the first pass and got new tests: `revoked_at := now()`, the reason part of `revoked_shape`, the service-level self-add and self-revoke checks, and cache invalidation after a revoke and after a verification. Two were not run because a stronger guard makes them unreachable: CHECK `revoked_when_verified` on its own (the guard refuses first), and the `revokedAt` filter of `verifiedRegistrationsOf`. |
| The four review fixes | Fixer | 25 | 25 killed. One, the revoke scope limited to rows not past their last valid day, needed a stronger test first. |

At the end of the fix: backend 77 files and 1,922 tests, frontend 52 and 751, shared 14 and 381; lint, build and `db:check` clean. The end-to-end run (26 of 26, twice) was before the fix.

## Departures from the spec, in one place

| Spec | Code | Why |
| --- | --- | --- |
| Three registration routes | Also `GET /hr/staff/:id/registrations/:registrationId` → `{ registration }` (`hr.staff.read`; 404 unless it is that staff member's). POST's `Location` points to it, and a replayed POST sends `Idempotent-Replayed: true` | The `Location` header the spec asks for needs a resource to point to |
| Payload `{ staffId, profession, council, registrationNo, registeredOn, validUntil }`; `Registration` as listed | Both gain `registeredName`; status `NAME_CHANGED` added (finding 1) | The verifier signs the name the council's register lists the number under |
| `apply` refuses EXITED (409 `conflict`) and an expired registration | Also 409 `conflict { reason: "staff_renamed" }` (finding 1); EXITED carries `reason: "staff_exited"`; the registered person gets 403 `self_change_forbidden` and `canDecide: false` | A request that can no longer be approved says why |
| `blockedBy`: `staff_exited` or `registration_expired` | `staff_exited`, `staff_renamed`, `registration_expired`, in that order; the `platform.privileged_access` kind gains `registration_required`, and its `describe` gives the role's `clinical` and `requiredProfession` | The first reason that applies is the one shown |
| Revoke: 200 `{ registration }`, the chosen row | 200 `{ registration, revoked: [ids], stillCurrent }`; a council reason revokes every verified, unrevoked registration of that profession (finding 2) | A council's decision is about the person, not one row; the screen must not claim a role stopped when it did not |
| `Grant.notInEffect` on the login's page | Also on each role in `GET /admin/users` (finding 4) | The list showed inert roles as working |
| R13: billing's doctor is "holds the doctor role" | Also a current registration (`NO_CURRENT_REGISTRATION`; finding 3) | The doctor role's being inert did not reach billing |
| HR's name edit (spec silent) | A rename of a staff record with a login sends NOTIFY and drops the session cache (finding 1) | A rename can stop or restart a clinical role |
| Login detail `registrations` (order unspecified) | By profession, then last valid day, latest first (none recorded first) | The spec was silent; each profession's longest-lasting registration comes first |
| Checks that need no data before the idempotency key | The self check (403) also runs before the re-authentication on revoke | A mistake never asks for the password |
| D7 (silent here) | `mfaRequired` counts every live grant: a clinical grant not in effect still keeps two-step login required | Two-step login does not lapse with a registration |
| Trigger: INSERT has no `verified_*` or `revoked_*`; verifier and revoker are not the registered person | Also refuses entry by the registered person on INSERT, and sets `verified_at` and `revoked_at` to the database's `now()` whatever the app writes | Nobody enters their own registration by any path, and the times are the database's, never the code's |
| `his_app` UPDATE on the six verification and revocation columns and `updated_*` | The six columns only | `his_stamp` writes the stamps in a BEFORE trigger, and PostgreSQL checks column privileges only for the columns a statement names (as in decision 0004) |
| `his_user_may_hold_role` → boolean | NULL for an unknown role | The foreign key reports an unknown role |
| R9: the database refuses the console command's grant | `admin:grant` also refuses first, naming the missing registration | The operator is told why |

## Still open

These are recorded so they are not mistaken for finished work:
- **Waiting requests from before the name migration.** Their signed payload has no name, so approving one fails with a 500 ("subject changed"). None exist in `his_dev`; elsewhere, reject and re-enter.
- **A council revoke leaves a waiting registration alone.** A registration of that profession still waiting for verification is not touched; the verifier must reject it.
- **Expiry at midnight takes up to 30 s.** The session cache holds permissions for 30 s and nothing announces an expiry. Verify, revoke and rename apply at once.
- **A rename stops clinical access** until HR enters the registration again under the new name and a second person verifies it. Whether the hospital wants this is open.
- **Two-step login for HR** is a hospital decision (R3).
- **Not built:** the certificate scan (the attachments engine), renewal reminders (the alert engine, Phase 1), checking the council's register online, qualifications and specialities, nursing roles.
- **`his_dev` was not re-seeded.** The migration is applied there but the demo seed was not re-run, so the demo doctor's and pharmacist's grants are not in effect until `npm run db:seed:demo` runs again.
- **The re-authentication dialog end to end.** The journeys never trigger it: each person had just logged in, and a login counts as a re-authentication for 5 minutes.
- **Wording.** The user-guide writer reported wording that is inconsistent or open to misreading: Revoke, Remove, Withdraw and Disable; Inbox, Approvals inbox and Approvals waiting; Pending and Waiting; "Expires after today"; and "Allergies: not recorded", which could be read as "none". The misleading "someone else in HR verifies it" now says an HR manager verifies it, never the person who entered it.
