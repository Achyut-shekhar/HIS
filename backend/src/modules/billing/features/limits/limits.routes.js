// Approval limits, under /api/v1/billing (shapes and exact paths in shared/src/contracts/billing-controls.js):
//   GET  /approval-limits            billing.approval_limit.read             the limit of each role and scope, with any change waiting
//   POST /approval-limit-changes     billing.approval_limit.change.propose   (IK) propose a change -> 201 { approvalRequest }
// Approving is the approvals engine's (the medical superintendent). Logged: ids and the action only.
import express from "express";
import { proposeLimitChangeRequest } from "@his/shared/contracts/billing-controls";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requireRecentAuth } from "#platform/auth/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { LIMIT_CHANGE_SCOPE, approvalLimits, proposeLimitChange } from "./limits.service.js";

export function limitsRoutes({ prisma, now, approvals }) {
  const read = requirePermission("billing.approval_limit.read", { hospitalWide: true });
  const propose = requirePermission("billing.approval_limit.change.propose", { hospitalWide: true });
  return express
    .Router()
    .get("/approval-limits", read, async (req, res) => {
      res.json(await approvalLimits({ prisma, caller: req.auth }));
    })
    .post("/approval-limit-changes", propose, validate({ body: proposeLimitChangeRequest }), requireRecentAuth(), requireIdempotencyKey(LIMIT_CHANGE_SCOPE), async (req, res) => {
      const out = await proposeLimitChange({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, body: req.body });
      req.log?.info({ action: "limit-change-proposed", changeId: out.changeId, approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "approval limit change proposed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.setHeader("Location", `/api/v1/approvals/${out.approvalRequestId}`);
      res.status(out.status).json({ approvalRequest: await approvals.getSummary(prisma, actorFromAuth(req.auth), out.approvalRequestId, { today: hospitalDate(now()) }) });
    });
}
