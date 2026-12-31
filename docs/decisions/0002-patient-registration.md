# 0002 Patient registration: UHIDs, the duplicate gate, idempotency and lookup logging

Date: 2026-12-13. Status: accepted.

Phase 1, slice 1: search for a patient, register one (with a duplicate check the server enforces), open the record, and correct its registration details. This record keeps the decisions that matter later, the places where the code differs from the spec and why, and the measurements. All data in the repository is synthetic.

What was built:
- **Database.** Two migrations, [`platform_idempotency_access`](../../backend/prisma/migrations/20261213043003_platform_idempotency_access/migration.sql) and [`patients`](../../backend/prisma/migrations/20261213045827_patients/migration.sql). They add five tables: `idempotency_key`, `patient`, `patient_identifier`, `patient_duplicate_decision` and `patient_revision`.
- **Platform engines.** Random numbering, idempotency keys, access and lookup logging, named locks, per-user limits and date-only column helpers.
- **Patients module.** The first hospital module: [backend/src/modules/patients/](../../backend/src/modules/patients/).
- **Screens.** Search, registration with duplicate review, the patient page and the edit form: [frontend/src/features/patients/](../../frontend/src/features/patients/).
- **Demo seed.** `npm run db:seed:demo` fills his_dev only.

## Spike: a trigram index through Prisma

Prisma 7.10.1 handles the `pg_trgm` GIN index without help: `@@index([nameKey(ops: raw("gin_trgm_ops"))], type: Gin, map: "patient_name_key_trgm_idx")`. No preview feature is needed beyond the existing `partialIndexes`, and no `extensions` block either. Only the `CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public` line is written by hand, at the top of the migration. `pg_trgm` is a trusted extension, and `his_owner` owns the database, so no superuser is needed.

How it was tested: in a scratch copy, against scratch databases that were dropped afterwards. `migrate deploy` applied the migration, and both drift directions passed. The `postgresqlExtensions` fallback was not needed and not tried.

## Decisions

### The UHID is random, carries a check digit, and is never reused

**What it is.** A UHID is 10 digits from `crypto.randomInt` (the first is 1-9), followed by a Verhoeff check digit. `issueRandomNumber` ([numbering.js](../../backend/src/platform/numbering/numbering.js)) draws again while the number is taken. Registration runs it while holding the registration lock, so the "is it taken" check is exact. `patient.uhid UNIQUE` is the backstop.

**Why random.** A counter would reveal how many patients the hospital has, and which numbers exist. The check digit catches every single-digit typo and every swap of two neighbouring digits before a lookup runs. A UHID is a printed label, not a credential: knowing one gives no access.

**Never reused.** A merged patient keeps its number. `his_app` has no UPDATE grant on `uhid`.

**The algorithm exists twice.** JS has `isVerhoeffValid` in [shared/src/verhoeff.js](../../shared/src/verhoeff.js), which computes its tables from their definitions. SQL has `his_verhoeff_valid`, which the `patient_uhid_valid` CHECK uses, with hand-typed tables. [db-guarantees.test.js](../../backend/test/db-guarantees.test.js) compares the two on:
- 1,000 random UHIDs, with every single-digit error and every adjacent swap;
- random digit strings;
- odd inputs: other scripts' digits, whitespace and a trailing newline.

[patients-db.test.js](../../backend/src/modules/patients/patients-db.test.js) checks that the CHECK agrees with `isValidUhid` on real inserts. Both functions return false for fewer than 2 digits; the spec's SQL returned true for `'0'`.

**Counter series later.** Gapless series, such as OPD tokens and bills per financial year, are a different engine. They come with the token slice.

### Names are matched in SQL only

`his_name_key` is the only fold. The trigger `patient_before_write` uses it to store `patient.name_key`, and search and the duplicate check use it to fold what was typed.

What it does:
- keeps a-z only, so other scripts' letters are dropped;
- drops the titles mr, mrs, ms, miss, dr and smt;
- folds each word with `his_fold_name_token`: Laxmi/Lakshmi, Guptha/Gupta, Md/Mohd/Mohammed, Kr/Kumar, and the other spellings in the spec's list;
- sorts the words, so word order does not matter.

