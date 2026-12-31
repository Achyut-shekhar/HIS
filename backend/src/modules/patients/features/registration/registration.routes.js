// POST /patients: register a patient and issue a UHID (§5.2).
//
// Middleware order (each step refuses before the next costs anything):
//   permissions (register AND read, both hospital-wide: the 409 shows other
//   patients) -> the body (zod) -> the rules that need today -> the
//   Idempotency-Key -> the lookup limit (the duplicate check is a lookup) -> work.
// The rules run before the key and the limiter, so a typo costs no lookup
// point and needs no key; they touch no data.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { registerPatientRequest } from "@his/shared/contracts/patients";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { prepareRegistration, REGISTER_SCOPE, registerPatient } from "./registration.service.js";

export function registrationRoutes({ prisma, now, lookupLimit }) {
  return express.Router().post(
    "/",
    requirePermission("patients.patient.register", { hospitalWide: true }),
    requirePermission("patients.patient.read", { hospitalWide: true }),
    validate({ body: registerPatientRequest }),
    (req, res, next) => {
      const today = hospitalDate(now()); // one "today" for the rules and the work
      res.locals.registration = { today, ...prepareRegistration(req.body, today) };
      next();
    },
    requireIdempotencyKey(REGISTER_SCOPE),
    lookupLimit.middleware,
    async (req, res) => {
      const { today, draft, review } = res.locals.registration;
      const out = await registerPatient({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, draft, review, today });
      res.setHeader("Location", `/api/v1/patients/${out.resourceId}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ patient: out.patient });
    },
  );
}
