// Planned discharge, the gate pass, the departure and the Discharges board (slice 24). Paths under /api/v1/inpatient (the exact list is the header of
// shared/src/contracts/discharge.js); no patient data in a URL or a log.
import express from "express";
import { admissionIdParams, departureRequest, dischargeBoardQuery, gatePassIdParams, gatePassRequest, DISCHARGE_BOARD_REFRESH_SECONDS } from "@his/shared/contracts/discharge";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import { DISCHARGE } from "./discharge.scope.js";
import * as svc from "./departure.service.js";

const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function departureRoutes({ prisma, now }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  return express
    .Router()
    .post("/admissions/:id/gate-pass", requirePermission(DISCHARGE.GATE_PASS), validate({ params: admissionIdParams, body: gatePassRequest }), requireIdempotencyKey(svc.GATE_PASS_SCOPE), withPath(svc.GATE_PASS_SCOPE), async (req, res) => {
      const out = await svc.issueGatePass({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "gate-pass-issued", admissionId: req.params.id, gatePassId: out.gatePass.id, replayed: out.replayed }, "Gate pass issued");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ gatePass: out.gatePass });
    })
    .get("/gate-passes/:id/print", requireAnyPermission(DISCHARGE.GATE_PASS, DISCHARGE.READ), validate({ params: gatePassIdParams }), async (req, res) => {
      res.json(await svc.printGatePass({ ...base(req, res), id: req.params.id }));
    })
    .post("/admissions/:id/departure", requirePermission(DISCHARGE.DEPARTURE), validate({ params: admissionIdParams, body: departureRequest }), async (req, res) => {
      const out = await svc.recordDeparture({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "patient-left", admissionId: req.params.id }, "Patient left");
      res.json(out);
    })
    .get("/discharges", requirePermission(DISCHARGE.READ), validate({ query: dischargeBoardQuery }), async (req, res) => {
      res.json(await svc.dischargeBoard({ ...base(req, res), query: res.locals.query, refreshSeconds: DISCHARGE_BOARD_REFRESH_SECONDS }));
    });
}
