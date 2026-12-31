# Phase 2 journeys (e2e/phase2)

Playwright journeys on a database seeded by the full demo seed, so they follow the demo script
([docs/handover/demo-script.md](../../docs/handover/demo-script.md)) with its people, patients and cases. What they cover and why:
[decision 0042](../../docs/decisions/0042-phase-2-integration-testing.md). The OPD suite (`e2e/tests`, `npm run e2e`) is separate.

## Running

Run from the repo root. `E2E_SLOT` (0 to 7, default 0) picks the slot: database `his_test_e2e_p2_<slot>`, API `4200+slot`,
app `5200+slot`, patient server `4300+slot`, patient page `5300+slot`. Use your own slot; never share one.

| What | Command |
|---|---|
| Everything on a fresh stack (about 3.5 minutes of setup, then the journeys; database dropped after) | `npm run e2e:p2` |
| Build and seed a stack and keep it running (prints "ready") | `E2E_SLOT=3 npm run e2e:p2:up` (leave it running; Ctrl+C stops and drops) |
| One file against that stack, no rebuild | `E2E_SLOT=3 E2E_P2_ATTACH=1 npm run e2e:p2 -- phase2/journeys/4-13-admission.spec.js` |
| Stop the stack and drop the database | `E2E_SLOT=3 npm run e2e:p2:down` (wait for "ready" before running it) |

A journey may consume a demo case, so it is written to pass **once on a fresh stack**; to run it again, `down` and `up`.
Logs of the processes are in `e2e/.output/p2-<slot>/logs/`, failure traces and screenshots in
`e2e/.output/p2-<slot>/test-results/` (`npx playwright show-trace <trace.zip>`). All of `e2e/.output` is git-ignored.

## Rules

- One spec per scenario: `journeys/4-13-admission.spec.js`. Your own helpers go in `support/<builder>.js`; do not edit
  another builder's files or `support/journey.js` (report what is missing).
- Use the exact labels on screen. No sleeps and no `waitForTimeout`: use Playwright's auto-waiting and `expect`.
- Drive the screens as the scenario's people; assert what they see, and the refusals the scenario names.
- The demo seed's cases are dated from the moment it ran: some are time-dependent (round due times, "twenty minutes
  ago", the 12:00 "Not seen today", the 9:00 digest). If a case differs from the scenario, report it; do not change the seed.
- Never print the run's password, a two-step code or the feedback link.
- Do not touch `his_dev`, the dev ports or the OPD suite's files.

## Helpers: `support/journey.js`

```js
import { test, expect, mainNav, navigate, logIn, logOut, apiAs, runJob, openFeedbackLink, urlPath } from "../support/journey.js";
```

- `test` is Playwright's `test` plus the fixture **`people`**: `await people.as("anil.joshi")` returns a `page` logged in as that
  demo username (its own browser context; the same page if asked again in this test; contexts are closed after the test).
  Two-step logins (`itadmin`, `vikas.chauhan`, `sudhir.gairola`) are handled: the codes come from authenticators set up by the global setup.
- `navigate(page, "Bed board")` clicks a main-menu link by label (matched from the start of its name). If a label appears twice
  (some menus repeat a name) use `mainNav(page).getByRole("link", { name: ... }).first()`.
- `logIn(page, username)`, `logOut(page, displayName)`, `submitLogin(page, username, { with })` (for a wrong-password check),
  `submitSecondStep(page, code)`, `authenticatorOf(username).nextCode()`, `needsTwoStep(username)`.
- `apiAs(username)`: an `ApiSession` logged in (not for two-step logins): `.send(method, path, body, headers)` and
  `.expect(status, what, method, path, body, headers)`; creating POSTs need `{ "Idempotency-Key": crypto.randomUUID() }`.
  Use it for setup a screen would make slow, never in place of the screen a scenario is about.
- `runJob(name, runKey?)` runs one background job's function now against the slot's database, through the platform runner
  (no worker runs in this suite). `name` is a `JOB_NAMES` value (`shared/src/census-rules.js`, e.g. `"mis.daily_snapshot"`);
  `runKey` defaults to today's key. Returns `{ outcome, counts, runKey, errorCode? }`; `NOT_CLAIMED` means that key already ran.
- `openFeedbackLink()`: the one open patient-page feedback link the demo seed made (scenario 4.32), or null. `PATIENT_PAGE_URL`,
  `API_URL`, `password()`, `slot` (the slot's config), `UUID`, `urlPath("/x/{id}")`.

## How the harness works (support/)

`config.js` (slot to ports and paths), `database.js` (the slot's database), `seed-child.js` (platform seed, the first IT admin,
then `runDemoSeed` behind a client that answers only the guard's one query as his_dev: no backend file is changed), `stack.js`
(builds, starts the API, patient server and two previews, enrols two-step logins), `global-setup.js`, `up.js`, `down.js`,
`run-state.js`, `run-job-child.js`. The run password and the two-step secrets live in `process.env` for a normal run. In attach mode
`up` writes them to `e2e/.output/p2-<slot>/state.json` (mode 0600, deleted at `down`), because the journeys run in another process.
