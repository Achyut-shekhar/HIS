// Charge exceptions, under /api/v1/billing (spec slice 10, M11; shapes in shared/src/contracts/billing.js):
//   GET  /charge-exceptions?status=unresolved|resolved|all   billing.charge.read       the work list (default unresolved); it names the
//                                                            patient (UHID and name) so billing can find the visit, so it is a work
//                                                            list with no per-row access log
//   POST /charge-exceptions/:id/price                        billing.exception.price   post the charge from the tariff (Idempotency-Key)
// Logged: ids only, never the amount.
import express from "express";
import { chargeExceptionIdParams, chargeExceptionsQuery } from "@his/shared/contracts/billing";
import { hospitalDate } from "@his/shared/dates";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { listChargeExceptions, PRICE_EXCEPTION_SCOPE, priceException } from "./charges.service.js";

/** The exception a price is about is in its path, so it joins the key's fingerprint. */
const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { exceptionId: req.params.id }) });
  next();
};

export function chargesRoutes({ prisma, now }) {
  return express
    .Router()
    .get("/charge-exceptions", requirePermission("billing.charge.read", { hospitalWide: true }), validate({ query: chargeExceptionsQuery }), async (req, res) => {
      res.json(await listChargeExceptions(prisma, { status: res.locals.query.status, today: hospitalDate(now()) }));
    })
    .post(
      "/charge-exceptions/:id/price",
      requirePermission("billing.exception.price", { hospitalWide: true }),
      validate({ params: chargeExceptionIdParams }),
      requireIdempotencyKey(PRICE_EXCEPTION_SCOPE),
      withPathInFingerprint(PRICE_EXCEPTION_SCOPE),
      async (req, res) => {
        const out = await priceException({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, id: req.params.id, today: hospitalDate(now()) });
        req.log?.info({ action: "charge-exception-priced", exceptionId: req.params.id, chargeId: out.charge.id, replayed: out.replayed }, "charge exception priced");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ charge: out.charge });
      },
    );
}
