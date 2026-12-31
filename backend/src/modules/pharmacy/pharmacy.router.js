// The pharmacy module's routes, under /api/v1/pharmacy. Every route needs a
// live session first; each route then checks its own permission.
import express from "express";
import { countsRoutes } from "./features/counts/counts.routes.js";
import { dispensingRoutes } from "./features/dispensing/dispensing.routes.js";
import { formularyReviewRoutes } from "./features/formulary-review/review.routes.js";
import { formularyRoutes } from "./features/formulary/formulary.routes.js";
import { indentsRoutes } from "./features/indents/indents.routes.js";
import { mastersRoutes } from "./features/masters/masters.routes.js";
import { medicationOrdersRoutes } from "./features/medication-orders/medication-orders.routes.js";
import { medicationReturnsRoutes } from "./features/medication-returns/medication-returns.routes.js";
import { purchasingRoutes } from "./features/purchasing/purchasing.routes.js";
import { registersRoutes } from "./features/registers/registers.routes.js";
import { storeSetupRoutes } from "./features/store-setup/store-setup.routes.js";
import { stockRoutes } from "./features/stock/stock.routes.js";
import { wardDispensingRoutes } from "./features/ward-dispensing/ward-dispensing.routes.js";

export function pharmacyRouter({ auth, prisma, now, approvals }) {
  const router = express.Router();
  router.use(auth.authenticate());
  router.use(formularyRoutes({ prisma }));
  router.use(mastersRoutes({ prisma, now, approvals }));
  router.use(stockRoutes({ prisma, now }));
  // Slice 29: stores, reorder levels, rate contracts, purchase limits and non-formulary use.
  router.use(storeSetupRoutes({ prisma, now, approvals, auth }));
  // Slice 29, part 2: purchase orders and the goods receipt against an order.
  router.use(purchasingRoutes({ prisma, now, approvals, auth }));
  // Slice 29, part 3: indents, issues and transfers, stock counts, adjustments, expired stock and the formulary review.
  router.use(indentsRoutes({ prisma, now, approvals }));
  router.use(countsRoutes({ prisma, now, approvals }));
  router.use(formularyReviewRoutes({ prisma, now }));
  router.use(dispensingRoutes({ prisma, now }));
  router.use(registersRoutes({ prisma, now }));
  // The medication loop (slice 20): the pharmacist verifies inpatient medicine orders (the second check is an approval kind).
  router.use(medicationOrdersRoutes({ prisma, now, approvals }));
  // Dispensing to the ward with labels, and the returns the pharmacist checks (slice 20, M6, M9).
  router.use(wardDispensingRoutes({ prisma, now }));
  router.use(medicationReturnsRoutes({ prisma, now }));
  return router;
}
