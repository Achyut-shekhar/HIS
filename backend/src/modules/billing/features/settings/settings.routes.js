// The billing settings, under /api/v1/billing (shapes and exact paths in shared/src/contracts/billing-controls.js):
//   GET /settings   billing.approval_limit.read             { settings: { interimEveryDays, version, changedAt, changedBy } }
//   PUT /settings   billing.approval_limit.change.propose   the billing head changes N (recent re-authentication); 409 conflict for a stale version
import express from "express";
import { updateSettingsRequest } from "@his/shared/contracts/billing-controls";
import { requireRecentAuth } from "#platform/auth/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { getSettings, putSettings } from "./settings.service.js";

export function settingsRoutes({ prisma }) {
  const read = requirePermission("billing.approval_limit.read", { hospitalWide: true });
  const change = requirePermission("billing.approval_limit.change.propose", { hospitalWide: true });
  const fresh = requireRecentAuth();
  return express
    .Router()
    .get("/settings", read, async (_req, res) => {
      res.json(await getSettings({ prisma }));
    })
    .put("/settings", change, validate({ body: updateSettingsRequest }), fresh, async (req, res) => {
      const out = await putSettings({ prisma, ctx: requestContext(req, res), body: req.body });
      req.log?.info({ action: "billing-settings-changed", interimEveryDays: out.settings.interimEveryDays, version: out.settings.version }, "billing settings changed");
      res.json(out);
    });
}
