// The opd module's routes, under /api/v1/opd. Every route needs a live session
// (and the CSRF token on writes) first; each route then checks its own
// permission, hospital-wide in this slice (no OPD units are seeded yet).
import express from "express";
import { createPatientLookupLimit } from "#modules/patients/index.js";
import { appointmentsRoutes } from "./features/appointments/appointments.routes.js";
import { consultationRoutes } from "./features/consultation/consultation.routes.js";
import { outcomeRoutes } from "./features/outcome/outcome.routes.js";
import { ordersRoutes } from "./features/orders/orders.routes.js";
import { prescriptionsRoutes } from "./features/prescriptions/prescriptions.routes.js";
import { queueRoutes } from "./features/queue/queue.routes.js";
import { schedulesRoutes } from "./features/schedules/schedules.routes.js";
import { visitsRoutes } from "./features/visits/visits.routes.js";
import { vitalsRoutes } from "./features/vitals/vitals.routes.js";

export function opdRouter({ auth, prisma, now, lookupLimits }) {
  const router = express.Router();
  router.use(auth.authenticate());
  const deps = { prisma, now };
  // The appointment search answers names, UHIDs and phones: it draws on the same per-user lookup limit as the patient search.
  const lookupLimit = createPatientLookupLimit({ auth, prisma, limits: lookupLimits });
  router.use(visitsRoutes(deps));
  router.use(schedulesRoutes(deps));
  router.use(appointmentsRoutes({ ...deps, lookupLimit }));
  router.use(queueRoutes(deps));
  router.use(vitalsRoutes(deps));
  router.use(consultationRoutes(deps));
  router.use(ordersRoutes(deps));
  router.use(prescriptionsRoutes(deps));
  router.use(outcomeRoutes(deps));
  return router;
}