Similarity is `pg_trgm`, through the GIN index. A test checks that both the `%` and the `<%` query use the index.

Two rules follow:
- **Changing the fold needs a migration.** The same migration must recompute every stored key. JS has no copy that could drift.
- **The database derives the key.** It also forces every new patient to ACTIVE, unmerged, version 0, so code never sets those values.

### Duplicate scorer v1, and the gate the server enforces

The scorer ([duplicate-check.policy.js](../../backend/src/modules/patients/features/duplicate-check/duplicate-check.policy.js), `SCORER_VERSION = 1`) adds points for name, birth date, sex, mobile, relative's name and PIN, as in spec §4.3. It then bands the result.

| Band | Rule | What the gate does |
| --- | --- | --- |
| SAME_IDENTIFIER | Another patient holds the same active old hospital number | 409 `identifier_in_use`. Can never be overridden. |
| LIKELY | Score ≥ 70, name points ≥ 30, at least one corroborating fact, no hard conflict | 409 until the clerk gives a "different person" decision with a reason |
| POSSIBLE | Score ≥ 45 otherwise | 409 once, until the clerk confirms they have seen the list. Never blocks after that. |

**One change from the spec: the 30-point name band starts at similarity 0.7, not 0.6.** At 0.6 the first honest run failed the floor on false LIKELYs: 8 of 150 DIFFERENT pairs (0.053, over the 0.05 ceiling). All 8 were twins with similarity 0.65-0.72 and every family fact in common. As spec §4.6 asks, the rule was tuned, not the floor.

Thresholds measured:

| 30-point band starts at | SAME pairs that stay LIKELY | DIFFERENT pairs that become LIKELY |
| --- | --- | --- |
| 0.6 (spec) | 122 | 8 |
| 0.7 (chosen) | 104 | 2 |
| 0.75 | 96 | 0 |
| LIKELY needs 40 name points (band at 0.6 or 0.7) | 73 | 0 |

0.7 was chosen because it lost the fewest SAME pairs from LIKELY while meeting the ceiling. A SAME pair that drops to POSSIBLE is still shown to the clerk.

Current results ([duplicate-quality.test.js](../../backend/src/modules/patients/features/duplicate-check/duplicate-quality.test.js), 300 labelled synthetic pairs). The test runs in `npm test` and fails if a floor is missed.

| | LIKELY | POSSIBLE | hidden |
| --- | --- | --- | --- |
| SAME (150) | 104 | 46 | 0 |
| DIFFERENT (150) | 2 | 50 | 98 |

Recall (LIKELY or POSSIBLE) on SAME pairs is 1.000 (floor 0.90). False LIKELY on DIFFERENT pairs is 0.013 (ceiling 0.05). LIKELY precision is 0.981.

What these numbers do not prove:
- **The fixture is easy in places.** It is synthetic, and 79 of the 150 SAME pairs keep an identical exact date of birth.
- **The threshold may be overfitted.** It was tuned on the same fixture that gates it.
- **The known hard case was not tested.** Spec §4.4 records it: initials only ("R K Sharma") with no phone or relative in common, which would be hidden. The fixture has 16 initials-only pairs, and none was missed.
- **Twins still reach LIKELY.** Two twin pairs do. The clerk then decides; the gate stops a silent duplicate, not the review.
- **Strangers add review work.** All 30 "common-name strangers" pairs show as POSSIBLE: same common name, same sex, born within a year, nothing else shared.

The go-live gate stays as planned: at least 200 labelled real pairs, with sign-off from the front office.

**Order of candidates.** The spec orders by score. The code orders by band (SAME_IDENTIFIER, then LIKELY, then POSSIBLE), then score, highest first, then UHID, so the candidates that need a decision come first.

