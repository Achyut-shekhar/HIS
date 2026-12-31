// End-to-end journeys in a real browser (Chromium), against the real API and
// a production build of the app, each on its own port and database
// (support/config.js). Run from the repo root with `npm run e2e`; it is not
// part of `npm run check` (it is slower: two to three minutes, as a second
// login within the same 30 seconds may wait for the next two-step code step).
//
// Deterministic by design: one worker, no retries, no sleeps (Playwright's
// auto-waiting and polling expect only). Traces and screenshots are kept only
// for a failed test, in e2e/.output/test-results (git-ignored); open a trace
// with npx playwright show-trace <path>.
//
// The run's password stays in memory: the list reporter writes nothing to
// disk, and there is no HTML report (it would store every step title, and
// Playwright titles a fill with the typed value). A failed test's trace can
// hold it (the login request and the page as typed); it opens nothing once
// the run is over, as his_test_e2e is dropped at the end of every run.
import { defineConfig, devices } from "@playwright/test";
import { WEB_URL } from "./support/config.js";

export default defineConfig({
  testDir: "./tests",
  outputDir: "./.output/test-results",
  globalSetup: "./support/global-setup.js",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    baseURL: WEB_URL,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
