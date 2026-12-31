// POST /ed/cases/:id/disposition   ed.disposition.record (Idempotency-Key)
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { dispositionRequest, edCaseIdParams } from "@his/shared/contracts/emergency";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { DISPOSITION_SCOPE, recordDisposition } from "./disposition.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function dispositionRoutes({ prisma, now }) {
  const record = requirePermission("ed.disposition.record");
  return express
    .Router()
    .post("/cases/:id/disposition", record, validate({ params: edCaseIdParams, body: dispositionRequest }), requireIdempotencyKey(DISPOSITION_SCOPE), withPathInFingerprint(DISPOSITION_SCOPE), async (req, res) => {
      const at = now();
      const out = await recordDisposition({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, encounterId: req.params.id, body: req.body, scope: res.locals.scope, now: at, today: hospitalDate(at), staffId: req.auth.staffId ?? null });
      req.log.info({ action: "ed-disposed", encounterId: req.params.id, kind: req.body.kind, replayed: out.replayed }, "Emergency case disposed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ case: out.case });
    });
}
