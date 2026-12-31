# 0003 Tariffs and approvals: the service catalogue, prices with maker-checker, and price resolution

Date: 2026-12-14. Status: accepted.

Phase 1, slice 2a: browse the service catalogue and price lists, see each service's current, future and past prices, propose price changes and catalogue changes through forms, approve or reject them in a platform approvals inbox, and resolve prices for slice 3 (OPD visit and bill). It was split on 2026-12-13: slice 2a is Steps 1-8 and 10-13, with every change proposed through a form; slice 2b (Step 9 and every CSV part) comes before go-live. This record keeps the decisions that matter later, the places where the code differs from the spec and why, and the measurements. All data in the repository is synthetic.

What was built:
- **Database.** Two migrations, [`platform_approvals`](../../backend/prisma/migrations/20261213152739_platform_approvals/migration.sql) and [`billing`](../../backend/prisma/migrations/20261213155503_billing/migration.sql). They add `approval_request` and seven billing tables: `billable_service`, `price_list`, `tariff`, `tariff_change`, `tariff_change_line`, `catalogue_change` and `catalogue_change_line`. The CASH list comes from the migration.
- **Approvals engine.** [backend/src/platform/approvals/](../../backend/src/platform/approvals/): a registry of kinds, `requestApproval`, `decide`, `getSummary`, and the `/approvals` routes (inbox, my requests, one request, approve, reject, withdraw).
- **Billing module.** The second hospital module: [backend/src/modules/billing/](../../backend/src/modules/billing/). Catalogue and price reads, tariff changes, catalogue changes, the kinds `billing.tariff_change` and `billing.catalogue_change`, and `resolvePrices`/`resolvePrice` for slice 3.
- **Shared rules.** [money.js](../../shared/src/money.js) (paise), [billing-limits.js](../../shared/src/billing-limits.js), [contracts/billing.js](../../shared/src/contracts/billing.js), [contracts/approvals.js](../../shared/src/contracts/approvals.js) and [contracts/common.js](../../shared/src/contracts/common.js) (helpers moved out of the patient contracts).
- **Screens.** The catalogue, a service's prices, the price-change form and the catalogue-change form ([frontend/src/features/billing/](../../frontend/src/features/billing/)); the inbox, my requests and the request page ([frontend/src/features/platform/approvals/](../../frontend/src/features/platform/approvals/)), with each kind's review screen plugged in through [app/approval-kinds.js](../../frontend/src/app/approval-kinds.js).
- **Demo seed.** `npm run db:seed:demo` adds two billing logins, 30 services, two panels, opening prices and two waiting requests to his_dev, all through maker-checker ([modules/billing/seed/](../../backend/src/modules/billing/seed/)).

## Spike: an exclusion constraint through Prisma

The spike ran before Step 2, in a scratch database, and nothing from it was merged.
- **The extension.** `btree_gist` 1.8 is a trusted extension, so `his_owner`, which owns the database, can create it without a superuser. `CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public` must come before the constraint, in the same migration; otherwise the shadow-database replay fails with `42704`.
- **The drift check cannot see it.** Prisma ignores exclusion constraints entirely, in both drift directions: `npm run db:check` stayed clean with the constraint dropped or changed. So [billing-db.test.js](../../backend/src/modules/billing/billing-db.test.js) asserts that `tariff_no_overlap` exists with exactly its definition (`pg_get_constraintdef`). The `postgresqlExtensions` fallback was not needed.
- **The coalesce is essential.** Without `coalesce(doctor_id, nil uuid)`, two generic rows (no doctor) with overlapping dates were both accepted, because two NULLs never compare equal. With it, they fail with `23P01`. Because the nil uuid stands for "no doctor", a CHECK (`tariff_doctor_not_nil`) refuses it as a real doctor id.
- **Ranges.** Adjacent `[d1, d2)` and `[d2, open)` pass. An empty range `[d, d)` (a future price cancelled before it started) overlaps nothing.
- **The error.** `pgCode(err)` finds `23P01` through Prisma. The driver's detail names the conflicting rows' values, so the error is mapped by its code only, and the detail is never logged or returned (tested in billing-db.test.js).

## Decisions

### One approvals engine in platform; modules register their kinds

