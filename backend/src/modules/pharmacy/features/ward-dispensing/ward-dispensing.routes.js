// Dispensing to the ward (slice 20, M6, M10). Paths under /api/v1/pharmacy; every grant is hospital-wide (pharmacy.ward.dispense). Logged: ids and
// counts, never a name.
//   GET  /ward-dispensing                          the admissions with VERIFIED orders to dispense
//   GET  /ward-dispensing/:admissionId             one patient: orders, pre-fill, batches, lines
//   POST /ward-dispenses                           dispense lines to the ward (Idempotency-Key)
//   GET  /ward-dispenses/:id                       a dispense with its lines
//   POST /ward-dispense-lines/:id/label-prints     print a line's label (a later print is a REPRINT)
//   POST /ward-dispense-lines/:id/cancel           { reason }: only while no dose was charted
import express from "express";
import { emptyRequest } from "@his/shared/contracts/common";
import {
  cancelDispenseLineRequest,
  labelPrintRequest,
  wardDispenseIdParams,
  wardDispenseLineIdParams,
  wardDispenseRequest,
  wardDispensingAdmissionParams,
} from "@his/shared/contracts/medication";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./ward-dispensing.service.js";

const withBodyInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { ...req.body }) });
  next();
};

export function wardDispensingRoutes({ prisma, now }) {
  const dispense = requirePermission("pharmacy.ward.dispense", { hospitalWide: true });
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), now: now() });
  return express
    .Router()
    .get("/ward-dispensing", dispense, validate({ query: emptyRequest }), async (req, res) => {
      res.json(await svc.listWardDispensing(base(req, res)));
    })
    .get("/ward-dispensing/:admissionId", dispense, validate({ params: wardDispensingAdmissionParams, query: emptyRequest }), async (req, res) => {
      res.json(await svc.getWardDispensing({ ...base(req, res), admissionId: req.params.admissionId }));
    })
    .post("/ward-dispenses", dispense, validate({ body: wardDispenseRequest }), requireIdempotencyKey(svc.WARD_DISPENSE_SCOPE), withBodyInFingerprint(svc.WARD_DISPENSE_SCOPE), async (req, res) => {
      const out = await svc.createWardDispense({ ...base(req, res), idem: res.locals.idempotency, body: req.body });
      req.log.info({ action: "pharmacy-ward-dispensed", dispenseId: out.dispense.id, lines: out.dispense.lines.length, replayed: out.replayed }, "Medicines dispensed to the ward");
      res.setHeader("Location", `/api/v1/pharmacy/ward-dispenses/${out.dispense.id}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ dispense: out.dispense });
    })
    .get("/ward-dispenses/:id", dispense, validate({ params: wardDispenseIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await svc.getWardDispense({ ...base(req, res), id: req.params.id }));
    })
    .post("/ward-dispense-lines/:id/label-prints", dispense, validate({ params: wardDispenseLineIdParams, body: labelPrintRequest }), async (req, res) => {
      const out = await svc.printLabel({ ...base(req, res), id: req.params.id });
      req.log.info({ action: "pharmacy-label-printed", lineId: req.params.id, reprint: out.label.reprint }, "Ward label printed");
      res.status(201).json(out);
    })
    .post("/ward-dispense-lines/:id/cancel", dispense, validate({ params: wardDispenseLineIdParams, body: cancelDispenseLineRequest }), async (req, res) => {
      const out = await svc.cancelWardLine({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "pharmacy-ward-line-cancelled", lineId: req.params.id }, "Ward dispense line cancelled");
      res.json(out);
    });
}
