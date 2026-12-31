// Gives every run fresh test databases built from the real migrations.
// Tests never mock Postgres: the rules that matter most live in it.
//
// The migrations and the platform seed are applied once into <name>_tpl, which
// no test ever connects to. Every run then copies it (CREATE DATABASE ...
// TEMPLATE, about a second) into the databases the tests use:
// one worker (HIS_TEST_WORKERS=1, see vitest.config.js): HIS_TEST_DB_NAME
// itself, and every file uses it in turn; N workers: <name>_w1 .. <name>_wN,
// one per Vitest worker. A worker runs its files one at a time, so files on one
// worker share its database exactly as all files share one database with one
// worker.
//
// <name>_tpl is kept between runs and rebuilt only when its fingerprint
// changes: a SHA-256 of everything that decides its contents (the migrations,
// the platform seed and the shared rules it reads, this file, and the
// lockfile), stored as the database's comment. A new or edited migration
// therefore always means a fresh build, and HIS_TEST_REBUILD=1 forces one.
// Copies are always fresh: no run sees what an earlier run wrote.
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import pg from "pg";

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Every database this file creates or drops must match: they are dropped on every run. */
function guard(name) {
  if (!/^his_test[a-z0-9_]*$/.test(name)) throw new Error(`Refusing to use "${name}" as the test database`);
  return name;
}

export default async function setup({ provide, config }) {
  loadEnv({ path: path.join(backend, ".env"), quiet: true });
  const name = guard(process.env.HIS_TEST_DB_NAME || "his_test");
  // <name>_tpl and <name>_w<n> belong to the run named <name>, which drops them.
  if (/_(tpl|w[0-9]+)$/.test(name)) throw new Error(`Refusing "${name}": names ending in _tpl or _w<n> are worker databases of another name`);
  const host = process.env.HIS_DB_HOST || "localhost";
  const port = process.env.HIS_DB_PORT || "5432";
  const url = (user, pw, db) => `postgresql://${user}:${encodeURIComponent(pw)}@${host}:${port}/${db}`;
  const ownerPw = process.env.HIS_OWNER_PASSWORD;
  const appPw = process.env.HIS_APP_PASSWORD;
  if (!ownerPw || !appPw) throw new Error("Run `npm run db:bootstrap` first: backend/.env has no role passwords");
  // Slice 35: the patient feedback login's URL, for the tests that log in as it (HIS_PATIENT_PASSWORD; null when the .env has none yet).
  const patientPw = process.env.HIS_PATIENT_PASSWORD;
  const urls = (db) => ({ appUrl: url("his_app", appPw, db), ownerUrl: url("his_owner", ownerPw, db), patientUrl: patientPw ? url("his_patient", patientPw, db) : null });
  // The resolved worker count: HIS_TEST_WORKERS, or --maxWorkers / VITEST_MAX_WORKERS if given.
  const workers = config.maxWorkers;

  const admin = new pg.Client({ connectionString: url("his_owner", ownerPw, "postgres") });
  await admin.connect();
  try {
    // Slice 35: every test database grants CONNECT to the patient feedback login, which only `npm run db:bootstrap` can create.
    const { rowCount: patientRole } = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = 'his_patient'");
    if (!patientRole) throw new Error("Run `npm run db:bootstrap` again: the patient feedback login his_patient (slice 35) does not exist yet");
    // Leftover worker copies of an earlier run under this name (with more workers, or interrupted).
    const own = new RegExp(`^${name}_w[0-9]+$`);
    const { rows } = await admin.query("SELECT datname FROM pg_database");
    for (const { datname } of rows.filter((r) => own.test(r.datname))) await admin.query(`DROP DATABASE IF EXISTS ${guard(datname)}`);

    const template = guard(`${name}_tpl`);
    // Slice 35 (FC-P2): the databases start from his_base, which bootstrap restricts (no advisory locks or large objects for PUBLIC); without it, from template0 (and the test that
    // proves the restriction fails, saying to run the bootstrap again). Which one was used is part of the fingerprint, so the template is rebuilt when his_base appears.
    const base = await baseTemplate(admin);
    const fingerprint = `his-test-template ${templateFingerprint()}${base === "template0" ? "" : ` ${base}`}`;
    const rebuild = process.env.HIS_TEST_REBUILD === "1" || (await commentOf(admin, template)) !== fingerprint;
    if (rebuild) {
      await build(admin, template, urls(template), base);
      // Set last: a build that failed part-way leaves no matching comment, so the next run builds again.
      await admin.query(`COMMENT ON DATABASE ${template} IS ${admin.escapeLiteral(fingerprint)}`);
    }

    const copies = workers === 1 ? [name] : Array.from({ length: workers }, (_, i) => guard(`${name}_w${i + 1}`));
    for (const db of copies) {
      await admin.query(`DROP DATABASE IF EXISTS ${db}`);
      await admin.query(`CREATE DATABASE ${db} TEMPLATE ${template} OWNER his_owner`);
      await grantConnect(admin, db);
      await copyDatabaseSettings(admin, template, db);
    }
    if (workers === 1) provide("testDb", urls(name));
    else provide("testDbPerWorker", copies.map(urls));
  } finally {
    await admin.end();
  }
}

