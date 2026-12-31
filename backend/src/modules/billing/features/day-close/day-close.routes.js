// Day close, under /api/v1/billing (spec slice 10, M10 and M12; shapes in shared/src/contracts/billing.js). Every route
// needs billing.day_close, hospital-wide:
//   GET  /day-closes                     closed days, newest first (cursor)
//   GET  /day-closes/preview/:date       the totals, the sessions and whether the date can be closed (or what it stored)
//   POST /day-closes                     close an earlier date (Idempotency-Key)
//   GET  /day-closes/:date/export        the closed day's receipts and refunds as a CSV attachment (logged as an access)
// Logged: the date and the action only, never an amount or a reason.
import express from "express";
import { closeDayRequest, dayCloseDateParams, dayClosesQuery, noQuery } from "@his/shared/contracts/billing";
import { hospitalDate } from "@his/shared/dates";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { closeDay, DAY_CLOSE_SCOPE, exportDay, listDayCloses, previewDay } from "./day-close.service.js";

export function dayCloseRoutes({ prisma, now }) {
  const head = requirePermission("billing.day_close", { hospitalWide: true });
  return express
    .Router()
    .get("/day-closes", head, validate({ query: dayClosesQuery }), async (req, res) => {
      res.json(await listDayCloses(prisma, { cursor: res.locals.query.cursor }));
    })
    .get("/day-closes/preview/:date", head, validate({ params: dayCloseDateParams, query: noQuery }), async (req, res) => {
      res.json(await previewDay(prisma, { businessDate: req.params.date, today: hospitalDate(now()) }));
    })
    .post("/day-closes", head, validate({ body: closeDayRequest }), requireIdempotencyKey(DAY_CLOSE_SCOPE), async (req, res) => {
      const out = await closeDay({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body, today: hospitalDate(now()) });
      req.log?.info({ action: "day-closed", businessDate: out.dayClose.businessDate, replayed: out.replayed }, "day closed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ dayClose: out.dayClose });
    })
    .get("/day-closes/:date/export", head, validate({ params: dayCloseDateParams, query: noQuery }), async (req, res) => {
      const { filename, csv } = await exportDay({ prisma, ctx: requestContext(req, res), businessDate: req.params.date });
      req.log?.info({ action: "day-close-exported", businessDate: req.params.date }, "day close exported");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(csv);
    });
}