**The cap applies to POSSIBLE candidates only.** The spec caps the list at 10. As first built, the cap cut the whole list, and the gate judged only that list. Band order did not make that safe: with 11 LIKELY candidates, the 11th was never shown, and deciding the 10 shown registered the patient (found in verification). Now every SAME_IDENTIFIER and LIKELY candidate is always returned in the 409 and must be decided; at most 10 POSSIBLE candidates are added (`candidatesToShow` in [duplicate-check.policy.js](../../backend/src/modules/patients/features/duplicate-check/duplicate-check.policy.js)). The retrieval LIMITs bound the total: 200 by name, 50 by mobile, 10 by old number. So `MAX_DUPLICATE_DECISIONS` in the contract rose from the spec's 20 to 260, the most candidates the check can list; with 20, more than 20 LIKELY candidates would have made the registration impossible. A test keeps the two in step.

**Where the rules run.** Registration rules (a future date of birth, an age over 120, a child without a parent or guardian) run in the route, after `validate`. They run before the Idempotency-Key check and before the lookup limit, so a typo costs no lookup point and needs no key. The spec put them inside the service.

### One registration at a time, hospital-wide

Registration takes the advisory lock `patients.register` inside its transaction. The duplicate check and the insert are then one step across all counters: a duplicate registered a moment ago at another counter is always seen.

**Lock order.** The Idempotency-Key is claimed first, then the named lock, so two requests can never wait on each other in a cycle.

**Waits are bounded.** `lock_timeout` is 3 s, after which the request gets 503 `try_again`. `lockByName` refuses to run outside `withTx`: there, the lock would end with the statement and protect nothing.

**Cost.** Registrations across the hospital are serialized. Throughput under real load has not been measured; the load test is deferred.

### Idempotency keys for creating POSTs

Registration needs an `Idempotency-Key` header (a UUID v4); the scope is `patients.register`. How it works ([idempotency.js](../../backend/src/platform/idempotency/idempotency.js)):
- **Claimed in the business transaction.** A failure (a 422, a 409 duplicate review, a 503) rolls the claim back with everything else. The same key then works on the corrected resubmit.
- **No IN_PROGRESS state.** Nothing stale can be left behind.
- **Twins wait.** A second request with the same key waits on the unique index, for at most 3 s. It then replays if the first committed, or does the work if the first rolled back.
- **Keys are per user.** The database stamps the owner; code never sets it.
- **Each key is bound to one request.** The row keeps a SHA-256 of the zod-parsed body together with the scope, never the body itself. The same key with a different body is 422 `idempotency_key_reused`, which carries `resourceId` only when the scope matches.

Beyond the spec:
- **The outcome is written once.** Trigger `idempotency_key_outcome_once` refuses to change an outcome once it is set, and lets only the user who claimed the key write it (SQLSTATE `HIS03`, a 500). Without it, the column grant would have let `his_app` rewrite any committed outcome.
- **The scope is checked twice.** A CHECK constrains its shape, and the code checks it again when the router is built.
- **Twins always time out.** `idempotent()` sets `lock_timeout` to 3 s unless the transaction already set one.

**A replay re-reads the record.** It answers with the stored status (201), the same `Location` header and `Idempotent-Replayed: true`, and shows the record as it is now. The permission middleware runs again first, so a user whose permission was revoked gets 403.

**A replay writes an ACCESS row.** The user is shown the record again, maybe days later.

**Expiry.** None in this slice. Purging keys after 30 days waits for the job runner.

### Who opened which record, and who looked up whom

**Opening a record.** `recordAccess` calls the SQL function `his_record_access`, which writes an `ACCESS` row to `audit_event`: one per user, table and row in any 15 minutes. It is `SECURITY DEFINER`, because `his_app` has no grant on `audit_event`. It runs in the same transaction as the read, so if the log cannot be written, nothing is returned. It is stricter than the spec's version:
- It finds the table by exact name in the catalogue, and the table must have the `his_audit` trigger and a uuid `id`.
- The row id must be a lower-case UUID, and the row must exist.
- Error messages never echo the arguments, so no typed value can land in `audit_event.row_id`.

Every refusal is `HIS02`, which the API answers as 500. Three routes write an ACCESS row:
- `GET /patients/:id`, but only after the patient is found (a 404 writes none);
- every 200 from `PATCH /patients/:id`, a change that alters nothing included (otherwise a no-op PATCH would be an unlogged read of the full record);
- an idempotent replay.

