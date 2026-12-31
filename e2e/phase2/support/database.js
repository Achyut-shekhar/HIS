// The slot's database, his_test_e2e_p2_<slot>: created from the real migrations at the start of a run and dropped at its
// end (the OPD suite's support/database.js does the same for his_test_e2e, but only for that name). Connection strings
// are built in memory from the role passwords in backend/.env (read with dotenv.parse: process.env is not touched) and
// reach child processes only through the child's environment. Messages go through redact().
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { parse } from "dotenv";
import pg from "pg";
import { redact } from "../../support/database.js";
import { BACKEND_DIR } from "./config.js";

const NAME = /^his_test_e2e_p2_[0-7]$/;

/** Refuses any database but his_test_e2e_p2_0 .. _7: these are dropped and rebuilt on every run. */
export function assertPhase2Database(name) {
  if (!NAME.test(name)) throw new Error(`Refusing to use "${name}": the Phase 2 suite uses only his_test_e2e_p2_<0-7>`);
  return name;
}

/** { admin, owner, app, patient, timeZone, name }: his_owner on postgres / on the slot database, his_app and his_patient on it. */
export function databaseUrls(name) {
  assertPhase2Database(name);
  let env;
  try {
    env = parse(readFileSync(path.join(BACKEND_DIR, ".env")));
  } catch {
    throw new Error("backend/.env is missing: run `npm run db:bootstrap` first");
  }
  const ownerPw = env.HIS_OWNER_PASSWORD;
  const appPw = env.HIS_APP_PASSWORD;
  const patientPw = env.HIS_PATIENT_PASSWORD;
  if (!ownerPw || !appPw || !patientPw) throw new Error("Run `npm run db:bootstrap` first: backend/.env lacks a role password");
  const host = process.env.HIS_DB_HOST || env.HIS_DB_HOST || "localhost";
  const port = process.env.HIS_DB_PORT || env.HIS_DB_PORT || "5432";
  const url = (user, pw, db) => `postgresql://${user}:${encodeURIComponent(pw)}@${host}:${port}/${db}`;
  return Object.freeze({
    name,
    admin: url("his_owner", ownerPw, "postgres"),
    owner: url("his_owner", ownerPw, name),
    app: url("his_app", appPw, name),
    patient: url("his_patient", patientPw, name),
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

/** Drops (ending any connection left by an interrupted run) and creates the slot's database. */
export async function recreateDatabase(urls) {
  const name = assertPhase2Database(urls.name);
  await onAdmin(urls, async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    // his_base is made by `npm run db:bootstrap` (advisory locks and large objects taken from PUBLIC); template0 when it is not there yet.
    const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'his_base' AND datistemplate");
    await admin.query(`CREATE DATABASE ${name} OWNER his_owner TEMPLATE ${rowCount ? "his_base" : "template0"} ENCODING 'UTF8'`);
    await admin.query(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${name} TO his_app, his_report, his_maint, his_patient`);
    await admin.query(`ALTER DATABASE ${name} SET TimeZone TO 'UTC'`);
  });
}

export async function dropDatabase(urls) {
  const name = assertPhase2Database(urls.name);
  await onAdmin(urls, (admin) => admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
}

/** prisma migrate deploy as his_owner, the way npm run db:migrate runs it. Output is kept, not printed. */
export function migrate(urls) {
  assertPhase2Database(urls.name);
  const cli = path.join(path.dirname(createRequire(path.join(BACKEND_DIR, "package.json")).resolve("prisma/package.json")), "build", "index.js");
  const env = { ...process.env, MIGRATION_DATABASE_URL: urls.owner };
  delete env.SHADOW_DATABASE_URL;
  const out = spawnSync(process.execPath, [cli, "migrate", "deploy"], { cwd: BACKEND_DIR, env, encoding: "utf8", windowsHide: true });
  if (out.status !== 0) {
    const tail = redact(`${out.stdout ?? ""}\n${out.stderr ?? ""}`).trim().split(/\r?\n/).slice(-15).join("\n");
    throw new Error(`prisma migrate deploy failed on ${urls.name}:\n${tail}`);
  }
}
