// What the journeys share: logging in and out through the real screens (the
// two-step code included), the navbar, and the checks that nothing typed about
// a patient, and no password, code or secret, reaches an address.
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { USERS } from "./data.js";
import { Authenticator, stepNow } from "./totp.js";

/** The run's password, from the global setup (process.env, never a file). */
export function password() {
  const value = process.env.E2E_PASSWORD;
  if (!value) throw new Error("E2E_PASSWORD is not set: run the suite with `npm run e2e`, whose global setup creates the logins");
  return value;
}

export const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** A whole app path, anchored: urlPath("/patients/{id}") */
export const urlPath = (pattern) => new RegExp(`^[^?#]*//[^/]+${pattern.replaceAll("{id}", UUID)}$`);

/** Fills and sends the login form on the screen that is showing it (the run's password unless `with` gives one). */
export async function submitLogin(page, who, { with: typed = password() } = {}) {
  await expect(page.getByRole("heading", { name: "Hospital Information System" })).toBeVisible();
  await page.getByLabel("Username").fill(who.username);
  await page.getByLabel("Password", { exact: true }).fill(typed);
  await page.getByRole("button", { name: "Log in" }).click();
}

// ---- Two-step login: each person's authenticator app, in this worker's memory.

const authenticators = new Map(); // username -> Authenticator

/** Hands `who`'s authenticator to logIn() (it-admin.spec.js, once it has set itadmin's up). */
export function holdAuthenticator(who, app) {
  authenticators.set(who.username, app);
}

/**
 * `who`'s authenticator. it_officer's secret comes from the global setup,
 * with the step it used. A worker started again after a failure cannot know
 * which steps the one before it used (at most one ahead of its clock), so it
 * assumes the worst and starts after the next step.
 */
export function authenticatorOf(who) {
  let app = authenticators.get(who.username);
  if (!app && (who.username === USERS.itOfficer.username || who.username === USERS.demoItAdmin.username)) {
    const prefix = who.username === USERS.itOfficer.username ? "E2E_IT_OFFICER" : "E2E_DEMO_ITADMIN";
    const secret = process.env[`${prefix}_TOTP_SECRET`];
    const step = Number(process.env[`${prefix}_TOTP_STEP`]);
    if (!secret || !Number.isSafeInteger(step)) throw new Error(`${who.username}'s two-step login is not set: run the suite with \`npm run e2e\``);
    const firstWorker = (process.env.TEST_WORKER_INDEX ?? "0") === "0";
    app = new Authenticator(secret, { lastStep: firstWorker ? step : Math.max(step, stepNow() + 1) });
    authenticators.set(who.username, app);
  }
  if (!app) throw new Error(`${who.username} needs a two-step code, and this worker holds no authenticator for it`);
  return app;
}

/** On the login's second step (/login/verify): types `code` (or, with recovery, a recovery code) and sends it. */
export async function submitSecondStep(page, code, { recovery = false } = {}) {
  await expect(page).toHaveURL(urlPath("/login/verify"));
  await expect(page.getByRole("heading", { name: "Two-step login" })).toBeVisible();
  const form = page.getByRole("form", { name: "Two-step login" });
  if (recovery && (await form.getByLabel("Recovery code").count()) === 0) await form.getByRole("button", { name: "Use a recovery code instead" }).click();
  if (!recovery && (await form.getByLabel("6-digit code").count()) === 0) await form.getByRole("button", { name: "Use the code from the app instead" }).click();
  await form.getByLabel(recovery ? "Recovery code" : "6-digit code").fill(code);
  await form.getByRole("button", { name: "Verify" }).click();
}

/** Opens the login page, logs in as `who` (with the two-step code when they need one) and waits for their home page. */
export async function logIn(page, who) {
  await page.goto("/login");
  await submitLogin(page, who);
  if (who.twoStep) await submitSecondStep(page, await authenticatorOf(who).nextCode());
  await expect(page.getByRole("heading", { name: `Welcome, ${who.displayName}` })).toBeVisible();
  await expect(page).toHaveURL(urlPath("/"));
}

/** A second person at another computer: a new browser context, logged in as `who`. Closed with the test. */
export async function logInElsewhere(browser, who) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, who);
  return page;
}

/** Logs out through the user menu and waits for the login page. */
export async function logOut(page, who) {
  await page.getByRole("banner").getByRole("button", { name: who.displayName }).click();
  await page.getByRole("menuitem", { name: "Log out", exact: true }).click();
  await expect(page).toHaveURL(urlPath("/login"));
  await expect(page.getByRole("heading", { name: "Hospital Information System" })).toBeVisible();
}

export const mainNav = (page) => page.getByRole("navigation", { name: "Main" });

