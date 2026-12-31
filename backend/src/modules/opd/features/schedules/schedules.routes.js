// Doctors' schedules (slice 18, spec A8). All hospital-wide grants. Logged: ids, codes and the
// action, never a reason.
//   GET  /opd/schedules?departmentId=&doctorStaffId=      opd.schedule.read
//   POST /opd/schedules/sessions                          opd.schedule.manage (Idempotency-Key)
//   POST /opd/schedules/sessions/:id/end                  opd.schedule.manage  { session, affected }
//   POST /opd/schedules/unavailable                       opd.schedule.manage (Idempotency-Key)  { unavailable, affected }
//   POST /opd/schedules/unavailable/:id/withdraw          opd.schedule.manage
//   POST /opd/schedules/impact                            opd.schedule.manage  { affected } (nothing is written)
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import {
  addSessionRequest,
  addUnavailableRequest,
  endSessionRequest,
  impactRequest,
  schedulesQuery,
  sessionIdParams,
  unavailableIdParams,
  withdrawUnavailableRequest,
} from "@his/shared/contracts/appointments";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import {
  ADD_SESSION_SCOPE,
  ADD_UNAVAILABLE_SCOPE,
  addSession,
  addUnavailable,
  endSessionOf,
  listSchedules,
  scheduleImpact,
  withdrawUnavailableOf,
} from "./schedules.service.js";

export function schedulesRoutes({ prisma, now }) {
  const hospitalWide = { hospitalWide: true };
  const read = requirePermission("opd.schedule.read", hospitalWide);
  const manage = requirePermission("opd.schedule.manage", hospitalWide);
  const today = () => hospitalDate(now());

  return express
    .Router()
    .get("/schedules", read, validate({ query: schedulesQuery }), async (req, res) => {
      const q = res.locals.query;
      res.json(await listSchedules(prisma, { today: today(), departmentId: q.departmentId ?? null, doctorStaffId: q.doctorStaffId ?? null }));
    })
    .post("/schedules/sessions", manage, validate({ body: addSessionRequest }), requireIdempotencyKey(ADD_SESSION_SCOPE), async (req, res) => {
      const at = now();
      const out = await addSession({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body, now: at, today: hospitalDate(at) });
      req.log.info({ action: "opd-session-added", sessionId: out.session.id, replayed: out.replayed }, "doctor session added");
      res.setHeader("Location", `/api/v1/opd/schedules?doctorStaffId=${out.session.doctor.staffId}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ session: out.session });
    })
    .post("/schedules/sessions/:id/end", manage, validate({ params: sessionIdParams, body: endSessionRequest }), async (req, res) => {
      const out = await endSessionOf({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, today: today() });
      req.log.info({ action: "opd-session-ended", sessionId: out.session.id, affected: out.affected }, "doctor session ended");
      res.json(out);
    })
    .post("/schedules/unavailable", manage, validate({ body: addUnavailableRequest }), requireIdempotencyKey(ADD_UNAVAILABLE_SCOPE), async (req, res) => {
      const out = await addUnavailable({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body, today: today() });
      req.log.info({ action: "opd-unavailable-added", unavailableId: out.unavailable.id, affected: out.affected, replayed: out.replayed }, "doctor unavailability added");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ unavailable: out.unavailable, affected: out.affected });
    })
    .post("/schedules/unavailable/:id/withdraw", manage, validate({ params: unavailableIdParams, body: withdrawUnavailableRequest }), async (req, res) => {
      const out = await withdrawUnavailableOf({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, today: today() });
      req.log.info({ action: "opd-unavailable-withdrawn", unavailableId: out.unavailable.id }, "doctor unavailability withdrawn");
      res.json(out);
    })
    .post("/schedules/impact", manage, validate({ body: impactRequest }), async (req, res) => {
      res.json(await scheduleImpact({ prisma, body: req.body, today: today() }));
    });
}