/** The files whose contents decide what the template holds, hashed in a fixed order. */
const FINGERPRINTED = ["prisma/migrations", "src/platform/seed", "src/platform/db", "test/global-setup.js", "../shared/src", "../package-lock.json"];

function templateFingerprint() {
  const files = [];
  const walk = (p) => {
    if (statSync(p).isDirectory()) for (const entry of readdirSync(p).sort()) walk(path.join(p, entry));
    else if (!/\.test\.jsx?$/.test(p)) files.push(p);
  };
  for (const rel of FINGERPRINTED) walk(path.join(backend, rel));
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(path.relative(backend, file).replaceAll("\\", "/")).update("\0").update(readFileSync(file)).update("\0");
  }
  return hash.digest("hex");
}

/** The database the template is created from: his_base when bootstrap made it, else template0. */
async function baseTemplate(admin) {
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'his_base' AND datistemplate");
  return rowCount ? "his_base" : "template0";
}

/** The comment on database `db`, or null when it does not exist or has none. */
async function commentOf(admin, db) {
  const { rows } = await admin.query("SELECT shobj_description(oid, 'pg_database') AS comment FROM pg_database WHERE datname = $1", [db]);
  return rows[0]?.comment ?? null;
}

/** Drops and rebuilds `db`: migrations, then the platform seed. Leaves no session open on it. */
async function build(admin, db, { appUrl, ownerUrl }, base) {
  await admin.query(`DROP DATABASE IF EXISTS ${db}`);
  await admin.query(`CREATE DATABASE ${db} OWNER his_owner TEMPLATE ${base} ENCODING 'UTF8'`);
  await grantConnect(admin, db);

  execSync("npx prisma migrate deploy", {
    cwd: backend,
    env: { ...process.env, MIGRATION_DATABASE_URL: ownerUrl },
    stdio: "pipe",
  });

  const { createPrisma } = await import("../src/platform/db/client.js");
  const { seedPlatform } = await import("../src/platform/seed/platform-seed.js");
  const prisma = createPrisma({ url: appUrl, poolMax: 2 });
  await seedPlatform(prisma);
  await prisma.$disconnect();
}

/** As bootstrap does: no PUBLIC access, CONNECT for the login roles. */
async function grantConnect(admin, db) {
  await admin.query(`REVOKE ALL ON DATABASE ${db} FROM PUBLIC`);
  await admin.query(`GRANT CONNECT ON DATABASE ${db} TO his_app, his_report, his_maint, his_patient`);
}

/**
 * CREATE DATABASE ... TEMPLATE copies what is inside a database, not what is
 * kept about it in shared catalogs: its own settings (a migration sets
 * TimeZone=UTC, and the server's default is not UTC) and its privileges. Copies
 * the settings, then refuses to go on unless the copy matches the template in
 * both, so a migration adding something of this kind fails here, loudly.
 */
async function copyDatabaseSettings(admin, template, db) {
  for (const { setting } of await settingsOf(admin, template)) {
    const at = setting.indexOf("=");
    const key = setting.slice(0, at);
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(key)) throw new Error(`Unexpected database setting "${key}" on ${template}`);
    await admin.query(`ALTER DATABASE ${db} SET ${key} TO ${admin.escapeLiteral(setting.slice(at + 1))}`);
  }
  const [want, got] = [await describe(admin, template), await describe(admin, db)];
  if (JSON.stringify(want) !== JSON.stringify(got)) {
    throw new Error(`${db} differs from ${template}: ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
  }
}

async function settingsOf(admin, db) {
  const { rows } = await admin.query(
    `SELECT unnest(s.setconfig) AS setting FROM pg_db_role_setting s
       JOIN pg_database d ON d.oid = s.setdatabase WHERE d.datname = $1 AND s.setrole = 0`,
    [db],
  );
  return rows;
}

/** A database's privileges and every setting kept for it (for all roles, or one role in it). */
async function describe(admin, db) {
  const { rows } = await admin.query(
    `SELECT d.datacl::text AS acl,
            (SELECT coalesce(json_agg(json_build_array(s.setrole::regrole::text, s.setconfig) ORDER BY s.setrole), '[]')
               FROM pg_db_role_setting s WHERE s.setdatabase = d.oid) AS settings
       FROM pg_database d WHERE d.datname = $1`,
    [db],
  );
  return rows[0];
}
