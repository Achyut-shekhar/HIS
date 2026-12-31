// The Dues page, under /api/v1/billing (slice 25, E8; shapes in shared/src/contracts/stay-ends.js):
//   GET /dues?endKind=&state=&cursor=   billing.dues.read   ended admissions with an amount due, or with no final bill yet (a work list, enums only in the URL)
import express from "express";
import { duesQuery } from "@his/shared/contracts/stay-ends";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import { held } from "../ip-bill/ip-bill.service.js";
import { listDues } from "./dues.service.js";

export function duesRoutes({ prisma, now }) {
  return express.Router().get("/dues", requirePermission("billing.dues.read", { hospitalWide: true }), validate({ query: duesQuery }), async (req, res) => {
    const mayOpenBill = held(req.auth, "billing.ip_bill.read");
    res.json(await listDues({ prisma, query: res.locals.query, now: now(), mayOpenBill }));
  });
}
