// Device days and ICU occupancy (slice 23, I5), under /api/v1/inpatient. inpatient.device_days.read (hospital-wide for the superintendents,
// per unit for an ICU doctor: own units only, a unit outside is a 404). Numbers only: no patient data anywhere, in the answer, the CSV or a log.
//   GET /device-days?month=&scope=&unitId=       the month per unit
//   GET /device-days/csv?month=&scope=&unitId=   the same rows as a text/csv attachment
import express from "express";
import { deviceDaysQuery } from "@his/shared/contracts/icu";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import { callerOf } from "../../internal/common.js";
import { DEVICE_DAYS_PERMISSION, deviceDays, deviceDaysCsv } from "./device-days.service.js";

export function deviceDaysRoutes({ prisma, now }) {
  const read = requirePermission(DEVICE_DAYS_PERMISSION);
  return express
    .Router()
    .get("/device-days", read, validate({ query: deviceDaysQuery }), async (req, res) => {
      const out = await deviceDays({ prisma, caller: callerOf(req), query: res.locals.query, now: now() });
      req.log.info({ action: "device-days-read", month: out.month, scope: out.scope, units: out.units.length }, "device days read");
      res.json(out);
    })
    .get("/device-days/csv", read, validate({ query: deviceDaysQuery }), async (req, res) => {
      const { filename, csv } = await deviceDaysCsv({ prisma, caller: callerOf(req), query: res.locals.query, now: now() });
      req.log.info({ action: "device-days-exported", month: res.locals.query.month }, "device days exported");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(csv);
    });
}
