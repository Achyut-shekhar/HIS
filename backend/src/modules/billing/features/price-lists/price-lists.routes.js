// GET /billing/price-lists (spec section 4.1): every price list, the CASH list
// first, then by code. Prices are not patient data: no access log.
import express from "express";
import { requirePermission } from "#platform/authz/permissions.js";
import { listPriceLists } from "./price-lists.service.js";

export function priceListsRoutes({ prisma }) {
  return express.Router().get("/price-lists", requirePermission("billing.tariff.read", { hospitalWide: true }), async (req, res) => {
    res.json({ data: await listPriceLists(prisma) });
  });
}
