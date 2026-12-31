// Discounts, under /api/v1/billing (spec slice 10, section 4; shapes in shared/src/contracts/billing.js):
//   POST /discounts                  billing.discount.propose + read   propose (Idempotency-Key)
//   POST /discounts/:id/withdraw     billing.discount.propose          the proposer withdraws a pending one
//   POST /discounts/search           billing.discount.read             the discount report (POST: patient names in the rows)
//   GET  /discount-reasons           any discount permission           the reasons to choose from
// Approving or rejecting is the approvals engine's (POST /approvals/:id/approve). Logged: ids and the action only.
import express from "express";
import {
  discountIdParams,
  discountSearchRequest,
  noQuery,
  proposeDiscountRequest,
  withdrawProposalRequest,
} from "@his/shared/contracts/billing";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { anyHospitalWide } from "../../internal/any-permission.js";
import { DISCOUNT_SCOPE, discountReasons, proposeDiscount, searchDiscounts, withdrawDiscount } from "./discounts.service.js";

export function discountsRoutes({ prisma, now, approvals, auth }) {
  const propose = requirePermission("billing.discount.propose", { hospitalWide: true });
  const read = requirePermission("billing.discount.read", { hospitalWide: true });
  const anyDiscount = anyHospitalWide("billing.discount.propose", "billing.discount.read", "billing.discount.approve");
  return express
    .Router()
    .post("/discounts/search", read, validate({ body: discountSearchRequest }), async (req, res) => {
      res.json(await searchDiscounts({ prisma, body: req.body, userId: req.auth.userId }));
    })
    .post("/discounts", propose, read, validate({ body: proposeDiscountRequest }), requireIdempotencyKey(DISCOUNT_SCOPE), async (req, res) => {
      const out = await proposeDiscount({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        approvals,
        actor: actorFromAuth(req.auth),
        body: req.body,
        today: hospitalDate(now()),
      });
      req.log?.info({ action: "discount-proposed", discountId: out.discount.id, approvalRequestId: out.approvalRequest?.id, replayed: out.replayed }, "discount proposed");
      if (out.approvalRequest) res.setHeader("Location", `/api/v1/approvals/${out.approvalRequest.id}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ discount: out.discount, approvalRequest: out.approvalRequest });
    })
    .post("/discounts/:id/withdraw", propose, validate({ params: discountIdParams, body: withdrawProposalRequest }), async (req, res) => {
      const out = await withdrawDiscount({
        prisma,
        approvals,
        auth,
        actor: actorFromAuth(req.auth),
        id: req.params.id,
        body: req.body,
        now: now(),
        ip: req.ip,
        requestId: res.locals.requestId ?? null,
      });
      req.log?.info({ action: "discount-withdrawn", discountId: out.discount.id }, "discount withdrawn");
      res.json(out);
    })
    .get("/discount-reasons", anyDiscount, validate({ query: noQuery }), async (req, res) => {
      res.json(await discountReasons(prisma));
    });
}
