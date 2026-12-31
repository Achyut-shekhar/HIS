// The operation theatre's routes, under /api/v1/ot (slice 22). Every route needs a live session (and the CSRF token on writes) first; each
// route then checks its own permission (ot.schedule.read, ot.booking.write, ot.pac.record, ot.case.run, ot.operation_note.write).
// The parts of the slice add their features here: the booking (part 1), the case, the checklist and the records (part 2), the items (part 3).
//
// The items (part 3, features/ot-items): `items` is the one place the consumables and implants used plug into the case: `items.forCases(db, caseIds)` returns
// Map case id -> { items: [ItemLine], implants: [ImplantLine] }, which the case page, the operation note and the chart tab show. The item routes lock the case,
// then the OT store's stock (lockedFor, then pharmacy's lockStock).
import express from "express";
import { chartCasesOf } from "./features/ot-case/ot-case.service.js";
import { otItemRoutes } from "./features/ot-items/ot-items.routes.js";
import { otItems } from "./features/ot-items/ot-items.service.js";
import { otBookingRoutes } from "./features/ot-booking/ot-booking.routes.js";
import { otCaseRoutes } from "./features/ot-case/ot-case.routes.js";

export function otRouter({ auth, prisma, now, items = otItems }) {
  const router = express.Router();
  router.use(auth.authenticate());
  router.use(otBookingRoutes({ prisma, now, chartCases: chartCasesOf(items) }));
  router.use(otCaseRoutes({ prisma, now, items }));
  router.use(otItemRoutes({ prisma, now }));
  return router;
}
