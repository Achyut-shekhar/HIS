// Admissions (spec AD3 to AD9). Paths are under /api/v1/inpatient. No patient data in a URL: searches are POSTs. Logged: ids and codes only.
//   POST /admissions                        inpatient.admission.manage (hospital-wide, Idempotency-Key)  start from a waiting request -> 201
//   GET  /admissions/:id                    inpatient.admission.read (scope: a nurse's unit, a doctor's department)
//   POST /admissions/search                 inpatient.admission.read
//   POST /admissions/:id/estimates          manage (IK)      POST /admissions/:id/consents (IK)     POST /admissions/:id/consents/:consentId/void
//   POST /admissions/:id/reservations       manage (IK)      POST /reservations/:id/release
//   POST /admissions/:id/allotment (IK)     POST /admissions/:id/allotment/undo      POST /admissions/:id/cancel
//   POST /admissions/:id/wristband-prints   manage or ward care (IK)
//   POST /admissions/:id/receive            inpatient.ward.care, unit scope (IK)
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import {
  admissionIdParams,
  admissionSearchRequest,
  allotBedRequest,
  cancelInpatientAdmissionRequest,
  consentParams,
  consentRequest,
  estimateRequest,
  receivePatientRequest,
  releaseReservationRequest,
  reservationIdParams,
  reserveBedRequest,
  startAdmissionRequest,
  undoAllotmentRequest,
  voidConsentRequest,
  wristbandPrintRequest,
} from "@his/shared/contracts/inpatient";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import * as svc from "./admissions.service.js";

/** A creating POST on an admission: the admission's id is part of what the key stands for. */
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function admissionsRoutes({ prisma, now }) {
  const manage = requirePermission("inpatient.admission.manage", { hospitalWide: true });
  const read = requirePermission("inpatient.admission.read");
  const ward = requirePermission("inpatient.ward.care");
  const bandPrinter = requireAnyPermission("inpatient.admission.manage", "inpatient.ward.care");
  const common = (req, res) => {
    const at = now();
    return { prisma, ctx: requestContext(req, res), caller: callerOf(req), now: at, today: hospitalDate(at) };
  };
  const answer = (req, res, out, key = "admission") => {
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status ?? 200).json({ [key]: out[key] });
  };

  return express
    .Router()
    .post("/admissions/search", read, validate({ body: admissionSearchRequest }), async (req, res) => {
      const at = now();
      res.json(await svc.searchAdmissions({ prisma, caller: callerOf(req), body: req.body, now: at, today: hospitalDate(at) }));
    })
    .post("/admissions", manage, validate({ body: startAdmissionRequest }), requireIdempotencyKey(svc.START_SCOPE), async (req, res) => {
      const out = await svc.startAdmission({ ...common(req, res), idem: res.locals.idempotency, body: req.body });
      req.log.info({ action: "admission-started", admissionId: out.admission.id, replayed: out.replayed }, "Admission started");
      res.setHeader("Location", `/api/v1/inpatient/admissions/${out.admission.id}`);
      answer(req, res, out);
    })
    .get("/admissions/:id", read, validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await svc.getAdmission({ ...common(req, res), id: req.params.id }));
    })
    .post("/admissions/:id/estimates", manage, validate({ params: admissionIdParams, body: estimateRequest }), requireIdempotencyKey(svc.ESTIMATE_SCOPE), withPath(svc.ESTIMATE_SCOPE), async (req, res) => {
      const out = await svc.recordEstimate({ ...common(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "admission-estimated", admissionId: req.params.id, replayed: out.replayed }, "Admission estimate recorded");
      answer(req, res, out);
    })
    .post("/admissions/:id/consents", manage, validate({ params: admissionIdParams, body: consentRequest }), requireIdempotencyKey(svc.CONSENT_SCOPE), withPath(svc.CONSENT_SCOPE), async (req, res) => {
      const out = await svc.recordConsent({ ...common(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "admission-consent-recorded", admissionId: req.params.id, replayed: out.replayed }, "Admission consent recorded");
      answer(req, res, out);
    })
    .post("/admissions/:id/consents/:consentId/void", manage, validate({ params: consentParams, body: voidConsentRequest }), async (req, res) => {
      const out = await svc.voidConsent({ ...common(req, res), id: req.params.id, consentId: req.params.consentId, body: req.body });
      req.log.info({ action: "admission-consent-voided", admissionId: req.params.id }, "Admission consent voided");
      res.json(out);
    })
    .post("/admissions/:id/reservations", manage, validate({ params: admissionIdParams, body: reserveBedRequest }), requireIdempotencyKey(svc.RESERVE_SCOPE), withPath(svc.RESERVE_SCOPE), async (req, res) => {
      const out = await svc.reserveBed({ ...common(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "bed-reserved", admissionId: req.params.id, replayed: out.replayed }, "Bed reserved");
      answer(req, res, out, "reservation");
    })
    .post("/reservations/:id/release", manage, validate({ params: reservationIdParams, body: releaseReservationRequest }), async (req, res) => {
      const c = common(req, res);
      const out = await svc.releaseHeldReservation({ ...c, reservationId: req.params.id });
      req.log.info({ action: "bed-reservation-released", reservationId: req.params.id }, "Bed reservation released");
      res.json(out);
    })
    .post("/admissions/:id/allotment", manage, validate({ params: admissionIdParams, body: allotBedRequest }), requireIdempotencyKey(svc.ALLOT_SCOPE), withPath(svc.ALLOT_SCOPE), async (req, res) => {
      const out = await svc.allotBed({ ...common(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "bed-allotted", admissionId: req.params.id, replayed: out.replayed }, "Bed allotted");
      answer(req, res, out);
    })
    .post("/admissions/:id/allotment/undo", manage, validate({ params: admissionIdParams, body: undoAllotmentRequest }), async (req, res) => {
      const out = await svc.undoAllotment({ ...common(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "allotment-undone", admissionId: req.params.id }, "Allotment undone");
      res.json(out);
    })
    .post("/admissions/:id/cancel", manage, validate({ params: admissionIdParams, body: cancelInpatientAdmissionRequest }), async (req, res) => {
      const out = await svc.cancelAdmission({ ...common(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "admission-cancelled", admissionId: req.params.id }, "Admission cancelled");
      res.json(out);
    })
    .post("/admissions/:id/wristband-prints", bandPrinter, validate({ params: admissionIdParams, body: wristbandPrintRequest }), requireIdempotencyKey(svc.WRISTBAND_SCOPE), withPath(svc.WRISTBAND_SCOPE), async (req, res) => {
      const out = await svc.printWristband({ ...common(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "wristband-printed", admissionId: req.params.id, kind: out.print.kind, replayed: out.replayed }, "Wristband printed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ print: out.print, band: out.band });
    })
    .post("/admissions/:id/receive", ward, validate({ params: admissionIdParams, body: receivePatientRequest }), requireIdempotencyKey(svc.RECEIVE_SCOPE), withPath(svc.RECEIVE_SCOPE), async (req, res) => {
      const out = await svc.receivePatient({ ...common(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "patient-received", admissionId: req.params.id, replayed: out.replayed }, "Patient received in the ward");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ admission: out.admission, assessment: out.assessment });
    });
}
