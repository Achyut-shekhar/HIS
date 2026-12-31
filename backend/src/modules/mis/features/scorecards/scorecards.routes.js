// The scorecard routes under /api/v1/mis (the exact list is the header of shared/src/contracts/mis.js). A search is a POST; ids are random UUIDs; no patient data in a URL or a log.
import express from "express";
import { answerQueryRequest, myScorecardsSearchRequest, queriesSearchRequest, queryIdParams, raiseQueryRequest, scorecardIdParams, scorecardsSearchRequest } from "@his/shared/contracts/mis";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { requireAnyOf } from "../access.js";
import * as svc from "./scorecards.service.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });

export function scorecardsRoutes({ prisma, now }) {
  const own = requirePermission("mis.scorecard.own", { hospitalWide: true });
  const manage = requirePermission("mis.monthly.manage", { hospitalWide: true });
  const anyScorecard = requireAnyOf(["mis.monthly.manage", "mis.scorecard.all", "mis.scorecard.department", "mis.scorecard.own"]);
  const listScope = requireAnyOf(["mis.monthly.manage", "mis.scorecard.all", "mis.scorecard.department"]);
  // The path's id is part of what the key stands for.
  const withId = (scope) => (req, res, next) => {
    res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
    next();
  };
  return express
    .Router()
    .post("/scorecards/mine/search", own, validate({ body: myScorecardsSearchRequest }), async (req, res) => {
      res.json(await svc.searchMine({ prisma, caller: callerOf(req), body: req.body, now }));
    })
    .post("/scorecards/search", listScope, validate({ body: scorecardsSearchRequest }), async (req, res) => {
      res.json(await svc.search({ prisma, caller: callerOf(req), body: req.body, now }));
    })
    .get("/scorecards/:id", anyScorecard, validate({ params: scorecardIdParams }), async (req, res) => {
      res.json(await svc.getScorecard({ prisma, caller: callerOf(req), id: req.params.id, now }));
    })
    .post("/scorecards/:id/queries", own, validate({ params: scorecardIdParams, body: raiseQueryRequest }), requireIdempotencyKey(svc.QUERY_SCOPE), withId(svc.QUERY_SCOPE), async (req, res) => {
      const out = await svc.raiseQuery({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, id: req.params.id, body: req.body, now });
      req.log.info({ action: "scorecard-query-raised", replayed: out.replayed }, "Scorecard query raised");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json(out.answer);
    })
    .post("/scorecard-queries/search", manage, validate({ body: queriesSearchRequest }), async (req, res) => {
      res.json(await svc.searchQueries({ prisma, body: req.body }));
    })
    .post("/scorecard-queries/:id/answer", manage, validate({ params: queryIdParams, body: answerQueryRequest }), requireIdempotencyKey(svc.ANSWER_SCOPE), withId(svc.ANSWER_SCOPE), async (req, res) => {
      const out = await svc.answerQuery({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, id: req.params.id, body: req.body, now });
      req.log.info({ action: "scorecard-query-answered", replayed: out.replayed }, "Scorecard query answered");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json(out.answer);
    });
}
