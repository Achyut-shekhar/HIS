// The Phase 2 stack of one slot: its database (rebuilt, migrated, platform-seeded, demo-seeded), the app and the patient
// page built, and four processes: the API, the patient server and two `vite preview`s. No worker (the demo seed made what
// the jobs make; a journey that needs a job runs it with runJob() in support/journey.js).
//
// startStack(cfg, { log }) returns { stop(), run } where run = { password, totp, slipUrl } is the run's in-memory secret
// material (password of every demo login, { username: { secret, lastStep } } of the logins that need two-step login, the
// one open feedback link). Nothing secret is printed or written here; the callers decide what leaves memory.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { enrolTwoStep } from "../../support/seed-api.js";
import { answersOk, assertPortsFree, childEnv, Processes, viteCli } from "../../support/servers.js";
import { assertRfc6238 } from "../../support/totp.js";
import { redact } from "../../support/database.js";
import { BACKEND_DIR, E2E_DIR, FRONTEND_DIR, REFUSED_PORTS } from "./config.js";
import { databaseUrls, dropDatabase, migrate, recreateDatabase } from "./database.js";

/** Logins whose roles require two-step login (it_admin, president: platform-seed.js SEED_ROLES). Enrolled through the API. */
export const TWO_STEP_LOGINS = Object.freeze(["itadmin", "vikas.chauhan", "sudhir.gairola"]);

/** Like the OPD suite's Processes, but with logs in the slot's own folder (the OPD suite empties e2e/.output/logs). */
class SlotProcesses extends Processes {
  constructor(logDir) {
    super();
    this.logDir = logDir;
  }

  start(name, { cwd, args, env }) {
    mkdirSync(this.logDir, { recursive: true });
    const log = path.join(this.logDir, `${name}.log`);
    const fd = openSync(log, "w");
    const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", fd, fd], windowsHide: true });
    closeSync(fd);
    this.children.set(name, { child, log });
    return { child, log };
  }

  /** name -> pid of every live child (for `e2e:p2:down`). */
  pids() {
    return Object.fromEntries([...this.children.entries()].map(([name, { child }]) => [name, child.pid]));
  }
}

const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(1)} s`;

/** The midnight guard of the OPD suite: demo cases are dated by hospital day, and the run takes a few minutes. */
export function assertNotNearMidnight(minutes = 15) {
  const untilMidnight = startOfHospitalDay(addDays(hospitalDate(), 1)).getTime() - Date.now();
  if (untilMidnight < minutes * 60_000) {
    throw new Error(`e2e:p2: only ${Math.max(0, Math.floor(untilMidnight / 60_000))} minutes remain before midnight in the hospital's time zone; start the run after midnight`);
  }
}

