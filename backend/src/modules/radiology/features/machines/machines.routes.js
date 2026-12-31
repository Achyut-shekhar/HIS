// Machines and downtime (spec slice 12, API). Logged: ids and codes, never names.
//   GET  /radiology/machines                                  radiology.calendar.read or radiology.machine.manage
//   POST /radiology/machines                                  radiology.machine.manage (Idempotency-Key)
//   PUT  /radiology/machines/:id                              radiology.machine.manage
//   POST /radiology/machines/:id/downtime                     radiology.machine.manage (Idempotency-Key)
//   POST /radiology/machines/:id/downtime/:downtimeId/end     radiology.machine.manage
// Every grant is hospital-wide.
import express from "express";
import { emptyRequest } from "@his/shared/contracts/common";
import { downtimeEndRequest, downtimeParams, downtimeRequest, machineCreateRequest, machineIdParams, machineUpdateRequest } from "@his/shared/contracts/radiology";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { holdsAny } from "../../internal/radiology-common.js";
import { createDowntime, createMachine, DOWNTIME_SCOPE, endDowntime, getMachines, MACHINE_SCOPE, updateMachine } from "./machines.service.js";

const anyHospitalWide = (...codes) => {
  for (const code of codes) requirePermission(code); // an unknown code throws when the router is built
  return (req, res, next) => {
    if (!holdsAny(req.auth, ...codes)) throw problems.forbidden();
    next();
  };
};

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function machinesRoutes({ prisma, now }) {
  const seeList = anyHospitalWide("radiology.calendar.read", "radiology.machine.manage");
  const manage = requirePermission("radiology.machine.manage", { hospitalWide: true });
  return express
    .Router()
    .get("/machines", seeList, validate({ query: emptyRequest }), async (_req, res) => {
      res.json(await getMachines(prisma));
    })
    .post("/machines", manage, validate({ body: machineCreateRequest }), requireIdempotencyKey(MACHINE_SCOPE), async (req, res) => {
      const out = await createMachine({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body });
      req.log.info({ action: "radiology-machine-created", machineId: out.machine.id, replayed: out.replayed }, "Machine added");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ machine: out.machine });
    })
    .put("/machines/:id", manage, validate({ params: machineIdParams, body: machineUpdateRequest }), async (req, res) => {
      const out = await updateMachine({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "radiology-machine-updated", machineId: req.params.id, active: out.machine.active }, "Machine updated");
      res.json(out);
    })
    .post(
      "/machines/:id/downtime",
      manage,
      validate({ params: machineIdParams, body: downtimeRequest }),
      requireIdempotencyKey(DOWNTIME_SCOPE),
      withPathInFingerprint(DOWNTIME_SCOPE),
      async (req, res) => {
        const out = await createDowntime({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, machineId: req.params.id, body: req.body });
        req.log.info({ action: "radiology-downtime-created", machineId: req.params.id, downtimeId: out.downtime.id, replayed: out.replayed }, "Downtime entered");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ downtime: out.downtime });
      },
    )
    .post("/machines/:id/downtime/:downtimeId/end", manage, validate({ params: downtimeParams, body: downtimeEndRequest }), async (req, res) => {
      const out = await endDowntime({ prisma, ctx: requestContext(req, res), machineId: req.params.id, downtimeId: req.params.downtimeId, body: req.body, now: now() });
      req.log.info({ action: "radiology-downtime-ended", machineId: req.params.id, downtimeId: req.params.downtimeId }, "Downtime ended");
      res.json(out);
    });
}
