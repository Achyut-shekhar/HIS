// What the Phase 2 journeys share. Import `test` and `expect` from here, not from @playwright/test:
//
//   import { test, expect, mainNav } from "../support/journey.js";
//   test("scenario 4.x ...", async ({ people }) => {
//     const doctor = await people.as("anil.joshi");      // a page logged in as that demo login (cached for this test)
//     ...
//   });
//
// All logins are demo usernames (docs/handover/demo-script.md part 2); all share the run's password, which stays in memory.
// Logins that need two-step login (itadmin, vikas.chauhan, sudhir.gairola) are handled for you: their authenticators are
// seeded by the global setup. Contexts opened through `people` are closed when the test ends.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import path from "node:path";
import { test as base, expect } from "@playwright/test";
import { ApiSession } from "../../support/seed-api.js";
import { Authenticator } from "../../support/totp.js";
import { E2E_DIR, slotConfig } from "./config.js";
import { databaseUrls } from "./database.js";
import { ENV } from "./run-state.js";

export { expect };
const execFileAsync = promisify(execFile);
export const slot = slotConfig();

/** The run's password (set by the global setup in process.env; never on disk in a normal run). */
export function password() {
  const value = process.env[ENV.PASSWORD];
  if (!value) throw new Error("E2E_P2_PASSWORD is not set: run through `npm run e2e:p2` (or attach to `npm run e2e:p2:up`)");
  return value;
}

/** The one open patient-page feedback link the demo seed made (scenario 4.32), or null if the seed made none. Open it with page.goto(). */
export const openFeedbackLink = () => process.env[ENV.SLIP] ?? null;
/** The patient page's address (a different origin from the app). */
export const PATIENT_PAGE_URL = slot.patientWebUrl;
/** The API's address, for ApiSession (rarely needed: prefer the screens). */
export const API_URL = slot.apiUrl;

export const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** A whole app path, anchored: urlPath("/patients/{id}") */
export const urlPath = (pattern) => new RegExp(`^[^?#]*//[^/]+${pattern.replaceAll("{id}", UUID)}$`);
export const mainNav = (page) => page.getByRole("navigation", { name: "Main" });

/** Clicks a main-menu link by its label (names are matched from the start: the Inbox link's name carries its count). */
export async function navigate(page, label) {
  await mainNav(page).getByRole("link", { name: new RegExp(`^${label}`) }).click();
}

// ---- Two-step login. Secrets come from process.env (normal run) or the state file (attach mode);
// the last step each login used is kept in e2e/.output/p2-<slot>/totp-steps.json (steps only, no secret) so that a restarted
// worker or a second attached run never reuses a step the server has already accepted.

const stepsFile = path.join(slot.outDir, "totp-steps.json");
const apps = new Map();

function secretsOfRun() {
  const raw = process.env[ENV.TOTP];
  if (!raw) throw new Error("E2E_P2_TOTP is not set: run through `npm run e2e:p2`");
  return JSON.parse(raw);
}

const readSteps = () => (existsSync(stepsFile) ? JSON.parse(readFileSync(stepsFile, "utf8")) : {});

/** Whether this login needs the second step (its secret was set up by the global setup). */
export const needsTwoStep = (username) => username in secretsOfRun();

/** The authenticator app of a two-step login: nextCode() gives the code for the next free step (waits for the clock if needed). */
export function authenticatorOf(username) {
  let app = apps.get(username);
  if (!app) {
    const entry = secretsOfRun()[username];
    if (!entry) throw new Error(`${username} has no two-step login in this run (only ${Object.keys(secretsOfRun()).join(", ")} do)`);
    const lastStep = Math.max(entry.lastStep, readSteps()[username] ?? -1);
    app = new Authenticator(entry.secret, { lastStep });
    const next = app.nextCode.bind(app);
    app.nextCode = async () => {
      const code = await next();
      writeFileSync(stepsFile, JSON.stringify({ ...readSteps(), [username]: app.lastStep }));
      return code;
    };
    apps.set(username, app);
  }
  return app;
}

// ---- Logging in and out through the real screens.

/** Fills and sends the login form on the screen that is showing it. */
export async function submitLogin(page, username, { with: typed = password() } = {}) {
  await expect(page.getByRole("heading", { name: "Hospital Information System" })).toBeVisible();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(typed);
  await page.getByRole("button", { name: "Log in" }).click();
}

