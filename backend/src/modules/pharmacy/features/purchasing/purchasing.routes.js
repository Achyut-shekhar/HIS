// Purchase orders and goods receipt against an order (slice 29, E4 and E5), under /api/v1/pharmacy. Exact paths and shapes: shared/src/contracts/stores.js (header).
// Logged: ids, numbers and the action; never a name, a note or a price.
//   GET  /purchase-orders?status=&vendorId=&cursor=   purchase.read          POST /purchase-orders (IK)   purchase.create
//   GET  /purchase-orders/:id                         purchase.read
//   POST /purchase-orders/:id/cancel                  purchase.create        POST /purchase-orders/:id/short-close   purchase.create or purchase.approve
//   GET  /purchase-orders/:id/receipts                purchase.read or receipt.create       POST /purchase-orders/:id/receipts (IK)   receipt.create
//   GET  /direct-receipts?from=&to=                   purchase.read
import express from "express";
import {
  directReceiptsQuery,
  orderActionRequest,
  orderIdParams,
  purchaseOrdersQuery,
  raisePurchaseOrderRequest,
  receiveAgainstOrderRequest,
} from "@his/shared/contracts/stores";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { cancelOrder, getOrder, listOrders, orderDetail, PURCHASE_ORDER_SCOPE, raiseOrder, shortCloseOrder } from "./orders.service.js";
import { directReceipts, ORDER_RECEIPT_SCOPE, receiptAnswer, receiptsOfOrder, receiveAgainstOrder } from "./receipts.service.js";
import * as repo from "./purchasing.repo.js";

/** Route guard: the caller holds at least one of the permissions hospital-wide. */
const requireAnyHospitalWide = (...codes) => (req, _res, next) => {
  if (!codes.some((c) => req.auth?.permissions?.get(c)?.all === true)) throw problems.forbidden();
  next();
};

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function purchasingRoutes({ prisma, now, approvals, auth }) {
  const today = () => hospitalDate(now());
  return express
    .Router()
    .get("/purchase-orders", requirePermission("pharmacy.purchase.read", { hospitalWide: true }), validate({ query: purchaseOrdersQuery }), async (req, res) => {
      res.json(await listOrders({ prisma, caller: req.auth, query: res.locals.query, now }));
    })
    .post(
      "/purchase-orders",
      requirePermission("pharmacy.purchase.create", { hospitalWide: true }),
      validate({ body: raisePurchaseOrderRequest }),
      requireIdempotencyKey(PURCHASE_ORDER_SCOPE),
      async (req, res) => {
        const ctx = requestContext(req, res);
        const out = await raiseOrder({ prisma, ctx, idem: res.locals.idempotency, approvals, body: req.body, today: today() });
        req.log?.info({ action: "pharmacy-purchase-order-raised", orderId: out.orderId, approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "Purchase order raised");
        const order = await orderDetail(prisma, await repo.orderById(prisma, out.orderId), { caller: req.auth, today: today() });
        const approvalRequest = await approvals.getSummary(prisma, actorFromAuth(req.auth), out.approvalRequestId, { today: today() });
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.setHeader("Location", `/api/v1/approvals/${out.approvalRequestId}`);
        res.status(out.status).json({ order, approvalRequest });
      },
    )
    .get("/purchase-orders/:id", requirePermission("pharmacy.purchase.read", { hospitalWide: true }), validate({ params: orderIdParams }), async (req, res) => {
      res.json(await getOrder({ prisma, caller: req.auth, id: req.params.id, now }));
    })
    .post(
      "/purchase-orders/:id/cancel",
      requirePermission("pharmacy.purchase.create", { hospitalWide: true }),
      validate({ params: orderIdParams, body: orderActionRequest }),
      async (req, res) => {
        const out = await cancelOrder({
          prisma,
          ctx: requestContext(req, res),
          approvals,
          auth,
          actor: actorFromAuth(req.auth),
          caller: req.auth,
          id: req.params.id,
          body: req.body,
          now,
          ip: req.ip,
          requestId: res.locals.requestId ?? null,
        });
        req.log?.info({ action: "pharmacy-purchase-order-cancelled", orderId: req.params.id }, "Purchase order cancelled");
        res.json(out);
      },
    )
    .post(
      "/purchase-orders/:id/short-close",
      requireAnyHospitalWide("pharmacy.purchase.create", "pharmacy.purchase.approve"),
      validate({ params: orderIdParams, body: orderActionRequest }),
      async (req, res) => {
        const out = await shortCloseOrder({ prisma, ctx: requestContext(req, res), caller: req.auth, id: req.params.id, body: req.body, now });
        req.log?.info({ action: "pharmacy-purchase-order-short-closed", orderId: req.params.id }, "Purchase order short-closed");
        res.json(out);
      },
    )
    .get("/purchase-orders/:id/receipts", requireAnyHospitalWide("pharmacy.purchase.read", "pharmacy.receipt.create"), validate({ params: orderIdParams }), async (req, res) => {
      res.json(await receiptsOfOrder({ prisma, id: req.params.id }));
    })
    .post(
      "/purchase-orders/:id/receipts",
      requirePermission("pharmacy.receipt.create", { hospitalWide: true }),
      validate({ params: orderIdParams, body: receiveAgainstOrderRequest }),
      requireIdempotencyKey(ORDER_RECEIPT_SCOPE),
      withPathInFingerprint(ORDER_RECEIPT_SCOPE),
      async (req, res) => {
        const out = await receiveAgainstOrder({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, orderId: req.params.id, body: req.body, today: today() });
        req.log?.info({ action: "pharmacy-goods-receipt-against-order", orderId: req.params.id, receiptId: out.receiptId, replayed: out.replayed }, "Goods received against an order");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json(await receiptAnswer({ prisma, caller: req.auth, orderId: req.params.id, receiptId: out.receiptId, now }));
      },
    )
    .get("/direct-receipts", requirePermission("pharmacy.purchase.read", { hospitalWide: true }), validate({ query: directReceiptsQuery }), async (_req, res) => {
      res.json(await directReceipts({ prisma, query: res.locals.query }));
    });
}
