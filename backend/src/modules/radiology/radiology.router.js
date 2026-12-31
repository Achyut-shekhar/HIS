// The radiology module's routes, under /api/v1/radiology. Every route needs a live session first; each route then checks its own permission.
import express from "express";
import { bookingRoutes } from "./features/booking/booking.routes.js";
import { criticalRoutes } from "./features/critical/critical.routes.js";
import { machinesRoutes } from "./features/machines/machines.routes.js";
import { setupRoutes } from "./features/masters/setup.routes.js";
import { reportingRoutes } from "./features/reporting/reporting.routes.js";
import { studiesRoutes } from "./features/studies/studies.routes.js";

export function radiologyRouter({ auth, prisma, config, now, approvals }) {
  const router = express.Router();
  router.use(auth.authenticate());
  const deps = { prisma, config, now };
  router.use(machinesRoutes(deps));
  router.use(bookingRoutes(deps));
  router.use(studiesRoutes(deps));
  router.use(reportingRoutes(deps));
  router.use(criticalRoutes(deps));
  router.use(setupRoutes({ ...deps, approvals }));
  return router;
}
