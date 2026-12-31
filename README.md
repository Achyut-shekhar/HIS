# HIS: Hospital Information System

A hospital ERP built in phases from the "Hospital ERP: complete workflows" document.
The phased plan is in the project's implementation-plan doc (a copy: [docs/plan.md](docs/plan.md)); this repository is
**Phase 0: foundation, staff identity and the shared spine** (with its slice A: staff records,
logins, roles, two-step login for IT administrators and re-authentication; and slice B: professional
registration verified by a second person, which the doctor and pharmacist roles need), plus two Phase 1 slices:
**patient registration** (UHIDs, the duplicate gate, search and demographic edits) and
**slice 2a, tariffs** (the service catalogue, price lists, prices and catalogue changes
approved by a second person, and price resolution; the CSV import is slice 2b).

Stack: Node.js 24, Express 5, PostgreSQL 18, Prisma 7, React 19 (Vite), plain
JavaScript (ES modules), npm workspaces. Login uses a short-lived JWT and a
rotating refresh token in httpOnly cookies.

## Layout

```
backend/    Express API, Prisma schema and migrations, tests
  prisma/schema/<module>.prisma      one schema file per module
  prisma/migrations/                 generated SQL + hand-written SQL (triggers, grants, partitions)
  src/platform/                      shared engines: admin, approvals, audit, auth, authz, db, http, idempotency, numbering, seed
  src/modules/<module>/features/<feature>/   hospital modules, grouped by feature (today: patients, billing, hr)
frontend/   React app (Vite, Mantine, TanStack Query, React Router)
  src/app/                           routes, router, query client, layout (navbar, header, user menu), navigation, theme
  src/features/<module>/<feature>/   screens, grouped by feature
  src/shared/                        fetch wrapper, error screens, PageHeader (title and breadcrumbs), Money, keyboard (Enter to the next field), dates
shared/     zod request schemas, permission codes, error codes, dates, money in paise, UHID and patient rules; used by both sides
docs/       architecture, security, database and configuration guides; decisions; phase status
```

## First-time setup (Windows, macOS or Linux)

Needs Node.js 24 and a local PostgreSQL 18 you can reach as a superuser.

```sh
npm install
npm run db:bootstrap   # creates roles his_owner/his_app/his_report/his_maint, database his_dev, and backend/.env with random secrets and keys
npm run db:migrate     # applies prisma/migrations as his_owner
npm run db:seed        # roles, departments, and the first IT admin (prints a one-time password)
```

`db:bootstrap` connects as `postgres@localhost`, using your pgpass file for the
password. To use another superuser, set `PG_SUPERUSER_URL` first.

**After slice 17 (the background worker):** run `npm run db:bootstrap` once more. It gives `his_maint` a login and adds `HIS_MAINT_PASSWORD` and `MAINT_DATABASE_URL` to your `backend/.env` only if they are missing; it never changes a value that is there. Then `npm run db:migrate`, and start `npm run dev:worker`. Without `MAINT_DATABASE_URL` the worker still starts but skips its housekeeping jobs. The census charges nothing until a first date is set: `npm run setting:set -w backend -- census_first_date YYYY-MM-DD` (the demo seed sets it).

