// The mis module's routes, under /api/v1/mis (the exact list, permissions and shapes are the header of shared/src/contracts/mis.js).
import express from "express";
import { digestRoutes } from "./features/digest/digest.routes.js";
import { numbersRoutes } from "./features/snapshots/numbers.routes.js";
import { rulesRoutes } from "./features/red-flags/rules.routes.js";
import { kpisRoutes } from "./features/kpis/kpis.routes.js";
import { monthlyRoutes } from "./features/monthly/monthly.routes.js";
import { scorecardsRoutes } from "./features/scorecards/scorecards.routes.js";

export function misRouter({ auth, prisma, now, signals, approvals }) {
  const router = express.Router();
  router.use(auth.authenticate());
  router.use(rulesRoutes({ prisma, now, signals }));
  router.use(digestRoutes({ prisma, now }));
  router.use(numbersRoutes({ prisma }));
  router.use(kpisRoutes({ prisma, approvals }));
  router.use(monthlyRoutes({ prisma, now }));
  router.use(scorecardsRoutes({ prisma, now }));
  return router;
}
