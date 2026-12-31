// POST /ed/cases/:id/triage   ed.triage.record (Idempotency-Key)
// GET  /ed/triage-scale       ed.case.read
// Logged: ids and codes, never names.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { emptyRequest } from "@his/shared/contracts/common";
import { edCaseIdParams, triageRequest } from "@his/shared/contracts/emergency";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { triageScale } from "../cases/cases.service.js";
import { triage, TRIAGE_SCOPE } from "./triage.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function triageRoutes({ prisma, now }) {
  const record = requirePermission("ed.triage.record");
  const read = requirePermission("ed.case.read");
  return express
    .Router()
    .get("/triage-scale", read, validate({ query: emptyRequest }), async (req, res) => {
      res.json(await triageScale(prisma));
    })
    .post("/cases/:id/triage", record, validate({ params: edCaseIdParams, body: triageRequest }), requireIdempotencyKey(TRIAGE_SCOPE), withPathInFingerprint(TRIAGE_SCOPE), async (req, res) => {
      const at = now();
      const out = await triage({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, encounterId: req.params.id, body: req.body, scope: res.locals.scope, now: at, today: hospitalDate(at), staffId: req.auth.staffId ?? null });
      req.log.info({ action: "ed-triaged", encounterId: req.params.id, category: req.body.category, replayed: out.replayed }, "Emergency case triaged");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ case: out.case });
    });
}
