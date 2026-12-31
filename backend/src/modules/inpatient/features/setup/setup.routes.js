// Bed setup and room classes and deposits (slice 17, W12). Logged: the route, the op and ids; never a name, a code, a note or a payload.
//   GET  /setup/wards            inpatient.bed_setup.propose or .approve or inpatient.bed.read (hospital-wide)
//   POST /setup/bed-proposals    inpatient.bed_setup.propose (Idempotency-Key): a pending approval request, decided by the medical superintendent
//   GET  /setup/money            inpatient.money_setup.propose or .approve (hospital-wide)
//   POST /setup/money-proposals  inpatient.money_setup.propose (Idempotency-Key): decided by the billing head
// The decision, withdrawing and the inbox are the platform's /approvals routes.
import express from "express";
import { bedSetupRequest, moneySetupRequest, setupMoneyQuery, setupWardsQuery } from "@his/shared/contracts/inpatient-setup";
import { hospitalDate } from "@his/shared/dates";
import { requirePermission } from "#platform/authz/permissions.js";
import { problems } from "#platform/http/problem.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { requireAnyPermission } from "../../internal/common.js";
import { BED_SETUP_SCOPE, MONEY_SETUP_SCOPE, listMoney, listWards, proposeBedSetup, proposeMoneySetup } from "./setup.service.js";

/** Reads are hospital-wide: a grant for some units only does not open the setup lists. */
const hospitalWideAny = (req, res, next) => {
  for (const scope of res.locals.scopes.values()) if (scope.all) return next();
  next(problems.forbidden());
};

export function setupRoutes({ prisma, now, approvals }) {
  const readWards = [requireAnyPermission("inpatient.bed_setup.propose", "inpatient.bed_setup.approve", "inpatient.bed.read"), hospitalWideAny];
  const readMoney = [requireAnyPermission("inpatient.money_setup.propose", "inpatient.money_setup.approve"), hospitalWideAny];
  const answer = (req, res, kind, out) => {
    req.log?.info({ action: "setup-proposed", kind, op: req.body.change.op, approvalRequestId: out.approvalId, replayed: out.replayed }, "inpatient setup proposed");
    res.setHeader("Location", `/api/v1/approvals/${out.approvalId}`);
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json({ approvalId: out.approvalId, pending: out.pending });
  };
  return express
    .Router()
    .get("/setup/wards", ...readWards, validate({ query: setupWardsQuery }), async (req, res) => {
      res.json(await listWards(prisma));
    })
    .post(
      "/setup/bed-proposals",
      requirePermission("inpatient.bed_setup.propose", { hospitalWide: true }),
      validate({ body: bedSetupRequest }),
      requireIdempotencyKey(BED_SETUP_SCOPE),
      async (req, res) => {
        answer(req, res, "bed", await proposeBedSetup({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, today: hospitalDate(now()), body: req.body }));
      },
    )
    .get("/setup/money", ...readMoney, validate({ query: setupMoneyQuery }), async (req, res) => {
      res.json(await listMoney(prisma));
    })
    .post(
      "/setup/money-proposals",
      requirePermission("inpatient.money_setup.propose", { hospitalWide: true }),
      validate({ body: moneySetupRequest }),
      requireIdempotencyKey(MONEY_SETUP_SCOPE),
      async (req, res) => {
        answer(req, res, "money", await proposeMoneySetup({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, today: hospitalDate(now()), body: req.body }));
      },
    );
}
