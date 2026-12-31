// Round notes and the chart's allergy review (slice 19, W2, W11). Paths under /api/v1/inpatient. No patient data in a URL or a log.
//   GET  /admissions/:id/rounds?cursor=     inpatient.chart.read    notes newest first (logged as an access to the admission)
//   POST /admissions/:id/rounds             inpatient.round.write   write and sign a note (Idempotency-Key) -> 201 { note }
//   POST /round-notes/:id/amend             inpatient.round.write   the author amends it, with a reason -> 200 { note }
//   POST /admissions/:id/allergy-review     round.write or order.place  { listDigest } (Idempotency-Key) -> 201 { review }
import express from "express";
import { admissionIdParams, amendRoundNoteRequest, roundNoteIdParams, roundsQuery, writeRoundNoteRequest } from "@his/shared/contracts/ward-care";
import { allergyReviewRequest } from "@his/shared/contracts/clinical";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import { CARE, requireChartRead } from "../../internal/ward-care.js";
import * as svc from "./rounds.service.js";

/** A creating POST on an admission: the admission's id is part of what the key stands for. */
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function roundsRoutes({ prisma, opd }) {
  const read = requireChartRead();
  const write = requirePermission(CARE.ROUND);
  const reviewer = requireAnyPermission(CARE.ROUND, CARE.ORDER);
  return express
    .Router()
    .get("/admissions/:id/rounds", read, validate({ params: admissionIdParams, query: roundsQuery }), async (req, res) => {
      res.json(await svc.listRounds({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, cursor: res.locals.query.cursor }));
    })
    .post("/admissions/:id/rounds", write, validate({ params: admissionIdParams, body: writeRoundNoteRequest }), requireIdempotencyKey(svc.ROUND_SCOPE), withPath(svc.ROUND_SCOPE), async (req, res) => {
      const out = await svc.writeRound({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, caller: callerOf(req), id: req.params.id, body: req.body, opd });
      req.log.info({ action: "round-note-signed", admissionId: req.params.id, noteId: out.note.id, replayed: out.replayed }, "Round note signed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ note: out.note });
    })
    .post("/round-notes/:id/amend", write, validate({ params: roundNoteIdParams, body: amendRoundNoteRequest }), async (req, res) => {
      const out = await svc.amendRound({ prisma, ctx: requestContext(req, res), caller: callerOf(req), noteId: req.params.id, body: req.body });
      req.log.info({ action: "round-note-amended", noteId: req.params.id }, "Round note amended");
      res.json(out);
    })
    .post("/admissions/:id/allergy-review", reviewer, validate({ params: admissionIdParams, body: allergyReviewRequest }), requireIdempotencyKey(svc.ALLERGY_REVIEW_SCOPE), withPath(svc.ALLERGY_REVIEW_SCOPE), async (req, res) => {
      const out = await svc.reviewAllergies({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, caller: callerOf(req), id: req.params.id, body: req.body, opd });
      req.log.info({ action: "ip-allergies-reviewed", admissionId: req.params.id, replayed: out.replayed }, "Allergy list reviewed on an admission");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ review: out.review });
    });
}
