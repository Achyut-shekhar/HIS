// Receiving samples (spec slice 11, API). Logged: ids and codes, never names.
//   POST /lab/samples/receive       lab.sample.receive
//   POST /lab/samples/:id/reject    lab.sample.receive (Idempotency-Key)
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { labSampleIdParams, receiveRequest, rejectRequest } from "@his/shared/contracts/lab";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { receive, REJECT_SCOPE, reject } from "./receiving.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function receivingRoutes({ prisma, now }) {
  const may = requirePermission("lab.sample.receive", { hospitalWide: true });
  return express
    .Router()
    .post("/samples/receive", may, validate({ body: receiveRequest }), async (req, res) => {
      const out = await receive({ prisma, ctx: requestContext(req, res), sampleNo: req.body.sampleNo, today: hospitalDate(now()) });
      req.log.info({ action: "lab-sample-received", sampleId: out.sample.id }, "Lab sample received");
      res.json(out);
    })
    .post(
      "/samples/:id/reject",
      may,
      validate({ params: labSampleIdParams, body: rejectRequest }),
      requireIdempotencyKey(REJECT_SCOPE),
      withPathInFingerprint(REJECT_SCOPE),
      async (req, res) => {
        const out = await reject({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
        req.log.info({ action: "lab-sample-rejected", sampleId: out.sample.id, reason: out.sample.rejectReason, replayed: out.replayed }, "Lab sample rejected");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ sample: out.sample, recollection: out.recollection });
      },
    );
}
