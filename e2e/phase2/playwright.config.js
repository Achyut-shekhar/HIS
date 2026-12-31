// The Phase 2 journeys (decision 0042): a real browser against the real API and a build of
// the app, on a database seeded by the full demo seed. Run from the repo root with `npm run e2e:p2`
// (E2E_SLOT=0..7 picks the slot; E2E_P2_ATTACH=1 uses a stack that `npm run e2e:p2:up` keeps running).
// One worker, no retries, no sleeps. Traces and screenshots only for a failed test, under e2e/.output/p2-<slot>/
// (git-ignored). A failed test's trace can hold the run's password as typed; it opens nothing once the slot's
// database is dropped.
import { defineConfig, devices } from "@playwright/test";
import { slotConfig } from "./support/config.js";

const slot = slotConfig();

export default defineConfig({
  testDir: "./journeys",
  outputDir: slot.testResultsDir,
  globalSetup: "./support/global-setup.js",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    baseURL: slot.webUrl,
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
