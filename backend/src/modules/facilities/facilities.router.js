// The facilities module's routes, under /api/v1/facilities. Every route needs a live session (and the CSRF token on writes) first; each route then checks its own permission.
// Mount order matters: fixed words (/requests/counts, /requests/mine/search ...) before /requests/:id.
import express from "express";
import { assetsRoutes } from "./features/assets/assets.routes.js";
import { breakdownsRoutes } from "./features/breakdowns/breakdowns.routes.js";
import { cleaningRoutes } from "./features/cleaning/cleaning.routes.js";
import { complianceRoutes } from "./features/compliance/compliance.routes.js";
import { wasteRoutes } from "./features/waste/waste.routes.js";
import "./features/requests/asset-requests.js"; // fills the requests part of the asset page
import { requestsRoutes } from "./features/requests/requests.routes.js";
import "./features/upkeep/upkeep.hooks.js"; // fills the PM, calibration and breakdown parts of the asset page and the asset list's PM and calibration flags
import { upkeepRoutes } from "./features/upkeep/upkeep.routes.js";

export function facilitiesRouter({ auth, prisma, now }) {
  const router = express.Router();
  router.use(auth.authenticate());
  const deps = { prisma, auth, now };
  router.use(assetsRoutes(deps)); // slice 32 part 1: the asset register, contracts and the vendor picker
  router.use(requestsRoutes(deps)); // slice 32 part 2: maintenance requests, the photo, escalations, priority limits and the form pickers
  router.use(upkeepRoutes(deps)); // slice 32 part 3: PM, calibration, the due lists, contracts ending and the menu counts
  router.use(breakdownsRoutes(deps)); // slice 32 part 3: breakdowns and the downtime report
  router.use(cleaningRoutes(deps)); // slice 33 part 1: cleaning areas, slots, rounds, extra cleaning and the compliance report
  router.use(wasteRoutes(deps)); // slice 33 part 2: biomedical waste, its operators, handovers and reports
  router.use(complianceRoutes(deps)); // slice 33 part 3: licences, statutory duties, the calendar, alerts and the pickers
  return router;
}
