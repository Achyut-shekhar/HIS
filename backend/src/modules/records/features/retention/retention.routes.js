// Retention rules under /api/v1/records (paths in shared/src/contracts/records.js):
//   GET  /retention-rules               records.retention.read     the rules in force and their history
//   POST /retention-rules/proposals     records.retention.propose  propose a change (Idempotency-Key); the medical superintendent decides in Approvals
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { retentionProposalRequest } from "@his/shared/contracts/records";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./retention.service.js";

const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, req.body) });
  next();
};

export function retentionRoutes({ prisma, now, approvals }) {
  const hospitalWide = (code) => requirePermission(code, { hospitalWide: true });
  return express
    .Router()
    .get("/retention-rules", hospitalWide("records.retention.read"), async (req, res) => {
      res.json(await svc.listRules({ prisma, now: now() }));
    })
    .post("/retention-rules/proposals", hospitalWide("records.retention.propose"), validate({ body: retentionProposalRequest }), requireIdempotencyKey(svc.RETENTION_SCOPE), withPath(svc.RETENTION_SCOPE), async (req, res) => {
      const caller = { userId: req.auth.userId, staffId: req.auth.staffId ?? null };
      const out = await svc.proposeChange({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, caller, body: req.body, now: now(), approvals });
      req.log.info({ action: "retention-change-proposed", approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "Retention change proposed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      const approvalRequest = await approvals.getSummary(prisma, actorFromAuth(req.auth), out.approvalRequestId, { today: hospitalDate(now()) });
      res.status(out.status).json({ approvalRequest });
    });
}
