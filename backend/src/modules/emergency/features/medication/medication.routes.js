// POST /ed/cases/:id/medication   ed.medication.record (Idempotency-Key)
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { edCaseIdParams, medicationRequest } from "@his/shared/contracts/emergency";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { MEDICATION_SCOPE, recordMedication } from "./medication.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function medicationRoutes({ prisma, now }) {
  const record = requirePermission("ed.medication.record");
  return express
    .Router()
    .post("/cases/:id/medication", record, validate({ params: edCaseIdParams, body: medicationRequest }), requireIdempotencyKey(MEDICATION_SCOPE), withPathInFingerprint(MEDICATION_SCOPE), async (req, res) => {
      const at = now();
      const out = await recordMedication({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, encounterId: req.params.id, body: req.body, scope: res.locals.scope, now: at, today: hospitalDate(at), staffId: req.auth.staffId ?? null });
      req.log.info({ action: "ed-medication-charted", encounterId: req.params.id, outcome: req.body.outcome, replayed: out.replayed }, "Emergency medicine charted");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ case: out.case });
    });
}
