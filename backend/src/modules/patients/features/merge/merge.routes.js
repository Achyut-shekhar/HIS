// Patient merge routes (slice 15, spec PM9), under /api/v1/patients. Every grant is hospital-wide. Searches are POSTs and ids are random
// UUIDs: no patient data in a URL. Logged: the route and ids; never a name, a reason or a clash detail.
//   POST /patients/merge-preview          patients.merge.propose and patients.patient.read: the two records side by side with the clashes
//   POST /patients/merges                 same (Idempotency-Key): a pending approval request to merge
//   POST /patients/merges/search          patients.merge.read: the history, newest first
//   GET  /patients/merges/:id             patients.merge.read: one merge
//   POST /patients/merges/:id/reversal    patients.merge.propose (Idempotency-Key): a pending approval request to reverse a merge
// The decision itself is the platform's /approvals routes (kinds patients.merge and patients.unmerge: patients.merge.approve, a fresh login).
import express from "express";
import { emptyRequest } from "@his/shared/contracts/common";
import { mergeIdParams, mergePreviewRequest, mergeSearchRequest, proposeMergeRequest, proposeReversalRequest } from "@his/shared/contracts/patient-merge";
import { hospitalDate } from "@his/shared/dates";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { MERGE_SCOPE, UNMERGE_SCOPE, getMerge, previewMerge, proposeMerge, proposeReversal, searchMerges } from "./merge.service.js";

// The reversal's key covers the merge id too: a key reused on another merge is a conflict, never a replay of the first.
const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function mergeRoutes({ prisma, now, approvals }) {
  const propose = requirePermission("patients.merge.propose", { hospitalWide: true });
  const readPatient = requirePermission("patients.patient.read", { hospitalWide: true });
  const readMerges = requirePermission("patients.merge.read", { hospitalWide: true });
  const answer = (res, out, req, what) => {
    req.log?.info({ approvalRequestId: out.requestId, replayed: out.replayed }, what);
    res.setHeader("Location", `/api/v1/approvals/${out.requestId}`);
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json({ requestId: out.requestId, status: out.requestStatus });
  };
  return express
    .Router()
    .post("/merge-preview", propose, readPatient, validate({ body: mergePreviewRequest }), async (req, res) => {
      res.json(await previewMerge({ prisma, ctx: requestContext(req, res), body: req.body, today: hospitalDate(now()) }));
    })
    .post("/merges", propose, readPatient, validate({ body: proposeMergeRequest }), requireIdempotencyKey(MERGE_SCOPE), async (req, res) => {
      const out = await proposeMerge({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, body: req.body });
      answer(res, out, req, "patient merge proposed");
    })
    .post("/merges/search", readMerges, validate({ body: mergeSearchRequest }), async (req, res) => {
      res.json(await searchMerges({ prisma, body: req.body }));
    })
    .get("/merges/:id", readMerges, validate({ params: mergeIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getMerge({ prisma, id: req.params.id, canPropose: req.auth?.permissions?.get("patients.merge.propose")?.all === true }));
    })
    .post("/merges/:id/reversal", propose, readMerges, validate({ params: mergeIdParams, body: proposeReversalRequest }), requireIdempotencyKey(UNMERGE_SCOPE), withPathInFingerprint(UNMERGE_SCOPE), async (req, res) => {
      const out = await proposeReversal({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, mergeId: req.params.id, body: req.body });
      answer(res, out, req, "patient merge reversal proposed");
    });
}
