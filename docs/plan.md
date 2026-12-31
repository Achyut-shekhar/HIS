# Hospital ERP – implementation plan

> **A copy, not the source.** The plan lives in the Claude Doc "Hospital ERP – implementation plan"
> (https://claude.ai/artifact/EBFpAkzLyD2GeRyAKeiUnc), written 2026-12-12. This copy was taken on
> 2026-12-15 (doc revision 46) so that every session can read it from the repository. If the two
> differ, the doc wins: refresh this file when the plan changes. Two figures (the delivery timeline
> and the architecture diagram) are not reproduced. Progress against the plan is tracked in
> [phase-0-status.md](phase-0-status.md), not here; the unticked boxes at the end are hospital
> decisions still open.

## The plan in brief

Build the ERP as a modular monolith (React, Node.js with Express, Prisma, PostgreSQL, JWT in httpOnly cookies) and deliver it in seven phases, each used by real staff. The full scope is about 360 engineer-weeks: roughly 100 calendar weeks for six developers, with the first patients on the portal around week 30.

*[delivery timeline · 7 phases, about 100 weeks: a figure in the original doc, not reproduced here]*

- **Order**: foundation and staff logins, then walk-in OPD, then the emergency and inpatient spine, then diagnostics and the digest, then the closed medication loop, then hospital operations, then monthly MIS and integrations.
- **Why OPD first**: the OPD slice uses every shared engine (login, audit, state machines, charge capture, stock ledger, receipts, day close) at low clinical risk, and it can be piloted one counter and one department at a time. The inpatient cut-over cannot be piloted on a few wards, so it waits until those engines are proven in production.
- **Rejected: inpatient first.** An IPD final bill needs orders, pharmacy, OT charges and the pending-order check. Going inpatient-first means either bills nobody trusts, or a first release of 130+ engineer-weeks that goes live about a year in as a hospital-wide big bang.
- **Team assumed**: a tech lead, four full-stack developers, one frontend-leaning developer and a QA engineer. From the hospital: a full-time clinical and operations product owner, half-time IT, and module experts at 10–20% of their time. With four developers the plan stretches to about 33 months. Even the 100 weeks is optimistic: focus drops to about 0.45–0.5 while one phase is in hypercare and the next is being built, the transitional modes and cut-over tooling have no estimate yet, and the team needs a second QA engineer from Phase 2 and at least half a DevOps or database engineer from Phase 0. Re-baseline after Phase 1.
- **Smaller or time-boxed team** (for example an academic project): build Phase 0 and a cut-down Phase 1 (registration, visit, consultation, orders with their charges, OPD bill, day close). That still proves every core engine and the login design.
- **Not in the estimates**: hardware, servers, vendor and certification lead times (SMS DLT, ABDM, NHCX, PACS, analysers), legal reviews, and clinicians' time on master data.

## Architecture

Build a modular monolith: one Express API and one background worker from the same JavaScript (ES modules) codebase, one React app, and one PostgreSQL database. The workflows need cross-module changes to commit together (an order and its charge, a dispense and its stock movement, a discharge and the bed release), and one database transaction gives that for free.

*[architecture · 1 API, 1 worker, 1 database: a figure in the original doc, not reproduced here]*

The worker runs scheduled and background work from the same code. Outside systems call the API with service-account keys, never with the browsers' cookies.

- **Why not microservices**: almost every workflow crosses modules, the source asks for one hospital database, and a small team cannot run distributed transactions well. Lint rules enforce module boundaries, so a module can still be split out later if it ever has to scale alone.
- **Why pg-boss**: a job queue that lives in Postgres, with cron schedules, retries and single-run keys, so the stack stays PostgreSQL-only with no Redis.
- **Device protocols stay out of Express**: HL7 v2 and ASTM from lab analysers, and DICOM worklist for imaging, go through an interface engine or the PACS (Orthanc, or the hospital's existing one). The portal exposes REST endpoints and logs every message.

## Login and access control

Login uses two httpOnly cookies, a 10-minute signed JWT and a rotating refresh token. Every request is also checked against a server-side session row, so revoking access takes seconds, not the life of a token.

Serve the React app at `/` and the API at `/api` behind one reverse proxy (nginx or Caddy). Same origin removes CORS, lets cookies use the `__Host-` prefix and makes `SameSite=Strict` workable. Pages for patients (report links, feedback) are the exception: they get their own hostname with no route to the staff API.

| Cookie | Holds | Flags | Lifetime |
|---|---|---|---|
| `__Host-his_at` | JWT access token signed with EdDSA; claims `sub`, `sid`, `tv` (token version), `iss`, `aud`, `exp` | HttpOnly, Secure, SameSite=Strict, Path=/ | 10 min (a Setting) |
| `__Secure-his_rt` | Opaque 32-byte refresh token; the database keeps only its SHA-256 | HttpOnly, Secure, SameSite=Strict, Path=/api/v1/auth | Session maximum; browser-session only on shared ward PCs |
| `__Host-his_csrf` | Signed CSRF token the app echoes in an `X-CSRF-Token` header | Secure, SameSite=Strict, readable by script | Session |

How a session runs:

1. **Login** (`POST /api/v1/auth/login`): verify the argon2id password hash, refuse if the linked Staff record is not active, create a Session row, set the three cookies. Unknown usernames are checked against a dummy hash so timing does not reveal valid names.
2. **Every request**: verify the JWT with `jose` (fixed algorithm allowlist, issuer, audience), then check the Session row and the user's `tokenVersion`. The check is cached for up to 30 s per process and cleared at once by a Postgres `NOTIFY` when a session is revoked. Permissions are loaded on the server, never read from the token.
3. **Expiry**: on any 401 with code `token_expired` or `auth_required`, the app calls `POST /auth/refresh` once, shared across tabs with the Web Locks API. Both codes count because the browser drops the access cookie when it expires, so the server often sees no cookie at all. The server locks the token row (`SELECT … FOR UPDATE` through `$queryRaw`, since Prisma has no row-lock API), issues a new refresh token and marks the old one used.
4. **Lost response or t****heft**: if an old refresh token comes back within 10 seconds and its successor has never been used, the server assumes the response was lost on ward Wi-Fi, voids the unused successor and issues a fresh token. If the successor has been used, or the 10 seconds have passed, the whole session is marked compromised, all its tokens are revoked and IT gets an alert. A request carrying two refresh cookies is refused, because a sibling subdomain could plant the second.
5. **Logout** revokes the session. **Logout everywhere** and **staff exit** bump `tokenVersion`, which ends every session for that user on the next request. Staff serving notice keep access: login and every request check that the staff status is ACTIVE or NOTICE and that the time is before `User.accessEndsAt`. One platform job at 00:01 ends access after the last working day; HR does not run a second one.

Defences that httpOnly cookies do not give on their own:

- **CSRF**: SameSite=Strict, plus the signed double-submit token in an `X-CSRF-Token` header on every cookie-authenticated non-GET request whatever its content type (file uploads included), plus an `Origin` / `Sec-Fetch-Site` check. Only routes that authenticate with service-account credentials skip it, and those routes ignore cookies completely. Login takes a pre-login CSRF token.
- **XSS**: httpOnly stops token theft, not an injected script acting as the user. Use a strict Content-Security-Policy (`script-src 'self'`), lint against `dangerouslySetInnerHTML`, and sanitise any rich text with DOMPurify.
- **Shared ward PCs**: IT enrols each PC with a type. Shared clinical PCs get a short server-side idle timeout, and screens that poll send a passive header so polling does not keep a session alive. Every API response carries `Cache-Control: no-store`; after an idle timeout the next response sends `Clear-Site-Data`; enrolment applies browser policies that turn off session restore and autofill. On lock or logout the app clears its query cache and stores nothing in localStorage. **Board and kiosk screens** sign in as enrolled devices, not as a member of staff: a device identity bound to the workstation, with a fixed read-only view (token numbers, bed states, initials), an IP allowlist and revocation.
- **Brute force**: a per-username lockout (for example 5 failures in 15 minutes) and a looser per-IP limit, because a whole ward shares one IP. rate-limiter-flexible has a Postgres store, so no Redis is needed.
- **Privileged accounts**: TOTP two-factor for IT admins from day one, then for the MS, billing head, HR and approvers. The last accepted TOTP time step is stored so a code cannot be replayed, and recovery codes are hashed with argon2id. Break-glass, role grants and large approvals need a fresh re-authentication.

Authorization lives in one policy module, not in each route:

- Roles are proposed from the staff member's designation and granted per unit or department. Clinical roles are granted only after a second person verifies the professional registration.
- Routes declare `requirePermission('lab.result.verify', scope)`. List queries get a scoped `where` fragment, and every get-by-id route checks the record is in the user's scope, so guessing another patient's id returns nothing.
- MLC records need the `mlc.read` permission (MS, HOD, quality team) and every read is logged. Break-glass access needs a reason, expires, and goes to a review queue.
- MLC details have no Prisma relation fields pointing to them, because Prisma query extensions run only on top-level queries: an `include` from Encounter would skip any MLC guard. Only an MLC repository reads or writes the table, and background jobs pass an explicit system context. The ED doctor gets `mlc.write` while the encounter is open. Row-level security with `FORCE ROW LEVEL SECURITY` is added on the MLC table in Phase 2 as a second layer, and any view over it is created `WITH (security_invoker = true)`. It is not used everywhere: with Prisma every query would need a transaction that sets a session variable, which is awkward with pooling and hard to debug.

Machines (lab analyser middleware, PACS, biometric devices, SMS delivery webhooks) never use cookies. Each gets a service account with a hashed API key or HMAC signature, an IP allowlist and narrow permissions.

## Rules every module follows

The workflow document's conventions become shared engines built once in Phase 0, and wherever possible the database enforces them, so a missed check in one screen cannot break them.

| Rule in the workflows | How it is built |
|---|---|
| Every patient carries a UHID | Postgres sequence through a `NumberSequence` service. Unknown emergency patients get a temporary UHID. A merge keeps the old record as `MERGED` with `mergedIntoId`. Each module's handler re-points its editable rows; rows frozen by design (signed notes, verified reports, receipts, drug registers) stay as they are and are read through `mergedIntoId`. Clashes with one-per-day or one-open-admission rules are listed for a person to resolve before the merge runs. |
| Every action is logged with user and time | Every write runs inside `withTx(ctx, fn)`, which first calls `set_config('app.user_id', …, true)`. Generic triggers stamp `createdById` / `updatedById` and timestamps, and write an `audit_event` row (partitioned by month, with a default partition and partitions made three months ahead). Auditing is set per table: a changed clinical field is recorded by name and hash, not copied, so the audit log does not become a second store of patient data; append-only ledgers get only the stamp. Opening a chart (once per session, patient and 15 minutes), printing and exporting write an access event, so the hospital can see who viewed a patient. The trigger raises an error if no user is set, so a forgotten context fails in tests, not silently in production; migrations, seeds and imports run as a named migration user. |
| Nothing is deleted, only amended | The runtime database role has no `DELETE` or `TRUNCATE`. Signed notes, verified reports and finalised bills are frozen by triggers. An amendment is a new version row with a reason; a bill is corrected by a credit or debit note. |
| Each record moves through fixed states | State machines are plain config objects in `shared/`, used by both API and UI. One transition service updates `WHERE id AND status AND version` (zero rows means a 409 conflict), runs the guards, writes `StatusHistory` and an outbox event, all in one transaction. |
| Every charge comes from something that happened | The event and its charge commit in the same transaction: `ChargeService.post(tx, {sourceType, sourceId})`. A unique key on `(sourceType, sourceId, entryType)` with `INSERT … ON CONFLICT DO NOTHING` makes double posting impossible without aborting the clinical write. A missing tariff never blocks care: the event saves with a charge exception that billing prices from its queue. A SQL view lists "done but not billed". |
| A red flag is a rule the MS can change | Signals are registered in code; the MS edits thresholds, owners and severity in a screen. Each change is a new dated version, and each red flag records the version it fired under, so old digests stay reproducible. |
| An alert not acknowledged goes one level up | The `Alert` row is written in the source transaction. A deferred pg-boss job fires at the acknowledgement deadline and escalates along an `EscalationPolicy` (unit in-charge, HOD, MS). |
| Midnight census, day close, 9:00 digest | pg-boss cron jobs in Asia/Kolkata. Each run claims a `JobRun` row with a unique (job, date) key as a lease that a heartbeat extends, so two workers cannot run it at once and a crashed run can be taken over. Jobs compute "as of" a time from timestamped records and write under unique keys, so a late, repeated or caught-up run gives the same answer. An hourly sweeper catches up missed runs, and an alarm fires if a required run (such as yesterday's census) has not succeeded by its deadline. |
| Clinical thresholds are the hospital's choice | Vital ranges, early-warning scale, dose ranges, critical values and triage targets are versioned masters that clinicians approve. Each result stores the master version it was checked against. Nothing clinical is hard-coded. |
| Unsafe concurrent actions are blocked | Postgres does it: an exclusion constraint stops a bed from holding two stays at once; `CHECK (qty >= 0)` and row locks stop stock going negative; an exclusion constraint stops two tariffs for the same service and period from overlapping, and two bookings of one machine slot. |

Two more conventions apply everywhere:

- **Money** uses Prisma `Decimal` end to end and travels as strings in JSON. Never put money through a JavaScript `number`.
- **Time** is stored as `timestamptz`. "Today", "midnight" and "day end" come from one helper using the hospital time zone, and SQL uses a `hospital``_today()` function, never `current_date`. Date-only values (service date, business date, census date) travel as `YYYY-MM-DD` strings, never JavaScript Date objects: Prisma would store the UTC date, so anything entered between 00:00 and 05:30 IST would land on the day before. A cashier's business date is the day the session opened; a duty date is the day the shift starts. Clock tests run at 18:29:59 and 18:30:00 UTC, either side of midnight in India.

## Data model

One PostgreSQL database, one Prisma schema split into a file per module, and about 300 models in seven groups. Everything clinical hangs off a single `Encounter` row (type OPD, EMERGENCY or IPD), so an admit decision, a lab order and a pharmacy sale all trace back to one visit.

| Module group | Core models | Guarantee the database enforces |
|---|---|---|
| Platform | User, Session, RefreshToken, Role, UserRole (unit-scoped), Department, Unit, Setting, AuditEvent, StatusHistory, OutboxEvent, Alert, AlertRule, EscalationPolicy, RedFlagRule, NumberSequence, JobRun, Attachment, Notification | No `DELETE` grant; audit triggers; monthly partitions on `audit_event` |
| Patients, OPD, emergency | Patient, PatientIdentifier (ABHA), PatientMerge, Allergy, DoctorSchedule, Appointment, Encounter, QueueToken, Vitals, ClinicalNote + versions, EncounterDiagnosis, Order, OrderItem, Prescription, Triage, MlcRecord, EmergencyDisposition | Trigram index for duplicate search; slot capacity by partial unique index; `CHECK` that emergency items are never held for payment; one current disposition per case |
| Admission, beds, inpatient | AdmissionRequest, Admission, Consent, BedClass, Bed, BedStay, Transfer, CensusRun, NursingObservation, EwsScore, MedicationOrder, MedicationAdministration, HandoverSession, DietOrder, OtBooking, OtCase, SurgicalChecklist, IcuChart, DeviceEpisode | A bed never holds two stays (exclusion constraint); bed states follow a transition table; a dose charted "given" needs a scan or an override reason; an OT case cannot close with the checklist incomplete |
| Diagnostics, discharge, records | LabTest, ReferenceRange, LabWorkItem, Sample, LabResult, LabReportVersion, CriticalValueLog, Machine, ImagingAppointment, ImagingStudy, ImagingReport, DischargeAdvice, DischargeSummary, ClearanceCheck, GatePass, LamaRecord, DeathRecord, ReferralOut, AbscondRecord, MrdChart, RecordRelease | Verified report versions cannot change; no double-booked machine slot; a critical value cannot close without a named acknowledger; required fields on every end-of-stay record |
| Billing and insurance | Service, Tariff + TariffRevision, Package, Panel, PatientAccount, Charge, CashierSession, Receipt, Bill, BillLine, Discount, Refund, DayClose, InsurancePolicy, Claim, PreAuth, ClaimEvent, Settlement, Deduction | One charge per source event; no overlapping tariffs; a finalised bill is frozen; approver differs from requester |
| Pharmacy and stores | Generic, Item, Store, ReorderLevel, Vendor, RateContract, Indent, PurchaseOrder, GoodsReceipt, Batch, StockLedger, StockBalance, StockTransfer, Dispense, ControlledDrugRegister, Bounce, Return, StockCount, StockAdjustment | Append-only ledger; stock never below zero; batch rows locked in a fixed order |
| HR, facilities, quality, MIS | Staff, Designation, ProfessionalRegistration, RosterPeriod, AttendancePunch, LeaveRequest, TrainingCompletion, StaffExit, Asset, PmTask, Breakdown, MaintenanceRequest, HousekeepingTask, BmwLog, Licence, Incident, ReviewCase, CorrectiveAction, FeedbackResponse, Complaint, KpiDefinition, DailySnapshot, Digest, ScorecardRun | Registration verifier differs from the person who entered it; raw biometric punches are unique and immutable; frozen daily counts are insert-only |

Decisions that keep the groups consistent:

- **One encounter spine.** Other tables reference `encounterId`. A copied `patientId` is allowed only if the module registers a merge handler; a CI test fails on any `patientId` column without one.
- **One midnight census.** Inpatient's `CensusRun` is the only census. Billing posts bed-day charges from its rows and MIS reads the same rows, so occupancy and room charges cannot disagree.
- **Charges are created in the same transaction as the event**, through one ChargeService.post(tx, …) and priced at once from the tariff: an OPD order when placed, an IPD test when the sample is collected or the study done, a dispense, a census bed-day, an OT case at close. Charge rows are append-only (a cancellation is a reversal row) and unique on (sourceType, sourceId, entryType), with one shared list of source types. Bed-days are keyed on (admission, date), so re-running a census posts only corrections, never a second day. The alternative, an event inbox priced later by the worker, decouples billing more but still needs a synchronous price for the OPD counter; one write path is simpler for a small team. Billing is the only owner of prices: pharmacy passes the batch MRP and cost, and billing applies the MRP ceiling.
- **Audit columns are stamped by the database trigger**, not by a Prisma extension, because triggers also catch `updateMany` and raw SQL. `createdById` has a database default read from `app.user_id`, so Prisma does not demand it on create, and the trigger sets `updated_at` from the database clock instead of Prisma's `@updatedAt`. A Prisma Client extension (`$extends`) only makes `delete` and `deleteMany` throw early with a clear message. Status columns are guarded the same way: a trigger rejects a status change unless the transition service has set a transaction-local flag, because Prisma extensions miss nested writes.
- **Rules Prisma cannot express** (exclusion and `CHECK` constraints, partial indexes, triggers, grants, partitions, `pg_trgm`) live in hand-written SQL migrations (`prisma migrate dev --create-only`). CI runs `prisma migrate diff` to catch drift, and a script over the Prisma schema checks that every field maps to a snake_case column and every `patientId` column has a merge rule. Enum names carry a module prefix (two modules both wanted `TransferStatus`), state enums are generated from the shared state machines, and lists the hospital edits (bounce reasons, schedule classes) are lookup tables, because PostgreSQL cannot easily remove an enum value.

**Transactions are short and retried whole.** Any error, a unique violation included, aborts a PostgreSQL transaction, so code cannot catch Prisma's `P2002` and carry on. Idempotent inserts use `ON CONFLICT DO NOTHING`, and a `withTxRetry` helper reruns the whole callback on unique, serialization and deadlock errors. Prisma's interactive transactions time out after 5 seconds by default: request paths set their own short limit, and long jobs use `withJobTx` and work in chunks (the census per unit, the dose schedule per batch of orders). A lint rule bans password hashing, PDF rendering and HTTP calls inside a transaction. Each process (API, worker, pg-boss, rate limiter, LISTEN connection) has a written connection budget against `max_connections`.

A sample of the schema: the encounter spine and the bed stay, with the migration that makes double allotment impossible.

```prisma
model Encounter {
  id            String          @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid  // random v4: reveals nothing
  encounterNo   String          @unique @map("encounter_no")
  type          EncounterType   // OPD | EMERGENCY | IPD
  status        EncounterStatus
  version       Int             @default(0)   // optimistic locking
  patientId     String          @map("patient_id") @db.Uuid
  patient       Patient         @relation(fields: [patientId], references: [id])
  departmentId  String          @map("department_id") @db.Uuid
  unitId        String          @map("unit_id") @db.Uuid
  doctorStaffId String?         @map("doctor_staff_id") @db.Uuid
  serviceDate   DateTime        @map("service_date") @db.Date  // hospital-local date, sent as YYYY-MM-DD
  isMlc         Boolean         @default(false) @map("is_mlc")  // details live in mlc_record, no relation field
  orders        Order[]
  createdAt     DateTime        @default(now()) @map("created_at") @db.Timestamptz(6)
  createdById   String          @default(dbgenerated("(current_setting('app.user_id'))::uuid")) @map("created_by_id") @db.Uuid
  updatedAt     DateTime        @default(now()) @map("updated_at") @db.Timestamptz(6)  // set by trigger
  updatedById   String?         @map("updated_by_id") @db.Uuid                         // set by trigger

  @@index([doctorStaffId, serviceDate, status])
  @@map("encounter")
}

model BedStay {
  id          String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  admissionId String    @map("admission_id") @db.Uuid
  bedId       String    @map("bed_id") @db.Uuid
  bedClassId  String    @map("bed_class_id") @db.Uuid  // copied at start: sets the room tariff
  startedAt   DateTime  @map("started_at") @db.Timestamptz(6)
  endedAt     DateTime? @map("ended_at") @db.Timestamptz(6)
  voidedAt    DateTime? @map("voided_at") @db.Timestamptz(6)
  bed         Bed       @relation(fields: [bedId], references: [id])

  @@index([bedId, startedAt])
  @@map("bed_stay")
}
```

```sql
-- hand-written migration
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE bed_stay ADD CONSTRAINT bed_stay_no_overlap
  EXCLUDE USING gist (bed_id WITH =, tstzrange(started_at, ended_at, '[)') WITH &&)
  WHERE (voided_at IS NULL);

ALTER TABLE stock_balance ADD CONSTRAINT stock_never_negative
  CHECK (qty_on_hand >= 0);

REVOKE DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public FROM his_app;
```

## Code layout and API conventions

One repository with npm workspaces holds three folders: `backend/` (the Express API and the background worker), `frontend/` (the React app) and `shared/` (zod schemas, permission codes, error codes, date rules and state machines). Each rule is written once in `shared/` and used by both server and screen.

```text
his/
  package.json              npm workspaces: shared, backend, frontend
  backend/
    prisma/schema/<module>.prisma   one file per module
    prisma/migrations/      Prisma's generated SQL, plus hand-written SQL for what
                            Prisma cannot express (grants, triggers, functions)
    scripts/                bootstrap, seed, drift check
    src/
      app.js                middleware order; mounts one router per module
      server.js             start-up checks, graceful shutdown
      worker.js             starts pg-boss and registers every feature's jobs
      platform/             cross-cutting, no hospital rules
        auth/  authz/  db/  http/  seed/
        audit/  transitions/  numbering/  alerts/  outbox/
        jobs/  files/  printing/  sse/  settings/
      modules/
        billing/
          index.js          public API: the only file other modules import
          billing.router.js mounts each feature's routes under /api/v1/billing
          features/
            receipts/
              receipts.routes.js    URL, permission, validation by the shared contract
              receipts.service.js   rules; takes ctx and the transaction client
              receipts.repo.js      Prisma queries for this feature only
              receipts.policy.js    unit scope and record checks
              receipts.jobs.js      scheduled work, if the feature has any
              receipts.test.js      Supertest against a real Postgres
            refunds/  bills/  day-close/  tariffs/  insurance/
          internal/         code that several billing features share (pricing)
        patients/  opd/  emergency/  inpatient/  diagnostics/
        pharmacy/  operations/  mis/
    test/                   fresh test database per run, shared helpers
  frontend/
    src/
      app/                  router, providers, layout, idle lock
      features/
        platform/auth/      login, password change, session provider
        billing/
          receipts/
            routes.jsx      lazy route and the permission it needs
            api.js          TanStack Query hooks over the shared contract
            ReceiptForm.jsx  ReceiptList.jsx
          refunds/  bills/  day-close/
        opd/registration/  opd/queue/  inpatient/bed-board/  ...
      shared/               fetch wrapper, error screens, formatters
      ui/                   PatientBanner, scanner hook, print templates
  shared/
    src/
      contracts/billing/receipts.js   zod schemas used by both API and web
      permissions.js  problems.js  dates.js
      state-machines/  settings/  money/
```

Code is grouped **by feature, not by layer**. A feature is one workflow step or screen family (receipts, bed allotment, dispensing). Its route, service, queries, checks, jobs and tests sit in one API folder, its screens in the matching web folder, and its zod contract in one shared file. Adding refunds then touches three places, and a reviewer sees the whole change together. The Prisma schema stays one file per module, not per feature, because features in a module share tables (receipts and bills both read charges).

| Module | Feature folders |
|---|---|
| platform | auth, users-roles, workstations, approvals, alerts, audit-explorer, jobs-monitor, settings |
| patients | registration, duplicate-check, merge, identifiers (ABHA), allergies |
| opd | appointments, queue, vitals, consultation, orders, prescriptions |
| emergency | triage, ed-board, mlc, disposition |
| inpatient | admission-requests, admissions, beds, transfers, census, nursing, medication-orders, medication-administration, handover, diet, ot, icu |
| diagnostics | lab-collection, lab-results, radiology, critical-values, discharge, gate-pass, records-release |
| billing | tariffs, accounts, charges, cashier-sessions, receipts, bills, discounts, refunds, day-close, insurance |
| pharmacy | items, goods-receipts, stock, indents, dispensing, returns, controlled-drugs, stock-counts |
| operations | staff, rosters, attendance, leave, training, staff-exit, assets, maintenance, housekeeping, waste, incidents, feedback, licences |
| mis | kpis, snapshots, red-flags, digest |

Why not folders by layer (`controllers/`, `services/`, `repositories/`): every change spreads across all of them, and module boundaries cannot be checked by path. The cost of feature folders is deciding where shared code goes. The rule: it moves to the module's `internal/` when a second feature needs it, not before.

Import rules, checked in CI by an ESLint boundaries rule (or dependency-cruiser), keep the monolith splittable later without paying for microservices now:

- A feature imports its own files, its module's `internal/`, `platform/` and `shared/`.
- Features in one module call each other's service, never each other's repository.
- Another module is reached only through its `index.``j``s`, whose service functions take the caller's transaction client (`tx`).
- `platform/` never imports a module.
- In the web app a feature imports `shared/` and `ui/`; a widget another feature needs (the bed picker on the admission screen) is exported from its feature's `index.``j``s`.

API conventions:

- **Routes**: REST under `/api/v1`, nested where ownership is clear (`/api/v1/encounters/:id/orders`).
- **Validation**: the shared zod schema checks every body, query and parameter; React Hook Form uses the same schema.
- **Errors**: RFC 9457 `application/problem+json` with a stable `code`, the `requestId` and field-level errors. Express 5 passes rejected async handlers to the error middleware by itself.
- **Lists**: cursor pagination (`{data, page: {nextCursor}}`) for large lists; offset only for small admin lists.
- **Retries**: an `Idempotency-Key` header is required on every POST that creates money, clinical or stock records. The same key with a different body returns 422; ward Wi-Fi retries and double clicks cannot create a second receipt or dispense.
- **Concurrency**: every stateful record carries `version`; a stale update returns 409 and the screen reloads.
- **Formats**: decimals as strings, timestamps in ISO 8601 with offset.
- **Plumbing**: helmet for headers, pino JSON logs with request ids and patient data redacted, prom-client metrics.
- **Identifiers**: every primary key is a random UUIDv4 from `gen_random_uuid()`, so an id in a URL or API response cannot be guessed, counted or dated (a time-ordered UUIDv7 would show when an admission happened). This is a second layer only: the real protection is the permission and unit-scope check on every request, tested with guessed ids. Printed numbers (UHID, IP number, bill number) are labels, never credentials: no screen or patient page accepts one alone, patient pages use a random link token plus OTP, and number lookups are rate-limited and logged.

Frontend conventions:

- Vite, React and plain JavaScript (ES modules). React Router routes are lazy-loaded per feature and declare the permission they need. TanStack Query holds server data, TanStack Table the grids. Pick one component library for keyboard-heavy data entry (Mantine or shadcn/ui) and keep it.
- One fetch wrapper adds credentials, the CSRF header and the idempotency key, parses problem+json and runs the single-flight token refresh.
- Every patient screen shows the same banner: name, UHID, age and sex, bed, allergies, and the MLC flag where the user may see it.
- Live boards (OPD queue, bed board, emergency board) poll every 10 to 30 s at first. Later they use Server-Sent Events fed by Postgres `LISTEN/NOTIFY` on a dedicated `pg` connection, because Prisma cannot `LISTEN`; the event only tells the screen to refetch. The hub closes a stream when its session is revoked or its permissions change, and flushes its caches when the LISTEN connection reconnects. The client refreshes and reopens with backoff, because a browser `EventSource` gives up after a 401. nginx turns off buffering and gzip for event streams.
- Printing: HTML and CSS templates with bwip-js barcodes drawn as `<img>` data URLs rather than injected SVG, and Chrome kiosk printing on token and label stations. Server-side PDFs come from headless Chromium in its own container, with JavaScript and network access off and no database credentials. Uploads refuse SVG and HTML and are served as downloads with `nosniff`. CSV exports prefix any cell that starts with `=`, `+`, `-` or `@`, so Excel does not run it as a formula. Direct ZPL to network label printers comes later.
- Barcode scanners run in keyboard-wedge mode; a shared hook tells a scan from typing.

## Phases

Seven phases, each ending in something real staff use in production. Every workflow step in the source document lands in exactly one phase. Estimates are engineer-weeks (EW) with 20% contingency, about ±30%, and are re-planned after Phase 0 from measured velocity.

### Phase 0 · Foundation, staff identity and the shared spine

10 weeks, 34 EW. HR and IT use the platform for real, and every shared engine is proven against real PostgreSQL before any patient data enters.

- **Weeks 1–2 spikes**, each recorded as a decision: Prisma Migrate alongside hand-written SQL (partitions, exclusion constraints on the chosen PostgreSQL major, triggers, grants); pinned Prisma, driver adapter and pg-boss versions; transaction timeouts and the connection-pooling mode; argon2 on the target OS.
- **Base**: monorepo; CI with boundary lint rules, a real Postgres test database, drift check and Playwright; five environments; same-origin proxy; database roles, `withTx`, `withTxRetry`, audit triggers, partitioned `audit_event`. Before any patient data: highly available PostgreSQL with a tested failover, encrypted database and backup volumes, a secret store with rotation runbooks for signing keys and passwords, a breach-response runbook written with legal, and synthetic or masked data only outside production.
- **Auth and access**: the full login design above, RBAC with unit scope, TOTP for IT admins.
- **Shared engines**: transition service, numbering, pg-boss with `JobRun`, outbox, attachments, Settings, print templates for token, UHID sticker and wristband.
- **HR identity**: Staff, Designation, professional registration verified by a second person, roles derived from designation, exit cut-off job.
- **Thin spine**: Patient, Encounter, Order with the charge hook stubbed. A reference "hello module" is published by week 4 so every stream builds the same way.

Covers Hospital HR 1, 2, 7, 8. Goes live for HR and IT only, with no patient data.

Done when: a write without user context fails; `DELETE` as the app role fails; a replayed refresh token marks the session compromised, while two tabs refreshing together, or a refresh whose response was lost, stay logged in; a POST without the CSRF token gets 403; login is refused at 00:00:01 after the last working day; a record saved at 00:30 IST carries that day's date; a point-in-time restore and a failover to the standby each finish within the agreed recovery time.

### Phase 1 · Walk-in OPD: register, consult, order, bill, dispense

24 weeks, 70 EW. A walk-in OPD patient is handled entirely in the portal, and every order and dispense carries its charge.

- **Front office**: search, trigram duplicate check, UHID (legacy numbers kept as `LEGACY_MRN`); visit type with the fee taken from the tariff (the API has no price field); token after the payment check; per-doctor queue; vitals flagged against clinician-approved ranges.
- **Consultation**: signed, versioned notes; ICD-10; orders blocked until the allergy list is reviewed; orders with priority; e-prescription with allergy, duplicate and dose-range checks, showing "no rule" where none exists.
- **Billing**: service catalogue, maker-checker tariffs, panels, doctor fees; OPD bill and receipt (card and UPI references typed in); discounts and refunds through an approvals inbox; cashier sessions; day close; export to accounts.
- **Pharmacy**: item master and formulary; the stock ledger engine; vendors and rate contracts; purchase orders and goods receipt; OPD dispensing with H1 and narcotic registers written in the same transaction; bounces; near-expiry list.
- **Platform**: alert engine and approvals inbox; operations board with OPD waiting time and unpaid orders.
- **Bridges**: lab and radiology work from printed requisitions closed at a scan desk; the admission desk sees requests but admits on the current process.

Two Phase 1 choices to settle before build. **Stock**: vendors deliver straight to the OPD pharmacy through portal goods receipts, and the main store stays on the old system until Phase 2 (the alternative pulls indents and transfers, about 2.5 EW, into Phase 1). Stock adjustments cannot be used to bring stock in. **Money**: IPD deposits still on the old process are taken at portal counters as a legacy receipt type, so day close covers every rupee. Departments not yet on e-consultation have their paper requisitions entered as portal orders on the doctor's behalf, with the scan attached, so their charges flow normally.

Covers Front office 2–11, Admission 1, Billing 1, 2, 5, 7, 8, Pharmacy 1, 3, 4, 6, 8, 10, alerts and day close.

Goes live in waves around weeks 30–33. During a 2-week single-counter pilot the other counters search the portal read-only before issuing a number, so no patient gets two UHIDs; then all registration and cashier counters switch together over a weekend. The OPD pharmacy switches whole after a full stock count. Consultation starts with 2–3 doctors, then one department every 1–2 weeks. Before the first counter: highly available PostgreSQL with tested failover, an on-call rota, and an outside penetration test of login, CSRF, access to records by guessed ids, uploads and PDFs.

Done when: the nightly order-to-charge check shows 0 mismatches on the first 10 pilot days; day close matches receipts to the rupee on 5 days in a row; 50 parallel dispenses against the last 10 units dispense exactly 10; every H1 dispense has exactly one register row; duplicate detection is measured on at least 200 labelled real pairs and accepted by the front-office in-charge.

### Phase 2 · Emergency and inpatient spine

26 weeks, 72 EW. Every emergency arrival and new admission runs in the portal, the IPD bill builds itself, and every stay ends in exactly one recorded way.

- **Emergency**: quick registration with temporary UHID, triage, ED board, MLC register with restricted reads, five dispositions, merge of temporary into permanent UHID.
- **Admission and beds**: consent by scan, bed board, row-locked allotment behind the exclusion constraint, reservations, transfers, wristbands, ward census, the midnight census, diet list, housekeeping tasks raised from bed events.
- **IPD billing**: estimates, deposits, low-balance alerts, bed-day charges from the census, packages, interim and final bills with every guard, credit and debit notes, refunds.
- **Insurance**: a manual tracker for eligibility, pre-auth rounds, queries, enhancement, final approval, submission, settlement and deductions by reason.
- **Discharge and other ends**: advice clock, signed summary, clearances, two readiness checks, one before the bill is finalised (no pending orders, returns or charges) and one before the gate pass (signed summary, clearances, bill settled or insurer-approved); LAMA, death, referral and absconded records. The bed stay ends at the gate-pass exit scan (after a death, when the body leaves). The final bill records the date it is billed through and the bed-day job skips those days, so a patient billed at 22:00 who leaves at 00:30 gets no late charge.
- **Pharmacy**: main store, IPD pharmacy and ED sub-store; indents; two-step transfers; IPD dispensing from scanned paper drug charts (a bridge approved by the MS and the pharmacy committee); returns credited at the original price.
- **Platform**: MLC policy with row-level security on the MLC table, break-glass with a per-grant list of the records opened for its review, live boards over SSE, TOTP for MS and HR, a second penetration test of the new paths, and a full disaster-recovery drill before cut-over.

The portal starts producing documents that leave the hospital in this phase, so a minimal release-of-copies log comes now (about 2 EW: request, legal basis, consent, approval), and each insurer document pack is logged as a release. Paper-chart dispensing still creates a transcribed medication order that passes the safety checks and a recorded pharmacist verification, so every dispense references a verified order. The discharge prescription is signed on the inpatient encounter and checked like an OPD one. Summary sections whose data is still on paper are typed in and marked as transcribed.

Covers Emergency 1–7, Admission 2–8, Inpatient 7, planned discharge 1–6 and the other ways a stay ends, Billing 3, 4, 6, Insurance 1–6, Pharmacy 2, 5, 9 and housekeeping.

Goes live hospital-wide at one fixed time around week 50 (for example 00:00 on a quiet weekday), after two dress rehearsals. It cannot be piloted on a few wards: a partial bed board or census cannot be trusted. Current inpatients are imported as bed stays and finish billing on the old process. Portal charges on their accounts (dispenses, returns, OT items) go to a daily reconciliation export owned by the billing head, and their gate pass accepts the old system's bill number. The cut-over is finished when no such patients remain.

Done when: 20 parallel allotments of one bed give exactly 1 success; the census run 3 hours late is identical to the on-time run, and a superseding census posts only corrections; a cashless discharge completes (final bill, then insurer approval, then gate pass); the final bill is refused for each guard (pending order, pending return, unposted charge, missing bed-days); 30 parallel-period bills match the billing desk's manual bills, with every difference signed off; every ended admission has exactly one end record; the penetration test has no open critical or high findings.

### Phase 3 · Diagnostics, patient SMS and the 9:00 digest

20 weeks, 56 EW. No result reaches a doctor until it is verified, every critical value is acknowledged by name or escalated to the MS, and the president receives the 9:00 digest.

- **Lab**: masters approved by pathologists; labels printed only after an ID check; receive, reject and recollect; manual result entry with reference ranges and delta checks; technician then pathologist verification; immutable report versions; critical value log with escalation.
- **Radiology**: machine calendar without double booking, contrast guard, templated reports. Images are found on the existing PACS by accession number until Phase 6.
- **Biomedical assets** with downtime, which blocks the machine calendar.
- **Patients**: DLT-registered SMS, report links protected by OTP, appointments with reminders. Patient pages run on their own hostname with their own cookies and no route to the staff API, so staff cookies never reach them. Link tokens are kept out of server logs, and each link locks after repeated wrong OTPs.
- **MIS**: 10–15 provisional KPIs signed by the MS, including OPD-to-IPD and emergency conversion, frozen daily snapshots, the red-flag engine, the digest; death and LAMA review queue with its 7-day limit, and a referral review queue with a limit the hospital sets; licence calendar.

Covers Front office 1, Lab 1–7, Radiology 1, 2, 3, 5, biomedical equipment, licences, death and LAMA review, the daily digest and the midnight, morning and 9:00 steps of the daily cycle.

Collection, reception and accessioning switch for every lab section at once, because one tube carries tests from several sections; result entry then moves one section at a time with a 1-week parallel run each; radiology one modality at a time; the digest runs 2 weeks in shadow to the MS before it reaches the president.

Done when: clinician screens return only released reports; in a clock test an unacknowledged critical value reaches the MS; at least 300 results per section match paper with 0 unexplained differences; the digest is sent by 9:00 on 10 days in a row; a back-dated edit appears as a restatement and the frozen value stays unchanged.

### Phase 4 · Closed-loop medication, inpatient care, OT, ICU, medical records

21 weeks, 51 EW. Wards move from paper drug charts to the full closed loop one at a time, and MRD codes and closes every ended stay.

- **Ward care**: rounds with a not-seen flag to the HOD, nursing charts, the hospital's early-warning scale with alerts, handover acceptance.
- **Medication loop**: orders frozen after signing; pharmacist verification, with a second pharmacist for high-alert drugs; dispensing only from verified orders, with per-patient labels; dose schedule generated 48 h ahead; bedside scan that blocks wrong patient, drug or time; missed doses listed at shift close.
- **OT and ICU**: booking confirmed only after the pre-anaesthetic check and consent; sign-in, time-out and sign-out enforced at case close; consumables charged from what was used; hourly ICU charts and device days.
- **Stores and records**: ward, OT and ICU sub-stores; full stock count; MRD completeness check, ICD-10 coding, closure that locks the encounter, release-of-copies log.

Covers Inpatient 1–6 and 8–10, Pharmacy 7 and medical records.

Goes live ward by ward, with the whole medication loop switched on together so no ward runs half on paper: one medical ward for 4 weeks, then 1–2 wards every 2 weeks. OT starts with one theatre; ICU follows once two wards are stable. Each ward needs a scanner at every medication point, a passed Wi-Fi survey and an IPD label printer first.

Done when: a dose for patient B scanned against patient A's wristband is blocked, both in tests and on each ward's own scanners; scan compliance meets the Nursing Superintendent's target for 2 weeks before the next ward converts; an OT case cannot close with the checklist incomplete, even through raw SQL; each OT consumable used produces exactly one stock movement and one charge; an MRD chart cannot close without a principal diagnosis.

### Phase 5 · Workforce, facilities, quality and patient voice

14 weeks, 35 EW.

- **Workforce**: staffing norms; rosters published only with each shortfall acknowledged; attendance from CSV or manual marking first; leave and swaps with a cover check; mandatory training.
- **Facilities**: maintenance requests with escalation and repeat-fault flags; biomedical waste logs and handovers.
- **Quality**: incidents (confidential by default), corrective actions, feedback by SMS and QR with low scores opening complaints.
- **Governance tools**: audit explorer, patient access log, daily audit seal.
- **Follow-ups**: insurance coverage rules, claim packs, ageing reports; duplicate-patient review queue.

Covers Hospital HR 3–6, maintenance, biomedical waste, incidents, feedback and complaints, Discharge 7 and the shift-change roster check. Nursing rosters go first; attendance runs alongside the paper register for one pay period.

Done when: re-importing a punch file adds 0 punches; a critical maintenance request past its time limit escalates; a serious incident alerts the MS in the same transaction; the audit seal chain verifies over 30 days and breaks on a tampered row.

### Phase 6 · Monthly MIS, scorecards and integrations

17 weeks, 45 EW.

- **MIS**: the full KPI dictionary from the companion document, signed; the monthly pack, quality indicators and doctor scorecards, released to each doctor first.
- **Devices**: lab analysers through an interface engine; DICOM worklist and PACS linking.
- **Partners**, each when the vendor or partner is ready: biometric devices, ABDM ABHA, NHCX, accounting posting, card and UPI terminals, direct label printing, optional single sign-on.
- **Hardening**: load test at full volume, read replica for reports (MIS reads de-identified views), a repeat disaster-recovery drill.

Covers Radiology 4, monthly MIS and the day-1 cycle. The first monthly pack runs in shadow beside the manual MIS. Each integration goes live after a parallel run, with the manual path kept as fallback.

Done when: no KPI shows a number without a signed definition; the first analyser's 2-week parallel run shows 0 mismatches and nothing is released automatically; a disaster-recovery restore meets the agreed recovery time and data-loss limit.

Every temporary bridge (printed requisitions, paper-chart IPD dispensing, manual OT charges, the manual claim tracker, typed card and UPI references) is a named mode with a per-unit flag, an exception report, an owner and the phase that retires it. The steering committee reviews that list monthly.

## Testing, data and validation

The most important rules live in Postgres, so tests run against a real Postgres with the real migrations, never against mocks. No real patient data enters development, test or training.

| Layer | Tool | What it proves |
|---|---|---|
| Unit | Vitest | State machines, price resolution, FEFO batch picking, early-warning scoring, dose checks, date helpers around 23:59 and 00:00 hospital time |
| Database guarantees | Vitest + a real Postgres test database, rebuilt from the migrations each run | Each guarantee has a test that tries to break it: two concurrent allotments of one bed (one must fail), two dispenses of the last strip, a charge posted twice, a `DELETE` as the app role, a write with no user context |
| API and access | Supertest | Every route with a permitted user, a user without the permission, and a user outside the unit (guessed ids must return nothing) |
| Journeys | Playwright | The PDF's paths end to end: walk-in OPD visit to dispense; unknown emergency patient to admission; admission, transfer, discharge, gate pass; critical lab value escalating to the MS |
| Security | OWASP ZAP baseline, dependency audit | Run in CI; outside penetration tests before the Phase 1 go-live, before the Phase 2 cut-over and before patient pages open in Phase 3 |
| Load | k6 | OPD morning peak with boards polling; midnight jobs over a year of synthetic data |

Data:

- **Synthetic seed data only**: generated patients, fake phone numbers, a year of encounters for load tests. Health data is personal data under the DPDP Act 2023; the hospital's legal team should confirm what that requires.
- **Master data is its own workstream**: service tariffs, item master with opening batches, lab tests with reference ranges, beds and bed classes, staff and designations. Each loads through CSV import with validation and maker-checker approval, and the owning department signs it off before go-live. Wrong prices or empty dose ranges on day one cost more trust than missing features.

How success is measured:

- Each phase's exit criteria are run in the training environment by the people the workflow names (front office, nurses, pharmacists, cashiers), not only by developers.
- Billing and stock go live after a parallel run: portal bills compared with the current method, and the stock ledger compared with a physical count.
- Before go-live, measure the current process for the numbers the plan should move: OPD registration time, waiting time, charges missed ("done but not billed"), missed doses, bed turnaround, day-close variance. Without that baseline, no improvement can be shown.

## Deployment and operations

The portal is the hospital's only system, so the database is its single point of failure. High availability with tested failover, encrypted backups and a rehearsed restore come before the first patient go-live in Phase 1, not after.

- **Processes**: the API, the worker and a reverse proxy (nginx or Caddy) that terminates TLS, serves the built React app, proxies `/api`, and leaves the SSE path unbuffered over HTTP/2. Ship each as a Docker image. Only the proxy is reachable from outside, on port 443. The API, worker and database sit on a private network, and the database accepts connections only from the app hosts. If a CDN or web application firewall fronts the site, the server accepts traffic only from it, so nobody can bypass it by finding the server's address. Administrators reach servers only through a VPN or bastion host with two-factor login. Outbound traffic is limited to the services the portal calls (SMS, email, ABDM, NHCX), and the PDF renderer gets none.
- **Environments**: local (docker compose with Postgres, Mailpit, api, worker, web), CI, staging, a training copy with synthetic data reset nightly, and production.
- **Database**: a supported PostgreSQL major pinned at project start, a hot standby with automatic failover (for example Patroni), WAL archiving with point-in-time recovery (for example pgBackRest), encrypted volumes and backups with separate keys, and a monthly restore drill that includes decryption. Four roles: `his_owner` runs migrations, `his_app` is the runtime role without `DELETE`, `his_report` is read-only for MIS, and `his_maint` runs the few named clean-up jobs.
- **Releases**: CI runs migrations as `his_owner` before the new app version starts. Pin major versions of Prisma, pg-boss and Express, and upgrade them deliberately; each has changed its API across majors.
- **Pooling**: size Prisma's pool per process. PgBouncer in transaction mode is compatible with the audit design because `set_config(…, true)` lasts one transaction, but `LISTEN` needs a direct connection.
- **Monitoring**: request latency, job lag, outbox backlog and alert acknowledgement times as metrics; a job monitor screen; alarms if the midnight census has no successful run or the 9:00 digest has not gone by 9:15.
- **Downtime procedure**: a printed downtime kit (registration slips, medication charts, sample request forms) and a back-entry screen afterwards. Back-entries carry the real event time, a reason, and a late-entry flag.

Hosting is still open: on-premises or cloud, how many sites, and what depends on the internet (SMS, email, ABDM, NHCX). Cloud hosting of health data also raises a data-residency question for hospital legal.

## Risks, trade-offs and open decisions

Most of the schedule risk is not code. Master data, hardware, legal confirmations and the missing KPI document gate more go-lives than engineering does, and Phase 2's hospital-wide cut-over is the largest single risk.

| Risk | What goes wrong | Mitigation |
|---|---|---|
| Phase 2 cut-over cannot be piloted | Five module groups switch at once; a failure stops emergency and admissions | Two dress rehearsals, a go/no-go checklist, a 2-week rollback to paper census and legacy billing, fewer planned admissions that day, a full disaster-recovery drill first (high availability is live from Phase 1) |
| Master data not ready | Wrong prices or empty safety checks on day one; "no rule" read as "safe" | Templates issued in Phase 0, coverage reports, owner sign-off as a go-live gate, explicit no-rule and no-range badges |
| Conventions not frozen by week 4 | Seven module streams build differently and rework follows | Reference module, lint rules, tech-lead review of each module's first migration |
| Prisma Migrate and hand-written SQL | Drift detection tries to drop constraints, triggers or partitions | Week 1–2 spike, all such objects in SQL migrations, drift check in CI |
| Concurrency bugs | Negative stock, a bed allotted twice, duplicate receipts | Database constraints as the backstop, fixed lock order, idempotency keys, concurrency tests on real Postgres |
| Alert fatigue | Reflexive overrides of medication checks; escalations ignored | Severity set per rule, override-rate reports, monthly review of noisy rules, few rules at the start |
| Hardware and Wi-Fi | Printers and scanners missing at counters, wards and medication points | Models chosen before start, a hardware test week in each phase |
| Outside lead times | TRAI DLT, ABDM, NHCX, PACS and analyser vendors set their own pace | Start DLT registration in Phase 0; manual bridges until each partner is ready |
| Duplicate patients | Transliterated names and shared family phones split history; a wrong merge is a safety event | Precision and recall measured on real labelled pairs; merges approved by a second person and reversible |
| Shared ward PCs | Actions recorded under the wrong person, or password sharing if timeouts are too short | Idle policy per workstation type, tuned in the pilot with nursing leadership |

Trade-offs this plan takes:

- **Modular monolith over microservices**: simple transactions across modules now; a module can still be split out later.
- **Application-level authorization over row-level security**: easier to write, test and explain; row-level security only on MLC tables.
- **Trigger-based audit over a Prisma extension**: catches every write path, at some cost in write speed and a strict `withTx` discipline.
- **JWT plus a server-side session check over a purely stateless JWT**: revocation in seconds, for one cached lookup per request.
- **Synchronous charges over an event inbox**: one write path and an immediate price at the counter, with billing more coupled to clinical writes.
- **Polling before Server-Sent Events**: fewer moving parts until the boards matter.
- **Random UUIDv4 keys over time-ordered UUIDv7**: ids reveal nothing about when or in what order records were made, at some cost in index locality on the largest tables, measured in the Phase 0 load test.

Decisions the hospital must make, and when:

Before Phase 0

- [ ] Governance: a full-time product owner, a steering committee chaired by the MS, who signs clinical and financial masters, and who decides go or no-go.
- [ ] Hosting: on-premises or cloud, data residency under the DPDP Act 2023, number of sites, who owns high availability and backups, recovery time and data-loss targets.
- [ ] One hostname for the app and the API, and the TLS certificate arrangement.
- [ ] Access policy: which roles use two-factor, whether authenticator apps may run on personal phones, idle timeouts per workstation type, whether access ends at the start or end of the last working day.
- [ ] Start TRAI DLT registration and agree the consent wording for patient SMS.
- [ ] Supply the KPI companion document, or name who signs provisional KPIs.

Before Phase 1

- [ ] UHID and IP number format and check digit, and whether printed numbers should be non-sequential so they do not reveal patient volumes; whether bill, receipt and refund numbers must be gapless and reset each financial year; GST applicability; accounting export format.
- [ ] Consultation fee and free follow-up rules, discount approval matrix, refund policy.
- [ ] Formulary, schedule classes, H1 and NDPS register formats, which dose checks are hard stops.
- [ ] Main-store scope for Phase 1, and printer and scanner models.

Before Phase 2 build (about week 28)

- [ ] Bed-day rules: transfer day, same-day discharge, day care, ward bed held during an ICU stay.
- [ ] What counts as a "pending order" that blocks the final bill.
- [ ] Minimum deposit and who may waive it (never for emergencies).
- [ ] MLC visibility scope, emergency consent deferral (ships switched off until legal confirms), and how a patient who leaves the ED before being seen is recorded.
- [ ] Formal approval of the paper-chart dispensing bridge and its end date per ward.

Later

- [ ] Who may override the kidney-function check for contrast studies (off by default) and who reviews referrals, before Phase 3.
- [ ] Procedure coding system, before Phase 4.
- [ ] Whether incident reports may be anonymous, before Phase 5. True anonymity needs the patient-facing host with no staff login, because otherwise the audit trail records the reporter.
- [ ] Who records healthcare-associated infections, before Phase 6.

Not in the source document, so each needs its own design if wanted: microbiology culture workflow, histopathology, blood bank, payroll, and medical device integration.
