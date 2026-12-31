# LLD: platform (the engines every module uses)

Checked against commit `de10916` on 2026-12-24. Route, table, job and kind lists below are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) sections 5 to 7. Deep references: [security.md](../../security.md), [database.md](../../database.md), [architecture.md](../../architecture.md).

## 1. Purpose and boundary

`backend/src/platform/` holds the engines that every hospital module uses and that know nothing about hospital work: authentication, authorization, the admin API for logins, the approvals engine, audit, the database helpers, HTTP plumbing, idempotency, numbering, the job library, alerts, settings and seed data. **The platform never imports a module** (ESLint; `backend/test/lint-rules.test.js` proves the rules still match). A module reaches the platform through its public file, for example `#platform/approvals/index.js`.

Workflow steps: the platform implements no step of the workflows document by itself; it carries the cross-cutting controls ("every action is logged with user and time", "nothing is deleted", "an alert not acknowledged goes one level up"). The platform parts of Hospital HR 2 (portal access) are in the admin engine below.

Decision records that built it: [0001 foundation](../../decisions/0001-phase-0-foundation.md), [0003 tariffs and approvals](../../decisions/0003-tariffs-and-approvals.md) (the approvals engine), [0004 staff logins and two-step login](../../decisions/0004-staff-logins-and-two-step-login.md), [0005 professional registration](../../decisions/0005-professional-registration.md) (clinical grants), [0017 masters](../../decisions/0017-masters.md) (`master_change`), [0021 worker and census](../../decisions/0021-worker-census.md) (jobs), [0038 incidents and alerts](../../decisions/0038-incidents-alerts.md) (alert engine).

Folder map (all under `backend/src/platform/`):

| Folder | Engine | Public file |
|---|---|---|
| `auth/` | login, two-step login, tokens, sessions, CSRF, re-authentication, rate limits | `auth/index.js` (`createAuth`) |
| `authz/` | permission map, `requirePermission`, registration rules for clinical roles | `authz/permissions.js`, `authz/registrations.js` |
| `admin/` | the admin API: logins, sessions, role grants, one-time passwords; the `platform.privileged_access` kind | `admin/index.js` (`createAdminModule`) |
| `approvals/` | maker-checker engine and the `/approvals` API | `approvals/index.js` (`createApprovals`) |
| `audit/` | ACCESS rows and the lookup log | `audit/access-log.js` |
| `db/` | `withTx`, `withTxRetry`, `lockByName`, money and date helpers, the Prisma client | `db/tx.js`, `db/client.js` |
| `http/` | request context, problem+json, security headers, zod `validate`, cookies | `http/*.js` |
| `idempotency/` | `Idempotency-Key` guard and replay | `idempotency/index.js` |
| `numbering/` | random printed numbers and gap-free counters | `numbering/index.js` |
| `jobs/` | job registry, run lease, runner, sweeper, purges, worker core, `/platform/jobs` API | `jobs/index.js` |
| `alerts/` | alert engine, escalation job, `/alerts` API | `alerts/index.js` |
| `masters/` | the shared "master change" subject of three approval kinds | `masters/master-change.js` |
| `settings/` | `app_setting` reads and writes | `settings/index.js` |
| `seed/` | platform seed (roles, departments), demo seed guard | `seed/platform-seed.js` |

## 2. Authentication and sessions (`platform/auth`)

Design (full text: [security.md](../../security.md)):

- **Tokens.** An EdDSA-signed access JWT (default 10 minutes, `ACCESS_TOKEN_TTL_SEC`) and an opaque random refresh token stored only as a SHA-256. Permissions are never put in the token ([tokens.js](../../../backend/src/platform/auth/tokens.js)).
- **Cookies** ([cookies.js](../../../backend/src/platform/auth/cookies.js)): `__Host-his_at` (access), `__Secure-his_rt` (refresh, limited to the routes that read it), `__Host-his_csrf` (signed double-submit CSRF token) and `__Secure-his_2fa` (the login second-step challenge, sent only to `/auth/login` and `/auth/login/verify`).
- **Server-side session on every request.** Each request is checked against a `session` row (idle timeout `SESSION_IDLE_SEC` 1800 s, absolute `SESSION_MAX_SEC` 12 h), cached per process for `SESSION_CACHE_SEC` (30 s). `NOTIFY his_auth 'u:<user id>'` (sent by `notifyUserAccess`, [admin/access.js](../../../backend/src/platform/admin/access.js)) clears the cache of every API process at once ([session-cache.js](../../../backend/src/platform/auth/session-cache.js), one `LISTEN` connection per process).
- **Refresh rotation with reuse detection.** A used refresh token marks the session compromised, except inside a grace window (`REFRESH_GRACE_SEC`, 10 s) for a lost response on ward Wi-Fi.
- **Login limits.** A strict per-username lockout (`LOGIN_FAILS_PER_USER`, 5) and a looser per-IP limit (`LOGIN_FAILS_PER_IP`, 50) in a window of `LOGIN_WINDOW_SEC` (900 s); counters live in `rate_limit` (Postgres, a 2-connection pool), each attempt takes its point before the password is checked ([rate-limit.js](../../../backend/src/platform/auth/rate-limit.js)). Passwords are hashed with argon2id outside any transaction ([passwords.js](../../../backend/src/platform/auth/passwords.js)).
- **Two-step login (TOTP).** Required by roles flagged `requires_two_factor` (today `it_admin` and `president` in the seed); any login may opt in. Secret sealed with `TOTP_ENC_KEY` (AES-256-GCM), 10 argon2id-hashed recovery codes, a 5-minute login challenge (`LOGIN_CHALLENGE_TTL_SEC` 300). The enrol gate (`authenticate()` in [authenticate.js](../../../backend/src/platform/auth/authenticate.js)) lets a session whose role needs two-step login and has none do nothing but set it up.
- **Re-authentication** (`requireRecentAuth()`, [recent-auth.js](../../../backend/src/platform/auth/recent-auth.js)): sensitive routes require the session to have proved who is at the keyboard (login, password change or `POST /auth/reauth`) within `REAUTH_MAX_AGE_SEC`; otherwise 403 `reauth_required` and the screen asks for the password (and code) and retries once.

