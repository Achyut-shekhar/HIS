// Exits and clearance under /hr (slice 31, Hospital HR 8; paths and shapes are the header of shared/src/contracts/hr-lifecycle.js). Searches over people are POSTs. Recording an exit takes an
// Idempotency-Key and re-authentication within 5 minutes, as does End access now; the person an exit is about is refused (403 own_record) before either. The exit's note never leaves the
// service except to a holder of hr.exit.manage.
import express from "express";
import {
  changeLastWorkingDateRequest,
  clearItemRequest,
  clearanceItemParams,
  clearanceSearchRequest,
  endAccessRequest,
  exitIdParams,
  exitsSearchRequest,
  recordExitRequest,
  reopenItemRequest,
  staffIdParams,
  withdrawExitRequest,
} from "@his/shared/contracts/hr-lifecycle";
import { PROBLEM } from "@his/shared/problems";
import { requireRecentAuth } from "#platform/auth/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./exits.service.js";

/** Nobody records an exit about themselves: before the key and the re-authentication, so the refusal is always the plain one. */
const notYourOwn = (req, res, next) => {
  if (req.auth.staffId && req.auth.staffId === req.body.staffId) return next(problems.forbidden(PROBLEM.OWN_RECORD, "Nobody records their own exit"));
  return next();
};

export function exitsRoutes({ prisma, auth, now }) {
  const manage = requirePermission("hr.exit.manage", { hospitalWide: true });
  const read = requirePermission("hr.exit.read", { hospitalWide: true });
  const clear = requirePermission("hr.exit.clear", { hospitalWide: true });
  const fresh = requireRecentAuth();
  const caller = (req) => svc.callerOf(req);
  return express
    .Router()
    .post("/exits", manage, validate({ body: recordExitRequest }), notYourOwn, requireIdempotencyKey(svc.EXIT_RECORD_SCOPE), fresh, async (req, res) => {
      const out = await svc.recordExit({ prisma, auth, ctx: requestContext(req, res), idem: res.locals.idempotency, caller: caller(req), body: req.body, now });
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ exit: out.exit });
    })
    .post("/exits/search", read, validate({ body: exitsSearchRequest }), async (req, res) => {
      res.json(await svc.searchExits({ prisma, body: req.body, now }));
    })
    .get("/exits/:id", read, validate({ params: exitIdParams }), async (req, res) => {
      res.json(await svc.getExit({ prisma, caller: caller(req), id: req.params.id, now }));
    })
    .post("/exits/:id/last-working-date", manage, validate({ params: exitIdParams, body: changeLastWorkingDateRequest }), async (req, res) => {
      res.json(await svc.changeLastWorkingDate({ prisma, auth, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, body: req.body, now }));
    })
    .post("/exits/:id/withdraw", manage, validate({ params: exitIdParams, body: withdrawExitRequest }), async (req, res) => {
      res.json(await svc.withdrawExit({ prisma, auth, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, body: req.body, now }));
    })
    .post("/exits/:id/end-access", manage, validate({ params: exitIdParams, body: endAccessRequest }), fresh, async (req, res) => {
      res.json(await svc.endAccessNow({ prisma, auth, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, body: req.body, now }));
    })
    .post("/exits/:id/clearance/:itemId/clear", clear, validate({ params: clearanceItemParams, body: clearItemRequest }), async (req, res) => {
      res.json(await svc.clearItem({ prisma, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, itemId: req.params.itemId, body: req.body, now }));
    })
    .post("/exits/:id/clearance/:itemId/reopen", manage, validate({ params: clearanceItemParams, body: reopenItemRequest }), async (req, res) => {
      res.json(await svc.reopenItem({ prisma, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, itemId: req.params.itemId, body: req.body, now }));
    })
    .post("/clearance/search", clear, validate({ body: clearanceSearchRequest }), async (req, res) => {
      res.json(await svc.searchClearance({ prisma, caller: caller(req), body: req.body, now }));
    })
    .get("/staff/:id/exit", read, validate({ params: staffIdParams }), async (req, res) => {
      res.json(await svc.staffExit({ prisma, caller: caller(req), staffId: req.params.id, now }));
    });
}