export async function startStack(cfg, { log = (line) => process.stdout.write(`e2e:p2[${cfg.slot}]: ${line}\n`) } = {}) {
  const started = Date.now();
  assertRfc6238();
  assertNotNearMidnight();
  const ports = [cfg.apiPort, cfg.webPort, cfg.patientPort, cfg.patientWebPort];
  for (const p of ports) if (REFUSED_PORTS.includes(p)) throw new Error(`Port ${p} is refused`);
  await assertPortsFree(ports);

  const urls = databaseUrls(cfg.dbName);
  const password = randomBytes(18).toString("base64url"); // 24 characters: passes the new-password rule (12 to 256)
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwtPrivateKey = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
  const csrfSecret = randomBytes(32).toString("base64url");
  const totpEncKey = randomBytes(32).toString("base64");
  const resultFile = path.join(cfg.outDir, "seed-result.json");

  const procs = new SlotProcesses(cfg.logDir);
  try {
    rmSync(cfg.outDir, { recursive: true, force: true });
    mkdirSync(cfg.outDir, { recursive: true });
    const vite = viteCli(FRONTEND_DIR);
    // Both builds run while the database is prepared. --bypass-lock as in the OPD suite (Vite's per-project lock).
    const buildApp = procs.run("web-build", {
      cwd: FRONTEND_DIR,
      args: [vite, "build", "--outDir", cfg.webBuildDir, "--emptyOutDir", "--bypass-lock", "--logLevel", "warn"],
      env: childEnv(),
    });
    const buildPatient = buildApp.then(() =>
      procs.run("patient-build", {
        cwd: FRONTEND_DIR,
        args: [vite, "build", "--config", "vite.patient.config.js", "--outDir", cfg.patientBuildDir, "--emptyOutDir", "--bypass-lock", "--logLevel", "warn"],
        env: childEnv(),
      }),
    );
    // Only so an early failure is not an unhandled rejection; both are awaited below.
    buildApp.catch(() => {});
    buildPatient.catch(() => {});

    await recreateDatabase(urls);
    migrate(urls);
    log(`${cfg.dbName} rebuilt from the migrations (${seconds(started)})`);

    const seedStarted = Date.now();
    await procs.run("demo-seed", {
      cwd: E2E_DIR,
      args: [path.join(E2E_DIR, "phase2", "support", "seed-child.js")],
      env: childEnv({
        NODE_ENV: "test",
        P2_DATABASE_URL: urls.app,
        P2_DB_NAME: cfg.dbName,
        P2_RESULT_FILE: resultFile,
        DEMO_PASSWORD: password,
        PATIENT_PUBLIC_URL: cfg.patientWebUrl,
        PATIENT_DATABASE_URL: urls.patient,
        MIGRATION_DATABASE_URL: urls.owner,
        HOSPITAL_TIME_ZONE: urls.timeZone,
        LOG_LEVEL: "warn",
      }),
    });
    const seedSeconds = seconds(seedStarted);
    const printed = readFileSync(path.join(cfg.logDir, "demo-seed.log"), "utf8").split(/\r?\n/).find((l) => l.startsWith("demo seed done")) ?? "demo seed done";
    log(`${redact(printed)} [measured ${seedSeconds}] (${seconds(started)})`);
    const seedResult = JSON.parse(readFileSync(resultFile, "utf8"));
    rmSync(resultFile, { force: true });

    const apiEnv = {
      NODE_ENV: "test",
      PORT: String(cfg.apiPort),
      DATABASE_URL: urls.app,
      DB_POOL_MAX: "8",
      APP_ORIGINS: cfg.webUrl,
      TRUST_PROXY: "loopback",
      HOSPITAL_TIME_ZONE: urls.timeZone,
      JWT_PRIVATE_KEY: jwtPrivateKey,
      CSRF_SECRET: csrfSecret,
      TOTP_ENC_KEY: totpEncKey,
      PATIENT_PUBLIC_URL: cfg.patientWebUrl,
      LOG_LEVEL: "info",
    };
    procs.start("api", { cwd: BACKEND_DIR, args: ["src/server.js"], env: childEnv(apiEnv) });
    procs.start("patient-server", {
      cwd: BACKEND_DIR,
      args: ["src/patient-server.js"],
      env: childEnv({ NODE_ENV: "test", PATIENT_PORT: String(cfg.patientPort), PATIENT_DATABASE_URL: urls.patient, PATIENT_ORIGINS: cfg.patientWebUrl, PATIENT_TRUST_PROXY: "loopback", LOG_LEVEL: "info" }),
    });
    await procs.waitFor("api", "health on /api/v1/health", () => answersOk(`${cfg.apiUrl}/api/v1/health`, '"ok"'));

    await buildPatient;
    procs.start("web", {
      cwd: FRONTEND_DIR,
      args: [vite, "preview", "--outDir", cfg.webBuildDir, "--port", String(cfg.webPort), "--strictPort", "--bypass-lock"],
      env: childEnv({ HIS_API_PROXY_TARGET: cfg.apiUrl }),
    });
    procs.start("patient-web", {
      cwd: FRONTEND_DIR,
      args: [vite, "preview", "--config", "vite.patient.config.js", "--outDir", cfg.patientBuildDir, "--port", String(cfg.patientWebPort), "--strictPort", "--bypass-lock"],
      env: childEnv({ PATIENT_API_PROXY_TARGET: cfg.patientUrl }),
    });
    await procs.waitFor("web", "app page", () => answersOk(`${cfg.webUrl}/`, 'id="root"'));
    await procs.waitFor("web", "/api forwarded to the slot's API", () => answersOk(`${cfg.webUrl}/api/v1/health`, '"ok"'));
    await procs.waitFor("patient-web", "patient page", () => answersOk(`${cfg.patientWebUrl}/`, 'id="root"'));
    await procs.waitFor("patient-server", "patient server health", () => answersOk(`${cfg.patientUrl}/papi/v1/health`, '"ok"'));
    log(`API ${cfg.apiUrl}, app ${cfg.webUrl}, patient server ${cfg.patientUrl}, patient page ${cfg.patientWebUrl} (${seconds(started)})`);

    const totp = {};
    for (const username of TWO_STEP_LOGINS) {
      const { secret, lastStep } = await enrolTwoStep(cfg.apiUrl, username, password);
      totp[username] = { secret, lastStep };
    }
    log(`two-step login set up through the API for ${TWO_STEP_LOGINS.join(", ")} (${seconds(started)})`);

    return {
      procs,
      pids: () => procs.pids(),
      run: { password, totp, slipUrl: seedResult.slipUrl, counts: seedResult.counts },
      seedSeconds,
      setupSeconds: seconds(started),
      async stop() {
        await procs.stopAll();
        await dropDatabase(urls);
        log(`processes stopped, ${cfg.dbName} dropped`);
      },
    };
  } catch (err) {
    await procs.stopAll();
    await dropDatabase(urls).catch(() => {});
    throw err;
  }
}

export { dropDatabase, databaseUrls };
