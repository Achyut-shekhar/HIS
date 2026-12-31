# 0004 Staff logins and two-step login: staff records, logins, roles, TOTP and re-authentication

Date: 2026-12-15. Status: accepted.

Phase 0, slice A: HR keeps staff records; IT creates logins for them, resets passwords, disables, enables and unlocks logins, ends sessions, and grants and revokes roles, with roles suggested from the designation. IT administrators must use two-step login (TOTP), and every sensitive admin action needs the password (and code) confirmed within the last 5 minutes. After an independent review, a fixer changed some behaviour (H1, M1, M2a, M3, L1, L2, L4 below); this record describes the fixed behaviour. It covers what were Phase 0 "Next" items 1 (staff and users screens, HR 1 and 2) and 5 (TOTP for IT admins, re-authentication for grants) before this slice; [phase-0-status.md](../phase-0-status.md) now lists them as done. This record keeps the decisions that matter later, the places where the code differs from the spec and why, and what is still open. All data in the repository is synthetic.

What was built:
- **Database.** Three migrations: [`admin_logins_two_step`](../../backend/prisma/migrations/20261214161950_admin_logins_two_step/migration.sql), [`staff_update_columns`](../../backend/prisma/migrations/20261214170316_staff_update_columns/migration.sql) and `harden_two_step` (from the review). They add four tables (`designation_role`, `user_mfa`, `user_recovery_code`, `login_challenge`), the columns `role.requires_two_factor` and `session.reauth_at`, two partial unique indexes on `user_role`, CHECKs, guard triggers (`HIS07`, `HIS08`, `HIS09`) and column-level UPDATE grants on `app_user`, `user_role`, `staff` and the new tables. [database.md](../database.md#the-login-and-two-step-tables-rules-in-sql) has the details.
- **Two-step login and re-authentication.** In [backend/src/platform/auth/](../../backend/src/platform/auth/): [totp.js](../../backend/src/platform/auth/totp.js) (RFC 6238 and the sealed secret), [mfa.service.js](../../backend/src/platform/auth/mfa.service.js) and [mfa.repo.js](../../backend/src/platform/auth/mfa.repo.js) (enrolment, recovery codes, the shared second-factor check), [recovery-codes.js](../../backend/src/platform/auth/recovery-codes.js), [recent-auth.js](../../backend/src/platform/auth/recent-auth.js) (`requireRecentAuth`), and additions to [auth.service.js](../../backend/src/platform/auth/auth.service.js) (the login second step, `/auth/reauth`), [authenticate.js](../../backend/src/platform/auth/authenticate.js) (the enrol gate), [cookies.js](../../backend/src/platform/auth/cookies.js) and [rate-limit.js](../../backend/src/platform/auth/rate-limit.js).
- **Admin API.** [backend/src/platform/admin/](../../backend/src/platform/admin/), mounted at `/admin` by `createModules()` like `/approvals`: logins, their sessions and grants, and the role and unit lists. [access.js](../../backend/src/platform/admin/access.js) holds what every access change shares: the last-administrator check (D3) and the NOTIFY (D5).
- **The `hr` module.** The third hospital module: [backend/src/modules/hr/](../../backend/src/modules/hr/), at `/hr` (designations, departments, staff records).
- **Shared rules.** [contracts/admin.js](../../shared/src/contracts/admin.js), [contracts/hr.js](../../shared/src/contracts/hr.js), additions to [contracts/auth.js](../../shared/src/contracts/auth.js) (TOTP and recovery code formats, `REAUTH_MAX_AGE_SEC`) and eleven problem codes in [problems.js](../../shared/src/problems.js) (ten from the build, `separation_of_duties` from the review).
- **Configuration.** `TOTP_ENC_KEY` in [config.js](../../backend/src/config.js); bootstrap's `.env` planning moved to [scripts/bootstrap-env.js](../../backend/scripts/bootstrap-env.js), which adds the key to an existing `.env` ([configuration.md](../configuration.md#totp_enc_key-back-it-up-never-change-it)).
- **Seeds.** [platform-seed.js](../../backend/src/platform/seed/platform-seed.js) ships nine designations, the designation-role map and `requiresTwoFactor` on `it_admin`; [demo-staff.js](../../backend/src/platform/seed/demo-staff.js) adds `demo_hr` (`hr_manager`, `DEMO-0007`).
- **Screens.** [frontend/src/features/admin/](../../frontend/src/features/admin/): the staff list, a staff page, new and edit staff, the create-login dialog, the logins list, a login's page with its actions, the grant dialog. [frontend/src/features/platform/auth/](../../frontend/src/features/platform/auth/): the login second step ([LoginVerifyPage.jsx](../../frontend/src/features/platform/auth/LoginVerifyPage.jsx)), two-step set-up and the enrol gate ([TwoStepSetupPage.jsx](../../frontend/src/features/platform/auth/TwoStepSetupPage.jsx)), Security ([SecurityPage.jsx](../../frontend/src/features/platform/auth/SecurityPage.jsx)) and the re-authentication dialog ([ReauthProvider.jsx](../../frontend/src/features/platform/auth/ReauthProvider.jsx)). The navbar gains an Administration group, and the home page IT and HR tiles ([navigation.js](../../frontend/src/app/navigation.js)).
- **End-to-end journeys.** [staff-and-logins.spec.js](../../e2e/tests/staff-and-logins.spec.js) and [it-admin.spec.js](../../e2e/tests/it-admin.spec.js) (`npm run e2e`).

## Decisions

The spec numbers its decisions D1 to D13. They are defaults: the hospital may change them later.

### D1 Separation of duties

**What it is.** HR creates and edits staff records (`hr.staff.manage`). IT creates logins, resets passwords and grants roles (`platform.users.manage`, `platform.roles.manage`). IT can read staff (`hr.staff.read`); `hr_manager` can read logins (`platform.users.read`), `hr_executive` cannot. No seeded role holds both `hr.staff.manage` and `platform.users.manage`. Since the review (M2a) it is enforced on grants too: nobody may hold both a role with `hr.staff.manage` and a role with `platform.users.manage` or `platform.roles.manage`. Such a grant answers 409 `separation_of_duties`, and a database trigger refuses it (`HIS09`). A staff list or page shows the staff member's login (id, username, status) only to a caller who also holds `platform.users.read` hospital-wide; otherwise the field is absent.

**Why.** One person cannot invent an employee and then give that employee access. The tests in [staff.test.js](../../backend/src/modules/hr/features/staff/staff.test.js), [logins.test.js](../../backend/src/platform/admin/logins.test.js) and [grants.test.js](../../backend/src/platform/admin/grants.test.js) check each refusal. Before the review it held only for the seeded roles: an IT administrator could grant `it_admin` and `hr_manager` to one person.

### D2 Nobody changes their own access

**What it is.** Through the admin API you cannot reset the password or two-step login of your own login, disable, enable or unlock it, end its sessions, or grant or revoke its roles: 403 `self_change_forbidden`, checked before anything is read. HR cannot edit their own staff record either, not even the name, because the status is access. The database refuses a grant to the acting user with trigger `user_role_guard` (SQLSTATE `HIS07`).

**Why.** It stops self-escalation, even through a bug in the app. Like maker-checker in [decision 0003](0003-tariffs-and-approvals.md), the trigger compares with the `app.user_id` the app sets per transaction, so it holds if the API check is missing (a mutation test removed it and the trigger refused). `app.user_id` is set by `his_app` itself, so `HIS07` (like `HIS09`) guards against bugs in the application, not against someone with stolen database credentials, who can name any user.

### D3 The last IT administrator is protected

**What it is.** An administrator is a HUMAN login that is ACTIVE, has a password, has a staff record that is ACTIVE or NOTICE, has no `accessEndsAt` in the past, and holds an unrevoked hospital-wide `it_admin` grant with no expiry (M3: before the review an unexpired grant with an end date counted too, though it would lapse on its own). Four changes are refused with 409 `last_admin` when they would leave none: disabling the login, revoking that grant, resetting its two-step login, and HR moving the staff record from ACTIVE or NOTICE to SUSPENDED. The count and the change run under the named lock `platform.admins`, taken before any row lock, with a 3 s `lock_timeout` (503 `try_again` beyond it). An administrator whose two-step login was reset still counts: they can enrol at their next login.

**Why.** Otherwise the hospital can lock itself out. [last-admin.test.js](../../backend/src/platform/admin/last-admin.test.js) shows that two administrators disabling each other at the same moment end with exactly one success.

### D4 One-time passwords come from the server

**What it is.** Creating a login and resetting a password make a random password ([one-time-password.js](../../backend/src/platform/admin/one-time-password.js): 15 random bytes as base64url, 20 characters, the demo seed's alphabet) and return it once, with `Cache-Control: no-store`. The login must change it at the next login. A reset also ends every session of that user. The value is stored only as its argon2id hash; it never reaches a log line, an error, an audit row, a security event or an idempotency record. A replayed create (same `Idempotency-Key`) answers `oneTimePassword: null`: the password was shown once; reset it to issue another. In the browser it lives only in the mutation's result (`gcTime: 0`) until the dialog's Done.

**Why.** The administrator never chooses a password, and it cannot leak through logs or the browser.

### D5 Access changes apply at once

**What it is.** Every write that changes what a user may do sends `NOTIFY his_auth 'u:<user id>'` in its own transaction, so it is sent only if the change commits: status changes, password and two-step resets, ending sessions, grants and revokes, and HR changing the status of a staff record that has a login. Ending one session sends `s:<session id>` instead. The process that made the change also drops its own cache after the commit. Disable, password reset and two-step reset also end every session (new token version, sessions and refresh tokens revoked). Since the review (L4), HR suspending a staff record also ends that login's sessions; before, the next request was refused by the staff-status check alone.

**Why.** Other API processes drop their cached permissions at once instead of within 30 seconds. [access-notify.test.js](../../backend/src/platform/admin/access-notify.test.js) listens on a real `LISTEN` connection, and runs two app instances: a grant made in one is in force in the other at once, and so is a revoke, a disable and a staff suspension.

### D6 Fresh re-authentication for sensitive actions

**What it is.** `requireRecentAuth()` ([recent-auth.js](../../backend/src/platform/auth/recent-auth.js)) refuses a request with 403 `reauth_required` unless the session's `reauth_at` is at most 300 s (`REAUTH_MAX_AGE_SEC`) older than the time the request was authenticated. It guards creating a login, resetting a password, disable, enable, unlock, ending all sessions or one, resetting someone's two-step login, granting and revoking a role, regenerating your own recovery codes, and (M1) starting and confirming two-step set-up by choice; set-up at the enrol gate needs none, as the user has just logged in. `reauth_at` is set when a login completes and by `POST /auth/reauth` (the password, and the code or a recovery code when enrolled). A password change counts only for a user without two-step login, whose only factor is the password; with two-step login the new session keeps the old `reauth_at` (H1). Confirming enrolment does not count (M1). Refreshing the access token does not renew it, and a session without one is refused. The window is checked when a route is built (1 to 900 s).

On the screen, a mutation refused with `reauth_required` opens the re-authentication dialog and, once confirmed, sends the same request once more with the same `Idempotency-Key` ([reauth.js](../../frontend/src/features/platform/auth/reauth.js)). A second `reauth_required` is the answer, never a loop; Cancel leaves the action not done.

**Why.** A walked-away, still logged-in admin PC cannot be used to hand out access, or to tie the login to someone else's phone. A proof must cover every factor the user has, which is why a password change alone no longer counts for a user with two-step login. HR writes and approvals are not behind it (see the departures table and Still open).

### D7 Two-step login is required for roles flagged `requiresTwoFactor`

**What it is.** `role.requires_two_factor` marks roles whose holders must use two-step login. Only `it_admin` is flagged: the platform seed sets it, the migration sets it on databases seeded earlier, and seeding only ever turns it on. A user with a live grant of such a role (hospital-wide or for a unit) who has not enrolled gets a session that can only enrol: the enrol gate in [authenticate.js](../../backend/src/platform/auth/authenticate.js) answers every other route 403 `mfa_enrolment_required`. It fails closed: a principal that does not say it is enrolled is refused when two-step login is required. The forced password change comes first. Routes that opt in: `GET /auth/me`, `POST /auth/logout-all` and `POST /auth/password` (during either pending step), and `/auth/mfa*` (during pending enrolment only). `POST /auth/logout` needs no session. Any login may enrol voluntarily from the Security page, after re-authentication (M1); from then on its logins ask for a code too.

**Why.** The plan's privileged-account rule ("TOTP for IT admins from day one"). Which other roles need it is a hospital decision.

### D8 TOTP details

**What it is.** RFC 6238 over RFC 4226 with HMAC-SHA1, 6 digits and 30-second steps ([totp.js](../../backend/src/platform/auth/totp.js)). The current step and one either side are accepted, and only a step later than the last accepted one (`user_mfa.last_step`), so a code, or an earlier one, is never accepted twice. Recording the step is a compare-and-set, so two requests with one code make one success, and since the review (L1) the database lets `last_step` only increase. The secret is 20 random bytes, stored only sealed: AES-256-GCM under `TOTP_ENC_KEY`, a fresh 12-byte IV each time, with `his:user_mfa:v1:<user id>` as additional data, so a ciphertext copied to another user's row fails to open. The key is a 32-byte secret in `.env` ([configuration.md](../configuration.md#totp_enc_key-back-it-up-never-change-it)). Implemented with `node:crypto` only and tested against the RFC 4226 and RFC 6238 vectors ([totp.test.js](../../backend/src/platform/auth/totp.test.js)). The authenticator app's entry is labelled `GEIMS HIS:<username>`.

**Why.** Small, fully testable, no extra dependency. Encrypting the secret means a database copy alone does not give the codes.

### D9 Recovery codes

**What it is.** 10 codes of 10 base32 characters (50 random bits each), shown as `XXXXX-XXXXX`, any letter case, dashes and spaces ignored ([recovery-codes.js](../../backend/src/platform/auth/recovery-codes.js)). Each is stored as an argon2id hash with the password parameters, and a check runs the hash of every unused code. A code works once: marking it used is a compare-and-set, and trigger `user_recovery_code_guard` keeps `used_at` set once (`HIS08`). They are shown once, when enrolment is confirmed and when the user asks for a new set, which retires the old set by marking it used; nothing is deleted. A recovery code completes the login second step and a re-authentication like a TOTP code; it never needs `TOTP_ENC_KEY`.

**Why.** The plan's rule. A lost or broken phone then does not lock the user out until IT resets the login.

### D10 The login second step is server-side state

**What it is.** After a correct password for a user with two-step login, `POST /auth/login` answers 200 `{ status: "second_step" }` and sets no session cookie. It creates a `login_challenge` row instead: a random 32-byte token, stored only as its SHA-256, valid 5 minutes, at most 5 code attempts, used once. The token travels in cookie `__Secure-his_2fa` (httpOnly, Secure, SameSite=Strict, `Path=/api/v1/auth/login`, `Max-Age=300`). `POST /auth/login/verify { code } | { recoveryCode }` takes a lockout point and a challenge attempt before checking the code, then consumes the challenge and creates the session in one transaction. The fifth wrong code ends the challenge. A challenge also ends when the login stops being allowed (403 `account_unavailable`), when the password changes after it began, or when the two-step login is reset. The client's IP is recorded on the challenge, not checked.

**Why.** No half-logged-in session exists, so a stolen password alone gets nothing. [two-step-login.test.js](../../backend/src/platform/auth/two-step-login.test.js) covers the window, replay, the attempt limit, expiry, one use and races.

### D11 Roles are suggested from the designation

**What it is.** `designation_role` maps each designation to the roles it suggests, seeded by the platform seed: `IT_ADMIN` to `it_admin`, `HR_MGR` to `hr_manager`, `HR_EXEC` to `hr_executive`, `FRONT_OFFICE_EXEC` to `front_office`, `CASHIER` to `cashier`, `MEDICAL_OFFICER` to `doctor`, `PHARMACIST` to `pharmacist`, `BILLING_EXEC` to `billing_executive`, `BILLING_HEAD` to `billing_head`. `GET /hr/designations` returns each designation's `suggestedRoles`; the grant dialog lists them first. IT still chooses. There is no edit screen; the app may add a pair but never change or remove one.

**Why.** The plan: "roles are proposed from the staff member's designation".

### D12 Clinical roles can be granted, with a note

Superseded by [decision 0005](0005-professional-registration.md): a clinical role now needs a current verified professional registration, and `CLINICAL_ROLES` is gone.

**What it is.** `doctor` and `pharmacist` (`CLINICAL_ROLES` in [admin.view.js](../../backend/src/platform/admin/admin.view.js)) can be granted. The API marks them `clinical`, and the grant dialog shows that professional registration is not checked yet.

**Why.** It keeps the demo usable; professional registration (the next Phase 0 item) closes it.

### D13 Only HUMAN logins

**What it is.** SYSTEM, SERVICE and DEVICE users appear in no list, and every admin route refuses them with 403 `not_a_staff_login`.

**Why.** They have their own flows (machine keys and device enrolment, not built).

### Codes in logs, never secrets

The admin routes log only an action name and ids. [logger.js](../../backend/src/logger.js) also redacts the fields `secret`, `secretEnc`, `otpauthUri`, `recoveryCode`, `recoveryCodes`, `codeHash`, `tokenHash` and `oneTimePassword` at every depth of a logged object (L2; before the review the pino paths `*.secret` and so on reached one level only); the redaction is a safety net, and the test below is the proof. [logs.test.js](../../backend/test/logs.test.js) drives enrolment, logins with right and wrong codes, recovery codes, re-authentication, login creation and password resets at trace level, and fails if a secret, a code, a recovery code, a challenge token or a one-time password reaches a log line, a security event's detail, or any response but the ones named in D4, D8 and D9. A security event's `detail` holds ids, codes and counts only: who acted (`by`), the grant, role and unit ids, the disable reason code, the factor used (`totp` or `recovery_code`), attempt numbers and how many recovery codes are left. A test also moves one user's sealed secret to another user's row: the code then fails with a 500, and nothing of the secret is logged.

## Mutation checks, per step

Each guard in spec section 8 (and some more) was broken on purpose in an isolated copy of the repository; a test had to fail with an assertion, and the file was restored byte-identical (SHA-256). The figures come from each step's run log. They were run before the review's fixes, which came with their own tests.

| Step | Builder | Mutations | Result |
| --- | --- | --- | --- |
| 1: migration, `requireRecentAuth`, seeds | 1 | 11 | 11 caught |
| 2a: `hr` module, admin API | A | 20 | 19 caught. The one survivor removed the one-time-password routes' own `no-store` header; it is equivalent, because every API response is `no-store` already ([http/security.js](../../backend/src/platform/http/security.js)), and the tests assert `no-store` on both responses |
| 2b: two-step login | B | 26 | 26 caught. One (the sealed secret added to `GET /auth/mfa`) first survived; the logs test was strengthened, and the re-run caught it |
| 2c: screens | frontend | 14 | 14 caught (one-time password and recovery codes never in the query cache or storage, the re-auth retry runs once with the same key, actions hidden on your own login, a wrong code never ends the session) |

## Departures from the spec, in one place

| Spec | Code | Why |
| --- | --- | --- |
| One partial unique index on `user_role` | Two: `user_role_one_live_per_unit` and `user_role_one_live_hospital_wide` | In a plain unique index two NULL units never conflict, and Prisma cannot model `NULLS NOT DISTINCT` |
| Set-once triggers for `revoked_at` and `used_at`; `HIS07` for a self-grant | Also `HIS08` for every other set-once or fixed-column rule: a grant keeps its user, role and unit and starts unrevoked; a recovery code keeps its user and hash and starts unused; a login challenge keeps its token, user, IP and expiry, starts unused with no attempts, only counts up, and never changes once used | Each is a bug or an attack, never a user mistake: a 500, logged |
| `designation_role` read-only to the app | `his_app` may SELECT and INSERT it (no UPDATE) | The platform seed runs as `his_app` and adds pairs |
| Grants include the `updated_*` columns | No grant on stamp columns | `his_stamp` writes them in a BEFORE trigger, and PostgreSQL checks column privileges only for the columns a statement names |
| Seed `requiresTwoFactor` on `it_admin` | The migration also sets it on databases seeded earlier, as the system user (audited); seeding only turns it on | A `his_dev` seeded before the slice would otherwise keep IT admins without two-step login |
| Username lower-case | Typed in any case, checked as ASCII, then lower-cased | Unicode case mapping must never turn another character into a-z (the Kelvin sign lower-cases to k) |
| `/disable { reason }` | `reason` is one of `LEFT_HOSPITAL`, `LONG_LEAVE`, `SECURITY_CONCERN`, `OTHER` | A security event's detail holds codes only, never typed text |
| Full name: clean text, 2 to 200 | Also starts with a letter (any script) | A name exported to a spreadsheet must not start like a formula (`=`, `+`, `-`, `@`) |
| `TOTP_ENC_KEY`: a 32-byte secret | Canonical base64 of exactly 32 bytes (44 characters ending in `=`), held as a `KeyObject` | A mistyped or truncated key fails at start-up; a `KeyObject` never prints its bytes |
| Config and bootstrap for `TOTP_ENC_KEY` | The `.env` planning moved to `scripts/bootstrap-env.js` (tested): a value already set is kept, new keys are appended, line endings are kept, and `--dry-run` prints key names only | A key that encrypts live data must never be replaced silently |
| CHECKs: `last_step` not negative, attempts 0 to 5 | Also `user_recovery_code_hash_argon2id` and `login_challenge_hash_hex` | Only a hash is ever stored, never a code or token as typed |
| `requireRecentAuth` with a 5-minute window | The window must be 1 to 900 s, checked when the route is built. A password change also sets `reauthAt`, but only for a user without two-step login (H1) | A bad window is a wiring bug. A password change proves the password, which is the whole proof only when there is no second factor |
| `PATCH /hr/staff/:id` (no grant named) | A second migration, `staff_update_columns`: `his_app` may UPDATE only `full_name`, `designation_id`, `department_id`, `status` and `version` | The employee number and joining date never change; the last working date belongs to the staff exit slice |
| D2: the admin API | Also HR editing their own staff record | A staff status is access |
| D3: "the last active login holding an active hospital-wide `it_admin` grant" | Defined precisely (D3 above): only a grant with no expiry counts (M3); also applied to HR suspending that login's staff record | Only a login that could really act, and keep acting, counts; suspension also takes access away |
| (silent) A login locked out by failed attempts | Shown as LOCKED with `lockedOut: true`; Unlock clears the username's counter and turns a stored LOCKED into ACTIVE | The limiter, not the status column, is what refuses such a login |
| (silent) Repeating an action | Disabling a disabled login, enabling an active one, ending an ended session and revoking a revoked grant answer 200 with no event and no NOTIFY; unlock and end-sessions always act | A double click changes nothing and announces nothing |
| D5: every access change NOTIFYs; disable and resets end every session | Creating a login sends none; ending one session sends `s:<id>`; suspending a staff record also ends the login's sessions (L4) | A new login has no sessions; one session needs no user-wide reload; a suspended person should be out at once |
| D1: no seeded role holds both duties | Enforced on every grant: 409 `separation_of_duties`, and trigger `HIS09` (M2a) | Custom grants could otherwise combine HR's and IT's managing permissions in one person |
| CHECKs and set-once triggers | Migration `harden_two_step` (L1): `his_app` cannot turn `requires_two_factor` off, `last_step` only increases, only the user themselves can enable two-step login or add recovery codes, and a login challenge lasts at most 5 minutes | The database refuses a bug that would weaken two-step login; like `HIS07`, the user check trusts `app.user_id` |
| (silent) Granting a role again | An expired grant that was never revoked is revoked in the same transaction (`detail.replaced`); a live one is 409 `grant_exists`; an expiry is never changed in place | The partial unique index keeps one unrevoked grant; changing an end must be a visible revoke and grant |
| Login actions need `platform.users.manage` (grants `platform.roles.manage`) | Each also needs `platform.users.read`; `not_a_staff_login` is a 403 | The answer shows the login |
| Every creating POST takes an `Idempotency-Key` | `POST /admin/users`, `POST /admin/users/:id/grants` (the login id is in the fingerprint) and `POST /hr/staff` do; the `/auth` routes do not | Their answers carry secrets shown once (a secret, recovery codes), which a replay must not show again |
| 409 if already enrolled | The generic `conflict` code | One more code would add nothing the screen needs |
| The fifth failure kills the challenge | The fifth wrong code itself answers `login_challenge_expired` | The challenge is dead; the screen sends the user back to the password |
| Code failures count toward the login lockout | The password step gives back its own point, each code attempt takes one, and only a successful code clears the count | A known password cannot reset the count between code guesses |
| The listed security events | Also `login_blocked` (`during: "second_step"`), `login_refused` at the second step, and `login_success` with `secondStep: "totp"` or `"recovery_code"` | Every outcome of the second step is on record |
| The challenge lives 5 minutes | It also ends when the password changes after it began, or the two-step login is reset | A challenge must not outlive the credentials that started it |
| Enrol gate opt-ins `/auth/logout*` | `/auth/logout` needs no session at all; `authenticate()` throws on an unknown option when the router is built | A misspelt option must not quietly open or close a gate |
| D6 list | Set-up by choice (enrolment start and confirm outside the enrol gate) also needs re-authentication (M1); set-up at the gate and HR writes need none; confirming enrolment does not count as one | At the gate the user has just entered the password; outside it, the PC may have been left alone |
| Screens: a create-login page | A dialog on the staff page, offered to IT for an ACTIVE or NOTICE staff member without a login | It starts from the staff record IT is looking at |
| Security page: status and new recovery codes | Also two-step set-up for users who are not required to have it, behind re-authentication; new codes go through a confirm dialog, then the re-authentication dialog when the last proof is over 5 minutes old | Any login may choose two-step login |
| Grant: optional expiry | The dialog asks for a last day; `expiresAt` is the start of the next hospital day | Staff think in days; the role lasts through that day |
| `/login/verify` | Opens only from the password step (router state); otherwise it sends the user to `/login` | There is nothing to verify without a challenge |
| A pinned QR package | `qrcode.react` 4.2.0, only in the lazily loaded set-up page's chunk | Nobody else downloads it |
| `/auth/me` roles replace the role guess | `app/access-words.js` was removed; the user menu lists role names (and units) | One source of truth |
| Home tiles | The IT tiles (Logins with the locked count, Security) need `platform.users.manage`; HR's home keeps to Staff and New staff | `hr_manager` may read logins, but that is not their task |

## Still open

These are recorded so they are not mistaken for finished work:
- **Professional registration** verified by a second person (Next item 1 in [phase-0-status.md](../phase-0-status.md#next-in-order)), then refusing clinical roles without it. Until then D12's note stands. Superseded: built in slice B, [decision 0005](0005-professional-registration.md).
- **Staff exit and the 00:01 job**: the last working day setting `accessEndsAt`, EXITED, and the `last_working_date` grant.
- **Two-step login for more roles**: medical superintendent, billing head and HR are a hospital decision. Only `it_admin` is flagged.
- **A screen to edit the designation-role map.** Today only the seed adds pairs.
- **A second privileged identity from one IT administrator alone — closed by Section 10 addendum.** Roles flagged `grant_needs_approval` (`it_admin`, `hr_manager`, `hr_executive`, `billing_head`) and password/two-step resets on privileged logins no longer take effect immediately: they return `202` and open a `platform.privileged_access` request (`privileged_access_request`) that a different IT administrator (neither requester nor target), with two-step login and recent re-authentication, must approve. Approved `RESET_PASSWORD` requests return the one-time password once to the approver in a `no-store` response. The initial second IT administrator is bootstrapped out of band via `npm run admin:grant` running with the database owner connection.
- **Re-authentication outside the admin API**: before approving a price change (the approvals inbox needs only a live session), and before HR changes a staff status.
- **Rotating or recovering `TOTP_ENC_KEY`.** There is no re-encryption tool. With a changed or lost key every TOTP check fails with a 500 (`TotpSecretError` is not mapped to a problem code), recovery codes still work, and IT must reset each enrolled user's two-step login so they can enrol again ([configuration.md](../configuration.md#totp_enc_key-back-it-up-never-change-it)).
- **A break-glass procedure.** With one IT administrator, losing both the authenticator and the recovery codes leaves nobody who can reset that login (D2 forbids it to the owner, D3 forbids it for the last administrator, and only IT administrators may act). Recovery then needs the database owner. Keep at least two IT administrators.
- **A real-browser journey for re-authentication.** The slice's end-to-end journeys cover staff records, logins, grants, separation of duties, a disable, two-step set-up and code and recovery-code logins; none drives the re-authentication dialog yet (component tests do).
