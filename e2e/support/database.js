// The suite's database, his_test_e2e: created from the real migrations at the
// start of a run and dropped at its end, as the backend test harness does for
// his_test (backend/test/global-setup.js), with the same roles.
//
// Connection strings are built here, in memory, from the role passwords in
// backend/.env (read with dotenv.parse: process.env is not touched, so the
// test workers never see them). They reach child processes only through the
// child's environment, and are never printed: every message that could hold
// one goes through redact().
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { parse } from "dotenv";
import pg from "pg";
import { BACKEND_DIR, E2E_DB_NAME } from "./config.js";

/** Refuses any database but his_test_e2e: this one is dropped and rebuilt on every run. */
export function assertE2eDatabase(name) {
  if (name !== E2E_DB_NAME) throw new Error(`Refusing to use "${name}": the end-to-end suite uses only ${E2E_DB_NAME}`);
  return name;
}

/** Replaces anything that looks like a connection string, so an error can be shown. */
export function redact(text) {
  return String(text ?? "").replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://[redacted]");
}

/**
 * { admin, owner, app }: his_owner on the postgres database (to create and
 * drop), his_owner on his_test_e2e (migrations), his_app on his_test_e2e
 * (the API and the seed, through the same grants and triggers as the app).
 */
export function databaseUrls(name = E2E_DB_NAME) {
  assertE2eDatabase(name);
  let env;
  try {
    env = parse(readFileSync(path.join(BACKEND_DIR, ".env")));
  } catch {
    throw new Error("backend/.env is missing: run `npm run db:bootstrap` first");
  }
  const ownerPw = env.HIS_OWNER_PASSWORD;
  const appPw = env.HIS_APP_PASSWORD;
  if (!ownerPw || !appPw) throw new Error("Run `npm run db:bootstrap` first: backend/.env has no role passwords");
  const host = process.env.HIS_DB_HOST || env.HIS_DB_HOST || "localhost";
  const port = process.env.HIS_DB_PORT || env.HIS_DB_PORT || "5432";
  const url = (user, pw, db) => `postgresql://${user}:${encodeURIComponent(pw)}@${host}:${port}/${db}`;
  return Object.freeze({
    name,
    admin: url("his_owner", ownerPw, "postgres"),
    owner: url("his_owner", ownerPw, name),
    app: url("his_app", appPw, name),
    // Not a secret; the API's default when .env leaves it out.
    timeZone: env.HOSPITAL_TIME_ZONE || "Asia/Kolkata",
  });
}

async function onAdmin(urls, fn) {
  const admin = new pg.Client({ connectionString: urls.admin });
  try {
    await admin.connect();
    return await fn(admin);
  } catch (err) {
    // Not chained as the cause: a driver error could hold a connection string; its redacted message is enough.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`Database ${urls.name}: ${redact(err.message)}`);
  } finally {
    await admin.end().catch(() => {});
  }
}

/** Drops (ending any connection left by an interrupted run) and creates his_test_e2e. */
export async function recreateDatabase(urls) {
  const name = assertE2eDatabase(urls.name);
  await onAdmin(urls, async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    // his_base is made by `npm run db:bootstrap` (advisory locks and large objects taken from PUBLIC); template0 when it is not there yet.
    const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'his_base' AND datistemplate");
    await admin.query(`CREATE DATABASE ${name} OWNER his_owner TEMPLATE ${rowCount ? "his_base" : "template0"} ENCODING 'UTF8'`);
    await admin.query(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${name} TO his_app, his_report, his_maint, his_patient`);
  });
}

export async function dropDatabase(urls) {
  const name = assertE2eDatabase(urls.name);
  await onAdmin(urls, (admin) => admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
}

/** prisma migrate deploy as his_owner, the way npm run db:migrate runs it. Output is kept, not printed. */
export function migrate(urls) {
  assertE2eDatabase(urls.name);
  const cli = path.join(path.dirname(createRequire(path.join(BACKEND_DIR, "package.json")).resolve("prisma/package.json")), "build", "index.js");
  const env = { ...process.env, MIGRATION_DATABASE_URL: urls.owner };
  delete env.SHADOW_DATABASE_URL; // only db:check sets one
  const out = spawnSync(process.execPath, [cli, "migrate", "deploy"], {
    cwd: BACKEND_DIR,
    env,
    encoding: "utf8",
    windowsHide: true,
  });
  if (out.status !== 0) {
    const tail = redact(`${out.stdout ?? ""}\n${out.stderr ?? ""}`).trim().split(/\r?\n/).slice(-15).join("\n");
    throw new Error(`prisma migrate deploy failed on ${urls.name}:\n${tail}`);
  }
}
