// Releases of copies under /api/v1/records (paths in shared/src/contracts/records.js):
//   POST /releases/patients/search   records.release.request  find a patient with ended stays (a POST: the search text is patient data)
//   POST /releases                   records.release.request  a request (Idempotency-Key); another officer or the medical superintendent decides in Approvals
//   POST /releases/search            records.release.read     the release log
//   GET  /releases/:id               records.release.read     one request (writes an ACCESS row)
//   POST /releases/:id/cancel        records.release.request  the officer who asked cancels before the decision
//   POST /releases/:id/release       records.release.record    record the release of an APPROVED request
//   GET  /releases/:id/slip          records.release.read     the slip of a RELEASED request
// Logged: ids and the action only.
import express from "express";
import { cancelReleaseRequest, createReleaseRequest, recordReleaseRequest, releaseIdParams, releasePatientSearchRequest, releaseSearchRequest } from "@his/shared/contracts/records";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./releases.service.js";

const withBody = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, req.body) });
  next();
};
const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });

export function releasesRoutes({ prisma, now, approvals, auth, lookupLimit }) {
  const hospitalWide = (code) => requirePermission(code, { hospitalWide: true });
  const REQUEST = hospitalWide("records.release.request");
  const READ = hospitalWide("records.release.read");
  const RECORD = hospitalWide("records.release.record");
  return express
    .Router()
    .post("/releases/patients/search", REQUEST, validate({ body: releasePatientSearchRequest }), lookupLimit.middleware, async (req, res) => {
      // A patient lookup like the patient and appointment searches: it draws on the per-user lookup limit, a first page that finds nothing costs extra, and it is logged (record_lookup).
      const ctx = requestContext(req, res);
      const out = await svc.searchPatients({ prisma, ctx, body: req.body, now: now() });
      if (out.rows.length === 0 && req.body.cursor === undefined) await lookupLimit.penalise(ctx);
      res.json(out);
    })
    .post("/releases", REQUEST, validate({ body: createReleaseRequest }), requireIdempotencyKey(svc.RELEASE_SCOPE), withBody(svc.RELEASE_SCOPE), async (req, res) => {
      const out = await svc.createRelease({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, caller: callerOf(req), body: req.body, now: now(), approvals });
      req.log.info({ action: "release-requested", releaseId: out.release.id, replayed: out.replayed }, "Release of copies requested");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ release: out.release });
    })
    .post("/releases/search", READ, validate({ body: releaseSearchRequest }), async (req, res) => {
      res.json(await svc.searchReleases({ prisma, caller: callerOf(req), body: req.body, now: now() }));
    })
    .get("/releases/:id", READ, validate({ params: releaseIdParams }), async (req, res) => {
      res.json(await svc.getRelease({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, now: now() }));
    })
    .post("/releases/:id/cancel", REQUEST, validate({ params: releaseIdParams, body: cancelReleaseRequest }), async (req, res) => {
      const out = await svc.cancelRelease({
        prisma,
        approvals,
        auth,
        actor: actorFromAuth(req.auth),
        caller: callerOf(req),
        id: req.params.id,
        body: req.body,
        now: now(),
        ip: req.ip,
        requestId: res.locals.requestId ?? null,
      });
      req.log.info({ action: "release-cancelled", releaseId: req.params.id }, "Release request cancelled");
      res.json(out);
    })
    .post("/releases/:id/release", RECORD, validate({ params: releaseIdParams, body: recordReleaseRequest }), async (req, res) => {
      const out = await svc.recordRelease({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, body: req.body, now: now() });
      req.log.info({ action: "release-recorded", releaseId: req.params.id }, "Copies released");
      res.json(out);
    })
    .get("/releases/:id/slip", READ, validate({ params: releaseIdParams }), async (req, res) => {
      res.json(await svc.releaseSlip({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, now: now() }));
    });
}
