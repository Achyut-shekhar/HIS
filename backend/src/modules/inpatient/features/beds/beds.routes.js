// The bed board and the bed turnaround (spec AD10, AD11), under /api/v1/inpatient. Ward and housekeeping answers carry no money.
//   GET  /beds/board?unitId&bedClass&state&chooseFor   inpatient.bed.read (scope: the units granted)
//   GET  /beds/to-clean?unitId                         inpatient.bed.read
//   POST /beds/:id/block, /unblock                     inpatient.ward.care (the bed's unit)
//   POST /beds/:id/cleaning/start, /cleaning/done      inpatient.housekeeping.work (the bed's unit)
import express from "express";
import { bedIdParams, blockBedRequest, boardQuery, cleaningDoneRequest, startCleaningRequest, toCleanQuery, unblockBedRequest } from "@his/shared/contracts/inpatient";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { callerOf } from "../../internal/common.js";
import * as svc from "./beds.service.js";

export function bedsRoutes({ prisma, now }) {
  const read = requirePermission("inpatient.bed.read");
  const ward = requirePermission("inpatient.ward.care");
  const clean = requirePermission("inpatient.housekeeping.work");
  const args = (req, res) => ({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, caller: callerOf(req), now: now() });
  return express
    .Router()
    .get("/beds/board", read, validate({ query: boardQuery }), async (req, res) => {
      res.json(await svc.board({ prisma, caller: callerOf(req), query: res.locals.query, now: now() }));
    })
    .get("/beds/to-clean", read, validate({ query: toCleanQuery }), async (req, res) => {
      res.json(await svc.toClean({ prisma, caller: callerOf(req), query: res.locals.query, now: now() }));
    })
    .post("/beds/:id/block", ward, validate({ params: bedIdParams, body: blockBedRequest }), async (req, res) => {
      const out = await svc.blockBed(args(req, res));
      req.log.info({ action: "bed-blocked", bedId: req.params.id }, "Bed blocked");
      res.json(out);
    })
    .post("/beds/:id/unblock", ward, validate({ params: bedIdParams, body: unblockBedRequest }), async (req, res) => {
      const out = await svc.unblockBed(args(req, res));
      req.log.info({ action: "bed-unblocked", bedId: req.params.id }, "Bed unblocked");
      res.json(out);
    })
    .post("/beds/:id/cleaning/start", clean, validate({ params: bedIdParams, body: startCleaningRequest }), async (req, res) => {
      const out = await svc.startCleaning(args(req, res));
      req.log.info({ action: "cleaning-started", bedId: req.params.id }, "Bed cleaning started");
      res.json(out);
    })
    .post("/beds/:id/cleaning/done", clean, validate({ params: bedIdParams, body: cleaningDoneRequest }), async (req, res) => {
      const out = await svc.cleaningDone(args(req, res));
      req.log.info({ action: "cleaning-done", bedId: req.params.id }, "Bed ready");
      res.json(out);
    });
}
