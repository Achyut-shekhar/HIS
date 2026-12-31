// The hr module's routes, under /api/v1/hr. Every route needs a live session
// (and the CSRF token on writes) first; each route then checks its own
// permission, hospital-wide (staff belong to the hospital, not to a unit).
import express from "express";
import { designationsRoutes } from "./features/designations/designations.routes.js";
import { registrationsRoutes } from "./features/registrations/registrations.routes.js";
import { staffRoutes } from "./features/staff/staff.routes.js";
import { attendanceRoutes } from "./features/workforce/attendance.routes.js";
import { leaveRoutes } from "./features/workforce/leave.routes.js";
import { rosterRoutes } from "./features/workforce/roster.routes.js";
import { trainingRoutes } from "./features/training/training.routes.js";
import { renewalsRoutes } from "./features/renewals/renewals.routes.js";
import { exitsRoutes } from "./features/exits/exits.routes.js";

export function hrRouter({ auth, prisma, now, approvals }) {
  const router = express.Router();
  router.use(auth.authenticate());
  const deps = { prisma, auth, now, approvals };
  router.use(designationsRoutes(deps));
  router.use(staffRoutes(deps));
  router.use(registrationsRoutes(deps));
  router.use(rosterRoutes(deps)); // slice 30: staffing norms, rosters and my shifts
  router.use(attendanceRoutes(deps)); // slice 30: punch imports, manual punches, attendance and the Staff this shift card
  router.use(leaveRoutes(deps)); // slice 30: leave, cover options and shift swaps (self-service /me routes included)
  router.use(trainingRoutes(deps)); // slice 31: courses, sessions, completions, training due and My training
  router.use(renewalsRoutes(deps)); // slice 31: renewals, renewal alerts and the expired registration reports
  router.use(exitsRoutes(deps)); // slice 31: exits, clearance and the Exit card of the staff page
  return router;
}
