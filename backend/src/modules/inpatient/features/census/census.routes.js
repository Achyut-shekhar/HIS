// The census screens, under /api/v1/inpatient (spec slice 17 W6, W14; shapes in shared/src/contracts/census.js):
//   GET  /census?from&to           inpatient.census.read         the days, newest first
//   GET  /census/:date?version     inpatient.census.read         one day: counts per ward, the lines, the versions
//   POST /census/:date/rerun       inpatient.census.rerun        Run again (recent authentication, a reason, Idempotency-Key)
// Amounts go only to holders of billing.charge.read. Logged: the date, the version and counts, never a name.
import express from "express";
import { censusDateParams, censusDetailQuery, censusListQuery, censusRerunRequest } from "@his/shared/contracts/census";
import { requireRecentAuth } from "#platform/auth/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf } from "../../internal/common.js";
import { censusDetail, listCensus, RERUN_SCOPE, rerunCensus } from "./census.service.js";

export function censusRoutes({ prisma, now }) {
  const read = requirePermission("inpatient.census.read", { hospitalWide: true });
  const rerun = requirePermission("inpatient.census.rerun", { hospitalWide: true });
  const fresh = requireRecentAuth();
  const withDate = (req, res, next) => {
    res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(RERUN_SCOPE, { date: req.params.date, ...req.body }) });
    next();
  };
  return express
    .Router()
    .get("/census", read, validate({ query: censusListQuery }), async (req, res) => {
      res.json(await listCensus({ prisma, caller: callerOf(req), query: res.locals.query, now: now() }));
    })
    .get("/census/:date", read, validate({ params: censusDateParams, query: censusDetailQuery }), async (req, res) => {
      res.json(await censusDetail({ prisma, caller: callerOf(req), date: req.params.date, version: res.locals.query.version, now: now() }));
    })
    .post("/census/:date/rerun", rerun, fresh, validate({ params: censusDateParams, body: censusRerunRequest }), requireIdempotencyKey(RERUN_SCOPE), withDate, async (req, res) => {
      const out = await rerunCensus({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        date: req.params.date,
        reason: req.body.reason,
        caller: callerOf(req),
        now: now(),
        log: req.log,
      });
      req.log.info({ action: "census-rerun", date: req.params.date, version: out.census.version, changes: out.changes, replayed: out.replayed }, "census run again");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(201).json({ census: out.census, changes: out.changes });
    });
}
