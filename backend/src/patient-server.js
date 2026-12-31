// Process entry point of the patient feedback server: the only process a patient reaches (its own hostname and port, no login, no cookie). It loads its own
// configuration first, which deletes every environment variable it does not need (see patient/config.js), then connects as the his_patient database login.
// It imports nothing from platform/ or modules/ (lint rule): there is no path from here to the staff API.
import pino from "pino";
import { createPool } from "./patient/db.js";
import { createPatientApp } from "./patient/app.js";
import { loadPatientConfig } from "./patient/config.js";

let config;
try {
  config = loadPatientConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

// Plain pino, no serializers and no request objects: a line carries only the fields the code names.
const logger = pino({ level: config.LOG_LEVEL ?? (config.NODE_ENV === "test" ? "silent" : "info"), base: { app: "his-patient" } });
const pool = createPool({ url: config.PATIENT_DATABASE_URL, logger });

try {
  const { rows } = await pool.query("SELECT current_setting('TimeZone') AS tz");
  if (rows[0].tz !== "UTC") throw new Error("Database sessions must run in UTC");
} catch (err) {
  logger.fatal({ pgCode: typeof err?.code === "string" ? err.code : undefined }, "Cannot reach the database as his_patient. Is PostgreSQL running, and has `npm run db:bootstrap` created the login?");
  process.exit(1);
}

const app = createPatientApp({ config, pool, logger });
const server = app.listen(config.PATIENT_PORT, () => logger.info({ port: config.PATIENT_PORT }, "HIS patient feedback server listening"));
server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.on("error", (err) => {
  logger.fatal({ code: err.code }, err.code === "EADDRINUSE" ? "The port is already in use; stop the other process or set PATIENT_PORT" : "Server error");
  process.exit(1);
});

let stopping = false;
async function shutdown(reason, exitCode = 0) {
  if (stopping) return;
  stopping = true;
  logger.info({ reason }, "shutting down");
  setTimeout(() => process.exit(exitCode || 1), 5_000).unref();
  server.close();
  await pool.end().catch(() => {});
  process.exit(exitCode);
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", () => {
  logger.fatal("unhandled promise rejection");
  shutdown("unhandledRejection", 1);
});
process.on("uncaughtException", () => {
  logger.fatal("uncaught exception");
  shutdown("uncaughtException", 1);
});
