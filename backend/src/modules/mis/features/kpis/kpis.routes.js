// The KPI dictionary routes under /api/v1/mis (the exact list is the header of shared/src/contracts/mis.js).
import express from "express";
import { kpiCodeParams, proposeKpiRequest } from "@his/shared/contracts/mis";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./kpis.service.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });

export function kpisRoutes({ prisma, approvals }) {
  const read = requirePermission("mis.kpi.read", { hospitalWide: true });
  const propose = requirePermission("mis.kpi.propose", { hospitalWide: true });
  // The path's code is part of what the key stands for.
  const withCode = (req, res, next) => {
    res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(svc.PROPOSE_SCOPE, { code: req.params.code, ...req.body }) });
    next();
  };
  return express
    .Router()
    .get("/kpis", read, async (req, res) => {
      res.json(await svc.listKpis({ prisma, caller: callerOf(req) }));
    })
    .get("/kpis/:code/versions", read, validate({ params: kpiCodeParams }), async (req, res) => {
      res.json(await svc.versionsOf({ prisma, code: req.params.code }));
    })
    .post("/kpis/:code/proposals", propose, validate({ params: kpiCodeParams, body: proposeKpiRequest }), requireIdempotencyKey(svc.PROPOSE_SCOPE), withCode, async (req, res) => {
      const out = await svc.propose({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, approvals, code: req.params.code, body: req.body });
      req.log.info({ action: "kpi-proposed", kpi: req.params.code, replayed: out.replayed }, "KPI definition proposed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json(out.answer);
    });
}