**Searching.** `recordLookup` writes one `security_event` (kind `record_lookup`) per search, in the search's transaction. It holds the mode and the ids shown, never what was typed, and misses are logged with 0 results. The ids must be UUIDs, at most 500, so a name or a phone number cannot slip in.

A registration refused with candidates (409) logs mode `duplicate_check` with the candidates' ids. That entry is written after the rollback; if it cannot be written, the candidates are not shown. A successful registration writes no lookup row: the new patient's own audit rows record it.

**Known over-logging**, accepted rather than lose a row:
- Express answers HEAD with the GET handler, so `HEAD /patients/:id` also writes an ACCESS row.
- Two first opens by the same user at the same moment can both write one: there is no lock around the 15-minute check, to keep chart opens free of lock contention.

### Per-user lookup limits

Every search and every registration is a lookup. The limits are constants in [patients.limits.js](../../backend/src/modules/patients/patients.limits.js) until a settings engine exists:

| Counter | Points | Window |
| --- | --- | --- |
| `patient_lookup_15m` | 120 | 15 minutes |
| `patient_lookup_day` | 2,000 | 1 day |

**Costs.** A lookup costs 1 point on both counters. A search by number (UHID, mobile or old number) that finds nothing costs `numberMissExtra` (2) more, taken after the search commits.

**When a limit is reached.** The answer is 429 `rate_limited` with `Retry-After`; if both counters refuse, it gives the longer wait. The request that first goes over a counter writes one `security_event` of kind `record_lookup_limited`; later refusals do not, so a script cannot flood the log.

**If the counter store is down,** the request fails rather than skip the limit.

**What the limits allow.** A UHID guesser gets about 660 guesses a day. At 1 million patients that is about 0.07 hits a day, and every guess is logged.

**The miss charge is a consume, not a bare penalty.** The spec's `penalise(userId)` became `penalise(ctx)`. As a consume, a miss that crosses the limit is itself the "first refusal" and is logged; a bare penalty would have left that crossing unrecorded.

**The counter pool.** The counters share the login limiter's pool of 2 connections, now named `his_rate_limit`. That pool gained an `error` listener: an idle connection dropped by a database restart would otherwise crash the process. Its size is unchanged, which is a load-test question.

**Not limited:** opening a record by id. Ids are random UUIDs and cannot be guessed.

### Permissions

**All patient permissions need a hospital-wide grant.** Each patient route calls `requirePermission(code, { hospitalWide: true })`. Patients belong to the hospital, not to a ward, so a grant for one unit must not quietly reach every patient. Such a grant gets 403 `forbidden`, with the title "You hold this permission only for some units; this needs it hospital-wide".

**Two routes need a second permission:**
- `POST /patients` needs register and read: a 409 shows other patients.
- `PATCH /patients/:id` needs update and read: the answer shows the whole record. The spec names update only.

**Seeded roles.** Four patient-facing roles are added: `front_office` (read, register, update), and `cashier`, `doctor` and `pharmacist` (read). The doctor and pharmacist roles were stubs for demos: clinical roles need a verified professional registration, which was not built yet. (Superseded by [decision 0005](0005-professional-registration.md): both roles now need a current verified registration.) IT and HR roles hold no patient permission.

**Unregistered codes are refused.** `assertSeedRoles` stops any seed before it writes if a role holds a code missing from `shared/src/permissions.js`.

### The database is stricter than the spec

