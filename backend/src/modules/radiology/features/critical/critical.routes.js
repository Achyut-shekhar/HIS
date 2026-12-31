// Critical findings (spec slice 12, API). Logged: ids and codes, never names.
//   POST /radiology/critical/search                 radiology.critical.record or lab.critical.oversee
//   POST /radiology/critical/:id/communication      radiology.critical.record (Idempotency-Key)
//   POST /radiology/critical/:id/acknowledge        radiology.report.read (the ordering doctor only)
// Every grant is hospital-wide.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { acknowledgeRequest, communicationRequest, criticalIdParams, criticalSearchRequest } from "@his/shared/contracts/radiology";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { holdsAny } from "../../internal/radiology-common.js";
import { acknowledge, COMMUNICATION_SCOPE, communicate, searchCritical } from "./critical.service.js";

const anyHospitalWide = (...codes) => {
  for (const code of codes) requirePermission(code);
  return (req, res, next) => {
    if (!holdsAny(req.auth, ...codes)) throw problems.forbidden();
    next();
  };
};

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function criticalRoutes({ prisma, now }) {
  const seeList = anyHospitalWide("radiology.critical.record", "lab.critical.oversee");
  const record = requirePermission("radiology.critical.record", { hospitalWide: true });
  // Any scope: an ICU doctor holds it per unit; the service refuses unless the database says they are a doctor of the admission (ipd_may_acknowledge).
  const doctor = requirePermission("radiology.report.read");
  const today = () => hospitalDate(now());
  return express
    .Router()
    .post("/critical/search", seeList, validate({ body: criticalSearchRequest }), async (req, res) => {
      res.json(await searchCritical({ prisma, status: req.body.status, cursor: req.body.cursor, now: now(), today: today() }));
    })
    .post(
      "/critical/:id/communication",
      record,
      validate({ params: criticalIdParams, body: communicationRequest }),
      requireIdempotencyKey(COMMUNICATION_SCOPE),
      withPathInFingerprint(COMMUNICATION_SCOPE),
      async (req, res) => {
        const out = await communicate({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body, now: now(), today: today() });
        req.log.info({ action: "radiology-critical-communicated", criticalId: req.params.id, replayed: out.replayed }, "Critical finding communicated");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ entry: out.entry });
      },
    )
    .post("/critical/:id/acknowledge", doctor, validate({ params: criticalIdParams, body: acknowledgeRequest }), async (req, res) => {
      const out = await acknowledge({ prisma, ctx: requestContext(req, res), id: req.params.id, staffId: req.auth.staffId ?? null, now: now(), today: today() });
      req.log.info({ action: "radiology-critical-acknowledged", criticalId: req.params.id }, "Critical finding acknowledged");
      res.json(out);
    });
}
