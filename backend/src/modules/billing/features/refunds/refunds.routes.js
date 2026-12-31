// Refunds, under /api/v1/billing (spec slice 10, section 4; shapes in shared/src/contracts/billing.js):
//   POST /refunds                    billing.refund.propose + read    propose (Idempotency-Key)
//   POST /refunds/:id/withdraw       billing.refund.propose           the proposer withdraws a pending one
//   GET  /refunds/to-pay             billing.refund.read              approved refunds waiting for the cashier
//   POST /refunds/:id/pay            billing.payment.collect          pay out of my open session (Idempotency-Key)
//   GET  /refunds/:id                billing.refund.read              the voucher (logged as an access)
//   POST /refunds/search             billing.refund.read              the refunds report (POST: patient names in the rows)
//   GET  /refund-reasons             any refund permission            the reasons to choose from
// Approving or rejecting is the approvals engine's (POST /approvals/:id/approve). Logged: ids, the mode and the action
// only, never an amount, a note or a reference.
import express from "express";
import { proposeRefundBody } from "@his/shared/contracts/billing-deposits";
import {
  noQuery,
  payRefundRequest,
  refundIdParams,
  refundsToPayQuery,
  refundSearchRequest,
  withdrawProposalRequest,
} from "@his/shared/contracts/billing";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { anyHospitalWide } from "../../internal/any-permission.js";
import { getRefund, payRefund, proposeRefund, REFUND_PAY_SCOPE, REFUND_SCOPE, refundReasons, refundsToPay, searchRefunds, withdrawRefund } from "./refunds.service.js";

/** The refund a pay is about is in its path, so it joins the key's fingerprint (as the visit payment does). */
const withPathInFingerprint = (scope) => (req, res, next) => {
  const idem = res.locals.idempotency;
  res.locals.idempotency = Object.freeze({ ...idem, requestHash: fingerprint(scope, { refundId: req.params.id, ...req.body }) });
  next();
};

export function refundsRoutes({ prisma, now, approvals, auth }) {
  const propose = requirePermission("billing.refund.propose", { hospitalWide: true });
  const read = requirePermission("billing.refund.read", { hospitalWide: true });
  const collect = requirePermission("billing.payment.collect", { hospitalWide: true });
  const anyRefund = anyHospitalWide("billing.refund.propose", "billing.refund.read", "billing.refund.approve");
  return express
    .Router()
    .post("/refunds/search", read, validate({ body: refundSearchRequest }), async (req, res) => {
      res.json(await searchRefunds({ prisma, body: req.body, userId: req.auth.userId }));
    })
    .get("/refunds/to-pay", read, validate({ query: refundsToPayQuery }), async (req, res) => {
      res.json(await refundsToPay({ prisma, cursor: res.locals.query.cursor, userId: req.auth.userId }));
    })
    .post("/refunds", propose, read, validate({ body: proposeRefundBody }), requireIdempotencyKey(REFUND_SCOPE), async (req, res) => {
      const out = await proposeRefund({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        approvals,
        actor: actorFromAuth(req.auth),
        body: req.body,
        today: hospitalDate(now()),
      });
      req.log?.info({ action: "refund-proposed", refundId: out.refund.id, approvalRequestId: out.approvalRequest?.id, replayed: out.replayed }, "refund proposed");
      if (out.approvalRequest) res.setHeader("Location", `/api/v1/approvals/${out.approvalRequest.id}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ refund: out.refund, approvalRequest: out.approvalRequest });
    })
    .post("/refunds/:id/withdraw", propose, validate({ params: refundIdParams, body: withdrawProposalRequest }), async (req, res) => {
      const out = await withdrawRefund({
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
      req.log?.info({ action: "refund-withdrawn", refundId: out.refund.id }, "refund withdrawn");
      res.json(out);
    })
    .post(
      "/refunds/:id/pay",
      collect,
      validate({ params: refundIdParams, body: payRefundRequest }),
      requireIdempotencyKey(REFUND_PAY_SCOPE),
      withPathInFingerprint(REFUND_PAY_SCOPE),
      async (req, res) => {
        const out = await payRefund({
          prisma,
          ctx: requestContext(req, res),
          idem: res.locals.idempotency,
          id: req.params.id,
          body: req.body,
          today: hospitalDate(now()),
        });
        req.log?.info({ action: "refund-paid", refundId: out.refund.id, mode: out.refund.mode, replayed: out.replayed }, "refund paid");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ refund: out.refund });
      },
    )
    .get("/refunds/:id", read, validate({ params: refundIdParams, query: noQuery }), async (req, res) => {
      res.json(await getRefund({ prisma, ctx: requestContext(req, res), id: req.params.id }));
    })
    .get("/refund-reasons", anyRefund, validate({ query: noQuery }), async (req, res) => {
      res.json(await refundReasons(prisma));
    });
}
