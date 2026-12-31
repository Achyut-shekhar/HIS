// Inpatient concessions, under /api/v1/billing (shapes and exact paths in shared/src/contracts/billing-controls.js):
//   GET  /admissions/:admissionId/concessions    billing.concession.read      the concessions and what the patient owes now
//   POST /admissions/:admissionId/concessions    billing.concession.propose   (IK) propose a concession -> 201 { concession, approvalRequest }
//   POST /concessions/:id/withdraw               billing.concession.propose   the proposer takes back a pending one
// Approving or rejecting is the approvals engine's (POST /approvals/:id/approve). Logged: ids and the action only.
import express from "express";
import { admissionIdParams, concessionIdParams, proposeConcessionRequest, withdrawProposalRequest } from "@his/shared/contracts/billing-controls";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requireRecentAuth } from "#platform/auth/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { CONCESSION_SCOPE, concessionsOf, proposeConcession, viewOf, withdrawConcession } from "./concessions.service.js";
import * as repo from "./concessions.repo.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { admissionId: req.params.admissionId, ...req.body }) });
  next();
};

export function concessionsRoutes({ prisma, now, approvals, auth }) {
  const read = requirePermission("billing.concession.read", { hospitalWide: true });
  const propose = requirePermission("billing.concession.propose", { hospitalWide: true });
  return express
    .Router()
    .get("/admissions/:admissionId/concessions", read, validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await concessionsOf({ prisma, caller: req.auth, admissionId: req.params.admissionId }));
    })
    .post("/admissions/:admissionId/concessions", propose, validate({ params: admissionIdParams, body: proposeConcessionRequest }), requireRecentAuth(), requireIdempotencyKey(CONCESSION_SCOPE), withPathInFingerprint(CONCESSION_SCOPE), async (req, res) => {
      const out = await proposeConcession({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, admissionId: req.params.admissionId, body: req.body });
      req.log?.info({ action: "concession-proposed", concessionId: out.concessionId, approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "concession proposed");
      const row = await repo.findRow(prisma, out.concessionId);
      const approvalRequest = await approvals.getSummary(prisma, actorFromAuth(req.auth), out.approvalRequestId, { today: hospitalDate(now()) });
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.setHeader("Location", `/api/v1/approvals/${out.approvalRequestId}`);
      res.status(out.status).json({ concession: await viewOf(prisma, row, { userId: req.auth.userId, approvedBefore: await repo.approvedSum(prisma, row.admissionId) }), approvalRequest });
    })
    .post("/concessions/:id/withdraw", propose, validate({ params: concessionIdParams, body: withdrawProposalRequest }), async (req, res) => {
      const out = await withdrawConcession({ prisma, approvals, auth, actor: actorFromAuth(req.auth), id: req.params.id, body: req.body, now: now(), ip: req.ip, requestId: res.locals.requestId ?? null });
      req.log?.info({ action: "concession-withdrawn", concessionId: out.concession.id }, "concession withdrawn");
      res.json(out);
    });
}
