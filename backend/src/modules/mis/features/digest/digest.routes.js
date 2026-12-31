// The digests and the audience setting under /api/v1/mis (the exact list is the header of shared/src/contracts/mis.js). A search is a POST; ids are random UUIDs; no patient data in a URL or a log.
import express from "express";
import { digestIdParams, digestSettingRequest, digestsSearchRequest } from "@his/shared/contracts/mis";
import { requireRecentAuth } from "#platform/auth/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./digest.service.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });

export function digestRoutes({ prisma, now }) {
  const read = requirePermission("mis.digest.read", { hospitalWide: true });
  const manage = requirePermission("mis.redflag.manage", { hospitalWide: true });
  return express
    .Router()
    .post("/digests/search", read, validate({ body: digestsSearchRequest }), async (req, res) => {
      res.json(await svc.search({ prisma, caller: callerOf(req), body: req.body }));
    })
    .get("/digests/:id", read, validate({ params: digestIdParams }), async (req, res) => {
      res.json(await svc.getDigest({ prisma, caller: callerOf(req), id: req.params.id }));
    })
    .get("/digest-setting", manage, async (req, res) => {
      res.json(await svc.getSetting({ prisma, now }));
    })
    .post("/digest-setting", manage, validate({ body: digestSettingRequest }), requireRecentAuth(), requireIdempotencyKey(svc.SETTING_SCOPE), async (req, res) => {
      const out = await svc.changeSetting({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, body: req.body, now });
      req.log.info({ action: "digest-audience-set", replayed: out.replayed }, "Digest audience date set");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ current: out.current, history: out.history, audienceToday: out.audienceToday });
    });
}
