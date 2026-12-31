// Leave and shift swaps under /hr (slice 30, Hospital HR 5; the paths and shapes are the header of shared/src/contracts/workforce.js). The /me routes and the swap routes are
// self-service: they need a login linked to a staff record (403 no_staff_record) and act only on THAT record (the staff id comes from the session, never from the request; a swap or a
// leave of someone else is a 404). The approval of both is the approvals engine's (POST /approvals/:id/approve, /reject, /withdraw). No staff data in a URL; a leave's reason is not logged.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import {
  cancelLeaveRequest,
  coverOptionsRequest,
  declineSwapRequest,
  hrCoverOptionsRequest,
  leaveIdParams,
  leaveSearchRequest,
  proposeSwapRequest,
  recordLeaveRequest,
  requestLeaveRequest,
  swapActionRequest,
  swapIdParams,
  swapOptionsRequest,
} from "@his/shared/contracts/workforce";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as leave from "./leave.service.js";
import { callerOf, ownStaffId } from "./roster.service.js";
import { requireAnyPermission } from "./roster.routes.js";
import * as swap from "./swap.service.js";

export function leaveRoutes({ prisma, now, approvals }) {
  const record = requirePermission("hr.leave.record", { hospitalWide: true });
  const searchers = requireAnyPermission("hr.leave.record", "hr.leave.approve", "hr.roster.write");
  const cancellers = requireAnyPermission("hr.leave.record", "hr.roster.write");
  const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
  const summaryOf = (req, id) => approvals.getSummary(prisma, actorFromAuth(req.auth), id, { today: hospitalDate(now()) });
  return express
    .Router()
    // ---- Leave
    .get("/me/leave", async (req, res) => {
      res.json(await leave.myLeave({ prisma, caller: callerOf(req), now }));
    })
    .post("/me/leave", validate({ body: requestLeaveRequest }), requireIdempotencyKey(leave.LEAVE_REQUEST_SCOPE), async (req, res) => {
      const out = await leave.requestLeave({ prisma, ctx: requestContext(req, res), caller: callerOf(req), approvals, idem: res.locals.idempotency, body: req.body, now });
      replay(res, out);
      res.status(out.status).json({ leave: out.leave, approvalRequest: await summaryOf(req, out.leave.approvalRequestId) });
    })
    .post("/me/leave/cover-options", validate({ body: coverOptionsRequest }), async (req, res) => {
      res.json(await leave.coverOptions({ prisma, staffId: ownStaffId(callerOf(req)), body: req.body }));
    })
    .post("/leave", record, validate({ body: recordLeaveRequest }), requireIdempotencyKey(leave.LEAVE_RECORD_SCOPE), async (req, res) => {
      const out = await leave.recordLeave({ prisma, ctx: requestContext(req, res), caller: callerOf(req), approvals, idem: res.locals.idempotency, body: req.body, now });
      replay(res, out);
      res.status(out.status).json({ leave: out.leave, approvalRequest: await summaryOf(req, out.leave.approvalRequestId) });
    })
    .post("/leave/cover-options", record, validate({ body: hrCoverOptionsRequest }), async (req, res) => {
      res.json(await leave.coverOptions({ prisma, staffId: req.body.staffId, body: req.body }));
    })
    .post("/leave/search", searchers, validate({ body: leaveSearchRequest }), async (req, res) => {
      res.json(await leave.searchLeave({ prisma, caller: callerOf(req), body: req.body, now }));
    })
    .get("/leave/:id", validate({ params: leaveIdParams }), async (req, res) => {
      res.json(await leave.getLeave({ prisma, caller: callerOf(req), id: req.params.id, now }));
    })
    .post("/leave/:id/cancel", cancellers, validate({ params: leaveIdParams, body: cancelLeaveRequest }), async (req, res) => {
      res.json(await leave.cancelLeave({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, body: req.body, now }));
    })
    // ---- Swaps
    .get("/me/swaps", async (req, res) => {
      res.json(await swap.mySwaps({ prisma, caller: callerOf(req) }));
    })
    .post("/swaps/options", validate({ body: swapOptionsRequest }), async (req, res) => {
      res.json(await swap.swapOptions({ prisma, caller: callerOf(req), body: req.body, now }));
    })
    .post("/swaps", validate({ body: proposeSwapRequest }), requireIdempotencyKey(swap.SWAP_PROPOSE_SCOPE), async (req, res) => {
      const out = await swap.proposeSwap({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, body: req.body, now });
      replay(res, out);
      res.status(out.status).json({ swap: out.swap });
    })
    .post("/swaps/:id/agree", validate({ params: swapIdParams, body: swapActionRequest }), async (req, res) => {
      const out = await swap.agreeSwap({ prisma, ctx: requestContext(req, res), caller: callerOf(req), approvals, id: req.params.id, now });
      res.json({ swap: out.swap, approvalRequest: await summaryOf(req, out.swap.approvalRequestId) });
    })
    .post("/swaps/:id/decline", validate({ params: swapIdParams, body: declineSwapRequest }), async (req, res) => {
      res.json(await swap.declineSwap({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, body: req.body }));
    })
    .post("/swaps/:id/withdraw", validate({ params: swapIdParams, body: swapActionRequest }), async (req, res) => {
      res.json(await swap.withdrawSwap({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id }));
    });
}
