// Breakdowns and the downtime report under /facilities (the paths and shapes are the header of shared/src/contracts/facilities.js).
//   POST /assets/:id/breakdowns (IK)  POST /breakdowns/search  GET /breakdowns/:id  PATCH /breakdowns/:id  POST /breakdowns/:id/back-in-service  GET /downtime/report?month=&kind=
import express from "express";
import { assetIdParams, backInServiceRequest, breakdownIdParams, breakdownsSearchRequest, downtimeReportQuery, logBreakdownRequest, updateBreakdownRequest } from "@his/shared/contracts/facilities";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { loadCaller } from "../../internal/facilities-common.js";
import * as svc from "./breakdowns.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function breakdownsRoutes({ prisma, now }) {
  const read = requirePermission("facilities.asset.read");
  const record = requirePermission("facilities.maintenance.record");
  const caller = async (req, res, next) => {
    res.locals.caller = await loadCaller(prisma, req);
    next();
  };
  return express
    .Router()
    .post("/assets/:id/breakdowns", record, validate({ params: assetIdParams, body: logBreakdownRequest }), requireIdempotencyKey(svc.BREAKDOWN_SCOPE), withPathInFingerprint(svc.BREAKDOWN_SCOPE), caller, async (req, res) => {
      const out = await svc.logBreakdown({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, idem: res.locals.idempotency, assetId: req.params.id, body: req.body, now });
      req.log.info({ action: "facilities-breakdown-logged", assetId: req.params.id, breakdownId: out.breakdown.id, replayed: out.replayed }, "Breakdown logged");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ breakdown: out.breakdown, asset: out.asset });
    })
    .post("/breakdowns/search", read, validate({ body: breakdownsSearchRequest }), caller, async (req, res) => {
      res.json(await svc.searchBreakdowns({ prisma, caller: res.locals.caller, body: req.body, now }));
    })
    .get("/downtime/report", read, validate({ query: downtimeReportQuery }), caller, async (req, res) => {
      res.json(await svc.downtimeReport({ prisma, caller: res.locals.caller, query: res.locals.query, now }));
    })
    .get("/breakdowns/:id", read, validate({ params: breakdownIdParams }), caller, async (req, res) => {
      res.json(await svc.getBreakdown({ prisma, caller: res.locals.caller, id: req.params.id, now }));
    })
    .patch("/breakdowns/:id", record, validate({ params: breakdownIdParams, body: updateBreakdownRequest }), caller, async (req, res) => {
      const out = await svc.updateBreakdown({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, id: req.params.id, body: req.body, now });
      req.log.info({ action: "facilities-breakdown-updated", breakdownId: req.params.id }, "Breakdown updated");
      res.json(out);
    })
    .post("/breakdowns/:id/back-in-service", record, validate({ params: breakdownIdParams, body: backInServiceRequest }), caller, async (req, res) => {
      const out = await svc.backInService({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, id: req.params.id, body: req.body, now });
      req.log.info({ action: "facilities-breakdown-repaired", breakdownId: req.params.id }, "Breakdown repaired, asset back in service");
      res.json(out);
    });
}
