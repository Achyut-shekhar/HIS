// Ward rounds (slice 19, W9) and the chart's summary (W10). Paths under /api/v1/inpatient.
//   GET /rounds?date=&departmentId=       inpatient.rounds.oversee   who has not been seen today, per patient (HOD: own department; MS: all; the ICU doctor, per unit: the unit's patients)
//   GET /admissions/:id/chart             inpatient.chart.read       the chart's banner; logged as an access to the admission
import express from "express";
import { admissionIdParams, wardRoundsQuery } from "@his/shared/contracts/ward-care";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { callerOf } from "../../internal/common.js";
import { CARE, requireChartRead } from "../../internal/ward-care.js";
import { getChart } from "./chart.service.js";
import { wardRounds } from "./ward-rounds.service.js";

export function wardRoundsRoutes({ prisma, now, extra = null, chartExtra = null }) {
  return express
    .Router()
    .get("/rounds", requirePermission(CARE.OVERSEE), validate({ query: wardRoundsQuery }), async (req, res) => {
      res.json(await wardRounds({ prisma, caller: callerOf(req), query: res.locals.query, now: now(), extra }));
    })
    .get("/admissions/:id/chart", requireChartRead(), validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await getChart({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, now: now(), chartExtra }));
    });
}
