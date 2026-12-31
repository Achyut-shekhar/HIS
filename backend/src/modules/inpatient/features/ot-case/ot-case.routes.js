// The OT case's routes (slice 22, O5, O6, O8, O9), under /api/v1/ot (the shared contract header, shared/src/contracts/ot.js, lists them with their shapes).
// Ids are random UUIDs; no patient data is in a URL or a log. The wristband code is in a POST body and never logged.
import express from "express";
import {
  addendumRequest,
  bookingIdParams,
  caseIdParams,
  checkInRequest,
  closeCaseRequest,
  completeChecklistPhaseRequest,
  dayQuery,
  saveAnaesthesiaRecordRequest,
  saveOperationNoteRequest,
  setCaseTimesRequest,
  signRecordRequest,
} from "@his/shared/contracts/ot";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import { OT } from "../../internal/ot-view.js";
import * as ot from "./ot-case.service.js";

/** A creating POST on a path id: the id is part of what the key stands for. */
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { ...req.params, ...req.body }) });
  next();
};

/** `items` is what the items part plugs in (ot-case.service.js NO_ITEMS): `forCases(db, caseIds)` -> Map case id -> { items, implants }. */
export function otCaseRoutes({ prisma, now, items = ot.NO_ITEMS }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now(), items });
  const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
  const NOTE = requirePermission(OT.NOTE, { hospitalWide: true });
  const RECORDERS = requireAnyPermission(OT.PAC, OT.BOOK);
  return express
    .Router()
    .get("/day", requirePermission(OT.CASE), validate({ query: dayQuery }), async (req, res) => {
      res.json(await ot.getDay({ prisma, caller: callerOf(req), query: res.locals.query, now: now() }));
    })
    .post("/bookings/:id/check-in", requirePermission(OT.CASE), validate({ params: bookingIdParams, body: checkInRequest }), requireIdempotencyKey(ot.CHECK_IN_SCOPE), withPath(ot.CHECK_IN_SCOPE), async (req, res) => {
      const out = await ot.checkIn({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "ot-checked-in", bookingId: req.params.id, caseId: out.case.id, replayed: out.replayed }, "OT case opened");
      replay(res, out);
      res.status(out.status).json({ case: out.case });
    })
    .get("/cases/:id", requireAnyPermission(OT.SCHEDULE, "records.chart.read"), validate({ params: caseIdParams }), async (req, res) => {
      res.json(await ot.getCase({ ...base(req, res), id: req.params.id }));
    })
    .put("/cases/:id/times", requirePermission(OT.CASE), validate({ params: caseIdParams, body: setCaseTimesRequest }), async (req, res) => {
      res.json(await ot.setTimes({ ...base(req, res), id: req.params.id, body: req.body }));
    })
    .post("/cases/:id/checklist", requireAnyPermission(OT.CASE, OT.BOOK, OT.PAC), validate({ params: caseIdParams, body: completeChecklistPhaseRequest }), async (req, res) => {
      const out = await ot.completePhase({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "ot-checklist-phase", caseId: req.params.id, phase: req.body.phase }, "OT checklist phase completed");
      res.json(out);
    })
    .put("/cases/:id/anaesthesia-record", RECORDERS, validate({ params: caseIdParams, body: saveAnaesthesiaRecordRequest }), async (req, res) => {
      res.json(await ot.saveAnaesthesia({ ...base(req, res), id: req.params.id, body: req.body }));
    })
    .post("/cases/:id/anaesthesia-record/sign", RECORDERS, validate({ params: caseIdParams, body: signRecordRequest }), async (req, res) => {
      const out = await ot.signAnaesthesia({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "ot-anaesthesia-signed", caseId: req.params.id }, "Anaesthesia record signed");
      res.json(out);
    })
    .post("/cases/:id/anaesthesia-record/addenda", RECORDERS, validate({ params: caseIdParams, body: addendumRequest }), requireIdempotencyKey(ot.ANAESTHESIA_ADDENDUM_SCOPE), withPath(ot.ANAESTHESIA_ADDENDUM_SCOPE), async (req, res) => {
      const out = await ot.addAnaesthesiaAddendum({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      replay(res, out);
      res.status(out.status).json({ case: out.case });
    })
    .put("/cases/:id/operation-note", NOTE, validate({ params: caseIdParams, body: saveOperationNoteRequest }), async (req, res) => {
      res.json(await ot.saveNote({ ...base(req, res), id: req.params.id, body: req.body }));
    })
    .post("/cases/:id/operation-note/sign", NOTE, validate({ params: caseIdParams, body: signRecordRequest }), async (req, res) => {
      const out = await ot.signNote({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "ot-note-signed", caseId: req.params.id }, "Operation note signed");
      res.json(out);
    })
    .post("/cases/:id/operation-note/addenda", NOTE, validate({ params: caseIdParams, body: addendumRequest }), requireIdempotencyKey(ot.NOTE_ADDENDUM_SCOPE), withPath(ot.NOTE_ADDENDUM_SCOPE), async (req, res) => {
      const out = await ot.addNoteAddendum({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      replay(res, out);
      res.status(out.status).json({ case: out.case });
    })
    .post("/cases/:id/close", requirePermission(OT.CASE), validate({ params: caseIdParams, body: closeCaseRequest }), requireIdempotencyKey(ot.CLOSE_SCOPE), withPath(ot.CLOSE_SCOPE), async (req, res) => {
      const out = await ot.closeCase({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "ot-case-closed", caseId: req.params.id, replayed: out.replayed }, "OT case closed");
      replay(res, out);
      res.status(out.status).json({ case: out.case });
    });
}
