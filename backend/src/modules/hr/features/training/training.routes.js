// Training under /hr (slice 31, Hospital HR 6; the paths and shapes are the header of shared/src/contracts/hr-lifecycle.js). Permissions are checked here; the scope of the person or the
// session is narrowed in the service (a head of department reads their own department, the nursing superintendent nursing staff). Searches over people are POSTs: no name in a URL.
// My training takes the staff id from the session. A guessed id answers 404.
import express from "express";
import {
  bookAttendeesRequest,
  cancelSessionRequest,
  completionIdParams,
  courseIdParams,
  coursesQuery,
  createCourseRequest,
  createRequirementRequest,
  createSessionRequest,
  dueSearchRequest,
  externalCompletionRequest,
  recordAttendanceRequest,
  removeAttendeesRequest,
  requirementIdParams,
  sessionIdParams,
  sessionsQuery,
  staffIdParams,
  staffPickerRequest,
  updateCourseRequest,
  updateSessionRequest,
  voidCompletionRequest,
} from "@his/shared/contracts/hr-lifecycle";
import { emptyRequest } from "@his/shared/contracts/common";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { requireAnyPermission } from "../workforce/roster.routes.js";
import * as svc from "./training.service.js";

export function trainingRoutes({ prisma, now }) {
  const read = requirePermission("hr.training.read");
  const manage = requirePermission("hr.training.manage");
  const pickers = requireAnyPermission("hr.training.manage", "hr.exit.manage");
  const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
  const caller = (req) => svc.callerOf(req);
  return express
    .Router()
    // ---- Courses and the mandatory list
    .get("/training/courses", read, validate({ query: coursesQuery }), async (req, res) => {
      res.json(await svc.listCourses({ prisma, query: res.locals.query }));
    })
    .post("/training/courses", manage, validate({ body: createCourseRequest }), requireIdempotencyKey(svc.COURSE_SCOPE), async (req, res) => {
      const out = await svc.createCourse({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body });
      replay(res, out);
      res.status(out.status).json({ course: out.course });
    })
    .patch("/training/courses/:id", manage, validate({ params: courseIdParams, body: updateCourseRequest }), async (req, res) => {
      res.json(await svc.updateCourse({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body }));
    })
    .get("/training/requirements", read, async (req, res) => {
      res.json(await svc.listRequirements({ prisma }));
    })
    .post("/training/requirements", manage, validate({ body: createRequirementRequest }), requireIdempotencyKey(svc.REQUIREMENT_SCOPE), async (req, res) => {
      const out = await svc.createRequirement({ prisma, ctx: requestContext(req, res), caller: caller(req), idem: res.locals.idempotency, body: req.body });
      replay(res, out);
      res.status(out.status).json({ requirement: out.requirement });
    })
    .post("/training/requirements/:id/remove", manage, validate({ params: requirementIdParams, body: emptyRequest }), async (req, res) => {
      res.json(await svc.removeRequirement({ prisma, ctx: requestContext(req, res), caller: caller(req), id: req.params.id }));
    })
    .get("/training/lookups", read, async (req, res) => {
      res.json(await svc.lookups({ prisma, caller: caller(req) }));
    })
    // ---- Sessions
    .get("/training/sessions", read, validate({ query: sessionsQuery }), async (req, res) => {
      res.json(await svc.listSessions({ prisma, query: res.locals.query }));
    })
    .post("/training/sessions", manage, validate({ body: createSessionRequest }), requireIdempotencyKey(svc.SESSION_SCOPE), async (req, res) => {
      const out = await svc.createSession({ prisma, ctx: requestContext(req, res), caller: caller(req), idem: res.locals.idempotency, body: req.body, now });
      replay(res, out);
      res.status(out.status).json({ session: out.session });
    })
    .get("/training/sessions/:id", read, validate({ params: sessionIdParams }), async (req, res) => {
      res.json(await svc.getSession({ prisma, caller: caller(req), id: req.params.id, now }));
    })
    .patch("/training/sessions/:id", manage, validate({ params: sessionIdParams, body: updateSessionRequest }), async (req, res) => {
      res.json(await svc.updateSession({ prisma, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, body: req.body, now }));
    })
    .post("/training/sessions/:id/attendees", manage, validate({ params: sessionIdParams, body: bookAttendeesRequest }), requireIdempotencyKey(svc.BOOK_SCOPE), async (req, res) => {
      const out = await svc.bookAttendees({ prisma, ctx: requestContext(req, res), caller: caller(req), idem: res.locals.idempotency, id: req.params.id, body: req.body, now });
      replay(res, out);
      res.json({ session: out.session });
    })
    .post("/training/sessions/:id/attendees/remove", manage, validate({ params: sessionIdParams, body: removeAttendeesRequest }), async (req, res) => {
      res.json(await svc.removeAttendees({ prisma, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, body: req.body, now }));
    })
    .post("/training/sessions/:id/attendance", manage, validate({ params: sessionIdParams, body: recordAttendanceRequest }), async (req, res) => {
      res.json(await svc.recordAttendance({ prisma, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, body: req.body, now }));
    })
    .post("/training/sessions/:id/cancel", manage, validate({ params: sessionIdParams, body: cancelSessionRequest }), async (req, res) => {
      res.json(await svc.cancelSession({ prisma, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, body: req.body, now }));
    })
    // ---- Due, completions, the picker, a person's training
    .post("/training/due/search", read, validate({ body: dueSearchRequest }), async (req, res) => {
      res.json(await svc.searchDue({ prisma, caller: caller(req), body: req.body, now }));
    })
    .post("/training/completions", manage, validate({ body: externalCompletionRequest }), requireIdempotencyKey(svc.COMPLETION_SCOPE), async (req, res) => {
      const out = await svc.recordCertificate({ prisma, ctx: requestContext(req, res), caller: caller(req), idem: res.locals.idempotency, body: req.body, now });
      replay(res, out);
      res.status(out.status).json({ completion: out.completion });
    })
    .post("/training/completions/:id/void", manage, validate({ params: completionIdParams, body: voidCompletionRequest }), async (req, res) => {
      res.json(await svc.voidCompletion({ prisma, ctx: requestContext(req, res), caller: caller(req), id: req.params.id, body: req.body }));
    })
    .post("/training/people/search", pickers, validate({ body: staffPickerRequest }), async (req, res) => {
      res.json(await svc.pickPeople({ prisma, caller: caller(req), body: req.body, now }));
    })
    .get("/staff/:id/training", read, validate({ params: staffIdParams }), async (req, res) => {
      res.json(await svc.staffTraining({ prisma, caller: caller(req), staffId: req.params.id, now }));
    })
    .get("/me/training", async (req, res) => {
      res.json(await svc.myTraining({ prisma, caller: caller(req), now }));
    });
}
