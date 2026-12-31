// Stock counts, adjustments and expired stock (slice 29, E8), under /api/v1/pharmacy. Exact paths and shapes: shared/src/contracts/stores.js (header). Logged: ids and numbers.
//   GET /counts, GET /counts/:id   count.do (store's unit) or adjustment.approve      POST /counts (IK), PUT /counts/:id/lines, POST /counts/:id/unrecorded-batches (IK), POST /counts/:id/submit (IK), POST /counts/:id/cancel   count.do (store's unit)
//   GET /adjustments, GET /adjustments/:id   count.do or adjustment.approve      GET /expired   stock.read      POST /expired/write-off (IK)   count.do (store's unit)
import express from "express";
import {
  adjustmentIdParams,
  adjustmentsQuery,
  cancelCountRequest,
  countIdParams,
  countsQuery,
  expiredQuery,
  noteUnrecordedBatchRequest,
  recordCountRequest,
  startCountRequest,
  submitCountRequest,
  writeOffExpiredRequest,
} from "@his/shared/contracts/stores";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as adjustments from "../../internal/adjustments.js";
import { requireAny } from "../store-setup/store-setup.routes.js";
import { adjustmentSummaries, getAdjustment, listAdjustments } from "./adjustments.service.js";
import { cancelCount, COUNT_START_SCOPE, COUNT_SUBMIT_SCOPE, COUNT_UNRECORDED_SCOPE, getCount, listCounts, noteUnrecorded, recordCount, startCount, submitCount } from "./counts.service.js";
import { getExpired, WRITE_OFF_SCOPE, writeOffExpired } from "./expired.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function countsRoutes({ prisma, now, approvals }) {
  const today = () => hospitalDate(now());
  const replayHeader = (res, out) => {
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
  };
  /** { adjustment: AdjustmentSummary | null, approvalRequest: ApprovalSummary | null } of an adjustment row. */
  const adjustmentAnswer = async (req, row) => {
    if (!row) return { adjustment: null, approvalRequest: null };
    const [adjustment] = await adjustmentSummaries(prisma, req.auth, [row]);
    const approvalRequest = row.approvalRequestId ? await approvals.getSummary(prisma, actorFromAuth(req.auth), row.approvalRequestId, { today: today() }) : null;
    return { adjustment, approvalRequest };
  };
  return express
    .Router()
    .get("/counts", requireAny("pharmacy.count.do", "pharmacy.adjustment.approve"), validate({ query: countsQuery }), async (req, res) => {
      res.json(await listCounts({ prisma, caller: req.auth, query: res.locals.query }));
    })
    .post("/counts", requirePermission("pharmacy.count.do"), validate({ body: startCountRequest }), requireIdempotencyKey(COUNT_START_SCOPE), async (req, res) => {
      const out = await startCount({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, caller: req.auth, body: req.body, today: today() });
      req.log?.info({ action: "pharmacy-count-started", countId: out.countId, replayed: out.replayed }, "Stock count started");
      replayHeader(res, out);
      res.setHeader("Location", `/api/v1/pharmacy/counts/${out.countId}`);
      res.status(out.status).json(await getCount({ prisma, caller: req.auth, id: out.countId }));
    })
    .get("/counts/:id", requireAny("pharmacy.count.do", "pharmacy.adjustment.approve"), validate({ params: countIdParams }), async (req, res) => {
      res.json(await getCount({ prisma, caller: req.auth, id: req.params.id }));
    })
    .put("/counts/:id/lines", requirePermission("pharmacy.count.do"), validate({ params: countIdParams, body: recordCountRequest }), async (req, res) => {
      res.json(await recordCount({ prisma, ctx: requestContext(req, res), caller: req.auth, id: req.params.id, body: req.body }));
    })
    .post(
      "/counts/:id/unrecorded-batches",
      requirePermission("pharmacy.count.do"),
      validate({ params: countIdParams, body: noteUnrecordedBatchRequest }),
      requireIdempotencyKey(COUNT_UNRECORDED_SCOPE),
      withPathInFingerprint(COUNT_UNRECORDED_SCOPE),
      async (req, res) => {
        const out = await noteUnrecorded({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, caller: req.auth, id: req.params.id, body: req.body });
        req.log?.info({ action: "pharmacy-count-unrecorded-batch", countId: req.params.id, replayed: out.replayed }, "Unrecorded batch noted");
        replayHeader(res, out);
        res.status(out.status).json(await getCount({ prisma, caller: req.auth, id: req.params.id }));
      },
    )
    .post(
      "/counts/:id/submit",
      requirePermission("pharmacy.count.do"),
      validate({ params: countIdParams, body: submitCountRequest }),
      requireIdempotencyKey(COUNT_SUBMIT_SCOPE),
      withPathInFingerprint(COUNT_SUBMIT_SCOPE),
      async (req, res) => {
        const out = await submitCount({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, caller: req.auth, id: req.params.id, body: req.body, today: today() });
        req.log?.info({ action: "pharmacy-count-submitted", countId: req.params.id, replayed: out.replayed }, "Stock count submitted");
        replayHeader(res, out);
        const { count } = await getCount({ prisma, caller: req.auth, id: req.params.id });
        const row = count.adjustmentId ? await adjustments.adjustmentById(prisma, count.adjustmentId) : null;
        const answer = await adjustmentAnswer(req, row);
        if (answer.approvalRequest) res.setHeader("Location", `/api/v1/approvals/${row.approvalRequestId}`);
        res.status(out.status).json({ count, ...answer });
      },
    )
    .post("/counts/:id/cancel", requirePermission("pharmacy.count.do"), validate({ params: countIdParams, body: cancelCountRequest }), async (req, res) => {
      const out = await cancelCount({ prisma, ctx: requestContext(req, res), caller: req.auth, id: req.params.id, body: req.body });
      req.log?.info({ action: "pharmacy-count-cancelled", countId: req.params.id }, "Stock count cancelled");
      res.json(out);
    })
    .get("/adjustments", requireAny("pharmacy.count.do", "pharmacy.adjustment.approve"), validate({ query: adjustmentsQuery }), async (req, res) => {
      res.json(await listAdjustments({ prisma, caller: req.auth, query: res.locals.query }));
    })
    .get("/adjustments/:id", requireAny("pharmacy.count.do", "pharmacy.adjustment.approve"), validate({ params: adjustmentIdParams }), async (req, res) => {
      res.json(await getAdjustment({ prisma, caller: req.auth, id: req.params.id }));
    })
    .get("/expired", requireAny("pharmacy.stock.read", "pharmacy.count.do"), validate({ query: expiredQuery }), async (req, res) => {
      res.json(await getExpired({ prisma, caller: req.auth, storeCode: res.locals.query.storeCode }));
    })
    .post("/expired/write-off", requirePermission("pharmacy.count.do"), validate({ body: writeOffExpiredRequest }), requireIdempotencyKey(WRITE_OFF_SCOPE), async (req, res) => {
      const out = await writeOffExpired({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, caller: req.auth, body: req.body, today: today() });
      req.log?.info({ action: "pharmacy-expired-write-off-proposed", adjustmentId: out.adjustmentId, replayed: out.replayed }, "Expired stock write-off proposed");
      replayHeader(res, out);
      const row = await adjustments.adjustmentById(prisma, out.adjustmentId);
      const answer = await adjustmentAnswer(req, row);
      if (answer.approvalRequest) res.setHeader("Location", `/api/v1/approvals/${row.approvalRequestId}`);
      res.status(out.status).json(answer);
    });
}
