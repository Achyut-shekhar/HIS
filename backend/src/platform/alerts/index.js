// The alert engine (Phase 2 slice 34, E3): a platform feature. Modules raise an alert in the transaction of the event that causes it and settle it in the transaction that closes the source:
//   import { raiseAlert, settleAlerts } from "#platform/alerts/index.js";
// The /alerts API is mounted from the modules' composition (modules/index.js) like /approvals; the escalation job is registered with the platform's own jobs (jobs/worker-core.js).
// Platform code never imports a module.
import express from "express";
import { alertsRoutes } from "./alerts.routes.js";

/** The /alerts module for createApp. */
export function createAlertsModule() {
  return {
    path: "/alerts",
    router({ auth, prisma, now }) {
      const router = express.Router();
      router.use(auth.authenticate());
      router.use(alertsRoutes({ prisma, now }));
      return router;
    },
  };
}

export { raiseAlert, settleAlerts, cancelAlerts, escalateOne } from "./alerts.engine.js";
export { alertJobs, ESCALATION_BATCH } from "./alerts.job.js";
export { latestAlertOf } from "./alerts.repo.js";
