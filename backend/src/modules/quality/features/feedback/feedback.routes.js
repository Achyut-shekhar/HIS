// The staff side of feedback under /api/v1/quality/feedback (the exact list is the header of shared/src/contracts/feedback.js): the slip, the paper form and the state of a visit or stay.
// No patient data in a URL or a log, and never the token or the slip's address: a log line carries ids and codes only. A creating POST takes an Idempotency-Key.
import express from "express";
import { linkRequest, paperRequest, sourceRequest } from "@his/shared/contracts/feedback";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./feedback.service.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });
const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");

export function feedbackRoutes({ prisma, now, config }) {
  // The permission is hospital-wide or per unit: the service narrows a stay to the unit of its last bed, and an OPD visit needs it hospital-wide.
  const slip = requirePermission(svc.SLIP_PERMISSION);
  return express
    .Router()
    .post("/feedback/links", slip, validate({ body: linkRequest }), requireIdempotencyKey(svc.LINK_SCOPE), async (req, res) => {
      const out = await svc.makeLink({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, body: req.body, config });
      req.log.info({ action: "feedback-link-made", linkId: out.link.linkId, replayed: out.replayed }, "Feedback slip made");
      replay(res, out);
      res.status(out.status).json(out.link);
    })
    .post("/feedback/paper", slip, validate({ body: paperRequest }), requireIdempotencyKey(svc.PAPER_SCOPE), async (req, res) => {
      const out = await svc.enterPaper({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, body: req.body, now: now() });
      req.log.info({ action: "feedback-paper-entered", responseId: out.paper.responseId, replayed: out.replayed }, "Paper feedback entered");
      replay(res, out);
      res.status(out.status).json(out.paper);
    })
    .post("/feedback/sources/status", slip, validate({ body: sourceRequest }), async (req, res) => {
      res.json(await svc.sourceStatus({ prisma, caller: callerOf(req), body: req.body }));
    });
}
