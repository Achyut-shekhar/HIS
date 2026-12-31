// Attendance under /hr (slice 30, Hospital HR 4; the paths and shapes are the header of shared/src/contracts/workforce.js). Self-contained: the permission is checked here, the scope of
// the person or the unit in the service. The import route reads its own body (up to 6 MB: the JSON escaping of 2 MB of text); app.js leaves that one path to it.
import express from "express";
import { attendanceSearchRequest, importPunchesRequest, manualPunchRequest, unitIdParams } from "@his/shared/contracts/workforce";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./attendance.service.js";
import { callerOf } from "./roster.service.js";
import { requireAnyPermission } from "./roster.routes.js";

/** The path whose body is read by the route itself (see app.js). */
export const IMPORT_PATH = "/hr/attendance/imports";
export const IMPORT_BODY_LIMIT = "6mb";

export function attendanceRoutes({ prisma, now }) {
  const read = requirePermission("hr.attendance.read");
  const importer = requirePermission("hr.attendance.import");
  const mark = requirePermission("hr.attendance.mark");
  const cardReaders = requireAnyPermission("hr.roster.read", "hr.attendance.read");
  const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
  const bigJson = express.json({ limit: IMPORT_BODY_LIMIT });
  return express
    .Router()
    .post("/attendance/search", read, validate({ body: attendanceSearchRequest }), async (req, res) => {
      res.json(await svc.search({ prisma, caller: callerOf(req), body: req.body, now }));
    })
    .post("/attendance/imports", importer, bigJson, svc.refuseOversizeFile, validate({ body: importPunchesRequest }), requireIdempotencyKey(svc.IMPORT_SCOPE), async (req, res) => {
      const out = await svc.importPunches({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, body: req.body, now });
      replay(res, out);
      res.status(out.status).json({ import: out.import });
    })
    .get("/attendance/imports", importer, async (req, res) => {
      res.json(await svc.listImports({ prisma }));
    })
    .post("/attendance/punches", mark, validate({ body: manualPunchRequest }), requireIdempotencyKey(svc.PUNCH_SCOPE), async (req, res) => {
      const out = await svc.markByHand({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, body: req.body, now });
      replay(res, out);
      res.status(out.status).json({ punch: out.punch });
    })
    .get("/units/:unitId/shift-staff", cardReaders, validate({ params: unitIdParams }), async (req, res) => {
      res.json(await svc.shiftStaff({ prisma, caller: callerOf(req), unitId: req.params.unitId, now }));
    });
}
