// Results, verification, release, amendment and the worklists (spec slice 11, API). Logged: ids and codes, never names or values.
//   POST /lab/worklist/search               lab.worklist.read
//   GET  /lab/tests/:orderItemId            lab.worklist.read
//   PUT  /lab/tests/:orderItemId/result     lab.result.enter
//   POST /lab/tests/:orderItemId/verify     lab.result.verify
//   POST /lab/tests/:orderItemId/release    lab.report.release (Idempotency-Key)
//   POST /lab/tests/:orderItemId/amend      lab.report.amend (Idempotency-Key)
// Every grant is hospital-wide.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { emptyRequest } from "@his/shared/contracts/common";
import { amendRequest, labOrderItemParams, releaseRequest, saveResultRequest, verifyRequest, worklistSearchRequest } from "@his/shared/contracts/lab";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { AMEND_SCOPE, amend, getTest, RELEASE_SCOPE, release, saveResult, searchWorklist, verify } from "./results.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { orderItemId: req.params.orderItemId, ...req.body }) });
  next();
};

export function resultsRoutes({ prisma, now }) {
  const readWorklist = requirePermission("lab.worklist.read", { hospitalWide: true });
  const enter = requirePermission("lab.result.enter", { hospitalWide: true });
  const verifyPermission = requirePermission("lab.result.verify", { hospitalWide: true });
  const releasePermission = requirePermission("lab.report.release", { hospitalWide: true });
  const amendPermission = requirePermission("lab.report.amend", { hospitalWide: true });
  const today = () => hospitalDate(now());
  return express
    .Router()
    .post("/worklist/search", readWorklist, validate({ body: worklistSearchRequest }), async (req, res) => {
      res.json(await searchWorklist({ prisma, tab: req.body.tab, cursor: req.body.cursor, today: today() }));
    })
    .get("/tests/:orderItemId", readWorklist, validate({ params: labOrderItemParams, query: emptyRequest }), async (req, res) => {
      res.json(await getTest({ prisma, ctx: requestContext(req, res), orderItemId: req.params.orderItemId, today: today() }));
    })
    .put("/tests/:orderItemId/result", enter, validate({ params: labOrderItemParams, body: saveResultRequest }), async (req, res) => {
      const out = await saveResult({ prisma, ctx: requestContext(req, res), orderItemId: req.params.orderItemId, body: req.body, today: today() });
      req.log.info({ action: "lab-result-saved", orderItemId: req.params.orderItemId, values: req.body.values.length }, "Lab result saved");
      res.json(out);
    })
    .post("/tests/:orderItemId/verify", verifyPermission, validate({ params: labOrderItemParams, body: verifyRequest }), async (req, res) => {
      const out = await verify({ prisma, ctx: requestContext(req, res), orderItemId: req.params.orderItemId, body: req.body, now: now(), today: today() });
      req.log.info({ action: "lab-result-verified", orderItemId: req.params.orderItemId, released: out.released, critical: out.critical !== null }, "Lab result verified");
      res.json(out);
    })
    .post(
      "/tests/:orderItemId/release",
      releasePermission,
      validate({ params: labOrderItemParams, body: releaseRequest }),
      requireIdempotencyKey(RELEASE_SCOPE),
      withPathInFingerprint(RELEASE_SCOPE),
      async (req, res) => {
        const out = await release({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, orderItemId: req.params.orderItemId, body: req.body, today: today() });
        req.log.info({ action: "lab-report-released", orderItemId: req.params.orderItemId, versionNo: out.report.versionNo, replayed: out.replayed }, "Lab report released");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ test: out.test, report: out.report });
      },
    )
    .post(
      "/tests/:orderItemId/amend",
      amendPermission,
      validate({ params: labOrderItemParams, body: amendRequest }),
      requireIdempotencyKey(AMEND_SCOPE),
      withPathInFingerprint(AMEND_SCOPE),
      async (req, res) => {
        const out = await amend({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, orderItemId: req.params.orderItemId, body: req.body, now: now(), today: today() });
        req.log.info({ action: "lab-report-amended", orderItemId: req.params.orderItemId, versionNo: out.report.versionNo, replayed: out.replayed }, "Lab report amended");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ test: out.test, report: out.report });
      },
    );
}
