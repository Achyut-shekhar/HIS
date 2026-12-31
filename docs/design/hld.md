# High-level design (HLD)

Checked against commit `de10916` on 2026-12-24. Counts, lists and names in this document were read from the code and the migrated database; where the existing documents say the same thing, this document summarises and links.

Part of the [design pack](README.md). Detail by module: [lld/](README.md#files). Tables: [er/README.md](er/README.md). Deep references: [architecture.md](../architecture.md), [database.md](../database.md), [security.md](../security.md), [configuration.md](../configuration.md), the [plan](../plan.md) and the [technical handover](../handover/technical-handover.md).

## 1. Purpose and scope

The HIS is a hospital ERP: one web portal in which front office, doctors, nurses, pharmacists, laboratory and radiology staff, cashiers, ward and OT staff, medical records, HR, facilities, quality and the hospital's management do their daily work, so that every order carries its charge, every action has a user and a time, and every second-person control is enforced by the system and not by habit. The scope is the hospital's own "complete workflows" document ([workflows.md](../workflows.md)): Front office and OPD, Emergency, Admission, transfer and beds, Inpatient care, Diagnostics, Discharge and the other ways a stay ends, Medical records, Billing and insurance, Pharmacy and stores, Hospital HR, Facilities, Quality and governance, and the daily and monthly cycle.

The system is a modular monolith: one Express API, one background worker and one small patient-facing server, all from one JavaScript codebase, over one PostgreSQL database; one React single-page app for staff and one small React page for patients. Why not microservices: almost every workflow crosses modules and needs one transaction (an order and its charge, a dispense and its stock movement, a discharge and the bed release); lint rules keep module boundaries so one module could be split out later ([plan](../plan.md#architecture)).

### 1.1 The seven phases and what is built

The plan has seven phases. The build followed the workflows document's own order, so some work of later phases came early; the table says where each phase stands.

| Phase (plan) | Content (plan) | State at this commit |
|---|---|---|
| 0 Foundation, staff identity, shared spine | Logins, roles, audit, approvals, numbering, jobs | Built, with gaps (see 1.3) |
| 1 Walk-in OPD | Register, consult, order, bill, dispense, day close | Built (slices 3 to 13); 35 Playwright journeys passed ([decision 0014](../decisions/0014-opd-integration-testing.md)) |
| 2 Emergency and inpatient spine | Emergency, admission, beds, discharge, IPD bill, merge, census | Built (slices 14 to 29) |
| 3 Diagnostics, patient SMS, 9:00 digest | Lab, radiology, SMS, digest | Lab, radiology and the digest built; patient SMS not built |
| 4 Closed-loop medication, OT, ICU, records | Medication loop, OT, ICU, medical records | Built (slices 20 to 23, 26) |
| 5 Workforce, facilities, quality | HR 3 to 8, facilities, incidents, feedback | Built (slices 30 to 35) |
| 6 Monthly MIS and integrations | KPIs, scorecards, outside connections | MIS built (slice 37); no outside connection built |

Built means: every row of every table in the workflows document has a screen, an API, a database rule and a test, except the items in 1.3. The full per-slice record is [phase-0-status.md](../phase-0-status.md) ("Done"); each slice has a decision record in [docs/decisions/](../decisions/) (0001 to 0041). The scale of the code at this commit: 758 API routes in 135 route files, 279 permissions, 34 approval kinds, 20 scheduled jobs, 319 Prisma models in 39 schema files and 234 migrations, 258 frontend routes.

### 1.2 Where each workflows section lives

| Workflows section | Module | LLD |
|---|---|---|
| Front office and OPD 1 to 11 | `opd`, with `patients`, `billing`, `pharmacy` | [opd](lld/opd.md), [patients](lld/patients.md) |
| Emergency 1 to 7 | `emergency` | [emergency](lld/emergency.md) |
| Admission, transfer and beds 1 to 8; Inpatient care 1 to 10 | `inpatient` (OT included) | [inpatient](lld/inpatient.md) |
| Diagnostics: Laboratory 1 to 7, Radiology 1 to 5 | `lab`, `radiology` | [lab](lld/lab.md), [radiology](lld/radiology.md) |
| Discharge 1 to 6, other ways a stay ends | `inpatient`, with `billing` | [inpatient](lld/inpatient.md) sections 9, 10 |
| Medical records | `records` | [records](lld/records.md) |
| Billing and insurance 1 to 8, cashless insurance | `billing` | [billing](lld/billing.md) |
| Pharmacy and stores 1 to 10 | `pharmacy` | [pharmacy](lld/pharmacy.md) |
| Hospital HR 1 to 8 | `hr`, platform admin | [hr](lld/hr.md), [platform](lld/platform.md) |
| Facilities | `facilities` | [facilities](lld/facilities.md) |
| Quality and governance | `quality`, `mis`, platform alerts | [quality](lld/quality.md), [mis](lld/mis.md) |
| Status reference and daily cycle | platform jobs, `inpatient`, `mis` | [platform](lld/platform.md) section 12 |

### 1.3 What is not built

The authoritative lists are [phase-0-status.md](../phase-0-status.md) ("Next, in order") and [open-decisions.md](../handover/open-decisions.md). In short:

- **Outside connections** (all unbuilt, see the context diagram): patient SMS (needs the hospital's DLT registration; the printed QR slip stands in), e-mail, laboratory analysers (HL7 or ASTM; results are keyed in), PACS and DICOM (Radiology step 4, images), ABDM, NHCX (insurance is a manual tracker), accounting export (the day close makes a CSV; the accounting package's format is open), biometric attendance devices (a punch file is imported by HR), card and UPI terminals (the cashier records the totals), payroll.
- **Workflows rows that need an outside link**: Discharge 7 (feedback by SMS after departure), the SMS reminder of an appointment (a reminder call is recorded by hand).
- **Platform gaps (Phase 0 items)**: a process supervisor and container images for the processes, CI (removed 2026-12-13), backups, high availability and monitoring, workstation enrolment (shorter idle timeouts for shared ward PCs), the shared engines still open (a transition service with status history, an outbox, attachments such as scanned certificates, print templates), a break-glass procedure, rotation of `TOTP_ENC_KEY`, purging of `job_run`.
- **Alerts for the rest**: the alert engine carries eight alert kinds; maintenance escalations, licence and duty alerts, renewals, early-warning scores and the overdue-job alarm are screens, records or red-flag signals, not engine alerts, and nothing is sent by e-mail or SMS.
- **Provisional clinical masters** the hospital's staff must sign: the triage scale, vital ranges, early-warning scale, dose rules, ICD-10 and procedure lists, the KPI definitions.
- **Testing still to do**: integration (Playwright) testing of the Phase 2 journeys; a security review of the later slices; load testing.

## 2. Context

Who and what the system talks to. Solid lines exist in the code; dashed lines to boxes marked "not built" are planned only.

```mermaid
flowchart LR
  subgraph People["People"]
    STAFF["Staff browsers: front office, doctors, nurses, pharmacy, lab, cashier, HR, IT, management"]
    PAT["Patients: a phone or a kiosk with the feedback slip"]
  end
  subgraph HIS["HIS (built)"]
    SPA["Staff web app: React, port 5173 in development"]
    PPAGE["Patient page: React, port 5175 in development"]
    API["API: Express, port 4000, /api/v1"]
    WORKER["Worker: pg-boss, no port"]
    PSERVER["Patient server: Express, port 4200, /papi/v1"]
    DB[("PostgreSQL 18")]
  end
  subgraph OUT["Outside systems (not built)"]
    SMS["SMS gateway"]
    MAIL["E-mail"]
    LAB["Lab analysers"]
    PACS["PACS and DICOM"]
    ABDM["ABDM"]
    NHCX["NHCX"]
    ACC["Accounting package"]
    BIO["Biometric devices"]
    POS["Card and UPI terminals"]
  end
  STAFF --> SPA
  SPA -->|"same origin /api, cookies"| API
  PAT --> PPAGE
  PPAGE -->|"/papi, no cookie"| PSERVER
  API --> DB
  WORKER --> DB
  PSERVER -->|"two SQL functions only"| DB
  API -.-> SMS
  API -.-> MAIL
  API -.-> LAB
  API -.-> PACS
  API -.-> ABDM
  API -.-> NHCX
  API -.-> ACC
  API -.-> BIO
  API -.-> POS
```

Notes: the staff app and the API share one origin (through the Vite proxy in development, through the reverse proxy in production), so the API has no CORS setup and cookies can use the `__Host-` prefix. The patient page has its own host name and its own server, and there is no code path from it to the staff API. When outside systems are connected, the plan says they call the API with service-account keys and never with a browser's cookies, and that device protocols stay out of Express (an interface engine in between).

## 3. Containers and deployment

### 3.1 Processes

| Process | Start (root `package.json`) | Port | Database login | What it does |
|---|---|---|---|---|
| API | `npm run dev:backend` (`backend/src/server.js`) | 4000 (`/api/v1`) | `his_app` | All staff requests; also reads the `his_auth` notifications (one `LISTEN` connection) |
| Worker | `npm run dev:worker` (`backend/src/worker.js`) | none | `his_app`, plus `his_maint` for purges and audit partitions | Runs every scheduled job through pg-boss; takes a lease in `job_run` for each run |
| Patient server | `npm run dev:patient` (`backend/src/patient-server.js`) | 4200 (`/papi/v1`) | `his_patient` | Opens a feedback slip and stores the answers; nothing else |
| Staff web app | `npm run dev:frontend` | 5173 (proxies `/api`) | none | Vite in development; a static build in production |
| Patient page | `npm run dev:patient-page` | 5175 (proxies `/papi`) | none | The patient's feedback page; its own static build (`frontend/dist-patient`) |
| PostgreSQL | local PostgreSQL 18 | | | One database (`his_dev` in development) |

The end-to-end tests use their own database `his_test_e2e` and ports 4100 and 5174.

### 3.2 Database roles

Five roles split the power ([database.md](../database.md), [security.md](../security.md)); `npm run db:bootstrap` creates them and writes the secrets to `backend/.env` (never committed).

| Role | Login | May do |
|---|---|---|
| `his_owner` | yes | Owns the schema; runs migrations and the console command that makes the first IT administrators; the running processes use the other logins |
| `his_app` | yes | The runtime role of the API and the worker's jobs: SELECT, INSERT and UPDATE (often only named columns); **no DELETE anywhere** |
| `his_maint` | yes | The worker's housekeeping only: DELETE on `refresh_token`, `rate_limit` and `idempotency_key`, and the audit-partition function |
| `his_report` | no (`NOLOGIN`) | SELECT on listed tables and report views, for the planned reporting; no code uses it yet |
| `his_patient` | yes | No table grants: EXECUTE on two `SECURITY DEFINER` functions (`his_feedback_open`, `his_feedback_submit`) |

Connection budget: one API process uses up to 13 connections (pool 10, 2 for rate limiting, 1 for `LISTEN`); one worker process up to 11 (`DB_POOL_MAX`, `WORKER_*` settings in [configuration.md](../configuration.md)).

### 3.3 Production shape as the plan intends (not built)

```mermaid
flowchart TB
  NET["Internet and hospital network"] --> RP["Reverse proxy: nginx or Caddy, TLS, port 443"]
  RP -->|"/ static build"| SPAB["Staff app files"]
  RP -->|"/api"| APIP["API"]
  RP -->|"own host name"| PPP["Patient server and page"]
  subgraph PRIV["Private network"]
    APIP --> PG[("PostgreSQL primary")]
    WRK["Worker"] --> PG
    PPP --> PG
    PG --> STBY[("Hot standby, WAL archive, encrypted backups")]
  end
  ADM["Administrators via VPN or bastion with two-factor"] --> PRIV
```

The plan: only the proxy is reachable from outside; the API, worker and database sit on a private network and the database accepts only the app hosts; each process ships as a Docker image; administrators reach servers only through a VPN or bastion host. None of this exists in the repository (no images, no CI, no proxy configuration). **Hosting is not decided**: on-premises or cloud, how many sites, data residency under the DPDP Act 2023, who owns availability and backups, recovery targets, the single host name and the TLS arrangement are open decisions ([plan](../plan.md#deployment-and-operations), [open-decisions.md](../handover/open-decisions.md)). A crashed process exits on purpose (a fresh one is safer than one in an unknown state); what restarts it depends on the hosting decision.

## 4. Modules and the dependency rules

```mermaid
flowchart TB
  subgraph PLAT["platform: engines that know nothing about hospital work"]
    direction LR
    AUTH["auth"] --- AUTHZ["authz"] --- ADMIN["admin"] --- APPR["approvals"] --- AUD["audit"] --- DBH["db: withTx"]
    HTTP["http"] --- IDEM["idempotency"] --- NUM["numbering"] --- JOBS["jobs"] --- ALR["alerts"] --- MAS["masters, settings, seed"]
  end
  subgraph MODS["modules: hospital work"]
    PATIENTS["patients"]
    BILLING["billing"]
    OPD["opd"]
    EMERG["emergency"]
    INPAT["inpatient"]
    LAB["lab"]
    RAD["radiology"]
    PHARM["pharmacy"]
    REC["records"]
    HR["hr"]
    FAC["facilities"]
    QUAL["quality"]
    MIS["mis"]
  end
  OPD --> BILLING
  OPD --> PATIENTS
  OPD --> INPAT
  OPD --> PHARM
  OPD --> HR
  EMERG --> OPD
  EMERG --> INPAT
  EMERG --> BILLING
  EMERG --> PATIENTS
  EMERG --> QUAL
  INPAT --> BILLING
  INPAT --> PATIENTS
  INPAT --> PHARM
  INPAT --> QUAL
  INPAT --> RAD
  BILLING --> HR
  BILLING --> REC
  PHARM --> BILLING
  RAD --> LAB
  REC --> PATIENTS
  QUAL --> PATIENTS
  FAC --> RAD
  FAC --> PHARM
  MODS --> PLAT
```

The arrows between modules are the `#modules/<name>/index.js` imports found in non-test, non-seed code at this commit. `mis` imports no module: the modules that own the data hand it their signals, measures and monthly measures as part of their module object, and `backend/src/modules/index.js` passes them in. `patients`, `lab` and `hr` import no module.

Rules, all ESLint errors (`eslint.config.js`; `backend/test/lint-rules.test.js` proves each rule still matches):

1. `platform/` never imports a module.
2. A module reaches another module only through that module's `index.js` (alias `#modules/<name>/index.js`).
3. Inside a module, features are folders `features/<feature>/` with `*.routes.js`, `*.service.js`, `*.repo.js`, `*.policy.js` and tests beside them.
4. Import aliases: `#platform/*`, `#modules/*`, `#config`, `#test/*`. The patient server (`patient-server.js`, `patient/`) imports nothing from `platform/` or `modules/`, and the staff API never imports it.
5. Frontend: only `*.queries.js` files may call the API; nothing is stored in `localStorage`, `sessionStorage` or browser history.

**Composition.** `backend/src/modules/index.js` creates **one approvals engine**, passes it to each module that registers approval kinds, collects every module's `jobs`, `signals`, `measures` and `monthly` arrays, hands them to the `mis` module and to the jobs module, and mounts `approvals.module()` last because that freezes the kind registry. `app.js` builds the Express app (security headers, request context, origin and CSRF checks, the module routers under `/api/v1`, the problem+json error handler); `worker.js` builds the worker from the same module list. The route and mount table is in each LLD file.

## 5. Cross-cutting design

Each topic below is a summary with the file that holds the detail.

### 5.1 Authentication and sessions

An EdDSA-signed access token (10 minutes) and an opaque rotating refresh token (stored only as a SHA-256, reuse detected, a 10-second grace for a lost response) travel in cookies `__Host-his_at`, `__Secure-his_rt`, a signed double-submit CSRF cookie `__Host-his_csrf`, and, during login only, `__Secure-his_2fa`. Passwords use argon2id. Every request is also checked against a server-side `session` row (idle 30 minutes, absolute 12 hours), cached 30 seconds per process and cleared at once by `NOTIFY his_auth 'u:<user id>'` whenever access changes, so a revoked session or a removed role takes effect immediately. Login is limited to 5 attempts per user and 50 per address in a 15-minute window. Roles flagged `requires_two_factor` (`it_admin`, `president`) need TOTP (the secret sealed with `TOTP_ENC_KEY`, 10 recovery codes, a 5-minute challenge); a holder without it set up can do nothing but set it up. Detail: [platform.md](lld/platform.md) section 2, [security.md](../security.md), [decision 0004](../decisions/0004-staff-logins-and-two-step-login.md).

### 5.2 Authorization

Permissions are **loaded on the server** from role grants on every request (never read from the token). A grant is either hospital-wide or limited to units; the loaded map is `{ all, units }`. A route declares `requirePermission(code, { hospitalWide })` with a code from the shared registry (279 codes in `shared/src/permissions.js`); unit-limited data (a ward, an ICU unit, a department's records) is narrowed again in the service, and a record outside the caller's scope is a 404 (never a 403) so its existence is not revealed. Sensitive actions add `requireRecentAuth()` (the password and code typed again within 5 minutes). Clinical roles can be granted only to a person with a current, verified professional registration (guard HIS10). Access rules D1 to D13 (HR versus IT separation, nobody changes their own access, the last IT administrator is protected) are in [decision 0004](../decisions/0004-staff-logins-and-two-step-login.md). The one place the database itself restricts rows by user is the medico-legal record (row-level security on `mlc_record` and `mlc_record_version`, [emergency.md](lld/emergency.md)); everywhere else authorization is in the application, as the plan decided.

### 5.3 Maker-checker approvals

One engine (`platform/approvals`) serves 34 kinds. A kind is a definition (`payload`, `describe`, `apply`, optional `annotate`, `checkDecider`, `canDecideFor`, `requiresRecentAuth`, `requiresTwoFactor`, a permission pair and a lock name). The maker's service calls `requestApproval(tx, ...)` inside its own transaction; the approver signs the payload hash; `decide()` records the decision and runs the kind's `apply` in the same transaction; the database refuses maker = checker (HIS09) and any other move of the request state (HIS04). Amounts above the approver's role limit are refused for approve and reject alike. The list of kinds with their permissions is in each module's LLD and in [platform.md](lld/platform.md) section 5; the flow is diagrammed in 7.6.

### 5.4 Audit

Every write runs in `withTx(prisma, ctx, fn)`, which sets `app.user_id` and `app.request_id` for the transaction. Triggers stamp `created_by_id` and `updated_by_id` from it and write `audit_event` (mode `full`: stamps and an audit row; `stamp`: stamps only; `none`: neither, with the reason in the table comment, as for the logs and counters); a write without a user fails (HIS01). `audit_event` is partitioned by month and only grows (the worker keeps three months of partitions ahead). Reads of clinical data are logged as ACCESS rows (`his_record_access`, the lookup log); work lists are not. Every new table needs `his_enable_audit(...)` or a comment `audit: none (why)`, and explicit grants, or a test fails. Detail: [platform.md](lld/platform.md) section 6, [database.md](../database.md).

### 5.5 Idempotency

A creating POST takes an `Idempotency-Key` header: the route declares `requireIdempotencyKey(scope)` and the service calls `idempotent(tx, idem, fn)` first inside `withTx`. A repeat of the same key and the same request returns the first answer; the same key with a different request is refused. Keys are purged after 30 days. The frontend makes one key per attempt, so a double click or a retry after a lost answer cannot create twice.

### 5.6 Numbering

`platform/numbering` has two engines. **Random printed numbers**: the UHID (10 random digits and a Verhoeff check digit), so numbers reveal nothing about volume or order. **Gap-free counters** (`nextInSeries`, a counter row locked last in the transaction, so a rolled-back transaction leaves no gap): `billing.receipt`, `billing.refund`, `opd.token.<doctor>` (per doctor per day), `inpatient.admission`, `lab.sample`, `radiology.accession`, `ed.mlc`, `records.release`, `quality.complaint`, `facilities.request`, `facilities.waste_handover`, `pharmacy.purchase_order`, `pharmacy.indent`, `pharmacy.issue`, `pharmacy.count`, `pharmacy.adjustment`. The lock order everywhere is: idempotency key, named lock, rows, counter last ([architecture.md](../architecture.md)).

### 5.7 Money, dates, problem codes

- **Money** is integer paise (`BIGINT`, `...Paise` in JSON), converted only through `shared/src/money.js`; clinical and front-office writes never accept a price: prices come from billing's `resolvePrices`.
- **Dates**: hospital-local dates travel as `YYYY-MM-DD` strings in Asia/Kolkata (`shared/src/dates.js`, `hospital_today()` in SQL); timestamps are UTC and the API and worker refuse a database session that is not in UTC.
- **Problem codes**: every error is RFC 9457 `application/problem+json` with a stable `code` (425 codes in `shared/src/problems.js`), a `requestId` and field errors; screens branch on the code and show plain words from each feature's `words.js`. Database errors are classified into codes; driver errors are never wrapped in another error (log redaction recognises them by name). See [shared.md](lld/shared.md).

### 5.8 The database as the enforcer

The important rules are in SQL as well as in code, so a bug in one service cannot break them. The runtime role has no DELETE; many tables allow UPDATE only on named columns; triggers refuse illegal state moves and frozen rows; exclusion constraints keep a theatre slot or an X-ray machine free of double booking; one function works out what a package covers. Guard triggers raise a custom SQLSTATE the API maps to a problem code. The families:

| Code | Guard |
|---|---|
| HIS01 to HIS04 | write without a user; record-access call refused; idempotency outcome written twice; approval state machine |
| HIS07 to HIS10 | self-grant; frozen or owner-only change; separation of duties (maker = checker, HR versus IT); clinical role without a verified registration |
| HIS11 to HIS17 | OPD visit, order and encounter; billing cash tables; number counters; vitals, allergy and consultation; prescriptions; visit outcome; dispensing and stock |
| HIS18 to HIS22 | lab; radiology; masters ordering gate (a test or study must be approved before it can be ordered); emergency; patient merge |
| HIS23 to HIS29 | admission and beds; job runs; census; appointments; ward care; medication loop; handover and diet |
| HIS30 to HIS34 | OT; ICU; discharge, bill and gate pass; stay ends (clinical writes refused after the stay ends); medical records (closing locks the stay) |
| HIS35 to HIS38 | packages, payer and insurance; billing controls; pharmacy approval limit; pharmacy stores |
| HIS39 to HIS44 | roster, attendance and leave; training, renewals and exit; facilities; alerts and incidents; complaints and feedback; MIS |

Tests in `backend/test/` (`db-guarantees`, `access-db`) and the `*-db.test.js` files try to break each rule directly in SQL; `npm run db:check` proves the migrations replay to exactly the Prisma schema and that the dev database matches it. Prisma cannot express triggers, CHECKs, grants or partitions, so they are hand-written SQL appended to the generated migration.

### 5.9 Background jobs

A second process (the worker) runs every scheduled job through pg-boss. Each run claims a lease in `job_run` (one run per key: a date, a month or a tick), writes its heartbeat and result, and is visible on the **Background jobs** screen. An hourly sweeper (and once at worker start) catches up a missed run; a run with no success by its deadline shows red as Overdue and is logged at error level (no message is sent). The 20 jobs:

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


The job definitions and their catalogue (`JOB_CATALOGUE` in `shared/src/census-rules.js`) must match: the platform refuses to start on a job with no catalogue entry. The three purges and the partition job run as `his_maint`.

### 5.10 Alerts and escalation

`platform/alerts` is the one engine for "tell a named person and go one level up if nobody answers". A module calls `raiseAlert(tx, ...)` in the transaction of the event that causes the alert and `settleAlerts` in the transaction that closes its source. Each kind is a catalogue entry (severity, source table, levels with recipients and minutes): `quality.serious_incident`, `lab.critical_value`, `radiology.critical_finding`, `quality.complaint`, `mis.digest`, `mis.scorecard_ready`, `mis.monthly_released`, `mis.monthly_built`. The job `platform.alert_escalations` (every 5 minutes) moves an unacknowledged alert up one level; the guard (HIS42) lets an alert move only one level at a time and never change after it leaves `OPEN`. The portal channel only (the bell, **My alerts**, **All alerts**, **Acknowledgement times**, **Alert times**): e-mail and SMS are not built. See 7.7 and [platform.md](lld/platform.md) section 13.

### 5.11 The daily and monthly cycle

| When (hospital time) | What happens | Where |
|---|---|---|
| All day | Alerts as events happen; escalation every 5 minutes | platform alerts |
| 00:01 | End of access of staff who left | `hr.staff_exit` |
| 00:05 | Midnight bed census for yesterday (bed-day charges posted); today's cleaning rounds made | `inpatient.midnight_census`, `facilities.cleaning_rounds` |
| 00:15 and 00:20 | Renewal alerts; licence and duty alerts | `hr.renewal_alerts`, `facilities.compliance_alerts` |
| 00:30 | Yesterday's 15 daily numbers frozen | `mis.daily_snapshot` |
| 02:00 | Check for work done and not billed | `billing.not_billed_check` |
| 03:30 to 03:40 | Purges (tokens, rate limits, idempotency keys) | platform jobs, as `his_maint` |
| 06:00 | Interim bills on each admission's set day | `billing.interim_bills` |
| 09:00 | The digest of red flags and numbers (due by 09:15) | `mis.digest` |
| After the cashier counters close | Day close for the business date | billing `day-close` (a person) |
| Every 5, 15 minutes | Release lapsed bed holds, escalate alerts, bring in patient-page complaints, escalate late maintenance | jobs listed above |
| 1st of the month 06:00, 06:15 daily | Build last month's MIS pack and scorecards; release packs due | `mis.monthly_pack`, `mis.monthly_release` |

### 5.12 Logging without patient data

No patient data in URLs or logs: searches are POSTs with the criteria in the body, ids are random UUIDs, and log lines carry ids and codes only (`backend/test/logs.test.js` fails if a name or a number is logged). The frontend keeps nothing in browser storage and empties every query when a session ends (ward PCs are shared). The patient page removes its slip token from the address bar and history at once ([frontend.md](lld/frontend.md) section 7, [quality.md](lld/quality.md) section 10).

## 6. Data design summary

The schema is 39 Prisma files (`backend/prisma/schema/<name>.prisma`), 319 models and 234 migrations; the ER diagrams are in [er/README.md](er/README.md) (an overview) and one file per schema file. Rules that shape every table: a UUID primary key (random UUIDv4, so ids reveal nothing about order), audit stamps by trigger, append-only histories instead of edits (versions of notes, tariffs, rules, reports), `version` columns for optimistic locking, state as a database enum or a CHECKed text column with a guard trigger.

| Module | Tables live in (schema files) |
|---|---|
| platform | [platform](er/platform.md), [alerts](er/alerts.md), [base](er/base.md) |
| patients | [patients](er/patients.md) |
| billing | [billing](er/billing.md), [packages](er/packages.md), [insurance](er/insurance.md) |
| opd | [opd](er/opd.md) |
| emergency | [emergency](er/emergency.md), [mlc](er/mlc.md) |
| inpatient | [inpatient](er/inpatient.md), [census](er/census.md), [ot](er/ot.md), [ot-case](er/ot-case.md), [stay-ends](er/stay-ends.md) |
| lab, radiology | [lab](er/lab.md), [radiology](er/radiology.md) |
| pharmacy | [pharmacy](er/pharmacy.md), [purchasing](er/purchasing.md), [stores-masters](er/stores-masters.md), [stores-stock](er/stores-stock.md) |
| records | [records](er/records.md) |
| hr | [hr](er/hr.md), [workforce-roster](er/workforce-roster.md), [workforce-attendance](er/workforce-attendance.md), [workforce-leave](er/workforce-leave.md), [workforce-exit](er/workforce-exit.md), [workforce-renewals](er/workforce-renewals.md), [workforce-training](er/workforce-training.md) |
| facilities | [facilities-assets](er/facilities-assets.md), [facilities-requests](er/facilities-requests.md), [facilities-upkeep](er/facilities-upkeep.md), [facilities-cleaning](er/facilities-cleaning.md), [facilities-waste](er/facilities-waste.md), [facilities-compliance](er/facilities-compliance.md) |
| quality | [quality](er/quality.md), [incidents](er/incidents.md), [feedback](er/feedback.md) |
| mis | [mis](er/mis.md) |

- **Partitioning.** Only `audit_event`, by month (UTC months); a default partition catches stray rows; `platform.audit_partitions` keeps three months ahead.
- **Retention.** The audit log only grows; nothing clinical or financial is deleted (the runtime role cannot DELETE), a mistake is a new row (a reversal, an entered-in-error mark, an amendment version). Medical records have retention classes (`MLC`, `DEATH`, `MINOR`, `GENERAL`) with "Due for review" and no deletion. Only three operational tables are purged (refresh tokens, rate-limit counters, idempotency keys), by `his_maint`.
- **Reporting.** `his_report` is created `NOLOGIN` with SELECT on listed tables and report views (it has no SELECT on `audit_event` or on the number counters, and sees no trace of a medico-legal record); no report code uses it yet. The president's digest and the monthly pack are built by the application from its own frozen, append-only tables with no patient column.
- **Patient merge.** A column that references `patient(id)` needs an entry in `PATIENT_MERGE_RULES` (`backend/src/modules/patients/merge-rules.js`) or a test fails, so a merge can never leave a table behind.

## 7. Key flows

Each diagram names the real routes, functions and jobs; see the LLD file named under it for the full route lists.

### 7.1 Login and token refresh

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant A as API auth
  participant D as PostgreSQL
  B->>A: GET /auth/csrf
  A-->>B: CSRF cookie and token
  B->>A: POST /auth/login with username and password
  A->>D: rate limit check, load user, argon2id verify
  alt role needs two-step login
    A-->>B: second_step, challenge cookie
    B->>A: POST /auth/login/verify with TOTP or recovery code
    A->>D: check code, mark step used
  end
  A->>D: insert session and refresh token hash
  A-->>B: cookies at, rt, csrf
  B->>A: GET /auth/me
  A->>D: load roles and permission map from grants
  A-->>B: user, permission map, flags
  Note over B,A: ten minutes later the access token has expired
  B->>A: any request
  A-->>B: 401 token_expired
  B->>A: POST /auth/refresh with the refresh cookie, one tab at a time
  A->>D: rotate: old token used, new hash stored
  alt old token shown again after the 10 second grace
    A->>D: revoke the whole session
    A-->>B: 401 session_compromised
  else normal
    A-->>B: new access token and refresh token
    B->>A: the request is repeated
  end
```

Detail: [platform.md](lld/platform.md) section 2.

### 7.2 An OPD visit from registration to the bill

```mermaid
sequenceDiagram
  autonumber
  participant FO as Front office
  participant API as API
  participant BIL as Billing
  participant DOC as Doctor and nurse
  participant PH as Pharmacy
  participant DB as PostgreSQL
  FO->>API: POST /patients/search by phone, UHID or name
  API-->>FO: candidates or none
  FO->>API: POST /patients with Idempotency-Key
  API->>DB: duplicate check, random UHID, insert patient
  FO->>API: POST /opd/patients/:patientId/visits
  API->>BIL: resolvePrices for the consultation
  API->>DB: insert visit, fee charge, per doctor token
  FO->>API: POST /opd/visits/:id/payment
  API->>DB: receipt with gap free number, visit becomes WAITING
  DOC->>API: POST /opd/visits/:id/vitals
  DOC->>API: POST /opd/visits/:id/call
  DOC->>API: POST /opd/visits/:id/allergy-review
  DOC->>API: PUT note draft, then POST note/sign
  DOC->>API: POST /opd/visits/:id/orders
  API->>BIL: price each item, post one charge per item
  DOC->>API: POST /opd/visits/:id/prescriptions
  API->>DB: allergy, duplicate and dose checks, signed prescription
  DOC->>API: PUT /opd/visits/:id/outcome
  DOC->>API: POST /opd/visits/:id/finish
  FO->>API: POST /opd/visits/:id/order-payment
  API->>DB: receipt listing the items paid
  PH->>API: POST /pharmacy/prescriptions/:id/dispenses
  API->>DB: earliest expiry batch, stock ledger row, medicine charge
  PH->>API: POST /pharmacy/dispenses/:id/payment, then hand-over
  Note over API,DB: at day end the visit is Closed by date, or listed as left open the next morning
```

Detail: [opd.md](lld/opd.md), [patients.md](lld/patients.md), [billing.md](lld/billing.md), [pharmacy.md](lld/pharmacy.md).

### 7.3 An order with its charge

```mermaid
sequenceDiagram
  autonumber
  participant D as Doctor
  participant R as orders route
  participant S as orders service
  participant B as billing index
  participant DB as PostgreSQL
  D->>R: POST /opd/visits/:id/orders with Idempotency-Key
  R->>S: placeOrders
  S->>DB: withTx sets app.user_id, idempotent first
  S->>DB: lock the visit, check the allergy review is done
  S->>B: resolvePrices for each ordered service on the visit price list
  B-->>S: price in paise or a charge exception
  S->>DB: insert order, items, one charge per item
  DB->>DB: triggers check state, stamp, audit (HIS11, HIS12)
  DB-->>S: commit, one transaction
  S-->>D: order with its charge
  Note over D,DB: no price is accepted from the request
  D->>R: cancel an item
  S->>DB: item CANCELLED and a reversing charge row
  Note over DB: a cash lab test is refused at sample collection until paid
```

Detail: [opd.md](lld/opd.md) feature `orders`, [billing.md](lld/billing.md) feature `charges`.

### 7.4 Admission to discharge and the final bill

```mermaid
sequenceDiagram
  autonumber
  participant AD as Admission desk
  participant CA as Cashier
  participant WN as Ward nurse and doctor
  participant API as API
  participant JOB as Worker
  participant DB as PostgreSQL
  AD->>API: POST /inpatient/admissions from an admission request
  API->>DB: admission STARTED, IP number, inpatient encounter
  AD->>API: POST estimates and consents
  CA->>API: POST /billing/deposits
  AD->>API: POST /inpatient/admissions/:id/allotment
  API->>DB: bed reserved or occupied, admission ALLOTTED
  WN->>API: POST /inpatient/admissions/:id/receive
  API->>DB: admission IN_WARD
  WN->>API: rounds, observations, orders, medicines
  JOB->>DB: 00:05 midnight census posts a bed-day charge
  WN->>API: POST discharge-advice, discharge-summary, clearances
  CA->>API: POST /billing/admissions/:id/bill/final
  API->>DB: bill from charges, package and deposits
  CA->>API: POST /billing/admissions/:id/settlement
  WN->>API: POST /inpatient/admissions/:id/gate-pass
  WN->>API: POST /inpatient/admissions/:id/departure
  API->>DB: admission ENDED, bed VACANT_DIRTY, end record DISCHARGED
  Note over DB: closing the medical record later locks the stay
```

Detail: [inpatient.md](lld/inpatient.md) sections 2 to 3 and 9, [billing.md](lld/billing.md) feature `ip-bill`, [records.md](lld/records.md).

### 7.5 The medication loop

```mermaid
sequenceDiagram
  autonumber
  participant DR as Doctor
  participant PH as Pharmacist
  participant P2 as Second pharmacist
  participant NU as Ward nurse
  participant API as API
  participant DB as PostgreSQL
  DR->>API: POST /inpatient/admissions/:id/medication-orders
  API->>DB: allergy, duplicate, dose, interaction checks, order PENDING_VERIFY
  PH->>API: POST /pharmacy/medication-orders/:id/verify
  alt high alert medicine
    API->>DB: order AWAITING_SECOND_CHECK, approval request pharmacy.high_alert_check
    P2->>API: POST /approvals/:id/approve
    API->>DB: order VERIFIED, second checker recorded
  else usual medicine
    API->>DB: order VERIFIED
  end
  PH->>API: POST /pharmacy/ward-dispenses
  API->>DB: stock ledger rows, ward label, charge to the admission
  NU->>API: POST /inpatient/medication-orders/:id/administrations
  API->>DB: dose GIVEN, HELD, REFUSED or MISSED
  Note over NU,DB: missed doses are counted per shift and shown at handover
  NU->>API: POST /inpatient/admissions/:id/medication-returns
  PH->>API: POST /pharmacy/medication-returns/:id/check
  API->>DB: stock back in, credit to the admission
```

Detail: [inpatient.md](lld/inpatient.md) section 6, [pharmacy.md](lld/pharmacy.md).

### 7.6 A maker-checker approval (a tariff change)

```mermaid
sequenceDiagram
  autonumber
  participant M as Maker
  participant C as Checker
  participant API as API
  participant ENG as approvals engine
  participant DB as PostgreSQL
  M->>API: POST /billing/tariff-changes
  API->>DB: withTx, store the change and its lines
  API->>ENG: requestApproval with the kind payload
  ENG->>DB: approval_request PENDING with payload hash and lock name
  API-->>M: proposed, waiting for a second person
  C->>API: GET /approvals/:id
  API->>ENG: describe the change for the checker
  C->>API: POST /approvals/:id/approve with expectedPayloadHash
  API->>ENG: decide
  ENG->>DB: lock the kind lock and the request row
  alt same person as the maker
    DB-->>ENG: refused by the guard (HIS09)
  else payload changed
    ENG-->>C: 409 approval_payload_changed, reload
  else amount above the checker limit
    ENG-->>C: 403 above_approval_limit
  else accepted
    ENG->>DB: status APPROVED, decision signed
    ENG->>DB: apply runs in the same transaction, dated tariff rows written
    ENG-->>C: approved
  end
```

Kinds that need re-authentication answer `reauth_required` until the checker confirms the password (and code) at `POST /auth/reauth`; every kind does except the two billing price kinds (`billing.tariff_change`, `billing.catalogue_change`). Detail: [platform.md](lld/platform.md) section 5.

### 7.7 An alert and its escalation (a critical lab value)

```mermaid
sequenceDiagram
  autonumber
  participant T as Lab technician
  participant API as API
  participant DB as PostgreSQL
  participant JOB as Worker
  participant D1 as Ordering doctor
  participant D2 as Head of department
  participant D3 as Medical superintendent
  T->>API: PUT /lab/tests/:orderItemId/result with a critical value
  API->>DB: critical entry opened, raiseAlert lab.critical_value level 1
  DB-->>D1: bell and My alerts show the alert
  loop every 5 minutes
    JOB->>DB: platform.alert_escalations
  end
  Note over JOB,DB: no acknowledgement within 30 minutes
  JOB->>DB: alert level 2, recipients are the heads of department
  DB-->>D2: bell shows the alert
  Note over JOB,DB: no acknowledgement within 15 minutes more
  JOB->>DB: alert level 3, the medical superintendent
  DB-->>D3: bell shows the alert
  D1->>API: POST /alerts/:id/acknowledge
  API->>DB: status ACKNOWLEDGED, recipient and time kept
  Note over T,DB: or the entry closes first by the technician communication or the doctor acknowledgement
  T->>API: POST /lab/critical/:id/communication
  API->>DB: entry closed, settleAlerts SOURCE_CLOSED
```

The levels and minutes come from the alert catalogue (`shared/src/alert-rules.js`); the diagram shows the critical-value kind. The three levels are shown together for the case where nobody answers; a recipient who acknowledges early stops the climb. Detail: [platform.md](lld/platform.md) section 13, [lab.md](lld/lab.md).

### 7.8 The monthly pack: build and release

```mermaid
sequenceDiagram
  autonumber
  participant W as Worker
  participant DB as PostgreSQL
  participant MS as Medical superintendent
  participant DR as Doctor
  participant RD as Readers
  W->>DB: 06:00 on the 1st, claim job_run lease for the month, mis.monthly_pack
  W->>DB: call every module's monthly measures, work out the KPIs
  Note over W,DB: a KPI shows a number only when its definition is signed
  W->>DB: insert pack, KPI values, one scorecard per doctor, all append-only
  W->>DB: raiseAlert mis.monthly_built to the medical superintendent
  W->>DB: raiseAlert mis.scorecard_ready to each doctor of a LIVE pack
  DR->>DB: My scorecard, up to 3 queries
  MS->>DB: answers the queries
  alt after 3 days
    W->>DB: 06:15 mis.monthly_release writes the release row
  else early
    MS->>DB: POST /mis/monthly/packs/:id/release with a reason
  end
  W->>DB: raiseAlert mis.monthly_released to heads of department, quality team, president
  RD->>DB: POST /mis/monthly/packs/search then GET the pack
  Note over W,DB: the hourly sweeper catches the build up if the worker was down at 06:00
```

Detail: [mis.md](lld/mis.md), [platform.md](lld/platform.md) section 12.

## 8. Quality attributes and trade-offs

| Attribute | How the design serves it | Cost or limit |
|---|---|---|
| Security | Cookies only (`__Host-`, httpOnly, `SameSite=Strict`), signed CSRF, origin checks, server-side permissions, a server-side session for instant revoke, re-authentication and two-step login for the powerful actions, maker-checker for money and masters, the patient server isolated with its own login. When a choice is ambiguous the option most robust against attackers is taken | Every request costs a session lookup (cached 30 seconds); stricter flows (a second administrator for privileged grants) are slower on purpose |
| Integrity | The database repeats every important rule (triggers, CHECKs, exclusion constraints, no DELETE, append-only versions), gap-free counters, one transaction for an order and its charge | More SQL to write and migrate by hand; Prisma cannot express it, so `db:check` guards drift |
| Concurrency | `withTx` for every write; fixed lock order (idempotency key, named lock, rows, counter last); optimistic `version` columns; advisory locks for named singletons (for example one census per date); `withTxRetry` for serialization failures | A rejected stale write needs a reload by the user |
| Performance | One API process holds a small pool; reads are paged by cursor; lists filter on indexed columns; boards poll every 10 to 60 seconds; the session lookup is cached | Not load tested; the audit trigger adds a write per change; random UUIDs have poorer index locality on the largest tables (the plan wanted this measured in a load test) |
| Availability | A crashed process exits and is restarted by a supervisor; the worker's sweeper catches up a missed run; the downtime procedure is a printed kit | Not built: no supervisor, no standby, no backups, no monitoring. The database is a single point of failure until the hosting decision is made |
| Maintainability | Plain JavaScript, feature folders, lint-enforced boundaries, shared contracts and rules tested without a server, decision records per slice, user guide per role | No TypeScript, so types are enforced by zod contracts and tests |
| Auditability | Every write stamped and logged; reads of clinical data logged; append-only histories | `audit_event` grows without limit (partitioned by month) |

**Alternatives the plan rejected** ([plan](../plan.md#risks-trade-offs-and-open-decisions)):

- **Inpatient first**: an inpatient final bill needs orders, pharmacy, OT charges and the pending-order check; building it first gives bills nobody trusts or a hospital-wide big bang. OPD first uses every shared engine at low clinical risk.
- **Microservices**: almost every workflow crosses modules; distributed transactions are hard for a small team. Lint rules keep a later split possible.
- **Row-level security everywhere**: application-level authorization is easier to write, test and explain; row-level security only on the medico-legal tables.
- **A Prisma extension for audit**: triggers also catch `updateMany` and raw SQL; the cost is a strict `withTx` discipline and some write speed.
- **A purely stateless JWT**: revocation in seconds needs a server-side check; the cost is one cached lookup per request.
- **An event inbox for charges**: synchronous charges give one write path and an immediate price at the counter, at the cost of billing being more coupled to clinical writes.
- **Server-Sent Events for live boards**: polling first (fewer moving parts); events fed by `LISTEN/NOTIFY` later if the boards need them.
- **Time-ordered UUIDv7 keys**: random UUIDv4 keys reveal nothing about when or in what order records were made.

## 9. Risks and open decisions

The plan's risk table applies ([plan](../plan.md#risks-trade-offs-and-open-decisions)): the largest risks are not code. Of those, at this commit:

| Risk | State |
|---|---|
| Phase 2 cut-over cannot be piloted (emergency, admission, billing, pharmacy and records all switch together) | Open; needs rehearsals and a rollback plan owned by the hospital |
| Master data not ready (prices, formulary, dose rules, test ranges, KPIs) | Open; provisional values are marked provisional and "no rule" is shown as a badge, never as "safe" |
| Hosting, backups and failover not decided | Open; the database is a single point of failure |
| Outside lead times (SMS DLT registration, ABDM, NHCX, PACS, analysers) | Nothing connected; manual bridges are in place |
| Duplicate patients | A duplicate check at registration; merges are two-person and reversible; precision and recall not yet measured on real labelled pairs |
| Concurrency bugs | Constraints as the backstop, fixed lock order, idempotency; concurrency tests exist for the main paths; no load test |
| Alert fatigue | Few alert kinds, portal channel only, acknowledgement times reported |
| Shared ward PCs | Idle timeout, no browser storage; workstation enrolment not built |
| Integration testing of Phase 2 | Not yet run; the Playwright suite for OPD passed (decision 0014) |

The hospital's decisions still open (provisional clinical masters, governance, hosting, access policy, messaging, KPIs, retention and more) are listed with their reference codes in [open-decisions.md](../handover/open-decisions.md); the work queue is in [phase-0-status.md](../phase-0-status.md).