### Routes: `/auth`

Hand-written from [auth.routes.js](../../../backend/src/platform/auth/auth.routes.js) because most guards are `authenticate(...)` variants, not permissions. Every write also passes the origin check and the CSRF guard in [app.js](../../../backend/src/app.js).

| Method | Path | Guard | What it does |
|---|---|---|---|
| GET | `/auth/csrf` | none (reads cookies) | Issues or refreshes the CSRF cookie and returns the token |
| POST | `/auth/login` | none; rate-limited | Password step; sets session cookies, or a login challenge cookie when a second step is needed |
| POST | `/auth/login/verify` | the challenge cookie | Second step with a TOTP or recovery code |
| POST | `/auth/refresh` | the refresh cookie | Rotates the refresh token, issues a new access token |
| POST | `/auth/logout` | cookies | Ends this session |
| POST | `/auth/logout-all` | `authenticate` (allows a pending password change or enrolment) | Ends every session of the login |
| POST | `/auth/password` | `authenticate` (allows a pending password change) | Changes the password (also counts as a re-authentication) |
| GET | `/auth/me` | `authenticate` (allows pending steps) | The signed-in user, roles, permission map for the client and flags (`mfaRequired`, password change pending) |
| POST | `/auth/reauth` | `authenticate` | Re-authentication with the password (and code) |
| GET | `/auth/mfa` | `authenticate` (allows pending enrolment) | Two-step status |
| POST | `/auth/mfa/enrol/start` | `authenticate` (enrolling) + re-auth unless at the enrol gate | Returns the secret and the otpauth URI once |
| POST | `/auth/mfa/enrol/confirm` | same | Confirms the first code; returns the recovery codes once |
| POST | `/auth/mfa/recovery-codes` | `authenticate` (enrolling) + re-auth | Replaces the recovery codes |

Problem codes: `invalid_credentials`, `account_unavailable`, `login_locked`, `password_change_required`, `session_ended`, `session_compromised`, `token_expired`, `invalid_token`, `csrf_failed`, `origin_rejected`, `reauth_required`, `mfa_enrolment_required`, `mfa_code_invalid`, `login_challenge_expired`, `rate_limited`.

## 3. Authorization (`platform/authz`)

- **Permission map.** For each request the server builds `Map<code, { all: boolean, units: Set<unitId> }>` from the user's live role grants ([auth.repo.js](../../../backend/src/platform/auth/auth.repo.js), `buildPermissions` in [permissions.js](../../../backend/src/platform/authz/permissions.js)). A code that is no longer in the registry grants nothing. A per-unit grant of a kind-restricted permission counts only if the unit kind is allowed (`UNIT_KIND_RESTRICTED_PERMISSIONS` in [shared/src/permissions.js](../../../shared/src/permissions.js): today `inpatient.icu.board.read` for ICU units).
- **`requirePermission(code, { hospitalWide })`** refuses a missing permission with 403; `{ hospitalWide: true }` refuses a grant held only for some units (used where records have no unit: patients, prices). The matched scope is left in `res.locals.scope` for list filters (`inScope`). Unknown codes and unknown options throw when the router is built.
- **Permission registry.** `shared/src/permissions.js` lists 279 codes. A route may declare only a code listed there.
- **Clinical roles need a current verified registration.** Roles with `required_profession` (`doctor`, `icu_doctor`, `pathologist`, `radiologist`, `anaesthetist`, `head_of_department`, `emergency_doctor` need MEDICAL; nursing roles NURSING; `pharmacist` PHARMACY) count only while a current verified `professional_registration` backs them ([registrations.js](../../../backend/src/platform/authz/registrations.js); the grant is refused by the admin API with 409 `registration_required` and by trigger `user_role_registration_guard`, HIS10).
- **Seeded roles.** `SEED_ROLES` in [platform-seed.js](../../../backend/src/platform/seed/platform-seed.js) defines 44 system roles with their permissions; `grantNeedsApproval` roles (`it_admin`, `hr_manager`, `hr_executive`, `billing_head`) need a second IT administrator to grant them.

## 4. The admin API (`platform/admin`)

Mounted at `/admin` by `createAdminModule({ approvals })`. IT administrators create logins for staff members, reset passwords and two-step login, disable and unlock, end sessions and grant roles. Rules D1 to D13 are in [decision 0004](../../decisions/0004-staff-logins-and-two-step-login.md): nobody changes their own access (`self_change_forbidden`), the last hospital-wide IT administrator is protected (`last_admin`), HR and IT duties are separated (`separation_of_duties`, trigger HIS09), and every action asks for a fresh re-authentication.

| Method | Path | Permission | Re-auth | Idempotency key | Effect |
|---|---|---|---|---|---|
| GET | `/admin/users` | `platform.users.read` (hospital-wide) | - | - | Search logins |
| GET | `/admin/users/:id` | `platform.users.read` | - | - | One login with its sessions, grants and registrations |
| POST | `/admin/users` | `platform.users.manage` + read | yes | `admin.login_create` | Create a login; the one-time password is shown once |
| POST | `/admin/users/:id/reset-password` | `platform.users.manage` + read | yes | - | Reset password; for a privileged holder returns 202 and an approval request |
| POST | `/admin/users/:id/reset-mfa` | `platform.users.manage` + read | yes | - | Reset two-step login (privileged holders: approval) |
| POST | `/admin/users/:id/disable`, `/enable`, `/unlock`, `/end-sessions` | `platform.users.manage` + read | yes | - | Account actions; each sends the access NOTIFY |
| POST | `/admin/users/:id/sessions/:sessionId/end` | `platform.users.manage` + read | yes | - | End one session |
| POST | `/admin/users/:id/grants` | `platform.roles.manage` + manage + read | yes | `admin.role_grant` | Grant a role (hospital-wide or for a unit); a `grantNeedsApproval` role returns an approval request |
| POST | `/admin/users/:id/grants/:grantId/revoke` | `platform.roles.manage` + manage + read | yes | - | Revoke a grant |
| GET | `/admin/roles`, `/admin/units` | `platform.users.read` | - | - | Role and unit pickers |

