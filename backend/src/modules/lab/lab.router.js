// The lab module's routes, under /api/v1/lab. Every route needs a live session first; each route then checks its own permission.
import express from "express";
import { collectionRoutes } from "./features/collection/collection.routes.js";
import { criticalRoutes } from "./features/critical/critical.routes.js";
import { setupRoutes } from "./features/masters/setup.routes.js";
import { receivingRoutes } from "./features/receiving/receiving.routes.js";
import { reportsRoutes } from "./features/reports/reports.routes.js";
import { resultsRoutes } from "./features/results/results.routes.js";

export function labRouter({ auth, prisma, now, approvals }) {
  const router = express.Router();
  router.use(auth.authenticate());
  router.use(collectionRoutes({ prisma, now }));
  router.use(receivingRoutes({ prisma, now }));
  router.use(resultsRoutes({ prisma, now }));
  router.use(reportsRoutes({ prisma, now }));
  router.use(criticalRoutes({ prisma, now }));
  router.use(setupRoutes({ prisma, now, approvals }));
  return router;
}
