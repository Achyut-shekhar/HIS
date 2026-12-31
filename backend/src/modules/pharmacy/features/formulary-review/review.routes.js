// GET /api/v1/pharmacy/formulary-review (slice 29, E9): pharmacy.formulary_review.read, hospital-wide. Read-only.
import express from "express";
import { emptyRequest } from "@his/shared/contracts/common";
import { hospitalDate } from "@his/shared/dates";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import { formularyReview } from "./review.service.js";

export function formularyReviewRoutes({ prisma, now }) {
  return express.Router().get("/formulary-review", requirePermission("pharmacy.formulary_review.read", { hospitalWide: true }), validate({ query: emptyRequest }), async (_req, res) => {
    res.json(await formularyReview({ prisma, today: hospitalDate(now()) }));
  });
}
