// The complaints API under /api/v1/quality/complaints (the exact list is the header of shared/src/contracts/complaints.js). No patient data in a URL or a log: ids are random UUIDs, searches are POSTs, and
// logs carry ids and codes only (never a text, a name or a UHID). The routes with a fixed word (search, counts, lookups) are mounted before /:id. A complaint outside the caller's scope is 404 on every route.
import express from "express";
import {
  closeRequest,
  complaintIdParams,
  complaintsSearchRequest,
  dueDateRequest,
  noteRequest,
  reassignRequest,
  recordRequest,
  replyRequest,
  withdrawRequest,
} from "@his/shared/contracts/complaints";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./complaints.service.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};
const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");

export function complaintsRoutes({ prisma, now }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  // The permission is the door; the SCOPE (complaints.scope.js) decides which complaints, and a complaint out of reach is a 404.
  const record = requirePermission("quality.complaint.record"); // a recorded complaint has no unit: a ward nurse holds it through a unit grant
  const manage = requirePermission("quality.complaint.manage", { hospitalWide: true });
  const step = (name, fn) => async (req, res) => {
    const out = await fn({ ...base(req, res), id: req.params.id, body: req.body });
    req.log.info({ action: name, complaintId: req.params.id }, "Complaint step");
    res.json(out);
  };
  return express
    .Router()
    .post("/complaints", record, validate({ body: recordRequest }), requireIdempotencyKey(svc.RECORD_SCOPE), async (req, res) => {
      const out = await svc.record({ ...base(req, res), idem: res.locals.idempotency, body: req.body });
      req.log.info({ action: "complaint-recorded", complaintId: out.complaint.id, replayed: out.replayed }, "Complaint recorded");
      replay(res, out);
      res.status(out.status).json({ complaint: out.complaint });
    })
    .post("/complaints/search", validate({ body: complaintsSearchRequest }), async (req, res) => {
      res.json(await svc.search({ ...base(req, res), body: req.body }));
    })
    .get("/complaints/counts", async (req, res) => {
      res.json(await svc.counts(base(req, res)));
    })
    .get("/complaints/lookups", async (req, res) => {
      res.json(await svc.lookups(base(req, res)));
    })
    .get("/complaints/:id", validate({ params: complaintIdParams }), async (req, res) => {
      res.json(await svc.getComplaint({ ...base(req, res), id: req.params.id }));
    })
    .post("/complaints/:id/reply", validate({ params: complaintIdParams, body: replyRequest }), step("complaint-replied", svc.reply))
    .post("/complaints/:id/close", validate({ params: complaintIdParams, body: closeRequest }), step("complaint-closed", svc.close))
    .post("/complaints/:id/reassign", manage, validate({ params: complaintIdParams, body: reassignRequest }), step("complaint-reassigned", svc.reassign))
    .post("/complaints/:id/due-date", manage, validate({ params: complaintIdParams, body: dueDateRequest }), step("complaint-due-date-changed", svc.changeDueDate))
    .post("/complaints/:id/withdraw", manage, validate({ params: complaintIdParams, body: withdrawRequest }), step("complaint-withdrawn", svc.withdraw))
    .post("/complaints/:id/notes", validate({ params: complaintIdParams, body: noteRequest }), requireIdempotencyKey(svc.NOTE_SCOPE), withPath(svc.NOTE_SCOPE), async (req, res) => {
      const out = await svc.addNote({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "complaint-note-added", complaintId: req.params.id, replayed: out.replayed }, "Complaint step");
      replay(res, out);
      res.status(out.status).json({ complaint: out.complaint });
    });
}
