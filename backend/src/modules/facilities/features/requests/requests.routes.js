// Maintenance requests, priority limits and the form pickers under /facilities (the paths and shapes are the header of shared/src/contracts/facilities.js).
//   POST /requests (IK)  POST /requests/search  POST /requests/mine/search  POST /requests/work/search  POST /requests/sign-off/search  GET /requests/counts  GET /requests/:id
//   PUT /requests/:id/photo (raw body)  GET /requests/:id/photo  POST /requests/:id/{assign,reassign,start,waiting-parts,done,sign-off,close,cancel}
//   POST /escalations/search  GET /limits  PUT /limits/:priority  GET /lookups  POST /lookups/assets  POST /lookups/staff
// Fixed words (/requests/counts, /requests/mine ...) are mounted before /requests/:id. The photo route reads its own body (up to 2 MB, any Content-Type: the bytes are recognised by their
// magic bytes); app.js leaves that one path to it, so every other route keeps the 100 kb JSON limit.
import express from "express";
import {
  assignRequest,
  cancelRequest,
  closeWithoutSignOffRequest,
  escalationsSearchRequest,
  limitPriorityParams,
  lookupAssetsRequest,
  mineSearchRequest,
  raiseRequest,
  reassignRequest,
  requestIdParams,
  requestsSearchRequest,
  signOffRequest,
  signOffSearchRequest,
  staffPickerRequest,
  startRequest,
  updateLimitRequest,
  waitingPartsRequest,
  workDoneRequest,
  workSearchRequest,
  PHOTO_EXTENSIONS,
  PHOTO_MAX_BYTES,
} from "@his/shared/contracts/facilities";
import { PROBLEM } from "@his/shared/problems";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { loadCaller } from "../../internal/facilities-common.js";
import { MAINTENANCE_RECORD, REQUEST_MANAGE } from "../../internal/requests-scope.js";
import * as svc from "./requests.service.js";

const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");

/** Any of the permissions is enough (the codes are checked against the registry when the router is built). */
const anyOf = (...codes) => {
  for (const code of codes) requirePermission(code);
  return (req, res, next) => {
    const scope = codes.map((c) => req.auth?.permissions?.get(c)).find(Boolean);
    if (!scope) throw problems.forbidden();
    res.locals.scope = scope;
    next();
  };
};

/** The raw body of the photo route: bytes, whatever the Content-Type; more than 2 MB is photo_too_large; an encoded (compressed) body is refused. */
function rawPhotoBody() {
  const parse = express.raw({ type: () => true, limit: PHOTO_MAX_BYTES, inflate: false });
  return (req, res, next) =>
    parse(req, res, (err) => {
      if (!err) return next();
      if (err.type === "entity.too.large") return next(new HttpProblem(413, PROBLEM.PHOTO_TOO_LARGE, "The photo is larger than 2 MB", { limit: PHOTO_MAX_BYTES }));
      if (err.type === "encoding.unsupported") return next(new HttpProblem(415, PROBLEM.PHOTO_NOT_IMAGE, "Send the photo as it is, not compressed"));
      return next(err);
    });
}

