// POST /ed/cases/:id/take   ed.treatment.take (no key: the case's version makes a second click a 409)
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { edCaseIdParams, takeCaseRequest } from "@his/shared/contracts/emergency";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { takeCase } from "./treatment.service.js";

export function treatmentRoutes({ prisma, now }) {
  const take = requirePermission("ed.treatment.take");
  return express.Router().post("/cases/:id/take", take, validate({ params: edCaseIdParams, body: takeCaseRequest }), async (req, res) => {
    const at = now();
    const out = await takeCase({ prisma, ctx: requestContext(req, res), encounterId: req.params.id, body: req.body, scope: res.locals.scope, now: at, today: hospitalDate(at), staffId: req.auth.staffId ?? null });
    req.log.info({ action: "ed-case-taken", encounterId: req.params.id }, "Emergency case taken");
    res.status(out.status).json({ case: out.case });
  });
}
