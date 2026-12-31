// Returns, the pharmacy's side (slice 20, M9, M10). Paths under /api/v1/pharmacy; hospital-wide (pharmacy.return.check). The nurse's side is in the
// inpatient module (POST /inpatient/admissions/:id/medication-returns).
//   GET  /medication-returns?status=PENDING_CHECK|CHECKED   { status, rows }
//   POST /medication-returns/:id/check                       { version, restocked, discarded, discardReason }
import express from "express";
import { checkReturnRequest, medicationReturnIdParams, medicationReturnsQuery } from "@his/shared/contracts/medication";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import * as svc from "./medication-returns.service.js";

export function medicationReturnsRoutes({ prisma, now }) {
  const check = requirePermission("pharmacy.return.check", { hospitalWide: true });
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), now: now() });
  return express
    .Router()
    .get("/medication-returns", check, validate({ query: medicationReturnsQuery }), async (req, res) => {
      res.json(await svc.listReturns({ ...base(req, res), status: req.query.status }));
    })
    .post("/medication-returns/:id/check", check, validate({ params: medicationReturnIdParams, body: checkReturnRequest }), async (req, res) => {
      const out = await svc.checkReturn({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "pharmacy-return-checked", returnId: req.params.id, restocked: req.body.restocked, discarded: req.body.discarded }, "Ward return checked");
      res.json(out);
    });
}
