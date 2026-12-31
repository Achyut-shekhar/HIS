// The formulary (spec slice 6, section 4). Logged: nothing but the route.
//   GET /pharmacy/items?q=&visitId=&admissionId=   pharmacy.formulary.read   active formulary items, no prices and no stock; with the visit or admission being prescribed for, also that
//                                                  patient's approved non-formulary medicines (slice 29), only for the visit's own doctor or a doctor who may order for the admission
import express from "express";
import { formularyQuery } from "@his/shared/contracts/prescriptions";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import { searchFormulary } from "./formulary.service.js";

export function formularyRoutes({ prisma }) {
  const read = requirePermission("pharmacy.formulary.read"); // reference data without patients or prices: any scope (the ICU doctor holds it per unit)
  return express.Router().get("/items", read, validate({ query: formularyQuery }), async (req, res) => {
    res.json(await searchFormulary(prisma, res.locals.query, req.auth));
  });
}
