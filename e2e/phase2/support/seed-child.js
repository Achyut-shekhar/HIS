// Child process of the stack (plain node): the platform roles, the first IT administrator and the FULL demo seed, into the
// slot's database only.
//
//   P2_DATABASE_URL   his_app on the slot database (from the parent's environment only)
//   P2_DB_NAME        the database it must be on
//   P2_RESULT_FILE    where to write { slipUrl, counts } for the parent (read and deleted by it)
//   DEMO_PASSWORD     the run's password, generated in memory by the parent (also the first IT admin's)
//   PATIENT_PUBLIC_URL, PATIENT_DATABASE_URL, MIGRATION_DATABASE_URL  as the demo seed's feedback part reads them
//
// It never runs the demo seed's own guard against the real database: it first asks the connection itself that it is on the
// slot's database as his_app, then gives runDemoSeed a client that answers ONLY the guard's one query (current_database())
// as his_dev, and forwards everything else, as backend/src/demo-seed.test.js does. demo-guard.js and demo-seed.js are not
// changed. Prints counts; never a password, a feedback link or a connection string (those go to the result file).
import { writeFileSync } from "node:fs";
import { runDemoSeed, demoSeedSummary } from "../../../backend/src/demo-seed.js";
import { createPrisma, assertUtcSessions } from "../../../backend/src/platform/db/client.js";
import { hashPassword } from "../../../backend/src/platform/auth/passwords.js";
import { SYSTEM_USER_ID, withTx } from "../../../backend/src/platform/db/tx.js";
import { seedFirstAdmin, seedPlatform } from "../../../backend/src/platform/seed/platform-seed.js";
import { assertPhase2Database } from "./database.js";

const { P2_DATABASE_URL: url, P2_DB_NAME: dbName, P2_RESULT_FILE: resultFile, DEMO_PASSWORD: password } = process.env;
if (!url || !dbName || !resultFile || !password) {
  console.error("seed-child: P2_DATABASE_URL, P2_DB_NAME, P2_RESULT_FILE and DEMO_PASSWORD must be set by the stack");
  process.exit(2);
}
assertPhase2Database(dbName);
if (process.env.NODE_ENV !== "test") {
  console.error("seed-child: NODE_ENV must be test");
  process.exit(2);
}

/** A client that answers the demo guard's one query as his_dev/his_app and forwards everything else untouched. */
function asDemoDatabase(prisma) {
  let guardAsked = false;
  return new Proxy(prisma, {
    get(target, prop) {
      if (prop === "$queryRaw" && !guardAsked) {
        return (strings) => {
          guardAsked = true;
          if (!strings.join("?").includes("current_database()")) throw new Error("the first query was not the guard's");
          return Promise.resolve([{ db: "his_dev", role: "his_app" }]);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

const prisma = createPrisma({ url, poolMax: 2 });
try {
  const [where] = await prisma.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  if (where?.db !== dbName || where?.role !== "his_app") {
    throw new Error(`Refusing to seed: connected to ${JSON.stringify(where?.db)} as ${JSON.stringify(where?.role)}, not ${dbName} as his_app`);
  }
  await assertUtcSessions(prisma);
  await seedPlatform(prisma);
  // The first IT administrator, as npm run db:seed makes it (demo script part 2: itadmin), with the run's password and no forced change.
  const admin = await seedFirstAdmin(prisma, { username: "itadmin", passwordHash: await hashPassword(password) });
  if (!admin) throw new Error(`${dbName} already has logins: it should have been rebuilt`);
  await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.user.update({ where: { id: admin.id }, data: { mustChangePassword: false, passwordChangedAt: new Date() }, select: { id: true } }));

  const started = Date.now();
  const result = await runDemoSeed({ prisma: asDemoDatabase(prisma), env: process.env });
  const lines = demoSeedSummary(result);
  const counts = {};
  for (const [key, value] of Object.entries(result)) {
    if (Array.isArray(value)) counts[key] = value.length;
    else if (value && typeof value === "object" && Number.isSafeInteger(value.created)) counts[key] = value.created;
  }
  // eslint-disable-next-line no-console -- a progress line for the person running the suite; counts only, no names
  console.log(`demo seed done in ${((Date.now() - started) / 1000).toFixed(1)} s: ${lines.length} summary lines; ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  writeFileSync(resultFile, JSON.stringify({ slipUrl: result.feedback?.openSlipUrl ?? null, counts }), { mode: 0o600 });
} catch (err) {
  console.error(`Demo seed stopped: ${String(err?.message ?? err).replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://[redacted]")}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
