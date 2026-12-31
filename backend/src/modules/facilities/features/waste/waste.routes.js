// Biomedical waste under /facilities (the paths and shapes are the header of shared/src/contracts/facilities-compliance.js).
//   POST /waste/entries (IK)  POST /waste/entries/search  POST /waste/entries/:id/correct (IK)  GET /waste/waiting  GET /waste/counts  GET /waste/lookups
//   GET /waste/operators  POST /waste/operators (IK)  PATCH /waste/operators/:id
//   POST /waste/handovers (IK)  POST /waste/handovers/search  GET /waste/handovers/:id  POST /waste/handovers/:id/operator-weight
//   POST /waste/report/daily  POST /waste/report/monthly
// Fixed words (/waste/entries/search, /waste/handovers/search ...) are mounted before the routes with an :id.
import express from "express";
import {
  correctWasteEntryRequest,
  createHandoverRequest,
  createOperatorRequest,
  createWasteEntryRequest,
  handoverIdParams,
  handoverSearchRequest,
  operatorIdParams,
  operatorsQuery,
  operatorWeightRequest,
  updateOperatorRequest,
  wasteDailyReportRequest,
  wasteEntriesSearchRequest,
  wasteEntryIdParams,
  wasteMonthlyReportRequest,
} from "@his/shared/contracts/facilities-compliance";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { loadCaller } from "../../internal/facilities-common.js";
import { WASTE_HANDOVER, WASTE_READ, WASTE_RECORD } from "./waste-scope.js";
import * as svc from "./waste.service.js";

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

export function wasteRoutes({ prisma, now }) {
  const record = requirePermission(WASTE_RECORD);
  const sees = anyOf(WASTE_READ, WASTE_RECORD);
  const seesAny = anyOf(WASTE_READ, WASTE_RECORD, WASTE_HANDOVER);
  const incharge = requirePermission(WASTE_HANDOVER, { hospitalWide: true });
  const readAll = requirePermission(WASTE_READ, { hospitalWide: true });
  const reads = requirePermission(WASTE_READ);
  const caller = async (req, res, next) => {
    res.locals.caller = await loadCaller(prisma, req);
    next();
  };
  return express
    .Router()
    .post("/waste/entries", record, validate({ body: createWasteEntryRequest }), requireIdempotencyKey(svc.ENTRY_SCOPE), caller, async (req, res) => {
      const out = await svc.createEntry({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, idem: res.locals.idempotency, body: req.body, now });
      req.log.info({ action: "facilities-waste-recorded", entryId: out.entry.id, category: out.entry.category, replayed: out.replayed }, "Waste bags recorded");
      replay(res, out);
      res.status(out.status).json({ entry: out.entry });
    })
    .post("/waste/entries/search", sees, validate({ body: wasteEntriesSearchRequest }), caller, async (req, res) => {
      res.json(await svc.searchEntries({ prisma, caller: res.locals.caller, body: req.body, now }));
    })
    .post(
      "/waste/entries/:id/correct",
      record,
      validate({ params: wasteEntryIdParams, body: correctWasteEntryRequest }),
      requireIdempotencyKey(svc.CORRECTION_SCOPE),
      withPathInFingerprint(svc.CORRECTION_SCOPE),
      caller,
      async (req, res) => {
        const out = await svc.correctEntry({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, idem: res.locals.idempotency, id: req.params.id, body: req.body, now });
        req.log.info({ action: "facilities-waste-corrected", entryId: req.params.id, newEntryId: out.entry.id, replayed: out.replayed }, "Waste bags corrected");
        replay(res, out);
        res.status(out.status).json({ voided: out.voided, entry: out.entry });
      },
    )
    .get("/waste/waiting", sees, caller, async (req, res) => {
      res.json(await svc.waiting({ prisma, caller: res.locals.caller, now }));
    })
    .get("/waste/counts", caller, async (req, res) => {
      res.json(await svc.counts({ prisma, caller: res.locals.caller, now }));
    })
    .get("/waste/lookups", seesAny, caller, async (req, res) => {
      res.json(await svc.lookups({ prisma, caller: res.locals.caller }));
    })
    .get("/waste/operators", incharge, validate({ query: operatorsQuery }), async (req, res) => {
      res.json(await svc.listOperators({ prisma, query: res.locals.query }));
    })
    .post("/waste/operators", incharge, validate({ body: createOperatorRequest }), requireIdempotencyKey(svc.OPERATOR_SCOPE), async (req, res) => {
      const out = await svc.createOperator({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body });
      req.log.info({ action: "facilities-waste-operator-added", operatorId: out.operator.id, replayed: out.replayed }, "Waste operator added");
      replay(res, out);
      res.status(out.status).json({ operator: out.operator });
    })
    .patch("/waste/operators/:id", incharge, validate({ params: operatorIdParams, body: updateOperatorRequest }), async (req, res) => {
      const out = await svc.updateOperator({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-waste-operator-changed", operatorId: req.params.id }, "Waste operator changed");
      res.json(out);
    })
    .post("/waste/handovers", incharge, validate({ body: createHandoverRequest }), requireIdempotencyKey(svc.HANDOVER_SCOPE), caller, async (req, res) => {
      const out = await svc.createHandover({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, idem: res.locals.idempotency, body: req.body });
      req.log.info(
        { action: "facilities-waste-handed-over", handoverId: out.handover.id, entries: out.handover.entryCount, leftOut: req.body.leftOut.length, replayed: out.replayed },
        "Waste handed over",
      );
      replay(res, out);
      res.status(out.status).json({ handover: out.handover });
    })
    .post("/waste/handovers/search", readAll, validate({ body: handoverSearchRequest }), caller, async (req, res) => {
      res.json(await svc.searchHandovers({ prisma, caller: res.locals.caller, body: req.body }));
    })
    .get("/waste/handovers/:id", readAll, validate({ params: handoverIdParams }), caller, async (req, res) => {
      res.json(await svc.getHandover({ prisma, caller: res.locals.caller, id: req.params.id }));
    })
    .post("/waste/handovers/:id/operator-weight", incharge, validate({ params: handoverIdParams, body: operatorWeightRequest }), caller, async (req, res) => {
      const out = await svc.addOperatorWeight({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-waste-operator-weight", handoverId: req.params.id }, "Operator weight recorded");
      res.json(out);
    })
    .post("/waste/report/daily", reads, validate({ body: wasteDailyReportRequest }), caller, async (req, res) => {
      res.json(await svc.dailyReport({ prisma, caller: res.locals.caller, body: req.body }));
    })
    .post("/waste/report/monthly", reads, validate({ body: wasteMonthlyReportRequest }), caller, async (req, res) => {
      res.json(await svc.monthlyReport({ prisma, caller: res.locals.caller, body: req.body }));
    });
}
