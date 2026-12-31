// The emergency module's routes, under /api/v1/ed. Every route needs a live session first; each route then checks its own permission.
import express from "express";
import { casesRoutes } from "./features/cases/cases.routes.js";
import { dispositionRoutes } from "./features/disposition/disposition.routes.js";
import { handoverRoutes } from "./features/handover/handover.routes.js";
import { mlcRoutes } from "./features/mlc/mlc.routes.js";
import { medicationRoutes } from "./features/medication/medication.routes.js";
import { treatmentRoutes } from "./features/treatment/treatment.routes.js";
import { triageRoutes } from "./features/triage/triage.routes.js";

export function emergencyRouter({ auth, prisma, now }) {
  const router = express.Router();
  router.use(auth.authenticate());
  router.use(casesRoutes({ prisma, now }));
  router.use(triageRoutes({ prisma, now }));
  router.use(treatmentRoutes({ prisma, now }));
  router.use(medicationRoutes({ prisma, now }));
  router.use(dispositionRoutes({ prisma, now }));
  router.use(handoverRoutes({ prisma, now }));
  router.use(mlcRoutes({ prisma, now }));
  return router;
}
