// The records module's routes, under /api/v1/records (shapes and paths in shared/src/contracts/records.js).
import express from "express";
import { createPatientLookupLimit } from "#modules/patients/index.js";
import { chartsRoutes } from "./features/charts/charts.routes.js";
import { deficienciesRoutes } from "./features/deficiencies/deficiencies.routes.js";
import { releasesRoutes } from "./features/releases/releases.routes.js";
import { retentionRoutes } from "./features/retention/retention.routes.js";

export function recordsRouter({ auth, prisma, now, approvals, lookupLimits }) {
  const router = express.Router();
  router.use(auth.authenticate());
  router.use(chartsRoutes({ prisma, now, approvals }));
  router.use(deficienciesRoutes({ prisma, now }));
  router.use(releasesRoutes({ prisma, now, approvals, auth, lookupLimit: createPatientLookupLimit({ auth, prisma, limits: lookupLimits }) }));
  router.use(retentionRoutes({ prisma, now, approvals }));
  return router;
}
