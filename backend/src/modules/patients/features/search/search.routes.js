// POST /patients/search: find patients (§5.1). A POST, so names and phone
// numbers never appear in a URL, a log line or the browser's history.
//
// Middleware order (each step refuses before the next costs anything):
//   read permission, hospital-wide -> the body (zod; a bad UHID check digit is
//   a 422 here) -> the checks that need today or the name key -> the lookup
//   limit (one point; 429 past it) -> the search, logged in its transaction.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { patientSearchRequest } from "@his/shared/contracts/patients";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { prepareSearch, searchPatients } from "./search.service.js";

export function searchRoutes({ prisma, now, lookupLimit }) {
  return express.Router().post(
    "/search",
    requirePermission("patients.patient.read", { hospitalWide: true }),
    validate({ body: patientSearchRequest }),
    async (req, res, next) => {
      res.locals.search = await prepareSearch(prisma, req.body, hospitalDate(now()));
      next();
    },
    lookupLimit.middleware,
    async (req, res) => {
      res.json(await searchPatients({ prisma, ctx: requestContext(req, res), plan: res.locals.search, lookupLimit }));
    },
  );
}
