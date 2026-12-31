// The catalogue's read routes (spec section 4.1), all under billing.tariff.read
// hospital-wide: GET /billing/services (search, 50 per page), GET
// /billing/services/:id and GET /billing/departments (active departments, for
// the catalogue form, until platform lists departments itself).
// The search text is a code or a service name, never patient data, so it may
// travel in the URL.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { serviceIdParams, serviceListQuery } from "@his/shared/contracts/billing";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import { getService, listDepartments, listServices } from "./catalogue.service.js";

export function catalogueRoutes({ prisma, now }) {
  const read = requirePermission("billing.tariff.read", { hospitalWide: true });
  return express
    .Router()
    .get("/services", read, validate({ query: serviceListQuery }), async (req, res) => {
      const { q, category, cursor } = res.locals.query;
      res.json(await listServices(prisma, { q, category, cursor, today: hospitalDate(now()) }));
    })
    .get("/services/:id", read, validate({ params: serviceIdParams }), async (req, res) => {
      res.json({ service: await getService(prisma, req.params.id) });
    })
    .get("/departments", read, async (req, res) => {
      res.json({ data: await listDepartments(prisma) });
    });
}
