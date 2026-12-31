// POST /patients/:id/identify   ed.patient.identify AND patients.patient.read, both hospital-wide (Idempotency-Key)
// Logged: the patient id and the path, never a name or a UHID.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { identifyPatientRequest, patientIdParams } from "@his/shared/contracts/patients";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { IDENTIFY_SCOPE, identifyPatient } from "./identify.service.js";

export function identifyRoutes({ prisma, now, noteExistingRecord = null }) {
  return express.Router().post(
    "/:id/identify",
    requirePermission("ed.patient.identify", { hospitalWide: true }),
    requirePermission("patients.patient.read", { hospitalWide: true }),
    validate({ params: patientIdParams, body: identifyPatientRequest }),
    requireIdempotencyKey(IDENTIFY_SCOPE),
    (req, res, next) => {
      res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(IDENTIFY_SCOPE, { id: req.params.id, ...req.body }) });
      next();
    },
    async (req, res) => {
      const out = await identifyPatient({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body, today: hospitalDate(now()), noteExistingRecord });
      req.log.info({ action: "patient-identified", patientId: req.params.id, path: req.body.kind, replayed: out.replayed }, "Unknown patient identified");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ patient: out.patient, ...(out.notedUhid ? { notedUhid: out.notedUhid } : {}) });
    },
  );
}