/** On /login/verify: types a current code and sends it. */
export async function submitSecondStep(page, code) {
  await expect(page.getByRole("heading", { name: "Two-step login" })).toBeVisible();
  const form = page.getByRole("form", { name: "Two-step login" });
  if ((await form.getByLabel("6-digit code").count()) === 0) await form.getByRole("button", { name: "Use the code from the app instead" }).click();
  await form.getByLabel("6-digit code").fill(code);
  await form.getByRole("button", { name: "Verify" }).click();
}

/** Opens the login page, logs `username` in (with the two-step code when needed) and waits for their home page. Returns the page. */
export async function logIn(page, username) {
  await page.goto("/login");
  await submitLogin(page, username);
  if (needsTwoStep(username)) await submitSecondStep(page, await authenticatorOf(username).nextCode());
  // 30 s, not the default: with several stacks seeding on one machine the first page after login can take over 10 s (seen twice by P3).
  await expect(page.getByRole("heading", { name: /^Welcome, / })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(urlPath("/"));
  return page;
}

/** Logs out through the user menu (the header button named after the person: pass their display name) and waits for the login page. */
export async function logOut(page, displayName) {
  await page.getByRole("banner").getByRole("button", { name: displayName }).click();
  await page.getByRole("menuitem", { name: "Log out", exact: true }).click();
  await expect(page).toHaveURL(urlPath("/login"));
}

/** The test fixtures: `people`. */
export const test = base.extend({
  people: async ({ browser }, use) => {
    const contexts = new Map();
    await use({
      /** A page logged in as `username`; the same page when asked again in this test. Each person has their own browser context (cookies). */
      async as(username) {
        const known = contexts.get(username);
        if (known) return known.page;
        const context = await browser.newContext();
        const page = await context.newPage();
        contexts.set(username, { context, page });
        await logIn(page, username);
        return page;
      },
    });
    for (const { context } of contexts.values()) await context.close();
  },
});

// ---- The API as a person (for setup a screen cannot do quickly, or to check a refusal's problem code).

/**
 * A cookie-keeping API client logged in as `username` (support/seed-api.js ApiSession: send(method, path, body, headers),
 * expect(status, what, method, path, body, headers)). Not for logins that need two-step login.
 * Creating POSTs need an `Idempotency-Key` header: { "Idempotency-Key": crypto.randomUUID() }.
 */
export async function apiAs(username) {
  if (needsTwoStep(username)) throw new Error(`${username} needs two-step login: use people.as() and the screens`);
  return new ApiSession(API_URL).login(username, password());
}

// ---- Background jobs.

/**
 * Runs one background job's function once, now, against this slot's database, through the platform's own runner (lease,
 * job_run row, counts), as the worker would: no worker process runs in this suite.
 * `name` is a JOB_NAMES value from shared/src/census-rules.js (e.g. "mis.daily_snapshot"); `runKey` defaults to today's key
 * (a date, a month or a minute, by the job's kind). Returns { outcome, counts, runKey, errorCode? }; outcome is
 * "SUCCEEDED" | "NEEDS_REVIEW" | "FAILED" | "SKIPPED" | "NOT_CLAIMED" (that key was already done).
 */
export async function runJob(name, runKey) {
  const urls = databaseUrls(slot.dbName);
  const env = { ...process.env, NODE_ENV: "test", P2_DATABASE_URL: urls.app, P2_DB_NAME: slot.dbName, P2_JOB: name };
  delete env[ENV.PASSWORD];
  delete env[ENV.TOTP];
  delete env[ENV.SLIP];
  if (runKey) env.P2_RUN_KEY = runKey;
  try {
    const { stdout } = await execFileAsync(process.execPath, [path.join(E2E_DIR, "phase2", "support", "run-job-child.js")], { env, timeout: 120_000, windowsHide: true });
    return JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
  } catch (err) {
    // No `cause`: the child's stderr and the error can hold a connection string with its password, so only the redacted text travels.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`runJob(${name}) failed: ${String(err.stderr || err.message).replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://[redacted]").trim().slice(-600)}`);
  }
}

