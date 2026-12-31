// PM, calibration, the due lists, the contracts ending and the menu counts under /facilities (the paths and shapes are the header of shared/src/contracts/facilities.js).
//   POST /assets/:id/pm (IK)  POST /assets/:id/calibrations (IK)  POST /upkeep/due/search  POST /contracts/ending/search  GET /upkeep/counts
import express from "express";
import { assetIdParams, contractsEndingSearchRequest, recordCalibrationRequest, recordPmRequest, upkeepDueSearchRequest } from "@his/shared/contracts/facilities";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { loadCaller } from "../../internal/facilities-common.js";
import * as svc from "./upkeep.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};
const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");

export function upkeepRoutes({ prisma, now }) {
  const read = requirePermission("facilities.asset.read");
  const record = requirePermission("facilities.maintenance.record");
  const caller = async (req, res, next) => {
    res.locals.caller = await loadCaller(prisma, req);
    next();
  };
  return express
    .Router()
    .post("/assets/:id/pm", record, validate({ params: assetIdParams, body: recordPmRequest }), requireIdempotencyKey(svc.PM_SCOPE), withPathInFingerprint(svc.PM_SCOPE), caller, async (req, res) => {
      const out = await svc.recordPm({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, idem: res.locals.idempotency, assetId: req.params.id, body: req.body, now });
      req.log.info({ action: "facilities-pm-recorded", assetId: req.params.id, pmId: out.pm.id, result: out.pm.result, replayed: out.replayed }, "Preventive maintenance recorded");
      replay(res, out);
      res.status(out.status).json({ pm: out.pm, asset: out.asset });
    })
    .post(
      "/assets/:id/calibrations",
      record,
      validate({ params: assetIdParams, body: recordCalibrationRequest }),
      requireIdempotencyKey(svc.CALIBRATION_SCOPE),
      withPathInFingerprint(svc.CALIBRATION_SCOPE),
      caller,
      async (req, res) => {
        const out = await svc.recordCalibration({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, idem: res.locals.idempotency, assetId: req.params.id, body: req.body, now });
        req.log.info({ action: "facilities-calibration-recorded", assetId: req.params.id, calibrationId: out.calibration.id, result: out.calibration.result, replayed: out.replayed }, "Calibration recorded");
        replay(res, out);
        res.status(out.status).json({ calibration: out.calibration, breakdown: out.breakdown, asset: out.asset });
      },
    )
    .post("/upkeep/due/search", read, validate({ body: upkeepDueSearchRequest }), caller, async (req, res) => {
      res.json(await svc.searchDue({ prisma, caller: res.locals.caller, body: req.body, now }));
    })
    .post("/contracts/ending/search", read, validate({ body: contractsEndingSearchRequest }), caller, async (req, res) => {
      res.json(await svc.searchEnding({ prisma, caller: res.locals.caller, body: req.body, now }));
    })
    .get("/upkeep/counts", read, caller, async (req, res) => {
      res.json(await svc.counts({ prisma, caller: res.locals.caller, now }));
    });
}