Already set up before two-step login existed? Run `npm run db:bootstrap` again, then
`npm run db:migrate` and `npm run db:seed` (the seed adds the new designations and the
roles each one suggests; `db:seed:demo` adds the HR manager login). Bootstrap adds the new `TOTP_ENC_KEY` line to your existing
`backend/.env` and keeps every other value. That key encrypts the two-step login secrets:
back it up with the database and never change it
([docs/configuration.md](docs/configuration.md#totp_enc_key-back-it-up-never-change-it)).

## Run

```sh
npm run dev:backend    # http://localhost:4000/api/v1
npm run dev:frontend   # http://localhost:5173 (forwards /api to the backend)
npm run dev:worker     # the background worker: midnight census, lapsed bed holds, housekeeping (no port)
```

Log in as `itadmin` with the password `db:seed` printed. You must change it at first login,
and then set up two-step login: scan the QR code with an authenticator app (any app for
TOTP codes), type its 6-digit code, and keep the 10 recovery codes it shows once. Every
login holding `it_admin` must do this before it can do anything else; after that, each
login asks for the password and then a code.

### Demo data (his_dev only)

```sh
npm run db:seed:demo                        # demo logins, 200 synthetic patients, demo billing data
npm run db:seed:demo -- --reset-passwords   # new passwords for the demo logins
```

This adds eleven logins, each with its role hospital-wide. They carry invented, realistic names, so
the screens read like a hospital's: `kavita.rawat` (front office: find, register, correct),
`rohit.bisht` (cashier), `anil.joshi` (Dr Anil Joshi, doctor), `neha.negi` (pharmacist),
`sarita.uniyal` (OPD nurse), `manoj.rautela` (admission desk), `amit.thapa` (billing executive: proposes
price and catalogue changes), `sunita.pant` (billing head: approves or rejects them; never their
own), `meenakshi.dobhal` (HR manager: adds and edits staff records, verifies professional
registrations, sees logins but cannot change them), `pooja.bhatt` (HR executive: adds and edits staff
records, enters professional registrations) and `vikas.chauhan` (second IT administrator; needs
two-step login alongside `itadmin` to approve privileged grants and resets).
Dr Anil Joshi and Neha Negi each get a verified professional registration with an invented number
(UKMC/2016/04172 with the Uttarakhand Medical Council, UKPC/2019/01835 with the Uttarakhand State
Pharmacy Council; Sarita Uniyal's UKNC/2017/03310 with the Uttarakhand Nurses Registration Council), entered by Pooja Bhatt and verified by Meenakshi Dobhal, before their clinical role:
a clinical role counts only with one. A `his_dev` seeded before professional registrations existed
needs `npm run db:seed:demo` again, or the doctor and pharmacist keep roles that give nothing.

The full seed (`db:seed:demo`, not the end-to-end suite's smaller one) adds six more people so every
case in the workflows document has data on its screen:
`priya.semwal` (Dr Priya Semwal, Medicine; her registration's last valid day is 45 days away),
`rajesh.nautiyal` (Dr Rajesh Nautiyal, the Orthopaedics doctor),
`sameer.kandari` (Dr Sameer Kandari, joined this week: his registration waits for Meenakshi Dobhal's
verification, so he has no doctor role yet), `deepak.gusain` (front office, on notice),
`anita.bhandari` (cashier, suspended) and `harish.dhoundiyal` (IT, with an `it_admin` grant waiting for
the second IT administrator).
These six logins get one-time passwords nobody sees, so an IT administrator must reset one before anyone signs in as them.
Only the IT administrators require two-step login. To grant `it_admin` at the console (using the migration database connection), run:

```powershell
npm run admin:grant -w backend -- <username> --by <actor> --reason "<reason>"
```
It also adds 200 synthetic patients, including 20 planted near-duplicate pairs and 10 families
sharing a phone, and billing data: 37 services and five price lists (cash plus one for each payer type):
`CORP-RAJPUR` (Rajpur Engineering Works, corporate, no cash fallback), `TPA-ALAKNANDA` (Alaknanda
Health TPA, cash fallback), `INS-HIMGIRI` (Himgiri General Insurance, insurer) and `GOVT-DAY`
(Devbhoomi Arogya Yojana, a state scheme). All are invented companies and rates. Prices start today,
and requests wait in `sunita.pant`'s inbox at `/approvals`. The billing data goes through
maker-checker like any change: proposed as `amit.thapa`, approved as `sunita.pant`.

Passwords are random, printed once, and need no change at first login. To give every login
the run creates or resets one password of your choosing instead, set the environment variable
`DEMO_PASSWORD` in your shell for that one run (in bash as a prefix to the command, in
PowerShell with `$env:DEMO_PASSWORD`, removed afterwards), and never in `backend/.env`. It must have 12 to 256
characters, or the script stops before touching the database. The script then prints
"set from DEMO_PASSWORD" for those logins; it never prints the value. Logins the run keeps
keep their passwords, so add `-- --reset-passwords` to change existing ones. On a public demo
copy only, set the same `DEMO_PASSWORD` in the API's environment as well: the login screen then lists
the demo logins with that password (decision 0043; only while the database is `his_dev`).

A second run keeps existing logins and their passwords and adds no patients and no billing
data; `--reset-passwords` gives new ones and ends those logins' sessions. The script refuses
to run unless the database is exactly `his_dev`, the role is `his_app` and `NODE_ENV` is unset,
`development` or `test`.
All of this data is invented: never load real patient data into a development database.

## Check

```sh
npm test               # all workspaces; backend tests rebuild a his_test database from the migrations
npm run lint
npm run db:check       # migrations replay to exactly the Prisma schema; dev database matches it
npm run check          # lint + tests + build: run before every commit (there is no CI for now)
npm audit --audit-level=high   # after adding or upgrading a package
npm run e2e            # real-browser journeys on their own DB and ports (4100/5174); at the end of a slice
```

The first `npm run e2e` on a machine needs the browser: `npx playwright install chromium`.

## Rules for every change

- **Every write runs in `withTx(prisma, ctx, fn)`.** The database stamps who and when, and writes the
  audit log. A write outside `withTx` fails.
- **Nothing is deleted.** The app's database role has no DELETE. Amend, void or revoke.
- **Schema changes go through migrations.** Edit `prisma/schema/*.prisma`, run
  `npm run migrate:new -w backend -- --name <what>`, add any hand-written SQL (grants, triggers,
  CHECKs) to the generated file, then `npm run migrate:dev -w backend`. Every new table needs
  `SELECT his_enable_audit('<table>', 'full' | 'stamp')` (or a `COMMENT ... 'audit: none (why)'`)
  and an explicit `GRANT` to `his_app`; a test fails otherwise.
- **Errors are problem+json with a stable `code`** from `shared/src/problems.js`. Throw `HttpProblem`
  for expected cases; database errors (duplicate, rule broken, database down) are classified for you.
- **Dates**: hospital-local dates travel as `YYYY-MM-DD` strings; use `shared/src/dates.js`, and
  `hospital_today()` in SQL.
- **Creating POSTs take an `Idempotency-Key`.** Use `requireIdempotencyKey(scope)` on the route and
  `idempotent(tx, idem, fn)` as the first step inside `withTx`, so a re-sent request creates nothing twice.
- **Patient reads run in `withTx` and are logged.** Opening a record calls `recordAccess` (an ACCESS
  audit row); a search or duplicate check calls `recordLookup` with the ids it showed.
- **No patient data in URLs or logs.** Searches are POSTs, URLs carry only random ids, and logs
  carry ids and codes, never names, phone numbers, UHIDs or dates of birth (`test/logs.test.js`).
- **Every column that references `patient(id)` needs an entry in `PATIENT_MERGE_RULES`**
  (`modules/patients/merge-rules.js`), so a future merge knows what to move; a test fails otherwise.
- **A new `patient` column needs an explicit grant decision**: may `his_app` UPDATE it, and may
  `his_report` read it? Both are column-level grants, and tests pin the lists.
- **No clinical or front-office write accepts a price.** Prices come from `resolvePrices` (billing's
  `index.js`).
- **Money is integer paise**: `BIGINT` in SQL, `...Paise` in JSON, converted only through
  `shared/src/money.js` and `platform/db/money.js`. No `parseFloat`, no `/ 100` outside the money helpers.
- **Every second-person approval goes through `platform/approvals`**. A database CHECK also refuses
  maker = checker: it compares the decider with the requester, both stamped by triggers from the
  `app.user_id` the app sets per transaction, so it backs up the engine's check but trusts the app to
  name the acting user.
- **Tariff rows are written only by the `billing.tariff_change` apply handler**, and services and price
  lists only by the `billing.catalogue_change` apply handler (the CASH row comes from the migration);
  the database refuses any other writer.
- **Every change to someone's access applies at once.** A write that changes what a user may do
  sends `NOTIFY his_auth 'u:<user id>'` in its own transaction (`notifyUserAccess` in
  `platform/admin/access.js`), and a sensitive admin route sits behind `requireRecentAuth()`.
- **A role with `required_profession` needs a current verified professional registration** (today
  `doctor`, `opd_nurse`, and `pharmacist`). A grant without one is refused by the API (409 `registration_required`)
  and by the database (`HIS10`), and the permission loader stops counting it once the registration
  lapses. A registration counts only under the staff name it was entered with, so renaming a staff
  record that has a login sends the access NOTIFY too.
- **Never wrap a database driver error** in another error: the log redaction recognises Prisma errors by
  name, and a wrapped one would be logged with its message, which can hold row values.
- **Never commit `backend/.env`.** It holds database passwords, signing keys and the two-step
  encryption key.

Decisions taken so far, and why: [docs/decisions/0001-phase-0-foundation.md](docs/decisions/0001-phase-0-foundation.md),
[docs/decisions/0002-patient-registration.md](docs/decisions/0002-patient-registration.md),
[docs/decisions/0003-tariffs-and-approvals.md](docs/decisions/0003-tariffs-and-approvals.md),
[docs/decisions/0004-staff-logins-and-two-step-login.md](docs/decisions/0004-staff-logins-and-two-step-login.md),
[docs/decisions/0005-professional-registration.md](docs/decisions/0005-professional-registration.md),
[docs/decisions/0006-opd-visit-fee-token-queue.md](docs/decisions/0006-opd-visit-fee-token-queue.md)
and [docs/decisions/0007-vitals-allergies-and-consultation.md](docs/decisions/0007-vitals-allergies-and-consultation.md).
What Phase 0 still needs: [docs/phase-0-status.md](docs/phase-0-status.md).
How the system is built: [docs/architecture.md](docs/architecture.md); a guide to every doc: [docs/README.md](docs/README.md).
