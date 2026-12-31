// The emergency desk and the board. Logged: ids and codes, never names.
//   POST /ed/cases                    ed.case.register (Idempotency-Key)
//   POST /ed/board                    ed.case.read
//   GET  /ed/today                    ed.case.read
//   GET  /ed/cases/:id                ed.case.read
//   GET  /ed/options                  ed.case.register or ed.disposition.record (the panels and departments the forms offer)
//   GET  /ed/departments/:id/doctors  ed.disposition.record
//   GET  /ed/witnesses                ed.disposition.record
// Grants may be for the emergency unit only: a case outside the caller's scope is a 404.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { emptyRequest } from "@his/shared/contracts/common";
import { boardSearchRequest, edCaseIdParams, registerCaseRequest } from "@his/shared/contracts/emergency";
import { z } from "zod";
import { requirePermission } from "#platform/authz/permissions.js";
import { problems } from "#platform/http/problem.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { board, departmentDoctors, edOptions, getCase, registerCase, REGISTER_CASE_SCOPE, todayCounts, witnesses } from "./cases.service.js";

const departmentParams = z.object({ id: z.uuid() }).strict();

export function casesRoutes({ prisma, now }) {
  const register = requirePermission("ed.case.register");
  const read = requirePermission("ed.case.read");
  const dispose = requirePermission("ed.disposition.record");
  // The department list the Admit and To OPD forms offer is read by the desk and by the doctor who disposes.
  const registerOrDispose = (req, res, next) => {
    const perms = req.auth?.permissions;
    if (!perms?.get("ed.case.register") && !perms?.get("ed.disposition.record")) throw problems.forbidden();
    next();
  };
  return express
    .Router()
    .post("/cases", register, validate({ body: registerCaseRequest }), requireIdempotencyKey(REGISTER_CASE_SCOPE), async (req, res) => {
      const at = now();
      const out = await registerCase({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body, scope: res.locals.scope, now: at, today: hospitalDate(at) });
      req.log.info({ action: "ed-case-registered", encounterId: out.case.encounterId, kind: req.body.patient.kind, replayed: out.replayed }, "Emergency arrival registered");
      res.setHeader("Location", `/api/v1/ed/cases/${out.case.encounterId}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ case: out.case });
    })
    .post("/board", read, validate({ body: boardSearchRequest }), async (req, res) => {
      const at = now();
      res.json(await board({ prisma, scope: res.locals.scope, body: req.body, now: at, today: hospitalDate(at) }));
    })
    .get("/today", read, validate({ query: emptyRequest }), async (req, res) => {
      res.json(await todayCounts({ prisma, scope: res.locals.scope, today: hospitalDate(now()) }));
    })
    .get("/options", registerOrDispose, validate({ query: emptyRequest }), async (req, res) => {
      res.json(await edOptions({ prisma, now: now() }));
    })
    .get("/departments/:id/doctors", dispose, validate({ params: departmentParams, query: emptyRequest }), async (req, res) => {
      res.json(await departmentDoctors({ prisma, departmentId: req.params.id, now: now() }));
    })
    .get("/witnesses", dispose, validate({ query: emptyRequest }), async (req, res) => {
      res.json(await witnesses(prisma));
    })
    .get("/cases/:id", read, validate({ params: edCaseIdParams, query: emptyRequest }), async (req, res) => {
      const at = now();
      res.json(await getCase({ prisma, ctx: requestContext(req, res), encounterId: req.params.id, scope: res.locals.scope, now: at, today: hospitalDate(at), staffId: req.auth.staffId ?? null }));
    });
}