**What it is.** `createApprovals()` builds one engine per app. `createModules()` in [modules/index.js](../../backend/src/modules/index.js) gives it to `createBillingModule({ approvals })`, which registers `billing.tariff_change` and then `billing.catalogue_change`. The engine's own module, `/approvals`, is mounted last, because `module()` freezes the registry; registering after that throws. Platform never imports a module, so a kind brings its own `payload`, `describe`, `annotate` and `apply` functions. `checkKindDef` refuses an unknown key, a permission code that is not registered, a lock name `lockByName` would refuse and a timeout outside 1-60 s.

**The guarantees, and where each lives** ([approvals.engine.js](../../backend/src/platform/approvals/approvals.engine.js)):
- **Maker is not checker, twice.** `decide()` refuses the requester (403 `approval_own_request`), and CHECK `approval_request_maker_checker` refuses it again in the database. The CHECK compares `decided_by_id` with `created_by_id`, and triggers stamp both from the `app.user_id` the app sets in each transaction (`withTx`). So it holds if the engine's own check is missing or wrong, but not against code that sets the wrong `app.user_id`: the database trusts the app to say who is acting. A mutation in Step 6 (builder 3's M9) showed both: with the engine check removed, the CHECK still refused (422 `rule_violated` instead of 403).
- **Decided once.** The request row is locked and must be PENDING (409 `approval_already_decided`). Trigger `approval_request_guard` (`HIS04`) is the backstop: a new request is always PENDING, a decision moves it once, its content never changes, and the decider and time come from the transaction, never from code.
- **The approver signs what they saw** (next section).
- **Approval and effect are one step.** `apply` runs in the transaction that records the decision, so any throw rolls the decision back too.
- **Bounded waits.** A decision sets `lock_timeout` to 3 s, then takes the kind's named lock and the row. One lock order everywhere: the idempotency key (makers only), the named lock, the request row.

**Who may decide.** `actorFromAuth` counts only hospital-wide grants: an approval has no unit, so a grant for one ward must not reach every request. The requester and hospital-wide holders of the kind's read or approve permission may open a request.

**No Idempotency-Key on decisions** (Objection 7). A repeated decision is a 409 that carries the outcome, so a lost response is recovered by reloading the request.

### The approver signs what they saw

A request stores `payload_hash`: SHA-256 of `canonicalJson({ kind, subjectId, payload })`, where the kind's `payload` function reads the change and its lines. Approving needs `expectedPayloadHash`, the hash the approver's screen showed. A different hash is 409 `approval_payload_changed`: this is not the request on the screen. At the decision the engine also recomputes the hash; a mismatch is a 500, because the kind's own triggers forbid the change (`tariff_change_line_frozen` and `catalogue_change_line_frozen` refuse new lines once a change is submitted). The request page never refetches on its own (`staleTime: Infinity`), so the hash it signs is the one on screen.

### Prices are dated rows, written only by the apply handler

- **A row per price and period.** `tariff` holds `[valid_from, valid_to)` per price list, service and optional doctor. A new price is a new row. The old row is ended (its `valid_to` set once, from empty), never edited. A future price cancelled before it starts becomes `[d, d)`. Every row points at the approved change line it came from.
- **The database refuses any other writer.** Trigger `tariff_before_write` (`HIS05`) needs an APPROVED change line that says the same list, service, doctor, amount and date, for an active service and list, and an approved line to end a row. `his_app` may UPDATE only `tariff.valid_to`. CHECKs refuse backdating (`tariff_valid_from_not_past`, `tariff_change_effective_window`: today to today + 366 by the database clock) and amounts outside 0 to 1,00,00,000 rupees.
- **One price per key and day.** The exclusion constraint `tariff_no_overlap` is the guarantee against planner bugs and any non-API writer. Through the API it rarely fires (Objection 5): the basis check refuses a conflicting approval first, with 409 `tariff_change_stale`. If it does fire, it is 409 `tariff_overlap`.
- **Same-day changes are allowed** (Open question 7); the form defaults to tomorrow. A price that started today cannot be replaced the same day.
- **Large changes are flagged, never blocked**: a new price at least 2 times the old one or at most half of it (`largeChangeRatio` in [billing.limits.js](../../backend/src/modules/billing/billing.limits.js)), a zero price, an ended price, and a line that replaces a scheduled one.

### Services and panels change only through an approved catalogue change

