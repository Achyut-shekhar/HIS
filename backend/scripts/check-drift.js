// Drift check, run before committing any change under prisma/ (no CI for now):
//  1. replaying prisma/migrations must give exactly prisma/schema
//  2. the target database must match prisma/schema
// Hand-written objects (triggers, grants, CHECKs, partitions in his_partitions)
// are invisible to Prisma by design, so they never show up as drift.
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import pg from "pg";

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
loadEnv({ path: path.join(backend, ".env"), quiet: true });

const host = process.env.HIS_DB_HOST || "localhost";
const port = process.env.HIS_DB_PORT || "5432";
const owner = (db) => `postgresql://his_owner:${encodeURIComponent(process.env.HIS_OWNER_PASSWORD)}@${host}:${port}/${db}`;
const shadow = "his_shadow_drift";

function diff(args, env = process.env) {
  try {
    execSync(`npx prisma migrate diff ${args} --exit-code`, { cwd: backend, env, stdio: "pipe" });
    return null;
  } catch (err) {
    if (err.status === 2) return execSync(`npx prisma migrate diff ${args} --script`, { cwd: backend, env, stdio: "pipe" }).toString();
    throw new Error(err.stderr?.toString() || err.message, { cause: err });
  }
}

const admin = new pg.Client({ connectionString: owner("postgres") });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${shadow}`);
await admin.query(`CREATE DATABASE ${shadow} OWNER his_owner TEMPLATE template0`);
let failed = false;
try {
  const fromMigrations = diff("--from-migrations prisma/migrations --to-schema prisma/schema", {
    ...process.env,
    SHADOW_DATABASE_URL: owner(shadow),
  });
  if (fromMigrations) {
    failed = true;
    console.error("Migrations do not produce the Prisma schema. Missing migration:\n" + fromMigrations);
  } else console.log("ok  migrations replay to exactly prisma/schema");

  const fromDatabase = diff("--from-config-datasource --to-schema prisma/schema");
  if (fromDatabase) {
    failed = true;
    console.error("The database differs from prisma/schema (unapplied migration or manual change):\n" + fromDatabase);
  } else console.log("ok  database matches prisma/schema");
} finally {
  await admin.query(`DROP DATABASE IF EXISTS ${shadow}`);
  await admin.end();
}
process.exit(failed ? 1 : 0);