Each item below has a test and was mutation-checked when it was built.
- **`his_is_clean_text(text)`.** It refuses empty text, leading or trailing spaces, control characters, and bidi marks, embeddings, overrides and isolates. It allows zero-width joiners, which Indian scripts use. CHECKs apply it to the address, city or village, and every note and reason column. The zod contracts refuse the same characters, so a seed or import that skips the API cannot store them either.
- **More CHECKs on the new tables.** A decision's `reasons` must be 1-16 snake_case codes, so a scorer reason can never hold a name, number or date. A revision's `changed_fields` must be at most 32 snake_case words, and `previous` must be a JSON object. Identifier `version` must not be negative.
- **Pinned functions.** `patient_before_write` runs with `search_path = pg_catalog`, and its EXECUTE is revoked from `PUBLIC`.
- **Narrow grants on `patient`.** `his_app` may UPDATE only the demographic columns and `version`: never `uhid`, `status`, `merged_into_id`, `name_key` or the stamps. `his_report` may read `id`, `sex`, `birth_date_estimated`, `status`, `merged_into_id`, `created_at` and `created_by_id`, and nothing that identifies a person. On `patient_duplicate_decision` it may read `id`, `patient_id`, `candidate_id`, `band`, `score`, `scorer_version`, `reasons`, `clerk_reason`, `created_at` and `created_by_id`: not `note`, `updated_at` or `updated_by_id`. It has no grant on `patient_identifier`, `patient_revision` or `idempotency_key`.
- **Merge rules for every patient reference.** Every column that references a patient must appear in `PATIENT_MERGE_RULES` ([merge-rules.js](../../backend/src/modules/patients/merge-rules.js)). A test reads the foreign keys from the catalogue and fails on any column missing from the list. It also fails on a patient-reference column that has no foreign key.

### Editing a registration (PATCH)

**Optimistic.** The body carries the version the user saw. The update succeeds only while the row is still ACTIVE at that version; otherwise the answer is 409 `conflict`. No Idempotency-Key is needed.

**Revisions.** Each change that alters something writes a `patient_revision` row, with the reason and the old values of the changed columns.

Added beyond the spec:
- **Waits are bounded.** `lock_timeout` is 3 s, then 503 `try_again`.
- **Registration-day rule.** A date of birth after the day the patient was registered is a 422 with its own message. The `patient_birth_date_range` CHECK would also refuse it, but only as the less helpful `rule_violated`.
- **Error paths name request fields** (`changes.relative`, `changes.birth.date` and so on).
- **The rules run on the record as it would be after the edit.**

**A consequence.** A patient who has since passed 120 years cannot be edited at all until the date of birth is corrected.

### The demo seed refuses everything but his_dev

`npm run db:seed:demo` ([seed-demo.js](../../backend/scripts/seed-demo.js), composed in [demo-seed.js](../../backend/src/demo-seed.js)) first runs `assertDemoDatabase` ([demo-guard.js](../../backend/src/platform/seed/demo-guard.js)), on the same client that will write. It refuses unless all three hold:
- **NODE_ENV** is unset, `development` or `test`. This is an allow-list; the spec refused only `production`.
- **The database**, `current_database()`, is exactly `his_dev`: no trimming, no case folding, no prefix match.
- **The role**, `current_user`, is exactly `his_app`. This is not in the spec. It makes the seed go through the same grants, triggers and CHECKs as the API.

A test drives `runDemoSeed` against his_test through a recording proxy. It shows the refusal comes after exactly the guard's one query and before any write. With NODE_ENV=production, the refusal comes before any query at all.

**What it creates:**
- **Four demo logins**, `demo_clerk`, `demo_cashier`, `demo_doctor` and `demo_pharmacist`, each with its role hospital-wide and linked to staff records `DEMO-0001` to `DEMO-0004`.
- **200 patients** in one transaction, all or none, as the system user, holding the registration lock:
  - 20 near-duplicate pairs in 5 kinds: 16 score LIKELY against each other and 4 POSSIBLE, and a test checks each pair against the real duplicate check;
  - 10 families who share a phone (29 people);
  - 131 unrelated people.

**How the patients are written.** Each one is parsed with the API's contract and checked with its rules (`prepareRegistration`). It is then written with `createPatientRecord`, the registration service's own UHID-issuing path; the spec says "through the registration repo". The duplicate gate is deliberately skipped, because the pairs are meant to be duplicates.

**Re-running.**
- **Patients:** nothing is added while any patient created by the system user exists.
- **Logins:** existing ones keep their passwords. `-- --reset-passwords` gives new ones, and also ends every session those logins hold, writes a `password_reset` security event and notifies other API processes.
- **Accounts that are not the demo's:** a login with a demo username that is not linked to its demo staff record is refused, so the seed can never take over someone else's account.

