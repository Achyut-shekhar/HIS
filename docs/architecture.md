# Architecture

HIS is a modular monolith: one Express API, one React app, one PostgreSQL database, and a `shared` package that both sides import.
This page describes the repository as it stands after Phase 0, its slice A (staff records, logins, roles, two-step login and re-authentication) and slice B (professional registration verified by a second person, which clinical roles need), and two Phase 1 slices (patient registration, and slice 2a: the service catalogue and tariffs with maker-checker), and explains why each part is built the way it is.
Anything marked "(planned)" does not exist in the code yet.

Read alongside: [phase-0-status.md](phase-0-status.md) (what is done and what is next), [decisions/0001-phase-0-foundation.md](decisions/0001-phase-0-foundation.md), [decisions/0002-patient-registration.md](decisions/0002-patient-registration.md), [decisions/0003-tariffs-and-approvals.md](decisions/0003-tariffs-and-approvals.md), [decisions/0004-staff-logins-and-two-step-login.md](decisions/0004-staff-logins-and-two-step-login.md) and [decisions/0005-professional-registration.md](decisions/0005-professional-registration.md) (decisions and their costs).

## 1. Summary

The system has one API process type, one browser app and one database.
Hospital modules (HR, patients, orders) are folders inside the same API, not separate services.
Phase 0 built the foundation: login, sessions, permissions, error handling, audit and a minimal staff record. The first Phase 1 slice added the first module, `patients`: register a patient with a UHID, find, open and correct one. Slice 2a added a platform approvals engine (a second person's decision on any registered kind) and the `billing` module: the service catalogue, price lists, prices that change only through an approved request, and the price resolution slice 3 will call. Phase 0 slice A added the `hr` module (staff records), the platform admin API (logins, sessions, role grants), two-step login (TOTP) for IT administrators, and re-authentication before sensitive admin actions.

**Why a monolith.** Hospital actions often span modules, such as a clinical order that raises a charge (planned, Next item 5 in [phase-0-status.md](phase-0-status.md)). With one database, both writes can run in one `withTx` transaction and commit or fail together.

Separate services would need distributed transactions or compensating steps for every such case. That is a lot of failure handling for a small team to get right.

**What it costs.** Everything ships as one unit, so a crash affects every module. Module boundaries are kept by lint rules (section 4), not by a network between services. Several API processes can still run side by side: revoking a session already reaches every other API process through PostgreSQL `NOTIFY`.

## 2. Components

```mermaid
flowchart LR
  UI["Browser: React app<br/>frontend/"]
  VITE["Vite dev server :5173<br/>development"]
  RP["Reverse proxy<br/>production (planned)"]
  API["Express API :4000<br/>backend/"]
  DB[(PostgreSQL 18)]
  SH["shared/<br/>contracts, codes, dates"]
  WK["Worker with pg-boss<br/>backend/src/worker.js"]

  UI -->|"same origin, /api/v1/*"| VITE
  UI -.->|"same origin, /api/v1/*"| RP
  VITE --> API
  RP -.-> API
  API -->|"Prisma pool (10)<br/>rate-limit counter pool (2)"| DB
  DB -.->|"NOTIFY his_auth<br/>1 LISTEN connection"| API
  SH -.->|imported by| UI
  SH -.->|imported by| API
  WK -->|"his_app pools (4 + 4 + 1)<br/>his_maint pool (2)"| DB

  classDef planned stroke-dasharray: 5 5
  class RP planned
```

| Component | Where | Role |
| --- | --- | --- |
| React app | [frontend/](../frontend/) | Screens. Talks to the API only over HTTP. |
| Vite dev server | [vite.config.js](../frontend/vite.config.js) | Serves the app on port 5173 and forwards `/api` to `http://localhost:4000`. |
| Reverse proxy (planned) | not in the repository | Does the same job in production. Hosting is not decided yet. |
| Express API | [backend/src/](../backend/src/) | Every endpoint lives under `/api/v1`. |
| PostgreSQL 18 | one database per environment (`his_dev`, `his_test`) | All data, plus rules Prisma cannot express: triggers, grants, partitions. |
| `shared` package | [shared/src/](../shared/src/) | Rules both sides must agree on (section 3). |
| Worker | [backend/src/worker.js](../backend/src/worker.js), [platform/jobs/](../backend/src/platform/jobs/) | A second process (`npm run dev:worker`): scheduled jobs with pg-boss and a `job_run` lease per run (section "The background worker" below). |

**Why one origin.** The browser sees the app and the API at one origin: through the Vite proxy in development, and the reverse proxy in production. The API has no CORS setup, so browsers only let a page from that same origin read its responses. Login cookies are also `SameSite=Strict`, and `originCheck` refuses writes from any origin not listed in `APP_ORIGINS`.

<a id="database-connections"></a>**Connection budget.** Each API process opens up to 13 database connections: the Prisma pool (10, `DB_POOL_MAX`), a pool of 2 for the rate-limit counters, and 1 `LISTEN` connection. Prisma cannot `LISTEN`, so [session-cache.js](../backend/src/platform/auth/session-cache.js) holds that connection with plain `pg`.

The counter pool serves the login limits and the patient lookup limits. Its connections show as `his_rate_limit` in `pg_stat_activity`. It has an `error` listener: an idle connection that drops (a database restart) is logged as a warning, and the next call opens a new one, instead of an unhandled `error` event ending the process. Every patient search and registration does two counter updates on this pool, so watch it under load.

## 3. Workspaces

The repository is one npm workspace with three packages.

| Workspace | Package name | Holds | Runs in |
| --- | --- | --- | --- |
| `shared/` | `@his/shared` | zod request schemas, permission codes, error codes, date helpers, money in paise, UHID and patient rules | Browser and Node |
| `backend/` | `@his/backend` | Express API, Prisma schema and migrations, setup scripts, tests | Node 24 |
| `frontend/` | `@his/frontend` | React app | Browser |

```
HIS/
├── package.json             workspaces, root scripts, pinned install rules
├── eslint.config.js         lint rules that encode project rules (section 4)
├── .nvmrc, .npmrc           Node 24; exact versions, engine-strict
├── docs/                    these guides, decisions, phase status
├── shared/
│   └── src/
│       ├── index.js
│       ├── contracts/auth.js    zod schemas for /auth requests
│       ├── contracts/patients.js  zod schemas for /patients requests
│       ├── contracts/billing.js, contracts/approvals.js  zod schemas for /billing and /approvals requests
│       ├── contracts/admin.js, contracts/hr.js  zod schemas for /admin and /hr requests
│       ├── contracts/common.js  text helpers both sets of contracts use
│       ├── money.js             rupees text to integer paise and back
│       ├── billing-limits.js    limits the billing forms and the API share
│       ├── patient-rules.js     registration rules that need "today" or several fields
│       ├── uhid.js, verhoeff.js UHID format and its check digit
│       ├── permissions.js       permission registry
│       ├── problems.js          stable error codes
│       └── dates.js             hospital dates
├── backend/
│   ├── .env.example         variable names; the real .env is git-ignored
│   ├── prisma.config.js
│   ├── prisma/
│   │   ├── schema/          base.prisma, platform.prisma, hr.prisma, patients.prisma, billing.prisma (one file per module)
│   │   └── migrations/      generated SQL plus hand-written SQL
│   ├── scripts/             bootstrap.js, bootstrap-env.js, seed.js, seed-demo.js, check-drift.js
│   ├── src/
│   │   ├── server.js        process entry point (section 6)
│   │   ├── app.js           middleware order (section 5)
│   │   ├── config.js        environment, validated with zod
│   │   ├── logger.js        pino with redaction
│   │   ├── demo-seed.js     what npm run db:seed:demo runs (behind the his_dev guard)
│   │   ├── platform/        admin, approvals, audit, auth, authz, db, http, idempotency, numbering, seed
│   │   └── modules/         index.js (the mounted list), patients/, billing/ and hr/
│   ├── test/                global-setup.js, helpers.js, database, error, log and lint-rule tests
│   └── vitest.config.js
└── frontend/
    ├── index.html
    ├── vite.config.js
    └── src/
        ├── main.jsx         providers
        ├── app/             query-client.js, routes.jsx, router.jsx, AppLayout.jsx, MainNav.jsx, UserMenu.jsx,
        │                    navigation.js, theme.js, approval-kinds.js
        ├── features/        platform/auth, platform/home, platform/approvals, patients, billing, admin
        ├── shared/          api.js, errors.js, keyboard.js, PageHeader.jsx, Money.jsx, rupees.js, when.js,
        │                    Wordmark.jsx, ErrorScreen.jsx, ErrorBoundary.jsx
        ├── test/render.jsx  component-test helper
        └── lint-rules.test.js
```

**Why npm workspaces.** One `npm install` and one lockfile cover all three packages, and `@his/shared` is linked into both apps rather than published. npm was chosen over pnpm because it ships with Node. The decision log records the cost: slower installs, and npm does not catch a package using a dependency it never declared.

**Why a shared package.** Some rules must be identical in the browser and on the server. Writing each one once removes a whole class of "the form said OK but the API said no" bugs.

| Rule | File | Backend use | Frontend use |
| --- | --- | --- | --- |
| Request shapes | [contracts/auth.js](../shared/src/contracts/auth.js), [contracts/patients.js](../shared/src/contracts/patients.js), [contracts/billing.js](../shared/src/contracts/billing.js), [contracts/approvals.js](../shared/src/contracts/approvals.js), [contracts/admin.js](../shared/src/contracts/admin.js), [contracts/hr.js](../shared/src/contracts/hr.js) | `validate()` on `/auth/*`, `/patients/*`, `/billing/*`, `/approvals/*`, `/admin/*` and `/hr/*` | Login, two-step, change-password, patient, billing, staff and login forms check the same schemas |
| Money | [money.js](../shared/src/money.js), [billing-limits.js](../shared/src/billing-limits.js) | Amounts are integer paise; the contracts parse rupees text with it | Price inputs and displays; a test scans billing screens for float arithmetic |
| Patient rules | [patient-rules.js](../shared/src/patient-rules.js) | Registration and edits run them again before saving | The patient forms run them on blur and on submit |
| UHID and its check digit | [uhid.js](../shared/src/uhid.js), [verhoeff.js](../shared/src/verhoeff.js) | Contracts refuse a bad check digit before any lookup; tests cross-check the SQL `his_verhoeff_valid` | Search box and banner format and check UHIDs |
| Permission codes | [permissions.js](../shared/src/permissions.js) | `requirePermission()` throws on an unknown code; `assertSeedRoles` refuses one; grants of a removed code give nothing | Not imported; `can(code)` checks the list from `/auth/me` |
| Error codes | [problems.js](../shared/src/problems.js) | Every error response carries one | `api.js`, `errors.js`, and the query retry rule in `app/query-client.js` |
| Hospital dates | [dates.js](../shared/src/dates.js) | "Today" for patient rules; tests check it agrees with SQL `hospital_date()` | Age and date-of-birth input, age display |

Imports use subpaths: `@his/shared/problems` resolves to `shared/src/problems.js` through the `exports` map in [shared/package.json](../shared/package.json).
Inside the backend, `#platform/*`, `#modules/*`, `#config` and `#test/*` are import aliases from [backend/package.json](../backend/package.json).

## 4. Backend structure

The backend splits into `platform/` (engines every module needs) and `modules/` (hospital work). Platform is built first and never depends on a module.

### platform/

| Folder | What it does | Main files |
| --- | --- | --- |
| [admin/](../backend/src/platform/admin/) | The admin API at `/admin`: logins, their sessions and role grants, and the role and unit lists | `index.js` (`createAdminModule`), `admin.routes.js`, `logins.service.js`, `logins.repo.js`, `grants.service.js`, `access.js` (the last-administrator check, the `platform.admins` lock, the access `NOTIFY`), `one-time-password.js`, `admin.view.js` |
| [approvals/](../backend/src/platform/approvals/) | A second person's decision on any registered kind (maker-checker) | `index.js` (`createApprovals`: `registerKind`, `requestApproval`, `getSummary`, `decide`, `module()`), `approvals.engine.js`, `approvals.policy.js` (`checkKindDef`, `actorFromAuth`), `approvals.routes.js` (`/approvals`) |
| [audit/](../backend/src/platform/audit/) | Logs who saw which record | `access-log.js` (`recordAccess`: an ACCESS row when a record is opened; `recordLookup`: which ids a search or duplicate check showed) |
| [auth/](../backend/src/platform/auth/) | Login and its second step, sessions, access and refresh tokens, CSRF, login limits, per-user limits for modules, two-step login, re-authentication | `index.js` (`createAuth`, whose `userLimiter(opts)` builds a module's limiter on the counter pool), `auth.routes.js`, `auth.service.js`, `auth.repo.js`, `auth.policy.js`, `authenticate.js` (with the enrol gate), `rate-limit.js` (`createLoginLimiter`, `createUserLimiter`), `totp.js`, `mfa.service.js`, `mfa.repo.js`, `recovery-codes.js`, `recent-auth.js` (`requireRecentAuth`) |
| [authz/](../backend/src/platform/authz/) | Permissions from role grants; the route guard | `permissions.js` (`requirePermission(code, { hospitalWide })`, `inScope`) |
| [db/](../backend/src/platform/db/) | Prisma client, transactions, locks, date and money columns | `client.js` (`createPrisma`, `assertUtcSessions`), `tx.js` (`withTx`, `withTxRetry`, `pgCode`), `locks.js` (`lockByName`, `isLockName`), `dates.js` (`toDbDate`, `fromDbDate`), `money.js` (`BIGINT` paise to and from JSON numbers) |
| [http/](../backend/src/platform/http/) | Request plumbing | `problem.js`, `security.js`, `validate.js`, `cookies.js`, `context.js` (`requestContext`: the user, session and request id for `withTx`) |
| [idempotency/](../backend/src/platform/idempotency/) | Safe re-sends of creating requests | `requireIdempotencyKey(scope)` (middleware), `idempotent(tx, idem, fn)`, `fingerprint`, `canonicalJson` |
| [numbering/](../backend/src/platform/numbering/) | Random record numbers | `issueRandomNumber({ digits, isTaken })`: CSPRNG digits, redrawn while a number is taken |
| [seed/](../backend/src/platform/seed/) | Reference data, and demo data for `his_dev` | `platform-seed.js` (roles, departments, designations, the designation-role map, first admin), `demo-guard.js` (`assertDemoDatabase`), `demo-staff.js` (the demo logins, `DEMO_PASSWORD`, and `setDemoPasswords` for the logins the `hr` module's demo seeds add) |

**Guards and helpers added for the patients slice:**
- **`requirePermission(code, { hospitalWide: true })`** passes only when the user holds the permission without a unit limit. Patient routes use it: a patient belongs to the hospital, not to a ward. A grant limited to some units gets 403 `forbidden`, with its own title.
- **`lockByName(tx, name)`** takes a transaction-scoped advisory lock (`pg_advisory_xact_lock` on a hash of the name). It refuses to run outside `withTx`, where the lock would end with the statement. Set `lock_timeout` first in the same transaction, or the wait has no bound. A wait that runs out is 503 `try_again`.
- **`toDbDate` and `fromDbDate`** convert `YYYY-MM-DD` strings to and from Prisma's `Date` for `@db.Date` columns. Neither shifts the day; `fromDbDate` throws on a `Date` that is not UTC midnight.
- **`createUserLimiter`** counts per user id (never a typed value) and runs on the same counter pool as login.

**The approvals engine (slice 2a).** A module that needs a second person's decision registers a kind on the engine it is given: a name, a title, an approve and a read permission, a named lock, a transaction budget, and the functions `payload`, `describe`, `annotate` and `apply`. Its maker service calls `requestApproval(tx, { kind, subjectId, summary })` inside its own `withTx`, which stores a PENDING `approval_request` with the payload's SHA-256. `decide()` approves, rejects or withdraws:
- it refuses the requester (403 `approval_own_request`), and the database refuses maker = checker too (CHECK `approval_request_maker_checker`, comparing the decider and the requester that triggers stamp from the `app.user_id` the app sets);
- the approver sends the hash their screen showed (`expectedPayloadHash`); another hash is 409 `approval_payload_changed`;
- it takes the kind's named lock and the request row with a 3 s `lock_timeout`, requires PENDING (409 `approval_already_decided`), and runs `apply` in the same transaction, so a failed apply rolls the decision back;
- only hospital-wide grants count (`actorFromAuth`): an approval has no unit.

The registered kinds today are `billing.tariff_change` and `billing.catalogue_change`. [decisions/0003-tariffs-and-approvals.md](decisions/0003-tariffs-and-approvals.md) has the reasons.

**Auth, in brief.** Login issues a 10-minute signed access token and a rotating refresh token, both in httpOnly cookies. Every authenticated request also checks the session row on the server, cached for up to 30 s and cleared across processes by `NOTIFY`. Permissions are loaded on the server with the session, never read from the token. [security.md](security.md) covers the design, and [configuration.md](configuration.md#why-two-token-secrets) the signing keys and secrets.

**Two-step login and re-authentication (slice A).** A user with two-step login gets a 5-minute login challenge after the password instead of a session; `POST /auth/login/verify` takes a TOTP or recovery code and creates the session. `authenticate()` has a second gate after the forced password change: a user whose role requires two-step login and who has not set it up can only reach the routes that finish it. `requireRecentAuth()` is a route guard placed after `requirePermission`: it refuses a sensitive action unless the session proved who is at the keyboard in the last 5 minutes. [security.md](security.md#two-step-login) has the details.

**The admin API (slice A).** [platform/admin/](../backend/src/platform/admin/) is a platform folder that mounts like a module (`createAdminModule()`, at `/admin`), as approvals does. It manages logins and grants, which are platform tables, so it lives in `platform/` and imports no module. Every change to someone's access goes through one pipeline (`changeLogin` in `logins.service.js`): refuse your own login, lock `platform.admins` when the change could remove an administrator, lock the row, act, write a security event, and `NOTIFY` in the same transaction ([security.md](security.md#staff-logins-and-roles-who-may-change-access)).

**Database, in brief.** Every write to a stamped or audited table runs inside `withTx(prisma, ctx, fn)`, which records the acting user so database triggers stamp and audit the row. A write to such a table outside `withTx` fails in the database. Two tables have no triggers and are written directly: `security_event` (the security log) and `rate_limit` (login and lookup counters).

The app's database role cannot `DELETE` from any table except `rate_limit`, and Prisma's `delete` and `deleteMany` are blocked in code with a clearer message. [database.md](database.md) covers roles, migrations, audit and the drift check.

### modules/

[modules/index.js](../backend/src/modules/index.js) lists the hospital modules the API mounts, in order. Today there are three: [patients/](../backend/src/modules/patients/), to register a patient, find, open and correct one ([decisions/0002-patient-registration.md](decisions/0002-patient-registration.md)); [billing/](../backend/src/modules/billing/), the catalogue, price lists, prices and their changes ([decisions/0003-tariffs-and-approvals.md](decisions/0003-tariffs-and-approvals.md)); and [hr/](../backend/src/modules/hr/), staff records, designations, departments and professional registrations ([decisions/0004-staff-logins-and-two-step-login.md](decisions/0004-staff-logins-and-two-step-login.md), [decisions/0005-professional-registration.md](decisions/0005-professional-registration.md)).

**Module order and the frozen registry.** `createModules()` builds one approvals engine, passes it to `createBillingModule({ approvals })`, which registers `billing.tariff_change` and then `billing.catalogue_change`, and returns `[patients, billing, hr, admin, approvals.module()]`. The approvals module comes last because `module()` freezes the registry: a kind registered after it throws, so no kind can appear while the app runs. Each call builds a fresh engine, so every test context has its own registry.

The patients module's layout is the pattern for later modules:

```
backend/src/modules/patients/
├── index.js                     the module's public API; other code imports only this
├── patients.router.js           authenticate, then the feature routers in a fixed order
├── patients.limits.js           LOOKUP_LIMITS (per-user lookup limits) and their check
├── merge-rules.js               PATIENT_MERGE_RULES: every column that points at a patient
├── features/
│   ├── registration/            POST /patients
│   ├── search/                  POST /patients/search
│   ├── demographics/            GET /patients/:id, PATCH /patients/:id
│   └── duplicate-check/         the scorer and its labelled-pairs quality test (no routes)
│       each feature has the files it needs of: <feature>.routes.js, .service.js, .repo.js, .policy.js, .test.js
├── internal/                    module-private code: lookup-limit.js, patient-view.js, birth-window.js
└── seed/                        synthetic.js (synthetic people for tests and fixtures), demo-patients.js
```

| File kind | Holds |
| --- | --- |
| `<feature>.routes.js` | Express router: `requirePermission`, `validate`, then the service. Middleware is ordered so each step refuses before the next costs anything. |
| `<feature>.service.js` | Business rules; writes and patient reads inside `withTx` |
| `<feature>.repo.js` | Prisma and SQL queries. Other features may not import it (lint rule below). |
| `<feature>.policy.js` | Plain functions: no database, "today" passed in |

Each module also gets its own `prisma/schema/<module>.prisma` file.

The billing module follows the same layout:

```
backend/src/modules/billing/
├── index.js                     createBillingModule({ approvals }), resolvePrices, resolvePrice, BILLING_LIMITS, seedDemoBilling
├── billing.router.js            authenticate, then the feature routers
├── billing.limits.js            server-side limits (the shared ones come from shared/src/billing-limits.js)
├── features/
│   ├── price-lists/             GET /billing/price-lists
│   ├── catalogue/               GET /billing/services, /billing/services/:id, /billing/departments
│   ├── tariffs/                 GET /billing/services/:id/tariffs, /billing/price-lists/:id/tariffs
│   ├── tariff-changes/          POST /billing/tariff-changes/check and /billing/tariff-changes; the billing.tariff_change kind
│   ├── catalogue-changes/       POST /billing/catalogue-changes/check and /billing/catalogue-changes; the billing.catalogue_change kind
│   └── pricing/                 resolvePrices (no routes; slice 3 calls it)
├── internal/                    doctors.js (who may have a doctor-specific price), keys.js
└── seed/                        synthetic-services.js, demo-billing.js
```

The hr module is smaller, with the same layout:

```
backend/src/modules/hr/
├── index.js                     createHrModule()
├── hr.router.js                 authenticate, then the feature routers
└── features/
    ├── designations/            GET /hr/designations (with each one's suggested roles), GET /hr/departments
    └── staff/                   GET /hr/staff, /hr/staff/:id, POST /hr/staff, PATCH /hr/staff/:id
```

A staff record shows its login only to a caller who may read logins. A status change takes the same last-administrator check and sends the same `NOTIFY` as the admin API: `staff.service.js` imports `assertNotLastAdmin`, `lockAdmins` and `notifyUserAccess` from `#platform/admin/index.js`, since a module may import platform but never the reverse ([security.md](security.md#staff-logins-and-roles-who-may-change-access)).

A module plugs in as `{ path, router(deps) }`, where `deps` is `{ auth, prisma, config, logger, now }`. `now` is the clock for "today" (tests inject one). `createApp` in [app.js](../backend/src/app.js) mounts each one under `/api/v1` and refuses a malformed path, a module without a router, or two routers on one path. [server.js](../backend/src/server.js) passes `modules` from `modules/index.js`. In tests, `defaultModules()` in [test/helpers.js](../backend/test/helpers.js) returns `createModules()`, a fresh module list with its own limiter state, and the test app adds a "probe" module of test-only routes.

### Import rules

[eslint.config.js](../eslint.config.js) turns layout rules into lint errors, so review does not have to catch them.

| Rule | Applies to | Blocked imports or code | Why |
| --- | --- | --- | --- |
| platform never imports a module | `backend/src/platform/**` | `#modules` and anything under it, `**/modules/**` | Dependencies point one way. A change inside one module must not be able to break login or errors for all modules. |
| Reach another module only through its `index.js` | `backend/src/modules/**` | `#modules/<name>/` followed by anything but `index.js` | `index.js` is the module's contract. Its insides can change without breaking other modules. |
| A feature calls another feature's service, never its repository | `backend/src/modules/**` | `../<feature>/<feature>.repo.js`, and the same file through `../../features/` | The service holds the rules (locks, checks, logging). A repo call from outside would skip them. |
| shared imports neither side | `shared/**` | `**/backend/**`, `**/frontend/**`, any `#` alias, `@prisma/*`, `express`, `react`, `pg` | It runs in the browser and on the server, so it can depend on neither. |
| The frontend reaches the backend only over HTTP | `frontend/**` | `**/backend/**`, `@prisma/*`, `pg` | Server code and database drivers must never end up in the browser bundle. The API stays the only way in. |
| Server calls only through query hooks | `frontend/**`, except `*.queries.js`, `AuthProvider.jsx` and `api.js` | importing `api` from `shared/api.js` (`ApiError` is allowed) | Server data then lives in one place, the in-memory TanStack Query cache, which is emptied when a session ends. |
| Nothing stored in the browser | `frontend/**` (not test files) | `localStorage`, `sessionStorage`, `indexedDB` (also through `window.`; the first two through `globalThis.`), `@tanstack/*persist*` | Ward PCs are shared. Whatever one user leaves behind, the next user could read. |
| Nothing about a patient in browser history | `frontend/**` (not test files) | `history.pushState`, `history.replaceState`, `window.history` | Navigation goes through React Router, and URLs carry only random ids. |
| No injected HTML | `frontend/**` | `dangerouslySetInnerHTML` | It is the usual route for cross-site scripting (XSS). Render text instead. |

**The rules are tested.** [backend/test/lint-rules.test.js](../backend/test/lint-rules.test.js) and [frontend/src/lint-rules.test.js](../frontend/src/lint-rules.test.js) run the real `eslint.config.js` through the ESLint API on good and bad imports, so a rule that silently stops matching fails `npm test`. That has happened: before the patients slice, the `#modules/...` and `#platform/...` patterns were written as `group` patterns. Those use gitignore syntax, where a leading `#` makes a comment, so they matched nothing. They are now `regex` patterns.

One limit is worth knowing. The module rules match paths, not a dependency graph. A relative import that climbs into another module's folders (`../../other-module/...`) is not caught. The config notes that `eslint-plugin-boundaries` will replace these patterns when a second hospital module lands. Billing is that second module, but the plugin is not in yet: it would be a new npm dependency, which slice 2a did not add (planned).

## 5. Request lifecycle

The order of middleware is fixed in [app.js](../backend/src/app.js) and matters for security.

```mermaid
flowchart TD
  IN([Request]) --> RID["requestId<br/>new UUID, X-Request-Id"]
  RID --> LOG["pino-http<br/>one log line per request"]
  LOG --> HDR["securityHeaders<br/>helmet"]
  HDR --> Q{"path under /api/v1?"}
  Q -- no --> NF1["404 problem"]
  Q -- yes --> NS["noStore"]
  NS --> BODY["express.json<br/>limit 100 kB"]
  BODY --> ORI["originCheck<br/>writes only"]
  ORI --> CSRF["CSRF guard<br/>writes only"]
  CSRF --> RT["routes<br/>/health, /auth, modules"]
  RT -- no match --> NF2["404 problem"]
  RT --> OUT([Response])
  BODY & ORI & CSRF & RT -. throws .-> EH["errorHandler<br/>problem+json"]
```

| # | Step | What it does | Why it sits here |
| --- | --- | --- | --- |
| 1 | `requestId` ([security.js](../backend/src/platform/http/security.js)) | Random UUID in `res.locals.requestId` and the `X-Request-Id` header | First, so every log line and every error body carry the same id. |
| 2 | `pino-http` | Logs method, path and status: `error` for 5xx, `warn` for 429, else `info`. The query string is dropped, in case anything typed ever lands there. | Before anything can refuse a request, so refused requests are logged too. |
| 3 | `securityHeaders` | helmet: CSP `default-src 'none'`, `frame-ancestors 'none'`, same-origin resource policy, no referrer | Before routing, so 404s and error responses get the headers as well. |
| 4 | `noStore` | `Cache-Control: no-store` and `Pragma: no-cache` on `/api/v1` | Patient data must never sit in a browser or proxy cache on a shared PC. |
| 5 | `express.json` | Parses JSON bodies up to 100 kB | Before the routes, so handlers get a parsed body; a larger body is refused with 413. |
| 6 | `originCheck` | Writes only: refuses any `Sec-Fetch-Site` other than `same-origin` or `none` (so `same-site` too), an `Origin` not in `APP_ORIGINS`, and `Origin: null` | A second CSRF layer, using headers browsers set. It runs before any handler, so a forged write never starts. |
| 7 | CSRF guard ([csrf.js](../backend/src/platform/auth/csrf.js)) | Writes only: the `X-CSRF-Token` header must match the one CSRF cookie and carry a valid signature | Covers every write, login included. Requests without browser headers (scripts, tests) still need the token. |
| 8 | Routes | `GET /health`, `/auth`, then module routers | Only requests that passed every check reach code that reads or writes data. |
| 9 | `notFoundHandler` ([problem.js](../backend/src/platform/http/problem.js)) | A `not_found` problem | Inside `/api/v1` and again at app level, so unknown paths also get problem+json. |
| 10 | `errorHandler` | Classifies, logs and answers (section 7) | Last: Express 5 forwards thrown errors and rejected async handlers here by itself. |

`GET /api/v1/health` runs `SELECT 1`, for load balancers and monitoring. It answers `{"status":"ok"}`, or 503 with `{"status":"unavailable"}` when the database is unreachable. That 503 is plain JSON, not problem+json.
The HTTP server also limits each request to 60 s (`requestTimeout`) and the headers to 20 s (`headersTimeout`).

## 6. Server process lifecycle

[server.js](../backend/src/server.js) fails fast at start-up, shuts down cleanly on a signal, and exits after a crash.

```mermaid
flowchart TD
  A["loadConfig()<br/>validate the environment"] -->|ok| B["SELECT 1<br/>database reachable?"]
  B -->|ok| C["assertUtcSessions()<br/>sessions in UTC?"]
  C -->|ok| D["createAuth(), startListener()<br/>LISTEN his_auth, not awaited"]
  D --> E["createApp()<br/>listen on PORT"]
  A & B & C -->|fails| X["log the reason, exit 1"]
  E -->|port taken| X
```

1. **Config.** [config.js](../backend/src/config.js) validates the environment with zod. On failure it names the bad fields, never their values, and exits.
2. **Database reachable.** `SELECT 1` through Prisma. On failure the log asks whether PostgreSQL is running and `DATABASE_URL` is right.
3. **UTC sessions.** `assertUtcSessions` in [client.js](../backend/src/platform/db/client.js) refuses to start unless connections run in UTC (section 9).
4. **Auth listener.** `createAuth` builds the auth services, then `startListener()` opens the `LISTEN` connection. Start-up does not wait for it; it logs once ready. If the connection drops, the session cache is cleared and it reconnects with backoff (up to 30 s).
5. **Listen.** The app listens on `PORT` (default 4000). A taken port is a fatal error with a hint.
6. **Graceful shutdown.** On `SIGINT` or `SIGTERM` it stops accepting connections, closes the listener and the login-counter pool, then disconnects Prisma. If that takes over 10 s, it exits anyway.
7. **Crash.** An unhandled rejection or uncaught exception is logged as fatal, followed by the same shutdown with exit code 1.

**Why fail fast.** A missing secret or a database in the wrong time zone would otherwise surface on the first login, or silently store wrong times. Exiting at once, with a plain reason in the log, makes the fault obvious.

A crashed process exits because a fresh one is safer than one in an unknown state. What restarts it depends on hosting, which is not decided yet.

### The patient feedback server (slice 35, E3)

A third process, [backend/src/patient-server.js](../backend/src/patient-server.js) with its code in [backend/src/patient/](../backend/src/patient/) (`npm run dev:patient`, port 4200), is the **only** thing a patient reaches: the feedback page (`frontend/patient`, its own Vite build on 5175) calls `/papi/v1/health`, `/papi/v1/feedback/open` and `/papi/v1/feedback/submit`. It is cut off from the staff API on purpose.

- **No import path to the staff API.** `backend/src/patient/**` and the entry file import nothing from `platform/`, `modules/`, `config.js`, `logger.js` or `app.js` (ESLint, proved in `test/lint-rules.test.js`); nothing else imports it either. It shares only `@his/shared` (pure rules, schemas, problem codes), and has its own config, pool, limits, problem handler and logger.
- **Its own environment.** [config.js](../backend/src/patient/config.js) reads its own keys and deletes every other variable (see [configuration.md](configuration.md#the-patient-feedback-server-slice-35)).
- **Its own database login, `his_patient`.** It owns nothing and reads no table. It may `EXECUTE` exactly two `SECURITY DEFINER` functions: `his_feedback_open(bytea)` and `his_feedback_submit(bytea, jsonb)`, which find the link by the **SHA-256 of its token** (hashed in [db.js](../backend/src/patient/db.js) before any call: the token never reaches the database, a log or any store), and write as a fixed system user. A `HIS43` refusal becomes 404 `feedback_link_not_found`, 409 `feedback_already_answered`, 409 `feedback_link_expired` or 422. Tests prove the login reads no table and may call no other definer function.
- **The surface.** The token travels in the POST body only (never a URL, header or cookie). No cookie is set or read. Strict CSP (`default-src 'none'`), `Cache-Control: no-store`, no `X-Powered-By`, a 12 kB JSON limit (413; sized for 3000 Devanagari characters at 3 bytes each), an `Origin` check on every POST (required, against `PATIENT_ORIGINS`), in-memory limits per client and overall ([limits.js](../backend/src/patient/limits.js)), problem+json errors. The log line carries the request id, method, route **pattern**, status and duration, never a body, query, token, header value or address.
- **Shutdown and start.** Config (fatal on a bad value), a `SELECT` as `his_patient` with a UTC check (fatal), listen. `SIGINT`/`SIGTERM` close the pool; a crash exits for the process manager to restart.

### The background worker

The worker (slice 17, decision record 0021) is a second process beside the API, started and restarted by the same process manager: `npm run dev:worker` in development, `npm run start:worker` in production. It shares the API's `.env` and code but listens on no port.

- **What runs.** Each module exports its jobs from its `index.js` as `jobs: [{ name, cron, tz, handler, firstDate? }]` next to `path` and `router`; the platform adds its own (the three purges, the monthly audit-partition job, the hourly sweeper). [registry.js](../backend/src/platform/jobs/registry.js) checks each against the catalogue in `shared/src/census-rules.js` (`JOB_NAMES`, `JOB_CATALOGUE`: label, key kind, deadline). `worker.js` imports `modules/index.js`, never a feature file, and the platform never imports a module (lint).
- **pg-boss is the clock, `job_run` is the record.** The worker starts pg-boss (pinned exactly, 12.43.0) with `migrate: false` and `createSchema: false`: its schema is built by a migration as `his_owner` and `his_app` has no DDL ([database.md](database.md#the-background-worker-tables-rules-in-sql)). Every job is a queue with a cron schedule in `Asia/Kolkata`, `retryLimit: 0` and an expiry of an hour (far longer than any run). When pg-boss fires a job the runner computes the run key from the clock ([keys.js](../backend/src/platform/jobs/keys.js): the census is for yesterday's hospital date, other daily jobs for today, a monthly job for the month, a frequent job for its minute), **claims the `job_run` row as a lease**, runs the handler with a heartbeat every 30 seconds and records SUCCEEDED, FAILED (with a SQLSTATE or problem code, never a message) or SKIPPED. Two workers, a late fire or a catch-up cannot run one key at once, and a SUCCEEDED key is never run again (the database refuses to change it).
- **The handler's `run`.** `run.runKey`, `run.date`, `run.triggeredBy` (`SCHEDULER`, `SWEEPER` or `START`), `run.prisma`, `run.withTx(fn)` (a system-user transaction for one chunk: [with-job-tx.js](../backend/src/platform/jobs/with-job-tx.js), 60 s, retried on serialization, deadlock and unique races, so the callback must be idempotent), `run.checkpoint()` (extends the lease, throws `JobLeaseLost` if another worker took the run over: call it between chunks), `run.now()`, `run.logger`. A job works in chunks, each in its own short transaction, never one long one. It returns counts (whole numbers under plain names) or throws `JobSkip(code)`.
- **The sweeper** (hourly at :20, and once when the worker starts) catches up: for the census every date from the first date to yesterday (at most 31 days back) with no SUCCEEDED run, oldest first, each as of its own instant; for the other daily jobs and the monthly one, today's or this month's key once its deadline has passed (the monthly one at once at start). It then checks every job with the shared overdue rule and logs each overdue key once per process at error level. **Nobody is notified**: the alert engine (slice 34) raises no alert for an overdue or failed run, and it has only the portal channel (no SMS or e-mail). The Background jobs screen (`GET /platform/jobs`, permission `platform.jobs.read`) shows it red. A worker that has never run shows no red for a frequent job (the API cannot know when the worker should have started).
- **Housekeeping runs as `his_maint`** through a small `pg` pool (`MAINT_DATABASE_URL`, [maint.js](../backend/src/platform/jobs/maint.js)); without the URL the worker starts, logs one warning and records those four jobs SKIPPED (shown as such, and as overdue after their deadline). Run `npm run db:bootstrap` and restart the worker.
- **Settings** the API and the worker must agree on are in the database (`app_setting`: `census_first_date`, `handover_first_date`, `round_due_time`, `refresh_token_retention_days`), not in the environment. The worker's own tuning is in `config.js` (`WORKER_*_POOL_MAX`, `JOB_LEASE_SEC`, `JOB_HEARTBEAT_SEC`, `JOB_EXPIRE_SEC`, `PURGE_BATCH_SIZE`, `WORKER_STOP_SEC`; the heartbeat must fit three times in the lease).
- **Start-up and shutdown** mirror the API's: config, database reachable, UTC sessions (all fatal on failure), pg-boss, one sweep. On `SIGINT`/`SIGTERM` pg-boss stops gracefully (up to `WORKER_STOP_SEC`), the maintenance pool and Prisma close. A crash exits so the process manager restarts a clean process; a run in progress then lapses its lease and is taken over by the next worker's sweep.
- **Logs** carry the job name, run key, counts, attempt and error code only; a Prisma error is reduced by `errorForLog`; a driver error is never wrapped.
- **Connection budget.** One worker process opens up to 11 connections: its Prisma pool as `his_app` (4, `WORKER_DB_POOL_MAX`), pg-boss's pool (4, `WORKER_BOSS_POOL_MAX`) plus 1 `LISTEN`/`NOTIFY`, and the `his_maint` pool (2, `WORKER_MAINT_POOL_MAX`, only with `MAINT_DATABASE_URL`). Run one worker; a second (a restart overlapping the first) is safe, only wasteful, because of the leases.

## 7. Error handling

Every API error leaves as RFC 9457 `application/problem+json` with a stable `code`; the health check's 503 (section 5) is the one exception. The web app turns every failure, including ones the API never saw, into one `ApiError` shape.

```mermaid
flowchart LR
  T["throw HttpProblem<br/>or any error"] --> C["classifyError()"]
  C --> P["sendProblem()<br/>problem+json"]
  P --> A["api() builds ApiError<br/>status, code, requestId"]
  N["network drop, timeout,<br/>proxy error page"] --> A
  A --> D["describeError()"]
  D --> U["ErrorScreen,<br/>form message"]
```

### On the server

Code throws `HttpProblem(status, code, title, extra, { headers })` for expected cases, usually through the `problems` helpers in [problem.js](../backend/src/platform/http/problem.js): `unauthorized` (401), `forbidden` (403), `notFound` (404), `conflict` (409), `validation` (422, with an `errors` list) and `rateLimited` (429, with `retryAfterSec` and a `Retry-After` header). Headers are checked when the problem is created, so a malformed one fails where the bug is.

The patients routes add their own codes from [problems.js](../shared/src/problems.js):

| Status | `code` | When |
| --- | --- | --- |
| 400 | `idempotency_key_required` | A creating POST without a UUID v4 `Idempotency-Key` |
| 422 | `idempotency_key_reused` | The same key with a different body (`resourceId` included when the key created something) |
| 409 | `duplicate_review_required` | Registration found possible duplicates (`candidates`); the clerk reviews them and resubmits with the same key |
| 409 | `identifier_in_use` | Another patient holds the same active old hospital number. Cannot be overridden. |
| 429 | `rate_limited` | Too many patient lookups (`retryAfterSec`) |

The billing and approvals routes add these (none is retryable as is):

| Status | `code` | When |
| --- | --- | --- |
| 422 | `tariff_lines_invalid`, `catalogue_lines_invalid` | A proposed change has lines to fix (`errors`, one per line) |
| 409 | `tariff_change_stale`, `catalogue_change_stale` | At approval, prices or the catalogue moved since the proposal (`lines`) |
| 409 | `effective_date_passed` | At approval, the change's start date has passed; reject or withdraw it |
| 409 | `tariff_overlap` | Two prices for one key and day (the exclusion constraint) |
| 409 | `doctor_not_eligible` | At approval, a doctor-specific line's doctor no longer qualifies (`lines` with the reason) |
| 409 | `approval_already_decided` | The request was decided already (`status`, `decidedAt`, `decidedByYou`) |
| 409 | `approval_payload_changed` | The request is not the one on the approver's screen; reload |
| 403 | `approval_own_request` | A second person must decide |

The auth, admin and HR routes of slice A add these:

| Status | `code` | When |
| --- | --- | --- |
| 403 | `reauth_required` | A sensitive action, and the session has not proved who is at the keyboard in the last 5 minutes; the screen asks and retries once |
| 403 | `mfa_enrolment_required` | A role the user holds needs two-step login, which is not set up yet |
| 401 | `mfa_code_invalid` | A wrong or reused TOTP or recovery code; never ends the session |
| 401 | `login_challenge_expired` | The login second step timed out, was used, or failed 5 times |
| 403 | `self_change_forbidden` | An admin action on your own login, or HR editing their own staff record |
| 403 | `not_a_staff_login` | An admin action on a SYSTEM, SERVICE or DEVICE user |
| 409 | `last_admin` | The change would leave no active hospital-wide IT administrator |
| 409 | `separation_of_duties` | The grant would give one person both HR's and IT's managing duties |
| 409 | `staff_has_login`, `staff_not_active` | A login for a staff member who has one, or who is not ACTIVE or NOTICE |
| 409 | `grant_exists` | The user already holds that role for that unit, or hospital-wide |

Anything else is mapped by `classifyError`, so database errors need no handling in routes:

| Thrown | Status | `code` |
| --- | --- | --- |
| `HttpProblem` | its own | its own |
| Body over 100 kB | 413 | `payload_too_large` |
| Unreadable request (bad JSON, bad encoding) | 400 (or 415) | `bad_request` |
| Database unreachable: Prisma P1001, P1002, P1008, P1017, P2024; SQLSTATE class 08, 57P01–57P03, 53300, 53400; Node `ECONNREFUSED` and similar | 503, `Retry-After: 5` | `service_unavailable` |
| Serialization failure `40001` or deadlock `40P01`, after `withTxRetry` | 503, `Retry-After: 1` | `try_again` |
| Lock wait ran out `55P03` (`lock_timeout`, on a row or a `lockByName` lock) | 503, `Retry-After: 1` | `try_again` |
| Transaction timed out (Prisma P2028) | 503, `Retry-After: 2` | `try_again` |
| Record not found (Prisma P2025) | 404 | `not_found` |
| Unique violation `23505` | 409, with `fields` when known | `duplicate` |
| Foreign key `23503` or exclusion `23P01` | 409 | `conflict` |
| CHECK `23514` or NOT NULL `23502` | 422 | `rule_violated` |
| Bad value format `22P02`, `22007`, `22008`, `22003` | 400 | `bad_request` |
| Anything else, including the platform's own SQLSTATEs `HIS01` (write without a user), `HIS02` (`his_record_access` refused), `HIS03` (idempotency outcome written twice), `HIS04` (approval state machine refused a write), `HIS05` (a tariff write no approved change backs), `HIS06` (a service, price-list or catalogue-line write no approved change backs), `HIS07` (a grant to the acting user), `HIS08` (a grant, recovery code or login challenge changed against its rules), `HIS09` (a grant mixing HR and IT duties), `HIS10` (a clinical role without a current verified registration), `HIS11` (an OPD visit changed against its rules), `HIS12` (a charge, charge exception, cashier session, receipt or allocation against its rules), `HIS13` (a gap-free counter moved other than by one), and `TotpSecretError` (a stored two-step secret that cannot be opened) | 500 | `internal` |

A response body looks like this (a failed password change):

```json
{
  "type": "about:blank",
  "status": 422,
  "code": "validation_failed",
  "title": "Some fields need attention",
  "requestId": "<uuid>",
  "errors": [{ "field": "newPassword", "message": "Use at least 12 characters" }]
}
```

SQL, stack traces and Prisma messages never reach the client. In logs, `errorForLog` keeps only the type, codes, model name, unique-key field names and stack frames of Prisma errors. Prisma messages can contain query values, which may be patient data. It recognises them by the name `PrismaClient*`, so code never wraps a driver error in another error: the wrapper would be logged whole. The exclusion error `23P01` is an example: its detail holds the conflicting rows' values.

The logger in [logger.js](../backend/src/logger.js) also redacts cookies, the CSRF header, password fields and the two-step and one-time-password fields (`secret`, `otpauthUri`, `recoveryCodes`, `oneTimePassword` and others, at any depth). Patient data stays out of logs by design rather than by redaction: searches and edits are POST and PATCH bodies, which are never logged, and URLs carry only random ids. [backend/test/logs.test.js](../backend/test/logs.test.js) captures every line the production logger settings write during searches, registrations, duplicates, opens and edits (including a failed edit), and fails if any typed name, folded name, mobile, UHID, date of birth, old number or address appears. `createLogger(config, destination)` takes the destination for that test. The same test plants unique billing values (a service name, amounts, a note per approval action) and fails if any reaches a log line; billing and approvals lines may carry only ids, counts, flags, the two kind names and the action. It also runs two-step set-up, logins with codes, recovery codes, re-authentication, login creation and password resets, and fails if a secret, code, challenge token or one-time password reaches a log line or a security event.

### In the browser

[api.js](../frontend/src/shared/api.js) never lets a bare `TypeError` escape. Every failure becomes an `ApiError` with `status`, `code`, `reason`, `errors` and `requestId`:

| Failure | `code` |
| --- | --- |
| problem+json from the API | the API's `code` |
| Network drop, or no answer in 30 s | `network_error` (status 0) |
| Non-JSON 502, 503 or 504 (a proxy page) | `service_unavailable` |
| Any other non-JSON error | `bad_response` |

[errors.js](../frontend/src/shared/errors.js) turns an error into words. `describeError` gives a message, and the `requestId` as a reference for IT only on server faults. `fieldErrors` maps a 422 to per-field messages, and `sessionEndedMessage` explains a logout using the problem's `reason`.

[ErrorScreen.jsx](../frontend/src/shared/ErrorScreen.jsx) is the full-page error with "Try again" and "Reload". [ErrorBoundary.jsx](../frontend/src/shared/ErrorBoundary.jsx) has two catchers: `AppErrorBoundary` for crashes outside the router, and `RouteError` as the router's `errorElement`. `AppErrorBoundary` logs only the error name and component stack, never data.

**Why stable codes instead of messages.** Screens branch on `code`, so titles can be reworded or translated without breaking logic. The lists that decide behaviour live in `shared` too: `RETRYABLE` (try again later) and `REFRESHABLE` (refresh, then retry); today only the web app uses them. Both sides read codes from the one `PROBLEM` list, not from two copies that could drift apart.

## 8. Frontend architecture

The app is React 19 with Mantine components, TanStack Query for server data, and React Router.

[main.jsx](../frontend/src/main.jsx) nests the providers in this order: `MantineProvider`, `AppErrorBoundary`, `QueryClientProvider`, `AuthProvider`, `RouterProvider`.
The query client is built by `createQueryClient()` in [app/query-client.js](../frontend/src/app/query-client.js), which the component tests also use, so they run with the real defaults:

- Queries retry up to 3 times, and only for `RETRYABLE` codes, with a doubling delay capped at 8 s. A 403 or 422 will not change by asking again.
- Mutations never retry by themselves. Repeating a write is the user's decision.
- Mutations use `networkMode: "always"`. A write is sent when the user asks, or fails at once with `network_error`. It is never paused while the browser thinks it is offline and then sent later on its own.
- Unused data stays in memory for 5 minutes (`gcTime`, `CACHE_GC_MS`). There is no persister: nothing reaches browser storage (a lint rule, section 4).
- Queries refetch when the window regains focus.

| Piece | File | Job |
| --- | --- | --- |
| Routes | [routes.jsx](../frontend/src/app/routes.jsx), mounted by [router.jsx](../frontend/src/app/router.jsx) | `/login` and `/login/verify` are public. `RequireAuth` guards `/change-password`, `/account/two-step`, `/account/security` and everything inside `AppLayout`; unknown paths go to `/`. Component tests mount the same table in a memory router. |
| Layout | [AppLayout.jsx](../frontend/src/app/AppLayout.jsx), [MainNav.jsx](../frontend/src/app/MainNav.jsx), [UserMenu.jsx](../frontend/src/app/UserMenu.jsx) | Header: the GEIMS HIS wordmark (a link to Home), the patient search box (Alt+S) and the user menu (the user's role names, and units, from `/auth/me`; My requests; Security; change password; log out; log out on every computer). `AppLayout` also holds the re-authentication dialog (`ReauthProvider`). Left navbar: Home, then each module's places, grouped; it folds behind a menu button on narrow screens. A forced password change shows only the header around its form, and the menu without My requests or Change password. |
| Places | [navigation.js](../frontend/src/app/navigation.js) | Every place the navbar, the home tiles and the user menu link to, and who sees each: only the grant its route checks, so nothing is offered that would answer "no access". |
| Home | [HomePage.jsx](../frontend/src/features/platform/home/HomePage.jsx) | The user's tasks as tiles in plain words, with the inbox and waiting-request counts. |
| Page header | [PageHeader.jsx](../frontend/src/shared/PageHeader.jsx) | Breadcrumbs from Home, the title and the screen's main action. |
| Theme | [theme.js](../frontend/src/app/theme.js) | The hospital's crimson and green, Inter, and the status palettes (below). |
| Auth state | [AuthProvider.jsx](../frontend/src/features/platform/auth/AuthProvider.jsx) | Asks `/auth/me` (fresh for 60 s). A 401 means logged out; any other failure shows as an error, not as a logout. |
| Route guard | [RequireAuth.jsx](../frontend/src/features/platform/auth/RequireAuth.jsx) | Spinner while loading, "Cannot check your login" on error, redirect to `/login`, forced password change first, then the enrol gate: a user who must set up two-step login (from `/auth/me`, or after a 403 `mfa_enrolment_required`) goes to `/account/two-step` and nowhere else. |
| Login second step | [LoginVerifyPage.jsx](../frontend/src/features/platform/auth/LoginVerifyPage.jsx) | `/login/verify`, reached only from the password step (router state; otherwise back to `/login`): a TOTP code, or a recovery code. A wrong code stays on the page; an expired challenge goes back to the password. |
| Two-step set-up | [TwoStepSetupPage.jsx](../frontend/src/features/platform/auth/TwoStepSetupPage.jsx) | `/account/two-step`, lazily loaded: the QR code (`qrcode.react`, only in this chunk) and the secret as text, the first code, then the recovery codes shown once. |
| Security page | [SecurityPage.jsx](../frontend/src/features/platform/auth/SecurityPage.jsx) | `/account/security`: whether two-step login is on, recovery codes left, a new set, and set-up for users not required to have it (both behind re-authentication). |
| Re-authentication | [ReauthProvider.jsx](../frontend/src/features/platform/auth/ReauthProvider.jsx), [reauth.js](../frontend/src/features/platform/auth/reauth.js) | `withReauth(send, confirmIdentity)`: on 403 `reauth_required` it opens the password (and code) dialog, then sends the same request once more with the same `Idempotency-Key`. Cancel leaves the action undone. |
| Permission guard | [RequirePermission.jsx](../frontend/src/features/platform/auth/RequirePermission.jsx) | `<RequirePermission code hospitalWide>` shows "You do not have access to this screen" unless `can(code, { hospitalWide })` from `/auth/me` allows it. It only hides screens; the API checks the same permission on every request. |
| Fetch wrapper | [api.js](../frontend/src/shared/api.js) | The only way screens call the API (below). |

When a session ends, `AuthProvider` clears the entire query cache, so nothing from the old session stays in memory. Logging out ends the session in this browser even when the server cannot be reached. Clearing the cache also removes the `/auth/me` query that `AuthProvider` watches, so it bumps a counter in its own state to re-render. Before that fix, a plain logout left the old user's screen showing.

### The `api()` wrapper

| Feature | How | Why |
| --- | --- | --- |
| Cookies only | `credentials: "same-origin"`; no `Authorization` header | Tokens live in httpOnly cookies, out of JavaScript's reach. |
| CSRF header | Every non-GET sends `X-CSRF-Token`, read from the `__Host-his_csrf` cookie or fetched from `GET /auth/csrf` | The server's double-submit check (section 5, step 7). |
| CSRF re-bind | On `403 csrf_failed`, fetch a fresh token and retry once. Logout always fetches a fresh token first. | A rejected token means nothing ran on the server, so one retry is safe even for a write. |
| Refresh | On `401 auth_required` or `token_expired`, refresh, then retry the request once | The access token lives 10 minutes; the user should not notice. |
| One refresh at a time | One shared promise per tab, and the Web Locks API (`his-auth-refresh`) across tabs | Refresh tokens rotate with reuse detection, so tabs must not race each other. |
| Timeout | 30 s via `AbortSignal.timeout` | Becomes `network_error` with a "took too long" message. |
| Session ended | A 401 that a refresh cannot fix calls the handler `AuthProvider` registered | The login screen can say why: idle, expired, access ended, and so on. |
| Passive polling | `passive: true` sends `X-HIS-Passive: 1` | Polling must not keep an idle session alive. |
| Wrong answers | A 401 `invalid_credentials` or `mfa_code_invalid` (in the re-authentication dialog) never ends the session, and `/auth/login/verify` never triggers a refresh | A typo must not log the user out. |
| Enrol gate | A 403 `mfa_enrolment_required` calls the handler `AuthProvider` registered (`onEnrolmentRequired`), which sends the user to the set-up page | A role granted during the session can demand two-step login at once. |
| Idempotency key | Sent as `Idempotency-Key` when given, and again on the CSRF and refresh retries | Registration needs one. The key belongs to one registration attempt (`registration/attempt.js`): it stays the same through retries and the duplicate review, so the server creates the patient at most once. |

```mermaid
sequenceDiagram
  participant S as Screen
  participant W as api()
  participant A as Express API
  S->>W: api("/things")
  W->>A: GET /api/v1/things
  A-->>W: 401 token_expired
  W->>W: refreshOnce() inside Web Lock
  W->>A: POST /api/v1/auth/refresh + X-CSRF-Token
  A-->>W: 200, new cookies
  W->>A: GET /api/v1/things (retry once)
  A-->>W: 200 JSON
  W-->>S: data
```

**Why no tokens in JavaScript.** The access and refresh cookies are `httpOnly`, so a script injected through an XSS bug cannot read and steal them. Only the CSRF cookie is readable, because the app must echo it in a header. The cost is that cookie logins need CSRF defences, which is why the origin check and the CSRF guard exist.

**Feature folders.** Screens are grouped as `src/features/<module>/<feature>/`. Today there are `platform/auth` (login, change password, provider, guards), `platform/home` (one page), `platform/approvals` (the inbox, my requests and the request page), `patients` (search, registration, the patient page and its edit screen), `billing` (the catalogue, a service's prices, the price-change and catalogue-change forms, and each kind's review screen) and `admin` (the staff list, a staff page, new and edit staff, the create-login dialog, the logins list, a login's page with its actions, and the grant dialog). Each exposes its public parts through an `index.js`.

**Secrets on the screen.** A one-time password, a TOTP secret and recovery codes come only from a mutation's result, with `gcTime: 0` (`FORGET_AT_ONCE`), so they never stay in the query cache; the dialog that shows a one-time password closes only through its Done button. Actions on your own login are hidden, as the API refuses them.

**Approval screens know no kind.** [app/approval-kinds.js](../frontend/src/app/approval-kinds.js) composes the kinds: each brings its title, its approve and propose permissions, the proposer's home screen, the query keys a decision affects, its line-code words and a lazy review component. `features/platform/approvals` imports nothing from billing. The request page never refetches on its own (`staleTime: Infinity`), so the payload hash it sends with an approval is the one the approver saw. A change form's submit stays disabled until a clean check, and any edit clears it.

**The frame's rules.**
- **The header search writes nothing outside memory.** Text typed in the header's box reaches the search screen through the query cache (`patientKeys.searchHandoff`, `useSearchHandoff` in [patients.queries.js](../frontend/src/features/patients/patients.queries.js)), never the URL, `history.state` or browser storage. The screen takes it once; an unclaimed handoff is dropped after `CACHE_GC_MS`, and with the whole cache at logout.
- **Breadcrumbs carry fixed words and ids only.** `PageHeader` throws on a parent link that `isCrumbPath` refuses: anything but `/`, fixed path words and UUIDs, or with a query or fragment. A name, note or amount cannot reach an address through a breadcrumb.
- **The look is Graphic Era's, as the university's AttendX app** (changed 2026-12-21 from the hospital site's crimson and green): navy `#1c1f58` is the primary colour (buttons, links, headings), the sidebar is navy with the current place as a gold `#fbc02d` pill, the header is white with the logo and the wordmark, screens sit on a pale canvas `#f8fafc`, success is emerald, and the font is Manrope. The frame's own colours are `SHELL` in [theme.js](../frontend/src/app/theme.js), given to [shell.module.css](../frontend/src/app/shell.module.css) as CSS variables (`--his-*`). Gold is never text: it is 1.8:1 on white.
- **Contrast: every text and background pair is at least 4.5:1** (WCAG AA). [theme.js](../frontend/src/app/theme.js) darkens the text shades of Mantine's red, orange, yellow and gray, and secondary text (`dimmed` and placeholders) is `#5c6573` (AttendX's grey is 3.8:1 on the light navy tint), instead of Mantine's. A yellow badge is light, never outline. [theme.test.js](../frontend/src/app/theme.test.js) resolves each pair through Mantine's own resolvers, checks the frame's sidebar, pill and avatar colours, and scans the screens' source for every `color=`, `c=` and `variant=` (following a file's status maps), so a new pair below 4.5:1 fails, and so does a value the scan cannot read.
- **Three font and icon packages:** `@tabler/icons-react` 3.58.0 (icons), `@fontsource-variable/manrope` 5.3.2 (the screens' font) and `@fontsource-variable/inter` 5.3.2 (printed slips and reports, `slip.css` and `lab.css`). The app serves both fonts itself, never from a font CDN, and a browser downloads a font only when something uses it.

**Patient screens and server data.** [features/patients/](../frontend/src/features/patients/) follows these rules:
- **Hooks own server calls.** Every server call is a TanStack Query hook in [patients.queries.js](../frontend/src/features/patients/patients.queries.js), and every query key is in [patients.keys.js](../frontend/src/features/patients/patients.keys.js). Keys hold fixed words and patient ids only, never typed text.
- **Search is a mutation.** It is a POST, so names and phone numbers stay out of URLs. The last search is kept under a query key so the screen can show it again on return. It is set to null when a new search starts, so a failed search never shows the old list.
- **Saves.** A registration or edit puts the returned record in the cache and marks the last search stale. The search screen then says its results are from before the last change.
- **Routes.** Patient routes are lazy-loaded and sit inside `RequirePermission` guards: read for all of them, plus register or update, each hospital-wide, matching what the API needs.
- **Forms.** They turn off browser autocomplete and spell-check, so the browser does not keep patient values. After a server 422, focus moves to the first invalid field in an effect that runs once the send has ended (`focusAfterSend` / `focusAfterSave`). The fields are disabled while sending, so focusing in `onError` did nothing.

## 9. Time and dates

Database sessions run in UTC, and the hospital's local date is always computed explicitly, never taken from a session time zone.

Prisma 7's Postgres adapter assumes UTC sessions. On a server defaulting to `Asia/Kolkata`, testing found every stored time 5h30m wrong. UTC is now forced on each connection, set as the database default, and checked by `assertUtcSessions` at start-up.

For hospital-local dates, use `hospital_date(ts)` and `hospital_today()` in SQL, and the helpers in [dates.js](../shared/src/dates.js) in JavaScript. A date-only value travels as a `YYYY-MM-DD` string, never a `Date`.

[database.md](database.md#time-and-dates) has the full account: the bug, the three guards, the SQL functions and their tests.

## 10. Testing

Each workspace runs Vitest, and `npm test` at the root runs them all.

| Workspace | What is tested | How |
| --- | --- | --- |
| `shared` | Date helpers, money, contracts, patient rules, UHID and Verhoeff | Plain unit tests. The patient contracts test throws hostile values at each schema to prove `safeParse` never throws, so a bad body is always a 422. The Verhoeff test checks every single-digit error and every adjacent swap. |
| `frontend` | `api.js`, `errors.js`, pure patient and billing helpers, screens, lint rules | Unit tests run in node. Component tests (`*.test.jsx`) start with a `// @vitest-environment jsdom` line, import [test/render.jsx](../frontend/src/test/render.jsx), and mount the real routes, providers and query client with the API faked at `fetch` (`mockApi`). |
| `backend` | Auth (two-step login and re-authentication included), error mapping, database guarantees, the approvals engine, the admin API, the patients, billing and hr modules, the demo seed, the `.env` planning of bootstrap, logs, lint rules | HTTP tests drive the real Express app; database tests query a real PostgreSQL directly; pure policies and `classifyError` have unit tests |

Tests sit next to the code they test (`x.test.js` beside `x.js`). The cross-cutting ones are in [backend/test/](../backend/test/):
- **db-guarantees** checks grants, triggers and CHECKs on every table. [approvals-db.test.js](../backend/src/platform/approvals/approvals-db.test.js), [billing-db.test.js](../backend/src/modules/billing/billing-db.test.js) and [access-db.test.js](../backend/test/access-db.test.js) try to break the approval, billing, grant and two-step rules in the database directly.
- **merge-rules** checks that every column pointing at a patient is listed in `PATIENT_MERGE_RULES`.
- **logs** checks that no patient data, amount, note, password, code or two-step secret reaches a log line.
- **lint-rules** checks that the import rules still match.

Two measurement floors run in `npm test` like any other test. The duplicate scorer's quality test needs recall of at least 0.90 and false LIKELY of at most 0.05 on 300 labelled synthetic pairs. [patients-db.test.js](../backend/src/modules/patients/patients-db.test.js) needs name queries on `name_key` to use the trigram index (`Bitmap Index Scan on patient_name_key_trgm_idx`). A change that misses a floor fails the run.

**The backend test database.** [global-setup.js](../backend/test/global-setup.js) applies the real migrations and the platform seed to a template, `his_test_tpl`, which no test connects to, and every run copies it into fresh databases for the tests (`CREATE DATABASE ... TEMPLATE`, about a second each). The template is kept between runs and rebuilt only when its fingerprint changes: a SHA-256 of the migrations, the platform seed, `platform/db`, the shared rules, `global-setup.js` and the lockfile, stored as the database's comment. A new or edited migration therefore always gets a fresh build; `HIS_TEST_REBUILD=1` forces one. Measured on the development machine: one small test file takes 5 s with the template reused and 9 s with a rebuild. The steps and the name guard are in [database.md](database.md#how-the-test-database-is-built). `HIS_TEST_WORKERS` (1 to 8, default 4, read by [vitest.config.js](../backend/vitest.config.js)) sets how many test files run at once. With 1, files run one at a time on a copy named `his_test`. With N, the copies are `his_test_w1` … `his_test_wN`, one per Vitest worker; `testDb()` picks the copy by `VITEST_POOL_ID`. A worker runs its files one at a time, so files on one worker share a database as they do with 1. `HIS_TEST_DB_NAME` gives a run its own set of databases (`<name>`, `<name>_tpl`, `<name>_w<n>`), so parallel builders never share one.

**Test helpers** ([helpers.js](../backend/test/helpers.js)):

- `createTestContext()` builds the real app against the test database, with a silent logger (or a `logger` to capture lines), the real modules from `defaultModules()`, and the probe module.
- `createClock()` is an injectable clock (`now`, `set`, `advance`). Auth code takes a `now()` function, so tests can jump past idle or absolute timeouts without waiting. Times the database makes itself (`now()` in SQL) still follow the real clock.
- `Browser` keeps cookies by name and path, and sends `Origin` and the CSRF header on writes. supertest's own agent drops `Secure` cookies over plain HTTP, so it cannot be used.
- `createStaffUser()`, `loginAs()`, `createUnit()`, `asSystem()`, `resetRateLimits()` and `ownerClient()` set up fixtures.
- Two-step login: `createStaffUser({ mfa })` enrols a user whose role requires it (`"auto"`, the default), always (`true`) or never (`false`, a user the enrol gate stops). `Browser.login` then completes the second step by itself with `nextTotpCode()`, a valid unused code for the app's clock. `enrolTwoStep()` enrols an existing login in the database, and `enrolThroughApi()` goes through the real set-up routes. Tests use a random `TOTP_ENC_KEY` (`TEST_TOTP_ENC_KEY`, made when helpers.js loads), never the one in `.env`.
- [admin-fixtures.js](../backend/test/admin-fixtures.js) adds staff records without a login, test-only roles, a real `LISTEN` on the auth channel, re-authentication, and a hospital with exactly the IT administrators a test names.
- Synthetic patients come from [seed/synthetic.js](../backend/src/modules/patients/seed/synthetic.js): random letter strings or name-list combinations, so tests never become each other's duplicate candidates. No real patient data is used anywhere.

**Why real PostgreSQL instead of mocks.** The rules that matter most live in the database: audit triggers, write stamping, no-DELETE grants, CHECK constraints, privileges per role and `hospital_date()`. A mock would pass tests the real database fails. The 5h30m time bug was found during testing, and a mocked database could not have shown it. The cost: tests need a local PostgreSQL 18 with the roles from `npm run db:bootstrap`, and they run slower: one file at a time on each worker's copy of the database.

**End-to-end journeys ([e2e/](../e2e/)).** Playwright drives a real Chromium through the real login page, against the real API and a production build of the frontend. Each run uses its own database (`his_test_e2e`, created from the migrations and dropped at the end) and its own ports (API 4100, web 5174), so it never touches `his_dev` or the dev servers on 4000 and 5173, and refuses to start if 4100 or 5174 is busy. A fresh password, JWT key and CSRF secret are generated in memory for each run. Data is seeded through the API as the real roles would (the billing head approves the executive's proposals). Journeys: front office (search, registration, the duplicate warning, editing), billing (propose, approve, reject, withdraw, the withdraw-while-open race, who may do what), the cashier's read-only screens, the IT admin home, each role's exact menu, and logout leaving nothing on screen. They also assert that no patient name, mobile or date of birth appears in any page or API URL. One worker, no retries and no sleeps; a failed test keeps its trace and screenshot in `e2e/.output/` (git-ignored). There is no HTML report, because Playwright step titles hold typed values, the password included. Run them with `npm run e2e` (about a minute) at the end of every slice and before a phase is called done; they are not part of `npm run check`.

Phase 0 slice A adds journeys: HR adds a staff member and IT creates the login and grants the suggested role, separation of duties between HR and IT, a disabled login ending a session in another browser, and the IT administrator's two-step set-up at first login, code and recovery-code logins ([staff-and-logins.spec.js](../e2e/tests/staff-and-logins.spec.js), [it-admin.spec.js](../e2e/tests/it-admin.spec.js)).

The plan asked for Testcontainers. Docker is not installed on the development machine, so tests rebuild a local database instead; the guarantee is the same (see the decision log).

## 11. Checks before committing (no CI for now)

There is no CI workflow for now: it was removed on 2026-12-13 to keep the early phases simple. The checks it would run are run by hand, from the repo root, before every commit:

| Command | Checks |
| --- | --- |
| `npm run check` | Lint (including the boundary rules in section 4), all tests in the three workspaces, and the production frontend build |
| `npm run db:check` | Migrations replay to exactly the Prisma schema, and your dev database matches it. Needed whenever `backend/prisma/` changes |
| `npm audit --audit-level=high` | No high-severity advisories in dependencies. Run it after adding or upgrading a package |
| `npm run e2e` | The end-to-end journeys in a real browser (section 10). About a minute. Run it when a slice is finished and after any change to screens, navigation or login |

To bring CI back, restore the old workflow with `mkdir -p .github/workflows && git show 966284e:.github/workflows/ci.yml > .github/workflows/ci.yml`. It ran the same checks on `ubuntu-latest` against a `postgres:18` service container, with `npm run db:bootstrap` creating fresh roles and secrets for each run. Check it against the current scripts before relying on it: it never ran on GitHub.

## 12. Where to read next

| Topic | Document |
| --- | --- |
| Login, two-step login, re-authentication, sessions, tokens, CSRF, permissions, who may change access | [security.md](security.md) |
| Database roles, migrations, `withTx`, audit, drift check, time zones | [database.md](database.md) |
| Environment variables, their defaults, and why there are two token secrets | [configuration.md](configuration.md) |
| A guide to every document | [docs/README.md](README.md) |
| Decisions, their reasons and their costs | [decisions/0001-phase-0-foundation.md](decisions/0001-phase-0-foundation.md), [0002-patient-registration.md](decisions/0002-patient-registration.md), [0003-tariffs-and-approvals.md](decisions/0003-tariffs-and-approvals.md), [0004-staff-logins-and-two-step-login.md](decisions/0004-staff-logins-and-two-step-login.md) |
| What is done, deferred and next | [phase-0-status.md](phase-0-status.md) |
| Setup and everyday commands | [the root README.md](../README.md) |

## Slice 36, backend: the red flags, the frozen daily numbers and the 9:00 digest (2026-12-24)

`backend/src/modules/mis/` is the module that reads the hospital for the president and the medical superintendent. It never reads another module's tables: each module hands it **signals** (a red flag: a code from `shared/src/red-flag-rules.js` and an `evaluate(db, { now, today, threshold })` answering a count and items) and **measures** (a daily count: a code from `shared/src/mis-rules.js` and `count(db, { date })`) as arrays named `signals` and `measures` on the object its `createXModule` returns. `modules/index.js` collects them with `m.signals ?? []`, builds `createMisModule({ signals, measures })` and adds the mis module's jobs to the jobs list. The mis module adds two signals of its own, `platform.alert_unacknowledged` and `platform.job_missed`.

- **Start-up check.** A duplicate code, or a code that is not in the shared catalogue, throws when the app starts. A catalogue code with no definition does not throw (a module may be absent from a build); it is skipped at evaluation and logged as "not registered". `backend/test/mis-catalogue.test.js` proves that `createModules()` registers exactly the 12 signals and 15 measures.
- **Rules.** The code defines how a signal counts; the hospital decides its threshold and owner. Version 1 of every signal is inserted by the platform seed (valid from 1970, set by no one); a later version is made by the medical superintendent with a reason (`POST /api/v1/mis/red-flags/rules/:code/versions`, recent re-login, Idempotency-Key). A per-signal advisory lock and the `basedOnVersion` check give 409 `redflag_rule_stale` to a second, stale change. A digest stores the version it was built with, so an older digest keeps showing the threshold in force then.
- **Frozen numbers.** `mis.daily_snapshot` (key: yesterday) freezes the measures of a finished date into `mis_daily_value`, then recounts the 7 earlier dates. A recount that differs is written once to `mis_restatement` (the frozen value is never changed); a later entry of the same record can restate again, and a revert to the frozen value is not reported.
- **The digest.** `mis.digest` (key: today) builds one `mis_digest` per date: yesterday's numbers beside the average of the 7 days before, the restatements found since the previous digest, and the red flags as `mis_digest_flag` rows. Until the audience date (`mis_digest_setting`) the digest is SHADOW: only holders of `mis.redflag.manage` (the medical superintendent) read it, and the president gets 404 for it. `late` is true when it is built after 09:15 of its date. The alert `mis.digest` is raised for the president when the digest is LIVE and for the medical superintendent when it is SHADOW (the new `recipientRoles` option of `raiseAlert`, a subset of the level's roles); a digest more than one day old when built raises no alert.
- **Jobs.** Both jobs are catalogue jobs with a deadline and catch-up. Their `firstDate` is the hospital date of the oldest rule version, so the overdue rule (a catch-up date job with no first date is never overdue) applies and the sweeper catches up a missed day. The sweeper also tries today's key for a catch-up job whose key is today, once its deadline has passed.
- **Reading.** `POST /mis/digests/search`, `GET /mis/digests/:id`, `POST /mis/red-flags/now` (live evaluation, nothing stored), `POST /mis/numbers/search`, `GET /mis/red-flags/rules`, `GET /mis/red-flags/owner-options`, `GET` and `POST /mis/digest-setting`. All are hospital-wide; permissions are in [security.md](security.md).

## Slice 37, backend: the monthly MIS (2026-12-24)

The monthly MIS extends `backend/src/modules/mis/`. The KPI catalogue is code (`shared/src/kpi-rules.js`: codes, units, direction, formula, formula version); the **dictionary** is the signed versions of it, kept in the database. The shared `kpiResult` and `departmentFigure` work every number out, so the server and the screens agree.

- **Monthly measures.** Each module hands the mis module `monthly: [{ code, hospital(db, { from, to }), byDoctor?(db, { from, to }) }]` next to `signals` and `measures`; `modules/index.js` collects them with `m.monthly ?? []`. `hospital` answers a whole number from 0 or null (no data); `byDoctor` answers a `Map` of staff id to a count, holding only staff above 0. Codes are checked by code, never by the module's name. A duplicate or unknown code throws at start; a catalogue code with no definition is logged as "not registered" and its KPIs show No data. The mis module adds `alerts.critical_raised` and `alerts.critical_on_time` itself, counted from the alert tables (critical lab values and radiology findings; on time means acknowledged at or before the level's due time with no escalation).
- **The dictionary and its approval kind `mis.kpi_definition`.** The quality team proposes (`mis.kpi.propose`), the medical superintendent signs (`mis.kpi.sign`, re-authentication within 5 minutes) through the one approvals engine. The server builds the payload from a stored proposal (`mis_kpi_proposal`, an eleventh table the engine needs as its subject) and the catalogue; the formula version is the catalogue's, never the client's. Signing inserts the next `mis_kpi_definition_version` in the approver's transaction. A lock per KPI code queues two proposals, and a second proposal for a KPI with one waiting is 409 `kpi_proposal_pending`. If the code's formula version changes while a proposal waits, the request cannot be approved (`formula_version_changed`): reject it and propose again. The same holds if a deploy rewords the catalogue's label, unit or source.
- **The pack.** `mis.monthly_pack` (key: the month the run happens in; it builds the month before) freezes any day of the month with no frozen values, then writes, as the system user and in one transaction, the pack, the value of every hospital KPI, a scorecard for each doctor with consultations, admissions, ended stays or closed OT cases above 0, and department figures where at least 3 doctors have a scorecard. A number is stored only when its KPI has a signed definition whose formula version is the catalogue's: otherwise the row holds a status (Not signed, Needs re-signing, No data source, No data) and no number, not even a numerator. A pack built after 12:00 on the 1st is marked late.
- **The audience and the release.** `mis_monthly_setting` decides whether a month is SHADOW (only the medical superintendent sees it) or LIVE. A LIVE pack lets each doctor read their own scorecard from the build, and raise at most 3 queries until the release. `release_at` is 3 days after the build. The release is one `mis_monthly_release` row per pack, made by `mis.monthly_release` (daily) at that time, or earlier by Release now (`mis.monthly.manage`, with a reason). Readers see a LIVE pack only once released; a head of department sees the scorecards of the department of their own staff record.
- **The digest.** A digest built from now on stores `derived` (`[{ code, signedVersion }]`) in `mis_digest.derived`. A derived figure shows only when its KPI has a signed definition at the catalogue's formula version; otherwise the answer carries `tenthsPercent: null, signed: false`. Digests built before slice 37 keep a null `derived` and show their figures as before, marked provisional.
- **Alerts.** `mis.monthly_built` to the medical superintendent on every build; `mis.scorecard_ready` to each scorecard doctor with a login (a named recipient) on a LIVE pack; `mis.monthly_released` when a pack is released.
- **Routes** (under `/api/v1/mis`): `GET /kpis`, `GET /kpis/:code/versions`, `POST /kpis/:code/proposals`; `POST /monthly/packs/search`, `GET /monthly/packs/:id`, `POST /monthly/packs/:id/release`, `GET` and `POST /monthly/setting`; `POST /scorecards/mine/search`, `POST /scorecards/search`, `GET /scorecards/:id`, `POST /scorecards/:id/queries`, `POST /scorecard-queries/search`, `POST /scorecard-queries/:id/answer`. Permissions are in [security.md](security.md).
