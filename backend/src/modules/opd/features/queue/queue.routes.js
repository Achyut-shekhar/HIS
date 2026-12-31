// The OPD queues (spec slice 3, section 4):
//   GET  /opd/queue/mine        opd.consult.queue  the signed-in doctor's visits today
//   POST /opd/visits/:id/call   opd.consult.queue  WAITING -> IN_CONSULTATION, own visits of today only (else 404 / 409)
//   POST /opd/visits/:id/finish opd.consult.queue  IN_CONSULTATION -> COMPLETED, own visits of today only (else 404 / 409)
//   GET  /opd/queues            opd.queue.read     every doctor's counts today (no patient data), hospital-wide grant
// opd.consult.queue is accepted for any scope, hospital-wide or for a unit:
// a doctor's role may be granted for one unit (hr's doctor eligibility
// accepts either), and every query and step is filtered by the signed-in
// user's own staff record, which is the real gate (anyone else's visit is a
// 404). opd.queue.read shows every doctor's counts, so it needs the grant
// hospital-wide (S12).
// The queue screens poll every 15 s; the doctor's own list is a work list, so
// no per-row access log.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { opdNoQuery, visitIdParams, visitStepRequest } from "@his/shared/contracts/opd";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { seesAmounts } from "../../internal/visit-view.js";
import { allQueues, myQueue, stepVisit } from "./queue.service.js";

export function queueRoutes({ prisma, now }) {
  const consult = requirePermission("opd.consult.queue");
  const queues = requirePermission("opd.queue.read", { hospitalWide: true });

  const step = (name) => async (req, res) => {
    const visit = await stepVisit({
      prisma,
      ctx: requestContext(req, res),
      step: name,
      staffId: req.auth.staffId ?? null,
      id: req.params.id,
      body: req.body,
      today: hospitalDate(now()),
      withAmount: seesAmounts(req.auth),
    });
    req.log.info({ action: `opd-visit-${name}`, visitId: visit.id }, name === "call" ? "patient called in" : "OPD visit finished");
    res.json({ visit });
  };

  return express
    .Router()
    .get("/queue/mine", consult, validate({ query: opdNoQuery }), async (req, res) => {
      const at = now();
      res.json(await myQueue(prisma, { staffId: req.auth.staffId ?? null, today: hospitalDate(at), now: at }));
    })
    .get("/queues", queues, validate({ query: opdNoQuery }), async (req, res) => {
      const at = now();
      res.json(await allQueues(prisma, { today: hospitalDate(at), now: at }));
    })
    .post("/visits/:id/call", consult, validate({ params: visitIdParams, body: visitStepRequest }), step("call"))
    .post("/visits/:id/finish", consult, validate({ params: visitIdParams, body: visitStepRequest }), step("finish"));
}
