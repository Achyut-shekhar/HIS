// Sample collection (spec slice 11, API). Logged: ids, codes and counts, never names.
//   POST /lab/collection/search            lab.sample.collect
//   POST /lab/visits/:encounterId/collect  lab.sample.collect (Idempotency-Key)
//   GET  /lab/samples/:id/label            lab.sample.collect
// Every grant is hospital-wide.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { emptyRequest } from "@his/shared/contracts/common";
import { collectionSearchRequest, collectRequest, labEncounterParams, labSampleIdParams } from "@his/shared/contracts/lab";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { COLLECT_SCOPE, collect, getLabel, searchCollection } from "./collection.service.js";

/** The visit a creating POST is about is in its path, so it joins the key's fingerprint. */
const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { encounterId: req.params.encounterId, ...req.body }) });
  next();
};

export function collectionRoutes({ prisma, now }) {
  const may = requirePermission("lab.sample.collect", { hospitalWide: true });
  const today = () => hospitalDate(now());
  return express
    .Router()
    .post("/collection/search", may, validate({ body: collectionSearchRequest }), async (req, res) => {
      res.json(await searchCollection({ prisma, today: today(), cursor: req.body.cursor }));
    })
    .post(
      "/visits/:encounterId/collect",
      may,
      validate({ params: labEncounterParams, body: collectRequest }),
      requireIdempotencyKey(COLLECT_SCOPE),
      withPathInFingerprint(COLLECT_SCOPE),
      async (req, res) => {
        const out = await collect({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, encounterId: req.params.encounterId, body: req.body, today: today() });
        req.log.info({ action: "lab-samples-collected", encounterId: req.params.encounterId, samples: out.samples.length, replayed: out.replayed }, "Lab samples collected");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ samples: out.samples });
      },
    )
    .get("/samples/:id/label", may, validate({ params: labSampleIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getLabel({ prisma, ctx: requestContext(req, res), id: req.params.id, today: today() }));
    });
}
