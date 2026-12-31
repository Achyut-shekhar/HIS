# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is, and where the plan lives

A hospital ERP (HIS) built in seven phases from the hospital's "complete workflows" document (**a copy: [docs/workflows.md](docs/workflows.md)**; plan work and report progress against its step numbers, e.g. "Front office 3–4"). **The plan is [docs/plan.md](docs/plan.md)**, a copy of the Claude Doc "Hospital ERP – implementation plan" (https://claude.ai/artifact/EBFpAkzLyD2GeRyAKeiUnc; the doc wins if they differ). Read the relevant phase there before building anything; do not ask the user to paste the plan.

- **Direction (decided 2026-12-15): build the OPD patient journey next**, following the hospital's workflows document (Front office and OPD steps 3–11, then OPD billing, day close and OPD dispensing). This is the plan's cut-down Phase 1. Remaining Phase 0 items (staff exit job, background worker, workstation enrolment, operations) wait until a workflow step needs them.
- **Progress and the work queue: [docs/phase-0-status.md](docs/phase-0-status.md).** "Done" lists what is built; "Next, in order" is the queue; the last section lists hospital decisions still open. Update it when a slice lands.
- Phases: 0 foundation, staff identity and the shared spine (in progress) → 1 walk-in OPD (patient registration and billing slice 2a were built early) → 2 emergency and inpatient spine → 3 diagnostics, patient SMS, 9:00 digest → 4 closed-loop medication, OT, ICU, records → 5 workforce, facilities, quality → 6 monthly MIS and integrations. The plan says a time-boxed team should build Phase 0 and a cut-down Phase 1 (registration, visit, consultation, orders with charges, OPD bill, day close).
- **The user guide, [docs/user-guide/](docs/user-guide/)**, explains for hospital staff what each role does, step by step, with the app's exact labels. It is kept current slice by slice (for the handover), so a slice that adds or changes a screen updates the guide of every role that uses it.
- Each slice is built from a short spec in `docs/specs/`, **deleted once the slice's decision record is written** (decided 2026-12-17; old specs are in git history). The decision record in [docs/decisions/](docs/decisions/) is the lasting record (what was built, numbered decisions, departures from the spec, what is still open). [docs/README.md](docs/README.md) indexes every doc; [docs/architecture.md](docs/architecture.md), [docs/database.md](docs/database.md) and [docs/security.md](docs/security.md) are the deep references.

## Commands

Node 24, a local PostgreSQL 18, npm workspaces (`shared`, `backend`, `frontend`, `e2e`). Run from the repo root unless noted.

```sh
npm install
npm run db:bootstrap        # roles his_owner/his_app/his_report/his_maint/his_patient, database his_dev, backend/.env with secrets (safe to re-run: only adds what is missing)
npm run db:migrate          # apply migrations as his_owner
npm run db:seed             # roles, departments, first IT admin (prints a one-time password)
npm run db:seed:demo        # demo logins and synthetic data; refuses any database but his_dev

npm run dev:backend         # http://localhost:4000/api/v1
npm run dev:frontend        # http://localhost:5173 (proxies /api)

npm run check               # lint + all tests + frontend build: run before every commit (there is no CI)
npm run db:check            # migrations replay to exactly the Prisma schema, and his_dev matches it
npm run e2e                 # Playwright journeys on his_test_e2e and ports 4100/5174; run once the whole OPD flow is built, not per slice
```

Single tests (each workspace runs Vitest):

```sh
cd backend  && npx vitest run src/modules/hr/features/staff/staff.test.js -t "<part of a test name>"
cd frontend && npx vitest run src/features/admin/logins/logins.test.jsx
cd shared   && npx vitest run src/contracts/hr.test.js
npm run e2e -w @his/e2e -- tests/privileged-access.spec.js
```

