// /api/v1/opd consultation routes (Phase 1 slice 4, C5/C6/C7/C9).
import express from "express";
import {
  allergyReviewRequest,
  amendNoteRequest,
  diagnosisSearchQuery,
  noteDraftRequest,
  signNoteRequest,
  visitIdParams,
} from "@his/shared/contracts/clinical";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { ALLERGY_REVIEW_SCOPE, amendNote, getNote, listDiagnosisCodes, reviewAllergies, saveDraft, signNote } from "./consultation.service.js";

export function consultationRoutes({ prisma }) {
  const router = express.Router();

  router.get(
    "/diagnosis-codes",
    requirePermission("opd.consult.note"),
    validate({ query: diagnosisSearchQuery }),
    async (req, res) => {
      res.json(await listDiagnosisCodes(prisma, req.query.q));
    },
  );

  router.post(
    "/visits/:id/allergy-review",
    requirePermission("opd.consult.note"),
    validate({ params: visitIdParams, body: allergyReviewRequest }),
    requireIdempotencyKey(ALLERGY_REVIEW_SCOPE),
    async (req, res) => {
      const out = await reviewAllergies({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        visitId: req.params.id,
        staffId: req.auth.staffId,
        body: req.body,
      });
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ review: out.review });
    },
  );

  router.get(
    "/visits/:id/note",
    requirePermission("opd.note.read", { hospitalWide: true }),
    validate({ params: visitIdParams }),
    async (req, res) => {
      res.json(await getNote({ prisma, ctx: requestContext(req, res), visitId: req.params.id, staffId: req.auth.staffId }));
    },
  );

  router.put(
    "/visits/:id/note/draft",
    requirePermission("opd.consult.note"),
    validate({ params: visitIdParams, body: noteDraftRequest }),
    async (req, res) => {
      res.json(await saveDraft({ prisma, ctx: requestContext(req, res), visitId: req.params.id, staffId: req.auth.staffId, body: req.body }));
    },
  );

  router.post(
    "/visits/:id/note/sign",
    requirePermission("opd.consult.note"),
    validate({ params: visitIdParams, body: signNoteRequest }),
    async (req, res) => {
      res.json(await signNote({ prisma, ctx: requestContext(req, res), visitId: req.params.id, staffId: req.auth.staffId, body: req.body }));
    },
  );

  router.post(
    "/visits/:id/note/amend",
    requirePermission("opd.consult.note"),
    validate({ params: visitIdParams, body: amendNoteRequest }),
    async (req, res) => {
      res.json(await amendNote({ prisma, ctx: requestContext(req, res), visitId: req.params.id, staffId: req.auth.staffId, body: req.body }));
    },
  );

  return router;
}
