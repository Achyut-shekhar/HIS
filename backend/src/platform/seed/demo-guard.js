// The demo seed writes demo logins with known roles and 200 synthetic patients.
// It must never reach a real hospital's database, nor the test database
// (which tests rebuild and fill themselves). So before anything is written,
// the seed asks the connection itself where it is:
//   - NODE_ENV is unset, "development" or "test" (an allow-list: "production",
//     "Production", "prod" or "staging" are all refused);
//   - current_database() is exactly his_dev (no trimming, no case folding, no prefix);
//   - current_user is exactly his_app, the runtime role, so the seed goes
//     through the same grants, triggers and CHECKs as the API (his_owner would
//     bypass the column grants).
// The checks ask the database, not the URL, so a misread or edited
// DATABASE_URL cannot slip past them. Messages name the database and role,
// never a connection string.

/** The only database the demo seed may write to. */
export const DEMO_DATABASE = "his_dev";
/** The role the demo seed must connect as. */
export const DEMO_ROLE = "his_app";

const ALLOWED_NODE_ENV = new Set(["", "development", "test"]);

/**
 * Throws unless `prisma` is connected to his_dev as his_app and `env` is not
 * a production environment. The environment is checked first, so a production
 * process refuses without a query. Returns the database name.
 */
export async function assertDemoDatabase(prisma, env) {
  if (!env || typeof env !== "object") throw new TypeError("assertDemoDatabase needs the environment (process.env)");
  const nodeEnv = env.NODE_ENV ?? "";
  if (typeof nodeEnv !== "string" || !ALLOWED_NODE_ENV.has(nodeEnv)) {
    throw new Error("Refusing to seed demo data: NODE_ENV must be unset, development or test");
  }
  const rows = await prisma.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
  if (row?.db !== DEMO_DATABASE) {
    const name = typeof row?.db === "string" ? JSON.stringify(row.db) : "an unknown database";
    throw new Error(`Refusing to seed demo data into ${name}: only ${DEMO_DATABASE} may hold it`);
  }
  if (row.role !== DEMO_ROLE) {
    throw new Error(`Refusing to seed demo data as a role other than ${DEMO_ROLE}: connect with DATABASE_URL`);
  }
  return row.db;
}