Source: [admin.routes.js](../../../backend/src/platform/admin/admin.routes.js). Two-step reset and privileged grants are the `platform.privileged_access` approval kind ([privileged-access.kind.js](../../../backend/src/platform/admin/privileged-access.kind.js)); its `apply` performs the grant, password reset or two-step reset recorded in `privileged_access_request` once a second IT administrator approves. It requires two-step login and re-authentication of the approver.

## 5. Approvals engine (`platform/approvals`)

A kind is a definition `{ kind, title, approvePermission, readPermission, lockName, requiresRecentAuth, requiresTwoFactor?, payload, describe, apply, annotate?, checkDecider?, canDecideFor?, onDecided? }` registered once with `approvals.registerKind` before `approvals.module()` freezes the registry (composition: [modules/index.js](../../../backend/src/modules/index.js)). The maker's service calls `requestApproval(tx, ...)` inside its own transaction; `decide()` takes the idempotency key (makers only), then the kind's named lock, then the `approval_request` row; it records the decision and runs the kind's `apply` **in the same transaction**, so a failing `apply` rolls the decision back.

Guarantees, with where each is enforced (from [approvals.engine.js](../../../backend/src/platform/approvals/approvals.engine.js)):

| Guarantee | Code | Database backstop |
|---|---|---|
| maker is not checker (403 `approval_own_request`) | `decide()` | CHECK `approval_request_maker_checker` |
| decided once (409 `approval_already_decided`) | row lock, status must be PENDING | trigger `approval_request_guard` (HIS04) |
| the approver signs what they saw (409 `approval_payload_changed`) | SHA-256 of `canonicalJson({ kind, subjectId, payload })` must equal the stored hash | hash stored in the row |
| approval and effect are one step | `apply` inside `decide()`'s transaction | - |

```mermaid
stateDiagram-v2
  [*] --> PENDING: requestApproval
  PENDING --> APPROVED: approve (apply runs)
  PENDING --> REJECTED: reject
  PENDING --> WITHDRAWN: withdraw (maker)
  APPROVED --> [*]
  REJECTED --> [*]
  WITHDRAWN --> [*]
```

Routes (from [approvals.routes.js](../../../backend/src/platform/approvals/approvals.routes.js); every route needs a session, and approve, reject and withdraw take no `Idempotency-Key` because a repeat is a 409 that carries the outcome). Who may see or decide a request is decided per kind by `approvePermission` and `readPermission` (and `canDecideFor`).

| Method | Path | Effect |
|---|---|---|
| GET | `/approvals/inbox` | Pending requests the caller may decide (oldest first, at most 100) |
| GET | `/approvals/mine` | The caller's own requests, paged by cursor |
| GET | `/approvals/:id` | One request with its subject summary |
| POST | `/approvals/:id/approve` | Decide; `expectedPayloadHash` required; re-authentication when the kind asks |
| POST | `/approvals/:id/reject` | Reject with a reason |
| POST | `/approvals/:id/withdraw` | The maker withdraws |

