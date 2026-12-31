// Process entry point. Fails fast and loudly at start-up (bad config, database
// unreachable, port taken), shuts down cleanly on SIGINT/SIGTERM, and exits on
// an unexpected crash so the process manager restarts a clean process instead
// of leaving one running in an unknown state.
import { loadConfig } from "#config";
import { assertUtcSessions, createPrisma } from "#platform/db/client.js";
import { createAuth } from "#platform/auth/index.js";
import { errorForLog } from "#platform/http/problem.js";
import { modules } from "#modules/index.js";
import { createApp } from "./app.js";
import { createDemoLoginsModule } from "./demo-logins.js";
import { seedDemoOnStart } from "./demo-seed-on-start.js";
import { createLogger } from "./logger.js";

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const logger = createLogger(config);
const prisma = createPrisma({ url: config.DATABASE_URL, poolMax: config.DB_POOL_MAX });

try {
  await prisma.$queryRaw`SELECT 1`;
} catch (err) {
  logger.fatal({ err: errorForLog(err) }, "Cannot reach the database. Is PostgreSQL running, and is DATABASE_URL in backend/.env right?");
  process.exit(1);
}
try {
  await assertUtcSessions(prisma);
} catch (err) {
  logger.fatal({ err: errorForLog(err) }, err.message);
  process.exit(1);
}

const auth = createAuth({ config, prisma, logger });
auth.startListener().ready.then(() => logger.info("listening for session revocations"));

// A demo copy only: with DEMO_PASSWORD set, GET /api/v1/demo-logins lists the demo logins for the login screen (it answers
// only while the database is his_dev). A hospital's server leaves DEMO_PASSWORD unset, and the route does not exist.
const mounted = config.DEMO_PASSWORD ? [...modules, createDemoLoginsModule({ password: config.DEMO_PASSWORD })] : modules;
const app = createApp({ config, prisma, logger, auth, modules: mounted });
const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT }, "HIS API listening");
  // A demo copy only (DEMO_SEED_ON_START=true): seeds an empty demo database in the background. A failure is logged and
  // the API carries on; on a hospital's server the setting is unset and this returns at once.
  seedDemoOnStart({ prisma, config, logger }).catch((err) => logger.error({ err: errorForLog(err) }, "demo seed on start failed; the API carries on"));
});
server.requestTimeout = 60_000; // no request may hold a socket longer than this
server.headersTimeout = 20_000;
server.on("error", (err) => {
  const hint = err.code === "EADDRINUSE" ? `Port ${config.PORT} is already in use; stop the other process or set PORT` : "Server error";
  logger.fatal({ err }, hint);
  process.exit(1);
});

let stopping = false;
async function shutdown(reason, exitCode = 0) {
  if (stopping) return;
  stopping = true;
  logger.info({ reason }, "shutting down");
  // Force exit if open connections do not drain in time.
  setTimeout(() => process.exit(exitCode || 1), 10_000).unref();
  server.close();
  await auth.close().catch((err) => logger.warn({ err }, "closing auth"));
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
