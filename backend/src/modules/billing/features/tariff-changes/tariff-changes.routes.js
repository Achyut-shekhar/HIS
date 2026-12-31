// Tariff changes, maker side (spec section 4.3): POST
// /billing/tariff-changes/check (previews and errors; no key, nothing written)
// and POST /billing/tariff-changes (submit for approval; Idempotency-Key).
//
// Middleware order (each step refuses before the next costs anything):
//   propose AND read, both hospital-wide (prices belong to the hospital, not
//   to a unit) -> the body (zod) -> the date rule (today <= effectiveFrom <=
//   today + 366, on the app clock) -> (submit) the Idempotency-Key -> work.
import express from "express";
import { tariffChangeRequest } from "@his/shared/contracts/billing";
import { addDays, hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { BILLING_LIMITS } from "../../billing.limits.js";
import { previewTariffChange, proposeTariffChange, TARIFF_CHANGE_SCOPE } from "./tariff-changes.service.js";

/** One clock reading for the rule and the work; refuses a start before today or more than a year ahead. */
function dateRule(now) {
  return (req, res, next) => {
    const at = now();
    const today = hospitalDate(at);
    const { effectiveFrom } = req.body;
    if (effectiveFrom < today) throw problems.validation([{ field: "effectiveFrom", message: "The change must start today or later" }]);
    if (effectiveFrom > addDays(today, BILLING_LIMITS.maxEffectiveAheadDays)) {
      throw problems.validation([{ field: "effectiveFrom", message: "The change must start within a year" }]);
    }
    res.locals.clock = { now: at, today };
    next();
  };
}

export function tariffChangesRoutes({ prisma, now, approvals }) {
  const guards = [
    requirePermission("billing.tariff.propose", { hospitalWide: true }),
    requirePermission("billing.tariff.read", { hospitalWide: true }),
    validate({ body: tariffChangeRequest }),
    dateRule(now),
  ];
  return express
    .Router()
    .post("/tariff-changes/check", ...guards, async (req, res) => {
      const { today, now: at } = res.locals.clock;
      res.json(await previewTariffChange({ prisma, ctx: requestContext(req, res), body: req.body, today, now: at }));
    })
    .post("/tariff-changes", ...guards, requireIdempotencyKey(TARIFF_CHANGE_SCOPE), async (req, res) => {
      const { today, now: at } = res.locals.clock;
      const out = await proposeTariffChange({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        approvals,
        actor: actorFromAuth(req.auth),
        body: req.body,
        today,
        now: at,
      });
      // Ids and counts only: never amounts, codes or the note.
      req.log?.info({ approvalRequestId: out.resourceId, tariffChangeId: out.tariffChangeId, lineCount: out.lineCount, replayed: out.replayed }, "tariff change proposed");
      res.setHeader("Location", `/api/v1/approvals/${out.resourceId}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ approvalRequest: out.approvalRequest, tariffChangeId: out.tariffChangeId });
    });
}
