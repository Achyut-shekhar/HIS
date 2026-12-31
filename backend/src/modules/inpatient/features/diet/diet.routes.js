// Diet orders and the kitchen list (slice 21, Inpatient care 7). Paths under /api/v1/inpatient; ids are random UUIDs, the logs carry ids and codes only.
//   GET  /admissions/:id/diet                diet.order (in scope), chart.read, or the records department's read of an ended stay   the diet page: banner, allergies, current order, history
//   POST /admissions/:id/diet-orders         diet.order (in scope)  order or change the diet (Idempotency-Key); the new order is on the kitchen list at once
//   GET  /diet-orders?unitId=&flag=          diet.order hospital-wide (the dietician)   every patient in a bed with the diet and the flags
//   GET  /kitchen-list?date=&meal=           kitchen.list hospital-wide   the list for a meal (no ACCESS event: initials and diet only)
//   POST /kitchen-list/seen                  kitchen.list hospital-wide   Mark changes seen { seenUpTo } (Idempotency-Key)
import express from "express";
import { admissionIdParams, dietListQuery, dietOrderRequest, kitchenListQuery, markChangesSeenRequest } from "@his/shared/contracts/handover-diet";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import * as diet from "./diet.service.js";

/** A creating POST on a path id: the id is part of what the key stands for. */
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { ...req.params, ...req.body }) });
  next();
};

export function dietRoutes({ prisma, now }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
  return express
    .Router()
    .get("/admissions/:id/diet", requireAnyPermission(diet.DIET, "inpatient.chart.read", "records.chart.read"), validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await diet.getDiet({ ...base(req, res), id: req.params.id }));
    })
    .post("/admissions/:id/diet-orders", requirePermission(diet.DIET), validate({ params: admissionIdParams, body: dietOrderRequest }), requireIdempotencyKey(diet.ORDER_SCOPE), withPath(diet.ORDER_SCOPE), async (req, res) => {
      const out = await diet.orderDiet({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "diet-ordered", admissionId: req.params.id, orderId: out.order.id, replayed: out.replayed }, "Diet ordered");
      replay(res, out);
      res.status(out.status).json({ order: out.order, replaced: out.replaced });
    })
    .get("/diet-orders", requirePermission(diet.DIET, { hospitalWide: true }), validate({ query: dietListQuery }), async (req, res) => {
      res.json(await diet.dietList({ ...base(req, res), query: res.locals.query }));
    })
    .get("/kitchen-list", requirePermission(diet.KITCHEN, { hospitalWide: true }), validate({ query: kitchenListQuery }), async (req, res) => {
      res.json(await diet.kitchenList({ ...base(req, res), query: res.locals.query }));
    })
    .post("/kitchen-list/seen", requirePermission(diet.KITCHEN, { hospitalWide: true }), validate({ body: markChangesSeenRequest }), requireIdempotencyKey(diet.SEEN_SCOPE), withPath(diet.SEEN_SCOPE), async (req, res) => {
      const out = await diet.markSeen({ ...base(req, res), idem: res.locals.idempotency, caller: callerOf(req), body: req.body });
      req.log.info({ action: "kitchen-changes-seen", replayed: out.replayed }, "Kitchen marked changes seen");
      replay(res, out);
      res.status(out.status).json({ seenAt: out.seenAt, seenUpTo: out.seenUpTo, seenBy: out.seenBy });
    });
}
