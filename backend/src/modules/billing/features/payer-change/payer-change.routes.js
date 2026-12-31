// The payer at admission and the payer change, under /api/v1/billing (shapes and exact paths in shared/src/contracts/packages.js):
//   GET  /payers                                  billing.payer.read                  the active price lists to choose as payer
//   POST /admissions/:admissionId/payer-change    billing.payer.change.propose (IK)   propose changing the payer before the first charge -> 201 ProposalAnswer
// Logged: ids and codes only.
import express from "express";
import { admissionIdParams, payerChangeRequest } from "@his/shared/contracts/packages";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { proposalAnswer } from "../../internal/proposal.js";
import * as repo from "./payer-change.repo.js";
import { PAYER_CHANGE_SCOPE, proposePayerChange } from "./payer-change.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { admissionId: req.params.admissionId, ...req.body }) });
  next();
};

export function payerChangeRoutes({ prisma, now, approvals }) {
  const read = requirePermission("billing.payer.read", { hospitalWide: true });
  const propose = requirePermission("billing.payer.change.propose", { hospitalWide: true });
  return express
    .Router()
    .get("/payers", read, async (_req, res) => {
      res.json({ payers: await repo.activePayers(prisma) });
    })
    .post("/admissions/:admissionId/payer-change", propose, validate({ params: admissionIdParams, body: payerChangeRequest }), requireIdempotencyKey(PAYER_CHANGE_SCOPE), withPathInFingerprint(PAYER_CHANGE_SCOPE), async (req, res) => {
      const out = await proposePayerChange({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, admissionId: req.params.admissionId, body: req.body });
      req.log?.info({ action: "payer-change-proposed", changeId: out.changeId, approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "payer change proposed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.setHeader("Location", `/api/v1/approvals/${out.approvalRequestId}`);
      res.status(out.status).json(await proposalAnswer({ prisma, approvals, auth: req.auth, approvalRequestId: out.approvalRequestId, now: now() }));
    });
}
