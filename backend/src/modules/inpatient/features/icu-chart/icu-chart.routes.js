// The hourly ICU chart (slice 23, I2). Paths under /api/v1/inpatient; no patient data in a URL or a log (ids are UUIDs, logs carry ids and codes).
//   GET  /admissions/:id/icu?to=            inpatient.chart.read           the 24-hour flowsheet
//   POST /admissions/:id/icu-entries        inpatient.icu.chart.record     one hourly entry (Idempotency-Key): observation + ICU row + fluid lines
//   POST /icu-entries/:id/entered-in-error  inpatient.icu.chart.record     the three together, with a reason
import express from "express";
import { admissionIdParams, enteredInErrorRequest, icuEntryIdParams, icuEntryRequest, icuFlowsheetQuery } from "@his/shared/contracts/icu";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf } from "../../internal/common.js";
import { requireChartRead } from "../../internal/ward-care.js";
import * as chart from "./icu-chart.service.js";

/** A creating POST on an admission: the admission's id is part of what the key stands for. */
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function icuChartRoutes({ prisma, now }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  return express
    .Router()
    .get("/admissions/:id/icu", requireChartRead(), validate({ params: admissionIdParams, query: icuFlowsheetQuery }), async (req, res) => {
      res.json(await chart.flowsheet({ ...base(req, res), id: req.params.id, query: res.locals.query }));
    })
    .post("/admissions/:id/icu-entries", requirePermission(chart.ICU_RECORD), validate({ params: admissionIdParams, body: icuEntryRequest }), requireIdempotencyKey(chart.ICU_ENTRY_SCOPE), withPath(chart.ICU_ENTRY_SCOPE), async (req, res) => {
      const out = await chart.recordEntry({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "icu-entry-recorded", admissionId: req.params.id, entryId: out.entry.id, band: out.entry.score.band, replayed: out.replayed }, "ICU entry recorded");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ entry: out.entry });
    })
    .post("/icu-entries/:id/entered-in-error", requirePermission(chart.ICU_RECORD), validate({ params: icuEntryIdParams, body: enteredInErrorRequest }), async (req, res) => {
      const out = await chart.enterEntryInError({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "icu-entry-entered-in-error", entryId: req.params.id }, "ICU entry entered in error");
      res.json(out);
    });
}
