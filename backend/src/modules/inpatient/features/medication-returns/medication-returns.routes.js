// The ward nurse's return of unused medicines (slice 20, M9, M10). Path under /api/v1/inpatient; ward scope (inpatient.medication.administer).
//   POST /admissions/:id/medication-returns   (Idempotency-Key) { lineId | labelCode, units, reason, note } -> 201 { return }
import express from "express";
import { admissionIdParams, medicationReturnRequest } from "@his/shared/contracts/medication";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf } from "../../internal/common.js";
import { CARE } from "../../internal/ward-care.js";
import * as svc from "./medication-returns.service.js";

const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function medicationReturnsRoutes({ prisma }) {
  const administer = requirePermission(CARE.ADMINISTER);
  return express
    .Router()
    .post("/admissions/:id/medication-returns", administer, validate({ params: admissionIdParams, body: medicationReturnRequest }), requireIdempotencyKey(svc.MEDICATION_RETURN_SCOPE), withPath(svc.MEDICATION_RETURN_SCOPE), async (req, res) => {
      const out = await svc.returnMedicines({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, caller: callerOf(req), id: req.params.id, body: req.body });
      req.log.info({ action: "medication-returned", admissionId: req.params.id, returnId: out.return.id, replayed: out.replayed }, "Medicines returned to the pharmacy");
      res.setHeader("Location", `/api/v1/inpatient/admissions/${req.params.id}/medication-returns`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ return: out.return });
    });
}
