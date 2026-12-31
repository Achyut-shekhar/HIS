// Price reads (spec section 4.2), under billing.tariff.read hospital-wide:
// GET /billing/services/:id/tariffs (a service's prices in every list, past,
// current, future and pending) and GET /billing/price-lists/:id/tariffs?on=
// (a list's prices in force on a date, today by default).
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { listTariffsQuery, priceListIdParams, serviceIdParams } from "@his/shared/contracts/billing";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import { listTariffs, serviceTariffs } from "./tariffs.service.js";

export function tariffsRoutes({ prisma, now }) {
  const read = requirePermission("billing.tariff.read", { hospitalWide: true });
  return express
    .Router()
    .get("/services/:id/tariffs", read, validate({ params: serviceIdParams }), async (req, res) => {
      res.json(await serviceTariffs(prisma, req.params.id, { today: hospitalDate(now()) }));
    })
    .get("/price-lists/:id/tariffs", read, validate({ params: priceListIdParams, query: listTariffsQuery }), async (req, res) => {
      const on = res.locals.query.on ?? hospitalDate(now());
      res.json(await listTariffs(prisma, req.params.id, { on }));
    });
}
