// The background worker process (slice 17): `npm run dev:worker` / `npm run start:worker`. A second process beside the API, started and
// restarted by the same process manager. It runs every module's scheduled jobs (the midnight census, expiring bed holds) and the
// platform's own (housekeeping purges, audit partitions, the hourly sweeper) through pg-boss, claiming a job_run lease for each run.
// Fails fast at start-up like server.js; on SIGINT/SIGTERM it stops pg-boss gracefully (a run in progress finishes or its lease lapses).
// Without MAINT_DATABASE_URL it still runs and records the purges as SKIPPED (it logs one warning).
import { loadConfig } from "#config";
import { assertUtcSessions, createPrisma } from "#platform/db/client.js";
import { errorForLog } from "#platform/http/problem.js";
import { collectModuleJobs, createWorker } from "#platform/jobs/index.js";
import { modules } from "#modules/index.js";
import { createLogger } from "./logger.js";

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const logger = createLogger(config).child({ process: "worker" });
const prisma = createPrisma({ url: config.DATABASE_URL, poolMax: config.WORKER_DB_POOL_MAX });

try {
  await prisma.$queryRaw`SELECT 1`;
  await assertUtcSessions(prisma);
} catch (err) {
  logger.fatal({ err: errorForLog(err) }, "Cannot start the worker: database unreachable or sessions not in UTC. Is PostgreSQL running, and is DATABASE_URL in backend/.env right?");
  process.exit(1);
}

const worker = createWorker({ config, prisma, logger, moduleJobs: collectModuleJobs(modules) });

let stopping = false;
async function shutdown(reason, exitCode = 0) {
  if (stopping) return;
  stopping = true;
  logger.info({ reason }, "worker shutting down");
  setTimeout(() => process.exit(exitCode || 1), (config.WORKER_STOP_SEC + 10) * 1000).unref();
  await worker.stop();
  await prisma.$disconnect().catch((err) => logger.warn({ err: errorForLog(err) }, "closing database"));
  process.exit(exitCode);
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  logger.fatal({ err: errorForLog(reason) }, "unhandled promise rejection");
  shutdown("unhandledRejection", 1);
});
process.on("uncaughtException", (err) => {
  logger.fatal({ err: errorForLog(err) }, "uncaught exception");
  shutdown("uncaughtException", 1);
});

try {
  await worker.start();
} catch (err) {
  logger.fatal({ err: errorForLog(err) }, "the worker could not start");
  await shutdown("start failed", 1);
}
