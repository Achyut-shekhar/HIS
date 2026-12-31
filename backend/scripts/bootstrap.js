// One-time local setup: creates the HIS database roles and the dev database,
// and writes random passwords, signing keys and the two-step login key into
// backend/.env.
// Runs as a PostgreSQL superuser (PG_SUPERUSER_URL; password from pgpass if omitted).
// Safe to re-run: existing roles get the passwords already in .env, and every
// value already in .env is kept; missing ones are added at the end.
//
//   node scripts/bootstrap.js --dry-run   (from backend/) says which keys a run
//   would add, change or remove - names only - and touches nothing.
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { BASE_TEMPLATE, RESTRICT_BUILTINS_SQL } from "./db-restrictions.js";
import { onlyAppends, planEnvFile } from "./bootstrap-env.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(root, ".env");
const examplePath = path.join(root, ".env.example");
const dryRun = process.argv.slice(2).includes("--dry-run");

const hadEnv = existsSync(envPath);
const text = readFileSync(hadEnv ? envPath : examplePath, "utf8");
const plan = planEnvFile(text);
const env = plan.env;
const db = env.get("HIS_DB_NAME") || "his_dev";
// Key names only: a value may be a password or a key.
const names = (keys) => (keys.length ? keys.join(", ") : "none");
console.log(`.env: ${hadEnv ? "existing file" : "new file from .env.example"}`);
console.log(`  adds: ${names(plan.added)}`);
console.log(`  changes: ${names(plan.changed)}`);
console.log(`  removes: ${names(plan.removed)}`);
if (hadEnv) console.log(`  only appends (every existing byte kept): ${onlyAppends(text, plan) ? "yes" : "no"}`);
if (dryRun) {
  console.log("dry run: nothing written, no database touched");
  process.exit(0);
}

// Database passwords and signing keys: readable by this OS user only. (On
// Windows the mode is mostly ignored; keep the repo in your own profile folder.)
if (!hadEnv || plan.text !== text) writeFileSync(envPath, plan.text, { mode: 0o600 });
chmodSync(envPath, 0o600);

const superUrl = process.env.PG_SUPERUSER_URL || env.get("PG_SUPERUSER_URL");
const client = new pg.Client({ connectionString: superUrl });
await client.connect();
const q = (sql, params) => client.query(sql, params);
const ident = (s) => pg.escapeIdentifier(s);
const lit = (s) => pg.escapeLiteral(s);

async function ensureRole(name, opts) {
  const { rowCount } = await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [name]);
  await q(`${rowCount ? "ALTER" : "CREATE"} ROLE ${ident(name)} ${opts}`);
  console.log(`${rowCount ? "updated" : "created"} role ${name}`);
}

// his_owner owns the schema and runs migrations. CREATEDB is for local dev only
// (Prisma's shadow database and the throwaway test database); production omits it.
await ensureRole("his_owner", `LOGIN CREATEDB NOSUPERUSER NOCREATEROLE PASSWORD ${lit(env.get("HIS_OWNER_PASSWORD"))}`);
// Runtime role: SELECT/INSERT/UPDATE only, granted table by table in migrations.
await ensureRole("his_app", `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD ${lit(env.get("HIS_APP_PASSWORD"))}`);
// Read-only reporting: no login until it is needed.
await ensureRole("his_report", "NOLOGIN");
// Housekeeping purges of the background worker (slice 17): LOGIN with its own password. What it may touch is granted by a migration
// (DELETE on three tables and a few column SELECTs), never here.
await ensureRole("his_maint", `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD ${lit(env.get("HIS_MAINT_PASSWORD"))}`);
// The patient feedback server (slice 35), the only process patients reach: LOGIN with its own password, at most 20 connections.
// A migration lets it EXECUTE two functions (open a feedback link, submit the answers) and nothing else: no table, no other function.
await ensureRole("his_patient", `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT CONNECTION LIMIT 20 PASSWORD ${lit(env.get("HIS_PATIENT_PASSWORD"))}`);

const { rowCount: dbExists } = await q("SELECT 1 FROM pg_database WHERE datname = $1", [db]);
if (!dbExists) {
  await q(`CREATE DATABASE ${ident(db)} OWNER his_owner ENCODING 'UTF8' TEMPLATE template0`);
  console.log(`created database ${db}`);
}
await q(`REVOKE ALL ON DATABASE ${ident(db)} FROM PUBLIC`);
await q(`GRANT CONNECT ON DATABASE ${ident(db)} TO his_app, his_report, his_maint, his_patient`);

// FC-P2: his_patient (and every other role) may not take advisory locks or create large objects. Applied to his_dev and to the base template database that the test and e2e
// databases are copied from (never template0, which stays as PostgreSQL made it).
const { rowCount: baseExists } = await q("SELECT 1 FROM pg_database WHERE datname = $1", [BASE_TEMPLATE]);
if (!baseExists) {
  await q(`CREATE DATABASE ${ident(BASE_TEMPLATE)} OWNER his_owner ENCODING 'UTF8' TEMPLATE template0`);
  console.log(`created base template database ${BASE_TEMPLATE}`);
}
await q(`REVOKE ALL ON DATABASE ${ident(BASE_TEMPLATE)} FROM PUBLIC`);
await q(`ALTER DATABASE ${ident(BASE_TEMPLATE)} WITH IS_TEMPLATE true ALLOW_CONNECTIONS false`);
const asSuperuserIn = (name) => {
  const target = new URL(superUrl);
  target.pathname = `/${name}`;
  return new pg.Client({ connectionString: target.toString() });
};
for (const name of [db, BASE_TEMPLATE]) {
  // A template database refuses every connection, a superuser's too; allow it only while the statement runs.
  if (name === BASE_TEMPLATE) await q(`ALTER DATABASE ${ident(name)} WITH ALLOW_CONNECTIONS true`);
  const inDb = asSuperuserIn(name);
  await inDb.connect();
  try {
    await inDb.query(RESTRICT_BUILTINS_SQL);
  } finally {
    await inDb.end();
    if (name === BASE_TEMPLATE) await q(`ALTER DATABASE ${ident(name)} WITH ALLOW_CONNECTIONS false`);
  }
  console.log(`restricted advisory locks and large objects in ${name}`);
}
await client.end();
console.log(`.env ${!hadEnv || plan.text !== text ? "written to" : "unchanged at"} ${envPath}`);
