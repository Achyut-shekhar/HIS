// Planned discharge, the clinical part (slice 24). Paths under /api/v1/inpatient (the exact list is the header of shared/src/contracts/discharge.js);
// no patient data in a URL or a log.
import express from "express";
import {
  adviceIdParams,
  adviseDischargeRequest,
  amendSummaryRequest,
  changeExpectedDepartureRequest,
  clearanceIdParams,
  admissionIdParams,
  nursingClearanceRequest,
  pharmacyClearanceRequest,
  saveSummaryDraftRequest,
  signSummaryRequest,
  summaryDraftRequest,
  summaryVersionIdParams,
  undoClearanceRequest,
  withdrawAdviceRequest,
} from "@his/shared/contracts/discharge";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import { DISCHARGE } from "./discharge.scope.js";
import * as svc from "./discharge.service.js";

const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

/** `extras(tx, row, { caller, now })` is the gate pass, final bill and departure part of the slice (see getDischarge); without it the tab shows none. */
export function dischargeRoutes({ prisma, now, extras = null }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  const created = (req, res, out, log) => {
    req.log.info(log, "Discharge record written");
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    const { replayed: _replayed, status, ...rest } = out;
    res.status(status).json(rest);
  };
  return express
    .Router()
    .get("/admissions/:id/discharge", requireAnyPermission(DISCHARGE.READ, "records.chart.read"), validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await svc.getDischarge({ ...base(req, res), id: req.params.id, extras }));
    })
    .post("/admissions/:id/discharge-advice", requirePermission(DISCHARGE.ADVISE), validate({ params: admissionIdParams, body: adviseDischargeRequest }), requireIdempotencyKey(svc.ADVICE_SCOPE), withPath(svc.ADVICE_SCOPE), async (req, res) => {
      const out = await svc.adviseDischarge({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      created(req, res, out, { action: "discharge-advised", admissionId: req.params.id, adviceId: out.advice.id, replayed: out.replayed });
    })
    .post("/discharge-advice/:id/change", requirePermission(DISCHARGE.ADVISE), validate({ params: adviceIdParams, body: changeExpectedDepartureRequest }), async (req, res) => {
      const out = await svc.changeExpectedDeparture({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "discharge-advice-changed", adviceId: req.params.id }, "Expected departure changed");
      res.json(out);
    })
    .post("/discharge-advice/:id/withdraw", requirePermission(DISCHARGE.ADVISE), validate({ params: adviceIdParams, body: withdrawAdviceRequest }), async (req, res) => {
      const out = await svc.withdrawDischargeAdvice({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "discharge-advice-withdrawn", adviceId: req.params.id }, "Discharge advice withdrawn");
      res.json(out);
    })
    .post("/admissions/:id/discharge-summary", requirePermission(DISCHARGE.WRITE), validate({ params: admissionIdParams, body: summaryDraftRequest }), requireIdempotencyKey(svc.SUMMARY_SCOPE), withPath(svc.SUMMARY_SCOPE), async (req, res) => {
      const out = await svc.startSummary({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      created(req, res, out, { action: "discharge-summary-started", admissionId: req.params.id, versionId: out.summary.head.id, replayed: out.replayed });
    })
    .get("/admissions/:id/discharge-summary/suggestions", requirePermission(DISCHARGE.WRITE), validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await svc.summarySuggestions({ ...base(req, res), id: req.params.id }));
    })
    .post("/admissions/:id/discharge-summary/amend", requirePermission(DISCHARGE.WRITE), validate({ params: admissionIdParams, body: amendSummaryRequest }), requireIdempotencyKey(`${svc.SUMMARY_SCOPE}.amend`), withPath(`${svc.SUMMARY_SCOPE}.amend`), async (req, res) => {
      const out = await svc.amendSummary({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      created(req, res, out, { action: "discharge-summary-amended", admissionId: req.params.id, versionId: out.summary.head.id, replayed: out.replayed });
    })
    .put("/discharge-summary-versions/:id", requirePermission(DISCHARGE.WRITE), validate({ params: summaryVersionIdParams, body: saveSummaryDraftRequest }), async (req, res) => {
      const out = await svc.saveSummary({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "discharge-summary-saved", versionId: req.params.id }, "Discharge summary saved");
      res.json(out);
    })
    .post("/discharge-summary-versions/:id/sign", requirePermission(DISCHARGE.SIGN), validate({ params: summaryVersionIdParams, body: signSummaryRequest }), async (req, res) => {
      const out = await svc.signSummary({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "discharge-summary-signed", versionId: req.params.id }, "Discharge summary signed");
      res.json(out);
    })
    .get("/discharge-summary-versions/:id", requireAnyPermission(DISCHARGE.READ, "records.chart.read"), validate({ params: summaryVersionIdParams }), async (req, res) => {
      res.json(await svc.getSummaryVersion({ ...base(req, res), id: req.params.id }));
    })
    .get("/discharge-summary-versions/:id/print", requireAnyPermission(DISCHARGE.READ, "records.chart.read"), validate({ params: summaryVersionIdParams }), async (req, res) => {
      res.json(await svc.getSummaryVersion({ ...base(req, res), id: req.params.id, print: true }));
    })
    .post("/admissions/:id/discharge-clearances/nursing", requirePermission(DISCHARGE.NURSING), validate({ params: admissionIdParams, body: nursingClearanceRequest }), requireIdempotencyKey(`${svc.CLEARANCE_SCOPE}.nursing`), withPath(`${svc.CLEARANCE_SCOPE}.nursing`), async (req, res) => {
      const out = await svc.recordNursingClearance({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id });
      created(req, res, out, { action: "discharge-clearance-recorded", kind: "NURSING", admissionId: req.params.id, clearanceId: out.clearance.id, replayed: out.replayed });
    })
    .post("/admissions/:id/discharge-clearances/pharmacy", requirePermission(DISCHARGE.PHARMACY), validate({ params: admissionIdParams, body: pharmacyClearanceRequest }), requireIdempotencyKey(`${svc.CLEARANCE_SCOPE}.pharmacy`), withPath(`${svc.CLEARANCE_SCOPE}.pharmacy`), async (req, res) => {
      const out = await svc.recordPharmacyClearance({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id });
      created(req, res, out, { action: "discharge-clearance-recorded", kind: "PHARMACY", admissionId: req.params.id, clearanceId: out.clearance.id, replayed: out.replayed });
    })
    .post("/discharge-clearances/:id/undo", requireAnyPermission(DISCHARGE.NURSING, DISCHARGE.PHARMACY), validate({ params: clearanceIdParams, body: undoClearanceRequest }), async (req, res) => {
      const out = await svc.undoClearance({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "discharge-clearance-undone", clearanceId: req.params.id }, "Discharge clearance undone");
      res.json(out);
    });
}