- Backend tests build a template database `<name>_tpl` from the real migrations and seed (`backend/test/global-setup.js`), then copy it fresh for each worker on every run. The template is kept between runs and rebuilt only when its fingerprint changes (migrations, platform seed and db code, `shared/src`, the lockfile; stored as the database's COMMENT); `HIS_TEST_REBUILD=1` forces a rebuild. Test files on one worker share its copy, so never assert on a whole table's contents when other files add rows to it: filter to what the test or the seed made. `HIS_TEST_DB_NAME` picks the database (must match `^his_test[a-z0-9_]*$`; default `his_test`); `HIS_TEST_WORKERS` (1–8, default 4) sets parallel files. Never point tests at `his_dev`: a run wipes its database. Parallel agents each use their own name (`his_test_<x>`), and drop the extras when done.
- Schema change: edit `backend/prisma/schema/<module>.prisma`, `npm run migrate:new -w backend -- --name <what>`, append hand-written SQL (triggers, CHECKs, grants, `his_enable_audit`) to the generated `migration.sql`, then `npm run migrate:dev -w backend`.
- `npm run admin:grant -w backend -- ...` grants `it_admin` at the console using the owner connection (the only way to make the first admins, since privileged grants need a second IT admin's approval).

## Architecture: the parts that span many files

**Stack.** Plain JavaScript ES modules everywhere (no TypeScript). Express 5, Prisma 7 with the pg driver adapter, PostgreSQL 18; React 19 with Vite, Mantine, TanStack Query and React Router. One API process; the pg-boss worker is not built yet.

**Backend layout and composition.** `backend/src/platform/` holds engines (auth, authz, admin, approvals, audit, db, http, idempotency, numbering, seed) and never imports a module. `backend/src/modules/<module>/` holds hospital work (today `patients`, `billing`, `hr`), split into `features/<feature>/` with `*.routes.js`, `*.service.js`, `*.repo.js`, `*.policy.js` and tests beside them; other modules reach a module only through its `index.js`. Import aliases: `#platform/*`, `#modules/*`, `#config`, `#test/*`. These boundaries are ESLint errors (`eslint.config.js`), and lint-rules tests prove the rules still match. `backend/src/modules/index.js` composes the app: it creates **one approvals engine**, passes it to each module that registers approval kinds, and mounts `approvals.module()` last because that freezes the registry.

**The database enforces the important rules, not just the code.** Every write runs in `withTx(prisma, ctx, fn)`, which sets `app.user_id`; audit triggers stamp `created_by_id`/`updated_by_id` from it and write `audit_event` (partitioned), and a write without it fails. The runtime role `his_app` has no DELETE and often only column-level UPDATE grants. Guard triggers raise custom SQLSTATEs (`HIS07` self-grant, `HIS08` frozen or owner-only change, `HIS09` separation of duties, `HIS10` clinical role without a current verified professional registration) as a backstop to the API's own checks. Everything Prisma cannot express is hand-written SQL appended to the generated migration, and `db:check` catches drift. Tests in `backend/test/` (`db-guarantees`, `access-db`) and the `*-db.test.js` files try to break each rule directly in SQL.

**Maker-checker through one engine** (`platform/approvals`). A kind is a definition (`payload`, `describe`, `apply`, optional `annotate`, `checkDecider`, `canDecideFor`, `requiresRecentAuth`, `requiresTwoFactor`, a permission pair and a lock name). The maker's service calls `requestApproval(tx, ...)` inside its own transaction; `decide()` records the decision and then runs the kind's `apply` in the same transaction as the approver; the approver signs a payload hash; the database refuses maker = checker. Kinds today: `billing.tariff_change`, `billing.catalogue_change`, `platform.privileged_access` (privileged role grants and resets need a second IT admin), `hr.professional_registration` (registrations verified by an HR manager). On the frontend each kind is wired in `frontend/src/app/approval-kinds.js` with its Review component.

**Auth and access.** An EdDSA JWT access cookie, a rotating refresh token with reuse detection, and a signed double-submit CSRF token; every request is also checked against a server-side session row, cached 30 s and invalidated by `NOTIFY his_auth 'u:<user id>'`. Permissions are loaded on the server from role grants (`platform/auth/auth.repo.js`), never read from the token; routes declare `requirePermission(code, { hospitalWide })`, and sensitive actions add `requireRecentAuth()` (5-minute re-authentication). Roles flagged `requires_two_factor` need TOTP. Any write that changes what a user may do must send that NOTIFY (`notifyUserAccess` in `platform/admin/access.js`). The access rules D1–D13 (HR vs IT separation of duties, nobody changes their own access, the last IT admin is protected) are in [decision 0004](docs/decisions/0004-staff-logins-and-two-step-login.md).

**shared/** is imported by both sides: strict zod contracts per module (`shared/src/contracts/*.js`, with tests that throw hostile values at them), the permission registry (`permissions.js`), stable problem codes (`problems.js`; every error is RFC 9457 problem+json with one of them), hospital dates in Asia/Kolkata (`dates.js`), and money as integer paise (`money.js`).

**Frontend.** `frontend/src/features/<module>/<feature>/`. Server calls go only through React Query hooks in `*.queries.js` (lint-enforced), with query keys in a per-feature keys module; nothing goes in localStorage, sessionStorage or browser history (lint-enforced: ward PCs are shared). Problem codes become plain words in each feature's `words.js`. Component tests carry a `// @vitest-environment jsdom` line and mount the real routes through `frontend/src/test/render.jsx`, with the API faked at `fetch`.

## Rules for every change

The full list is in [README.md](README.md#rules-for-every-change); the ones most often missed:

- New table: `SELECT his_enable_audit('<table>', 'full' | 'stamp')` (or a `COMMENT ... 'audit: none (why)'`) and explicit grants to `his_app`, or a test fails. A column that references `patient(id)` needs an entry in `PATIENT_MERGE_RULES` (`modules/patients/merge-rules.js`).
- Creating POSTs take an `Idempotency-Key`: `requireIdempotencyKey(scope)` on the route, `idempotent(tx, idem, fn)` first inside `withTx`.
- Hospital-local dates travel as `YYYY-MM-DD` strings (`shared/src/dates.js`; `hospital_today()` in SQL). Timestamps are UTC (`assertUtcSessions` refuses anything else).
- No patient data in URLs or logs: searches are POSTs, ids are random UUIDs, logs carry ids and codes only (`backend/test/logs.test.js`). Never wrap a database driver error in another error: log redaction recognises Prisma errors by name.
- Money is integer paise (`BIGINT`, `...Paise` in JSON), converted only through the money helpers. Clinical and front-office writes never accept a price; prices come from billing's `resolvePrices`.
- Every second-person approval goes through `platform/approvals`.
- Never commit `backend/.env`.

## How slices are built here

These are the user's standing choices:

- When a security choice is ambiguous, take the option most robust against attackers, and state its cost.
- **Simple testing (decided 2026-12-16, the user found the process too slow):** a slice goes a short spec → builders in parallel (backend and frontend never share files; each backend builder has its own test database) that also write their part of the docs and the **user guide** → a short decision record and the status update. **No separate review step** (dropped 2026-12-16 at the user's request). Tests per slice are the unit tests beside the code (Vitest; backend ones run against the real test database). **No mutation checks and no per-slice e2e.** Integration (Playwright) testing happens once, when the whole OPD flow (slices 3–8) is built. Each full unit suite runs **once**, at the end, by whoever touches that side last; nobody repeats a run that already passed on the final code.
- Subagents: builders, fixers, e2e and doc writers use the `slice-builder` agent (Sonnet), defined in `.claude/agents/`. `slice-reviewer` (Opus) is there only for a review the user asks for.
- While building, run the tests near the change (`npx vitest related <files>` or a single file); run each full suite once, at the end.
- Do not wipe `his_dev` and do not run the demo seed on it without asking. Applying a new migration to it (`npm run db:migrate`) is expected, since `db:check` compares against it.
- The user commits; do not commit unless asked.
