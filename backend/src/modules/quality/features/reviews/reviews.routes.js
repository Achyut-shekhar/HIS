// The Reviews API under /api/v1/quality (the exact list is the header of shared/src/contracts/reviews.js). No patient data in a URL or a log.
import express from "express";
import {
  actionDoneRequest,
  actionsQuery,
  addendumRequest,
  closeReviewRequest,
  reviewActionIdParams,
  reviewIdParams,
  reviewsQuery,
  saveReviewDraftRequest,
} from "@his/shared/contracts/reviews";
import { staffNameQuery } from "@his/shared/contracts/common";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./reviews.service.js";
import { REVIEW_READ, REVIEW_WRITE } from "./reviews.scope.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function reviewsRoutes({ prisma, now }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  return express
    .Router()
    .get("/reviews", requirePermission(REVIEW_READ, { hospitalWide: true }), validate({ query: reviewsQuery }), async (req, res) => {
      res.json(await svc.listReviews({ ...base(req, res), query: res.locals.query }));
    })
    .get("/review-owners", requirePermission(REVIEW_WRITE, { hospitalWide: true }), validate({ query: staffNameQuery }), async (req, res) => {
      res.json({ staff: await svc.reviewOwners(prisma, res.locals.query.q ?? null) });
    })
    .get("/reviews/:id", requirePermission(REVIEW_READ, { hospitalWide: true }), validate({ params: reviewIdParams }), async (req, res) => {
      res.json(await svc.getReview({ ...base(req, res), id: req.params.id }));
    })
    .put("/reviews/:id/draft", requirePermission(REVIEW_WRITE, { hospitalWide: true }), validate({ params: reviewIdParams, body: saveReviewDraftRequest }), async (req, res) => {
      const out = await svc.saveDraft({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "review-draft-saved", reviewId: req.params.id }, "Review draft saved");
      res.json(out);
    })
    .post("/reviews/:id/close", requirePermission(REVIEW_WRITE, { hospitalWide: true }), validate({ params: reviewIdParams, body: closeReviewRequest }), async (req, res) => {
      const out = await svc.closeReview({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "review-closed", reviewId: req.params.id, closedLate: out.review.closedLate }, "Review closed");
      res.json(out);
    })
    .post("/reviews/:id/addendum", requirePermission(REVIEW_WRITE, { hospitalWide: true }), validate({ params: reviewIdParams, body: addendumRequest }), requireIdempotencyKey(svc.ADDENDUM_SCOPE), withPath(svc.ADDENDUM_SCOPE), async (req, res) => {
      const out = await svc.addAddendum({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "review-addendum", reviewId: req.params.id, replayed: out.replayed }, "Review addendum added");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ review: out.review });
    })
    .post("/review-actions/:id/done", validate({ params: reviewActionIdParams, body: actionDoneRequest }), async (req, res) => {
      const out = await svc.markDone({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "review-action-done", actionId: req.params.id }, "Review action done");
      res.json(out);
    })
    .get("/review-actions", requirePermission(REVIEW_READ, { hospitalWide: true }), validate({ query: actionsQuery }), async (req, res) => {
      res.json(await svc.listActions({ ...base(req, res), query: res.locals.query }));
    });
}
