// The visit outcome (spec slice 7, section 4). Logged: ids, the kind and the
// action, never names, reasons or diagnoses.
//   GET /opd/visits/:id/outcome  opd.outcome.read   the outcome; the clinical parts only for holders of opd.note.read
//   PUT /opd/visits/:id/outcome  opd.outcome.write  the visit's own doctor, while the visit is IN_CONSULTATION
//   GET /opd/follow-ups?date=    opd.followup.read  who is expected back on a date (default today)
//   GET /opd/referrals?status=   opd.referral.read  referrals, OPEN by default (no reason)
// opd.outcome.write is accepted for any scope (the visit's own doctor is the
// real gate: anyone else's visit is a 404); the reads are hospital-wide.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { followUpsQuery, putOutcomeRequest, referralsQuery } from "@his/shared/contracts/outcome";
import { opdNoQuery, visitIdParams } from "@his/shared/contracts/opd";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { followUps } from "../follow-ups/follow-ups.service.js";
import { listReferrals } from "../referrals/referrals.service.js";
import { seesClinical } from "./outcome.policy.js";
import { getOutcome, putOutcome } from "./outcome.service.js";

export function outcomeRoutes({ prisma, now }) {
  const write = requirePermission("opd.outcome.write");
  const read = requirePermission("opd.outcome.read", { hospitalWide: true });
  const followUpRead = requirePermission("opd.followup.read", { hospitalWide: true });
  const referralRead = requirePermission("opd.referral.read", { hospitalWide: true });

  return express
    .Router()
    .get("/visits/:id/outcome", read, validate({ params: visitIdParams, query: opdNoQuery }), async (req, res) => {
      res.json(await getOutcome({ prisma, ctx: requestContext(req, res), visitId: req.params.id, clinical: seesClinical(req.auth) }));
    })
    .put("/visits/:id/outcome", write, validate({ params: visitIdParams, body: putOutcomeRequest }), async (req, res) => {
      const out = await putOutcome({ prisma, ctx: requestContext(req, res), visitId: req.params.id, staffId: req.auth.staffId ?? null, body: req.body, now: now() });
      req.log.info({ action: "opd-outcome-recorded", visitId: req.params.id, kind: req.body.kind }, "OPD visit outcome recorded");
      res.json(out);
    })
    .get("/follow-ups", followUpRead, validate({ query: followUpsQuery }), async (req, res) => {
      res.json(await followUps(prisma, res.locals.query.date ?? hospitalDate(now())));
    })
    .get("/referrals", referralRead, validate({ query: referralsQuery }), async (req, res) => {
      res.json(await listReferrals(prisma, res.locals.query.status));
    });
}
