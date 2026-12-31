// An admission's lab and imaging orders (slice 19, W3, W11). Paths under /api/v1/inpatient. No prices in or out; ids only in logs.
//   GET  /admissions/:id/orders        inpatient.chart.read    the items with their progress (logged as an access to the admission)
//   POST /admissions/:id/orders        inpatient.order.place   place orders (Idempotency-Key) -> 201 { admissionId, items }
//   POST /order-items/:id/cancel       inpatient.order.place   cancel an item with a reason -> 200 { admissionId, items }
import express from "express";
import { admissionIdParams, cancelInpatientOrderRequest, orderItemIdParams, placeInpatientOrdersRequest } from "@his/shared/contracts/ward-care";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf } from "../../internal/common.js";
import { CARE, requireChartRead } from "../../internal/ward-care.js";
import * as svc from "./ip-orders.service.js";

const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function ipOrdersRoutes({ prisma, now, opd }) {
  const read = requireChartRead();
  const place = requirePermission(CARE.ORDER);
  return express
    .Router()
    .get("/admissions/:id/orders", read, validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await svc.getOrders({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id }));
    })
    .post("/admissions/:id/orders", place, validate({ params: admissionIdParams, body: placeInpatientOrdersRequest }), requireIdempotencyKey(svc.PLACE_ORDERS_SCOPE), withPath(svc.PLACE_ORDERS_SCOPE), async (req, res) => {
      const out = await svc.placeOrders({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, caller: callerOf(req), id: req.params.id, body: req.body, now: now(), opd });
      req.log.info({ action: "ip-orders-placed", admissionId: req.params.id, items: req.body.items.length, replayed: out.replayed }, "Inpatient orders placed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json(out.orders);
    })
    .post("/order-items/:id/cancel", place, validate({ params: orderItemIdParams, body: cancelInpatientOrderRequest }), async (req, res) => {
      const out = await svc.cancelItem({ prisma, ctx: requestContext(req, res), caller: callerOf(req), itemId: req.params.id, body: req.body, opd });
      req.log.info({ action: "ip-order-cancelled", itemId: req.params.id }, "Inpatient order item cancelled");
      res.json(out);
    });
}
