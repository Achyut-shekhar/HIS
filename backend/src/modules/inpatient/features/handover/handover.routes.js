// Nursing handover (slice 21, Inpatient care 6). Paths under /api/v1/inpatient; ids are random UUIDs, the logs carry ids and codes only.
//   GET  /wards/:unitId/handover                  handover.write (the unit) or handover.oversee   the unit's page: current and previous handover, flags, patients
//   PUT  /wards/:unitId/handover/notes/:admissionId  handover.write (the unit)   save a patient's note in the draft (creates the draft)
//   POST /wards/:unitId/handover/submit           handover.write (the unit)   hand over (Idempotency-Key)
//   POST /handovers/:id/accept                    handover.write (the unit)   accept a handed-over handover
//   POST /handover-notes/:id/addenda              handover.write (the unit) or oversee   add an addendum (Idempotency-Key)
//   POST /wards/:unitId/handover/close            handover.oversee            close with a reason (Idempotency-Key)
//   GET  /handovers/:id                           handover.write (the unit) or oversee   one handover with its notes
//   GET  /handovers?unitId=&flagged=true          handover.oversee            every unit's handovers of the last 3 days with their flags
//   GET  /admissions/:id/handover-notes           inpatient.chart.read        the chart section: this admission's notes of the last 3 days
import express from "express";
import {
  acceptHandoverRequest,
  admissionIdParams,
  closeHandoverRequest,
  handoverAddendumRequest,
  handoverIdParams,
  handoverNoteAdmissionParams,
  handoverNoteIdParams,
  handoversOversightQuery,
  saveHandoverNoteRequest,
  submitHandoverRequest,
  unitIdParams,
} from "@his/shared/contracts/handover-diet";
import { recordAccess } from "#platform/audit/access-log.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { withTx } from "#platform/db/tx.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import { CARE, careRowOr404, requireChartRead } from "../../internal/ward-care.js";
import * as handover from "./handover.service.js";

/** A creating POST on a path id: the id is part of what the key stands for. */
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { ...req.params, ...req.body }) });
  next();
};

export function handoverRoutes({ prisma, now }) {
  const write = requirePermission(handover.WRITE);
  const oversee = requirePermission(handover.OVERSEE);
  const either = requireAnyPermission(handover.WRITE, handover.OVERSEE);
  const chartRead = requireChartRead();
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
  return express
    .Router()
    .get("/wards/:unitId/handover", either, validate({ params: unitIdParams }), async (req, res) => {
      res.json(await handover.unitPage({ ...base(req, res), unitId: req.params.unitId }));
    })
    .put("/wards/:unitId/handover/notes/:admissionId", write, validate({ params: handoverNoteAdmissionParams, body: saveHandoverNoteRequest }), async (req, res) => {
      const out = await handover.saveNote({ ...base(req, res), unitId: req.params.unitId, admissionId: req.params.admissionId, body: req.body });
      req.log.info({ action: "handover-note-saved", unitId: req.params.unitId, admissionId: req.params.admissionId, handoverId: out.handover.id, noteId: out.note.id }, "Handover note saved");
      res.json(out);
    })
    .post("/wards/:unitId/handover/submit", write, validate({ params: unitIdParams, body: submitHandoverRequest }), requireIdempotencyKey(handover.SUBMIT_SCOPE), withPath(handover.SUBMIT_SCOPE), async (req, res) => {
      const out = await handover.submit({ ...base(req, res), idem: res.locals.idempotency, unitId: req.params.unitId, body: req.body });
      req.log.info({ action: "handover-submitted", unitId: req.params.unitId, handoverId: out.handover.id, replayed: out.replayed }, "Handover handed over");
      replay(res, out);
      res.status(out.status).json({ handover: out.handover });
    })
    .post("/handovers/:id/accept", write, validate({ params: handoverIdParams, body: acceptHandoverRequest }), async (req, res) => {
      const out = await handover.accept({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "handover-accepted", handoverId: req.params.id }, "Handover accepted");
      res.json(out);
    })
    .post("/handover-notes/:id/addenda", either, validate({ params: handoverNoteIdParams, body: handoverAddendumRequest }), requireIdempotencyKey(handover.ADDENDUM_SCOPE), withPath(handover.ADDENDUM_SCOPE), async (req, res) => {
      const out = await handover.addAddendum({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "handover-addendum-added", noteId: req.params.id, addendumId: out.addendum.id, replayed: out.replayed }, "Handover addendum added");
      replay(res, out);
      res.status(out.status).json({ addendum: out.addendum, note: out.note });
    })
    .post("/wards/:unitId/handover/close", oversee, validate({ params: unitIdParams, body: closeHandoverRequest }), requireIdempotencyKey(handover.CLOSE_SCOPE), withPath(handover.CLOSE_SCOPE), async (req, res) => {
      const out = await handover.close({ ...base(req, res), idem: res.locals.idempotency, unitId: req.params.unitId, body: req.body });
      req.log.info({ action: "handover-closed", unitId: req.params.unitId, handoverId: out.handover.id, replayed: out.replayed }, "Handover closed");
      replay(res, out);
      res.status(out.status).json({ handover: out.handover });
    })
    .get("/handovers", oversee, validate({ query: handoversOversightQuery }), async (req, res) => {
      res.json(await handover.oversight({ ...base(req, res), query: res.locals.query }));
    })
    .get("/handovers/:id", either, validate({ params: handoverIdParams }), async (req, res) => {
      res.json(await handover.getHandover({ ...base(req, res), id: req.params.id }));
    })
    .get("/admissions/:id/handover-notes", chartRead, validate({ params: admissionIdParams }), async (req, res) => {
      const b = base(req, res);
      res.json(
        await withTx(prisma, b.ctx, async (tx) => {
          await careRowOr404(tx, req.params.id, b.caller, CARE.CHART);
          await recordAccess(tx, "admission", req.params.id);
          return handover.chartNotes(tx, req.params.id, b.now);
        }),
      );
    });
}
