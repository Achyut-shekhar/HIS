// The alert engine's API under /api/v1/alerts (the exact list is the header of shared/src/contracts/alerts.js). No patient data in a URL or a log: ids are random UUIDs, searches are POSTs,
// logs carry ids and codes only. Routes with a fixed word are mounted before /alerts/:id.
import express from "express";
import { ackTimesRequest, acknowledgeRequest, alertIdParams, alertsSearchRequest, changeSettingRequest, myAlertsSearchRequest } from "@his/shared/contracts/alerts";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./alerts.service.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });
const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");

/** Any of the permissions is enough. */
const anyOf = (...codes) => {
  for (const code of codes) requirePermission(code);
  return (req, res, next) => {
    if (!codes.some((c) => req.auth?.permissions?.has(c))) throw problems.forbidden();
    next();
  };
};

export function alertsRoutes({ prisma, now }) {
  const readAll = requirePermission("alerts.read_all", { hospitalWide: true });
  const manage = requirePermission("alerts.settings.manage", { hospitalWide: true });
  const settingsRead = anyOf("alerts.read_all", "alerts.settings.manage");
  const withId = (scope) => (req, res, next) => {
    res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
    next();
  };
  return express
    .Router()
    .get("/mine/count", async (req, res) => {
      res.json(await svc.countMine({ prisma, caller: callerOf(req) }));
    })
    .post("/mine/search", validate({ body: myAlertsSearchRequest }), async (req, res) => {
      res.json(await svc.searchMine({ prisma, caller: callerOf(req), body: req.body, now }));
    })
    .get("/lookups", (req, res) => {
      res.json(svc.lookups());
    })
    .post("/search", readAll, validate({ body: alertsSearchRequest }), async (req, res) => {
      res.json(await svc.searchAll({ prisma, body: req.body, now }));
    })
    .post("/report/ack-times", readAll, validate({ body: ackTimesRequest }), async (req, res) => {
      res.json(await svc.ackTimes({ prisma, body: req.body }));
    })
    .get("/settings", settingsRead, async (req, res) => {
      res.json(await svc.getSettings({ prisma, caller: callerOf(req), now }));
    })
    .post("/settings", manage, validate({ body: changeSettingRequest }), requireIdempotencyKey(svc.SETTING_SCOPE), async (req, res) => {
      const out = await svc.changeSetting({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, body: req.body, now });
      req.log.info({ action: "alert-setting-changed", kind: req.body.kind, level: req.body.level, replayed: out.replayed }, "Alert acknowledgement time changed");
      replay(res, out);
      res.status(out.status).json({ settings: out.settings, youCan: out.youCan });
    })
    .get("/:id", validate({ params: alertIdParams }), async (req, res) => {
      res.json(await svc.getAlert({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, now }));
    })
    .post("/:id/acknowledge", validate({ params: alertIdParams, body: acknowledgeRequest }), requireIdempotencyKey(svc.ACK_SCOPE), withId(svc.ACK_SCOPE), async (req, res) => {
      const out = await svc.acknowledge({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, id: req.params.id, body: req.body, now });
      req.log.info({ action: "alert-acknowledged", alertId: req.params.id, replayed: out.replayed }, "Alert acknowledged");
      replay(res, out);
      res.json({ alert: out.alert });
    });
}
