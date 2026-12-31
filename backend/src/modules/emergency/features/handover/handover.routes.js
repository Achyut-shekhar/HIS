// POST /ed/cases/:id/handover   ed.handover.record (Idempotency-Key)
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { edCaseIdParams, handoverRequest } from "@his/shared/contracts/emergency";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { handOver, HANDOVER_SCOPE } from "./handover.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function handoverRoutes({ prisma, now }) {
  const record = requirePermission("ed.handover.record");
  return express
    .Router()
    .post("/cases/:id/handover", record, validate({ params: edCaseIdParams, body: handoverRequest }), requireIdempotencyKey(HANDOVER_SCOPE), withPathInFingerprint(HANDOVER_SCOPE), async (req, res) => {
      const at = now();
      const out = await handOver({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, encounterId: req.params.id, body: req.body, scope: res.locals.scope, now: at, today: hospitalDate(at), staffId: req.auth.staffId ?? null });
      req.log.info({ action: "ed-handed-over", encounterId: req.params.id, replayed: out.replayed }, "Emergency case handed over");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ case: out.case });
    });
}