### Frontend: TanStack Query for all server data

The spec said search results are "not cached". The user's rule is TanStack Query everywhere, so the two were combined:
- **Search** is a `useMutation`. Its result goes into the query cache with `setQueryData` (`['patients','last-search']`), and is cleared first on every new search.
- **Reads** use `useQuery`.
- **Memory only.** Everything lives in memory, with no persister (a lint rule bans persister packages). Unused data is dropped after 5 minutes, and `queryClient.clear()` runs at session end.
- **Mutations use `networkMode: "always"`.** An offline write fails at once with `network_error`; the browser can never send it later on its own.

### Lint: the module boundary rules now fire

The old `#modules/...` and `#platform/...` patterns used `group` (gitignore syntax), where a leading `#` makes the line a comment. They matched nothing. They are now `regex` patterns:
- `platform/` may not import `#modules`;
- a module may reach another module only through its `index.js`;
- `shared/` may not import any `#` alias.

A new rule stops a feature from importing another feature's `*.repo.js`. [backend/test/lint-rules.test.js](../../backend/test/lint-rules.test.js) runs the real config through the ESLint API, so a rule that silently matches nothing fails a test. The frontend's data rules have the same kind of test, in [frontend/src/lint-rules.test.js](../../frontend/src/lint-rules.test.js).

## Fixes after verification (2026-12-13)

