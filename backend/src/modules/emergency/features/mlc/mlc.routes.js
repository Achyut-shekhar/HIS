// The medico-legal routes. Logged: ids and codes, never what was written.
//   POST /ed/cases/:id/mlc          ed.mlc.write (Idempotency-Key): mark the case and write the first version
//   POST /ed/mlc/:mlcId/versions    ed.mlc.write (Idempotency-Key): a new version of the details
//   POST /ed/mlc/search             ed.mlc.read: the register
//   GET  /ed/mlc/:mlcId             ed.mlc.read, or ed.mlc.write for the case's own doctor: the record, every open logged
// A guessed id outside the caller's scope is a 404: the database shows no row.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { emptyRequest } from "@his/shared/contracts/common";
import { edCaseIdParams, markMlcRequest, mlcIdParams, mlcSearchRequest, mlcVersionRequest } from "@his/shared/contracts/emergency";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { addVersion, getMlc, markMlc, MARK_MLC_SCOPE, MLC_VERSION_SCOPE, searchMlc } from "./mlc.service.js";

const withPathInFingerprint = (scope, param) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { [param]: req.params[param], ...req.body }) });
  next();
};

/** Either permission, for the one read both the readers and the case's doctor make. */
const readOrWrite = (req, res, next) => {
  const perms = req.auth?.permissions;
  if (!perms?.get("ed.mlc.read") && !perms?.get("ed.mlc.write")) throw problems.forbidden();
  next();
};

export function mlcRoutes({ prisma, now }) {
  const write = requirePermission("ed.mlc.write");
  const read = requirePermission("ed.mlc.read");
  return express
    .Router()
    .post("/cases/:id/mlc", write, validate({ params: edCaseIdParams, body: markMlcRequest }), requireIdempotencyKey(MARK_MLC_SCOPE), withPathInFingerprint(MARK_MLC_SCOPE, "id"), async (req, res) => {
      const at = now();
      const out = await markMlc({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, encounterId: req.params.id, body: req.body, scope: res.locals.scope, now: at, today: hospitalDate(at), staffId: req.auth.staffId ?? null });
      req.log.info({ action: "ed-mlc-marked", encounterId: req.params.id, replayed: out.replayed }, "Emergency case marked medico-legal");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ mlc: out.mlc });
    })
    .post("/mlc/search", read, validate({ body: mlcSearchRequest }), async (req, res) => {
      res.json(await searchMlc({ prisma, ctx: requestContext(req, res), body: req.body, scope: res.locals.scope }));
    })
    .post("/mlc/:mlcId/versions", write, validate({ params: mlcIdParams, body: mlcVersionRequest }), requireIdempotencyKey(MLC_VERSION_SCOPE), withPathInFingerprint(MLC_VERSION_SCOPE, "mlcId"), async (req, res) => {
      const out = await addVersion({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, mlcId: req.params.mlcId, body: req.body, scope: res.locals.scope, now: now(), staffId: req.auth.staffId ?? null });
      req.log.info({ action: "ed-mlc-version", mlcId: req.params.mlcId, replayed: out.replayed }, "Medico-legal details updated");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ mlc: out.mlc });
    })
    .get("/mlc/:mlcId", readOrWrite, validate({ params: mlcIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getMlc({ prisma, ctx: requestContext(req, res), mlcId: req.params.mlcId }));
    });
}
