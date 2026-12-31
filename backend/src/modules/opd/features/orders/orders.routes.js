// OPD orders, order payments and the OPD bill (spec slice 5, section 4).
// Logged: ids, codes and the action, never names, notes or amounts.
//   GET  /opd/orderables?q=              opd.order.place   active tests and procedures, no prices
//   GET  /opd/visits/:id/orders          opd.order.read    the visit's orders; amounts only for billing users
//   GET  /opd/visits/:id/orders/recent?serviceIds=  opd.order.place  lab tests the patient had ordered in the last 7 days (the order form's duplicate warning; the visit's own doctor)
//   POST /opd/visits/:id/orders          opd.order.place   the visit's own doctor (Idempotency-Key)
//   POST /opd/order-items/:id/cancel     opd.order.place   an unpaid item of the doctor's own visit
//   GET  /opd/order-dues                 billing.payment.collect or billing.charge.read
//   POST /opd/visits/:id/order-payment   billing.payment.collect (Idempotency-Key)
//   GET  /opd/visits/:id/bill            billing.payment.collect or billing.charge.read
// opd.order.place is accepted for any scope (the visit's own doctor is the
// real gate: anyone else's visit is a 404); every other grant is hospital-wide.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import {
  cancelOrderItemRequest,
  orderablesQuery,
  orderDuesQuery,
  orderItemIdParams,
  orderPaymentRequest,
  placeOrdersRequest,
  visitIdParams,
} from "@his/shared/contracts/orders";
import { opdNoQuery } from "@his/shared/contracts/opd";
import { recentOrdersQuery } from "@his/shared/contracts/lab";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { seesAmounts } from "../../internal/visit-view.js";
import { cancelItem, getBill, getOrders, listOrderables, listOrderDues, ORDER_PAYMENT_SCOPE, payOrders, PLACE_ORDERS_SCOPE, placeOrders, recentLabOrders } from "./orders.service.js";

/** The route guard for "either of these hospital-wide permissions" (billing.payment.collect or billing.charge.read). */
const anyHospitalWide = (...codes) => {
  for (const code of codes) requirePermission(code); // an unknown code throws when the router is built
  return (req, res, next) => {
    if (!codes.some((code) => req.auth?.permissions?.get(code)?.all === true)) throw problems.forbidden();
    next();
  };
};

/** The visit a creating POST is about is in its path, so it joins the key's fingerprint (as visits.routes does). */
const withPathInFingerprint = (scope) => (req, res, next) => {
  const idem = res.locals.idempotency;
  res.locals.idempotency = Object.freeze({ ...idem, requestHash: fingerprint(scope, { visitId: req.params.id, ...req.body }) });
  next();
};

export function ordersRoutes({ prisma, now }) {
  const place = requirePermission("opd.order.place");
  const read = requirePermission("opd.order.read", { hospitalWide: true });
  const collect = requirePermission("billing.payment.collect", { hospitalWide: true });
  const seeMoney = anyHospitalWide("billing.payment.collect", "billing.charge.read");
  const today = () => hospitalDate(now());

  return express
    .Router()
    .get("/orderables", place, validate({ query: orderablesQuery }), async (req, res) => {
      res.json(await listOrderables(prisma, req.query.q));
    })
    .get("/visits/:id/orders", read, validate({ params: visitIdParams, query: opdNoQuery }), async (req, res) => {
      res.json(await getOrders({ prisma, ctx: requestContext(req, res), visitId: req.params.id, withAmount: seesAmounts(req.auth) }));
    })
    .get("/visits/:id/orders/recent", place, validate({ params: visitIdParams, query: recentOrdersQuery }), async (req, res) => {
      res.json(await recentLabOrders({ prisma, ctx: requestContext(req, res), visitId: req.params.id, staffId: req.auth.staffId, serviceIds: res.locals.query.serviceIds, today: today() }));
    })
    .post(
      "/visits/:id/orders",
      place,
      validate({ params: visitIdParams, body: placeOrdersRequest }),
      requireIdempotencyKey(PLACE_ORDERS_SCOPE),
      withPathInFingerprint(PLACE_ORDERS_SCOPE),
      async (req, res) => {
        const out = await placeOrders({
          prisma,
          ctx: requestContext(req, res),
          idem: res.locals.idempotency,
          visitId: req.params.id,
          staffId: req.auth.staffId,
          body: req.body,
          today: today(),
          withAmount: seesAmounts(req.auth),
        });
        req.log.info({ action: "opd-orders-placed", visitId: out.orders.visitId, items: out.orders.items.length, replayed: out.replayed }, "OPD orders placed");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json(out.orders);
      },
    )
    .post("/order-items/:id/cancel", place, validate({ params: orderItemIdParams, body: cancelOrderItemRequest }), async (req, res) => {
      const orders = await cancelItem({
        prisma,
        ctx: requestContext(req, res),
        itemId: req.params.id,
        staffId: req.auth.staffId,
        body: req.body,
        withAmount: seesAmounts(req.auth),
      });
      req.log.info({ action: "opd-order-item-cancelled", visitId: orders.visitId, itemId: req.params.id }, "OPD order item cancelled");
      res.json(orders);
    })
    .get("/order-dues", seeMoney, validate({ query: orderDuesQuery }), async (req, res) => {
      res.json(await listOrderDues(prisma, { cursor: req.query.cursor }));
    })
    .post(
      "/visits/:id/order-payment",
      collect,
      validate({ params: visitIdParams, body: orderPaymentRequest }),
      requireIdempotencyKey(ORDER_PAYMENT_SCOPE),
      withPathInFingerprint(ORDER_PAYMENT_SCOPE),
      async (req, res) => {
        const out = await payOrders({
          prisma,
          ctx: requestContext(req, res),
          idem: res.locals.idempotency,
          visitId: req.params.id,
          body: req.body,
          today: today(),
        });
        req.log.info({ action: "opd-orders-paid", visitId: out.receipt.visit.id, receiptId: out.receipt.id, mode: out.receipt.mode, replayed: out.replayed }, "OPD orders paid");
        res.setHeader("Location", `/api/v1/billing/receipts/${out.receipt.id}`);
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ receipt: out.receipt });
      },
    )
    .get("/visits/:id/bill", seeMoney, validate({ params: visitIdParams, query: opdNoQuery }), async (req, res) => {
      res.json(await getBill({ prisma, ctx: requestContext(req, res), visitId: req.params.id, today: today() }));
    });
}
