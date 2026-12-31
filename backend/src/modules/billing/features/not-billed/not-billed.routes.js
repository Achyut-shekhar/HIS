// Not billed, under /api/v1/billing (shape and exact path in shared/src/contracts/billing-controls.js):
//   GET /not-billed?from=YYYY-MM-DD&to=YYYY-MM-DD   billing.not_billed.read   the three lists for the range (dates only in the URL; at most 93 days); writes a security event
import express from "express";
import { notBilledQuery } from "@his/shared/contracts/billing-controls";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { notBilled } from "./not-billed.service.js";

export function notBilledRoutes({ prisma }) {
  const read = requirePermission("billing.not_billed.read", { hospitalWide: true });
  return express.Router().get("/not-billed", read, validate({ query: notBilledQuery }), async (req, res) => {
    const answer = await notBilled({ prisma, ctx: requestContext(req, res), query: res.locals.query });
    req.log?.info({ action: "not-billed-opened", from: answer.from, to: answer.to, counts: answer.counts }, "not billed opened");
    res.setHeader("Cache-Control", "no-store");
    res.json(answer);
  });
}
