// Before the journeys: his_test_e2e rebuilt from the migrations and seeded,
// the frontend built, the API started on 4100 against his_test_e2e and vite
// preview on 5174 forwarding /api to it. After them (the function this
// returns): both servers stopped by PID and his_test_e2e dropped.
//
// The run's password is generated here, kept in memory, given to the seed
// child through its environment, and to the test workers through
// process.env.E2E_PASSWORD (workers inherit the runner's environment); the
// API and vite never receive it. It opens only this run's logins in
// his_test_e2e, which is dropped at the end of the run.
//
// The same goes for the second IT admin's two-step secret (set up here
// through the API) and the last step it used: workers get them through
// process.env (E2E_IT_OFFICER_TOTP_SECRET, E2E_IT_OFFICER_TOTP_STEP); no
// child process does. The API's TOTP_ENC_KEY is made here for this run only.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";
import { API_PORT, API_URL, BACKEND_DIR, E2E_DIR, FRONTEND_DIR, OUTPUT_DIR, WEB_BUILD_DIR, WEB_PORT, WEB_URL } from "./config.js";
import { databaseUrls, dropDatabase, migrate, recreateDatabase } from "./database.js";
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { USERS } from "./data.js";
import { enrolTwoStep, seedThroughApi } from "./seed-api.js";
import { seedYesterday } from "./seed-yesterday.js";
import { answersOk, assertPortsFree, childEnv, Processes, viteCli } from "./servers.js";
import { assertRfc6238 } from "./totp.js";

const say = (line) => process.stdout.write(`e2e: ${line}\n`);
const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(1)} s`;

export default async function globalSetup() {
  const started = Date.now();
  assertRfc6238(); // the journeys' authenticator, before anything relies on it
  // The suite seeds work of the hospital's "yesterday" and expects "today" to stay the same day for the whole run
  // (about ten minutes): a run that crosses midnight IST would date it wrongly and leave sessions stale.
  const MIN_BEFORE_MIDNIGHT_MS = 15 * 60_000;
  const untilMidnight = startOfHospitalDay(addDays(hospitalDate(), 1)).getTime() - Date.now();
  if (untilMidnight < MIN_BEFORE_MIDNIGHT_MS) {
    throw new Error(`e2e: only ${Math.max(0, Math.floor(untilMidnight / 60_000))} minutes remain before midnight in the hospital's time zone; start the run after midnight`);
  }
  await assertPortsFree([API_PORT, WEB_PORT]);
  const urls = databaseUrls();
  const password = randomBytes(18).toString("base64url");
  // Signing keys for this run only: tokens the run's API issues are worthless to any other server.
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwtPrivateKey = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
  const csrfSecret = randomBytes(32).toString("base64url");
  // Encrypts two-step login secrets (AES-256-GCM): 32 bytes in base64, as npm run db:bootstrap makes it.
  const totpEncKey = randomBytes(32).toString("base64");
  let officerTotp;
  let demoItAdminTotp;

  const procs = new Processes();
  try {
    rmSync(path.join(OUTPUT_DIR, "logs"), { recursive: true, force: true });
    // The build runs while the database is prepared, into e2e/.output (never frontend/dist).
    // --bypass-lock: Vite 8 records each build, dev and preview process in
    // frontend/node_modules/.vite/lock and refuses a second one of the same
    // kind for the project. The run's processes are isolated by their own
    // output folder and port (checked above), so they neither write a record
    // (a stopped preview would leave a stale one) nor make someone else's
    // npm run build or vite preview fail while the suite runs.
    const vite = viteCli(FRONTEND_DIR);
    const build = procs.run("web-build", {
      cwd: FRONTEND_DIR,
      args: [vite, "build", "--outDir", WEB_BUILD_DIR, "--emptyOutDir", "--bypass-lock", "--logLevel", "warn"],
      env: childEnv(),
    });
    build.catch(() => {}); // awaited below; this only keeps an early failure from being unhandled

    await recreateDatabase(urls);
    migrate(urls);
    await procs.run("seed-logins", {
      cwd: E2E_DIR,
      args: [path.join(E2E_DIR, "support", "seed-logins.js")],
      env: childEnv({ E2E_DATABASE_URL: urls.app, E2E_PASSWORD: password }),
    });
    say(`${urls.name} rebuilt from the migrations, logins seeded (${seconds(started)})`);

    procs.start("api", {
      cwd: BACKEND_DIR,
      args: ["src/server.js"],
      env: childEnv({
        NODE_ENV: "test",
        PORT: String(API_PORT),
        DATABASE_URL: urls.app,
        DB_POOL_MAX: "5",
        APP_ORIGINS: WEB_URL,
        TRUST_PROXY: "loopback",
        HOSPITAL_TIME_ZONE: urls.timeZone,
        JWT_PRIVATE_KEY: jwtPrivateKey,
        CSRF_SECRET: csrfSecret,
        TOTP_ENC_KEY: totpEncKey,
        LOG_LEVEL: "info",
      }),
    });
    await procs.waitFor("api", "health on /api/v1/health", () => answersOk(`${API_URL}/api/v1/health`, '"ok"'));

    await build;
    procs.start("web", {
      cwd: FRONTEND_DIR,
      args: [vite, "preview", "--outDir", WEB_BUILD_DIR, "--port", String(WEB_PORT), "--strictPort", "--bypass-lock"],
      env: childEnv({ HIS_API_PROXY_TARGET: API_URL }),
    });
    await procs.waitFor("web", "app page", () => answersOk(`${WEB_URL}/`, 'id="root"'));
    await procs.waitFor("web", "/api forwarded to the run's API", () => answersOk(`${WEB_URL}/api/v1/health`, '"ok"'));
    say(`API on ${API_URL}, app on ${WEB_URL} (${seconds(started)})`);

    const seeded = await seedThroughApi(API_URL, password);
    say(`${seeded.patients} patients, ${seeded.services} services, ${seeded.panels} panel and ${seeded.staff} staff record seeded through the API (${seconds(started)})`);
    // Test setup only: work dated the hospital's yesterday, made through the API and moved a day back as the owner.
    const yesterday = await seedYesterday(API_URL, urls.owner, password);
    say(`yesterday ${yesterday.date}: ${yesterday.takings} fees taken in a closed session, ${yesterday.leftOpen} visit left open (${seconds(started)})`);
    officerTotp = await enrolTwoStep(API_URL, USERS.itOfficer.username, password);
    say(`two-step login set up for ${USERS.itOfficer.username} through the API (${seconds(started)})`);
    demoItAdminTotp = await enrolTwoStep(API_URL, USERS.demoItAdmin.username, password);
    say(`two-step login set up for ${USERS.demoItAdmin.username} through the API (${seconds(started)})`);
  } catch (err) {
    await procs.stopAll();
    await dropDatabase(urls).catch(() => {});
    throw err;
  }

  process.env.E2E_PASSWORD = password;
  process.env.E2E_IT_OFFICER_TOTP_SECRET = officerTotp.secret;
  process.env.E2E_IT_OFFICER_TOTP_STEP = String(officerTotp.lastStep);
  process.env.E2E_DEMO_ITADMIN_TOTP_SECRET = demoItAdminTotp.secret;
  process.env.E2E_DEMO_ITADMIN_TOTP_STEP = String(demoItAdminTotp.lastStep);
  return async function globalTeardown() {
    await procs.stopAll();
    await dropDatabase(urls);
    say(`servers stopped, ${urls.name} dropped`);
  };
}