The `billing.catalogue_change` kind creates, renames, re-categorises and deactivates services, and creates and deactivates panels. Triggers `billable_service_before_write` and `price_list_before_write` (`HIS06`) need an APPROVED catalogue line that says the same thing, and an UPDATE must move `version` by exactly one from the line's basis, so a line cannot be applied twice. A deactivation needs every current and future price of the service or panel ended. The CASH list comes from the migration and is never created or deactivated. A panel's `fallback_to_cash` is fixed when it is created (Open question 15).

### One lock for both kinds

Every tariff or catalogue proposal, and every decision on either kind, takes the named lock `billing.tariff`. So a deactivation and a price approval never interleave. Each `apply` takes the lock again, although the engine already holds it through the kind's `lockName`: defence in depth, mutation-checked (C10). Race tests ran 10 times each: a deactivation against a price approval, two approvers on one request, two proposals creating one code, and a held lock (503 `try_again`).

### Separate catalogue permissions; no role both proposes and approves

Five codes: `billing.tariff.read`, `billing.tariff.propose`, `billing.tariff.approve`, `billing.catalogue.propose`, `billing.catalogue.approve`. A catalogue change decides what can be charged at all, so the hospital may want someone to propose investigations without touching prices. `billing_executive` proposes both kinds, `billing_head` approves both, and `cashier` gains `billing.tariff.read`. No role holds both propose and approve; because the database refuses maker = checker, a custom role holding both still cannot approve its own work. Every billing route needs its permissions hospital-wide.

### Who may have a doctor-specific price

