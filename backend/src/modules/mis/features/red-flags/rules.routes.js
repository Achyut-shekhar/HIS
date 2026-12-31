// The red-flag rules and the live evaluation under /api/v1/mis/red-flags (the exact list is the header of shared/src/contracts/mis.js). No patient data in a URL or a log: ids are codes and random UUIDs, the search is a POST.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { codeParams, emptyRequest, newVersionRequest } from "@his/shared/contracts/mis";
import { requireRecentAuth } from "#platform/auth/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { evaluateSignals } from "./evaluate.js";
import * as svc from "./rules.service.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });

export function rulesRoutes({ prisma, now, signals }) {
  const read = requirePermission("mis.redflag.read", { hospitalWide: true });
  const manage = requirePermission("mis.redflag.manage", { hospitalWide: true });
  // The path's code is part of what the key stands for: the same key on another signal is a different request.
  const withCode = (req, res, next) => {
    res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(svc.RULE_SCOPE, { code: req.params.code, ...req.body }) });
    next();
  };
  return express
    .Router()
    .get("/red-flags/rules", read, async (req, res) => {
      res.json(await svc.listRules({ prisma, caller: callerOf(req), now }));
    })
    .get("/red-flags/owner-options", manage, async (req, res) => {
      res.json(await svc.ownerOptions({ prisma }));
    })
    .post("/red-flags/rules/:code/versions", manage, validate({ params: codeParams, body: newVersionRequest }), requireRecentAuth(), requireIdempotencyKey(svc.RULE_SCOPE), withCode, async (req, res) => {
      const out = await svc.newVersion({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, code: req.params.code, body: req.body, now });
      req.log.info({ action: "redflag-rule-changed", signal: req.params.code, version: out.version.version, replayed: out.replayed }, "Red-flag rule changed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json(out.version);
    })
    .post("/red-flags/now", read, validate({ body: emptyRequest }), async (req, res) => {
      const at = now();
      const { flags } = await evaluateSignals({ db: prisma, registry: signals, today: hospitalDate(at), now: at, logger: req.log, onError: "skip" });
      res.json({ checkedAt: at.toISOString(), today: hospitalDate(at), flags });
    });
}

