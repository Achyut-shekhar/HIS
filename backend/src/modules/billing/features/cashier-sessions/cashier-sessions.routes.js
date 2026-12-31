// The cashier's own session (billing.payment.collect, hospital-wide):
//   GET  /billing/cashier-sessions/current     my OPEN session, or { session: null }
//   POST /billing/cashier-sessions             open one (Idempotency-Key); 409 session_open
//   POST /billing/cashier-sessions/:id/close   close my own (version); another's is a 404
// Logged: ids and the action only, never amounts or the counter name.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { cashierSessionIdParams, closeCashierSessionRequest, noQuery, openCashierSessionRequest } from "@his/shared/contracts/billing";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { closeSession, currentSession, OPEN_SESSION_SCOPE, openSession } from "./cashier-sessions.service.js";

export function cashierSessionsRoutes({ prisma, now }) {
  const collect = requirePermission("billing.payment.collect", { hospitalWide: true });
  return express
    .Router()
    .get("/cashier-sessions/current", collect, validate({ query: noQuery }), async (req, res) => {
      res.json(await currentSession(prisma, req.auth.userId));
    })
    .post("/cashier-sessions", collect, validate({ body: openCashierSessionRequest }), requireIdempotencyKey(OPEN_SESSION_SCOPE), async (req, res) => {
      const out = await openSession({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body, today: hospitalDate(now()) });
      req.log.info({ action: "cashier-session-opened", sessionId: out.session.id, replayed: out.replayed }, "cashier session opened");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ session: out.session });
    })
    .post("/cashier-sessions/:id/close", collect, validate({ params: cashierSessionIdParams, body: closeCashierSessionRequest }), async (req, res) => {
      const session = await closeSession({ prisma, ctx: requestContext(req, res), sessionId: req.params.id, body: req.body });
      req.log.info({ action: "cashier-session-closed", sessionId: session.id }, "cashier session closed");
      res.json({ session });
    });
}
