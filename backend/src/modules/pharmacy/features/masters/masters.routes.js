// The formulary masters (slice 13). Logged: the route, the op and ids; never a name, a note or a payload.
//   POST /pharmacy/masters/formulary/search   pharmacy.master.read
//   GET  /pharmacy/masters/generics/:id       pharmacy.master.read
//   GET  /pharmacy/masters/items/:id          pharmacy.master.read
//   GET  /pharmacy/masters/dose-rules         pharmacy.master.read
//   POST /pharmacy/masters/vendors/search     pharmacy.master.read
//   POST /pharmacy/masters/changes/check      pharmacy.master.propose and .read: validates, saves nothing
//   POST /pharmacy/masters/changes            pharmacy.master.propose and .read (Idempotency-Key): a pending approval request
// Every grant is hospital-wide. The decision, withdrawing and the inbox are the platform's /approvals routes.
import express from "express";
import { emptyRequest } from "@his/shared/contracts/common";
import { PHARMACY_FORMULARY_CHANGE, formularyChangeRequest, formularySearchRequest, masterIdParams, vendorSearchRequest } from "@his/shared/contracts/masters";
import { hospitalDate } from "@his/shared/dates";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { checkMasterChange, proposeMasterChange } from "#platform/masters/master-change.js";
import { FORMULARY_LOCK, prepareFormularyChange } from "./formulary-change.kind.js";
import { getDoseRules, getGeneric, getItem, searchFormulary, searchVendors } from "./masters.service.js";

export const FORMULARY_CHANGE_SCOPE = "pharmacy.formulary_change";

export function mastersRoutes({ prisma, now, approvals }) {
  const read = requirePermission("pharmacy.master.read", { hospitalWide: true });
  const propose = [requirePermission("pharmacy.master.propose", { hospitalWide: true }), read, validate({ body: formularyChangeRequest })];
  return express
    .Router()
    .post("/masters/formulary/search", read, validate({ body: formularySearchRequest }), async (req, res) => {
      res.json(await searchFormulary(prisma, req.body));
    })
    .get("/masters/generics/:id", read, validate({ params: masterIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getGeneric(prisma, req.params.id));
    })
    .get("/masters/items/:id", read, validate({ params: masterIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getItem(prisma, req.params.id));
    })
    .get("/masters/dose-rules", read, validate({ query: emptyRequest }), async (_req, res) => {
      res.json(await getDoseRules(prisma));
    })
    .post("/masters/vendors/search", read, validate({ body: vendorSearchRequest }), async (req, res) => {
      res.json(await searchVendors(prisma, req.body));
    })
    .post("/masters/changes/check", ...propose, async (req, res) => {
      res.json(await checkMasterChange({ prisma, ctx: requestContext(req, res), body: req.body, today: hospitalDate(now()), prepare: prepareFormularyChange }));
    })
    .post("/masters/changes", ...propose, requireIdempotencyKey(FORMULARY_CHANGE_SCOPE), async (req, res) => {
      const out = await proposeMasterChange({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        approvals,
        kind: PHARMACY_FORMULARY_CHANGE,
        lockName: FORMULARY_LOCK,
        body: req.body,
        today: hospitalDate(now()),
        prepare: prepareFormularyChange,
      });
      req.log?.info({ approvalRequestId: out.requestId, op: req.body.change.op, replayed: out.replayed }, "formulary change proposed");
      res.setHeader("Location", `/api/v1/approvals/${out.requestId}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ requestId: out.requestId, status: out.requestStatus });
    });
}