/** Opens the header's user menu (the button named after the person). */
export async function openUserMenu(page, who) {
  await page.getByRole("banner").getByRole("button", { name: who.displayName }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  return page.getByRole("menu");
}

/** The text every screen shows when a route's permission is missing. */
export const NO_ACCESS = "You do not have access to this screen.";

/** Clicks a navbar link by its label (the inbox link's name carries its count, so names are matched from the start). */
export async function navigate(page, label) {
  await mainNav(page).getByRole("link", { name: new RegExp(`^${label}(,|$)`) }).click(); // the whole label ("Staff" is not "Staffing norms"); a count follows a comma
}

/** The header's patient search box (absent on the search screen and for users who cannot find patients). */
export const headerSearch = (page) => page.getByRole("banner").getByRole("textbox", { name: "Find a patient (Alt+S)" });

const RESTRICTED = (s) => s.toLowerCase();

/**
 * Watches every address the page goes to and every API request it makes, so a
 * journey can prove that nothing typed about a patient (a mobile, a name, a
 * date of birth) ever appears in one. check(page) also looks at page.url() now.
 */
export function watchAddresses(page, typed) {
  const seen = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) seen.push(frame.url());
  });
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/api/")) seen.push(req.url());
  });
  const words = typed.map(RESTRICTED);
  const leaks = (url) => {
    let text = url.toLowerCase();
    try {
      text = decodeURIComponent(text);
    } catch {
      /* keep it as it is */
    }
    return words.filter((w) => text.includes(w) || text.includes(w.replaceAll(" ", "+")));
  };
  return {
    /** Asserts page.url() now, and every address seen so far, hold none of the typed values. */
    check(where) {
      expect(leaks(page.url()), `page.url() ${where}`).toEqual([]);
      for (const url of seen) expect(leaks(url), `an address seen before ${where}`).toEqual([]);
    },
    get count() {
      return seen.length;
    },
  };
}

/** The tokens of a URL (split at anything but letters and digits), for whole-code matches: a UUID never holds a 6-digit token. */
const tokensOf = (text) => new Set(text.split(/[^A-Za-z0-9]+/).filter(Boolean));

/**
 * The secrets `url` holds (URL-decoded): a 6-digit code as a whole token;
 * anything longer anywhere, also with spaces and dashes removed and in any
 * case (a recovery code typed without its dash, a secret in lower case).
 */
export function secretsIn(url, secrets) {
  let text = url;
  try {
    text = decodeURIComponent(url);
  } catch {
    /* keep it as it is */
  }
  const tokens = tokensOf(text);
  const flat = text.replace(/[\s-]+/g, "").toUpperCase();
  return secrets.filter((secret) => {
    const value = String(secret);
    if (/^\d{6}$/.test(value)) return tokens.has(value);
    return text.includes(value) || flat.includes(value.replace(/[\s-]+/g, "").toUpperCase());
  });
}

/**
 * Records every address any page of `context` goes to and every API request
 * it makes, so a journey can prove that no one-time password, two-step secret,
 * code or recovery code ever reaches one (they travel only in request
 * bodies). Secrets are given at check time, as most are only known later.
 */
export function recordAddresses(context) {
  const seen = [];
  const watch = (page) =>
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) seen.push(frame.url());
    });
  context.pages().forEach(watch);
  context.on("page", watch);
  context.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/api/")) seen.push(req.url());
  });
  return {
    /** Asserts that no address seen so far, nor any open page's address now, holds one of `secrets` (never printed: only how many). */
    check(secrets, where) {
      const values = secrets.filter((v) => typeof v === "string" && v.length >= 6);
      expect(values.length, `secrets to look for ${where}`).toBeGreaterThan(0);
      const urls = [...seen, ...context.pages().map((p) => p.url())];
      expect(urls.length, `addresses seen ${where}`).toBeGreaterThan(1);
      const found = urls.filter((url) => secretsIn(url, values).length > 0).length;
      expect(found, `addresses holding a password, code or secret ${where}`).toBe(0);
    },
    get count() {
      return seen.length;
    },
  };
}

/**
 * Sends a write straight to the API from the page, as a hand-made request
 * from this logged-in browser would (its cookies, its CSRF token, its
 * Origin), bypassing the screens. Returns { status, code }.
 */
export async function sendFromPage(page, method, path, body) {
  return page.evaluate(
    async ({ method, path, body, key }) => {
      const csrf = globalThis.document.cookie.split("; ").find((c) => c.startsWith("__Host-his_csrf="));
      const res = await fetch(`/api/v1${path}`, {
        method,
        credentials: "same-origin",
        headers: {
          Accept: "application/json, application/problem+json",
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf ? decodeURIComponent(csrf.slice("__Host-his_csrf=".length)) : "",
          "Idempotency-Key": key,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const answer = await res.json().catch(() => ({}));
      return { status: res.status, code: answer.code ?? null };
    },
    { method, path, body, key: randomUUID() },
  );
}