Kinds registered by the platform itself, and the full list across the system (each module's file lists its own):

| Kind | Title | Approver permission | Read permission | Lock | Re-auth | Two-step | Source |
|---|---|---|---|---|---|---|---|
| `platform.privileged_access` | Privileged access | `platform.roles.manage` | `platform.roles.manage` | `platform.admins` | yes | yes | `backend/src/platform/admin/privileged-access.kind.js` |


All 34 kinds in the code: billing 11, hr 3, inpatient 4, lab 1, radiology 1, pharmacy 7, records 3, patients 2 (`patients.merge`, `patients.unmerge`), mis 1 and platform 1. The list of each module is in its own file.

## 6. Audit (`platform/audit` and the database)

Audit is done by the database, not by code (see [HLD 5](../hld.md#audit)). `withTx` sets `app.user_id` and `app.request_id` for one transaction; the trigger `his_stamp` fills `created_by_id`, `updated_by_id`, `created_at`, `updated_at` and `his_audit` writes an `audit_event` row (names of changed columns and a digest, never values). Every table has an audit mode recorded as a table comment: `full` (stamp and audit rows), `stamp` (stamp only) or `none` with a stated reason; a test fails for a table with neither.

- `audit_event` is **partitioned by month** on `occurred_at`; the monthly job `platform.audit_partitions` (run as `his_maint`) prepares the next partitions ([purge.js](../../../backend/src/platform/jobs/purge.js), `AUDIT_PARTITION_MONTHS_AHEAD`); the app role can neither read nor write it.
- `recordAccess(tx, ...)` ([access-log.js](../../../backend/src/platform/audit/access-log.js)) writes one ACCESS row per user, table and row per 15 minutes through the `SECURITY DEFINER` function `his_record_access` ("who opened this chart").
- `recordLookup` writes a `security_event` row of kind `record_lookup` for each patient search (the mode and the ids found, never what was typed).

## 7. Database helpers (`platform/db`)

| Helper | File | Rule |
|---|---|---|
| `withTx(prisma, ctx, fn, opts)` | [tx.js](../../../backend/src/platform/db/tx.js) | Every write runs inside it; needs `ctx.userId` (a UUID); default 5 s timeout, 2 s max wait |
| `withTxRetry` | same | Reruns the callback on SQLSTATE 40001, 40P01 and 23505 (3 attempts) |
| `lockByName(tx, name)` | [locks.js](../../../backend/src/platform/db/locks.js) | An advisory lock until the transaction ends, keyed by a 64-bit hash of a lower-case name; refused outside `withTx`; waits bounded by `lock_timeout` (55P03 becomes 503 `try_again`) |
| `pgCode(err)` | tx.js | The SQLSTATE behind a Prisma or pg error |
| money helpers | [money.js](../../../backend/src/platform/db/money.js) | Integer paise (see [shared.md](shared.md)) |
| date helpers | [dates.js](../../../backend/src/platform/db/dates.js) | Hospital dates in Asia/Kolkata |
| `createPrisma`, `assertUtcSessions` | [client.js](../../../backend/src/platform/db/client.js) | Prisma 7 with the pg adapter; refuses to start unless sessions run in UTC |

Lock order everywhere: the idempotency key, then the named lock, then row locks, and a gap-free counter last.

## 8. HTTP plumbing (`platform/http`)

[security.js](../../../backend/src/platform/http/security.js): `requestId` (UUID in `X-Request-Id`), `securityHeaders` (helmet, CSP `default-src 'none'`), `noStore`, `originCheck`. [context.js](../../../backend/src/platform/http/context.js): `requestContext(req, res)` gives `{ userId, requestId }` for `withTx`. [validate.js](../../../backend/src/platform/http/validate.js): zod validation of `params`, `query` and `body`, the parsed values left in `req` / `res.locals.query`. [problem.js](../../../backend/src/platform/http/problem.js): `HttpProblem`, the `problems` helpers and `classifyError`, which maps database errors to RFC 9457 problems and each module's `HISnn` guard code to a stable `code` (the mapping for HIS34 to HIS44 is explicit in the file; older codes fall to 409 or 422 by SQLSTATE class). The middleware order is in [architecture.md section 5](../../architecture.md#5-request-lifecycle).

## 9. Idempotency (`platform/idempotency`)

Creating POSTs declare `requireIdempotencyKey(scope)` (400 `idempotency_key_required` without a UUID v4 header) and call `idempotent(tx, res.locals.idempotency, fn)` first inside `withTx`. The key is claimed in the business transaction (`idempotency_key`: scope, key, a SHA-256 `request_hash` of the parsed body, the stored outcome). Same key and same body replays the stored outcome with `Idempotent-Replayed: true`; same key and a different body is 422 `idempotency_key_reused`. A failed request leaves no key. The outcome is written once (trigger `idempotency_key_outcome_once`, HIS03). Keys are purged after `IDEMPOTENCY_KEY_RETENTION_DAYS` (30) by the job `platform.purge_idempotency_keys`.

## 10. Numbering (`platform/numbering`)

| Engine | Function | Used for | Guarantee |
|---|---|---|---|
| Random numbers | `issueRandomNumber` ([numbering.js](../../../backend/src/platform/numbering/numbering.js)) | UHID (10 CSPRNG digits plus a Verhoeff check digit) and other printed numbers that must not reveal volume | Drawn again while taken; the UNIQUE index is the backstop |
| Gap-free counters | `nextInSeries(tx, { series, period })` ([series.js](../../../backend/src/platform/numbering/series.js)) | `billing.receipt`, `billing.refund`, `opd.token.<staff id>`, `inpatient.admission`, `lab.sample`, `radiology.accession`, `ed.mlc`, `facilities.request`, `facilities.waste_handover`, `quality.complaint`, `quality.incident`, `records.release`, `pharmacy.purchase_order`, `pharmacy.indent`, `pharmacy.issue`, `pharmacy.count`, `pharmacy.adjustment` and the discharge and handover series | One `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` on `number_series_counter` inside the caller's transaction: no gap, no repeat; trigger `number_series_counter_guard` (HIS13) refuses any other change, and `number_series_counter_used` ties receipt and token values to their records at commit |

## 11. Settings (`platform/settings`)

`app_setting` holds settings that the API and the worker must agree on ([settings/index.js](../../../backend/src/platform/settings/index.js)): `census_first_date`, `refresh_token_retention_days`, `round_due_time`, `handover_first_date`. Environment configuration is separate ([configuration.md](../../configuration.md)).

## 12. Background jobs (`platform/jobs`)

The worker process ([worker.js](../../../backend/src/worker.js), `createWorker` in [worker-core.js](../../../backend/src/platform/jobs/worker-core.js)) starts pg-boss (schema `pgboss`, built by a migration as `his_owner`; started with `migrate: false` and `createSchema: false`), registers one queue and one cron schedule (time zone Asia/Kolkata, `missed: "skip"`) per job, and runs the hourly sweeper once at start.

- **pg-boss is the clock; `job_run` is the record and the dedupe.** The runner ([runner.js](../../../backend/src/platform/jobs/runner.js)) computes the run key ([keys.js](../../../backend/src/platform/jobs/keys.js)), claims the lease in `job_run` ([job-run.js](../../../backend/src/platform/jobs/job-run.js): `claimRun`, `heartbeat`, `finishRun`), runs the handler with a heartbeat and records the end state. Two workers claiming one key give one RUNNING row and one refusal; a SUCCEEDED run is never claimed again (trigger HIS24).
- **Handler contract.** `run.runKey`, `run.date`, `run.triggeredBy` (`SCHEDULER`, `SWEEPER`, `START`), `run.prisma`, `run.withTx(fn)` (system-user transaction for one chunk, 60 s, retried), `run.checkpoint()` (extends the lease; throws `JobLeaseLost`), `run.now()`, `run.logger`; returns counts, throws `JobSkip(code)` for a missing setting, or returns `needsReview(counts)`.
- **Sweeper** (`platform.sweeper`, hourly at :20 and once at start) catches up census and snapshot dates (up to 31 days back) and daily or monthly keys whose deadline passed, then checks every job with the shared overdue rule (`overdueRuns` in [shared/src/census-rules.js](../../../shared/src/census-rules.js)); an overdue key is logged at error level and shown red on the Background jobs screen. It does not send an alert (see [HLD 9](../hld.md#9-risks-and-open-decisions)).
- **Housekeeping jobs run as `his_maint`** through a small `pg` pool (`MAINT_DATABASE_URL`): the three purges and the audit-partition job. Without the URL they are recorded SKIPPED.
- Pools: Prisma as `his_app` (`WORKER_DB_POOL_MAX` 4), pg-boss (`WORKER_BOSS_POOL_MAX` 4 plus one listener), `his_maint` (`WORKER_MAINT_POOL_MAX` 2).

```mermaid
stateDiagram-v2
  [*] --> RUNNING: claimRun
  RUNNING --> SUCCEEDED: finishRun
  RUNNING --> NEEDS_REVIEW: handler returns needsReview
  RUNNING --> FAILED: handler throws
  RUNNING --> SKIPPED: JobSkip
  RUNNING --> RUNNING: lease lapsed, taken over
  FAILED --> RUNNING: retried (sweeper)
  SKIPPED --> RUNNING: claimed again
  SUCCEEDED --> [*]
  NEEDS_REVIEW --> [*]
```

All 20 jobs, with their catalogue entries (`JOB_CATALOGUE` in [shared/src/census-rules.js](../../../shared/src/census-rules.js); the module that registers each job lists it in its own file):

| Job (queue name) | Label on the Background jobs screen | Schedule (hospital time) | Key kind | Deadline / staleness | Registered by |
|---|---|---|---|---|---|
| `inpatient.midnight_census` | Midnight census | `5 0 * * *` (daily 00:05) | DATE (yesterday) | 02:00 on the day after the key | module `/inpatient` |
| `inpatient.expire_holds` | Release lapsed bed holds | `*/5 * * * *` (every 5 min) | TICK | overdue after 30 min without a success | module `/inpatient` |
| `platform.purge_refresh_tokens` | Clear old sign-in tokens | `30 3 * * *` (daily 03:30) | DATE | 08:00 on the key's day | platform (`backend/src/platform/jobs`, `platform/alerts`) |
| `platform.purge_rate_limits` | Clear expired rate-limit counters | `35 3 * * *` (daily 03:35) | DATE | 08:00 on the key's day | platform (`backend/src/platform/jobs`, `platform/alerts`) |
| `platform.purge_idempotency_keys` | Clear old repeat-protection keys | `40 3 * * *` (daily 03:40) | DATE | 08:00 on the key's day | platform (`backend/src/platform/jobs`, `platform/alerts`) |
| `platform.audit_partitions` | Prepare audit log storage | `0 2 1 * *` (day 1 of each month 02:00) | MONTH | 08:00 on the key's day | platform (`backend/src/platform/jobs`, `platform/alerts`) |
| `platform.sweeper` | Catch up missed runs | `20 * * * *` (hourly at :20) | TICK | overdue after 150 min without a success | platform (`backend/src/platform/jobs`, `platform/alerts`) |
| `platform.alert_escalations` | Escalate alerts nobody acknowledged | `*/5 * * * *` (every 5 min) | TICK | overdue after 30 min without a success | platform (`backend/src/platform/jobs`, `platform/alerts`) |
| `billing.not_billed_check` | Check for work done and not billed | `0 2 * * *` (daily 02:00) | DATE | 08:00 on the key's day | module `/billing` |
| `billing.interim_bills` | Interim bills on the set day | `0 6 * * *` (daily 06:00) | DATE | 10:00 on the key's day | module `/billing` |
| `hr.renewal_alerts` | Raise renewal alerts | `15 0 * * *` (daily 00:15) | DATE | 03:00 on the key's day | module `/hr` |
| `hr.staff_exit` | End access of staff who have left | `1 0 * * *` (daily 00:01) | DATE | 02:00 on the key's day | module `/hr` |
| `facilities.escalations` | Escalate late maintenance requests | `*/15 * * * *` (every 15 min) | TICK | overdue after 60 min without a success | module `/facilities` |
| `facilities.cleaning_rounds` | Make today's cleaning rounds | `5 0 * * *` (daily 00:05) | DATE | 02:00 on the key's day | module `/facilities` |
| `facilities.compliance_alerts` | Raise licence and statutory duty alerts | `20 0 * * *` (daily 00:20) | DATE | 03:00 on the key's day | module `/facilities` |
| `quality.complaint_intake` | Alert heads of department to new complaints | `*/5 * * * *` (every 5 min) | TICK | overdue after 30 min without a success | module `/quality` |
| `mis.daily_snapshot` | Freeze yesterday's daily numbers | `30 0 * * *` (daily 00:30) | DATE (yesterday) | 08:00 on the day after the key | module `/mis` |
| `mis.digest` | Build the daily digest | `0 9 * * *` (daily 09:00) | DATE | 09:15 on the key's day | module `/mis` |
| `mis.monthly_pack` | Build last month's MIS | `0 6 1 * *` (day 1 of each month 06:00) | MONTH | 12:00 on the key's day | module `/mis` |
| `mis.monthly_release` | Announce released monthly MIS | `15 6 * * *` (daily 06:15) | DATE | 12:00 on the key's day | module `/mis` |


Routes (Background jobs screen; from [jobs.routes.js](../../../backend/src/platform/jobs/jobs.routes.js)):


#### jobs

Source: `backend/src/platform/jobs/jobs.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/platform/jobs` | platform.jobs.read (hospital-wide) | - | - |
| GET | `/platform/jobs/:name/runs` | platform.jobs.read (hospital-wide) | - | - |


## 13. Alert engine (`platform/alerts`)

Modules call `raiseAlert(tx, { kind, sourceKind, sourceId, title, ... })` in the transaction of the event that causes the alert and `settleAlerts` / `cancelAlerts` in the transaction that closes the source ([alerts.engine.js](../../../backend/src/platform/alerts/alerts.engine.js)). The kinds are a catalogue in [shared/src/alert-rules.js](../../../shared/src/alert-rules.js) (`ALERT_KINDS`: label, severity, source table, the screen the Open button goes to, and levels with recipients and a default acknowledgement time). Recipients are resolved when a level starts (`NAMED`, `DEPARTMENT_HEADS`, `ROLE_HOLDERS`); a level with nobody is skipped (`LEVEL_SKIPPED`). The job `platform.alert_escalations` (every 5 minutes) moves an alert nobody acknowledged in time up one level ([alerts.job.js](../../../backend/src/platform/alerts/alerts.job.js), batch `ESCALATION_BATCH`). The only channel is the portal (`ALERT_CHANNELS = ["PORTAL"]`): no email or SMS.

| Alert kind | Severity | Source table | Levels (recipient type, roles, minutes) |
|---|---|---|---|
| `quality.serious_incident` | HIGH | `qa_incident` | 1: role holders medical_superintendent, quality_team (30) |
| `lab.critical_value` | CRITICAL | `lab_critical_entry` | 1 named ordering doctor (30); 2 heads of department (15); 3 medical_superintendent (no deadline) |
| `radiology.critical_finding` | CRITICAL | `rad_critical_entry` | same three levels |
| `quality.complaint` | NORMAL | `qa_complaint` | 1 heads of department (1440); 2 medical_superintendent, quality_team |
| `mis.digest` | NORMAL | `mis_digest` | role holders president, medical_superintendent |
| `mis.scorecard_ready` | NORMAL | `mis_scorecard` | the named doctor |
| `mis.monthly_released` | NORMAL | `mis_monthly_pack` | head_of_department, quality_team, president |
| `mis.monthly_built` | NORMAL | `mis_monthly_pack` | medical_superintendent |

```mermaid
stateDiagram-v2
  [*] --> OPEN: raiseAlert (level 1)
  OPEN --> OPEN: escalation job, one level up
  OPEN --> ACKNOWLEDGED: a recipient acknowledges
  OPEN --> SETTLED: source closed or withdrawn
  OPEN --> CANCELLED: source cancelled
  ACKNOWLEDGED --> [*]
  SETTLED --> [*]
  CANCELLED --> [*]
```

Database guards (`alert_guard`, `alert_recipient_guard`, `alert_event_guard`, HIS42): an alert is raised OPEN at level 1, moves up one level at a time, is acknowledged only by someone told of it at a level reached, never changes once it leaves OPEN, and is never deleted; recipients and the timeline are insert-only.

Routes (from [alerts.routes.js](../../../backend/src/platform/alerts/alerts.routes.js); "signed in" routes scope to the caller's own alerts in the service):


#### alerts

Source: `backend/src/platform/alerts/alerts.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/alerts/mine/count` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/alerts/mine/search` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/alerts/lookups` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/alerts/search` | alerts.read_all (hospital-wide) | - | - |
| POST | `/alerts/report/ack-times` | alerts.read_all (hospital-wide) | - | - |
| GET | `/alerts/settings` | any of: alerts.read_all \| alerts.settings.manage | - | - |
| POST | `/alerts/settings` | alerts.settings.manage (hospital-wide) | - | `alerts.setting` |
| GET | `/alerts/:id` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/alerts/:id/acknowledge` | signed in only at route level (own records, or checked in the service; see the file header) | - | `alerts.acknowledge` |


Screens: see [frontend.md](frontend.md) (bell, My alerts, All alerts, Acknowledgement times, Alert times).

## 14. Masters and settings subjects (`platform/masters`)

[master-change.js](../../../backend/src/platform/masters/master-change.js) is the shared subject of three approval kinds (`pharmacy.formulary_change`, `lab.test_setup_change`, `radiology.study_setup_change`): one insert-only `master_change` row per proposal (an operation and its payload, exactly as validated) with the propose and check flows and the paging of the lists. [demo-seed.js](../../../backend/src/platform/masters/demo-seed.js) belongs to the demo seed.

## 15. Seed (`platform/seed`)

`npm run db:seed` ([platform-seed.js](../../../backend/src/platform/seed/platform-seed.js)) idempotently adds the system roles and their permissions (it never removes a permission), the IT and HR departments, designations and the roles each suggests, the system user (`SYSTEM_USER_ID`, kind SYSTEM), provisional scales (default triage scale, early-warning scale, facilities priority limits, alert acknowledgement settings, red-flag rule versions) and the OT units. `npm run db:seed:demo` (`backend/scripts/seed-demo.js` and `backend/src/demo-seed.js`, with [demo-guard.js](../../../backend/src/platform/seed/demo-guard.js)) refuses any database but `his_dev` and writes invented demo staff and patients. `npm run admin:grant -w backend` grants `it_admin` at the console with the owner connection (the only way to make the first administrators).

## 16. Tables owned by the platform

Audit modes, triggers (with the SQLSTATE they raise), CHECKs and grants are read from the migrated database. Partitions of `audit_event` are not listed. Platform tables are in `platform.prisma`; the alert tables are in `alerts.prisma`.


Schema file `backend/prisma/schema/platform.prisma`; ER diagram: [er/platform.md](../er/platform.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `app_user` | FK: staff_id→staff; state: kind (platform_user_kind), status (platform_user_status); cols: username, display_name, password_hash, password_changed_at | full | triggers: `app_user_access_end_guard` (HIS40), `app_user_exit_access_on_insert`; 2 CHECKs (`app_user_username_lower`, `app_user_token_version_nonneg`) | SELECT, INSERT, UPDATE(7 columns) |
| `session` | FK: user_id→app_user; cols: last_seen_at, idle_timeout_sec, absolute_expires_at, revoked_at | stamp | 2 CHECKs (`session_idle_positive`, `session_token_version_nonneg`) | SELECT, INSERT, UPDATE |
| `refresh_token` | FK: session_id→session; cols: token_hash, used_at, revoked_at, revoked_reason | stamp | - | SELECT, INSERT, UPDATE |
| `user_mfa` | FK: user_id→app_user; cols: secret_enc, enabled_at, last_step, pending_until | full | triggers: `user_mfa_guard` (HIS08); 1 CHECK (`user_mfa_last_step_nonneg`) | SELECT, INSERT, UPDATE(4 columns) |
| `user_recovery_code` | FK: user_id→app_user; cols: code_hash, used_at | full | triggers: `user_recovery_code_guard` (HIS08); 1 CHECK (`user_recovery_code_hash_argon2id`) | SELECT, INSERT, UPDATE(1 column) |
| `login_challenge` | FK: user_id→app_user; cols: token_hash, ip, expires_at, attempts | stamp | triggers: `login_challenge_guard` (HIS08); 3 CHECKs (`login_challenge_attempts_range`, `login_challenge_hash_hex`, `login_challenge_short_lived`) | SELECT, INSERT, UPDATE(2 columns) |
| `role` | cols: code, name, description, is_system | full | triggers: `role_two_factor_guard` (HIS08), `role_grant_approval_guard` (HIS08), `role_required_profession_guard` (HIS08) | SELECT, INSERT, UPDATE; his_report SELECT |
| `role_permission` | FK: role_id→role; cols: permission | full | triggers: `role_permission_duties_guard` (HIS09) | SELECT, INSERT, UPDATE; his_report SELECT |
| `user_role` | FK: user_id→app_user, role_id→role, unit_id→unit; cols: expires_at, revoked_at | full | triggers: `user_role_guard` (HIS07/HIS08), `user_role_duties_guard` (HIS09), `user_role_registration_guard` (HIS10), `user_role_icu_doctor_unit` (HIS31); 1 CHECK (`user_role_expiry_after_grant`) | SELECT, INSERT, UPDATE(1 column); his_report SELECT |
| `department` | cols: code, name, active | full | - | SELECT, INSERT, UPDATE; his_report SELECT |
| `unit` | FK: department_id→department; state: kind (platform_unit_kind); cols: code, name, active | full | triggers: `unit_setup_guard` (HIS23) | SELECT, INSERT, UPDATE; his_report SELECT |
| `audit_event` | cols: occurred_at, table_name, row_id, action | none (is the audit log) | - | no UPDATE |
| `security_event` | cols: occurred_at, kind, user_id, session_id | none (append-only security log) | - | SELECT, INSERT, no UPDATE; his_report SELECT |
| `rate_limit` | cols: key, points, expire | none (login counters, not records) | - | SELECT, INSERT, UPDATE |
| `idempotency_key` | cols: key, scope, request_hash, response_status | stamp | triggers: `idempotency_key_outcome_once` (HIS03); 4 CHECKs (`idempotency_key_hash_hex`, `idempotency_key_scope_shape`, `idempotency_key_outcome_pair`, …) | SELECT, INSERT, UPDATE(2 columns) |
| `approval_request` | state: status (platform_approval_status); cols: kind, subject_id, summary, payload_hash | full | triggers: `approval_request_guard` (HIS04), `pharmacy_limit_approval_guard` (HIS37); 8 CHECKs (`approval_request_summary`, `approval_request_kind_shape`, `approval_request_hash_hex`, …) | SELECT, INSERT, UPDATE(2 columns) |
| `privileged_access_request` | FK: target_user_id→app_user, role_id→role, unit_id→unit; cols: expires_at | full | triggers: `privileged_access_request_frozen` (HIS08); 2 CHECKs (`privileged_access_request_shape`, `privileged_access_request_expiry`) | SELECT, INSERT, no UPDATE |
| `number_series_counter` | cols: series, period, last_value | full | triggers: `number_series_counter_guard` (HIS13), `number_series_counter_used` (HIS13); 3 CHECKs (`number_series_counter_series_shape`, `number_series_counter_period_shape`, `number_series_counter_value_positive`) | SELECT, INSERT, UPDATE(1 column) |
| `master_change` | cols: kind, op, target_id, payload | full | 2 CHECKs (`master_change_payload_object`, `master_change_kind_op`) | SELECT, INSERT, no UPDATE |
| `job_run` | state: status (platform_job_run_status); cols: job, run_key, claimed_by, lease_until | none (operational lease state, not records: a heartbeat every 30 seconds would only be noise; nothing here is patient data) | triggers: `job_run_guard` (HIS24); 1 CHECK (`job_run_shape`) | SELECT, INSERT, UPDATE(10 columns) |
| `app_setting` | cols: key, value | full | 2 CHECKs (`app_setting_value`, `app_setting_date_exists`) | SELECT, INSERT, UPDATE(1 column) |

Schema file `backend/prisma/schema/alerts.prisma`; ER diagram: [er/alerts.md](../er/alerts.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `alert` | FK: patient_id→patient, unit_id→unit, department_id→department, named_staff_id→staff +2; cols: kind, severity, source_kind, source_id | full | triggers: `alert_guard` (HIS42); 13 CHECKs (`alert_kind_shape`, `alert_source_kind_shape`, `alert_severity`, …) | SELECT, INSERT, UPDATE(11 columns) |
| `alert_recipient` | FK: alert_id→alert, staff_id→staff; cols: level, added_at | full | triggers: `alert_recipient_guard` (HIS42); 1 CHECK (`alert_recipient_level`) | SELECT, INSERT, no UPDATE |
| `alert_event` | FK: alert_id→alert, by_staff_id→staff; cols: kind, level, at, note | full | triggers: `alert_event_guard` (HIS42); 3 CHECKs (`alert_event_kind`, `alert_event_level`, `alert_event_note`) | SELECT, INSERT, no UPDATE |
| `alert_ack_setting` | FK: set_by_staff_id→staff; cols: kind, level, minutes, effective_from | full | triggers: `alert_ack_setting_guard` (HIS42); 4 CHECKs (`alert_ack_setting_kind_shape`, `alert_ack_setting_level`, `alert_ack_setting_minutes`, …) | SELECT, INSERT, no UPDATE |


Enum types of these tables:

| Enum type (database) | Values |
|---|---|
| `platform_user_kind` | `HUMAN`, `SYSTEM`, `SERVICE`, `DEVICE` |
| `platform_user_status` | `ACTIVE`, `LOCKED`, `DISABLED` |
| `platform_unit_kind` | `WARD`, `ICU`, `OPD`, `EMERGENCY`, `OT`, `LAB`, `RADIOLOGY`, `PHARMACY`, `STORE`, `OFFICE` |
| `platform_approval_status` | `PENDING`, `APPROVED`, `REJECTED`, `WITHDRAWN` |
| `platform_privileged_action` | `GRANT_ROLE`, `RESET_PASSWORD`, `RESET_TWO_STEP` |
| `platform_job_run_status` | `RUNNING`, `SUCCEEDED`, `FAILED`, `SKIPPED`, `NEEDS_REVIEW` |


Other guards worth naming: `HIS01` (a write without `app.user_id`), `HIS02` (`his_record_access` refused), `HIS03` (idempotency outcome written twice), `HIS04` (approval state machine), `HIS07` (a grant to the acting user), `HIS08` (frozen or owner-only change on role, login, two-step and registration tables), `HIS09` (separation of duties between HR and IT grants), `HIS10` (clinical grant without a current verified registration), `HIS13` (number counter), `HIS24` (job run), `HIS37` (the pharmacy approval-limit guard on `approval_request`), `HIS42` (alerts). Details: [database.md](../../database.md).

## 17. Problem codes the platform raises

Codes used in `backend/src/platform` (generic ones such as `validation_failed`, `forbidden`, `not_found`, `conflict`, `duplicate` and `rule_violated` apply to every route and are produced by `problems` and `classifyError`):

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `above_approval_limit` | 403 { limitPaise, amountPaise }: the amount is above the limit of every role you hold for this kind (approve and reject both) |
| `account_unavailable` | - |
| `alert_not_open` | 409: the alert is acknowledged, settled or cancelled already |
| `approval_already_decided` | 409 { status, decidedAt, decidedByYou } |
| `approval_own_request` | 403: a second person must decide |
| `approval_payload_changed` | 409: not the request on the approver's screen; reload |
| `auth_required` | no access cookie: try a refresh, then log in |
| `bad_request` | unreadable body, bad URL encoding, wrong content type |
| `conflict` | - |
| `csrf_failed` | - |
| `duplicate` | a record with the same unique value exists |
| `forbidden` | - |
| `grant_exists` | 409: the user already holds this role for that unit (or hospital-wide) |
| `idempotency_key_required` | 400: send an Idempotency-Key header (a UUID) |
| `idempotency_key_reused` | 422 { resourceId? }: that key was already used for a different request |
| `internal` | Patients and creating requests (409/400/422/429; none is retryable as is). |
| `invalid_credentials` | - |
| `invalid_token` | - |
| `last_admin` | 409: this would leave no active hospital-wide IT administrator |
| `login_challenge_expired` | 401: the second step timed out, was used or failed 5 times; log in again |
| `login_locked` | - |
| `master_changed` | 409: the change was written against a version that is no longer current; withdraw it and propose again from the new version |
| `mfa_code_invalid` | 401: wrong or reused code (or recovery code); the attempt counts |
| `mfa_enrolment_required` | 403: a role you hold needs two-step login; set it up first |
| `no_staff_record` | 403: this login is not linked to an active staff record, so there are no shifts or leave of its own |
| `not_a_staff_login` | a SYSTEM, SERVICE or DEVICE user: the admin screens never manage it |
| `not_alert_recipient` | 403: only a person the alert has reached so far acknowledges it (reading every alert does not give that right) |
| `not_found` | - |
| `origin_rejected` | - |
| `password_change_required` | - |
| `payload_too_large` | - |
| `rate_limited` | 429 { retryAfterSec } with Retry-After: too many lookups; wait, do not repeat |
| `reauth_required` | 403: confirm the password (and code) at POST /auth/reauth, then retry once |
| `record_closed` | 409: the medical record is closed; a clinical write on this stay is refused until it is reopened (HIS34) |
| `registration_required` | 409 { profession }: this role needs a current verified registration of that profession; HR adds it on the staff record |
| `rule_violated` | a database rule refused the change (CHECK, exclusion) |
| `self_change_forbidden` | 403: nobody changes their own login or roles through the admin screens |
| `separation_of_duties` | 409: one login may not both make staff records and hand out access (D1) |
| `service_unavailable` | database unreachable or overloaded |
| `session_compromised` | - |
| `session_ended` | revoked, idle, expired or access ended: log in again |
| `setting_invalid` | 422 { reason: "MINUTES" \| "NO_DEADLINE" \| "UNKNOWN_KIND" }: the minutes are not 5 to 1440 in steps of 5, or the level has no deadline, or the kind o |
| `staff_has_login` | 409: this staff member already has a login |
| `staff_not_active` | 409: a login is created only for ACTIVE or NOTICE staff |
| `token_expired` | access token expired: refresh once and retry |
| `try_again` | a busy-database conflict that did not clear after retries |
| `validation_failed` | - |

