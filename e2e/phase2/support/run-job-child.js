// Child process of runJob() in journey.js: runs ONE background job's handler once, through the platform's own runJob (the
// lease, the job_run row, the counts), against the slot's database, as the worker would. No pg-boss, no schedule.
//   P2_DATABASE_URL (his_app on the slot database), P2_DB_NAME, P2_JOB (a JOB_NAMES value), P2_RUN_KEY (optional)
// Prints ONE JSON line: { outcome, counts?, errorCode?, runKey }.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { loadConfig } from "../../../backend/src/config.js";
import { assertUtcSessions, createPrisma } from "../../../backend/src/platform/db/client.js";
import { collectModuleJobs, createWorker, runKeyFor } from "../../../backend/src/platform/jobs/index.js";
import { modules } from "../../../backend/src/modules/index.js";
import { createLogger } from "../../../backend/src/logger.js";
import { assertPhase2Database } from "./database.js";

const { P2_DATABASE_URL: url, P2_DB_NAME: dbName, P2_JOB: name, P2_RUN_KEY: given } = process.env;
if (!url || !dbName || !name) {
  console.error("run-job-child: P2_DATABASE_URL, P2_DB_NAME and P2_JOB are required");
  process.exit(2);
}
assertPhase2Database(dbName);
const { privateKey } = generateKeyPairSync("ed25519");
const config = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: url,
  JWT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
  CSRF_SECRET: randomBytes(32).toString("base64url"),
  TOTP_ENC_KEY: randomBytes(32).toString("base64"),
  LOG_LEVEL: "silent",
});
const prisma = createPrisma({ url, poolMax: 2 });
try {
  const [where] = await prisma.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  if (where?.db !== dbName || where?.role !== "his_app") throw new Error("not on the slot database as his_app");
  await assertUtcSessions(prisma);
  // The worker's own composition (modules, purges, audit partitions, alerts, sweeper) and its own runner; nothing is started (no pg-boss).
  const worker = createWorker({ config, prisma, logger: createLogger(config), moduleJobs: collectModuleJobs(modules) });
  const registry = worker.registry;
  const job = registry.get(name);
  if (!job) throw new Error(`no job named ${name}; known: ${[...registry.keys()].join(", ")}`);
  const runKey = given || runKeyFor(name, new Date());
  const out = await worker.runner(job, runKey, "START");
  // stdout is how the parent (runJob in journey.js) reads the result: the last line is the JSON.
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ ...out, runKey }));
} catch (err) {
  console.error(`run-job-child: ${String(err?.message ?? err).replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://[redacted]")}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
