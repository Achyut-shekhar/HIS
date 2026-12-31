// Area cleaning schedules and rounds under /facilities (the paths and shapes are the header of shared/src/contracts/facilities-compliance.js).
//   GET /cleaning/areas  POST /cleaning/areas (IK)  GET /cleaning/areas/:id  PATCH /cleaning/areas/:id  POST /cleaning/areas/:id/slots (IK)  PATCH /cleaning/slots/:id
//   POST /cleaning/rounds/search  GET /cleaning/rounds/:id  POST /cleaning/rounds/:id/{done,inspect,cancel}  POST /cleaning/extra (IK)
//   POST /cleaning/compliance/report  GET /cleaning/counts  GET /cleaning/lookups
// Fixed words (/cleaning/rounds/search, /cleaning/counts ...) are mounted before the routes with an :id.
import express from "express";
import {
  areaIdParams,
  areasQuery,
  cancelRoundRequest,
  complianceReportRequest,
  createAreaRequest,
  createSlotRequest,
  doneRoundRequest,
  extraRequest,
  inspectRoundRequest,
  roundIdParams,
  roundsSearchRequest,
  slotIdParams,
  updateAreaRequest,
  updateSlotRequest,
} from "@his/shared/contracts/facilities-compliance";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { loadCaller } from "../../internal/facilities-common.js";
import { CLEAN_MANAGE, CLEAN_READ, CLEAN_REQUEST, CLEAN_WORK } from "./cleaning-scope.js";
import * as svc from "./cleaning.service.js";

const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

/** Any of the permissions is enough (the codes are checked against the registry when the router is built). */
const anyOf = (...codes) => {
  for (const code of codes) requirePermission(code);
  return (req, res, next) => {
    if (!codes.some((c) => req.auth?.permissions?.has(c))) throw problems.forbidden();
    next();
  };
};

export function cleaningRoutes({ prisma, now }) {
  const manage = requirePermission(CLEAN_MANAGE, { hospitalWide: true });
  const reads = anyOf(CLEAN_READ, CLEAN_MANAGE);
  const sees = anyOf(CLEAN_READ, CLEAN_WORK, CLEAN_REQUEST, CLEAN_MANAGE);
  const work = requirePermission(CLEAN_WORK);
  const extra = anyOf(CLEAN_REQUEST, CLEAN_MANAGE);
  const caller = async (req, res, next) => {
    res.locals.caller = await loadCaller(prisma, req);
    next();
  };
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, id: req.params.id, now });
  return express
    .Router()
    .get("/cleaning/areas", reads, validate({ query: areasQuery }), caller, async (req, res) => {
      res.json(await svc.listAreas({ prisma, caller: res.locals.caller, query: res.locals.query }));
    })
    .post("/cleaning/areas", manage, validate({ body: createAreaRequest }), requireIdempotencyKey(svc.AREA_SCOPE), async (req, res) => {
      const out = await svc.createArea({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body });
      req.log.info({ action: "facilities-clean-area-added", areaId: out.area.id, replayed: out.replayed }, "Cleaning area added");
      replay(res, out);
      res.status(out.status).json({ area: out.area });
    })
    .get("/cleaning/areas/:id", reads, validate({ params: areaIdParams }), caller, async (req, res) => {
      res.json(await svc.getArea({ prisma, caller: res.locals.caller, id: req.params.id }));
    })
    .patch("/cleaning/areas/:id", manage, validate({ params: areaIdParams, body: updateAreaRequest }), async (req, res) => {
      const out = await svc.updateArea({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-clean-area-changed", areaId: req.params.id }, "Cleaning area changed");
      res.json(out);
    })
    .post(
      "/cleaning/areas/:id/slots",
      manage,
      validate({ params: areaIdParams, body: createSlotRequest }),
      requireIdempotencyKey(svc.SLOT_SCOPE),
      withPathInFingerprint(svc.SLOT_SCOPE),
      async (req, res) => {
        const out = await svc.createSlot({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, areaId: req.params.id, body: req.body });
        req.log.info({ action: "facilities-clean-slot-added", areaId: req.params.id, slotId: out.slot.id, replayed: out.replayed }, "Cleaning slot added");
        replay(res, out);
        res.status(out.status).json({ slot: out.slot, area: out.area });
      },
    )
    .patch("/cleaning/slots/:id", manage, validate({ params: slotIdParams, body: updateSlotRequest }), async (req, res) => {
      const out = await svc.updateSlot({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-clean-slot-changed", slotId: req.params.id }, "Cleaning slot changed");
      res.json(out);
    })
    .post("/cleaning/rounds/search", sees, validate({ body: roundsSearchRequest }), caller, async (req, res) => {
      res.json(await svc.searchRounds({ prisma, caller: res.locals.caller, body: req.body, now }));
    })
    .get("/cleaning/rounds/:id", sees, validate({ params: roundIdParams }), caller, async (req, res) => {
      res.json(await svc.getRound({ prisma, caller: res.locals.caller, id: req.params.id, now }));
    })
    .post("/cleaning/rounds/:id/done", work, validate({ params: roundIdParams, body: doneRoundRequest }), caller, async (req, res) => {
      const out = await svc.doneRound({ ...base(req, res), body: req.body });
      req.log.info({ action: "facilities-clean-round-done", roundId: req.params.id, late: out.round.late }, "Cleaning round done");
      res.json(out);
    })
    .post("/cleaning/rounds/:id/inspect", manage, validate({ params: roundIdParams, body: inspectRoundRequest }), caller, async (req, res) => {
      const out = await svc.inspectRound({ ...base(req, res), body: req.body });
      req.log.info({ action: "facilities-clean-round-inspected", roundId: req.params.id, result: req.body.result, redoRoundId: out.redo?.id ?? null }, "Cleaning round inspected");
      res.json(out);
    })
    .post("/cleaning/rounds/:id/cancel", manage, validate({ params: roundIdParams, body: cancelRoundRequest }), caller, async (req, res) => {
      const out = await svc.cancelRound({ ...base(req, res), body: req.body });
      req.log.info({ action: "facilities-clean-round-cancelled", roundId: req.params.id }, "Cleaning round cancelled");
      res.json(out);
    })
    .post("/cleaning/extra", extra, validate({ body: extraRequest }), requireIdempotencyKey(svc.EXTRA_SCOPE), caller, async (req, res) => {
      const out = await svc.askForExtra({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, idem: res.locals.idempotency, body: req.body, now });
      req.log.info({ action: "facilities-clean-extra-asked", roundId: out.round.id, urgency: req.body.urgency, replayed: out.replayed }, "Extra cleaning asked for");
      replay(res, out);
      res.status(out.status).json({ round: out.round });
    })
    .post("/cleaning/compliance/report", reads, validate({ body: complianceReportRequest }), caller, async (req, res) => {
      res.json(await svc.complianceReport({ prisma, caller: res.locals.caller, body: req.body, now }));
    })
    .get("/cleaning/counts", caller, async (req, res) => {
      res.json(await svc.counts({ prisma, caller: res.locals.caller, now }));
    })
    .get("/cleaning/lookups", sees, caller, async (req, res) => {
      res.json(await svc.lookups({ prisma, caller: res.locals.caller }));
    });
}
