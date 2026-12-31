// The patients module's routes, under /api/v1/patients. Every route needs a
// live session (and the CSRF token on writes) first; each route then checks
// its own permission, hospital-wide (patients belong to the hospital, not to
// a unit). Feature routers are mounted in a fixed order: search (POST
// /search) and merges (/merge-preview, /merges) before the routes on /:id.
import express from "express";
import { createLookupLimit } from "./internal/lookup-limit.js";
import { allergiesRoutes } from "./features/allergies/allergies.routes.js";
import { identifyRoutes } from "./features/identify/identify.routes.js";
import { demographicsRoutes } from "./features/demographics/demographics.routes.js";
import { registrationRoutes } from "./features/registration/registration.routes.js";
import { mergeRoutes } from "./features/merge/merge.routes.js";
import { searchRoutes } from "./features/search/search.routes.js";

export function patientsRouter({ auth, prisma, now, limits, noteExistingRecord = null, approvals = null }) {
  const router = express.Router();
  router.use(auth.authenticate());
  const lookupLimit = createLookupLimit({ auth, prisma, limits });
  const deps = { prisma, now, lookupLimit };
  router.use(searchRoutes(deps));
  router.use(registrationRoutes(deps));
  if (approvals) router.use(mergeRoutes({ prisma, now, approvals })); // before /:id: "merges" is not an id
  router.use(identifyRoutes({ prisma, now, noteExistingRecord }));
  router.use(demographicsRoutes(deps));
  router.use(allergiesRoutes(deps));
  return router;
}
