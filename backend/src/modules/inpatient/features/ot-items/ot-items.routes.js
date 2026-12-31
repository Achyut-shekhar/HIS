// The OT items' routes (slice 22, O7), under /api/v1/ot (the shared contract header, shared/src/contracts/ot.js, lists them with their shapes):
// the OT store's items, recording and cancelling a line of a case, and the implant register. No price is ever in a request or an answer.
import express from "express";
import { cancelItemUseRequest, caseIdParams, implantRegisterRequest, itemUseParams, recordItemUseRequest, storeItemSearchRequest } from "@his/shared/contracts/ot";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import { OT } from "../../internal/ot-view.js";
import * as items from "./ot-items.service.js";

/** A creating POST on a path id: the id is part of what the key stands for. */
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { ...req.params, ...req.body }) });
  next();
};

export function otItemRoutes({ prisma, now }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  return express
    .Router()
    .post("/store-items/search", requirePermission(OT.CASE), validate({ body: storeItemSearchRequest }), async (req, res) => {
      res.json(await items.searchStoreItems({ prisma, caller: callerOf(req), body: req.body, now: now() }));
    })
    .post("/cases/:id/items", requirePermission(OT.CASE), validate({ params: caseIdParams, body: recordItemUseRequest }), requireIdempotencyKey(items.ITEM_USE_SCOPE), withPath(items.ITEM_USE_SCOPE), async (req, res) => {
      const out = await items.recordItem({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "ot-item-used", caseId: req.params.id, itemUseId: out.item.id, replayed: out.replayed }, "OT item recorded");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ item: out.item, case: out.case });
    })
    .post("/cases/:id/items/:itemUseId/cancel", requirePermission(OT.CASE), validate({ params: itemUseParams, body: cancelItemUseRequest }), async (req, res) => {
      const out = await items.cancelItem({ ...base(req, res), id: req.params.id, itemUseId: req.params.itemUseId, body: req.body });
      req.log.info({ action: "ot-item-cancelled", caseId: req.params.id, itemUseId: req.params.itemUseId }, "OT item cancelled");
      res.json(out);
    })
    .post("/implants/search", requireAnyPermission(OT.SCHEDULE, items.REGISTER_PHARMACY_PERMISSION), validate({ body: implantRegisterRequest }), async (req, res) => {
      res.json(await items.implantRegister({ prisma, caller: callerOf(req), body: req.body, now: now() }));
    });
}