export function requestsRoutes({ prisma, now }) {
  const queue = requirePermission("facilities.request.read", { hospitalWide: true });
  const manage = requirePermission(REQUEST_MANAGE);
  const work = requirePermission("facilities.request.work");
  const limitsRead = anyOf("facilities.request.read", "facilities.limits.manage");
  const limitsManage = requirePermission("facilities.limits.manage", { hospitalWide: true });
  const staffPicker = anyOf(MAINTENANCE_RECORD, REQUEST_MANAGE);
  const caller = async (req, res, next) => {
    res.locals.caller = await loadCaller(prisma, req);
    next();
  };
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, id: req.params.id, now });
  const act = (name, log) => async (req, res) => {
    const out = await svc[name]({ ...base(req, res), body: req.body });
    req.log.info({ action: log, requestId: req.params.id }, "Maintenance request changed");
    res.json(out);
  };
  const withId = validate({ params: requestIdParams });
  return express
    .Router()
    .post("/requests", validate({ body: raiseRequest }), requireIdempotencyKey(svc.REQUEST_SCOPE), caller, async (req, res) => {
      const out = await svc.raiseRequest({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, idem: res.locals.idempotency, body: req.body, now });
      req.log.info({ action: "facilities-request-raised", requestId: out.request.id, number: out.request.number, replayed: out.replayed }, "Maintenance request raised");
      replay(res, out);
      res.status(out.status).json({ request: out.request });
    })
    .post("/requests/search", queue, validate({ body: requestsSearchRequest }), async (req, res) => {
      res.json(await svc.searchQueue({ prisma, body: req.body, now }));
    })
    .post("/requests/mine/search", validate({ body: mineSearchRequest }), caller, async (req, res) => {
      res.json(await svc.searchMine({ prisma, caller: res.locals.caller, body: req.body, now }));
    })
    .post("/requests/work/search", work, validate({ body: workSearchRequest }), caller, async (req, res) => {
      res.json(await svc.searchWork({ prisma, caller: res.locals.caller, body: req.body, now }));
    })
    .post("/requests/sign-off/search", validate({ body: signOffSearchRequest }), caller, async (req, res) => {
      res.json(await svc.searchSignOff({ prisma, caller: res.locals.caller, body: req.body, now }));
    })
    .get("/requests/counts", caller, async (req, res) => {
      res.json(await svc.counts({ prisma, caller: res.locals.caller }));
    })
    .get("/requests/:id", withId, caller, async (req, res) => {
      res.json(await svc.getRequest({ prisma, caller: res.locals.caller, id: req.params.id, now }));
    })
    .put("/requests/:id/photo", withId, rawPhotoBody(), caller, async (req, res) => {
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const out = await svc.putPhoto({ ...base(req, res), bytes });
      req.log.info({ action: "facilities-request-photo-added", requestId: req.params.id, byteSize: out.byteSize }, "Photo added to a maintenance request");
      res.json(out);
    })
    .get("/requests/:id/photo", withId, caller, async (req, res) => {
      const photo = await svc.getPhoto({ prisma, caller: res.locals.caller, id: req.params.id });
      res.set({
        "Content-Type": photo.mediaType,
        "Content-Length": String(photo.bytes.length),
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `inline; filename="request-photo.${PHOTO_EXTENSIONS[photo.mediaType]}"`,
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
      });
      res.status(200).end(photo.bytes);
    })
    .post("/requests/:id/assign", manage, validate({ params: requestIdParams, body: assignRequest }), caller, act("assignRequest", "facilities-request-assigned"))
    .post("/requests/:id/reassign", manage, validate({ params: requestIdParams, body: reassignRequest }), caller, act("reassignRequest", "facilities-request-reassigned"))
    .post("/requests/:id/start", work, validate({ params: requestIdParams, body: startRequest }), caller, act("startRequest", "facilities-request-started"))
    .post("/requests/:id/waiting-parts", work, validate({ params: requestIdParams, body: waitingPartsRequest }), caller, act("waitingPartsRequest", "facilities-request-waiting-parts"))
    .post("/requests/:id/done", work, validate({ params: requestIdParams, body: workDoneRequest }), caller, act("workDoneRequest", "facilities-request-done"))
    .post("/requests/:id/sign-off", validate({ params: requestIdParams, body: signOffRequest }), caller, act("signOffRequest", "facilities-request-signed-off"))
    .post("/requests/:id/close", manage, validate({ params: requestIdParams, body: closeWithoutSignOffRequest }), caller, act("closeWithoutSignOffRequest", "facilities-request-closed"))
    .post("/requests/:id/cancel", validate({ params: requestIdParams, body: cancelRequest }), caller, act("cancelRequest", "facilities-request-cancelled"))
    .post("/escalations/search", queue, validate({ body: escalationsSearchRequest }), async (req, res) => {
      res.json(await svc.searchEscalations({ prisma, body: req.body, now }));
    })
    .get("/limits", limitsRead, async (req, res) => {
      res.json(await svc.getLimits({ prisma }));
    })
    .put("/limits/:priority", limitsManage, validate({ params: limitPriorityParams, body: updateLimitRequest }), async (req, res) => {
      const out = await svc.updateLimit({ prisma, ctx: requestContext(req, res), priority: req.params.priority, body: req.body });
      req.log.info({ action: "facilities-limit-changed", priority: req.params.priority }, "Maintenance limit changed");
      res.json(out);
    })
    .get("/lookups", caller, async (req, res) => {
      res.json(await svc.lookups({ prisma, caller: res.locals.caller }));
    })
    .post("/lookups/assets", validate({ body: lookupAssetsRequest }), caller, async (req, res) => {
      res.json(await svc.lookupAssets({ prisma, caller: res.locals.caller, body: req.body }));
    })
    .post("/lookups/staff", staffPicker, validate({ body: staffPickerRequest }), async (req, res) => {
      res.json(await svc.lookupStaff({ prisma, body: req.body }));
    });
}
