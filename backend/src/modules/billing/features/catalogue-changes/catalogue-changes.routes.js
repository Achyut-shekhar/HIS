// Catalogue changes, maker side (spec section 4.6): POST
// /billing/catalogue-changes/check (previews and errors; no key, nothing
// written) and POST /billing/catalogue-changes (submit for approval;
// Idempotency-Key).
//
// Middleware order (each step refuses before the next costs anything):
//   billing.catalogue.propose AND billing.tariff.read, both hospital-wide
//   (the catalogue belongs to the hospital, not to a unit) -> the body (zod)
//   -> (submit) the Idempotency-Key -> work. A catalogue change has no
//   effective date, so there is no date rule; "today" (for the prices in
//   force) is one reading of the app clock per request.
import express from "express";
import { catalogueChangeRequest } from "@his/shared/contracts/billing";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { CATALOGUE_CHANGE_SCOPE, previewCatalogueChange, proposeCatalogueChange } from "./catalogue-changes.service.js";

export function catalogueChangesRoutes({ prisma, now, approvals }) {
  const guards = [
    requirePermission("billing.catalogue.propose", { hospitalWide: true }),
    requirePermission("billing.tariff.read", { hospitalWide: true }),
    validate({ body: catalogueChangeRequest }),
  ];
  return express
    .Router()
    .post("/catalogue-changes/check", ...guards, async (req, res) => {
      res.json(await previewCatalogueChange({ prisma, ctx: requestContext(req, res), body: req.body, today: hospitalDate(now()) }));
    })
    .post("/catalogue-changes", ...guards, requireIdempotencyKey(CATALOGUE_CHANGE_SCOPE), async (req, res) => {
      const out = await proposeCatalogueChange({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        approvals,
        actor: actorFromAuth(req.auth),
        body: req.body,
        today: hospitalDate(now()),
      });
      // Ids and counts only: never codes, names or the note.
      req.log?.info(
        { approvalRequestId: out.resourceId, catalogueChangeId: out.catalogueChangeId, lineCount: out.lineCount, replayed: out.replayed },
        "catalogue change proposed",
      );
      res.setHeader("Location", `/api/v1/approvals/${out.resourceId}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ approvalRequest: out.approvalRequest, catalogueChangeId: out.catalogueChangeId });
    });
}