The doctor key is a staff id (Objection 3, resolved in the application). A doctor-specific SET line needs a service marked `doctor_pricing` and a staff member who is ACTIVE or NOTICE, has a working login (the login policy's own `userAccessProblem`) and holds the `doctor` role, hospital-wide or for any unit, not revoked or expired ([doctors.js](../../backend/src/modules/billing/internal/doctors.js)). It is checked when the line is proposed, and again at approval, before the stale-line check: 409 `doctor_not_eligible` with the reason. A database check waits for the verified professional registration: the role is a stub that a role manager can grant, and a trigger would write that stub into the schema. (Since [decision 0005](0005-professional-registration.md) the doctor must also have a current verified Medical registration, reason `NO_CURRENT_REGISTRATION`, and the database refuses a `doctor` grant without one, `HIS10`.)

### Price resolution

`resolvePrices(tx, { priceListId, on, items })` reads only rows in force on the date: the list's doctor row, then its generic row; then, only if the list is not CASH and `fallback_to_cash` is true, the CASH doctor row and the CASH generic row; otherwise `NO_TARIFF` (`NOT_IN_LIST` or `NOT_IN_LIST_OR_CASH`). It never throws for a missing price; a caller bug (bad date, bad id) throws a `TypeError` or `RangeError`.

### Money is integer paise

`BIGINT` in SQL, a safe-integer JSON number named `...Paise` in the API, converted only through [shared/src/money.js](../../shared/src/money.js) and [platform/db/money.js](../../backend/src/platform/db/money.js). More than 2 decimals is refused, never rounded. [money-rules.test.js](../../frontend/src/features/billing/money-rules.test.js) scans the billing screens for `parseFloat`, `parseInt`, `toFixed`, `Math.round`, `Number()` of typed text and `* 100` or `/ 100`. The review's change percentage uses `BigInt`, rounded half away from zero to one decimal.

### Codes in logs, never values

- **Never wrap a driver error.** For an error named `PrismaClient*`, `errorForLog` keeps only the type, codes, model, unique-key fields and stack frames, never the message. A wrapped error would lose that name and be logged whole, message included, and the message can hold row values (the `23P01` detail does).
- **What the routes log.** Decisions log only `approvalRequestId`, `kind` and the action. [logs.test.js](../../backend/test/logs.test.js) plants unique values (a service name, amounts, a note per action) and fails if any reaches a log line, even at trace level; billing and approvals lines may carry only the base keys plus ids, counts, flags, the two kinds and the three actions.
- **Summaries are built from codes and counts.** CHECK `approval_request_summary` refuses a run of 10 digits (a mobile number or a UHID) as a tripwire.

### Screens

- **Check, then submit.** A change form's submit is disabled until a clean check; any edit clears it. Ctrl+Enter runs the check if the lines are not cleanly checked, else submits.
- **Platform knows no kind.** Each kind brings its title, permissions, home screen, the query keys it affects, its line-code words and a lazy review component ([app/approval-kinds.js](../../frontend/src/app/approval-kinds.js)), so `features/platform/approvals` imports nothing from billing.
- **Decisions are never retried on their own**, like every mutation.
- **Price lists** are a card on `/billing`, not a screen of their own. Deactivating a panel opens the catalogue-change form with the panel's id in the URL (ids only).
- **The effective date** is a `YYYY-MM-DD` text input, without `@mantine/dates`. (The UI shell later added two packages, icons and the Inter font: [architecture.md](../architecture.md#8-frontend-architecture).)
- **A waiting change whose date has passed** stays listed on the service page, marked "Cannot be approved: date passed" as the inbox marks it (`blockedBy` in `GET /billing/services/:id/tariffs` `pending`, from the same `changeBlockedBy` rule as the kind's `annotate`).
- **A service's prices.** The Doctor column shows only for a service with doctor pricing or a row that names a doctor; a generic row reads "Standard (any doctor)". A list with no current price says what billing will do (the panel's cash fallback, or a missing price), and each panel card shows its fallback. Each row's link to the change that approved it reads "View approval", with an accessible name giving the list, amount and start date.
- **Colours pass 4.5:1.** The status palettes (red, orange, yellow, gray) have darker text shades, and a test scans the screens' source for every colour and variant they use ([architecture.md](../architecture.md#8-frontend-architecture)).

### The demo seed goes through maker-checker too

[demo-billing.js](../../backend/src/modules/billing/seed/demo-billing.js) never inserts a billing row. It runs four stages, each proposed by `demo_billing_exec` through the services' own `createCatalogueChange` or `createTariffChange`, in the seed's `withTx` holding `billing.tariff`:
1. The catalogue: 30 synthetic services and 2 panels (DEMO-CORP, fallback false; DEMO-TPA, fallback true). Approved.
2. Opening prices, effective today: CASH for all 30, 20 on each panel, and a doctor-specific price for CONS-GEN for `demo_doctor` (71 lines). Approved.
3. A revision of 5 CASH prices from today + 30. Left waiting.
4. A catalogue change creating one service (LAB-VITD). Left waiting.

Approvals go through `approvals.decide` as `demo_billing_head`, with the hash read back from the request. Before acting as either login, the seed confirms that the login could log in and holds its permissions hospital-wide, and it confirms both before writing anything. DEMO-CORP has no price for 10 services (2 imaging services, the procedures and the beds), so `NO_TARIFF` can be shown; DEMO-TPA, which also prices 20, falls back to CASH for the rest.

**Re-runs** recognise each stage by its maker and its fixed note, under the lock. A stage already there is kept; a stage an interrupted run left PENDING is approved; a stage that should be approved but was rejected or withdrawn in the app stops the seed with a message. A test runs the whole seed twice and finds no new row in any table `his_app` can read.

**Renewal.** A change cannot be approved once its effective date has passed. So when a re-run finds a stage's request still PENDING past its date (the waiting revision 30 days on, or opening prices an interrupted run left waiting), it withdraws it as `demo_billing_exec` with the note "Demo seed: its date passed, so it is proposed again" and proposes the same lines with the same note again: the revision from today + 30, the opening prices from today (then approved as usual). A withdrawn request with that note is skipped when stages are recognised; any other withdrawn or rejected stage still stops the seed. The run's summary says how many were renewed. Tests cover both cases and a re-run after renewal, which adds nothing.

**DEMO_PASSWORD.** When this environment variable is set, every demo login the run creates, or resets with `--reset-passwords`, gets that password instead of a random one, each with its own argon2id hash. It must pass the rule a password change applies (12 to 256 characters, `newPassword` in [contracts/auth.js](../../shared/src/contracts/auth.js)), or the seed stops before any query. It is never printed: the script says "set from DEMO_PASSWORD" per login, and the report it builds does not hold the value.

## Mutation checks, per step

Each guard was broken on purpose, a test had to fail with an assertion, and the file was restored byte-identical (SHA-256).

| Step | Builder | Mutations | Result |
| --- | --- | --- | --- |
| 2-3: shared, approvals engine, Migration A | 1 | 10 | 10 caught |
| 4: Migration B, roles | 2 | 19 on the migration, 1 on log redaction | 20 caught |
| 5-6: module, reads, tariff changes | 3 | 24 | 24 caught |
| 7-8: catalogue changes, pricing | 4 | 23 | 22 caught; P02 (the service reads CASH rows whatever the flag) survived and is equivalent, because `pickTariff` checks the flag and P01 covers the rule. P05 first exposed a gap (throw against `NO_TARIFF` was not asserted); assertions were added |
| 10-11: logs, screens | 5 | 9 on logs, 24 on the frontend | 33 caught |
| 12: demo seed | 6 | 13 on the seed's guards, 11 on DEMO_PASSWORD | 24 caught. Two needed work: the direct-insert mutant first failed to parse and was rerun (the trigger then refused the insert with `HIS06`); dropping the maker filter survived until a test with another user's change under the same note was added. One DEMO_PASSWORD mutant (resetting kept logins) failed through the seed's own "appeared while seeding" error rather than an assertion |

## Measurements

**Approval time of the largest form change.** A form or API change has at most 100 lines (`MAX_FORM_LINES`). Measured on 2026-12-14 through the real app (in-process supertest) on `his_test`, against a local PostgreSQL 18 on the Windows development laptop. The timer covers only `POST /approvals/:id/approve`, after the approver's `GET` of the request. Five runs each, with new service codes per run:

| Change (100 lines) | min | median | max |
| --- | --- | --- | --- |
| Catalogue change creating 100 services | 40 ms | 44 ms | 59 ms |
| Tariff change setting 100 new CASH prices | 49 ms | 54 ms | 67 ms |
| Tariff change replacing those 100 prices (100 created, 100 ended) | 68 ms | 72 ms | 82 ms |

The tables were nearly empty (a freshly built test database), so these are floors, not figures under load. The kinds' transaction budget is 15 s (`bulkTxTimeoutMs`).

**The 1,000-line import.** Deferred with the CSV import to slice 2b. The database already allows 1,000 lines per change (`tariff_change_line_count`).

**Bundle.** The main chunk was 667.40 kB (gzip 204.65 kB) before the slice and 678.10 kB (gzip 207.96 kB) with the billing and approvals code. With the UI shell (navbar, header search, breadcrumbs, home tiles, Tabler icons) and the review fixes it is 712.46 kB (gzip 218.66 kB), measured with `npm run build` on 2026-12-14. The CSS is 270.10 kB (gzip 39.92 kB). Inter comes as 7 woff2 subsets of 10-85 kB, each fetched by the browser only when a page shows characters from its range (`unicode-range`). The billing and approvals screens are lazy chunks of 2-15 kB each.

## Departures from the spec, in one place

| Spec | Code | Why |
| --- | --- | --- |
| 12 new problem codes (Step 2, section 5.3) | 10. `csv_unreadable` and `nothing_to_change` come with the CSV import | Slice 2a has no CSV; a code no route can send would be dead |
| The engine API (section 3.2) | Adds `getSummary(db, actor, id, { today })` | A proposal's 201 returns the request as an `ApprovalSummary`, with the detail view's access check and no payload hash |
| `features/price-lists` with routes and a repo | Plus `price-lists.service.js` | Lint forbids importing another feature's repo; other features read lists through the service |
| `GET /billing/services` (silent on deactivated services) | Lists them too, marked `active: false` | A deactivated service keeps its page and its price history |
| Basis check at approval | Line code `changed_since_proposed` inside 409 `tariff_change_stale`; `later_change_exists` gives its date in the message only | The line says which price moved; the date is not a field |
| A unique violation is 409 `conflict` | 409 `duplicate`, from the existing `classifyError` | One mapping for `23505` across the app |
| A decided catalogue request's `before` | The row as it is now, labelled "Current (today)" against "Requested"; stale lines only while PENDING | After approval the old row no longer exists; the screen says what it compares |
| `unknown_department` refuses an unknown code | Also an inactive department kept on a `SERVICE_UPDATE` | A rename must not keep a service in a retired department |
| `service_pending` in the catalogue feature | Built in tariff changes (builder 3), tested through the API (builder 4) | It refuses a tariff line naming a service whose creation is pending |
| A price lists screen | A card on `/billing` | One screen; the list is short |
| A date picker for the effective date | A `YYYY-MM-DD` text input | No new npm dependency |
| Kinds on the frontend carry a title and a review screen | Also the propose permission, the proposer's home screen, the query keys a decision affects and the line-code words | Platform screens stay free of billing imports |
| Test timeouts as before | Frontend `testTimeout` 20 s, `asyncUtilTimeout` 5 s | Typing tests timed out under parallel load |
| `seedDemoBilling(prisma, { today })` | `seedDemoBilling(prisma, { now })` | `decide` and the doctor check need an instant; "today" is derived from one clock reading |
| "One transaction per step" | A stage's proposal is one transaction and its approval another (`decide` opens its own) | An interrupted stage is left PENDING, and the next run approves it |
| Re-runs: "nothing is added while any `catalogue_change` by `demo_billing_exec` exists" | Each stage is recognised by its maker and fixed note; a PENDING approved-stage is completed; a stage left PENDING past its effective date is withdrawn and proposed again (renewal, above); any other rejected or withdrawn stage stops the seed | A run interrupted between stages would otherwise never finish, and the rule would hide that; a request past its date can never be approved, so the demo inbox would stay unusable |
| `mayApprove` true once the seed confirms `billing_head` hospital-wide | The approver must hold `billing.tariff.approve` and `billing.catalogue.approve` hospital-wide and be able to log in; the maker is checked the same way for its three permissions | It checks what the engine checks, and never acts as a login that could not act in the app |
| 5 imaging services | 5 RAD-* services in category INVESTIGATION, department RADIOLOGY | There is no imaging category |
| No new environment variables | `DEMO_PASSWORD`, read only by the demo seed | Asked for by the user, to give every demo login one known password; it is checked against the password rule and never printed |
| A password change refuses the current password | `DEMO_PASSWORD` may equal a login's current password | Re-running `--reset-passwords` with the same value (to end sessions) must work; it is an operator action on his_dev only |
| Demo logins' passwords printed by the script | The printing moved to `demoSeedSummary` in [demo-seed.js](../../backend/src/demo-seed.js) | So a test can prove a shared password never appears |
| `decide` step order: a request that is not PENDING is 409 `approval_already_decided` (step 5) before "`withdraw` by anyone else" is 403 (step 6) | A withdraw by anyone but the requester is 403 `forbidden` before the transaction, whatever the status | The 409 carries the status, the decision time and whether the caller decided it; a 403 tells someone who could never withdraw nothing about the request |
| Home (section 7): approvers go to `/approvals`, proposers to `/billing`, cashiers keep the old home page | Every user's home is a page of task tiles in plain words, built from their permissions, with the inbox and waiting-request counts | The user asked for a role home rather than a redirect; one page serves every role, and approvers reach the inbox in one click |
| "My requests" for proposers of either kind (section 7) | In the navbar for proposers, and in the user menu for every login (its route lets every login in) | Someone whose proposer role was removed must still find and withdraw their waiting requests |
| `pending` entries of `GET /billing/services/:id/tariffs` (section 4.2) | Each also carries `blockedBy` (`effective_date_passed` or null) | A waiting change past its date stays listed, as it is still undecided, but the service page marks it as the inbox does |

## Still open

These are recorded so they are not mistaken for finished work:
- **Slice 2b, before go-live.** The CSV import and export (Step 9 and every CSV part), the codes `csv_unreadable` and `nothing_to_change`, the import routes and the tariff import's missing-services panel. `createCatalogueChange` stores the source `FORM` only today; the `billing_change_source` enum already has `CSV`.
- **The 1,000-line import measurement**, with slice 2b.
- **The hospital's 17 open questions** (spec section 9) run on their defaults: no tax columns, panels without cash fallback, one approver, same-day changes allowed with tomorrow as the form default, and front office not seeing prices.
- **Load targets not measured**: `resolvePrices` p95 under 20 ms for 50 items, and the inbox p95 under 200 ms. The Playwright journeys now exist (`npm run e2e`, 14 journeys covering this slice and slice 1); they found the Check button moving under the mouse on Propose a price change, now fixed.
- **Re-authentication before approving** (TOTP), auto-expiry of stale requests and notifying approvers: they need TOTP, the job runner and notifications.
- **Module boundaries.** A second hospital module has landed, but the lint rules are still path patterns: `eslint-plugin-boundaries` would be a new npm dependency, which this slice did not add.
- **The demo's waiting revision** starts 30 days after the seed ran. Left waiting past that date, the inbox shows it as "Cannot be approved: date passed" until `npm run db:seed:demo` runs again and renews it.
- **Bundle size**, the 2-connection counter pool, and the purge jobs, as before.
