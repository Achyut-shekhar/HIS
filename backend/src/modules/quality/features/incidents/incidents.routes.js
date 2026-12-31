// The incident reporting API under /api/v1/quality (the exact list is the header of shared/src/contracts/incidents.js). No patient data in a URL or a log: ids are random UUIDs, searches are POSTs,
// and logs carry ids and codes only (never a description, a name or a UHID). A route with a fixed word after /incidents is mounted before /incidents/:id.
import express from "express";
import {
  actionDoneRequest,
  actionDropRequest,
  actionsSearchRequest,
  addActionRequest,
  closeRequest,
  declineRequest,
  dueDateRequest,
  findingsRequest,
  gradeRequest,
  incidentActionIdParams,
  incidentIdParams,
  incidentsSearchRequest,
  investigatorRequest,
  mineSearchRequest,
  noteRequest,
  reportIncidentRequest,
  staffNameQuery,
  workSearchRequest,
} from "@his/shared/contracts/incidents";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./incidents.service.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};
const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");

export function incidentsRoutes({ prisma, now }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  const read = requirePermission(svc.READ_PERMISSION, { hospitalWide: true });
  const manage = requirePermission(svc.MANAGE_PERMISSION, { hospitalWide: true });
  /** A step: runs `fn`, logs the ids and the code of the step only. */
  const step = (name, fn, bodyOf = (req) => req.body) => async (req, res) => {
    const out = await fn({ ...base(req, res), id: req.params.id, body: bodyOf(req) });
    req.log.info({ action: name, incidentId: req.params.id }, "Incident step");
    res.json(out);
  };
  const created = (name, fn, scope) => [
    requireIdempotencyKey(scope),
    withPath(scope),
    async (req, res) => {
      const out = await fn({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: name, incidentId: req.params.id, replayed: out.replayed }, "Incident step");
      replay(res, out);
      res.status(out.status).json({ incident: out.incident });
    },
  ];
  return express
    .Router()
    .post("/incidents", validate({ body: reportIncidentRequest }), requireIdempotencyKey(svc.REPORT_SCOPE), async (req, res) => {
      const out = await svc.report({ ...base(req, res), idem: res.locals.idempotency, body: req.body });
      req.log.info({ action: "incident-reported", incidentId: out.incident.id, replayed: out.replayed }, "Incident reported");
      replay(res, out);
      res.status(out.status).json({ incident: out.incident });
    })
    .post("/incidents/mine/search", validate({ body: mineSearchRequest }), async (req, res) => {
      res.json(await svc.mineSearch({ ...base(req, res), body: req.body }));
    })
    .post("/incidents/work/search", validate({ body: workSearchRequest }), async (req, res) => {
      res.json(await svc.workSearch({ ...base(req, res), body: req.body }));
    })
    .post("/incidents/search", read, validate({ body: incidentsSearchRequest }), async (req, res) => {
      res.json(await svc.incidentsSearch({ ...base(req, res), body: req.body }));
    })
    .get("/incidents/counts", async (req, res) => {
      res.json(await svc.counts(base(req, res)));
    })
    .get("/incidents/lookups", async (req, res) => {
      res.json(await svc.lookups(base(req, res)));
    })
    .get("/incident-people", validate({ query: staffNameQuery }), async (req, res) => {
      res.json(await svc.people({ prisma, caller: callerOf(req), q: res.locals.query.q ?? null }));
    })
    .post("/incident-actions/search", read, validate({ body: actionsSearchRequest }), async (req, res) => {
      res.json(await svc.actionsSearch({ ...base(req, res), body: req.body }));
    })
    .get("/incidents/:id", validate({ params: incidentIdParams }), async (req, res) => {
      res.json(await svc.getIncident({ ...base(req, res), id: req.params.id }));
    })
    .post("/incidents/:id/grade", manage, validate({ params: incidentIdParams, body: gradeRequest }), step("incident-graded", svc.grade))
    .post("/incidents/:id/investigator", manage, validate({ params: incidentIdParams, body: investigatorRequest }), step("incident-investigator-changed", svc.changeInvestigator))
    .post("/incidents/:id/due-date", manage, validate({ params: incidentIdParams, body: dueDateRequest }), step("incident-due-date-changed", svc.changeDueDate))
    .post("/incidents/:id/findings", validate({ params: incidentIdParams, body: findingsRequest }), step("incident-findings-recorded", svc.recordFindings))
    .post("/incidents/:id/actions", validate({ params: incidentIdParams, body: addActionRequest }), ...created("incident-action-added", svc.addAction, svc.ACTION_SCOPE))
    .post("/incidents/:id/notes", validate({ params: incidentIdParams, body: noteRequest }), ...created("incident-note-added", svc.addNote, svc.NOTE_SCOPE))
    .post("/incidents/:id/close", manage, validate({ params: incidentIdParams, body: closeRequest }), step("incident-closed", svc.close))
    .post("/incidents/:id/decline", manage, validate({ params: incidentIdParams, body: declineRequest }), step("incident-declined", svc.decline))
    .post("/incident-actions/:id/done", validate({ params: incidentActionIdParams, body: actionDoneRequest }), async (req, res) => {
      const out = await svc.actionDone({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "incident-action-done", actionId: req.params.id }, "Incident action done");
      res.json(out);
    })
    .post("/incident-actions/:id/drop", manage, validate({ params: incidentActionIdParams, body: actionDropRequest }), async (req, res) => {
      const out = await svc.actionDrop({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "incident-action-dropped", actionId: req.params.id }, "Incident action dropped");
      res.json(out);
    });
}
