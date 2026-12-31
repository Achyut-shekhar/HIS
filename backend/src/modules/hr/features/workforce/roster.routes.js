// Staffing norms, rosters and my shifts under /hr (slice 30, Hospital HR 3; the paths and shapes are the header of shared/src/contracts/workforce.js).
// Permissions are checked against the scope of the thing in the service: the nursing superintendent keeps unit rosters, a head of department the rosters of their own
// department; a unit's nurses read the published roster of their unit. An id outside the caller's reach is a 404. No staff data in a URL: ids are random UUIDs.
import express from "express";
import {
  addEntriesRequest,
  amendRosterRequest,
  copyRosterRequest,
  createRosterRequest,
  myShiftsQuery,
  publishRosterRequest,
  removeEntriesRequest,
  rosterIdParams,
  rostersQuery,
  setStaffingNormRequest,
  staffingNormsQuery,
} from "@his/shared/contracts/workforce";
import { requirePermission } from "#platform/authz/permissions.js";
import { problems } from "#platform/http/problem.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./roster.service.js";

/** Route guard: the caller holds at least one of the permissions (in any scope; the service narrows to the scope of the thing). */
export const requireAnyPermission = (...codes) => {
  const guards = codes.map((c) => requirePermission(c));
  return (req, res, next) => {
    for (const code of codes) {
      if (req.auth?.permissions?.has(code)) return guards[codes.indexOf(code)](req, res, next);
    }
    throw problems.forbidden();
  };
};

export function rosterRoutes({ prisma, now }) {
  const read = requirePermission("hr.roster.read");
  const write = requirePermission("hr.roster.write");
  const setNorm = requirePermission("hr.staffing_norm.set");
  const normsOrRoster = requireAnyPermission("hr.roster.read", "hr.staffing_norm.set");
  const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
  const caller = (req) => svc.callerOf(req);
  return express
    .Router()
    .get("/roster-scopes", normsOrRoster, async (req, res) => {
      res.json(await svc.listScopes({ prisma, caller: caller(req) }));
    })
    .get("/staffing-norms", normsOrRoster, validate({ query: staffingNormsQuery }), async (req, res) => {
      res.json(await svc.getNorms({ prisma, caller: caller(req), query: res.locals.query, now }));
    })
    .post("/staffing-norms", setNorm, validate({ body: setStaffingNormRequest }), requireIdempotencyKey(svc.SET_NORM_SCOPE), async (req, res) => {
      const out = await svc.setNorm({ prisma, ctx: requestContext(req, res), caller: caller(req), idem: res.locals.idempotency, body: req.body });
      replay(res, out);
      res.status(out.status).json({ norm: out.norm });
    })
    .get("/rosters", read, validate({ query: rostersQuery }), async (req, res) => {
      res.json(await svc.listRosters({ prisma, caller: caller(req), query: res.locals.query, now }));
    })
    .post("/rosters", write, validate({ body: createRosterRequest }), requireIdempotencyKey(svc.CREATE_ROSTER_SCOPE), async (req, res) => {
      const out = await svc.createRoster({ prisma, ctx: requestContext(req, res), caller: caller(req), idem: res.locals.idempotency, body: req.body, now });
      replay(res, out);
      res.setHeader("Location", `/api/v1/hr/rosters/${out.roster.id}`);
      res.status(out.status).json({ roster: out.roster });
    })
    .get("/rosters/:id", read, validate({ params: rosterIdParams }), async (req, res) => {
      res.json(await svc.getRoster({ prisma, caller: caller(req), id: req.params.id, now }));
    })
    .get("/rosters/:id/candidates", write, validate({ params: rosterIdParams }), async (req, res) => {
      res.json(await svc.candidates({ prisma, caller: caller(req), id: req.params.id }));
    })
    .post("/rosters/:id/entries", write, validate({ params: rosterIdParams, body: addEntriesRequest }), requireIdempotencyKey(svc.ADD_ENTRIES_SCOPE), async (req, res) => {
      const out = await svc.addEntries({ prisma, ctx: requestContext(req, res), caller: caller(req), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      replay(res, out);
      res.json({ roster: out.roster });
    })
    .post("/rosters/:id/entries/remove", write, validate({ params: rosterIdParams, body: removeEntriesRequest }), async (req, res) => {
      res.json(await svc.removeEntries({ prisma, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, body: req.body }));
    })
    .post("/rosters/:id/copy-from-previous", write, validate({ params: rosterIdParams, body: copyRosterRequest }), requireIdempotencyKey(svc.COPY_ROSTER_SCOPE), async (req, res) => {
      const out = await svc.copyFromPrevious({ prisma, ctx: requestContext(req, res), caller: caller(req), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      replay(res, out);
      res.json({ roster: out.roster, copied: out.copied, skipped: out.skipped });
    })
    .post("/rosters/:id/publish", write, validate({ params: rosterIdParams, body: publishRosterRequest }), async (req, res) => {
      res.json(await svc.publishRoster({ prisma, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, body: req.body }));
    })
    .post("/rosters/:id/amend", write, validate({ params: rosterIdParams, body: amendRosterRequest }), requireIdempotencyKey(svc.AMEND_ROSTER_SCOPE), async (req, res) => {
      const out = await svc.amendRoster({ prisma, ctx: requestContext(req, res), caller: caller(req), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      replay(res, out);
      res.json({ roster: out.roster });
    })
    .get("/me/shifts", validate({ query: myShiftsQuery }), async (req, res) => {
      res.json(await svc.myShifts({ prisma, caller: caller(req), query: res.locals.query, now }));
    });
}
