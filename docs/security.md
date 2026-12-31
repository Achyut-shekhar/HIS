# Security: login, sessions, CSRF, permissions and database privileges

This document explains how staff log in (with a second step for IT administrators), how a session stays valid, which actions need the password again, who may change a login's access, and how the API and the database refuse what they should. Every defence is listed with the threat it answers and what a simpler design would cost. Environment variables are covered in [configuration.md](configuration.md), and triggers, the audit log and partitions in [database.md](database.md).

## Threat model

The system assumes a hostile setting. Ward PCs are shared and left logged in, ward Wi-Fi may be watched, and cookies can be stolen or planted by a sibling subdomain. Other websites may try to send requests with a staff member's cookies, attackers will guess passwords, and an insider may reach the database directly.

No single control covers all of that, so the defences are layered. Short-lived signed tokens sit in hardened cookies, and a server-side session is checked on every request. CSRF tokens and origin checks stop forged requests, permissions are checked on the server, and database grants are the last line.

The foundation had a security review on 2026-12-12. It confirmed 19 findings, all now fixed and tested; they are listed in [phase-0-status.md](phase-0-status.md#security-review-2026-12-12).

### Where the code is

| File | What it does |
| --- | --- |
| [tokens.js](../backend/src/platform/auth/tokens.js) | Signs and verifies access JWTs; makes refresh tokens and hashes them |
| [cookies.js](../backend/src/platform/auth/cookies.js) | Names and attributes of the three session cookies and the login challenge cookie |
| [csrf.js](../backend/src/platform/auth/csrf.js) | Issues and checks signed CSRF tokens |
| [auth.service.js](../backend/src/platform/auth/auth.service.js) | Login and its second step, re-authentication, refresh, logout, password change and the per-request session check |
| [auth.policy.js](../backend/src/platform/auth/auth.policy.js) | Who may hold a session: user, staff and session rules |
| [auth.repo.js](../backend/src/platform/auth/auth.repo.js) | Prisma queries for users, sessions, refresh tokens and security events |
| [authenticate.js](../backend/src/platform/auth/authenticate.js) | Route guard for signed-in requests, with the forced password change and the two-step enrol gate |
| [totp.js](../backend/src/platform/auth/totp.js) | TOTP codes (RFC 6238) and the sealed secret (AES-256-GCM, the user id as additional data) |
| [mfa.service.js](../backend/src/platform/auth/mfa.service.js), [mfa.repo.js](../backend/src/platform/auth/mfa.repo.js) | Two-step enrolment, recovery codes, the second-factor check; login challenges and the admin reset |
| [recovery-codes.js](../backend/src/platform/auth/recovery-codes.js) | Recovery codes: made, hashed with argon2id, matched |
| [recent-auth.js](../backend/src/platform/auth/recent-auth.js) | `requireRecentAuth`: the 5-minute re-authentication guard |
| [admin/](../backend/src/platform/admin/) | The admin API: logins, their sessions and grants; `access.js` holds the last-administrator check and the access NOTIFY |
| [modules/hr/](../backend/src/modules/hr/) | Staff records, designations and departments; professional registrations ([features/registrations/](../backend/src/modules/hr/features/registrations/), with the approval kind `hr.professional_registration`) |
| [authz/registrations.js](../backend/src/platform/authz/registrations.js) | What a current registration is, and which grants count (pure rules) |
| [admin/clinical.js](../backend/src/platform/admin/clinical.js) | A clinical grant's registration check for the admin API (`registration_required`), and the registrations a login's page shows |
| [session-cache.js](../backend/src/platform/auth/session-cache.js) | Per-process session cache and the `LISTEN`/`NOTIFY` listener |
| [rate-limit.js](../backend/src/platform/auth/rate-limit.js) | Login lockout counters, and per-user counters for modules (`createUserLimiter`), stored in PostgreSQL |
| [passwords.js](../backend/src/platform/auth/passwords.js) | argon2id hashing and verifying |
| [auth.routes.js](../backend/src/platform/auth/auth.routes.js) | The `/api/v1/auth` routes |
| [authz/permissions.js](../backend/src/platform/authz/permissions.js) | `buildPermissions`, `requirePermission` (with `hospitalWide`), `inScope` |
| [audit/access-log.js](../backend/src/platform/audit/access-log.js) | `recordAccess` (ACCESS rows) and `recordLookup` (lookup log) |
| [idempotency/](../backend/src/platform/idempotency/) | `Idempotency-Key` check, request fingerprint, replay of a creating request |
| [approvals/](../backend/src/platform/approvals/) | Maker-checker: requests for a second person's decision, the payload hash an approver signs, who may decide |
| [billing/internal/doctors.js](../backend/src/modules/billing/internal/doctors.js) | Who may have a doctor-specific price |
| [patients/internal/lookup-limit.js](../backend/src/modules/patients/internal/lookup-limit.js), [patients.limits.js](../backend/src/modules/patients/patients.limits.js) | Per-user patient lookup limits and their sizes |
| [seed/demo-guard.js](../backend/src/platform/seed/demo-guard.js) | Refuses the demo seed anywhere but `his_dev` |
| [seed/demo-staff.js](../backend/src/platform/seed/demo-staff.js) | Demo logins; checks `DEMO_PASSWORD` against the password rule and never returns it |
| [http/security.js](../backend/src/platform/http/security.js) | Security headers, `no-store`, the origin check |
| [shared/src/permissions.js](../shared/src/permissions.js) | The registry of permission codes |
| [shared/src/contracts/auth.js](../shared/src/contracts/auth.js), [contracts/patients.js](../shared/src/contracts/patients.js), [contracts/billing.js](../shared/src/contracts/billing.js), [contracts/approvals.js](../shared/src/contracts/approvals.js), [contracts/admin.js](../shared/src/contracts/admin.js), [contracts/hr.js](../shared/src/contracts/hr.js) | Request schemas used by both sides. Every patient, billing, approvals, admin and HR schema is strict: an unknown key is a 422. |
| [frontend/src/shared/api.js](../frontend/src/shared/api.js) | The web app's fetch wrapper: CSRF header, refresh and retry |
| [ReauthProvider.jsx](../frontend/src/features/platform/auth/ReauthProvider.jsx), [reauth.js](../frontend/src/features/platform/auth/reauth.js) | The re-authentication dialog, and the one retry after it |

Every `/api/v1` request passes the same middleware in a fixed order ([app.js](../backend/src/app.js)). After the request id and request logging come the security headers, then `Cache-Control: no-store`, the JSON body parser (100 kB limit), the origin check, the CSRF guard, and finally the route. [architecture.md](architecture.md#5-request-lifecycle) explains why each step sits where it does.

## The cookies

A signed-in browser holds three cookies, and page scripts can read only the CSRF one. The access and refresh tokens never appear in a response body or in browser storage. A fourth cookie exists only between the password and the code of a [two-step login](#two-step-login).

| Cookie | Holds | httpOnly | Secure | SameSite | Path | Lifetime |
| --- | --- | --- | --- | --- | --- | --- |
| `__Host-his_at` | Access token (signed JWT) | Yes | Yes | Strict | `/` | Until the browser closes; the token inside expires after 10 minutes |
| `__Secure-his_rt` | Refresh token (32 random bytes) | Yes | Yes | Strict | `/api/v1/auth` | Until the browser closes |
| `__Host-his_csrf` | CSRF token `binding.nonce.mac` | No: the app must read it | Yes | Strict | `/` | Until the browser closes |
| `__Secure-his_2fa` | Login challenge token (32 random bytes) | Yes | Yes | Strict | `/api/v1/auth/login` | 5 minutes (`Max-Age=300`); cleared when the second step succeeds or the challenge is over |

Why each attribute:

| Attribute | Why |
| --- | --- |
| `httpOnly` on the two login cookies | A script-injection bug cannot copy the tokens out. It can still act as the user while the page is open, so it is one layer, not a cure. |
| `Secure` | The cookies travel only over HTTPS, so nobody on ward Wi-Fi can read them. Browsers treat `http://localhost` as secure, which is why development works without HTTPS. |
| `SameSite=Strict` | The browser does not attach these cookies to a request started by another site. |
| `__Host-` prefix | The browser accepts the cookie only if it is `Secure`, has `Path=/` and has no `Domain`. A sibling subdomain therefore cannot set or overwrite it. |
| `__Secure-` prefix on the refresh cookie | `__Host-` requires `Path=/`, which the refresh cookie does not have. `__Secure-` still forces `Secure`. A sibling subdomain could plant a second cookie with the same name, so refresh refuses a request that carries two. |
| No `Max-Age` or `Expires` on the session cookies | All three are browser-session cookies, so closing the browser logs the user out of a shared PC. Browsers that restore the previous session on start-up can bring them back; the idle timeout still applies. The challenge cookie has `Max-Age=300`, the life of the challenge it names. |
| Refresh cookie `Path=/api/v1/auth` | The long-lived credential is not sent with every API call, only to the `/api/v1/auth` routes. Of those, refresh, logout and `GET /auth/csrf` read it; the last two use it to find the session. |
| Challenge cookie `Path=/api/v1/auth/login` | It goes only to `POST /auth/login/verify` (and `/auth/login`), never to any other route. Like the refresh cookie it cannot use `__Host-`, so a request with two challenge cookies is refused as an expired challenge. |

The API reads cookies with its own parser, which keeps every value of a repeated name ([http/cookies.js](../backend/src/platform/http/cookies.js)). Where a cookie must be used, two copies are refused rather than guessing which is real. Two access cookies get 401 `auth_required`, two refresh cookies on refresh get 401, and two CSRF cookies fail the CSRF check.

## The access token

The access token is a 10-minute JWT, signed with Ed25519, that names a session. It does not carry permissions.

| Claim | Value | Checked when verifying |
| --- | --- | --- |
| `sub` | User id | Required; must be a UUID |
| `sid` | Session id | Required; must be a UUID |
| `tv` | The user's token version when the session began | Required; must be an integer; later compared with the session |
| `iss` | `JWT_ISSUER` (default `his-api`) | Must match |
| `aud` | `JWT_AUDIENCE` (default `his-web`) | Must match |
| `iat` | Issued-at time | Required |
| `exp` | `iat` + `ACCESS_TOKEN_TTL_SEC` (600 s) | Must not be past, with 5 seconds of clock tolerance |
| `jti` | A random UUID per token | Set, but not checked today |

The header carries `alg: EdDSA`, `kid` and `typ: JWT`. Verification uses the `jose` library and accepts `EdDSA` only. A token with `alg: none`, or one signed with HS256 using the public key as a secret, is refused; a test covers the `none` case.

**Why permissions are not in the token.** They are loaded on the server for every request and cached with the session for at most 30 seconds. A revoked role therefore stops working within seconds, not when a token expires. The token also stays small and reveals nothing about the user's roles.

**Why a JWT at all, when the session is checked anyway.** The signature rejects a forged or random cookie before any database work. The access cookie goes with every request, so it is the most exposed credential, and it is useful for 10 minutes at most. The long-lived refresh token travels only to `/api/v1/auth`.

**Why not a JWT alone, with no server-side session.** A stateless JWT cannot be revoked before it expires. On a shared PC, logout and "log out everywhere" must take effect at once. The cost is one session load (two queries: the session with its user, then the grants) every 30 seconds per session in each API process. Idle tracking adds at most one write a minute.

## Signing keys

Access tokens are signed with an Ed25519 private key and checked with its public key, which the server derives from the private key at start-up; each token's header names the key by its RFC 7638 thumbprint (`kid`). CSRF tokens use a separate HMAC secret, `CSRF_SECRET`. Why there are two token secrets and why one HS256 key is not used is explained in [configuration.md](configuration.md#why-two-token-secrets).

## Login

A login takes a slot in the lockout counters, checks the password with argon2id, checks the account, and only then creates a session. For a user with two-step login it creates a short-lived challenge instead, which a code completes ([Two-step login](#two-step-login)).

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant A as API
  participant D as PostgreSQL
  B->>A: GET /api/v1/auth/csrf
  A-->>B: CSRF cookie and token, bound to no session yet
  B->>A: POST /api/v1/auth/login with X-CSRF-Token
  A->>A: Origin and Sec-Fetch-Site check, CSRF pair check
  A->>D: find user by username
  A->>D: reserve one attempt per username and per IP
  alt a limit is reached
    A-->>B: 429 login_locked
  else slot taken
    A->>A: argon2id verify, against a dummy hash if no user
    alt wrong password or unknown user
      A-->>B: 401 invalid_credentials
    else user, staff or access-end check fails
      A-->>B: 403 account_unavailable
    else all checks pass, two-step login set up
      A->>D: give back this attempt's slot only
      A->>D: insert login_challenge and security event
      A-->>B: 200 status second_step and the challenge cookie, no session
    else all checks pass
      A->>D: clear the username count, give back the IP slot
      A->>D: insert session, refresh-token hash and security event
      A-->>B: 200 with three Set-Cookie headers, user and csrfToken in the body
    end
  end
```

Each failure also writes a `security_event` row: `login_blocked`, `login_failed` or `login_refused`. A second step started writes `login_second_step`.

**Lockout before the password check.** Each attempt takes its slot atomically before argon2id runs. The review found that "check, then count" let parallel guesses all pass before any failure was counted.

A successful login deletes the username's counter and gives back one IP slot ([rate-limit.js](../backend/src/platform/auth/rate-limit.js)). A correct password on a closed account is not a success, so its slot stays taken.

With the fix, a test fires 12 simultaneous guesses and exactly 5 get through. If the counter store is down, the check throws, so login fails closed.

**Unknown usernames look the same.** With no stored hash, the API still runs one argon2id verify against a dummy hash. An unknown user and a wrong password get the same 401 and take about the same time. The account checks run only after a correct password, so only someone who knows the password learns that an account is closed.

**Account checks** ([auth.policy.js](../backend/src/platform/auth/auth.policy.js)). The same checks run at login, on every request and on every refresh.

| Rule | Reason code when it fails |
| --- | --- |
| The login is a human (`kind = HUMAN`) | `not_a_staff_login` |
| The user's status is `ACTIVE` | `user_locked` or `user_disabled` |
| A password hash exists | `no_password` |
| The login is linked to a staff record | `no_staff_record` |
| The staff status is `ACTIVE` or `NOTICE` (serving notice keeps access) | `staff_suspended` or `staff_exited` |
| `accessEndsAt` has not passed | `access_ended` |

At login the browser sees only `account_unavailable`; the reason goes into the security event. During a session the reason is returned in the 401 body, and the web app turns it into a message. When a session was revoked (ending a person's access revokes all their sessions) or its token version is stale, the reason is the user's own problem if they have one (`access_ended`, `staff_exited`, `user_disabled` and the like), so the leaver's open page says why; otherwise it stays `revoked` or `token_version`. `expired` and `idle` keep their place ahead of it.

**The session row.** It records the user's token version, `lastSeenAt`, the idle timeout in seconds, an absolute expiry, the IP and the user agent. The refresh token is stored only as its SHA-256 hash, so a leaked database copy holds no usable refresh token. A fast hash is enough here because the token is 32 random bytes and cannot be guessed.

**Passwords** ([passwords.js](../backend/src/platform/auth/passwords.js)):

| Setting | Value |
| --- | --- |
| Algorithm | argon2id (`@node-rs/argon2`) |
| Memory | 64 MiB (`memoryCost: 65536` KiB) |
| Passes | 3 (`timeCost`) |
| Parallelism | 1 |
| Time | About 90 ms per hash on a developer laptop ([decision 0001](decisions/0001-phase-0-foundation.md)) |
| Length | 1 to 256 characters at login; a new password needs at least 12 and must differ from the current one |

Hashing never runs inside a database transaction, because it would hold a connection for the whole hash. Usernames are lower-cased by the shared schema, and a database CHECK constraint enforces it.

## Two-step login

IT administrators log in with their password and then a 6-digit code from an authenticator app (TOTP). Decisions D7 to D10 in [decision 0004](decisions/0004-staff-logins-and-two-step-login.md) give the reasons.

**Who needs it.** A role can be flagged `requires_two_factor`; today only `it_admin` is. A user with a live grant of a flagged role, hospital-wide or for one unit, must set it up. Any other login may set it up by choice on the Security page, and from then on its logins ask for a code too. Losing the role does not switch two-step login off; only an IT reset does.

**The codes** ([totp.js](../backend/src/platform/auth/totp.js)):

| Setting | Value |
| --- | --- |
| Standard | TOTP (RFC 6238) over HOTP (RFC 4226), HMAC-SHA1 |
| Code | 6 digits, a new one every 30 seconds |
| Clock window | The current step and one either side, so a phone up to about 30 seconds off still works |
| Replay | Only a step later than the last accepted one (`user_mfa.last_step`) is accepted, so a code, or an older one, works once |
| Secret | 20 random bytes, shown once at set-up as a QR code and as text |
| In the app | Issuer `GEIMS HIS`, account `GEIMS HIS:<username>` |
| Code | `node:crypto` only, no TOTP library; codes compared in constant time; tested against the RFC 4226 and RFC 6238 vectors ([totp.test.js](../backend/src/platform/auth/totp.test.js)) |

**Replay, even in a race.** Recording the step is a compare-and-set (`UPDATE user_mfa SET last_step = <step> WHERE ... last_step < <step>`) in the transaction that creates the session. Of two requests carrying one code, one gets the session and the other a wrong-code answer.

**The secret is sealed.** It is stored only as `user_mfa.secret_enc`: AES-256-GCM under `TOTP_ENC_KEY`, a fresh 12-byte IV each time, a 16-byte tag, and `his:user_mfa:v1:<user id>` as additional data. A sealed secret copied to another user's row therefore fails to open, as does one with a changed byte. The key lives in `backend/.env`, not the database, so a copy of the database alone gives no codes ([configuration.md](configuration.md#totp_enc_key-back-it-up-never-change-it)). A secret that cannot be opened (wrong key, moved, damaged) throws `TotpSecretError`, which answers 500 and logs nothing of the secret. The opened bytes are zeroed after each check.

**Setting it up** (`POST /auth/mfa/enrol/start`, then `/auth/mfa/enrol/confirm`, from [TwoStepSetupPage.jsx](../frontend/src/features/platform/auth/TwoStepSetupPage.jsx)). Start makes a new secret, stores it sealed as pending for 10 minutes (`ENROL_PENDING_SEC`), and returns it once: as text and as the `otpauth://` link the QR code shows. Starting again replaces a pending secret, never an enrolled one (409). Confirm needs a correct code from that secret. It then enrols the user, records the code's step so the same code cannot also log in, returns the recovery codes once, and sends `NOTIFY u:<user id>` so every session of the user leaves the enrol gate. A wrong code writes `mfa_failed` (`during: "enrolment"`). Confirming does not count as a re-authentication.

At the enrol gate, start and confirm need nothing more: the user has just logged in with the password. A user who sets it up by choice, from the Security page, needs a [re-authentication](#re-authentication) within the last 5 minutes for both, so a logged-in PC left alone cannot be used to tie someone's login to another person's phone.

**Recovery codes** ([recovery-codes.js](../backend/src/platform/auth/recovery-codes.js)). There are 10, each 10 base32 characters (50 random bits), shown once as `XXXXX-XXXXX`; letter case, dashes and spaces are ignored when typed.
- **Stored as hashes.** Each is an argon2id hash with the password settings, so a database copy holds no usable code. A typed code is checked against every unused hash.
- **One use.** Marking a code used is a compare-and-set, so it works once even in a race, and trigger `user_recovery_code_guard` keeps `used_at` set once (`HIS08`).
- **Where they work.** A recovery code completes a login second step or a re-authentication exactly like a TOTP code. It never needs `TOTP_ENC_KEY`.
- **A new set.** `POST /auth/mfa/recovery-codes` (behind [re-authentication](#re-authentication)) issues 10 more and retires the old set by marking it used; nothing is deleted.
- **On record.** Each use writes `recovery_code_used` with how many are left; a new set writes `recovery_codes_regenerated`.

**The login challenge** ([auth.service.js](../backend/src/platform/auth/auth.service.js), [mfa.repo.js](../backend/src/platform/auth/mfa.repo.js)). After a correct password, a user with two-step login gets no session. `POST /auth/login` answers 200 `{ "status": "second_step" }` and sets the challenge cookie, and the browser goes to [LoginVerifyPage.jsx](../frontend/src/features/platform/auth/LoginVerifyPage.jsx). The `login_challenge` row holds the SHA-256 of a random 32-byte token, the user, the client IP, an expiry 5 minutes ahead (`LOGIN_CHALLENGE_TTL_SEC`) and an attempt count. `POST /auth/login/verify` with `{ code }` or `{ recoveryCode }` then runs these steps:

1. Exactly one challenge cookie, naming a challenge that is unused, unexpired and under 5 attempts (`LOGIN_CHALLENGE_MAX_ATTEMPTS`). Otherwise 401 `login_challenge_expired`.
2. The login must still pass the account checks above. Otherwise the challenge ends, `login_refused` is written, and the answer is 403 `account_unavailable`. A password changed since the challenge began, or a two-step reset, also ends it (401 `login_challenge_expired`).
3. One slot in the login lockout counters, then one challenge attempt, both taken before the code is checked, so parallel guesses cannot pass either limit.
4. A wrong code answers 401 `mfa_code_invalid` and writes `mfa_failed`. The fifth wrong code ends the challenge and answers `login_challenge_expired`, and the screen goes back to the password.
5. A right code: one transaction consumes the challenge, records the step or the recovery code, and creates the session (`login_success` with `secondStep: "totp"` or `"recovery_code"`). The challenge cookie is cleared.

The client IP is recorded on the challenge, not checked. No half-signed-in session ever exists, so a stolen password alone gets nothing.

**One lockout across both steps** ([rate-limit.js](../backend/src/platform/auth/rate-limit.js)). The password step and the code step share the login counters: 5 failures per username and 50 per IP in 15 minutes.

| Step | What happens to the counters |
| --- | --- |
| Wrong password | The slot stays taken |
| Right password, two-step login set up | This attempt's slot is given back; earlier failures still count |
| Each code attempt | Takes a slot before the check. Over the limit: 429 `login_locked`, and `login_blocked` with `during: "second_step"` |
| Right code | The username's count is cleared and one IP slot given back, as after a password-only login |

So knowing the password does not reset the count between code guesses: across any number of challenges, a username gets at most 5 wrong answers in 15 minutes. At most three codes are valid at a moment, so each guess has about a 3 in 1,000,000 chance. Re-authentication takes its slots from the same counters.

**The enrol gate** ([authenticate.js](../backend/src/platform/auth/authenticate.js)). A user who must have two-step login and has not set it up still logs in with the password, but the session can only finish setting up:

| Route | Open while set-up is pending? |
| --- | --- |
| `GET /auth/me`, `POST /auth/logout-all`, `POST /auth/password` | Yes, and also during a forced password change |
| `GET /auth/mfa`, `POST /auth/mfa/enrol/start`, `/enrol/confirm`, `/recovery-codes` | Yes, but only after any forced password change |
| `POST /auth/logout` | Needs no session at all |
| Every other signed-in route | No: 403 `mfa_enrolment_required` |

The forced password change comes first. The gate fails closed: when two-step login is required, a session that does not say it is enrolled is refused. A route opts in by naming `allowPendingPasswordChange` or `allowPendingMfaEnrolment`, and an unknown option throws when the router is built. The web app sends a user who must set it up, or who meets the gate, to `/account/two-step` ([RequireAuth.jsx](../frontend/src/features/platform/auth/RequireAuth.jsx)).

The gate has a cost: until an IT administrator has set it up, their password alone is enough to set it up with someone else's phone. New logins start with a one-time password that must be changed first, which narrows that window.

**IT resets it** (`POST /admin/users/:id/reset-mfa`, [mfa.repo.js](../backend/src/platform/auth/mfa.repo.js)). The secret stops counting, unused recovery codes are retired, live challenges end, and every session of that user ends; nothing is deleted. The user sets it up again at the next login. The reset needs re-authentication, and is refused for your own login and for the last IT administrator.

## Re-authentication

Some actions need the password, and the code for a user with two-step login, entered in this session within the last 5 minutes. A logged-in PC left alone then cannot be used to hand out access (D6 in [decision 0004](decisions/0004-staff-logins-and-two-step-login.md)).

**The guard** ([recent-auth.js](../backend/src/platform/auth/recent-auth.js)). `requireRecentAuth()` answers 403 `reauth_required` unless the session's `reauth_at` is at most 300 seconds (`REAUTH_MAX_AGE_SEC` in [contracts/auth.js](../shared/src/contracts/auth.js)) older than the moment the request was authenticated. A `reauth_at` more than 5 seconds in the future, or none at all, counts as no proof. A route may ask for another window, from 1 to 900 seconds, checked when the route is built. The guard runs after the permission check, so a user without the permission gets 403 `forbidden`, never a password prompt.

| Action | Route |
| --- | --- |
| Create a login | `POST /admin/users` |
| Reset a password | `POST /admin/users/:id/reset-password` |
| Disable, enable, unlock | `POST /admin/users/:id/disable`, `/enable`, `/unlock` |
| End all sessions, or one | `POST /admin/users/:id/end-sessions`, `/sessions/:sessionId/end` |
| Reset someone's two-step login | `POST /admin/users/:id/reset-mfa` |
| Grant or revoke a role | `POST /admin/users/:id/grants`, `/grants/:grantId/revoke` |
| A new set of your own recovery codes | `POST /auth/mfa/recovery-codes` |
| Setting up two-step login by choice (not at the enrol gate) | `POST /auth/mfa/enrol/start`, `/auth/mfa/enrol/confirm` |
| Revoke a professional registration | `POST /hr/staff/:id/registrations/:registrationId/revoke` |
| Approve or reject a request of a kind that requires it: `hr.professional_registration` (verifying a registration) and `platform.privileged_access` | `POST /approvals/:id/approve`, `/reject` |

HR's staff writes and the billing approvals are not behind it ([Known gaps](#known-gaps-and-planned-work)).

**What counts as proof.** `session.reauth_at` is set when a login completes (after the code, when there is one) and by `POST /auth/reauth`. A password change counts only for a user without two-step login, whose only factor is the password; for a user with two-step login the fresh session keeps the old `reauth_at`, because the change proved the password but not the code. Confirming two-step set-up does not count. That route takes the password, plus a TOTP or recovery code when the user is enrolled, and uses the login lockout counters. A wrong password answers 401 `invalid_credentials`, a wrong code 401 `mfa_code_invalid`, and each writes `reauth_failed` with the factor; neither ends the session. Success writes `reauth_ok` and sends `NOTIFY s:<session id>`, so every API process sees the new time at once. Refreshing the access token never renews `reauth_at`.

**In the web app** ([ReauthProvider.jsx](../frontend/src/features/platform/auth/ReauthProvider.jsx), [reauth.js](../frontend/src/features/platform/auth/reauth.js)). A request refused with `reauth_required` opens a dialog for the password and code. Once it is accepted, the same request is sent once more, with the same `Idempotency-Key`. A second `reauth_required` is shown as the answer, never a loop, and Cancel leaves the action undone. The `api()` wrapper treats `invalid_credentials` and `mfa_code_invalid` as wrong answers, so a typo in the dialog never logs the user out.

## Staff, logins and roles: who may change access

Staff records, logins and grants are split so that no single person can invent an employee and give them access, and nobody can change their own access. D1 to D5 and D13 in [decision 0004](decisions/0004-staff-logins-and-two-step-login.md) give the reasons.

**Separation of duties (D1).**

| Who | Permissions | May |
| --- | --- | --- |
| HR (`hr_manager`, `hr_executive`) | `hr.staff.manage` | Create and edit staff records |
| IT (`it_admin`) | `platform.users.manage`, `platform.roles.manage` | Create logins for staff; reset passwords and two-step login; disable, enable, unlock; end sessions; grant and revoke roles |

IT may read staff records (`hr.staff.read`) but not change them. `hr_manager` may read logins (`platform.users.read`) but not change them, and `hr_executive` cannot see them. A staff list or page shows the linked login only to a caller who also holds `platform.users.read` hospital-wide. Nobody may hold both a role with `hr.staff.manage` and a role with `platform.users.manage` or `platform.roles.manage`: a grant that would cause it answers 409 `separation_of_duties`, and a database trigger refuses it too (`HIS09`). No seeded role holds both kinds. Every admin and HR route needs its permission hospital-wide, and the login routes need `platform.users.read` as well, because the answer shows the login. SYSTEM, SERVICE and DEVICE users appear in no list, and every admin route refuses them with 403 `not_a_staff_login` (D13).

**Nobody changes their own access (D2).** Every admin action on your own login answers 403 `self_change_forbidden`, checked before anything is read: password or two-step reset, disable, enable, unlock, ending sessions, grant and revoke. Your own password and recovery codes change only through `/auth`. HR cannot edit their own staff record, not even the name, because a staff status is access. The database backs this up: trigger `user_role_guard` refuses a grant whose user is the acting user (`app.user_id`) with SQLSTATE `HIS07`. Like maker-checker, it holds if the API check is missing or buggy. It does not hold against code that sets the wrong user, nor against someone with the app's database credentials, who can set any `app.user_id`.

**The last IT administrator (D3).** The hospital always keeps one login that can administer logins: HUMAN, ACTIVE, with a password, its staff record ACTIVE or NOTICE, its access not ended, and an unrevoked hospital-wide `it_admin` grant with no expiry ([access.js](../backend/src/platform/admin/access.js)). A grant with an end date does not count, since it will lapse on its own. These four changes answer 409 `last_admin` when no other login qualifies:
- disabling that login;
- revoking that grant;
- resetting its two-step login;
- HR suspending its staff record.

The count and the change run under the named lock `platform.admins`, taken before any row lock, with a 3-second `lock_timeout` (503 `try_again` beyond it). So of two administrators disabling each other at once, exactly one succeeds ([last-admin.test.js](../backend/src/platform/admin/last-admin.test.js)).

**Changes apply at once (D5).** Every write that changes what a user may do sends `NOTIFY his_auth 'u:<user id>'` in its own transaction, so it is sent only if the change commits. That covers disable, enable, unlock, password and two-step resets, ending sessions, grants, revokes, HR changing the status or the name of a staff record that has a login (a name change can stop or restart a clinical role), and verifying or revoking a professional registration; ending one session sends `s:<session id>`. Every API process then drops that user's cached session and permissions, and the next request reloads them ([access-notify.test.js](../backend/src/platform/admin/access-notify.test.js) checks this across two app instances). Disable, password reset, two-step reset and HR suspending the staff record also end every session of the login: new token version, sessions and refresh tokens revoked.

**A one-time password is shown once (D4).** Creating a login and resetting a password make a random 20-character password on the server, return it once with `Cache-Control: no-store`, and store only its argon2id hash. The user must change it at the next login. A replayed create answers `oneTimePassword: null`. In the browser it lives only in the mutation's result (`gcTime: 0`) until the dialog's Done button.

**Repeating an action.** Disabling a disabled login, enabling an active one, ending an ended session and revoking a revoked grant answer 200 and change nothing: no event, no NOTIFY. Unlock and end-sessions always act and are always recorded. A role cannot be granted twice: a live grant answers 409 `grant_exists`, and a grant's end is never changed in place.

### What is never logged

Request logs and error logs carry ids, action names and problem codes. No password, one-time password, TOTP secret, `otpauth://` link, TOTP code, recovery code, challenge token or hash of any of these reaches a log line. A security event's `detail` holds only ids, codes and counts: who acted, the grant, role and unit ids, the disable reason code, the factor used, attempt numbers and how many recovery codes are left. [logger.js](../backend/src/logger.js) also redacts fields named `secret`, `secretEnc`, `otpauthUri`, `recoveryCode`, `recoveryCodes`, `codeHash`, `tokenHash` and `oneTimePassword` at any depth of a logged object, as a safety net. [logs.test.js](../backend/test/logs.test.js) runs enrolment, logins with right and wrong codes, recovery codes, re-authentication, login creation and password resets at trace level, and fails if any of those values appears in a log line, a security event or an answer other than the one meant to show it.

## Professional registration and clinical roles

A clinical role lets someone act as a doctor or a pharmacist, so it is granted only to a staff member whose professional registration a second person has checked, and it stops working when the registration does. R1 to R13 in [decision 0005](decisions/0005-professional-registration.md) give the reasons.

**Who may do what.**

| Who | Permission (hospital-wide) | May |
| --- | --- | --- |
| HR (`hr_executive`, `hr_manager`) | `hr.staff.manage` | Enter a registration on a staff record; revoke a verified one |
| `hr_manager` | `hr.registration.verify` | Verify (approve) or reject a registration someone else entered |
| IT (`it_admin`) | `platform.roles.manage` | Grant a clinical role, only once a current registration exists |

- **Never the person who entered it.** The approvals engine refuses the requester (403 `approval_own_request`), `approval_request`'s CHECK refuses it, and CHECK `professional_registration_maker_checker` refuses it on the registration itself.
- **Never on your own staff record.** Entering, verifying and revoking your own registration answer 403 `self_change_forbidden` (on entry and revoke, before the `Idempotency-Key` and the re-authentication), and the registered person gets `canDecide: false`. The database guard refuses all three (`HIS08`).
- **Verified only through an approved request.** The guard accepts a verification only from the acting user who decided an APPROVED `hr.professional_registration` request for that row. The verifier signs a payload hash that covers the staff member, the profession, council, number and dates, and the staff name the registration was entered under.
- **Re-authentication.** Approving, rejecting and revoking need the password (and the code, with two-step login) within the last 5 minutes. Entering needs none: nothing changes until someone verifies. HR does not need two-step login; that is a hospital decision still open.
- **Exited staff.** Nothing is entered or verified for an EXITED staff member; revoking is still allowed.

**What "current" means.** Verified, not revoked, a last valid day of today or later in hospital time (or none recorded), and entered under the staff member's name as it is now. The rule is written once in JavaScript ([authz/registrations.js](../backend/src/platform/authz/registrations.js)) and once in SQL (`his_staff_has_current_registration`); a test compares the two.

**The name binding.** The database records the staff member's name at entry (`registered_name`) and never changes it, because the verifier checks the number against the council's register, which lists it under a name. If HR renames the staff record, the registration stops counting (status `NAME_CHANGED`) until HR enters it again under the new name and a second person verifies it; renaming back makes it count again. A verification is refused while the names differ (409 `conflict { reason: "staff_renamed" }`). Without this, whoever entered a registration could rename the staff record before or after verification and keep it valid; the review proved it.

**Granting a clinical role (R9).** A role is clinical when `role.required_profession` is set (`doctor`: MEDICAL, `pharmacist`: PHARMACY); only a migration may clear or change it. A grant of one without a current registration of that profession is refused:
- by the admin API, with 409 `registration_required { profession }`, before anything is written or a `platform.privileged_access` request is made;
- when such a request is approved: its `apply` checks again, and the approvals screens show it blocked by `registration_required`;
- by the console command `admin:grant`, which says why;
- by the database, on every insert into `user_role`, the seeds included: trigger `user_role_registration_guard`, SQLSTATE `HIS10`, which binds the owner too. It is a 500, logged, because the API refuses first; a revoke or a midnight landing between the API's check and the insert gives that 500 instead of a 409.

**The permission loader (R10).** A clinical grant gives permissions only while a current registration backs it. The loader drops the others on every session load, on the hospital date, and reads registrations only when some grant needs them; `/auth/me` lists only the roles in effect. The grant row is kept and counts again once a renewed registration is verified. Verifying, revoking and a rename send `NOTIFY` (D5), so they apply at once in every API process; an expiry at midnight applies within the session cache's 30 seconds. The admin screens mark a grant that gives nothing: `notInEffect: "registration"` on the login's page and on each role in the logins list. A clinical grant that is not in effect still counts toward two-step login being required.

**Revoking (R8).** HR revokes a verified registration with a reason. A council reason (suspended by the council, removed from the register) revokes every verified registration of that staff member and profession, expired and name-changed ones included, so neither a second current registration nor a rename back keeps the role; "entered in error" and "other" revoke only the chosen one. The answer says whether a current registration of that profession remains (`stillCurrent`), and the screen tells the truth about the role. A registration still waiting for verification is not touched; the verifier rejects it.

**What is shown, and to whom (R11).** HR's staff page shows a registration in full. IT, on a login's page, sees only the staff member's current registrations: profession and last valid day, never the council or the number. An approval request's summary names the profession and the employee number, never the registration number. The routes log ids only.

## Refresh

Refresh tokens rotate on every use, and a session has at most one active token. An old token that comes back outside a narrow window ends the session.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as PostgreSQL
  B->>A: POST /api/v1/auth/refresh with refresh cookie and X-CSRF-Token
  A->>A: exactly one refresh cookie?
  A->>D: find token by its SHA-256 hash
  A->>A: CSRF token bound to this session?
  A->>D: lock the session row, re-check the session
  alt session revoked, expired, idle or user no longer allowed
    A->>D: revoke session, NOTIFY his_auth
    A-->>B: 401 session_ended
  else token unused
    A->>D: mark it used, insert the next token
    A-->>B: 200 with new cookies
  else used or superseded at most 10 s ago, and nothing newer used
    A->>D: supersede the unused successor, insert a fresh token
    A-->>B: 200 with new cookies
  else any other reuse
    A->>D: revoke session, mark it compromised, security event, NOTIFY his_auth
    A-->>B: 401 session_compromised
  end
```

**One active token per session.** A partial unique index, `refresh_token_one_active_per_session`, allows one row per session where `used_at IS NULL AND revoked_at IS NULL`. Refresh and logout lock the session row first (`SELECT ... FOR UPDATE`), so they run one at a time for a given session.

**The 10-second grace window** (`REFRESH_GRACE_SEC`). On ward Wi-Fi a refresh can succeed on the server while its response is lost, so the browser still holds the old token. Two tabs can also refresh at once. The old token is accepted if it was retired at most 10 seconds ago, was only used or superseded, and nothing newer has been used since. Each acceptance supersedes the unused successor and issues a fresh token.

The costs cut both ways. A stolen copy replayed within those 10 seconds is accepted. The real browser's token is then superseded, so the theft is caught, and the session ended, when the real browser next refreshes. A lost response retried after more than 10 seconds counts as reuse, so the user must log in again.

**Reuse detection.** Any other return of a retired token means someone else holds a copy. The session is revoked with reason `refresh_reuse` and `compromised_at` is set, a security event is written, and the error is logged. Both the thief and the real user must log in again.

**Refresh is not activity.** The browser refreshes on its own, so refreshing does not move `lastSeenAt`. Before the review it did, so a PC left logged in never reached the idle timeout.

**Duplicate refresh cookies are refused.** A second cookie with the same name can only come from a sibling subdomain. The API answers 401 with reason `duplicate_cookie`, writes a `refresh_duplicate_cookie` event, and clears this browser's login cookies.

**In the web app** ([api.js](../frontend/src/shared/api.js)). It refreshes only after a 401 `token_expired` or `auth_required`, then retries the request once. The Web Locks API keeps it to one refresh at a time across tabs; the grace window covers what is left.

## The check on every request

Every signed-in request verifies the token and then checks the live session behind it. A session is never ended on cached data alone.

```mermaid
flowchart TD
  R["Request with the access cookie"] --> J{"Exactly one access cookie,<br/>valid EdDSA signature,<br/>iss, aud and exp OK?"}
  J -- no --> E1["401 auth_required,<br/>token_expired or invalid_token"]
  J -- yes --> C["Load the session:<br/>30 s cache in this process,<br/>else the database"]
  C --> K{"Session OK?<br/>not revoked, not past its maximum,<br/>not idle, token version matches,<br/>user and staff still allowed"}
  K -- yes --> T["Move lastSeenAt if over 60 s old,<br/>unless x-his-passive: 1"]
  K -- no --> RR["Drop the cache entry,<br/>re-read the row from the database"]
  RR --> K2{"Still not OK?"}
  K2 -- no --> T
  K2 -- yes --> REV["Revoke the session if still open,<br/>NOTIFY his_auth,<br/>401 session_ended with a reason"]
  T --> X{"GET, HEAD or OPTIONS,<br/>or CSRF token bound<br/>to this session?"}
  X -- no --> E2["403 csrf_failed"]
  X -- yes --> P{"Must change password,<br/>and the route is not exempt?"}
  P -- yes --> E3["403 password_change_required"]
  P -- no --> M{"Two-step login required, not set up,<br/>and the route is not exempt?"}
  M -- yes --> E4["403 mfa_enrolment_required"]
  M -- no --> OK["requirePermission where the route uses it,<br/>requireRecentAuth where it uses it,<br/>then the route"]
```

**Re-read before ending a session.** Another API process may have recorded the user's last click, so a cached copy can look idle when the database does not. This came out of the security review: the row is re-read before any revoke.

**Idle tracking.** `lastSeenAt` moves at most once a minute, so a busy session does not write on every request. As a result a session can end up to a minute before 30 minutes have passed since the very last request.

**Passive requests.** A request with `X-HIS-Passive: 1` is checked like any other but does not keep an idle session open. The web app's `passive` option sends it; it is meant for polling screens, and none exists yet.

**Revocation across API processes.** Each process caches sessions for `SESSION_CACHE_SEC` (30 s). When a session is revoked, the same transaction calls `pg_notify` on channel `his_auth`. Every process listens on a dedicated connection, because Prisma cannot `LISTEN`.

```mermaid
sequenceDiagram
  participant A as API process A
  participant D as PostgreSQL
  participant B as API process B
  Note over B: B has the session in its cache
  A->>D: revoke session and pg_notify his_auth s:sessionId, in one transaction
  D-->>B: notification, delivered at commit
  B->>B: drop the cache entry
  Note over B: the next request re-reads the row and gets 401
```

The payload is `s:<sessionId>` for one session or `u:<userId>` for all of a user's sessions. If the listener connection drops, the process clears its cache and reconnects, waiting longer after each failure, up to 30 s. While it is down, a revocation reaches that process within the cache time.

Logout, log out everywhere, password change and refresh reuse all notify, as does a session ended by a request check or a refresh. So do two-step set-up and re-authentication, every admin change to a login or its grants, HR changing a staff status or name, and verifying or revoking a professional registration ([Changes apply at once](#staff-logins-and-roles-who-may-change-access)). A change made any other way, such as a script or a role's permissions edited in SQL, sends none and takes effect when the cache entry expires, within 30 seconds.

## Timeouts and limits

The session and login timeouts and limits are environment variables with defaults in [config.js](../backend/src/config.js); [configuration.md](configuration.md#every-variable) lists each one. These are constants in code, not settings:

| Value | Constant |
| --- | --- |
| `lastSeenAt` moves at most every 60 s | `TOUCH_EVERY_MS` in [auth.service.js](../backend/src/platform/auth/auth.service.js) |
| The `exp` check allows 5 s of clock difference | `clockTolerance` in [tokens.js](../backend/src/platform/auth/tokens.js) |
| A login challenge lives 300 s and allows 5 codes | `LOGIN_CHALLENGE_TTL_SEC`, `LOGIN_CHALLENGE_MAX_ATTEMPTS` in [auth.service.js](../backend/src/platform/auth/auth.service.js) |
| A two-step set-up must be confirmed within 600 s | `ENROL_PENDING_SEC` in [mfa.service.js](../backend/src/platform/auth/mfa.service.js) |
| Re-authentication lasts 300 s | `REAUTH_MAX_AGE_SEC` in [contracts/auth.js](../shared/src/contracts/auth.js) |
| An access change waits at most 3 s for a lock | `ACCESS_LOCK_TIMEOUT` in [access.js](../backend/src/platform/admin/access.js) |

Changing one is a code change, with its tests.

The per-IP limit depends on knowing the real client address. `TRUST_PROXY` defaults to `loopback`, and the server refuses to start with `TRUST_PROXY=true`, which would believe any `X-Forwarded-For` a client sends ([configuration.md](configuration.md#trust_proxy-never-true)).

## CSRF

A state-changing request must carry a signed CSRF token bound to its session and must come from the app's own origin. Each layer covers a gap in the others.

**The token** ([csrf.js](../backend/src/platform/auth/csrf.js)) has the form `binding.nonce.mac`:

| Part | Content |
| --- | --- |
| `binding` | `anon` before login. After login, the first 22 characters of an HMAC-SHA256 (keyed with `CSRF_SECRET`) of `sid:<sessionId>`, so the cookie never shows the session id itself. |
| `nonce` | 18 random bytes, base64url |
| `mac` | HMAC-SHA256 of `csrf:<binding>.<nonce>` with `CSRF_SECRET`, base64url |

**The check.** Every `/api/v1` request other than `GET`, `HEAD` and `OPTIONS` needs an `X-CSRF-Token` header equal to the single `__Host-his_csrf` cookie. The two are compared in constant time, and the signature must verify.

Each route then checks the binding. Signed-in routes, refresh and logout require the token to belong to their session; login accepts any correctly signed token, such as the pre-login one.

`GET`, `HEAD` and `OPTIONS` skip these checks, so a `GET` route must never change records.

**Why it is signed.** Plain double-submit trusts any cookie that matches the header. An attacker who can plant a cookie, for example from a sibling subdomain, could set both. Without `CSRF_SECRET` they cannot make a valid signature, and binding to the session stops a token from another session or from before login.

**Origin checks** ([http/security.js](../backend/src/platform/http/security.js)). On state-changing requests, modern browsers say where a request came from:

| Header | Accepted | Refused |
| --- | --- | --- |
| `Sec-Fetch-Site` | Absent, `same-origin`, `none` | `same-site` (a sibling subdomain), `cross-site` |
| `Origin` | Absent, or listed in `APP_ORIGINS` | Any other origin, and `null` (a sandboxed iframe or similar opaque origin) |

Clients that send neither header, such as curl, tests or machines, still need the CSRF token. The API sends no CORS headers, so a page on another origin cannot read its responses.

**Why both tokens and `SameSite=Strict`.** SameSite works on "sites", meaning the registrable domain. A request from a sibling subdomain of the same domain is same-site, so the browser still attaches Strict cookies. The signed token and the `Sec-Fetch-Site` check close that gap, and older browsers that ignore SameSite still meet the token.

**Healing a stale token.** A login in another tab, or an old login, can leave a CSRF cookie bound to the wrong session. `GET /api/v1/auth/csrf` keeps the current token only if its binding matches the session the cookies name; otherwise it issues a new one.

On a 403 `csrf_failed` the web app fetches a fresh token and retries once. That is safe even for writes, because a refused CSRF check means nothing ran.

**Other headers.** The API sends `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-origin` and `Referrer-Policy: no-referrer` (helmet). Every API response is `Cache-Control: no-store`, so patient data never sits in a browser or proxy cache on a shared PC.

## Logout, log out everywhere and password changes

Ending a login always clears the browser, even when the server cannot record it.

| Action | Route | What it ends | Browser |
| --- | --- | --- | --- |
| Log out | `POST /api/v1/auth/logout` | This session | All three cookies cleared, plus `Clear-Site-Data: "cache", "storage"` |
| Log out everywhere | `POST /api/v1/auth/logout-all` | Every session of the user; token version goes up | Cookies cleared, plus `Clear-Site-Data` |
| Change password | `POST /api/v1/auth/password` | Every session of the user; token version goes up | A fresh session for this browser |

**Logout** finds the session from the refresh cookie, or else from the access token with its expiry ignored. It checks that the CSRF token belongs to that session, then revokes the session and notifies other processes.

The cookies and `Clear-Site-Data` are sent even if ending the session fails, for example when the CSRF token is bound to another session or the database is down. On a shared PC, clearing the browser matters most.

A logout that fails the origin check, or carries no valid CSRF header and cookie pair, is refused before the route runs, so nothing is cleared. That is why the web app always fetches a fresh CSRF token before logging out.

**Token version.** Log out everywhere and a password change do two things: they revoke every session row of the user and add one to the user's token version. A session that carries an older version is refused even if its row was missed. One example is a login that was in progress while the password changed.

**Password change** uses the same lockout as login, keyed by username and IP. A stolen session therefore cannot be used to guess the current password. The new hash is computed outside the transaction.

**Forced password change.** New logins start with `mustChangePassword` set (the column defaults to true), the seeded first administrator included. A login IT creates, or a password IT resets, starts the same way, with a [one-time password](#staff-logins-and-roles-who-may-change-access). Until they change it, every signed-in route answers 403 `password_change_required`, except `GET /auth/me`, `POST /auth/password` and `POST /auth/logout-all`. `POST /auth/logout` needs no access token, so it always works. The web app sends them to the change-password screen.

**In the web app.** On logout, or when any request reports the session ended, the app clears its TanStack Query cache. It stores nothing in `localStorage`, `sessionStorage` or `indexedDB`, and uses no query-cache persister; ESLint rules forbid all of these, as they forbid `dangerouslySetInnerHTML` and writing to `history.state`. Patient forms turn off browser autocomplete.

### What is recorded

Security events go to the append-only `security_event` table.

| Kind | When |
| --- | --- |
| `login_success`, `login_failed`, `login_blocked`, `login_refused` | Each login outcome. After a second step, `login_success` says which factor (`secondStep`), and `login_blocked` at the code step says `during: "second_step"` |
| `login_second_step` | A correct password started a login challenge |
| `mfa_failed` | A wrong TOTP or recovery code, at login (with the attempt number) or at set-up |
| `mfa_enrolled` | Two-step login set up |
| `recovery_code_used`, `recovery_codes_regenerated` | A recovery code used (with how many are left), or a new set issued |
| `reauth_ok`, `reauth_failed` | A re-authentication, and which factor failed |
| `login_created`, `password_reset_by_admin`, `user_disabled`, `user_enabled`, `user_unlocked`, `sessions_ended_by_admin`, `mfa_reset_by_admin` | IT changed a login. The row names the login; `detail.by` names the administrator |
| `role_granted`, `role_revoked` | IT granted or revoked a role, with the grant, role and unit ids |
| `refresh_reuse`, `refresh_duplicate_cookie` | A retired refresh token returned, or two refresh cookies arrived |
| `logout`, `logout_all` | The user ended one or all sessions |
| `password_changed`, `password_change_failed`, `password_change_blocked` | Password change outcomes |
| `session_after_password_change` | The fresh session issued after a password change |
| `record_lookup` | A patient search or a registration's duplicate check showed records: the mode and the ids shown (see below) |
| `record_lookup_limited` | A user first went over a patient lookup limit in a window (`detail.limiter` names which) |
| `password_reset` | The demo seed gave a demo login a new password (`detail.by = "seed_demo"`); `his_dev` only |

A session ended by a request check or a refresh (idle, expired, token version, account change) is not a security event. Its reason is stored in `session.revoked_reason`.

## Permissions (RBAC)

Permissions come from roles granted to users, and the server checks them on every request. The web app only hides what the server would refuse anyway.

**The parts:**

| Part | Where | What it holds |
| --- | --- | --- |
| Permission code | [shared/src/permissions.js](../shared/src/permissions.js) | Every code the system knows, such as `platform.audit.read`. Add a code here before using it. |
| Role | `role` table | A named set of codes. Seeded roles are marked `is_system`. |
| Role permission | `role_permission` table | Which role holds which code |
| Grant | `user_role` table | A role given to a user, hospital-wide (`unit_id` empty) or for one unit, with an optional `expires_at`. Never deleted: revoking sets `revoked_at`. |

The seeded roles ([platform-seed.js](../backend/src/platform/seed/platform-seed.js)):

| Role | Permissions |
| --- | --- |
| `it_admin` | `platform.users.read`, `platform.users.manage`, `platform.roles.manage`, `platform.audit.read`, `hr.staff.read`. The only role flagged `requires_two_factor`. |
| `hr_manager` | `hr.staff.read`, `hr.staff.manage`, `hr.registration.verify`, `platform.users.read` |
| `hr_executive` | `hr.staff.read`, `hr.staff.manage` |
| `front_office` | `patients.patient.read`, `patients.patient.register`, `patients.patient.update`, `opd.visit.read`, `opd.visit.create`, `opd.visit.cancel`, `opd.queue.read` |
| `cashier` | `patients.patient.read`, `billing.tariff.read`, `opd.visit.read`, `billing.payment.collect` |
| `billing_executive` | `billing.tariff.read`, `billing.tariff.propose`, `billing.catalogue.propose`, `billing.charge.read` |
| `billing_head` | `billing.tariff.read`, `billing.tariff.approve`, `billing.catalogue.approve`, `billing.charge.read` |
| `doctor` | `patients.patient.read`, `opd.visit.read`, `opd.consult.queue`. Clinical: granted, and in effect, only with a current verified MEDICAL registration ([Professional registration](#professional-registration-and-clinical-roles)). Its clinical permissions come with the clinical modules: so far allergies, vitals, notes, orders (`opd.order.place`, `opd.order.read`) and e-prescriptions (`opd.prescription.write`, `opd.prescription.read`, `pharmacy.formulary.read`) and imaging reports (`radiology.report.read`). |
| `phlebotomist` | `lab.sample.collect`. Not clinical; no patient or billing permission (the collection list carries the name and UHID it needs). |
| `lab_technician` | `lab.sample.collect`, `lab.sample.receive`, `lab.worklist.read`, `lab.result.enter`, `lab.result.verify`, `lab.report.read`, `lab.critical.record`. Releases a test that needs no pathologist at the moment it verifies it. |
| `pathologist` | `lab.worklist.read`, `lab.report.read`, `lab.report.release`, `lab.report.amend`, `lab.critical.record`, `lab.critical.oversee`. Clinical, as `doctor`, with a MEDICAL registration. |
| `medical_superintendent` | `lab.critical.oversee`, `lab.report.read`, `radiology.report.read`. Reads the critical-finding list (lab and radiology); records nothing. Not clinical in this slice. |
| `radiology_desk` | `radiology.booking.manage`, `radiology.calendar.read`, `radiology.machine.manage`. Not clinical; no patient or billing permission (the lists carry the name and UHID they need). |
| `radiographer` | `radiology.study.perform`, `radiology.calendar.read`, `radiology.report.read`. Checks in, records consent, starts and finishes studies. |
| `radiologist` | `radiology.report.write`, `radiology.report.read`, `radiology.calendar.read`, `radiology.critical.record`. Clinical, as `doctor`, with a MEDICAL registration. |
| `pharmacist` | `patients.patient.read`, `pharmacy.formulary.read`, `opd.prescription.read`, `pharmacy.receipt.create`, `pharmacy.stock.read`, `pharmacy.dispense`, `pharmacy.register.read`. Clinical, as `doctor`, with a PHARMACY registration. |

IT and HR roles hold no patient permission, so neither can look up a patient. The billing roles hold no patient permission either (the charge exceptions list, `billing.charge.read`, shows each exception's patient by UHID and name, and cannot search), and no role holds both propose and approve of either billing kind. No role holds both `hr.staff.manage` and `platform.users.manage` ([separation of duties](#staff-logins-and-roles-who-may-change-access)). `assertSeedRoles` refuses a seed list with an unregistered code, so a typo cannot silently grant nothing. The seed only ever turns `requires_two_factor` on, never off.

**How a request is checked.** The session load reads the user's live grants: not revoked, and not past `expires_at`. A grant of a clinical role counts only while the staff record holds a current registration of its profession (`grantsCountingNow` in [auth.repo.js](../backend/src/platform/auth/auth.repo.js)); the others count as they are. `buildPermissions` turns the grants that count into a map from code to scope, where the scope is either "all units" or a set of unit ids. A code missing from the registry grants nothing.

- `requirePermission("code")` is a route guard. It answers 403 `forbidden` when the user lacks the code, and leaves the scope in `res.locals.scope`. An unknown code, or an unknown option, throws when the router is built, so a typo fails at start-up, not at request time.
- `requirePermission("code", { hospitalWide: true })` also refuses a grant limited to some units, with its own 403 title. Every patient route uses it: a patient belongs to the hospital, not to a ward.
- `inScope(scope, unitId)` says whether a record in a unit is inside that scope, for list filters and get-by-id checks.
- `GET /api/v1/auth/me` returns the user's codes and units. The web app's `can(code, { hospitalWide })` helper and the `RequirePermission` route guard only hide buttons and screens; the server checks again.

The patient routes are the first production users of `requirePermission`:

| Route | Needs, hospital-wide |
| --- | --- |
| `POST /patients/search`, `GET /patients/:id` | `patients.patient.read` |
| `POST /patients` | `patients.patient.register` and `patients.patient.read` (a duplicate review shows other patients) |
| `PATCH /patients/:id` | `patients.patient.update` and `patients.patient.read` (the answer is the whole record) |

The billing and approvals routes:

| Route | Needs, hospital-wide |
| --- | --- |
| `GET /billing/price-lists`, `/billing/services`, `/billing/services/:id`, `/billing/departments`, `/billing/services/:id/tariffs`, `/billing/price-lists/:id/tariffs` | `billing.tariff.read` |
| `POST /billing/tariff-changes/check`, `POST /billing/tariff-changes` | `billing.tariff.propose` and `billing.tariff.read` |
| `POST /billing/catalogue-changes/check`, `POST /billing/catalogue-changes` | `billing.catalogue.propose` and `billing.tariff.read` |
| `GET /approvals/inbox` | A login; it lists only PENDING requests of the kinds the user may approve, never the user's own |
| `GET /approvals/mine` | A login; the user's own requests |
| `GET /approvals/:id` | Being the requester, or holding the kind's read or approve permission |
| `POST /approvals/:id/approve`, `/reject` | The kind's approve permission (`billing.tariff.approve`, `billing.catalogue.approve`, `hr.registration.verify` or `platform.roles.manage`), not being the requester, and for some kinds a recent re-authentication ([Re-authentication](#re-authentication)) |
| `POST /approvals/:id/withdraw` | Being the requester |

The OPD and payment routes ([The OPD visit and payments](#the-opd-visit-and-payments)):

| Route | Needs, hospital-wide | Also |
| --- | --- | --- |
| `GET /opd/departments`, `/opd/departments/:id/options` | `opd.visit.create` | |
| `POST /opd/patients/:patientId/visits` | `opd.visit.create` | `Idempotency-Key` (the patient id is part of the fingerprint) |
| `GET /opd/patients/:patientId/visits`, `/opd/visits/:id` | `opd.visit.read` | ACCESS row (patient, encounter) |
| `POST /opd/visits/:id/cancel` | `opd.visit.cancel` | Only a visit not yet called in and with no receipt (`REGISTERED`, or `WAITING`: 409 `invalid_state` after the call, 409 `already_paid` once paid); `version` |
| `GET /opd/dues`, `POST /opd/visits/:id/payment` | `billing.payment.collect` | `Idempotency-Key` on the payment (the visit id is part of the fingerprint); the caller's own open session, opened today (409 `session_stale` otherwise) |
| `GET /billing/cashier-sessions/current`, `POST /billing/cashier-sessions`, `/billing/cashier-sessions/:id/close` | `billing.payment.collect` | `Idempotency-Key` on open; only your own session (another's id is 404) |
| `GET /billing/receipts/:id` | `billing.payment.collect` | ACCESS row (receipt) |
| `GET /opd/queue/mine`, `POST /opd/visits/:id/call`, `/finish` | `opd.consult.queue`, hospital-wide **or for a unit** | Only the visit's own doctor (another doctor's visit is 404), and only on the visit's own day (409 `invalid_state`) |
| `GET /opd/queues` | `opd.queue.read` | |
| `GET /billing/charge-exceptions` | `billing.charge.read` | |

The staff and admin routes ([Staff, logins and roles](#staff-logins-and-roles-who-may-change-access)):

| Route | Needs, hospital-wide | Also |
| --- | --- | --- |
| `GET /hr/designations`, `/hr/departments`, `/hr/staff`, `/hr/staff/:id` | `hr.staff.read` | The login is shown only with `platform.users.read` |
| `POST /hr/staff`, `PATCH /hr/staff/:id` | `hr.staff.manage` and `hr.staff.read` | `Idempotency-Key` on create; not your own record |
| `GET /hr/staff/:id/registrations`, `/registrations/:registrationId` | `hr.staff.read` | |
| `POST /hr/staff/:id/registrations` | `hr.staff.manage` and `hr.staff.read` | `Idempotency-Key`; not your own record |
| `POST /hr/staff/:id/registrations/:registrationId/revoke` | `hr.staff.manage` and `hr.staff.read` | Re-authentication; not your own record |
| `GET /admin/users`, `/admin/users/:id`, `/admin/roles`, `/admin/units` | `platform.users.read` | |
| `POST /admin/users`, `/admin/users/:id/reset-password`, `/disable`, `/enable`, `/unlock`, `/end-sessions`, `/sessions/:sessionId/end`, `/reset-mfa` | `platform.users.manage` and `platform.users.read` | Re-authentication; not your own login; `Idempotency-Key` on create |
| `POST /admin/users/:id/grants`, `/grants/:grantId/revoke` | `platform.roles.manage` and `platform.users.read` | Re-authentication; not your own login; `Idempotency-Key` on grant |

`inScope` has no production use and no test yet. Grants are cached with the session, so a revoked or expired grant stops working within 30 seconds, and tests cover both cases.

## Patient lookups: limits and logs

Patient records are what an insider with a valid login would go after, so every way of finding or opening a patient is bounded and logged.

**Lookup limits** ([patients.limits.js](../backend/src/modules/patients/patients.limits.js), [lookup-limit.js](../backend/src/modules/patients/internal/lookup-limit.js)).
- **What costs points.** Every search and every registration costs 1 point on two per-user counters: 120 per 15 minutes and 2,000 per day. A registration counts because its duplicate check is a lookup.
- **Number misses.** A search by UHID, old hospital number or mobile that finds nothing costs 2 more points. That bounds a UHID guesser to about 660 guesses a day, each one logged. With 10 random digits that is about 0.07 hits a day at a million patients.
- **Typos are free.** The limit is taken after validation and the request's own checks, so a mistyped request costs nothing and writes no log. A UHID with a bad check digit is a 422 before any lookup.
- **Names too short to search by.** A name search needs a word of at least 2 letters after the database's fold (`his_name_key`), not only as typed. The fold shortens some words to one letter: "aa", "Mr aa", "bh", "sh", "ee", "Ma". A one-letter key matches a large share of all names, so such a search would list strangers by age alone; a verification probe with "aa" and an age got 20 rows and `truncated`. These searches are a 422 on `name` in `prepareSearch`, before the limiter, so they cost no point and write no log ([search.service.js](../backend/src/modules/patients/features/search/search.service.js)).
- **Over the limit.** The answer is 429 `rate_limited` with `Retry-After`. The first refusal in each window writes one `record_lookup_limited` event; later ones do not, so a script cannot flood the log.
- **Keys and failures.** Counters are keyed by user id, never by anything typed. If the counter store cannot be reached, the request is refused: it fails closed.
- **Appointment search counts too.** `POST /opd/appointments/search` answers patients' names, UHIDs and phones, so it takes points from the same counters (1 a search, 2 more for an empty first page); otherwise it would be a way round this limit.
- **What is not counted.** Opening a record by id (`GET /patients/:id`) costs no point. It needs an id from a search, and it writes an ACCESS row.

**Who looked up whom.** `recordLookup` writes one `security_event` per search, misses included, and one per registration refused with candidates. It holds the mode (`uhid`, `mobile`, `legacy_mrn`, `name`, `duplicate_check`) and the ids shown, at most 500, never what was typed: ids must be UUIDs, so a name or phone number cannot slip in. A search's row is written in the same transaction as the read; if it cannot be written, nothing is returned.

**Who opened a record.** `recordAccess` writes an `ACCESS` row in `audit_event` through `his_record_access`, a `SECURITY DEFINER` function only `his_app` may call. It runs for `GET /patients/:id`, every successful `PATCH`, and a replayed registration, at most once per user and record every 15 minutes. The function refuses any table that is not audited, any row id that is not the lower-case UUID of an existing row, and never echoes its arguments, so no typed value reaches the audit log ([database.md](database.md#access-rows-who-opened-a-record)).

**No patient data in URLs or logs.**
- **Searches are POSTs**, so names and phone numbers never appear in a URL, the browser history or a proxy log.
- **Screen URLs** carry only random patient ids, and the request log drops query strings.
- **Error responses** never repeat the typed value, and logs hold ids and codes only.
- **The tests.** [logs.test.js](../backend/test/logs.test.js) drives real requests through the production logger settings and fails if any typed or stored patient value appears in a log line.

**Creating twice.** Registration needs an `Idempotency-Key`. Re-sending the same request, after a lost response or a double click, replays the first result instead of creating a second patient. The same key with a different body is refused. The key is claimed in the business transaction and its outcome can be written only once ([database.md](database.md#idempotency-keys)).

## Prices and approvals: maker-checker

A price moves money, and a catalogue change decides what can be charged at all, so neither takes effect on one person's word. [decisions/0003-tariffs-and-approvals.md](decisions/0003-tariffs-and-approvals.md) has the reasons.

**Maker is not checker, enforced twice.** A change is proposed, then approved or rejected by someone else in the approvals inbox. `decide()` refuses the requester with 403 `approval_own_request`. CHECK `approval_request_maker_checker` refuses an approval or rejection whose decider is the requester: it compares `decided_by_id` with `created_by_id`, and triggers stamp both from the `app.user_id` the app sets in each transaction (`withTx`). So it holds if the engine's own check is missing or buggy (a mutation test removed it and the database still refused), but not against code that sets the wrong `app.user_id`: the database trusts the app to say who is acting. The decider and the time come from the transaction (trigger `approval_request_guard`), never from the request body, and a request is decided once.

**The approver signs what they saw.** Each request stores the SHA-256 of its kind, subject and payload (the change's lines). Approving sends the hash the approver's screen showed; any other is 409 `approval_payload_changed`. The lines of a submitted change cannot be added to, and the hash is recomputed at the decision. The request page never refetches on its own, so it cannot swap the lines under the approver's eyes.

**Price and catalogue permissions.** Five codes: `billing.tariff.read`, `billing.tariff.propose`, `billing.tariff.approve`, `billing.catalogue.propose` and `billing.catalogue.approve`. Catalogue codes are separate from price codes so the hospital can let someone propose services without touching prices. Every billing route and every decision needs its permission hospital-wide: a grant for one unit counts for nothing, because prices belong to the hospital. A custom role holding both propose and approve still cannot approve its own request.

**The database refuses any other writer.** A price, service or panel exists only behind an approved change line. Triggers refuse anything else with `HIS05` (prices) or `HIS06` (services, panels): a script, a raw query or a bug in the API meets the same refusal. `his_app` may UPDATE only the columns the apply handlers write, such as `tariff.valid_to`. Backdating is refused by CHECKs that use the database clock.

**Who may have a doctor-specific price.** A staff member who is ACTIVE or NOTICE, has a login the login policy would let in, holds the `doctor` role (not revoked or expired), and holds a current verified MEDICAL registration, as `his_user_may_hold_role` says ([Professional registration](#professional-registration-and-clinical-roles)). It is checked when the line is proposed and again at approval (409 `doctor_not_eligible`, with the reason; `NO_CURRENT_REGISTRATION` for a missing registration), and the approver sees the doctor's name and employee number. A price already in force is not touched when its doctor later loses eligibility; ending it is an END line.

**Codes in logs, never values.** Amounts, notes, names and summaries never reach a log line; decisions log only the request id, the kind and the action, and [logs.test.js](../backend/test/logs.test.js) plants unique values to prove it. A request's summary is built from codes and counts, and CHECK `approval_request_summary` refuses a run of 10 digits. `errorForLog` keeps only the codes of errors named `PrismaClient*`, so code never wraps a driver error: the wrapper would be logged whole, and the exclusion error's detail holds row values.

**CSV files (slice 2b).** Price and service imports by CSV are not built. They come with slice 2b, before go-live; until then every change goes through the forms and the strict JSON contracts.

## The OPD visit and payments

The OPD visit (slice 3, [decision 0006](decisions/0006-opd-visit-fee-token-queue.md)) is the first place the system takes money, so the fee, the receipt and the till each have one source of truth, held by the server and the database.

**The fee is the server's, never the client's.** A visit's request carries the department, consultation, doctor and payer, never a price: the contracts are strict, so an `amountPaise` in the body is a 422. The fee comes from billing's `resolvePrices` on the service date, and the charge row must say what its tariff row says and be the first row in force in `resolvePrices`' order: the doctor's row on the visit's list, the generic row on it, then (a panel that falls back to cash) the doctor's and the generic row on CASH; it names the doctor exactly when the service is priced per doctor (trigger `charge_guard`, `HIS12`). So a writer that skips the app cannot charge a cheaper or dearer row than the one the app would pick. A missing price never blocks care: the visit is made, and a charge exception goes to the billing head's list. Every visit is charged or excepted in the transaction that creates it (`encounter_charged`, at commit), so no visit gets a token with no fee row behind it.

**The amount collected is the server's.** The payment sends only the mode, a reference (CARD and UPI), and `expectedAmountPaise`, the amount the cashier's screen showed. The server totals the visit's unpaid cash charges; if they differ it answers 409 `amount_changed` with the amount now due and writes nothing, so a price change, a stale screen or a tampered request never takes the wrong sum. The receipt's amount and its allocations must add up, checked by the database at commit, and each charge is paid once (`receipt_allocation_charge_id_key`): two cashiers paying one visit at once give one receipt and one 409 `already_paid`.

**Only your own till, and only today's.** Taking a payment needs `billing.payment.collect` and the caller's own OPEN cashier session (409 `no_open_session` otherwise), opened on the hospital date today: a session left open overnight takes nothing (409 `session_stale` with its id and business date), so one day's takings never land in another day's close. It is still returned as the cashier's current session, so the screen can say so, and it closes as usual on any later day; a new session waits for it (409 `session_open`). The database refuses a receipt in any other session or in a session of another day (`receipt_guard`, comparing with `hospital_today()`), and only its cashier closes a session; another cashier's session id is a 404. The expected cash at close is computed by the database from its receipts, and a difference needs a reason. A payment holds the session `FOR SHARE` and closing takes it `FOR UPDATE`, so no receipt slips in while the cash is counted. A receipt also holds its visit `FOR SHARE` and needs it still `REGISTERED`, so a cancel and a payment of one visit never both succeed, even for a writer that skips the app. Cost: the app's and the database's clocks may differ by a moment at midnight; a payment in that moment fails with a 500 and, retried, answers `session_stale`.

**Only the visit's own doctor calls the patient in and finishes the visit, and only on its day.** `opd.consult.queue` alone is not enough: the visit must be the caller's (their login's staff record is the visit's doctor). That check is the gate, so the permission is accepted hospital-wide or for a unit (a doctor's role may be granted for one unit, and doctor eligibility accepts either); every doctor's counts (`GET /opd/queues`) still need `opd.queue.read` hospital-wide. Another doctor's visit is a 404, not a 403, so ids cannot be probed; the database refuses the move anyway (`encounter_guard`, `HIS11`). A visit of an earlier day is neither called in nor finished (409 `invalid_state`; the database compares with `hospital_today()`); cost: a consultation still open at midnight cannot be finished in the system until slice 4 decides how. A login without a staff record has an empty queue and can step no visit.

**Numbers that cannot be bent.** Receipt numbers (per financial year) and tokens (per doctor and day) are gap-free counters taken inside the payment's transaction (`number_series_counter`, `HIS13`). The database ties each to its counter, whoever writes: a receipt's number and a token must be the value their counter stands at in the writing transaction (`receipt_guard`, `encounter_guard`), and a `billing.receipt` or `opd.token.*` counter commits only with the receipt or visit carrying its new value (`number_series_counter_used`, at commit). With the unique indexes, the numbers run 1, 2, 3 with no gap and no repeat. Every counter move is audited (`full`). Visit numbers are random with a check digit, like UHIDs.

**What is logged.** Each visit, cancellation, payment and step writes a log line with ids, the status and the payment mode only: never an amount, a name, a reference or a reason. Opening a visit, a patient's visits or a receipt writes an ACCESS row; the worklists (dues, queues, charge exceptions) do not, row by row. The visit page shows fee amounts only to holders of `billing.payment.collect` or `billing.charge.read`.

**Cancelling.** Front office cancels a visit, with a reason, until the doctor calls the patient in, and only while no receipt exists: a cash visit waiting for its fee, or a panel, free or unpriced visit that got its token at once (it keeps its token, so the day's tokens stay gap-free). A paid visit is 409 `already_paid` and needs a refund. A cancelled visit's fee reads `CANCELLED`: nothing is due.

**What it does not stop yet.** A refund, a reversal and the cashier's day close come later; until then a mistaken receipt stays as written, a paid visit cannot be cancelled, and a cancelled visit's charge row stays (reports must leave out the charges of cancelled visits until the reversal exists).

## OPD orders and the OPD bill: who sees what

Slice 5 ([decision 0008](decisions/0008-opd-orders-and-bill.md)). The doctor orders tests and procedures; billing prices them; the cashier collects.

- **The doctor never sees a price.** `GET /opd/orderables` and every orders response to a user without `billing.payment.collect` or `billing.charge.read` carry the payment status in words (`DUE`, `PAID`, `PANEL`, `FREE`, `NO_TARIFF`, `CANCELLED`) and no amount and no receipt id. The server decides this from the caller's permissions (`seesAmounts`); the tests search the response text for `amountPaise`.
- **Prices are the server's.** The order body has no price field (strict contract: an `amountPaise` is a 422). The price is billing's `resolvePrices` on the visit's list, written as a charge in the same transaction; the database checks the charge against its tariff row, the item and the date. An item that cannot be priced is a charge exception for the billing head, never a blocked order.
- **Who may do what.** `opd.order.place` (the doctor) places and cancels, and only on the doctor's own visit in consultation with the allergy list reviewed; another doctor's visit or item is a 404, never a 403. `opd.order.read` (doctor and OPD nurse, hospital-wide) reads a visit's orders without amounts. The front office has neither permission and sees neither the order names nor amounts. The cashier and the billing roles see amounts: the order dues list (`billing.payment.collect` or `billing.charge.read`), the order payment and the bill. The paid amount is the server's: `expectedAmountPaise` must match the ticked items' unpaid cash charges or the answer is 409 `amount_changed`.
- **Order names are clinical data.** Reading a visit's orders and the bill is logged as an ACCESS row (`clinical_order`, or `encounter` when there is no order); the dues list is a work list and is not logged row by row. Logs carry ids, counts and codes only: never a service name, note, reason or amount. A note and a cancel reason are free text and are not readable by `his_report`.
- **Money cannot be bent.** A cancellation is a `REVERSAL` row repeating the charge; a paid item is 409 `order_paid` (a refund comes with slice 6); a payment and a cancel of one item serialise on the visit and the item, so both never succeed. Creating POSTs take an `Idempotency-Key` and the visit id is part of the key's fingerprint, so a replay answers the same result and the same key on another visit is refused.
- **What it does not stop yet.** There is no refund; the unpaid orders of an earlier day stay on the dues list until paid or cancelled; the doctor may cancel an unpaid item on a `COMPLETED` visit (the guard allows it, to correct a mistake before payment).

## E-prescriptions: who sees what

Slice 6 ([decision 0009](decisions/0009-e-prescription.md)). The doctor prescribes from the formulary; the server runs the allergy, duplicate and dose-range checks; the pharmacist reads the signed prescription.

- **Who may do what.** `opd.prescription.write` (the doctor) checks, signs and cancels, only on the doctor's own visit: another doctor's visit or prescription, and a guessed id, are a 404, never a 403, and signing needs the visit in consultation and the allergy list reviewed and unchanged (409 `allergies_not_reviewed` / `allergies_changed`). `opd.prescription.read` (doctor, OPD nurse and pharmacist, hospital-wide) reads a visit's prescriptions and today's signed list; `pharmacy.formulary.read` (doctor and pharmacist) searches the formulary. The front office, cashiers and billing roles have none of the three. The database repeats the doctor, visit-state and review rules (`HIS15`, [database.md](database.md#the-pharmacy-and-e-prescription-tables-rules-in-sql)).
- **The server decides the checks.** The client sends drug, dose, unit, route, frequency and days (and the doctor's reasons), never a check result, a price or a status: the strict contract refuses those keys with a 422. Check and Sign and send both run the checks again; a duplicate generic, an allergy match without its reason or an out-of-range dose without its reason is a 409 `prescription_checks` and nothing is saved. A reason nobody asked for is not kept. A signed line stores the result and the rule it was checked against, and the database refuses a stored check the rule does not support.
- **"No rule" is never "safe".** A drug with no dose rule, a route or unit with none, and every patient under 18 (the rules are for adults) are answered `NO_RULE`, shown in grey as "No dose rule". The rule set is `PROVISIONAL` demo data until the hospital's clinicians approve their own; the screen says so. Overriding an allergy or a dose needs a written reason that stays on the line; hard stops are a hospital decision (the spec's section 8).
- **Prescriptions are clinical data.** Reading a visit's prescriptions is logged as an ACCESS row (`prescription`, or `encounter` when there is none); today's list is a work list and is not logged row by row. A prescription is signed once and frozen (the database allows only cancelling it, with a reason, and keeps the original); instructions and reasons are free text and are not readable by `his_report`. Logs carry ids, counts and codes only: never a drug name, dose, instruction or reason. No price and no stock is in the slice.
- **What it does not stop yet.** Allergy matching is on free text (a 4-letter minimum, the generic's name and class terms, not every brand or synonym); there are no drug-drug interaction checks (Phase 4); no paediatric dosing; and a pharmacist can read but not yet dispense (the next pharmacy slice).

## OPD dispensing and stock: who sees what

Slice 8 ([decision 0011](decisions/0011-opd-dispensing.md)). The pharmacist receives stock, prepares a dispense from the signed e-prescription, the cashier collects the payment for the medicines, and the pharmacist hands them over.

- **Who may do what.** `pharmacy.receipt.create` (goods receipts, the vendor list), `pharmacy.stock.read` (receipts, stock, near-expiry, the bounce list), `pharmacy.dispense` (the dispense plan, preparing, handing over, cancelling, the work list) and `pharmacy.register.read` (the H1 and narcotic registers) are held by the pharmacist, hospital-wide; the cashier uses the existing `billing.payment.collect` for the medicine dues and payment, and may read one dispense (an access-logged read, either permission). Doctors, nurses and front office hold none of them: a doctor sees whether a prescription is dispensed only as the 409 `already_dispensed` when cancelling.
- **The client never sends a price, a batch or a total.** A dispense body is the prescription's lines with a quantity or a bounce reason; the server picks batches (first expiry first out, never an expired one), prices from the batch MRP through billing, and returns the amounts. The payment body carries `expectedAmountPaise`; a changed amount is 409 `amount_changed`. `strict` contracts refuse any other key with 422.
- **Stock cannot be conjured or lost in the code's absence.** The ledger is append-only and each movement must match its document; the balance changes only inside the ledger trigger and has a CHECK of at least 0 ([database.md](database.md#the-opd-dispensing-tables-rules-in-sql)). A cancelled dispense puts back exactly what it took, only while unpaid; a paid dispense is never cancelled (a refund is a later slice), and a payment and a cancel cannot both succeed (row lock plus guard).
- **The registers are legal records the user cannot write.** The hand-over inserts only the dispense line's id; the database fills the patient, the prescriber and the prescriber's *current verified professional registration number*, the drug, the batches and the quantity, and a hand-over of an H1 or narcotic line without its register row fails at commit. Rows are never updated or deleted and are not rewritten by a patient merge. Reading a register is a work list and is not logged per row; the pharmacist is the authorised reader.
- **Logged.** Opening a dispense or a prescription's dispense plan writes an ACCESS row; the bounce list, stock lists and registers are work lists. Log lines carry ids and codes only: never a patient name, a drug list or a bounce note.
- **Doctors cannot cancel under the pharmacist.** A prescription with an active dispense cannot be cancelled (API 409 `already_dispensed`, repeated by `prescription_guard`); the pharmacist cancels the unpaid dispense first.
- **What it does not stop yet.** Stock is one store (OPD pharmacy); there is no stock adjustment, return to vendor or refund of a paid dispense; substitution of a drug is a bounce and a new prescription, not a swap; the register read has no per-row log; the narcotic register has no drug in the demo formulary.

## The laboratory: who sees what

Slice 11 ([decision 0015](decisions/0015-laboratory.md)). Every lab permission is checked hospital-wide.

- **Who may do what.** `lab.sample.collect` (phlebotomist, technician) collects and prints labels; `lab.sample.receive` (technician) receives and rejects; `lab.worklist.read`, `lab.result.enter` and `lab.result.verify` are the technician's (the pathologist also reads the worklists); `lab.report.release` and `lab.report.amend` are the pathologist's alone; `lab.critical.record` (technician, pathologist) records who was told; `lab.critical.oversee` (pathologist, medical superintendent) reads the critical list. Front office, cashiers and billing hold none, and get 403.
- **Doctors see only released values.** `lab.report.read` (doctor, technician, pathologist, medical superintendent) opens a visit's results and a printable report; an unreleased test shows as a status word, never a value. The OPD nurse holds `lab.status.read` only: the same list with the words (waiting for payment, collected, in the lab, result ready), no value and no critical-value detail. A doctor reads the card of any visit, which writes an ACCESS row; a critical value is acknowledged by the ordering doctor only (403 `not_ordering_doctor`).
- **No one releases their own work.** A pathologist release is refused for the person who entered or verified the result or typed one of its values (409 `same_person`, repeated by the database as `HIS18`); an amendment needs a reason and keeps the earlier version. Values freeze at verification and report versions are insert-only ([database.md](database.md#the-laboratory-tables-rules-in-sql)).
- **Payment comes first.** A cash test is collected only after its charge is paid (409 `not_paid`, and the database refuses it too); a panel, free or charge-exception test is ready at once.
- **Identity is checked at the bedside.** A collection needs `idChecked: true` (name and UHID confirmed), and the database stamps who and when; the label shows the sample number, never a diagnosis.
- **Critical values cannot be lost quietly.** An entry opens at verification and closes only with a named recipient who read back, or the doctor's acknowledgement. Unacknowledged for 30 minutes it shows as overdue to the medical superintendent and pathologists, on screen only: pushing it needs the background job engine, not built yet.
- **Logged.** Opening a visit's results, a test or a report writes an ACCESS row; the worklists, the collection list and the critical list are work lists. Log lines carry ids and codes only: never a patient name, a value or a recipient's name.
- **What it does not stop yet.** The test masters are PROVISIONAL with no approval step (open item 1); no analyser connections; results are not sent to patients; an unpaid cash test that is later refunded after its sample was received simply shows as cancelled.

## Radiology: who sees what

Slice 12 ([decision 0016](decisions/0016-radiology.md)). Every radiology permission is checked hospital-wide.

- **Who may do what.** `radiology.booking.manage` (radiology desk) books, moves, cancels and marks "did not come"; `radiology.machine.manage` (desk) adds machines and enters downtime; `radiology.calendar.read` (desk, radiographer, radiologist) reads the machine calendar; `radiology.study.perform` (radiographer) checks in, records contrast consent, starts and finishes; `radiology.report.write` (radiologist) drafts, releases and amends; `radiology.critical.record` (radiologist) records who was told; the medical superintendent oversees radiology critical findings with the same `lab.critical.oversee` as the lab, so one page lists both. Front office, cashiers and billing hold none, and get 403.
- **Doctors see only released reports.** `radiology.report.read` (doctor, radiographer, radiologist, medical superintendent) opens a visit's imaging card and a printable report; a study that is not released shows as a status word, and a finished study whose critical draft is unreleased shows only that a critical report is pending, never its text. The OPD nurse holds `radiology.status.read` only: the words, no accession number, no report, no PACS address. A card read writes an ACCESS row; a critical finding is acknowledged by the ordering doctor only (403 `not_ordering_doctor`).
- **The radiologist role is clinical.** `radiologist` needs a current verified MEDICAL registration, as `doctor` and `pathologist` do (the database refuses the grant without it, `HIS10`).
- **Payment comes first.** A cash study is booked only after its charge is paid (409 `not_paid`, and the database refuses it too).
- **Identity is checked at the machine.** A check-in needs `idChecked: true` and the database stamps who and when; a study is started only after the check-in.
- **Contrast is guarded in the database.** A contrast study starts only with the patient's written consent recorded and a creatinine of at most 1.5 mg/dL, released by the lab within 30 days: the creatinine is read from the lab's released report (never typed), stored with the report it came from, and the start trigger (`HIS19`) checks it against that report. No one may override it (hospital decision open: who could).
- **Reports are frozen.** Version 1 is exactly the saved draft; later versions need a reason and keep the earlier ones; no one edits a released version, not even the owner role ([database.md](database.md#the-radiology-tables-rules-in-sql)).
- **Critical findings cannot be lost quietly.** An entry opens at release and closes only with a named recipient who read back, or the ordering doctor's acknowledgement. Unacknowledged for 30 minutes it shows as overdue to the radiologists and the medical superintendent, on screen only.
- **The PACS address.** `PACS_VIEWER_URL_TEMPLATE` is optional, an `https` address with `{accession}` in its path or query and no credentials; start-up refuses any other value. The accession number (`RD-<year>-NNNNNN`) is the only value put into it, URL-encoded. No patient name or UHID is ever in the address.
- **Logged.** Booking, check-in, reports and the doctor's card write ACCESS rows; the lists and the calendar are work lists. Log lines carry ids and codes only: never a name, a clinical question, report text or a recipient's name. A taken slot is a `23P01` that the API turns into `slot_taken`; the driver error is never wrapped.
- **What it does not stop yet.** The study masters are PROVISIONAL with no approval step (open item 1); no DICOM worklist or image storage (the PACS is outside); reports are not sent to patients; machine downtime is entered by the desk until facilities is built.

## Masters: who may change the tests, medicines and studies

Slice 13 ([decision 0017](decisions/0017-masters.md)). All nine permissions are checked hospital-wide.

- **Read, propose, approve.** `pharmacy.master.read|propose|approve`, `lab.master.read|propose|approve` and `radiology.master.read|propose|approve`. Roles: pharmacist read and propose; lab technician read and propose; pathologist read, propose and approve (lab); radiology desk and radiographer read and propose; radiologist read, propose and approve (radiology); medical superintendent approves pharmacy and reads lab and radiology; doctor reads pharmacy; phlebotomist reads lab.
- **Maker-checker through the one engine.** Three kinds, `pharmacy.formulary_change`, `lab.test_setup_change` and `radiology.study_setup_change`, each with its lock (`pharmacy.master`, `lab.master`, `radiology.master`) and `requiresRecentAuth`. The proposer cannot approve (the database refuses maker = checker). The approver signs the payload hash of what is on screen.
- **Stale requests fail closed.** At decision time the change is re-checked against the master as it is now: a changed version or row gives 409 `master_changed` and nothing is written; a create whose subject now exists is refused at both proposal and approval.
- **The database does not trust the API.** An approved dose rule set, lab range set or study version is accepted only with an APPROVED request of its own kind decided by the writing user (`HIS20`); fixed columns of items, generics and vendors have no UPDATE grant; a laboratory or imaging test with no definition cannot be ordered (`HIS20`). See [database.md](database.md#the-masters-tables-rules-in-sql).
- **What a proposal holds.** Only master data (names, codes, ranges, doses, templates): no patient data. The approval summary is sanitised (no control characters, at most 200 characters, no long digit runs). Log lines carry ids and codes only.
- **Not stopped yet.** An approver with the right role can approve a clinically wrong range or dose; the screens show the previous values beside the proposed ones, and the engine's hash and audit trail record who approved what.

## Visit outcome and admission requests: who sees what

Slice 7 ([decision 0010](decisions/0010-visit-outcome.md)). The visit's doctor records what happens next (no follow-up, a follow-up date, a referral, an admission request); front office works the follow-up and referral lists; the admission desk works the requests.

- **Who may do what.** `opd.outcome.write` (the doctor) writes the outcome only on the doctor's own visit while it is in consultation: another doctor's visit and a guessed id are a 404, never a 403, and a finished visit is 409 `invalid_state`. `opd.outcome.read` (doctor, OPD nurse, front office), `opd.followup.read` and `opd.referral.read` (front office) read, hospital-wide. `inpatient.admission_request.read` / `.handle` (the new `admission_desk` role, non-clinical) read and handle requests, hospital-wide; no other role holds them. The department and doctor lists on `GET /opd/departments` also accept `opd.outcome.write` so the doctor's Outcome panel works; they carry no prices.
- **Front office never sees clinical text.** Without `opd.note.read` the outcome shows only the kind, the follow-up date and a referral's department and doctor: never the referral reason, an admission's diagnosis or note, or the outcome note. The referral list never carries the reason. The admission desk sees the provisional diagnosis (it needs it to place the patient) but not the visit, note or orders.
- **Logged.** Reading an outcome with its clinical parts writes an ACCESS row (`visit_outcome`); opening an admission request writes one (`admission_request`). The lists are work lists and are not logged per row. Log lines carry ids, the kind and the action, never names, reasons or diagnoses; the follow-up date in a query string is not patient data.
- **Changing it is safe.** A referral or admission request the doctor replaces is cancelled in the same transaction; one already used (a visit made from the referral, a patient recorded as admitted) refuses the change with 409. Versions are checked on every write (a first outcome is version 1 so two stale screens cannot both create one).
- **The database repeats the rules** (`HIS16`, `HIS11`: [database.md](database.md#the-visit-outcome-referral-and-admission-request-tables-rules-in-sql)): the doctor, the visit state, the frozen outcome, one move per request, and finishing needing an outcome.
- **What it does not stop yet.** Any admission-desk user may mark any request admitted or cancelled (no unit scoping); the IP number from the old system is typed, not checked.

## Emergency and medico-legal cases: who sees what

Slice 14 ([decision 0018](decisions/0018-emergency.md)). The emergency board and case page need `ed.case.read`; a case outside the caller's unit scope is a 404, never a 403.

- **Medico-legal (MLC) details are the most restricted records in the app.** The case page and the board show only the badge (`isMlc`); the details are read through `GET /ed/mlc/:mlcId` and `POST /ed/mlc/search`. Who reads: `ed.mlc.read` for the medical superintendent and the quality team hospital-wide, and for a head of department only for the unit the role is granted for. Who writes: only the case's current doctor, holding `ed.mlc.write`, and only while the case is open (`mlc_not_open_for_you` otherwise). `CaseDetail.mlcId` is filled only for those callers.
- **Every read is logged.** Opening an MLC record writes an access event (who, which record, when), as opening a chart does; a search of the register writes one lookup event (mode `mlc_register`) listing the record ids it returned, never what was typed, and adding a version, which returns every version (an earlier doctor's too), is logged as an open. Logs and audit carry ids, codes and field names, never what was written.
- **Row-level security is the backstop.** `mlc_record` and `mlc_record_version` have `FORCE ROW LEVEL SECURITY`, with policies that call `his_mlc_can_read` and `his_mlc_can_write` on the user's live grants ([database.md](database.md#the-emergency-tables-rules-in-sql)). A route that forgot its check still finds no row; the answer for a guessed id is a 404.
- **The report role sees no trace of an MLC.** `his_report` has no `SELECT` on `audit_event` or `number_series_counter`; it reads the views `report_audit_event` (no `mlc_record` or `mlc_record_version` row, no `ed_case` change of `is_mlc`) and `report_number_series_counter` (no `ed.mlc` or `quality.incident` series) instead.
- **No break-glass yet.** Nobody outside those roles can read an MLC record, however urgent; this is the stricter choice, listed as an open decision. A console connection with no acting user sees no MLC row either.
- **Identifying an unknown patient** needs `ed.patient.identify` and `patients.patient.read` hospital-wide, is written once with a revision (reason IDENTIFIED), and a search for an existing record comes first.
- **Care is never held for payment** on an emergency encounter; the cashier still collects, and the dues snapshot at disposition is billing's, never typed in.

## Patient merge: a safety event with a second person

Slice 15. Merging two patient records is the riskiest edit of an identity: a wrong merge puts one person's allergies, results and bills on another. So:

- **Two people, always.** A merge and a reversal are approval requests (`patients.merge`, `patients.unmerge`) through the one approvals engine. The proposer needs `patients.merge.propose` (front office, emergency desk, medical records) and `patients.patient.read`; the decider needs `patients.merge.approve` (the medical records officer only) and a login within the last five minutes (`requiresRecentAuth`). The database refuses maker = checker, and `HIS22` refuses any change of the patient's identity pointer unless an APPROVED request decided by the writer in the same transaction backs it ([database.md](database.md#the-patient-merge-tables-rules-in-sql)).
- **The approver signs what they saw.** The payload hash covers the two records, their versions, the reason and the warnings ticked; the approvals screen re-runs the clash check each time it is read and says when the request is stale or blocked. The apply checks again under locks on both records (the writers' own advisory locks, in a fixed order), so a visit or an emergency arrival cannot slip in between.
- **Reading a request is reading both records.** The Review screen of a merge or reversal shows the two records side by side to a holder of `patients.merge.read` or `patients.merge.approve`, who may not hold `patients.patient.read`. So the request's detail carries the mobile number as its last four digits only (`xxxxxx4321`), and opening it writes an `ACCESS` row for both patients (the approvals engine passes the reader to the kind's `describe`).
- **A reversal is blocked after allergy changes.** Allergy facts written on the survivor after the merge (a new ACTIVE allergy, or an allergy state other than the one the merge left), including through the merged record's still-open visit, cannot be told apart from the survivor's own. The reversal is refused (409 `merge_blocked`, clash `ALLERGIES_CHANGED_SINCE_MERGE`) until a person has reconciled them. The cost is that a legitimate allergy added to the survivor after a merge must be marked entered in error (or re-recorded) before the pair can be separated.
- **A reversal's idempotency key covers the merge id**, so a reused key on another merge is a 422 conflict, never a replay of the first request.
- **What is never merged by accident.** An unknown record cannot be the survivor; a MERGED record cannot be merged again or take new visits, allergies, identifiers or edits (409 `patient_merged`, naming the survivor); two open emergency cases, two same-day visits to one doctor, two admission requests or two different identifiers of one kind block the merge. An UNKNOWN allergy state never becomes "no known allergies" through a merge.
- **Reversible.** The moved-row log undoes the merge exactly; rows added later stay with the survivor.
- **Who sees what.** `patients.merge.read` (medical records, medical superintendent, and the proposers) opens the merge history and a merge; the reason is shown on a patient page only to holders of it. Searches by a merged UHID find the survivor, and the lookup log records the survivor's id only. No name, reason or clash detail is logged; ids and codes only.
- **Safety checks read the family.** The contrast creatinine (JavaScript and the database trigger), the lab delta check and the duplicate-test warning read every record of the family, so a merge never hides a result.
- **The console.** The database owner can repair a merge without an approval (migrations and console repairs); it is audited like every owner write and the app role cannot do it.

## Inpatient: who sees what

Slice 16. Ward nurses and housekeeping hold their permissions for units only (`user_role.unit_id`); the ward nurse role needs a current verified NURSING registration (`HIS10`). Every ward route resolves the unit on the server (the bed's unit, or for a transfer the held or old bed's unit) and never reads one from the body or query; outside the scope the answer is 404. A STARTED admission has no bed, so only hospital-wide holders (admission desk) see it. Doctors hold the permission hospital-wide and the service narrows to their own department (scope is by unit, so a department is checked from `staff.department_id`). Ward and housekeeping answers never carry money; money appears only for `inpatient.admission.manage` or `billing.deposit.read`. Ward screens are self-contained (name, UHID, age, sex, allergy and medico-legal markers) because a unit-scoped holder cannot use the hospital-wide patient routes. Allotment, release, cancel and transfer are race-safe in SQL (`HIS23`, exclusion constraint). Admission notes and orders through the OPD routes remain open on an IN_CONSULTATION IPD encounter for its own doctor; inpatient notes come later.

## Deposits: who sees and takes the money

Slice 16, billing part. The deposit reader is one function (`billing/internal/admission-deposits.js`), so no screen computes a balance itself.

- **Taking.** `POST /billing/deposits` needs `billing.deposit.collect` hospital-wide (the cashier), an Idempotency-Key, and the cashier's own open session: the receipt is the session's, so the cashier's expected cash includes it. The amount is what the cashier typed (money handed over), never a price; card and UPI need a reference. The minimum, the status and the balance are always the server's. A deposit is refused for a cancelled admission (`deposit_not_allowed`).
- **Reading.** `GET /billing/admissions/:id/deposits` (`billing.deposit.read` or `inpatient.admission.manage`, recorded as an access) and `POST /billing/deposits/search` (`billing.deposit.read`; the search text goes in the body). Ward nurses, housekeeping and the bed board never receive money; a deposit receipt can be re-read at `GET /billing/receipts/:id` only with `billing.deposit.collect` or `billing.deposit.read`, and a charges receipt only with `billing.payment.collect`, otherwise 404.
- **Waiver.** The desk (`inpatient.deposit_waiver.propose`) asks; the billing head (`inpatient.deposit_waiver.approve`) decides in Approvals through the one engine (kind `inpatient.deposit_waiver`, recent authentication required, maker never the checker, enforced by the database). The amount is never typed: the server computes the shortfall and signs it into the payload with the class minimum, so a later change of the rule cannot change what was approved. A waiver is allowed only on a short, non-emergency cash admission with none waiting.
- **Refund of a deposit.** Only the whole of a deposit receipt, only for a cancelled admission, through the existing refund kind (`billing.refund.propose` and `billing.refund.approve`, then the cashier pays out in an open session). One live refund per deposit receipt (partial unique index); the database checks the same rules as the API (`HIS23`).

## Bed and room-class setup: who changes what

Slice 17. Wards, beds, room classes and deposit rules change only through two approval kinds in the one engine, never by a direct edit.

- **`inpatient.bed_setup`**: the admission desk (`inpatient.bed_setup.propose`) asks; the medical superintendent (`inpatient.bed_setup.approve`) decides. **`inpatient.money_setup`**: the billing executive (`inpatient.money_setup.propose`) asks; the billing head (`inpatient.money_setup.approve`) decides. Each grant is hospital-wide. The lists (`GET /inpatient/setup/wards`, `/money`) need the proposer's or approver's permission of their own kind (the bed list also `inpatient.bed.read`); money never appears on the bed list.
- **Maker is never the checker** (the database refuses it), approving needs a re-authentication within 5 minutes, and the approver signs the hash of the proposal.
- **Outdated proposals are refused**: each change names the row version it was written against. The refusals that depend on a bed's state (occupied, reserved, in cleaning) run again when it is approved, and the database refuses them whatever the code does. The proposal then stays waiting.
- **The deposit rule and the class name can change only through their approved request**, decided by the user writing, in the same transaction (HIS23). Approving a rule makes it APPROVED; waivers already approved and earlier deposits are untouched, and the deposit status of live admissions follows the new rule from then on.
- **No patient data** in these requests, lists or logs: only codes, names of wards and classes, and paise.

## The midnight census: who runs it and who sees money

Slice 17. The census (`inpatient.midnight_census`) runs as the system user at 00:00 Asia/Kolkata, on its own: no person takes it. A person may only **run a past day again**: `POST /inpatient/census/:date/rerun` needs `inpatient.census.rerun` (the billing head), a re-authentication within 5 minutes, a reason, and an Idempotency-Key. Today, a future day, a day before `census_first_date` and a day with no census are refused (`CENSUS_DATE_NOT_ALLOWED`); a run in progress answers `CENSUS_RUNNING`. The database backs this: bed-day charges exist only from a RUNNING run (`HIS25`, `HIS12`), a finished run is frozen, and a rerun posts only the corrections (new charges, reversals), never a second charge for a stay and date. **Money** (charge amounts, the charge status of a line) is shown only to holders of `billing.charge.read`; the desk and the medical superintendent see counts and stays. The census holds no patient names in logs: ids and codes only.
Slice 17 review fixes. A day whose latest census FAILED, or is RUNNING with a heartbeat older than 120 s, can be run again by the billing head (the same permission, re-authentication and key as any Run again; `canRerun` says so). A change to a class's room service or a bed's active flag is recorded with its time by the database, so a late or catch-up census prices and counts the day as it stood at midnight. Reactivating a bed of an inactive ward is refused when proposed, and a waiting one is shown blocked (`WARD_NOT_ACTIVE`); a taken ward code answers `unit_code_taken`.


## Appointments: who books, who shapes a doctor's day

Slice 18. Seven permissions, all hospital-wide except `opd.appointment.mine`: `opd.schedule.read`, `opd.schedule.manage` (the `opd_coordinator` role only: the people booking cannot reshape a doctor's day to fit a booking), `opd.appointment.read`, `opd.appointment.book` (book, reschedule, reminder calls), `opd.appointment.cancel`, `opd.appointment.checkin` (check-in also needs `opd.visit.create`) and `opd.appointment.mine` (a doctor's own appointments: any scope, and the service narrows to the signed-in user's staff record; a login with no staff record gets an empty list). The `front_office` role holds read, book, cancel and check-in; `medical_superintendent` read-only; `doctor` mine and schedule.read.

- **Phones.** A phone number appears only in the search (`POST /opd/appointments/search`) and in the reminder list; never in the day grid, `mine`, queues, the appointment view or any URL. Searches are POSTs, every search, by appointment number as well as by UHID or phone, is logged as a lookup (ids only; mode `appointment_no`, `uhid` or `mobile`) because each answers the patient's name, UHID and phone, and a booking's warning of registered patients with a caller's phone is shown only to a user who holds `patients.patient.read`. Logs carry ids, statuses and codes (`test/appointments-logs.test.js`). **Limit:** the search shares the patient lookup limit (the same two per-user counters as patient search, 120 points per 15 minutes and 2,000 a day). Every search costs 1 point, and a first page that finds nothing costs 2 more, as a missed UHID or phone search does; over the limit the answer is 429 `rate_limited` and the patient search is refused too ([appointments-lookup-limit.test.js](../backend/src/modules/opd/features/appointments/appointments-lookup-limit.test.js)). The OPD module takes the limiter through the patients module's `index.js` (`createPatientLookupLimit`), so there is one budget per user, not one per screen.
- **Pickers and grants (review fixes).** `GET /opd/departments` and `/opd/departments/:id/options` (no prices) admit `opd.visit.create`, `opd.outcome.write`, `opd.schedule.manage` or `opd.appointment.read`, so the coordinator and the medical superintendent can use the schedule and appointment screens. The `opd_coordinator` role also holds `patients.patient.read` (decision AP-B, hospital to confirm): it books registered patients, so it must find them; it sees patient search results and the phone-match warning like the front office. A doctor sees Doctor schedules only with a hospital-wide `opd.schedule.read` grant (the demo seed grants the doctor role hospital-wide; a unit-scoped doctor grant gets 403 there).
- **Locks.** A booking takes the doctor-and-date lock and then `opd.schedule:<doctor>`; an unavailability or a session end takes the schedule lock first, so a booking and a schedule change of one doctor serialise and the impact count holds (cost: one doctor's bookings are serialised across dates).
- **Opening** an appointment, or a patient's appointments card, writes an ACCESS row for the patient (as opening a visit does). The lists are work lists and are not logged per row.
- **No price anywhere.** Check-in prices the consultation from the tariff through the visit's own creation path; every body is strict, so a price, status, seat or token is a 422.
- **The database repeats the rules** (`HIS26`: [database.md](database.md#the-appointment-tables-rules-in-sql)): the slot limit, one live appointment per patient per doctor per day, no booking in the past, frozen fields, status moving once, and no overlapping sessions.

## Ward care, doctor side: who sees what

Slice 19. Six permissions (`inpatient.chart.read`, `inpatient.round.write`, `inpatient.order.place`, `inpatient.observation.record`, `inpatient.ews.review`, `inpatient.rounds.oversee`): the doctor holds chart.read, round.write, order.place and ews.review; the ward nurse chart.read and observation.record; the head of department chart.read and rounds.oversee; the medical superintendent chart.read and rounds.oversee.

- **Scope is the service's, not a grant's.** There are no department grants, so the doctor, head of department and superintendent hold these hospital-wide and the service narrows to the signed-in user's `staff.department_id` (the superintendent, who holds `inpatient.operations.read`, sees every department). A ward nurse's unit grant covers the admissions whose current bed is in that ward. Everything else answers 404 (not 403), so an admission's existence is not revealed. **Cost:** a hospital-wide head-of-department grant also carries that role's `ed.case.read` and `ed.mlc.read` hospital-wide, as the role was defined for the emergency department; if that is not wanted, give the head of department a new role without them.
- **Round notes.** Written and signed in one step; an amendment is a new version, by the author only, with a reason, against the note's version (`note_version_changed`); nothing is updated or deleted. The first note of an admission, and every order, need the allergy list reviewed on the admission's encounter (reusing the OPD rule; the review is open to any doctor of the department).
- **Orders.** Any doctor of the department orders lab and imaging; the item is the doctor's own, the charge is priced for the encounter's doctor (the consultant) at the admission's price list. A request never carries a price, no answer carries one, and the OPD order, cancel, allergy-review and pay endpoints refuse an inpatient encounter (409 `invalid_state`). Inpatient items are not held for payment and never listed at the cashier.
- **Access log.** Opening an admission's chart, round notes or orders writes an ACCESS row for the admission (once per user per 15 minutes). Ward rounds is a work list and is not logged per row.
- **Database backstop.** `HIS27` and the extended `HIS11`/`HIS14` guards repeat these rules ([database.md](database.md#the-ward-care-tables-doctor-side-rules-in-sql)).

## Ward care, nursing side: who sees what (slice 19)

- A ward nurse reaches an admission only through her unit grant on the ward of the patient's current bed (the `ipd_nurse_may` check in the database and the service's scope check). Another ward, or an admission not IN_WARD for writes, is 404. Entering a row in error is open only to a nurse of the same ward; a nurse of another ward gets 404.
- Doctors and the HOD see admissions of their own department; the MS sees all. Only a doctor holding `inpatient.ews.review` may review a score. The front desk and cashier hold none of the chart permissions and see no scores.
- The chart read writes an ACCESS log row for the admission. The allergy list in the chart is shown only to holders of `patients.allergy.read`.
- A score is calculated on the server from the stored scale; the client never sends points or a band, and the database refuses a stored score that disagrees with the scale rows.
- Entered-in-error rows stay, with who, when and why; they are left out of scores, runs and fluid totals.
- A hospital-wide HOD grant also carries that role's emergency read permissions (noted in the doctor-side section).


## The database as the last line

Grants in PostgreSQL limit what each database role can do, whatever the JavaScript does. Someone who connects with the app's credentials directly, or a bug that skips a check, meets the same refusals.

Four roles split the power: `his_owner` runs migrations, `his_app` runs the API and the worker's jobs, `his_maint` runs only the worker's housekeeping (three purges and the audit-partition job), and `his_report` cannot log in yet; [database.md](database.md#database-roles) lists what each may do and why.

**The background worker (slice 17).**

- **`his_maint` can delete three kinds of old row and read almost nothing.** `DELETE` on `refresh_token`, `rate_limit` and `idempotency_key`; `SELECT` only on the columns those deletes' `WHERE` clauses read (never a token hash, a patient, the audit log or a session's user); `EXECUTE` on one `SECURITY DEFINER` function that creates audit partitions and returns a count. No `INSERT`, no `UPDATE`, no other table. A test lists every privilege `his_maint` holds in any schema and fails on a difference. Its password is `HIS_MAINT_PASSWORD`; `MAINT_DATABASE_URL` is as secret as `DATABASE_URL` and is never logged (config is never logged, and an error about another field never echoes it).
- **What each purge may delete, and why it is safe.** Refresh tokens only of sessions that ended (revoked, or past their absolute expiry) more than N days ago (default 90, open decision L10); a live session's tokens are never selected. `refresh()` already answers an ended session's token with a 401 and no security event, and a deleted token the same way, so the app does not behave differently. `security_event` is never touched: a `refresh_reuse` alert stays, and what is lost after N days is only which token was used when. Rate-limit rows an hour past their window (the limiter overwrites expired rows anyway). Idempotency keys older than 30 days: the engine has no replay window of its own, so a same-user same-key request after 30 days is treated as new; client keys are one per form, so this is the intended end of a replay.
- **`his_app` may delete in the `pgboss` schema** (pg-boss's housekeeping of finished jobs); it has no `CREATE` there and no DDL anywhere. That schema holds job names, times and empty payloads, no patient data and no secrets; no other role has any access to it.
- **The worker acts as the system user** (`SYSTEM_USER_ID`) through `withTx`, so everything a job writes is stamped and audited as the system, with the job and run key in the request id (`job:<name>:<key>`). `job_run` is not audited (a lease heartbeat would be noise) but its `counts` are numbers and its `error_code` a SQLSTATE or problem code: no patient data, enforced by the writer (`safeCounts`, `safeErrorCode`) and tested. A finished run never changes (`HIS24`), so a key cannot be re-run to cover a failure.
- **A missed run is visible, not yet announced.** An overdue run is logged at error level and shown red on the Background jobs screen (IT admin and medical superintendent); the alert engine (slice 34) raises no alert for it, and it has only the portal channel, so no message or escalation reaches anyone yet.
- **The jobs screen shows no patient data**: only job names, schedules, run keys, times, counts and codes.

**What the app role cannot do:**

- **Delete or truncate.** Records are amended, voided or revoked, never deleted. The Prisma client also throws on `delete` and `deleteMany`, with a clearer message.
- **Read or write `audit_event`.** A `SECURITY DEFINER` trigger owned by `his_owner` writes it, so the app cannot forge, read or alter the audit log. ACCESS rows go through `his_record_access`, which checks its arguments and takes the user from the transaction, never from the caller.
- **Change or delete money.** Charges, charge exceptions, receipts and allocations are insert-only (no UPDATE grant, and their guards refuse an UPDATE even from the owner). On a visit the app may UPDATE only `status`, `version`, `token_no` and `cancel_reason`; on a cashier session only the close.
- **Change a patient's identity columns.** On `patient` the app may UPDATE only the demographic columns and `version`, never `uhid` or `name_key`; `status` and `merged_into_id` change only inside an approved merge or reversal (`HIS22`). The other patient tables are insert-only. A test pins the editable columns in code to the grant.
- **Rewrite an idempotency outcome.** It may UPDATE only the two outcome columns of `idempotency_key`, and a trigger makes them write-once, by the user who claimed the key.
- **Store hidden text.** CHECKs with `his_is_clean_text` refuse control characters, Unicode format characters (text-direction marks, zero-width spaces, the byte order mark, tag characters) and the soft hyphen in patient free text and billing names and notes, so a stored address or service name cannot display or print as something else, and two names that look the same cannot differ by an invisible character.
- **Change `security_event`.** It may insert and read, but not update or delete.
- **Approve its own request, or decide twice.** CHECK `approval_request_maker_checker` and trigger `approval_request_guard` refuse both, and the app may UPDATE only `status` and `decision_note`.
- **Write an outcome, referral or admission request no doctor of the visit made, or change one after the visit.** Triggers `visit_outcome_guard`, `opd_referral_guard` and `admission_request_guard` (`HIS16`) refuse them, and a request moves once.
- **Write a prescription no doctor of the visit signed, or change one.** Triggers `prescription_guard` and `prescription_line_guard` (`HIS15`) refuse a prescription by anyone but the visit's doctor outside consultation or before the allergy review, a line added later, a drug twice in a visit and a stored dose check the rule does not support; a prescription only goes SIGNED to CANCELLED, and the dose rules are frozen sets.
- **Write a price, service or panel no approved change backs.** The billing triggers refuse it (`HIS05`, `HIS06`), and changes and their lines are insert-only.
- **Grant itself a role, mix duties, or rewrite a grant.** Trigger `user_role_guard` refuses a grant to the acting user (`HIS07`), a separation-of-duties trigger refuses a grant that would give one user both HR's and IT's managing permissions (`HIS09`), and a grant's user, role and unit never change; `his_app` may UPDATE only `revoked_at`, once (`HIS08`). Two partial unique indexes allow one unrevoked grant per user, role and unit (or hospital-wide).
- **Grant a clinical role without a registration, or bend a registration's rules.** Trigger `user_role_registration_guard` refuses a clinical grant without a current verified registration (`HIS10`). On `professional_registration` the app may UPDATE only the verification and revocation columns; the guard sets the name and both times itself, verifies a row only for the decider of its APPROVED request, revokes only a verified row, never for or by the registered person, and freezes what was entered (`HIS08`). It cannot clear or change `role.required_profession`.
- **Weaken two-step login.** It cannot turn `role.requires_two_factor` off. `last_step` only increases, a login challenge lasts at most 5 minutes, and only the user themselves can enable two-step login or add recovery codes.
- **Change a login's identity.** On `app_user` it may UPDATE only `status`, `password_hash`, `password_changed_at`, `must_change_password`, `token_version` and `version`; on `staff` only `full_name`, `designation_id`, `department_id`, `status` and `version`.
- **Reuse a recovery code or a login challenge.** Triggers keep `used_at` and `consumed_at` set once and the attempt count only rising, and CHECKs allow only argon2id hashes and hex SHA-256 there (`HIS08`).
- **Create temporary objects, or create anything in `public`.** `TEMPORARY` is revoked for every role but the owner.
- **Write a record without a user.** Every write to a stamped table must name its user through `withTx`, and the database stamps who and when itself. The two logs and the login counters (`audit_event`, `security_event`, `rate_limit`) are not stamped. See [database.md](database.md).

**The audit trigger's search path.** A `SECURITY DEFINER` function runs with its owner's rights, so its `search_path` is fixed to `pg_catalog, public, pg_temp`, with `pg_temp` last. A caller's temporary table or function therefore cannot stand in for `audit_event` or `his_current_user_id()`. This came out of the security review, and a test checks the setting.

**Reports never see secrets.** `his_report` is granted table by table, and `app_user` column by column, so it cannot read `password_hash`, `token_version`, `session`, `refresh_token`, `rate_limit`, `user_mfa`, `user_recovery_code`, `login_challenge` or `_prisma_migrations`. A new table or column stays invisible to reports until a migration grants it. The review found the earlier blanket grant.

The same applies to patients. On `patient`, `his_report` reads only `id`, `sex`, `birth_date_estimated`, `status`, `merged_into_id`, `created_at` and `created_by_id`: enough to count registrations, nothing that identifies a person. On `patient_duplicate_decision` it reads everything but the clerk's `note` and the update stamps. It cannot read `patient_identifier`, `patient_revision` or `idempotency_key` at all.

For billing, `his_report` reads prices, services, panels and change lines, but never a change's note, file name or file hash, and on `approval_request` only the ids, kind, status and times: not the summary, the payload hash or the decision note.

**What grants do not stop.** The app role can still read password hashes and the sealed TOTP secrets, because login needs them, and update most tables. The TOTP secrets are useless without `TOTP_ENC_KEY`, which is not in the database. The triggers that compare with the acting user (`HIS07`, `HIS09`, the rule that only the user themselves enables two-step login or adds recovery codes, and the registration guard's verifier, revoker and "not your own registration" checks) trust `app.user_id`, which `his_app` sets itself: they guard against bugs in the application, not against stolen database credentials. A leaked `DATABASE_URL` is therefore still serious, which is why the bootstrap script makes `backend/.env` readable by its owner only. Windows mostly ignores that file mode, so keep the repository in your own profile folder; production secrets belong in a secret store (planned).

Tests in [db-guarantees.test.js](../backend/test/db-guarantees.test.js) try to break each of these rules.

## Threats and defences

| Threat | Defences |
| --- | --- |
| A ward PC left logged in | 30-minute idle timeout that refresh and passive requests do not reset; browser-session cookies; 12-hour maximum; logout clears cookies and `Clear-Site-Data`; nothing in browser storage; admin actions need the password (and code) entered in the last 5 minutes |
| Patient data left on a shared PC | `Cache-Control: no-store` on every API response; `Clear-Site-Data` on logout; the query cache cleared when a session ends |
| Cookies read on ward Wi-Fi | `Secure` cookies, which browsers send only over HTTPS (or to localhost) |
| A stolen access cookie | Useful for 10 minutes at most; session checked on every request; logout ends it at once |
| A stolen refresh cookie | Rotation; reuse ends the session and marks it compromised; sent only to `/api/v1/auth`; stored only as a hash |
| A cookie planted by a sibling subdomain | `__Host-` prefix; signed CSRF tokens; two refresh cookies refused |
| A forged cross-site request | `SameSite=Strict`; signed CSRF token bound to the session; `Origin` and `Sec-Fetch-Site` checks; no CORS |
| Script injection in the web app | Login cookies `httpOnly`; no browser storage; lint bans `dangerouslySetInnerHTML`; API CSP `default-src 'none'` |
| Password guessing | 5 attempts per user and 50 per IP in 15 minutes, reserved before the check; argon2id; 12-character minimum for new passwords; same lockout on password change and re-authentication |
| A stolen or guessed IT administrator password | Two-step login: no session without a TOTP or recovery code; the challenge lives 5 minutes, allows 5 codes, works once and is stored only as a hash; code guesses share the login lockout, which a known password does not reset |
| A TOTP code seen over a shoulder, or replayed | A step is accepted once, and only after the last accepted one; recording it is a compare-and-set, so two requests with one code make one success |
| A lost phone | 10 one-use recovery codes; IT can reset two-step login, so the user sets it up again |
| Finding valid usernames | The same answer and the same argon2id work for unknown users |
| A forged or edited token | `EdDSA` only; signature, `iss`, `aud` and `exp` checked; claim shapes checked |
| A faked client IP | `TRUST_PROXY=true` refused at start-up |
| Staff suspended, exited or past their last day | Status and `accessEndsAt` checked on every request and on every refresh; suspending a staff record ends the login's sessions, and every HR status change is announced to every API process at once (`NOTIFY`) |
| A revoked role or a disabled login still working in another API process | Every admin change sends `NOTIFY` in its own transaction, so every process drops the user's cached permissions at commit |
| An insider giving themselves or a friend access | HR creates staff, IT creates logins and grants roles, and no one may hold both duties (409, and trigger `HIS09`); nobody changes their own access (403, and trigger `HIS07` for grants); granting a `grant_needs_approval` role (`it_admin`, `hr_manager`, `hr_executive`, `billing_head`) or resetting a privileged login's password or two-step login requires approval by a different IT administrator with two-step login and recent re-authentication (`platform.privileged_access`), and initial extra IT admins are granted at the console via `npm run admin:grant`; every change is a security event naming who made it |
| Someone acting as a doctor, nurse or pharmacist without a checked registration | HR enters the registration and an HR manager verifies it, never the person who entered it or the registered person (API, CHECK and trigger); a clinical grant without a current registration is refused (409, and trigger `HIS10`); `doctor` needs `MEDICAL`, `opd_nurse` needs `NURSING`, `pharmacist` needs `PHARMACY`; the verifier signs the staff name the council's register shows |
| Clinical notes, vitals or allergies leaking to non-clinical roles or logs | Clinical endpoints check `patients.allergy.*`, `opd.vitals.*`, `opd.note.read`, and `opd.consult.note` (`mine`-scoped draft privacy, signed versions immutable under `HIS14`); front office and cashiers have no clinical permissions; `his_report` has no clinical patient table grants; clinical text never enters URLs, logs or `audit_event` rows (`logs.test.js`) |
| A clinical role kept after the registration lapsed, was revoked or the person was renamed | The permission loader stops counting the grant (at once after a revoke or rename, through `NOTIFY`; within 30 s of midnight for an expiry); a council revoke ends every verified registration of that profession |
| The hospital locked out of administering logins | The last IT administrator cannot be disabled, revoked, reset or suspended, under one named lock |
| A one-time password or recovery codes leaking | Shown once, `no-store`, never logged, kept out of the browser's query cache; stored only as argon2id hashes |
| A user reaching features by editing the UI | Permissions checked on the server for every request |
| Guessing record ids | Random UUIDv4 keys |
| Guessing UHIDs | 10 random digits from a CSPRNG plus a check digit; a bad check digit is refused before any lookup; number misses cost 3 lookup points; every lookup logged |
| Walking through patient records with a valid login | Per-user lookup limits (120 per 15 minutes, 2,000 a day), the first refusal logged; every search logged with the ids shown; every chart opening logged as ACCESS |
| Patient data in URLs, history or logs | Searches are POSTs; URLs carry only random ids; query strings dropped from logs; a test reads every log line |
| A double click or lost response creating a patient twice | Idempotency keys, claimed in the business transaction, replayed on re-send |
| Look-alike or hidden characters in patient or billing text | Shared schemas (`HIDDEN`) and SQL `his_is_clean_text` refuse control and format characters (except the joiners Indian scripts need) and the soft hyphen; a test checks they agree on every code point |
| An insider with the app's database login | No `DELETE` or `TRUNCATE`; no access to `audit_event`; `security_event` append-only; stamps set by the database; column grants on logins, staff and grants |
| A copy of the database | Passwords, one-time passwords and recovery codes as argon2id hashes; refresh and challenge tokens as SHA-256; TOTP secrets sealed with AES-256-GCM under a key kept outside the database and bound to the user id |
| An insider with report access | Read-only; no password or token hashes, sessions, two-step secrets, recovery codes or challenges; patient tables only through counting columns |
| A price changed by one person alone | Maker-checker: the engine refuses the requester, and a database CHECK compares the decider with the requester, both stamped from the `app.user_id` the app sets per transaction (it holds if the engine's check is missing or buggy, not if code sets the wrong user) |
| An approver approving something other than what they saw | The payload hash from their screen must match; a submitted change's lines are frozen by triggers |
| A price, service or panel written around the app (a script, raw SQL, a bug) | Triggers refuse any write no approved change line backs (`HIS05`, `HIS06`); column grants; no backdating, by the database clock |
| Two overlapping prices for one service | The exclusion constraint `tariff_no_overlap`, and one named lock for every billing proposal and decision |
| Amounts or notes in logs | Logs carry ids, counts and codes; a test plants unique values and reads every line |
| Demo data or weak logins reaching a real database | The demo seed refuses any database but `his_dev`, any role but `his_app`, and any `NODE_ENV` other than unset, `development` or `test`, before writing |

## Medicine orders and pharmacist verification (slice 20, backend 1)

- **Who orders.** A doctor of the admission's department holding `inpatient.medication.order` (checked in the service through the ward-care scope and again by `ip_med_order_guard`, HIS28). Another department's doctor gets 404, a ward nurse or cashier 403. The request never carries a price, dose unit, status or high-alert flag; the server takes them from the item.
- **Who verifies.** Only holders of `pharmacy.medication.verify` hospital-wide. A high-alert medicine needs a second, different pharmacist through `platform/approvals` (kind `pharmacy.high_alert_check`, re-authentication within 5 minutes). The maker is refused by the engine, by a CHECK and by the guard (HIS28). A request is stale when the doctor stops the order meanwhile.
- **Frozen.** An order cannot be edited, only stopped or changed (stop plus a new order). The interaction master is frozen even for the owner (HIS08); its pairs are provisional until the hospital signs them off.
- **Logs.** Order, verify and reject log ids and codes only. Reading an admission's medicines writes an ACCESS row for the admission.

## Dispensing to the ward and returns (slice 20, backend 2)

- **Who dispenses.** Only holders of `pharmacy.ward.dispense` hospital-wide, and again in the database: `ip_dispense_guard`, `ip_dispense_line_guard` and `ip_med_label_print_guard` (HIS28) ask `ipd_pharmacist_may`, so a ward nurse, a doctor or a cashier is refused even in raw SQL. A line is for a VERIFIED, not stopped order of the same admission, from ONE unexpired batch of the order's drug, and a line without its stock row, its charge (and, for H1, X and NDPS, its register row) in the same transaction fails at commit.
- **Labels.** A label code is 10 random characters from an alphabet with no look-alikes (`shared/src/medication-rules.js`), unique in the database; it holds no patient data, so a label photographed or lost names no one. The bedside scan (backend 3) compares the code with the order on the server.
- **Returns.** The nurse's return needs `inpatient.medication.administer` for the ward the patient is in (404 elsewhere, HIS28 in SQL by `ipd_nurse_may`); it is limited by the units left on the label (the line is locked so two returns queue). A return is checked once, by `pharmacy.return.check`; units of an expired batch never go back on the shelf. The nurse's answers carry no price; the pharmacist's carry the credit.
- **Money.** A ward medicine charge is the batch's MRP price, recomputed by `charge_guard` (HIS12), never accepted from a client. A returned unit is credited, not reversed: `charge_credit` is insert-only, one per checked return, for exactly the returned units at the line's batch price, and `charge_credit_guard` refuses credits above the charge (HIS28). A line with a return cannot be cancelled.
- **Logs.** Dispense, label print, cancel, return and check log ids, counts and codes only. Reading a dispense or the returns list writes an ACCESS row for each admission.

## Charting a dose: the bedside check (slice 20, backend 3)

- **Who charts.** Only a ward nurse (`inpatient.medication.administer`, a unit grant) of the ward the patient's current bed is in. Anyone else is a 404 by guessed id (another ward, a doctor of another department) or a 403 (no permission); the database repeats it (`ipd_nurse_may`, HIS28). The doctor reads the Medicines tab with `inpatient.chart.read`; nobody on the ward screens sees a price.
- **Wrong patient and wrong medicine are never the screen's call.** The server compares the scanned wristband code with the patient's UHID and the scanned label code with a live dispensed line of THIS order (a label of another admission is `wrong_patient`, of another order or unknown `wrong_medicine`), and the database compares them again in `ip_med_administration_guard`: a dose for patient B scanned against patient A's order cannot be written even by a hand-made INSERT. Neither can be overridden: a code that WAS scanned must match even beside an override reason (an override stands in only for the scan that could not be made; migration `20261219160000_medication_probe_fixes`, HIS28 for a wrong scanned wristband or a label that is not a live line of this order). A scan override (scanner not working, wristband unreadable, label damaged) needs its note and is stored with the record, and the dose is still counted against a label line (the scanned label's, else the order's oldest live line holding the dose; none left is `no_units_left`), so a line with an override dose cannot be cancelled or returned beyond the units left. A when-needed (SOS) dose is charted only inside its order's course (not before its start, not from its stop time), and a record is accepted for a stopped order when the dose time is before the stop (the dose was listed as due).
- **The second check's detail is an access.** Opening a high-alert second check in the Approvals inbox shows the patient, so it writes an `ACCESS` row for the admission for the reader (the kind's `describe` takes the engine's `actor`, as the merge kinds do). A cancelled ward line of an H1 or narcotic drug keeps its immutable register row; the register read joins the line and marks it `cancelled` (with when and why), so the register and the stock ledger can be reconciled.
- **Wrong time is a warning with a reason**, never a silent chart: outside the due window, or an SOS dose sooner than its interval, is `wrong_time` (409) until a timing reason with a note is sent; the database requires it too.
- **Back entry.** A dose is charted within 2 hours of being given and never in the future (3 minutes of clock slack); older doses cannot be added, only a missed dose closed with a reason once its shift has ended. A record is struck through, never edited or deleted (`his_app` has no DELETE and may update only the status columns), with a reason, by a nurse of the ward; a GIVEN dose entered in error does not put units back.
- **Logs.** Charting and striking through log ids, outcome and replay only: never a wristband or label code, a name or a note. The codes are stored with the record and never put in a URL.
- **The lists.** Medicines due and Missed doses are for the ward's nurses (ward care and chart read, unit scope, 404 for another unit); the counts on My ward, the doctor's Inpatients list and Ward rounds carry numbers only.

## Known gaps and planned work

These are not built yet. The order of work is in [phase-0-status.md](phase-0-status.md).

- **Two-step login for more roles.** Only `it_admin` requires it. Which other roles need it (medical superintendent, billing head, HR) is a hospital decision.
- **Rotating or recovering `TOTP_ENC_KEY`.** There is no re-encryption tool. A lost or changed key makes every TOTP check fail with a 500; recovery codes still work, and IT must reset each enrolled user, who then sets it up again ([configuration.md](configuration.md#totp_enc_key-back-it-up-never-change-it)).
- **Break-glass access.** A sole IT administrator who loses both the authenticator and the recovery codes cannot be reset by anyone in the app; only the database owner can recover. Keep at least two IT administrators.
- **Setting up two-step login on first use.** Until an IT administrator has set it up, the password alone is enough to set it up. New logins start with a one-time password that must be changed first.
- **A second privileged identity from one IT administrator alone (closed).** Privileged grants (`role.grant_needs_approval`) and password or two-step resets on logins holding those roles now require approval by a second IT administrator with two-step login and recent re-authentication (`platform.privileged_access` / `privileged_access_request`), while the one-time password from an approved reset is returned once to the approver with `Cache-Control: no-store`. Additional IT administrators can only be granted from the console via `npm run admin:grant` or approved by an existing second IT administrator.
- **Workstation enrolment (planned).** Shorter idle timeouts on shared PCs, and logins for board and kiosk devices. The session table already stores the idle timeout per session. The `DEVICE` and `SERVICE` user kinds exist, but their login flows do not.
- **Signing-key rotation.** Not built, and not yet on the Phase 0 list. Only one key pair is used at a time, and the `kid` in a token's header is not read during verification. Replacing the key today invalidates every access token at once, and the web app then sends users to the login screen.
- **Keyed audit digest (planned).** `audit_event.row_digest` is a plain SHA-256. Anyone able to change both a row and its audit entry could recompute it; an HMAC would expose that.
- **Audit partitions (built in slice 17).** A monthly job, run as `his_maint`, creates partitions three months ahead; the default partition stays as a safety net and the job logs how many rows are in it.
- **Removing a permission from a role in place (planned).** `role_permission` has no `revoked_at` yet, and the app role cannot delete rows, so a permission cannot be taken off a role in place.
- **Counter and key clean-up (built in slice 17).** The worker's purges clear expired `rate_limit` rows, `idempotency_key` rows older than 30 days and the refresh tokens of long-ended sessions (above). Without `MAINT_DATABASE_URL` they are SKIPPED and the rows stay.
- **Shared counter pool.** The login and lookup counters share one pool of 2 connections per API process, and every search and registration does two counter updates. Under load, lookups may queue behind it; it has not been load-tested.
- **Lookup-limit windows use the real clock.** `rate-limiter-flexible` measures windows with `Date.now()`, so tests cannot move a window forward with the injected clock.
- **Over-logging of opens.** `HEAD /patients/:id` runs the GET handler and writes an ACCESS row. Two parallel first opens by the same user can both write one. Both err toward logging more.
- **Reviewing the lookup and access logs.** They are written, but there is no screen, report or alert that reads them yet, and no retention rule.
- **The UHID on the clipboard.** The patient banner's Copy button puts the UHID on the operating system's clipboard, which outlives the session on a shared PC.
- **Demo logins.** Their passwords need no change at first login (`mustChangePassword: false`). Run the demo seed only on a developer's own `his_dev`. `DEMO_PASSWORD`, when set, gives every demo login the run creates or resets the same password: convenient for a demo, but one leaked value opens all of them, the billing approver and the HR manager included. Set it for the one run in your own shell, never in `backend/.env`. The exception is a public demo copy ([decision 0043](decisions/0043-demo-logins-on-login-screen.md)): with `DEMO_PASSWORD` set in the API too, `GET /api/v1/demo-logins` (no login needed) shows that password and the demo logins on the login screen, and only while the database is `his_dev`. Anyone with the address can then sign in as every listed role. The two-step logins (IT administrator, president) are never listed. `--reset-passwords` with the same password undoes a visitor's password change.
- **Re-authentication outside the admin API.** A billing approval needs only a live session, and so does an HR status change. Verifying a professional registration, a privileged-access approval and revoking a registration do need it. `requireRecentAuth()` exists; which of the others need it is open (for approvals, Open question 4 of the [tariffs spec](decisions/0003-tariffs-and-approvals.md)).
- **Registration expiry takes up to 30 seconds.** Nothing announces an expiry at midnight, so a clinical grant stops counting when each process's cached session check runs out. Verifying, revoking and renaming apply at once.
- **A council revoke leaves a waiting registration alone.** A registration of that profession still waiting for verification is left to the verifier, who must reject it.
- **Waiting registrations from before the name binding** cannot be approved (their signed payload has no name; the engine answers 500). Reject and re-enter them.
- **Stale approval requests.** A request waits until it is rejected or withdrawn; the inbox marks one whose start date has passed. Auto-expiry and notifying approvers need the job runner.
- **Notification for changes made outside the app.** A change by script or SQL sends no `NOTIFY`, so it takes up to 30 seconds per process. Changes through the admin and HR routes notify at once.
- **Web app headers.** The web app's own HTML has no Content-Security-Policy yet; [index.html](../frontend/index.html) sets only a `no-referrer` policy. It belongs where the app is served, which waits on the hosting decision.
- **Hosting-level controls (planned).** Highly available PostgreSQL with tested failover, encrypted volumes and backups, a secret store, a restore drill and a breach runbook. All wait on the hospital's hosting decision. Production must also serve the app over HTTPS, because the `Secure` and `__Host-` cookies work without it only on localhost.

## Nursing handover (slice 21, backend 1)

- **Permissions.** `inpatient.handover.write` (the ward nurse, per ward or ICU unit grant) writes, hands over and accepts the unit's handover and adds addenda. `inpatient.handover.oversee` (the nursing superintendent and the medical superintendent, hospital-wide) reads every unit's handovers and flags, adds addenda and closes a handover with a reason. The kitchen, a doctor, the desk and a cashier hold neither: 403. A nurse of another ward, or a guessed unit, handover, note or admission id, gets 404.
- **Separation of duties.** The nurse who handed a handover over, and any nurse who wrote or rewrote a note of it, cannot accept it (`same_nurse`; `HIS29` in SQL by `ip_handover_guard`, which compares against `submitted_by_staff_id` and every writer in `author_staff_ids`, so overwriting a colleague's note does not hide her). Acceptance is a receipt by the next shift, like receiving a transfer, not a maker-checker approval, so it does not use `platform/approvals`; a double shift is closed by the nursing superintendent with a reason. Concurrent accepts: the handover row is locked FOR UPDATE and its version checked, so exactly one wins; the other gets `handover_already_closed`.
- **Frozen records.** The notes freeze when the handover leaves DRAFT (`ip_handover_note_guard`), their facts are computed by the server at submission (the request cannot carry a score, a missed-dose count or the diet words), and addenda are append-only (no UPDATE or DELETE grant, and the trigger stops the owner). Times and people on every step are stamped by the database.
- **Patient data.** Reading a handover or the unit page writes one `ACCESS` audit event per patient shown (deduplicated per user, patient and 15 minutes). Notes appear on a patient's chart for readers with `inpatient.chart.read` in scope (a doctor of the department), submitted handovers only. No patient data is in a URL or a log: the logs carry ids and codes.
- **Flags** are computed on read from the rows (no job, no stored flag): `NOT_ACCEPTED` from 30 minutes after the shift ends, `NOT_HANDED_OVER` only from the `handover_first_date` setting; both clear when the handover is accepted or closed.

## Diet orders and the kitchen list (slice 21, backend 2)

- **Permissions.** `inpatient.diet.order` is per ward or ICU unit (the ward nurse) or hospital-wide (the dietician); `inpatient.kitchen.list` is hospital-wide (the kitchen, the dietician). The diet has its own visibility rule: ward-care's `careVisible` narrows a hospital-wide grant to the caller's department, which a dietician has none of, so the diet service checks the admission's current bed against the unit grant, or lets a hospital-wide grant see every patient in a bed. A nurse of another ward, a guessed admission id, a doctor of another department reading the diet page, and anyone without the permission get 404 or 403, as for the chart. The dietician does not hold `inpatient.chart.read`: the chart and the handover notes answer 403 (DT11). A doctor reads the diet on the chart (chart.read in scope) but cannot order (DT3).
- **What the kitchen sees.** Initials, bed, unit, the diet in words, the food-allergies text typed for the kitchen, the fluid limit and the instructions. Never the name, UHID, diagnosis or the patient's recorded allergy list; the row carries the admission id and nothing that identifies the patient. No ACCESS event is written for the kitchen list (it identifies no one); the diet page and the dietician's list write one per patient shown (deduplicated per user, patient and 15 minutes).
- **Ordering.** Creating POSTs take an Idempotency-Key. The admission is locked FOR UPDATE (lock order: Idempotency-Key, admission), so concurrent first orders give one; a change names the order it replaces, else `diet_order_changed` (409). Orders are frozen except the supersede move (column grants plus `ip_diet_order_guard`, `HIS29`), and the database repeats who may order and the nil by mouth and range rules.

## OT booking, pre-anaesthetic check and consent (slice 22, backend 1)

- **Who.** `ot.booking.write` and `ot.operation_note.write` belong to doctors and are always for the admission's own department (SQL `ipd_doctor_may`, API `mayBookFor`); a guessed booking id of another department answers 404, never 403. `ot.pac.record` (anaesthetist) is hospital-wide and signs only the check; `ot.case.run` (OT nurse) is per OT unit and may cancel and start a case of its own unit only. `ot.schedule.read` is per unit or hospital-wide; a doctor or head of department who holds it hospital-wide is narrowed to their department.
- **Why booking-based access.** The ward-care scope narrows a hospital-wide reader to their own department, which would give the anaesthetist and OT nurse a 404 on other departments' admissions. The OT screens therefore open a patient through the booking (`GET /ot/bookings/:id`), not through the chart; the chart's OT tab is for the department's doctors.
- **ACCESS rows.** Opening a booking (`recordAccess(tx, "ot_booking", id)`) writes one row per user and booking per 15 minutes.
- **The database backs the API.** A booking, a check and a consent are refused by HIS30 triggers when written by anyone but the right role, a confirmed booking without a fit check and a live consent cannot commit, and nothing is deletable. The check and consent are never edited (a new version, or a void with a reason). Consumables and implants cannot reach a prescription, a medication order or a dispense, in the API (422 `item_not_a_drug`) or in SQL (HIS30).
- **No price travels.** Clinical writes (booking, check, consent) accept no amount; charges for the operation are posted by the case (backend 2 and 3).
- **Cost of the choices.** A reschedule or cancel of a booking from outside the department (for example by the superintendent) is refused; the department's doctor does it. A void-and-redo of a consent is the only correction.

## OT case (slice 22, backend 2)

- **Who runs a case.** Only the OT nurse of the theatre's unit (`ot.case.run`, unit-scoped) checks in, sets times, and closes; the database repeats it (`ot_case_guard`, `ipd_unit_may`). A nurse of another OT unit, a ward nurse, an anaesthetist or a surgeon gets 404 (or 403 without the permission) on a guessed case or booking id. The checklist may also be completed by the booking's own surgeon or an anaesthetist (the surgical team in the room; another doctor of the department is refused, in the API and in `ot_checklist_phase_guard`); the server sets who and when. The anaesthesia record is the anaesthetist's (the booking's surgeon only for LOCAL anaesthesia, and its addenda likewise); the operation note any department doctor with `ot.operation_note.write`.
- **Right patient.** Check-in needs the wristband scan to equal the booking's patient's UHID; another patient's band is 409 `wrong_patient` with the slice 20 words, nothing is written, and there is no override.
- **Back-entry.** A time can be entered at most 2 hours late and never in the future (the API: 2 hours and 2 minutes ahead; the database: 121 minutes back and 3 ahead, the slice 20 slack), never cleared, and in order; the incision needs the completed time-out and leaving the theatre the sign-out.
- **Frozen records.** A signed anaesthesia record, a signed operation note, a completed checklist phase and a closed case never change; only addenda (insert-only, after the signature) are added, also after the close. The database refuses the same changes in raw SQL.
- **Close and money.** The close is refused (409 `case_cannot_close` with the list, and HIS30 in the database) while a phase, a signature or a time is missing. The close posts the procedure, anaesthesia and OT time charges through billing in the same transaction; the server prices them (clinical writes carry no price), a missing tariff becomes a charge exception and never blocks the close, and a second or concurrent close posts nothing twice (case lock, `charge_source_unique`). The OT time quantity is the started 30-minute blocks between in and out of the theatre. The incision time cannot be earlier than the time-out's completion, nor the out time earlier than the sign-out's (422 `in_order`; `ot_case_guard` repeats it), so the record cannot say the skin was cut before the time-out was done. A goods receipt into the OT store is chosen by `storeCode`; `GET /pharmacy/stores` and `GET /pharmacy/receipt-items` (both `pharmacy.receipt.create`) serve the store list and the item search for it.
- **ACCESS rows.** Opening a case (`recordAccess(tx, "ot_case", id)`) writes one row per user and case per 15 minutes.
- **Cost.** The close is one person's act (the OT nurse), not maker-checker: the clinical signatures (surgeon, anaesthetist) are the controls, and the charges can be reversed only through billing's own paths.

## OT items used and the implant register (slice 22, backend 3)

- **Who records.** Only the OT nurse of the case's unit (`ot.case.run`, unit-scoped), checked in the API (404 for another unit) and again in `ot_item_use_guard` (HIS30). Lines are recorded and cancelled only while the case is IN_PROGRESS; after the close the guard refuses any change, in raw SQL too.
- **Prices.** The request carries no price: the charge is made from the batch's MRP, `floor(units * mrp / pack)`, by `charge_guard`, never held for payment, and no discount can be put on it.
- **Stock.** Recording locks the case, then the stock batches in ascending id (one order, no deadlock). The last units used by two cases at once give one winner (the other gets 409 `insufficient_stock`); the ledger refuses a balance below zero. Every line has exactly one movement and one charge, checked at commit.
- **Controlled drugs are refused** (422, and HIS30 in the database): they need register rows that the OT use does not write.
- **Serials.** An implant line needs a serial, unique among standing lines of that item (concurrent same-serial requests give one winner, 409 `serial_already_used`); a cancel frees it.
- **Implant register.** Readers: hospital-wide holders of `ot.schedule.read` (doctors and heads of department narrowed to their own department) and holders of `pharmacy.stock.read`. Unit-scoped nurses get 403. Paged by cursor, 50 rows; it carries no prices. Reading the case writes an ACCESS row (backend 2); the register lists device facts and the patient's UHID and name only to those readers.
- **Search** of the OT store (`POST`, never in a URL) needs `ot.case.run`; a cancel needs no Idempotency-Key because it is guarded by the line's status (a second cancel gives 409 `line_cancelled`).

## Slice 23: the ICU doctor (access)

- **Who.** `icu_doctor` (MEDICAL, registration verified, HIS10) is granted **per ICU-kind unit**. For the admissions whose current bed is in a granted unit it reads the chart, writes round notes, orders tests and medicines, reviews the early-warning score and acknowledges critical values; the database says so through the unit branch of `ipd_doctor_may`. Anything else (a ward patient, another ICU unit's patient, a patient who has been transferred out) is a 404 in the API and false in SQL. No OT, billing, transfer request or hospital-wide read.
- **Mixed grants.** A doctor who also holds `icu_doctor` has the shared permissions both hospital-wide (own department) and per unit. `careVisible`, `admissionVisible` and the Inpatients search now accept either, instead of letting the hospital-wide grant hide the unit's patients.
- **Routes relaxed for a unit grant** (each narrows by itself): `GET /inpatient/rounds` (a unit grant sees the patients in its units' beds; department holders as before), `POST /lab|radiology/critical/:id/acknowledge` (the service and the guard decide, 403 `not_ordering_doctor` otherwise), `GET /pharmacy/items` (reference data, no patient or price), `GET /patients/:id/allergies` (a unit-scoped reader gets only a patient now IN_WARD in one of their units, 404 otherwise).
- **Not opened:** lab and radiology result reads (`GET /lab/visits/...`, `/radiology/visits/...`) stay hospital-wide.

## ICU chart and devices (slice 23)

- Charting needs `inpatient.icu.chart.record` and devices `inpatient.device.record`, both per unit for nurses and the ICU doctor (the admission's current bed decides, a transfer out ends it at once); the department doctor holds `device.record` hospital-wide, narrowed to the department. Anything outside the caller's scope is a 404. The database repeats the rule (HIS31, plus HIS27 for the observation and fluid rows), so a hand-written insert by another login fails.
- No price is accepted anywhere; MAP and the GCS total are never sent and the database refuses a stored value that is not what the inputs give. No DELETE on either table; entering in error keeps the row. Opening the flowsheet or the devices panel writes an ACCESS row for the admission, as the chart does. The device-day report and the board carry no patient data in URLs (ids and dates only).

## ICU board and device days (slice 23)

- **Board** (`GET /inpatient/icu/board`): `inpatient.icu.board.read`, per unit for nurses and ICU doctors, hospital-wide for the superintendents. **A per-unit grant of it counts only on an ICU-kind unit (F5, least privilege):** `shared/src/permissions.js` lists such permissions (`UNIT_KIND_RESTRICTED_PERMISSIONS`), and `buildPermissions` drops a per-unit grant of one when the unit's kind (loaded with the grant in `loadGrants`) is not allowed, or is unknown, so a ward nurse of a plain ward does not hold it in `/auth/me` (the menu hides) and the board answers 403; a hospital-wide grant is unaffected. Only ICU-kind units are listed; a unit id outside the grant (or a ward) is a 404, so ids cannot be probed. It shows patient names, UHIDs and the chart's state, so opening it writes an ACCESS row per patient shown (once per user, patient and 15 minutes), like the chart. Which patients may be opened or charted is decided per row (`youCan`) by the same rules as the routes themselves.
- **Device days and ICU occupancy** (`GET /inpatient/device-days` and `/csv`): `inpatient.device_days.read`, hospital-wide for the superintendents, per unit for an ICU doctor (own units only; another unit is a 404, and "All units" still lists only their own). Numbers only: no patient name, UHID, admission id or free text in the answer or the CSV (a test checks it). The CSV escapes formula-like text and is served `nosniff`, `no-store`.
- **Census device counts** are written only by the census engine and the guard recomputes them (HIS31, see `docs/database.md`); the app role cannot update or delete them, and the owner cannot update them.
- Logs carry the unit id, the month and counts, never a patient.

## ICU probe fixes (slice 23, access)

- **Device episodes in raw SQL.** The guard's "nurse" branch now needs a grant for exactly the admission's current unit; a hospital-wide `inpatient.device.record` (the doctor role) opens a patient only through the doctor branch (own department, or the ICU unit grant). A doctor of another department is refused in SQL as in the API (HIS31).
- **The ICU doctor is granted only for ICU-kind units.** The admin API answers 422 for a ward unit or no unit; the `user_role_icu_doctor_unit` trigger refuses it in SQL. This closes the case where the API's unit-scope checks (which do not look at the unit kind) would have opened a ward's charts.
- **Result reads for a unit-scoped doctor.** The lab results card, a test report, the imaging list and a study report now accept a caller who holds `lab.report.read` / `radiology.report.read` for a unit only, when `ipd_doctor_may` says they are a doctor of the visit's admission (its current bed is in their unit); every other visit is a 404. Hospital-wide holders are unchanged.
- **Entered in error.** `POST /inpatient/observations/:id/entered-in-error` answers 404 for an ICU entry's observation; the ICU tab's action marks the three rows together.

## Planned discharge: advice, summary, clearances (slice 24, access)

- **Scope.** The advice and the summary's draft and sign are a doctor's or head of department's hospital-wide permission narrowed to the admission's department, and the ICU doctor's per unit of the patient's current bed; the nursing clearance is the ward nurse's per unit of the current bed; the pharmacy clearance is hospital-wide. Anything outside the caller's scope is a 404 (the same code for a guessed id and a real one, see `features/discharge/discharge.scope.js`). Reading the Discharge tab (`inpatient.discharge.read`) is department-narrowed for doctors and heads, per unit for nurses, hospital-wide for billing, cashier, the desk, pharmacy and the superintendents.
- **Signing.** Holding `inpatient.discharge.summary.sign` is not enough: only the admission's consultant, or the department's head, signs (403 `summary_signer_only`). The database repeats it (`ipd_may_sign_discharge`, HIS32), so a hand-written UPDATE by a resident, a doctor of another department or the ICU doctor fails. A signed version is frozen by a trigger; an amendment is a new version.
- **Every read of a summary, a print and the Discharge tab writes an ACCESS row** for the admission (`recordAccess`, once per session and 15 minutes). A print is only for a signed version (409 `summary_not_signed`). No patient data is in a URL or a log: the routes carry random UUIDs, the logs only ids and codes (`discharge-advised`, `discharge-summary-signed`, `discharge-clearance-recorded`, ...).
- **Typed text** goes in a strict schema (unknown keys, including the header, the OT cases, the allergies and the signer, are a 422) and is stored as jsonb under size CHECKs; the header, OT cases, offered reports and allergies come from the server and are frozen at signing.
- **Idempotency.** Starting the advice, the first draft, an amendment and each clearance take an `Idempotency-Key`; the guards and the partial unique indexes are the second line (one live advice, one open draft, one live clearance of a kind).

## The inpatient bill, settlement, refund and discharge credit (slice 24, access)

- **Permissions** (all hospital-wide): `billing.ip_bill.read` (cashier, billing executive, billing head, medical superintendent: the bill account, a bill and its print, each of which writes an ACCESS row for the admission since it names the patient and every service of the stay; the account search), `billing.ip_bill.make` (billing executive and head: interim and final bills), `billing.settlement.collect` (cashier, in the cashier's own open session of today), `billing.refund.propose` (billing executive: the existing permission, now also for the deposit left over), `billing.discharge_credit.propose` (billing executive) and `billing.discharge_credit.approve` (billing head and medical superintendent). No role holds both the propose and the approve of one kind.
- **No price, no amount from the client.** A bill is a snapshot of the ledger the server reads; a settlement's amount is the one number a person types, checked at most the amount due in the route and in `receipt_guard`; the refund of the deposit left over and the discharge credit are computed by the server and a body with an amount is a 422.
- **`billing.discharge_credit` approval kind**: read permission `billing.ip_bill.read`, approve permission `billing.discharge_credit.approve`, a re-authentication within five minutes, a second person (the database refuses maker = checker), the approver signs the hash of the final bill id, amount, reason, payer reference and note. `apply` runs in the approver's transaction under the admission lock and refuses (409, the request stays pending) when the bill was made again or is no longer current. A credit of a superseded bill is void. The refund approvals use the existing `billing.refund` kind, one request per deposit receipt, with the same checks plus the bill being the live current one at approval time.
- **Concurrency.** Every writer locks in one order: Idempotency-Key, cashier session (settlement), admission FOR UPDATE, encounter FOR UPDATE, the live final bill FOR UPDATE, the counter last, so two final bills, a settlement against a new bill, and a refund request against a bill made again cannot run together; the partial unique index and the supersede-first design are the database's guard. Numbers are gap free because a refused or replayed try takes none.
- **Idempotency keys** are for one admission: the fingerprint includes the admission id, because the route's path parameters are not part of the body.
- **Logs** carry ids, kinds and codes only (never an amount, a reference or a note).
- **Refund payment and the admission lock.** Paying a refund bound to a final bill takes the admission lock and its encounter before it checks that the bill is live and current (`payRefund`), as the charge writers do; the check without it let a refund be paid while a ward dispense that made the bill not current was in flight (found by the verifier).
- **Probes found**: a trigger variable that hid `OLD` (fixed forward), and the census rule that a day not yet ended cannot be counted, which is why a bill billed through today never meets a first census of a date it covers.

## Gate pass, departure and the Discharges board (slice 24, access)

- **Issue** needs `inpatient.gate_pass.issue` (the cashier, hospital-wide) and refuses with every unmet reason at once (409 `gate_pass_blocked`); the pass belongs to one current final bill. Its print (`GET /inpatient/gate-passes/:id/print`) writes an ACCESS row, is for the cashier or a discharge reader, and a pass that stopped being current answers 409 `bill_not_current`.
- **Departure** ("Patient left", `inpatient.departure.record`) is for a nurse of the unit the patient lies in; the nurse types the number on the printed pass (`gate_pass_mismatch` with a reason: NOT_FOUND, NOT_THIS_ADMISSION, USED, VOID). The database repeats it (`admission_end_guard`, HIS32): a nurse of another unit, or a hospital-wide nursing grant, is refused in raw SQL too. A second departure of the same admission is `admission_not_in_ward`.
- **After the end** nothing on the admission can be written by the ward services (they all need IN_WARD). A nurse of the unit still reads the ended admission by the unit of its last stay, so "Left today" works; nobody else gains access.
- **The Discharges board** (`GET /inpatient/discharges`, `inpatient.discharge.read`): doctors and heads see their department, nurses and the ICU doctor their units, billing, cashier, desk, pharmacy and the superintendents all; it writes ACCESS rows for the patients it shows. Logs carry ids and codes only.
- **Re-admission**: ENDED does not count as a live admission, so a discharged patient can be admitted again; merge treats an ENDED admission as history (two ENDED admissions never clash).

## The other ways a stay ends (slice 25, parts: LAMA, referral out, absconding, returns, review cases)

- Scope as the other inpatient lists: LAMA and referral are recorded by a doctor of the admission's department (or the ICU doctor of the unit); absconding by the nurse of the unit or the nursing superintendent; "Patient left" by the nurse of the unit (`inpatient.departure.record`); the acknowledgement of an absconding by the medical superintendent only. A caller outside the scope gets 404, a caller without the permission 403. The database repeats each rule (HIS33).
- One live end record per admission is a unique index; two ends at once serialise on the admission row, and the loser receives 409 `end_record_exists`. A witness cannot be the recorder; a patient under 18 or unable to sign is represented by a relative.
- The LAMA form and the referral letter are prints: each writes an ACCESS row for the admission. A withdrawn record prints nothing.
- Medicine returns after an end are accepted for 72 hours after a LAMA, referral or absconding, from a nurse of the last ward only; a discharge or a death takes none.
- A review stores the medico-legal flag only; the restricted MLC record is never copied into the quality module.

## Death and the deceased mark (slice 25, backend 2)

- Who may: the death is recorded, the certificate signed or amended, and a correction proposed by a doctor of the admission's department (or the ICU doctor of the unit); relatives informed by the ward nurse or that doctor; the body leaving the ward and its handover by the nurse of the ward (`inpatient.body.release`); the registrar report by the medical records officer (`inpatient.death.registrar`); a death recorded in error is decided only by the medical superintendent through `platform/approvals` (`inpatient.death_void`, re-authentication within 5 minutes, the database refuses maker = checker). Outside the scope 404, without the permission 403. The database repeats each rule (HIS33).
- A medico-legal death is handed only to the police (409 `body_release_mlc`); the flag is read from `ed_case.is_mlc` and never back to false. The review of a death stores the flag only, never the restricted MLC record.
- The certificate print writes an ACCESS row for the admission. ID proof of a relative is only a type and the last 4 characters.
- The deceased mark is set and cleared only by the death events (guarded by a trigger the app role cannot get around); a deceased patient cannot get a new visit, appointment, admission request, admission or emergency registration (API 409 `patient_deceased`, and a BEFORE INSERT trigger).

## Billing after the other ends and the Dues page (slice 25, backend 3)

- The Dues page (`GET /billing/dues`, hospital-wide `billing.dues.read`: billing executive, billing head, cashier) names patients (UHID and name) so billing can follow them up; like the charge exceptions list it is a work list with no per-row access log. Its query is enums and a cursor only: no patient data, and any other key is a 422. The link to the bill shows only to a holder of `billing.ip_bill.read`; the bill read itself still writes its ACCESS row.
- The final bill, settlement, refund request and discharge credit on an admission with a LAMA, death, referral or absconding keep their permissions and the same two-person rules (a refund and a credit are approved through `platform/approvals`, the database refuses maker = checker). Nothing is loosened for a discharge once the gate pass is issued. The database repeats the new rule (`ip_end_billable`).
- After a death a refund is paid to a named person: the payee's name and relation are required (422 `refund_payee_required`, and HIS33 in the database) and are frozen with the refund. They are personal data: the report role cannot read them, logs carry ids and codes only.
- A refund can now draw on settlement receipts. The request is still computed by the server from the ledger (the amount is never typed), split across receipts and capped per receipt and in total by the database (HIS23).

## The Reviews API and the Stay ends page (slice 25, backend 4)

- **Scope of the reviews.** The medical superintendent and the quality team (`quality.review.read` and `.write`, hospital-wide) see and write every case; a head of department sees only its own department's (the department of its staff record; a case of another department is a 404, never a 403). The head of department is recognised on the server by its grants (it holds the discharge-advice permission and cannot approve a death void), never from the token; a user who holds both a head of department's and the quality team's role is narrowed, the safer side. A head of department whose staff record has no department sees nothing. The database guard checks that the writer holds the permission; the department rule is the API's.
- **Opening a case writes an ACCESS row** (`case_review`). The lists name patients (UHID and name) as the other work lists do and have no per-row log. A review carries the medico-legal flag only: it never joins to the restricted MLC record, and the read has no MLC field (tested).
- **A review is frozen once closed** (409 `review_closed`); only an addendum is added, with who and when. A draft and a close are optimistic: the `version` the screen read must still be current (409 `note_version_stale`). A close lists every gap at once (409 `review_not_closable`); closing late is allowed and recorded.
- **An action is marked done only by its owner** (the signed-in staff member must be the action's owner, else 404: no permission code, so no one else can learn the action exists), once, with a note; allowed after the review closed.
- **The Stay ends page** (`inpatient.stay_end.read`) is scoped like the other lists (doctors their department, ICU doctors and ward nurses their units, hospital-wide readers all), a work list without per-row access logs; the MLC mark shown is the death record's flag only.

## Slice 25 probe fixes

- **A head of department reads only its own department's stay ends** (the record, its prints, the admission's end record and the Stay ends page): holding `inpatient.death.void.propose` narrows `inpatient.stay_end.read` to the department, as for the other doctors.
- **A death-void request is read by its maker and the approvers only** (`readPermission` is `inpatient.death.void.approve`): another department's doctor or head no longer reads the patient, UHID, time of death and reason.
- **The Stay ends page writes an ACCESS row** for each admission it lists (once per session, patient and 15 minutes), as the Discharges board does; this corrects the earlier decision that the list wrote none.
- **A death-void approval cannot leave a living patient marked Deceased** after a merge (the mark is cleared on the kept record), and a merge that carries the mark cancels the kept record's future appointments.
- **Check and lock.** `assertNotDeceased` takes a share lock on the patient row, so a booking, visit, ED registration or admission request cannot pass its check while a death is committing and then survive it. Cost: an edit of that patient waits a few milliseconds for such a writer.
- **A refund after a death needs its payee at approval too** (409 `refund_payee_required` from the approval, not only at the request); the approver rejects it and billing requests it again with the relative.
- **New read-only lists** for pickers: `GET /inpatient/stay-end-staff` (a holder of `inpatient.lama.record`, `inpatient.body.release` or `inpatient.abscond.record`) and `GET /quality/review-owners` (`quality.review.write`) return serving staff by name only (staff id and full name).
- **A ward nurse reads the chart of a stay that ended** for the 72-hour return window, only for the unit the patient was last in, to hand over the body and return medicines; every write still needs the admission IN_WARD or the return rule.

## Medical records (slice 26, backend 1)

- **Scope.** `records.chart.read` (hospital-wide only) opens the chart, the discharge tab and the end record of a stay that is ENDED, through the inpatient scope functions (`careRow`, `dischargeRow`, `endRow`); a stay that is not ENDED answers 404 on every chart read, and no write code is reachable from it. The records module never reads the medico-legal register; only yes/no flags cross (`ip_admission_is_mlc`, `ip_admission_mlc_entry_complete`). Lab and radiology report reads stay gated by their own permissions and are not stay-scoped (open item).
- **Close.** `records.chart.close` closes with every completeness item resolved or accepted as missing (with a reason), a coded principal diagnosis and the right causes; the database refuses a close for a stay that is not ENDED, by anyone but the signed-in officer, or without the coding (HIS34, mapped to 409 `record_closed`). A closed record is frozen in the database, not only in the API; the concurrency of a close and a late write is settled by the admission row lock.
- **Records to complete** (`records.deficiency.read`): a doctor or head of department sees the doctor's items of their own department's stays, an ICU doctor those of the units granted, the nursing superintendent the nursing items of all stays; any other holder sees nothing. A work list: it writes no ACCESS rows; opening a chart writes one on `admission`.

## Medical records: reopening, retention and the release of copies (slice 26, backend 2)

- **Reopening is the medical superintendent's decision.** An officer proposes with a reason of 20 characters or more; `records.chart.reopen.approve` (held only by the medical superintendent) decides, with a recent re-authentication; the engine and the database refuse maker = checker; the database refuses CLOSED to REOPENED without that approved decision of the closing the proposal named (HIS34). A stale proposal is refused at decision time (409 `record_not_closed`) and the decision rolls back. Cost: a records officer cannot correct a closed record alone, even for a typing error.
- **Retention changes are never retroactive and never silent.** A rule enters only as the approved content of its proposal, from today or later; closed charts keep the date they were closed with. Nothing is deleted by the system (MR12).
- **Copies are released on a legal basis, approved by a second person.** The requester-to-basis rules, the evidence each basis needs and the ID proof (kind and last 4 characters only, never the full number) are enforced by `createReleaseRequest`, the service and CHECKs. Another officer or the medical superintendent approves; **only the medical superintendent** approves or refuses a request with a medico-legal stay (any of the three sources, checked again at decision time, so a stay flagged after the request still needs the superintendent), a police requisition or a court order: `checkDecider`, `canDecideFor` (the inbox shows the buttons only to who can decide) and `record_release_guard` (it asks the database whether the approver holds the superintendent's permission) all say the same. Cost: the superintendent decides every police and court request. A released, refused or cancelled request is frozen, a release cannot be recorded without an approved request, and when the copies are handed over in person the ID shown must match the request's.
- **No medico-legal detail reaches a release.** Only `medicoLegal: true` is shown on a stay in the patient search, the request, the log and the slip; the restricted record, its notes and the register are never read here.
- **ACCESS rows.** Opening a request and printing a slip write one for `record_release`, and recording a release writes one for each stay released.

### Slice 26 review fixes
- A release request is checked against the patient's family again when it is approved and when it is recorded (service answer 409 `release_state_changed`; database HIS34): a reversed merge cannot release one person's stay to another's requester. The approval's detail then shows `stale: "patient_changed"`.
- The release patient search is a patient lookup: it draws on the per-user patient lookup limit (a first page with no result costs extra) and writes a `record_lookup` event with the ids shown. Opening a release or reopening request at Approvals writes an ACCESS row for the reader.
- The medical records officer reads, for an ENDED stay only and never to write: the diet page, the OT booking and case, and the lab and radiology reads of the stay's visit. A stay still in the ward answers 404 to the officer. The lock on a CLOSED record now includes the OT case records and handover addenda.
- A release is also serialised against a merge reversal in progress (the patient rows of its stays are locked `FOR SHARE` before the family check at approval and at release), so one person's stay cannot be released to another person's requester through that gap. The database guard re-checks the family but does not take the lock itself.
- **Known gap (MR-P2).** The release patient search now uses the patient lookup limit and the `record_lookup` log, but the inpatient admissions search and the billing searches still do not, so the statement in the patient lookups section that every way of finding a patient is bounded and logged is not yet true everywhere.

## Packages and the payer change (slice 27, backend 1)

- **Who.** Billing executive proposes (`billing.payer.change.propose`, `billing.package.change.propose`, `billing.package.attach.propose`); the billing head approves (the matching `.approve`); no role holds both of one pair. Reading: `billing.payer.read` (admission desk, cashier, billing roles), `billing.package.read` (cashier, billing roles, medical superintendent). Proposals carry no price: a package price comes from the approved master, frozen on the admission at attach.
- **Maker-checker.** `billing.payer_change`, `billing.package_change` and `billing.package_attach` go through `platform/approvals`, each with its own lock, re-authentication within 5 minutes, and the payload hash signed by the approver. The database refuses maker = checker. A proposal is re-checked at decision (before the first charge, no package, the package master unchanged) and is refused as stale (`conflict`, 409) when the situation moved.
- **Backstops.** The tables are writable only through their approved proposal (HIS35, mapped to 409 `conflict`); the price list of an admission cannot be changed by SQL, with or without a charge, outside an approved change. Guessed ids answer 404; a user without the read permission gets 403 before any lookup; no policy or patient data appears in a URL or log.

## The insurance case (slice 27, backend 2)

- **Who.** Billing executive works the case (`billing.insurance.write`, and proposes a write-off with `billing.claim.close.propose`); the billing head approves a write-off (`billing.claim.close.approve`, kind `billing.claim_close`, re-authentication within 5 minutes, maker never the approver) and sets claim upload days (`billing.insurance.rules`). Reading cases, the reports and the policy number needs `billing.insurance.read` (hospital-wide). Payer will pay from a case is proposed with `billing.discharge_credit.propose` and approved through `billing.discharge_credit` as before.
- **Personal data.** The policy number is stored in full and shown only with `billing.insurance.read`; the ID proof is its kind and last 4 only (a full number is a 422); neither is ever in a URL or a log (searches are POSTs, logs carry ids and kinds). Opening a case or the pre-authorisation form writes an ACCESS row (`ins_case`).
- **Consent and the records trail.** Documents are sent only with the patient's consent date on the case's eligibility; each sending step writes a `record_release` (origin INSURANCE) in the same transaction, so the records officer's log is complete and a refused step leaves no release. A medico-legal stay needs a release the medical superintendent approved, linked to the step.
- **Money.** Every case write carries the case `version` (409 `conflict` when stale), takes the admission, encounter and case locks in that order, and the database refuses payments, deductions and write-offs above the approved credit. Insurer payments are not receipts and stay outside the day close.
- **Backstops (HIS35, 409 `conflict`).** Direct SQL as `his_app` cannot change a case, an event, an eligibility, a rule or a release except through the guards; there is no DELETE. Tried in `insurance.test.js`.
- **Narrowed after the probes.** A medico-legal stay's pack to a payer carries only the stay documents the medical superintendent approved on the linked release (API 409 `medico_legal_release_required`, database HIS35); an insured admission takes Payer will pay only from its case even after the case is closed; a cancelled admission cancels its case, so no step or document pack is logged for it; an OT item line locks its admission FOR SHARE so a payer change cannot leave its charge on the old list.
- **Narrowed after the verifier.** An insurer's release may name a stay still in the ward only if that stay has an insurance case (API and database); the case's credit is its latest approved credit, so a remade final bill does not lock the payer's payments out.

## Approval limits, concessions and the discount report (slice 28, backend 1)

- **Limits.** A decider's limit is the highest over their live hospital-wide roles that hold the kind's approve permission (unit-scoped grants never count); no limit row means cannot approve. Refused on approve and on reject with 403 `above_approval_limit { limitPaise, amountPaise }`; the approval summary carries `blockedBy: "above_your_limit"` per viewer (the engine's `annotate` now receives the actor). Splitting is closed: a concession counts the admission's other approved concessions, a write-off counts the case's deductions. Backstop HIS36 (409 `conflict`) on the three tables, reading the approving user from the transaction. Changing a limit is itself a second-person approval (`billing.approval_limit_change`, proposed by billing head, approved by the medical superintendent); maker and checker cannot be one.
- **Concessions.** Proposed by the billing executive, never carrying a price list; refused beyond the patient's part; guessed ids answer 404.
- **Report.** `GET /billing/discounts/report` and `.csv` need `billing.discount.read` and write a `security_event` "billing_report_opened" (ids and range only, no patient data). CSV cells are formula-escaped.

## Not billed, the billing settings and the interim job (slice 28, backend 2)

- **Not billed** (`GET /billing/not-billed?from=&to=`, `billing.not_billed.read`: billing executive, billing head, medical superintendent) is hospital-wide, as every billing route (billing has no department scope). The URL carries two dates and nothing else (a patient, an id or any other field is a 422; at most 93 days). The answer names no patient: a row has the source, the date, the service or item and the id of the visit, admission or exception it links to, and the link opens a screen that logs its own access. Opening it writes a `security_event` of kind `billing_report_opened` with `{ report: "not_billed", from, to }` (the range only). The view is `security_invoker` and granted to `his_app` only (not `his_report`).
- **Probe fixes.** The database now also refuses a limit change decided by anyone without `billing.approval_limit.change.approve` (HIS36), so a second billing head or a cashier cannot raise a limit in SQL. Proposing a limit change or an inpatient concession asks for a recent re-authentication (`requireRecentAuth`, after the body is validated). Opening a concession's Review (it names the patient) writes an ACCESS row on the admission, as the inpatient bill does.
- **The billing settings** (`PUT /billing/settings`): the billing head only (`billing.approval_limit.change.propose`), with a recent re-authentication, checked after the body; a stale version is 409. The database checks again (HIS36: the user must hold the permission through a live hospital-wide role, the version moves by one, nothing else changes, no insert or delete, also not for the owner) and the change is audited in full. The medical superintendent and the billing executive read them and cannot change them.
- **The system user's bills.** The interim job acts as the system user (`withJobTx`), makes only an INTERIM bill (a final bill needs readiness and a person), through the executive's code and the same HIS32 guard, so a bill still says what the ledger says. One per admission per day is enforced by a unique index. The bill carries `madeBySystem`, never a person's name for the system bill; the job logs admission ids and codes only, never a name or an amount. A driver error is logged through `errorCodeOf` and never wrapped.
- **NEEDS_REVIEW** is a finished job status (a person should look), not a failure: it is never claimed again and the database refuses to change it (HIS24). Counts on a run are whole numbers under plain names (`safeCounts`), never patient text.

## Stores setup (slice 29, backend 1)

- **Roles.** `store_keeper`, `purchase_officer` and `materials_manager` (designations Store Keeper, Purchase Officer, Materials Manager); the medical superintendent approves non-formulary use and limit changes and holds no purchase limit (none). Approve permissions count only hospital-wide. Indents and counts are unit-scoped permissions: the routes never use `hospitalWide` for them and a unit outside the caller's grants answers 404.
- **Limits.** Purchase and stock adjustment approvals are checked against the decider's limit three ways: the kind's `checkDecider` (approve and reject, 403 `above_approval_limit { limitPaise, amountPaise }`), `canDecideFor` and `annotate` (`blockedBy: "above_your_limit"`) for the screens, and the database (HIS37) on `approval_request` for any path, against the amount recorded when the request was raised; a request with no recorded amount cannot be approved. A limit changes only through an approved `pharmacy.approval_limit_change` (maker: materials manager, approver: medical superintendent, re-authentication within 5 minutes); a change is stale (and only rejectable) when the role's limit was written after the proposal.
- **Non-formulary use.** Asked by the doctor of the current visit or admission, approved by the medical superintendent (second person, recent authentication); valid for that patient and encounter only, to the encounter's end or 30 days. The drug search shows a patient's approved medicines only to the visit's own doctor or a doctor who may order for the admission (anything else 404, so approvals of other patients are never revealed). The request and the list name the patient, so reading them is logged as an access. A request names the patient, so it is opened only by the requesting doctor and the medical superintendent (the kind's read permission is its approve permission).
- **Rate contracts.** Proposed by the purchase officer, approved by the materials manager or the medical superintendent (never the maker); purchase prices come only from here, never from a request. One proposal at a time per vendor and item (a service lock), overlaps refused by the database.
- **Logs** carry ids and codes only: no reason, rate or patient name.

## Purchase orders and receipts against an order (slice 29, backend 2)

- **Prices only from contracts.** The raise request is strict (no rate, pack size, total or status; unknown keys are 422); the service reads the vendor's rate contract on the order date (rows held `FOR SHARE`, so an ending waits) and the database refuses a line whose pack size or rate differs from that contract (HIS38). A receipt never carries a cost either: the batch cost and the line cost are the order line's rate; an MRP below the rate is refused.
- **Raising is asking for approval within a limit.** The decider needs `pharmacy.purchase.approve` hospital-wide and a purchase limit at or above the total: `limitHooks` (`checkDecider` on approve and reject, `canDecideFor`, `annotate`) plus the database's HIS37 on `approval_request`, against the amount recorded in the raising transaction (`recordLimitedAmount`). Cost: the approver re-authenticates (`requiresRecentAuth`), as for the other stores kinds. Approval rechecks every line's contract, the vendor and the items (409 `rate_contract_changed`); a changed order is rejected and raised again.
- **Maker is never checker**: the approvals engine and the approval_request guard refuse it; only the raiser can cancel a waiting order (withdraw), any purchase officer an approved one.
- **Stock moves only by the receipt's own lines.** Accepted packs never exceed what is still due (service pre-check under the order's row lock, the line's CHECK, and the commit-time sum rule); damaged, excess and rejected packs are recorded and never stocked; a batch with 90 days or less of shelf life is rejected by the service and by the database. A receipt into the MAIN store without an order, or into TRANSIT, is refused by the database whatever the caller (HIS38).
- **Ids are random UUIDs; an unknown order is 404 for every role that may read orders**; the routes need hospital-wide `pharmacy.purchase.read`, `.create` or `pharmacy.receipt.create`. Logs carry ids, numbers and codes, never a name, a note or a price. `his_app` has no DELETE on any of the new tables and no UPDATE on a price, total or quantity column.

## Indents, issues, counts and adjustments (slice 29, backend 3, 2026-12-22)

- **Unit scope.** `pharmacy.indent.create`, `.read` and `pharmacy.count.do` follow the caller's grants: a grant for a unit covers that unit's indents, issues and store; a hospital-wide grant covers all. A unit outside the grant, or a document of one, is **404**, never 403, so existence is not revealed (a ward nurse indenting for or acknowledging another ward's issue is 404). The database repeats the rule for indents (`pharmacy_covers_unit`, HIS38). Issuing needs `pharmacy.issue` hospital-wide.
- **Blind counting.** While a count is OPEN the answer carries no system quantity and no difference; the database stamps the system quantity at counting time, not the counter. Submitting needs a reason for each difference.
- **Adjustments are a second person's decision within a limit.** Raised through `platform/approvals` (kind `pharmacy.stock_adjustment`, `requiresRecentAuth` true: the approver re-authenticates; cost: one more prompt). The decider's STOCK_ADJUSTMENT limit is checked on approve and reject, by the inbox mark `above_your_limit`, and by the database (HIS37, the amount recorded when raised). Approval posts ADJUSTMENT movements in ascending batch id; one that would take a balance below zero is refused (409 `stock_changed`; the inbox shows `stock_changed` for such a request). A positive adjustment is refused on a batch the store has no record of (HIS38).
- **No stock without a document.** Every ISSUE, TRANSFER and ADJUSTMENT ledger row is checked by the ledger guard against its document; the application role cannot write one on its own (tested as `his_app`). The in-transit store is never dispensed from, counted, received into, or listed.
- Logs carry ids and numbers only; no patient data is involved.
- **Review fixes (slice 29).** (1) The bounce list and the OT implant register name patients: they need `pharmacy.register.read` (the pharmacist), not `pharmacy.stock.read`, which the stores roles hold. (2) Unit-scoped permissions are never carried by roles that must be granted hospital-wide: the role `unit_stores`, granted per unit, holds `pharmacy.indent.create`, `.read` and `pharmacy.count.do`; the migration removed them from pharmacist, lab technician, radiographer and emergency nurse. A lab technician can no longer raise an indent for, or acknowledge the issue of, another unit. Cost: one more grant per person who indents or counts. (3) The person who issued a transfer cannot receive it (service 403, database HIS38), so one person cannot issue, confirm arrival and declare the transit loss. (4) Blind counting also covers the stock lists: while the caller has an OPEN count of a store, Stock, Near expiry, Expired and Below reorder level answer 409 `count_open` for that store (cost: the counter reads them after the count is submitted or cancelled). (5) A counted figure that a submit named as different is frozen (`revealed_at`, 409 `count_line_frozen`, HIS38): the counter cannot try figures until the difference disappears. Cost: a real typo noticed after the reveal is fixed only by rejecting the adjustment and counting again. (6) One count per store until its adjustment is decided, so a difference is adjusted once.
- **Verifier fixes (slice 29, 2026-12-22).** (7) A **cancelled** count shows no system quantity, as an open one (a counter could cancel to read it, then recount at that figure). (8) A count's adjustment **cannot be withdrawn by its proposer** (409; an approver rejects it): withdrawing and recounting at the system figure closed a shortage with no adjustment. Cost: a typo noticed after submitting needs an approver. (9) While a store is being counted, the adjustment detail shows `onHandNow` to approvers only, and the OT store item search drops `onHand`. (10) The limit checks (`withinLimitFor`, `aboveYourLimitMarks`) fail closed for a request with no order amount: nobody can decide it and it is not marked, so one orphan request can no longer make the Inbox answer 500. **Still open:** the blind count is not blind on screens such as **Issue** for a store keeper who holds `pharmacy.stock.read` (decision 0033, Still open).

## Rosters and staffing norms (slice 30, backend 1)

- **Who keeps what** is decided from LIVE grants by the same SQL functions the HIS39 guards use (`hr_user_keeps_units`, `hr_user_keeps_department`), so the service and the database cannot disagree: the nursing superintendent keeps every unit roster; a head of department keeps the rosters of the department of the head's OWN staff record (not of the grant: the demo's emergency head, granted on one unit only, still keeps his department); nobody else writes. A keeper never gains another scope by holding the permission: a head of department asking for a unit roster, the nursing superintendent for a department roster, another department's head, the HR manager and the medical superintendent (read-only) are all 403 on a write.
- **Who reads:** hospital-wide holders of `hr.roster.read` that also hold attendance, roster-writing or norm powers (HR manager, medical superintendent, the superintendents) read every roster in every status; a keeper reads what they keep; a unit's nurses read the PUBLISHED roster of their own unit only, and a nurse role granted hospital-wide (the OPD nurse) the published rosters of OPD units only. Anything outside a caller's reach, or unknown, is a 404, not a 403 (no probing). Warnings (rest, hours, registration) go only to keepers and the readers of everything. The list route filters in SQL by the same rule.
- **No double booking, whatever races:** every roster write takes the `hr.roster` lock after the idempotency key (so two writers to two rosters serialise and the second is told 409 `double_booked`), and the exclusion constraint across all rosters is the backstop (HIS39 and 23P01 answer 409 `conflict`). Published rosters change only by an amendment with a reason (and its acknowledged shortfalls), an approved leave or an approved swap: the entry guard refuses any other path, including a raw statement.
- **Personal data:** a roster entry, a shortfall, a warning and the Staff this shift card carry names, designations and statuses, never a leave reason (an entry has no reason field at all; `leave_id` is an id only). The roster's changes carry the reason of an amendment, which is operational. `his_report` cannot read notes or leave links. No staff data in a URL: searches and ids are POSTs and random UUIDs.
- **Self-service** (`GET /hr/me/shifts`) takes the staff id from the session; a request that names a person is a 422, a login without a staff record is 403 `no_staff_record`.
- **Norms** can be dated in the past by their keeper (the history is the audit trail: every row is audited and never changed); a backdated norm changes only what a roster shows, not what was acknowledged.

## Attendance (slice 30, backend 2)

- **The punch-file import** reads CSV text from the JSON body (`POST /hr/attendance/imports`). That one path has a 6 MB body limit (everything else stays at 100 kb: `app.js` leaves the path to the route, which reads it only after the login and the permission check); more than 2 MB of text or 20,000 rows is 413 `punch_file_too_large` and nothing is read. Cells are never evaluated: an employee number or a device code is pattern-checked, so a spreadsheet formula (`=`, `+`, `-`, `@`) is a refused row, and a refused row is reported as a line number and a reason code, never its text (so nothing hostile is echoed to the screen or a log). Imports take one lock (`hr.attendance_import`), so two racing imports of one file add each punch once; the database's unique index is the backstop.
- **Manual punches:** by HR for anyone, or by the keeper of a roster for a person on it (a person on no roster they keep is a 404). **Nobody marks their own attendance**: the service answers 403 `own_attendance` and a database guard (HIS39) refuses it for any path. A reason is stored with the punch (seen by readers of attendance marks) and is in no log and no report.
- **Who reads attendance:** HR and the medical superintendent every roster; the nursing superintendent unit rosters; a head of department their own department's; a scope outside reach is a 404. **The Staff this shift card** (`GET /hr/units/:unitId/shift-staff`) is for the unit's nurses (their granted units; a hospital-wide OPD nurse reads OPD units only), the nursing superintendent and attendance readers; a unit outside reach is a 404, and the card carries names, designations and a status word only (never a leave reason).
- **Logs** carry ids and codes only: no employee number, file name, file text, punch time or reason (a test captures the logger through an import and a manual punch).


## Leave and shift swaps (slice 30, backend 3)

- **A leave reason is private to the person, HR (`hr.leave.record`) and the decider (WF16).** The service blanks `reason` and `cancelReason` for everyone else, in lists, the leave screen and the approval review (`describe` redacts it itself, because the review is open to any hospital-wide reader). It is in no roster, attendance row, Staff this shift card (ON_LEAVE is a status word only), approval summary, log line or error message, is not granted to `his_report`, and the audit trail stores field names and hashes, not values (a test searches `audit_event` for a unique reason). The approval summary is `Leave: <name>, <from> to <to>` (no type, no reason) and a swap's is `Shift swap: <proposer> and <partner>, <date> <shift>`.
- **Review fixes (slice 30).** The approvals detail of a leave (`describe`) is open only to the person, HR and the decider (404 to any other approver), the same readers as `GET /hr/leave/:id`; the inbox row (name and dates, not type or reason) still reaches every hospital-wide approver, which is the engine's rule. Attendance scope fails closed: a keeper (anyone holding `hr.roster.write`) reads only what they keep, so a head of department with no department reads nothing instead of everything; `GET /hr/roster-scopes` says per scope whether attendance may be searched (`canReadAttendance`). A hospital-wide nurse role (OPD, emergency) reads the published rosters and the Staff this shift card of OPD and emergency units; the norms are read by keepers and full readers only. Nobody imports their own punches (`OWN_PUNCH`, and the database punch guard for every source). A suspended or moved person no longer counts toward a roster's target, in the service and in the database publish guard. The database cancel rule for leave and the note rule for published shifts now match the service. The demo's emergency head of department also holds a hospital-wide head_of_department grant (the approvals engine counts hospital-wide grants only, so the unit grant alone could not decide leave or swaps for the emergency department; `hr_user_decides_leave` still narrows him to his department).
- **Self-service routes take the person from the session** (`req.auth.staffId`), never from the request; a body naming a staff id is a 422 (strict schemas). A swap is agreed or declined only by the other person (service and `hr_shift_swap_guard`); a guessed or foreign leave, swap or shift id is a 404.
- **Nobody decides their own leave or swap**, in the service (`checkDecider`, 403 `self_change_forbidden`) and in the database (`hr_user_decides_leave`; `hr_shift_swap_guard`). A head of department decides only their own department's leave (the department of their own staff record). The approvals engine's own maker is not checker rule still applies.
- **Cost, inbox quirk:** the approvals engine lists a pending kind to every hospital-wide holder of its approve permission, so every holder of `hr.leave.approve` (the nursing superintendent, heads of department, the HR manager) sees a pending leave's summary (name and dates), with the buttons hidden where `canDecideFor` is false and the decision refused in `checkDecider` and the database. The reason is not in the summary.
- **Hospital-wide only:** the engine accepts an approver only with a hospital-wide grant, so `hr_leave_decider` counts only those. The demo emergency head of department holds a unit grant only and cannot decide until the demo seed gives him a hospital-wide `head_of_department` grant (departure, for the demo-seed builder to resolve; the leave then goes to the HR manager). A leave recorded by the only HR manager for a person whose decider is HR has no possible decider (maker is not checker): a second HR manager or an HR executive records it.
- Every roster, leave and swap write takes the one `hr.roster` advisory lock (the approval kinds use it as their lock name), so two leaves naming one cover, or a swap racing a leave, are decided one after the other and the later one is refused with 409 `cover_unavailable` or `swap_unavailable`.

## Training (slice 31, backend 1)

- **Scope (E1), one definition for training, renewals and exits (`features/training/scope.js`).** HR (hr_manager, hr_executive) and the medical superintendent reach everyone; the nursing superintendent nursing staff only (a staff member whose designation suggests a role with `required_profession = NURSING`); a head of department the staff of their OWN department (the department of the head's staff record), to read, never to manage. The roles are read from LIVE hospital-wide grants in SQL (`hr_user_holds_role_wide`, `hr_user_keeps_units`, `hr_user_keeps_department`), never from the token. A person outside the scope is a 404, like an unknown id, so a guessed id learns nothing. A session page shows a head of department only the attendees of their department and counts the others.
- **Nobody acts on their own record.** Marking one's own attendance, recording one's own certificate and voiding one's own completion are 403 `own_record` in the service and HIS40 in the database (the attendee, completion guards), so a raw statement cannot do it either. The nursing superintendent books, marks and records only for nursing staff (404 for others).
- **Booking cannot overbook:** the service and the attendee guard take the session row lock before counting seats; two people taking the last seat are decided one after the other (409 `session_full`, and HIS40 as the backstop), proved with two database connections.
- **Attendance only in its window** (from the start until 7 x 24 hours after the end, TE4), in the service (409 `attendance_window_closed` with the window) and in the database. A completion is made by the database from the mark, never by a client; a completion is never edited, only voided with a reason (the row is kept). A certificate from outside needs no second person (TE5: training gates no access); its issuer and number are not in any report.
- **Searches over people are POSTs** (`POST /hr/training/people/search`, `/hr/training/due/search`): no name in a URL; a `GET` of the picker is unknown. `GET /hr/me/training` takes the staff id from the session and ignores any other. Ids are random UUIDs; logs carry ids and codes only.
- **Cost:** the seeds and jobs run as the system user, which the training guards do not hold to the clock or to its own record (so the demo can plant a session held yesterday); every person is held to both.

## Renewals (slice 31, backend 2)

- **Alerts are the job's.** Only the system user raises or resolves a renewal alert (HIS40 for anyone else, even an HR manager or the medical superintendent). The job logs counts only (`resolved`, `raised_d60`, `raised_d30`, `raised_d7`, `raised_expired`): no name, employee number or id.
- **Scope** is `features/training/scope.js` (HR and the medical superintendent everyone, the nursing superintendent nursing staff). A head of department holds neither `hr.renewal.read` nor `hr.renewal.acknowledge`: 403. An alert outside the reader's scope answers 404.
- **An expired registration is acknowledged by whoever holds `hr.renewal.acknowledge` (the medical superintendent), never the person it is about:** 403 `own_record` in the service, HIS40 in the database. The acknowledgement carries who, when and a note of at least 10 characters; it is once (two at once: one 200, one 409, decided under a row lock). The note is not in the reporting role's columns.
- **Searches over people are POSTs** (`/hr/renewals/search`, `/hr/renewals/alerts/search`); cursors carry a date, a name and an id and are validated on the way in. Acknowledging is not a creating POST, so it has no Idempotency-Key (a second try is 409).
- **Cost:** a person's name is in a cursor (base64, not encrypted, never in a URL or a log). The clinical access of a person with an expired registration already stops by R10 on the day after `valid_until`; the alert is the report, it changes no access.

## Exits (slice 31, backend 3)

- **Access ends by itself, then the job makes it final.** The login's `access_ends_at` is 00:00 IST of the day after the last working day (the shared rule, repeated in SQL), so a login works at 23:59:59 and is refused at 00:00:00 with no job and with a cached session (the auth cache re-checks the instant against the clock on every request). The job at 00:01 sets the staff record EXITED, moves the token version, revokes every session, refresh token and role grant (so the person stops counting as a decider, keeper or administrator anywhere), and sends NOTIFY. Every change (record, move, withdraw, end now) sends NOTIFY in its own transaction and clears the process's own cache after the commit.
- **Only the job sets EXITED.** The database refuses it for anyone else, even the system user outside the transaction that completed the exit; the staff edit never could. A person who left is never reopened (a new staff record is made, TE12).
- **Nobody acts on their own record.** Recording, moving, withdrawing, ending access for, clearing or reopening one's own exit is 403 `own_record` in the service (before the Idempotency-Key and the re-authentication for recording) and HIS40 in the database, also for the login's access end and the staff record's last working date.
- **Re-authentication within 5 minutes** for recording an exit and for End access now. Changing the date and withdrawing need only the permission (cost: HR can move a date without a fresh password; both are reversible and audited).
- **D3.** Recording an exit, moving the date earlier and End access now are refused (409 `last_admin`) when the person is an IT administrator and no other permanent administrator would still qualify at the instant this access ends, counted under the `platform.admins` lock. If the last administrator leaves anyway (another left in between), the job still ends access (security first), writes a `last_admin_left` security event and ends NEEDS_REVIEW.
- **The exit's note is private.** Only a holder of `hr.exit.manage` who is not the leaver gets `note` and `endedNowReason`; lists, the clearance page, other readers' answers, `his_report`, the approvals inbox and the logs never carry them. A clearance note (DUES_NOTED) holds no amount and is shown to readers of the exit.
- **Clearance never holds back access (TE11).** Items are cleared by a holder of `hr.exit.clear` who holds one of the item's roles hospital-wide (decided from the live grants, never the token), never the leaver. Clearing is allowed after the job has completed the exit (people clear late); a withdrawn exit has no clearance.
- **Cost:** between `access_ends_at` and the job, the staff record still says NOTICE, so an HR screen shows the person as serving notice for up to a minute past midnight; the SQL helpers that decide by grant (`hr_user_holds_permission`, `hr_user_holds_role_wide`) already compare `access_ends_at` with the database clock, so the person is not a decider in that gap. The job waits at most 10 s for a person's locks (`lock_timeout`); a run that cannot lock one fails and the sweeper tries it again.

### Slice 31 fixes
- The department handover of an exit is cleared, and listed on the Clearance page, only by the head of the leaver's own department (service, list and the database guard); other heads neither see nor clear it.
- A login created after an exit is recorded (or after End access now) gets the exit's access end from the database (trigger), so it never outlives the exit while the job has not yet run.
- D3: an IT administrator whose access end is set (an open exit) never counts as the administrator who remains, so two administrators cannot both be recorded as leaving, nor can one be suspended while the other is leaving.
- The nursing superintendent changes the mandatory list only for NURSING job titles (404 otherwise; "everyone" is all-scope only). Courses stay hospital-wide for every holder of `hr.training.manage`, as spec E1 lists; this is a decision still open for the hospital.

## Facilities: roles, the asset register and the machine link (slice 32, backend 1)

- **Permissions are shared; the KIND follows the role.** The facilities manager and the biomedical engineer hold the same `facilities.asset.manage` and `facilities.maintenance.record`; the server decides the kind of asset each may act on from their live, hospital-wide, unexpired role (`facilities_manager` FACILITY, `biomedical_engineer` BIOMEDICAL; a unit-scoped grant of these roles gives nothing here, and any other role holding the permission acts on no kind). Another kind is 403 `forbidden`; the screens read `youCan`, never guess. Cost: one small role query per asset request.
- **Reach.** The facilities manager, the biomedical engineer and the medical superintendent read every asset; anyone else holding `facilities.asset.read` (the radiology desk) reads only assets that are linked to a radiology machine, and any other asset is 404 (not 403), so its existence is not confirmed. Guessed ids are 404 on every asset and contract route.
- **Nobody holds both sides of a rule by role alone.** `facilities.request.sign_off` is held per unit by the nurses and heads (a hospital-wide grant of a head of department covers every unit: a hospital decision, listed in the handover); no facilities role holds it. The separation rules of the requests (nobody signs off work they did or were assigned, HIS41) are in the requests part of this slice.
- **The asset's history cannot be rewritten:** the code and kind have no UPDATE privilege; a retired asset never changes (HIS41); a move keeps its reason in an insert-only table; limit changes keep their history row (HIS41) and every table is audited in full. Serial numbers are unique per make in the database (a raw insert is refused).
- **The machine link** is made only through radiology's exported functions in facilities' own transaction (HIS41 refuses a non-BIOMEDICAL or retired asset, the unique index one machine per asset); retiring an asset unlinks its machine. The vendor picker reads the stores vendor master through the pharmacy module's index.js (names and ids only).
- Logged: ids and codes only (asset id and code, contract id, machine id); never names, places or serial numbers.

### Maintenance requests and their photo (slice 32, backend 2)

- **Self-service takes the staff id from the session.** Raising a request, My requests and the photo need only a login linked to a staff record (403 `no_staff_record` without one); the request schemas refuse a staff id, state, number or price (422). The database repeats it: a request is raised by the signed-in person's staff record.
- **Who sees a request:** its raiser, its assignee, a holder of `facilities.request.read`, or a holder of `facilities.request.sign_off` for its unit (a hospital-wide grant, such as the head of department's, covers every unit: a hospital decision). Anyone else, and a guessed id, gets 404 (not 403), including a technician who has no part in it. Who may act is the shared `actionRefusal` (state first, so a stale screen always hears `request_not_open`): the assignee works it, the raiser or a sign-off holder of the unit signs it off, a manager of the request's kind (the facilities manager for every category but BIOMEDICAL, the biomedical engineer for BIOMEDICAL; live hospital-wide roles) assigns, re-assigns, cancels and closes without sign-off.
- **Nobody signs off work they did or were given.** Service (`sign_off_not_allowed`) and database (HIS41, the actor read from the transaction's user): the assignee and the person who marked it done cannot sign off, reopen (Not fixed) or close without sign-off, and neither can anyone with a WORK_DONE event on it. The raiser is never the assignee (cost: a technician who reports a fault in their own area needs a colleague to fix it). The shared rule (`request.workedByIds`, filled from the WORK_DONE events) and the database agree, so nobody is offered an action the database then refuses. The asset page lists only the requests the caller may read (the radiology desk reads an asset's page, not its requests). Request photos are cleaned strictly: JPEG markers other than those a still picture uses, PNG chunks of the wrong length and anything but picture chunks inside a WebP animation frame refuse the file. Close without sign-off needs MORE than 72 hours after the work was marked done.
- **The photo.** Raw body on its own path (`PUT /facilities/requests/<id>/photo`, up to 2 MB, no compression); the 100 kb JSON limit stays for every other route (`app.js` leaves that one path to the route). The Content-Type header is never trusted: the type comes from the magic bytes, the file is parsed as the container it claims (JPEG segments, PNG chunks with their CRC, WebP chunks) in pure JavaScript, stripped of metadata (JPEG APP1 to APP15 and COM, PNG text, EXIF, time, profile and every non-rendering ancillary chunk, WebP EXIF and XMP with their VP8X flags), cut at the image's end marker (nothing hidden behind it) and refused (415 `photo_not_image`) when it does not parse; over 2 MB is 413 `photo_too_large`. Cost: an ICC profile is dropped (a wide-gamut photo can look slightly flat); no thumbnails, no re-encoding. Stored in PostgreSQL only, in a stamp-audited table whose bytes never reach the audit log or `his_report`. Served only to those who may read the request, with the stored type, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline; filename="request-photo.<ext>"`, `Cache-Control: no-store` and `Content-Security-Policy: default-src 'none'; img-src 'self'; sandbox`. One photo, by the raiser, while the request is NEW. The screen warns: "Do not photograph patients."
- **Limits** are changed by a hospital-wide holder of `facilities.limits.manage` with a reason and the version seen; the history row is written first (HIS41), and a request keeps the limit in force when it was raised.
- Logged: request id, number, action name, byte size of a photo and job counts; never the place, description, notes, names or the bytes.

## Slice 32, backend 3: upkeep and breakdowns (2026-12-23)

- Recording PM or calibration and logging, editing or ending a breakdown need `facilities.maintenance.record` for the asset's kind (facilities manager: FACILITY; biomedical engineer: BIOMEDICAL; the wrong kind is 403, an asset out of reach is 404). Reads need `facilities.asset.read`; the radiology desk reads only assets linked to a machine.
- The database backs the service: no PM, calibration or breakdown on a RETIRED asset (also in raw SQL), no second open breakdown, no edit of a repaired breakdown, and no booking onto an out-of-service machine (HIS19) even from a writer that skips the service.
- The bookings listed on a breakdown carry the booking id, times and study name only, no patient data. Logs carry ids and codes only.
- Creating POSTs (`pm`, `calibrations`, `breakdowns`) take an Idempotency-Key with the asset id in the fingerprint.

## Slice 32 probe fixes (2026-12-23)

- **The asset page shows requests only to those who may read them.** The radiology desk (which reads assets linked to its machines) gets an empty request list on an asset page: each request must pass the same read rule as the request page (raiser, assignee, `facilities.request.read`, or sign-off for its unit); the "last 30 days" figure stays a count only. The screen hides the card without `facilities.request.read` (FC-P1, FC-A5).
- **The shared sign-off rule and the database agree.** Anyone with a WORK_DONE event on the request, in any round, is treated as having done the work: they are not offered Sign off, Not fixed or Close without sign-off, and HIS41 refuses them (FC-P2).
- **The photo cleaner is strict (FC-P3, FC-V4).** It refuses what it cannot account for: JPEG markers other than SOFn, DHT, DAC, SOS, DQT, DRI and a bare JFIF APP0 (length 16, no thumbnail); PNG chunks of the wrong length; a WebP VP8X that is not 10 bytes, an ANIM chunk that is not 6 bytes, and any ANMF sub-chunk other than ALPH, VP8 or VP8L. Cost: a file a tool wrote with extra data is refused and the ICC colour profile is dropped.
- **Query keys never carry typed names.** The "Done by" staff picker's key carries the length of the text and a counter, with `gcTime: 0` (FC-P4).
- **A hospital-wide grant of `facilities.request.sign_off` or `request.read` reaches every unit** (a head of department given the role hospital-wide, the nursing superintendent): a hospital decision (FA21, FA23 in the handover's open decisions, section 11Q), not a defect.

## Slice 33, backend 1: cleaning rounds and the slice's roles (2026-12-23)

- **Roles of the whole slice** (platform seed, docs/decisions/0037-housekeeping-waste-licences.md, E1): the new roles `housekeeping_supervisor`, `waste_incharge` and `admin_head` need no registration, second step or approval; the designations HOUSEKEEPING_SUPERVISOR (also suggested for the existing `housekeeping` role) and ADMIN_HEAD only suggest. `waste_incharge` has no designation: HR or IT grants it to the person the hospital names. The new permissions are `facilities.cleaning.read / .manage / .work / .request`, `facilities.waste.record / .read / .handover`, `facilities.licence.read / .manage` and `facilities.compliance.work`. A grant of `facilities.cleaning.manage` counts only hospital-wide (the routes use `hospitalWide`, and a unit-only grant is ignored when the units a caller sees are worked out); the others follow the grant's units.
- **Nobody inspects a round they did.** The service (`inspect_own_round`, 403, from the shared `roundActionRefusal` with the staff id of the session) and the database (HIS41: the inspector is the signed-in person's staff record and is never `done_by_id`, so a raw statement naming someone else is refused too). The staff id of every action comes from the session, never the request. The cost: a supervisor who cleans a round needs a second supervisor to inspect it.
- **Unit scope.** A round, area or extra request outside the caller's units is 404 (a guessed id says nothing); one the caller sees but may not act on is 403. Lists, the report, the menu counts and the pickers filter by the units the caller's grants cover. A person with only `facilities.cleaning.request` (a nurse) sees the rounds of their own units, so they can follow an extra cleaning.
- **The clock.** Done, inspected, cancelled and missed times are written by the database (`now()`), never taken from the request; a round can be done from 30 minutes before it is due and after its window (Late); MISSED is the job's alone and only for an earlier hospital day (compared with `hospital_today()`).
- Every new table is audited in full, `his_app` has no DELETE and only the columns that move can be updated; the job logs counts only. Searches are POSTs; no area name, unit or person reaches a URL or a log line.

## Slice 33, backend 2: biomedical waste (2026-12-23)

- **Who may do what.** Recording needs `facilities.waste.record` **for the unit** (nurses and housekeeping per unit, the in-charge hospital-wide); a unit outside the caller's is 404, as is an unknown or inactive one. Lists, the waiting rows, the counts and the reports show only the caller's units (the in-charge sees every unit); a guessed entry id is 404. Operators, handovers and the operator weight need `facilities.waste.handover` **held hospital-wide** (a unit-only grant gives nothing); the handover log and a handover (which lists every unit's entries) need `facilities.waste.read` hospital-wide. The menu counts need only a login and are 0 for what the caller may not see.
- **Separation (E7).** Only the person who recorded an entry, or the in-charge, corrects it (`waste_entry_not_yours`, 403), and only before it is handed over (`waste_entry_handed_over`, 409). The staff id of a recording, a voiding and a handover is the session's, never the request's, and the database checks it again (`recorded_by_id`, `voided_by_id`, `handed_over_by_id` must be the signed-in person's staff record). A request that names a staff id, a state, grams or a price is a 422.
- **Nothing changes after the fact.** A voided or handed-over entry never changes, in the service and in the database (his_app has no DELETE and no UPDATE on what was recorded; the guard refuses the rest). A handover and its lines never change except the operator's weight, added once. A handover to an operator whose authorisation ended before the handover date, or to an inactive operator, is refused in the service (`operator_authorisation_ended`, `operator_inactive`) and in the database; the check uses the database's hospital date, so the last day of authorisation is valid. The lines are checked against the entries taken at commit (deferred constraint triggers).
- **The clock.** Recording, voiding and handover times are written by the database (`now()`) and the guard refuses any other; the back-date rule (today, or yesterday until 10:00) is the service's, since the database knows only the day. An entry recorded after a handover started is never part of it (the guard checks `recorded_at <= handed_over_at`).
- **Privacy and logs.** Waste carries no patient data. Logs carry ids, the category, the entry count and the number of entries left out only; the free text of a reason, a vehicle number, a collector's name and an authorisation number never reach a log or a URL (searches are POSTs; the only query strings are two booleans). Every creating POST takes an Idempotency-Key and a repeated key answers the first answer.
- **Open for the hospital:** a wrong unit or date on an entry has no correction route (the correction changes category, bags and weight only).

## Slice 33, backend 3: licences, statutory duties, the calendar and alerts (2026-12-23)

- **Permissions:** every one is held **hospital-wide** (a unit-only grant gives nothing). `facilities.licence.manage` adds and edits licences and duties, names owners, surrenders, makes duties inactive and acts on any of them; `facilities.licence.read` (or manage) reads, searches and opens the calendar and the Expired list; `facilities.compliance.work` lets the **owner** start a renewal, abandon it, record a term and record a duty done on what they own, open it, and see their own alerts and items. Anyone else holding only the work permission acts on a licence they do not own with **403 `not_owner`**, and opens one they neither own nor may read as 404.
- **Owners:** named only when they are on duty (ACTIVE or NOTICE) with a live login holding `facilities.compliance.work` or `facilities.licence.manage` hospital-wide (else 422 `owner_not_allowed`); the database also refuses an EXITED owner (HIS41). The staff id of every action is the session's, never the request's.
- **Surrendered licence:** takes no edit, owner change, renewal or term, in the service and in the database (HIS41); it leaves the Expired list, the alerts that are open and the calendar. Surrender abandons an open renewal first.
- **Two writers at once:** every write locks the licence or duty row `FOR UPDATE`, so two renewals started at once leave one open (the second is `renewal_open`; the partial unique index backs it), a surrender and a term queue, and the answer is read after the wait.
- **Alerts** are screens and menu counts only: nobody is sent anything (FB21). A caller with only the work permission sees only their own alerts, items and counts; the menu count of a reader is every open alert. The licence and duty names appear in alerts and the digest lists but never in a log or a URL (searches are POSTs; the job logs counts only).
- **No upload:** the original of a licence is recorded by where it is filed. **No patient data** and no money in this part.
- **Open for the hospital:** a person who owns something and then leaves (EXITED) keeps it until an admin head names someone else; nothing reassigns it. The `mine` count leaves out the informational flags (no expiry, renewal started).

## Slice 33 hardening (2026-12-23)

- **Waste correction needs the right to record.** A correction records new bags for the entry's unit, so it needs `facilities.waste.record` for that unit (or the in-charge); a hospital-wide `facilities.waste.read` is not enough (403; `youCan.correct` agrees). The database also refuses a void by anyone but the recorder or the in-charge, and a replacement recorded by someone other than the person who voided the original (HIS41).
- **MISSED is the job's alone, in the database too:** the guard accepts DUE to MISSED only from the system user, after the day and the window have passed.
- **The waste handover log and handover page need a hospital-wide `facilities.waste.read`** (they list every unit's entries); a unit-only grant gets 403.

## Slice 34, backend 1: the alert engine (2026-12-23)

- **Every login linked to a staff record sees and acknowledges its own alerts; no permission is needed.** `alerts.read_all` (the medical superintendent and the quality team, hospital-wide) reads every alert and the acknowledgement-times report but **never acknowledges** (403 `not_alert_recipient`); `alerts.settings.manage` (the medical superintendent) changes the acknowledgement times, as new dated versions with a reason. An alert id the caller was not told of and may not read is **404**, on the detail and on acknowledge alike, and the alert is absent from the caller's lists and count.
- **Acknowledging** needs the caller to be a recipient of a level reached so far and still on the staff (ACTIVE or NOTICE); the service checks, and `alert_guard` (HIS42) refuses the same in SQL: the person who signs the acknowledgement is the signed-in user's staff record, and the system user can never acknowledge. A level-1 recipient may still acknowledge after the alert moved up (QG14). Acknowledging stops escalation and does not close the source.
- **An alert shows no patient name in its title.** The patient appears on My alerts and the alert page only, for a recipient or an `alerts.read_all` holder, and opening an alert with a patient writes an ACCESS row for the patient (as opening a chart does). The all-alerts list carries no patient. The RAISED event never names the person whose act raised the alert. Logs carry ids and counts only: the escalation job logs `examined`, `escalated`, `skipped` and `levelsMoved`.
- **Roles that hold the grant are resolved when a level starts**, never read from a token: exited staff, ended logins, revoked or expired grants and a head of department without a current verified registration are left out (a head's grant counts for nothing without one, as at sign-in). Unit-scoped grants cover only an alert of that unit.
- **No DELETE** on any alert table; the timeline and the acknowledgement times are insert-only (HIS42, mapped to 409 in `problem.js`); the escalation job and the settling of a source's alert run as the system user or the closing user and can only move an OPEN alert along the guard's table.

## Slice 34, backend 2: incident reporting (2026-12-23)

- **The reporter is confidential (QG5), in one place.** The view of an incident is built in `incidents.view.js`: the full incident is built from the rows, then cut to the viewer's kinds by the shared `pickIncidentView`. Only a holder of `quality.incident.read` (or `quality.incident.manage`, who acts on the whole incident) gets the reporter's name; an investigator gets "Confidential"; an action owner gets the number, category, unit, status and their own actions; the reporter gets what they wrote, the status and the closure note once CLOSED. The read, every step's answer, the lists, the counts and the timeline all use it; in the timeline any entry written by the reporter shows "Confidential" to everyone but the quality team. An action is never given to the reporter (the owner's name is visible to the investigator) and the reporter is never the investigator.
- **Nothing is told to someone with no part in an incident.** A guessed id, an unknown id and an incident the caller has no part in all answer 404 with the same body, on the read, the notes, the findings, the actions and the action routes; the lists and counts are scoped by their own WHERE clauses (my reports, my investigations, my actions), never filtered after the fact. Routes that need the quality permission answer 403 before the id is looked at (the role, not the id).
- **The UHID typed on the form does not become a patient lookup.** The answer to a report is identical whether the UHID exists, does not exist, or is of the wrong shape, and never carries a patient; the patient is stored and shown only to the quality team and the investigator, with an ACCESS row for the incident when it is shown.
- **The separation rules hold in the database (HIS42, mapped to 409 in `problem.js`),** checked first by the service with specific codes (403 `own_incident`, `not_action_owner`, 409 `actions_open`, `incident_not_open`, 422 `investigator_not_allowed`): the reporter never grades, investigates, records findings on, declines or closes their own report; the investigator never closes it; only the owner marks an action done; a close needs no OPEN action; the reporter's fields never change; the timeline is insert-only.
- **Logs carry ids and codes only:** the incident id, the action id, the step's name and whether a key was replayed; never a description, a name or a UHID. The serious-incident alert is raised in the report's or the grading's own transaction through the alert engine and carries the unit and no patient.

## Slice 34, backend 3: the critical-value alerts (2026-12-23)

- **Titles carry the test or study and the flag, never the patient's name.** The alert links the patient by id only; its readers are the recipients and `alerts.read_all` holders (backend 1's rules).
- **The alert follows the source in the same transaction:** raised with the entry, settled with the entry's close, so no alert outlives a rolled-back entry and no closed entry keeps an open alert. A doctor who closes the entry without being a recipient (an emergency or inpatient covering doctor) settles it too.
- **Escalation reaches the head of the doctor's department, then the medical superintendent,** only through the alert engine's own resolution (live login, current status, verified registration for the head); a department with no head is skipped with a LEVEL_SKIPPED event.

## Slice 34, review fixes (2026-12-23)

- **The reporter stays confidential to an investigator, also through the action owner.** Naming the reporter as an action owner is allowed and answers like naming anyone serving (refusing only the reporter was an oracle, and the database's refusal would have been one too); an action the reporter finishes shows its owner on the timeline like any other. The owner picker (`GET /quality/incident-people`) answers a holder of `quality.incident.manage` or the investigator of an incident being investigated, and gives name, designation and department only.
- **The report form is never a patient lookup, not even for a reporter on the quality team:** the answer to a report is built from the reporter's own view. A step's answer that carries the patient writes an ACCESS row, as opening the incident does.
- **The report role (`his_report`)** cannot tell who reported an incident or raised a serious alert: the audit view leaves out the incident and alert tables and the counter rows of the incident and medico-legal numbers (the counter view leaves out those series), and the alert tables are readable by column without patient, login ids or free text.
- **Alert recipients and levels are written only by the transaction that raises or escalates the alert (HIS42),** and an acknowledgement time only by a holder of `alerts.settings.manage`, so no login can make itself the acknowledger of an alert in SQL.
- **A level that adds nobody new is skipped at once** (the ordering doctor who is the only head of their department): the medical superintendent is told at the first deadline.

## Slice 35, backend 3: complaints and reports (2026-12-23)

- **A complaint is visible only inside the caller's scope, on every path.** A head of department of another department gets 404 on the read, every step and the note (never 403), an empty search, counts that do not include it and a 404 for a report that names its department. The scope is `complaints.scope.js` and is used by the read, the search, the counts, the reports and the alert's open path; a test tries each as a head of another department.
- **Who may act** is checked in the service (`complaintRefusal`, the shared rule) and again by the database guard (HIS43, mapped to 409): a head replies and closes its own department's complaints; reassign, due date and withdraw are `quality.complaint.manage` only (a head gets 403 from the route). A closed or withdrawn complaint is frozen.
- **The patient's identity** (name, UHID, phone) is in a view and a list row only for those who read or handle the complaint; the phone and a contact number only when contact was wanted; a recorder gets no patient back; the comments report has no patient, doctor or visit field. The complaint view writes an ACCESS row when a patient is in it.
- **The alert names no patient** (`patient_id` null, the title is the number and the department) and its open path is the scoped read.
- **The intake job** runs as the system user, logs counts only (no number, name or text) and raises one alert per complaint even when runs race (SKIP LOCKED, the marker event and the engine's one open alert per source).
- **Time in the timeline** is the database's `clock_timestamp()`, so entries written together keep their order.

### Slice 35 probe fixes (feedback and complaints, 2026-12-24)

Migration `20261231230000_feedback_guards_hardening` re-creates the guards from their latest definitions.

- **Paper forms (FC-M1, FC-M2).** The paper form's date is never before the visit's service date (or the date the stay ended) nor more than 30 days back: the shared rule `paperDateProblem(today, receivedOn, serviceDate)` gives `BEFORE_SERVICE` (422 `feedback_date_not_allowed`), and the PAPER branch of `qa_feedback_response_guard` raises HIS43. Because a paper form is allowed only up to 7 days after the service date, the 30-day limit can no longer bind for a paper form; it stays for recorded complaints. The same branch now checks what the link guard checks: a completed OPD visit, or a stay that ended discharged, LAMA or referred, within 7 days.
- **Complaint opening (FC-M3).** `qa_complaint_guard` (INSERT) checks the number is the one the `quality.complaint` counter stands at in the writing transaction (so a number written without taking the counter is refused, and one stray row can no longer block every later complaint of the year), the reply due date is received + 7, and the date received is at most 30 days back. The number is padded to 6 digits only up to 999,999 (the receipt guard's rule), in `his_feedback_submit` too.
- **Timeline (FC-M4).** `qa_complaint_event_guard` refuses a `NOTE_ADDED` entry unless the complaint is OPEN or REPLIED, and an `ALERT_RAISED` entry unless the complaint has an OPEN or ACKNOWLEDGED alert (the intake job's only "already alerted" marker).
- **A slip and a paper form at once (FC-M5).** The link guard (INSERT) and the PAPER branch of the response guard take `pg_advisory_xact_lock(hashtextextended('quality.feedback:<id>', 0))`, the lock the services already take through `lockByName`, before looking at the other table; the lock is re-entrant, so the services' lock order is unchanged. The ONLINE branch does not take it (the link row is already locked there).
- **Recording is not a lookup (FC-P1).** A complaint's view leaves out the patient's registered mobile number when the complaint was recorded by the caller and the caller has no hospital-wide `patients.patient.read`. The name and UHID stay (E5).
- **Built-ins open to PUBLIC (FC-P2).** PostgreSQL lets every role run the advisory-lock functions and the large-object functions, so a broken-into patient server could hold a named lock (`patients.register`, billing, roster...) and freeze staff work, or fill `pg_largeobject`. Only the superuser can take that away, so `npm run db:bootstrap` now revokes `EXECUTE` from PUBLIC on those functions (every argument form of `pg_advisory_*` and `pg_try_advisory_*`, `lo_create`, `lo_creat`, `lo_from_bytea`, `lo_open`, `lowrite`, `lo_put`, `lo_truncate`, `lo_unlink`) and grants them back to `his_owner`, `his_app` and `his_maint`, in `his_dev` and in a base template database `his_base` that the test and e2e databases are copied from instead of `template0` ([scripts/db-restrictions.js](../backend/scripts/db-restrictions.js)). `lo_import` and `lo_export` were never open to PUBLIC and are not granted. **Cost:** one more bootstrap run; a production database needs the same statement run once by its superuser after it is created. Until then the regression tests of this item fail with a message saying so.
- **The patient server's limits (FC-P3, FC-P5, FC-P4).** A client is counted in its own window first and draws on the shared 600-a-minute budget only when within it, so one address cannot lock every patient out. A client is its IPv4 address, or its IPv6 /64 (an IPv4-mapped address is the IPv4 address), so changing the interface id gains nothing. The JSON body limit is 12 kB: 3,000 UTF-16 units (1,000 comment + 2,000 complaint characters) at 3 bytes each in Devanagari is about 9 kB.

## Slice 36, backend: the president, the red flags and the digest (2026-12-24)

- **The president role** (`president`, designation `PRESIDENT`) requires two-step login (`requires_two_factor`) and holds three read permissions: `mis.digest.read`, `mis.redflag.read` and `mis.numbers.read`. The medical superintendent holds those and `mis.redflag.manage` (change a rule, set the audience date); the quality team holds `mis.redflag.read`. Roles are loaded on the server from grants as everywhere else. Rule changes and the audience date also need re-authentication within 5 minutes (`requireRecentAuth`).
- **SHADOW digests are invisible to the president.** The route answers 404 `not_found` (not 403) for a SHADOW digest unless the caller holds `mis.redflag.manage`, and the search lists LIVE digests only, so the president cannot tell a shadow digest exists. The alert `mis.digest` is narrowed to one role at raise time (`raiseAlert`'s `recipientRoles`), so the president is never told of a SHADOW digest.
- **No patient data in a signal.** Items carry a reference, a label, an owner staff id, a date and a link key; `itemsProblem` refuses anything longer or of another shape, and a signal whose output is refused is logged by code, skipped and never written. `platform.alert_unacknowledged` lists the kind of alert and its level, never its title.
- **Frozen means frozen.** Rule versions, frozen numbers, restatements, settings, digests and their flags cannot be updated or deleted by the app role; a guard trigger (SQLSTATE HIS44, 409) is the backstop. The report role may read the frozen numbers and restatements only.
- **Problem extras** `{ min, max, unit }` (`redflag_threshold_out_of_range`) and `{ reason }` (`digest_audience_date_not_allowed`) are sent as top-level problem+json fields; they hold no personal data.

## Slice 37, backend: the monthly MIS (2026-12-24)

- **Permissions.** `mis.kpi.read` (the dictionary), `mis.kpi.propose` (quality team), `mis.kpi.sign` (medical superintendent), `mis.monthly.read` (released packs), `mis.monthly.manage` (medical superintendent: every pack, Release now, the audience, every query), `mis.scorecard.own` (doctors, ICU, emergency and anaesthesia doctors, and heads of department: their own scorecard and queries), `mis.scorecard.department` (a head of department) and `mis.scorecard.all` (medical superintendent, president). Roles come from the seed; permissions are read on the server, never from the token.
- **Visibility is part of the answer.** A pack or scorecard a caller may not see answers 404 `not_found`, not 403, so nobody can tell that a shadow pack, an unreleased pack or a colleague's scorecard exists; a missing permission answers 403. The medical superintendent sees every pack; readers see a LIVE pack only once released; a doctor sees their own scorecard of a LIVE pack from the build and nobody else's; a head of department is narrowed to the department of their own staff record (the department is stored on the scorecard at build, so a later transfer does not move it); `mis.scorecard.all` and `mis.scorecard.department` see released scorecards only. The previous month's figure beside a number is shown only when the previous pack is visible to the caller.
- **Nothing unsigned shows a number.** A KPI without a signed definition at the catalogue's current formula version has no value, no numerator and no denominator in a pack, stored or shown; the same for the president's digest. The database refuses a number without the SIGNED status.
- **Sign and release need a second step.** A definition is proposed by one person and signed by another through the approvals engine (the database raises HIS09 when proposer and signer are the same); signing needs re-authentication within 5 minutes and an `expectedPayloadHash` the approver saw. Release now needs re-authentication, a reason of 5 characters or more and an `Idempotency-Key`; it is a person's act in the audit trail, and the database accepts a release without a person only from the system user. A doctor may not answer their own query (HIS09 in the database and `self_change_forbidden` in the API); queries close at the release.
- **Frozen and system-written.** Every monthly table is insert-only for the app role, and a guard raises HIS44 on any UPDATE or DELETE. Packs, values, scorecards and department figures are written only by the system user, in one transaction. No patient data is in any monthly row, alert, log or URL; a scorecard holds counts of a doctor's work, and searches are POSTs.
- **Cost.** The proposal's payload carries the catalogue's label, unit and source, so a deploy that rewords them while a proposal waits makes that proposal impossible to approve: reject it and propose again. "One waiting proposal per KPI" is enforced by the service under a lock, not by the database.
