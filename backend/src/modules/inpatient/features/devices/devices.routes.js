// Device episodes: ventilator, central line, urinary catheter (slice 23, I3). Paths under /api/v1/inpatient; no patient data in a URL or a log.
//   GET  /admissions/:id/devices          inpatient.chart.read      the devices panel
//   POST /admissions/:id/devices          inpatient.device.record   record one put in (Idempotency-Key)
//   POST /devices/:id/remove              inpatient.device.record   record the removal (once)
//   POST /devices/:id/entered-in-error    inpatient.device.record   strike it through, with a reason (also after removal)
import express from "express";
import { admissionIdParams, deviceIdParams, deviceInsertRequest, deviceRemoveRequest, enteredInErrorRequest } from "@his/shared/contracts/icu";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf } from "../../internal/common.js";
import { requireChartRead } from "../../internal/ward-care.js";
import * as devices from "./devices.service.js";

const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function devicesRoutes({ prisma, now }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  const record = requirePermission(devices.DEVICE_RECORD);
  return express
    .Router()
    .get("/admissions/:id/devices", requireChartRead(), validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await devices.listDevices({ ...base(req, res), id: req.params.id }));
    })
    .post("/admissions/:id/devices", record, validate({ params: admissionIdParams, body: deviceInsertRequest }), requireIdempotencyKey(devices.DEVICE_SCOPE), withPath(devices.DEVICE_SCOPE), async (req, res) => {
      const out = await devices.insertDevice({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "device-recorded", admissionId: req.params.id, deviceId: out.device.id, kind: out.device.kind, replayed: out.replayed }, "Device recorded");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ device: out.device });
    })
    .post("/devices/:id/remove", record, validate({ params: deviceIdParams, body: deviceRemoveRequest }), async (req, res) => {
      const out = await devices.removeDevice({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "device-removed", deviceId: req.params.id, reason: req.body.reason }, "Device removed");
      res.json(out);
    })
    .post("/devices/:id/entered-in-error", record, validate({ params: deviceIdParams, body: enteredInErrorRequest }), async (req, res) => {
      const out = await devices.enterDeviceInError({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "device-entered-in-error", deviceId: req.params.id }, "Device entered in error");
      res.json(out);
    });
}
