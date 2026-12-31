// GET /wards/:unitId/census  inpatient.ward.care (the unit must be one the caller is granted: else 404). No money, no patient page needed.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { censusQuery, unitIdParams } from "@his/shared/contracts/inpatient";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import { callerOf } from "../../internal/common.js";
import { census } from "./wards.service.js";

export function wardsRoutes({ prisma, now }) {
  const ward = requirePermission("inpatient.ward.care");
  return express.Router().get("/wards/:unitId/census", ward, validate({ params: unitIdParams, query: censusQuery }), async (req, res) => {
    const at = now();
    res.json(await census({ prisma, caller: callerOf(req), unitId: req.params.unitId, now: at, today: hospitalDate(at) }));
  });
}