An independent verification of this slice found four faults. Each fix has tests, and each was mutation-checked: with the fix undone, a test fails.
- **A. Lost update on the edit page.** After a 409 and Reload, only the version moved to the fresh record. Untouched fields kept their stale values, so the next save sent them and silently undid the other user's edit. Now the fields this user changed are measured against the record the edit was made on. Reload rebases the form: fresh values, with only this user's changes on top. Each field both users changed is shown side by side (theirs, yours), and a save sends only this user's changes, on the fresh version ([patient-form.js](../../frontend/src/features/patients/patient-form.js), [EditPatientPage.jsx](../../frontend/src/features/patients/patient/EditPatientPage.jsx)).
- **B. One-letter name searches.** The "one 2-letter word" rule was checked on the typed text, but the fold can leave one letter: "aa", "Mr aa", "bh", "ee". A probe with "aa" and an age got 20 rows. `prepareSearch` now refuses with 422 on `name` unless the folded key has a word of at least 2 letters. It runs before the limiter, so the refusal costs no point and writes no log ([security.md](../security.md#patient-lookups-limits-and-logs)).
- **C. More than 10 LIKELY candidates.** The cap of 10 applied to the whole list, and the gate judged only that list, so an 11th LIKELY match escaped its decision. The cap now applies to POSSIBLE candidates only, and the contract takes up to 260 decisions (see "The cap applies to POSSIBLE candidates only" above).
- **D. Review focus on a repeated 409.** The review modal stays open while it resends, and focus was requested only when it opened. On a second 409, focus fell to the page body. Now focus also moves when a 409 brings a new list of candidates: to the first undecided LIKELY card ([DuplicateReview.jsx](../../frontend/src/features/patients/registration/DuplicateReview.jsx)).

## Departures from the spec, in one place

| Spec | Code | Why |
| --- | --- | --- |
| `verhoeffValid` | `isVerhoeffValid`, false for fewer than 2 digits (JS and SQL) | Matches the other `is...` names; a check digit needs something to check |
| Name band 30 from similarity 0.6 | From 0.7 | Measured above |
| Candidates ordered by score | By band, then score, then UHID | The candidates that need a decision come first |
| Candidate list capped at 10 | Only POSSIBLE candidates capped at 10; every SAME_IDENTIFIER and LIKELY one always listed | Each of them gates the registration; a capped list let an unlisted LIKELY match through |
| At most 20 decisions per registration | At most 260 | The most candidates the check can list; every LIKELY one must be decided |
| Rules inside the registration service | In the route, before the key and the limiter | A typo costs no point and needs no key |
| `penalise(userId)`, a bare penalty | `penalise(ctx)`, a consume; after the search commits | A crossing caused by a miss is logged |
| PATCH needs `update` | `update` and `read`, both hospital-wide | The answer shows the whole record |
| ACCESS on GET only | Also on a PATCH 200 and on a replay | Each shows the record |
| `his_record_access` by `to_regclass` | Exact catalogue lookup; audited table; lower-case UUID; the row must exist; no argument echoed | No typed value in `audit_event`; no aliasing by quoting |
| `idempotency_key` with a column grant | Plus a write-once trigger and a scope CHECK | The grant alone let the app rewrite outcomes |
| `patient_before_write` with `search_path = pg_catalog, public` | `pg_catalog` only, EXECUTE revoked from PUBLIC | It calls only `public.his_name_key`, fully qualified |
| Demo guard: not production, `his_dev` | Allow-list for NODE_ENV, exact `his_dev`, and `current_user = his_app` | The more robust choice |
| Demo patients through the registration repo | Through `createPatientRecord` (registration service) | One place issues UHIDs |
| Search "nothing is cached" | TanStack Query cache, memory only | The user's rule |
| CI regression gate for the scorer | The quality test runs in `npm test` | There is no CI for now ([architecture.md, section 11](../architecture.md#11-checks-before-committing-no-ci-for-now)) |
| A MERGED record: the screen redirects to the survivor (§5.3); the banner shows a red "Merged into UHID" bar with a link (§8) | The red bar and the link, with no automatic redirect | The two sections conflict. The bar was chosen so the user notices the merge instead of landing on another record unawares |
| Home sends users with `register` to `/patients` | Only users with `register` and `read`, both hospital-wide | Search needs `read`, and registering needs both; a user with `register` alone would land on a refusal |
| Title rule `/^(mr\|mrs\|ms\|miss\|dr\|smt)\b\.?(\s\|$)/i` (§5.5) | `/^(?:mr\|mrs\|ms\|miss\|dr\|smt)(?![a-z])/i`: also refuses "Mr.Ramesh" and "Smt-Sunita" | The spec's rule lets a title glued to the name through ("Mr.K S"); the name key drops titles, which could leave only initials to match on |
| Server 422s map through `fieldErrors()` (§8) | Through `mapErrors()` in [patient-form.js](../../frontend/src/features/patients/patient-form.js) | It also maps `patient.*` and `changes.*` paths onto form fields, for registration and edit alike |
| The contract and `registrationRuleErrors` run on blur and on submit (§8) | The form is read on every change; a field's message shows once it has been left, or on submit. The registration rules run only once the zod contract passes | The rules need a parsed patient; this is the order the API uses |
| A patient read writes an ACCESS row | A PATCH answered 422 or 409 writes none, though it can reveal small facts: that no guardian is on record (a rule failure), or that the record was merged | Accepted: the caller holds `read` hospital-wide, and these answers show no record |

## Still open

These are recorded so they are not mistaken for finished work:
- **Go-live gate.** At least 200 labelled real pairs, with sign-off from the front office. It needs approved real data.
- **Load test** at 1 million synthetic patients. Targets: search p95 under 300 ms, registration p95 under 500 ms with the hospital-wide lock. Watch the 2-connection counter pool.
- **Purges.** Old `idempotency_key` rows (after 30 days) and expired `rate_limit` rows, once the job runner and its `his_maint` grants exist.
- **Partial-name search.** Measured in verification, on synthetic names:
  - With exact spelling, 2 of 3 words plus the right age found the patient in all 210 searches (100%). Word similarity never fell below 0.5, but for words of 3-12 letters the minimum was exactly 0.500, so there is no margin.
  - The misses come from a misspelling together with a left-out word: 8.4% of such searches on realistic names fall below 0.5, for example "Rapi Ghosh" against "Ravi Kumar Ghosh" at 0.444.
  - It stays open, to be tuned on the go-live labelled pairs.
- **Merging duplicates, editing identifiers, ABHA, emergency registration, printing.** Deferred, as listed in spec §10.
