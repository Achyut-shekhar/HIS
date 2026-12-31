// Nursing observations, early-warning reviews, intake and output and risk reassessments (slice 19, W4 to W8, W11). Paths under /api/v1/inpatient.
// No patient data in a URL or a log: ids are UUIDs, the logs carry ids and codes only.
//   GET  /admissions/:id/observations?from=&to=   inpatient.chart.read          observations in a window, with the score, due time and needs-review
//   POST /admissions/:id/observations             inpatient.observation.record  record one (Idempotency-Key); the server scores it
//   POST /observations/:id/entered-in-error       inpatient.observation.record  strike it through, with a reason
//   POST /observations/:id/review                 inpatient.ews.review          a doctor's review of a Medium or High score
//   GET  /admissions/:id/fluids?date=             inpatient.chart.read          a day's intake and output with totals and the last three days
//   POST /admissions/:id/fluids                   inpatient.observation.record  add an entry (Idempotency-Key)
//   POST /fluid-entries/:id/entered-in-error      inpatient.observation.record
//   GET  /admissions/:id/risks                    inpatient.chart.read          fall and pressure-sore history and what is due
//   POST /admissions/:id/risks                    inpatient.observation.record  reassess (Idempotency-Key)
//   POST /risk-assessments/:id/entered-in-error   inpatient.observation.record
import express from "express";
import {
  admissionIdParams,
  enteredInErrorRequest,
  ewsReviewRequest,
  fluidEntryIdParams,
  fluidEntryRequest,
  fluidsQuery,
  observationIdParams,
  observationsQuery,
  recordObservationRequest,
  riskAssessmentIdParams,
  riskAssessmentRequest,
} from "@his/shared/contracts/ward-care";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf } from "../../internal/common.js";
import { CARE, requireChartRead } from "../../internal/ward-care.js";
import * as entries from "./entries.service.js";
import * as observations from "./observations.service.js";

/** A creating POST on an admission: the admission's id is part of what the key stands for. */
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function nursingRoutes({ prisma, now }) {
  const read = requireChartRead();
  const record = requirePermission(CARE.OBSERVE);
  const review = requirePermission(CARE.REVIEW);
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
  return express
    .Router()
    // ---- Observations
    .get("/admissions/:id/observations", read, validate({ params: admissionIdParams, query: observationsQuery }), async (req, res) => {
      res.json(await observations.listObservations({ ...base(req, res), id: req.params.id, query: res.locals.query }));
    })
    .post("/admissions/:id/observations", record, validate({ params: admissionIdParams, body: recordObservationRequest }), requireIdempotencyKey(observations.OBSERVATION_SCOPE), withPath(observations.OBSERVATION_SCOPE), async (req, res) => {
      const out = await observations.recordObservation({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "observation-recorded", admissionId: req.params.id, observationId: out.observation.id, band: out.observation.score.band, replayed: out.replayed }, "Observation recorded");
      replay(res, out);
      res.status(out.status).json({ observation: out.observation });
    })
    .post("/observations/:id/entered-in-error", record, validate({ params: observationIdParams, body: enteredInErrorRequest }), async (req, res) => {
      const out = await entries.enterInError({ ...base(req, res), table: "ip_observation", id: req.params.id, body: req.body });
      req.log.info({ action: "observation-entered-in-error", observationId: req.params.id }, "Observation entered in error");
      res.json(out);
    })
    .post("/observations/:id/review", review, validate({ params: observationIdParams, body: ewsReviewRequest }), async (req, res) => {
      const out = await observations.reviewObservation({ ...base(req, res), observationId: req.params.id, body: req.body });
      req.log.info({ action: "ews-reviewed", observationId: req.params.id }, "Early-warning score reviewed");
      res.status(201).json(out);
    })
    // ---- Intake and output
    .get("/admissions/:id/fluids", read, validate({ params: admissionIdParams, query: fluidsQuery }), async (req, res) => {
      res.json(await entries.listFluids({ ...base(req, res), id: req.params.id, query: res.locals.query }));
    })
    .post("/admissions/:id/fluids", record, validate({ params: admissionIdParams, body: fluidEntryRequest }), requireIdempotencyKey(entries.FLUID_SCOPE), withPath(entries.FLUID_SCOPE), async (req, res) => {
      const out = await entries.addFluid({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "fluid-entry-recorded", admissionId: req.params.id, entryId: out.entry.id, replayed: out.replayed }, "Intake or output recorded");
      replay(res, out);
      res.status(out.status).json({ entry: out.entry });
    })
    .post("/fluid-entries/:id/entered-in-error", record, validate({ params: fluidEntryIdParams, body: enteredInErrorRequest }), async (req, res) => {
      const out = await entries.enterInError({ ...base(req, res), table: "ip_fluid_entry", id: req.params.id, body: req.body });
      req.log.info({ action: "fluid-entry-entered-in-error", entryId: req.params.id }, "Intake or output entered in error");
      res.json(out);
    })
    // ---- Risks
    .get("/admissions/:id/risks", read, validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await entries.listRisks({ ...base(req, res), id: req.params.id }));
    })
    .post("/admissions/:id/risks", record, validate({ params: admissionIdParams, body: riskAssessmentRequest }), requireIdempotencyKey(entries.RISK_SCOPE), withPath(entries.RISK_SCOPE), async (req, res) => {
      const out = await entries.addRisk({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "risk-reassessed", admissionId: req.params.id, riskId: out.risk.id, kind: out.risk.kind, replayed: out.replayed }, "Risk reassessed");
      replay(res, out);
      res.status(out.status).json({ risk: out.risk });
    })
    .post("/risk-assessments/:id/entered-in-error", record, validate({ params: riskAssessmentIdParams, body: enteredInErrorRequest }), async (req, res) => {
      const out = await entries.enterInError({ ...base(req, res), table: "ip_risk_assessment", id: req.params.id, body: req.body });
      req.log.info({ action: "risk-entered-in-error", riskId: req.params.id }, "Risk assessment entered in error");
      res.json(out);
    });
}
