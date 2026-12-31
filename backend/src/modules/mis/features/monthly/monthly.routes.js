// The monthly pack, release and audience routes under /api/v1/mis (the exact list is the header of shared/src/contracts/mis.js).
import express from "express";
import { monthlySettingRequest, packIdParams, packsSearchRequest, releaseRequest } from "@his/shared/contracts/mis";
import { requireRecentAuth } from "#platform/auth/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { requireAnyOf } from "../access.js";
import * as svc from "./monthly.service.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });

export function monthlyRoutes({ prisma, now }) {
  const readPack = requireAnyOf(["mis.monthly.read", "mis.monthly.manage"]);
  const manage = requirePermission("mis.monthly.manage", { hospitalWide: true });
  const withId = (req, res, next) => {
    res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(svc.RELEASE_SCOPE, { id: req.params.id, ...req.body }) });
    next();
  };
  return express
    .Router()
    .post("/monthly/packs/search", readPack, validate({ body: packsSearchRequest }), async (req, res) => {
      res.json(await svc.search({ prisma, caller: callerOf(req), body: req.body, now }));
    })
    .get("/monthly/packs/:id", readPack, validate({ params: packIdParams }), async (req, res) => {
      res.json(await svc.getPack({ prisma, caller: callerOf(req), id: req.params.id, now }));
    })
    .post("/monthly/packs/:id/release", manage, validate({ params: packIdParams, body: releaseRequest }), requireRecentAuth(), requireIdempotencyKey(svc.RELEASE_SCOPE), withId, async (req, res) => {
      const out = await svc.releaseNow({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, id: req.params.id, body: req.body, now });
      req.log.info({ action: "monthly-pack-released", replayed: out.replayed }, "Monthly pack released");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json(out.answer);
    })
    .get("/monthly/setting", manage, async (req, res) => {
      res.json(await svc.getSetting({ prisma, now }));
    })
    .post("/monthly/setting", manage, validate({ body: monthlySettingRequest }), requireRecentAuth(), requireIdempotencyKey(svc.SETTING_SCOPE), async (req, res) => {
      const out = await svc.changeSetting({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, body: req.body, now });
      req.log.info({ action: "monthly-audience-set", replayed: out.replayed }, "Monthly audience set");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ current: out.current, history: out.history, nextPackMonth: out.nextPackMonth, nextPackAudience: out.nextPackAudience });
    });
}
