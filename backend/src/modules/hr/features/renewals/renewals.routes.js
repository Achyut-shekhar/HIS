// Renewals under /hr (slice 31, Hospital HR 7; paths and shapes are the header of shared/src/contracts/hr-lifecycle.js). Searches over people are POSTs. Acknowledging is not a creating
// POST (it has one effect, and a second try is 409), so it takes no Idempotency-Key.
import express from "express";
import { acknowledgeAlertRequest, alertIdParams, alertsSearchRequest, renewalsSearchRequest } from "@his/shared/contracts/hr-lifecycle";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { callerOf } from "../workforce/roster.service.js";
import * as svc from "./renewals.service.js";

export function renewalsRoutes({ prisma, now }) {
  const read = requirePermission("hr.renewal.read");
  const acknowledge = requirePermission("hr.renewal.acknowledge");
  return express
    .Router()
    .post("/renewals/search", read, validate({ body: renewalsSearchRequest }), async (req, res) => {
      res.json(await svc.searchRenewals({ prisma, caller: callerOf(req), body: req.body, now }));
    })
    .post("/renewals/alerts/search", read, validate({ body: alertsSearchRequest }), async (req, res) => {
      res.json(await svc.searchAlerts({ prisma, caller: callerOf(req), body: req.body }));
    })
    .get("/renewals/expired-count", acknowledge, async (req, res) => {
      res.json(await svc.expiredCount({ prisma, caller: callerOf(req) }));
    })
    .post("/renewals/alerts/:id/acknowledge", acknowledge, validate({ params: alertIdParams, body: acknowledgeAlertRequest }), async (req, res) => {
      res.json(await svc.acknowledgeAlert({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, body: req.body }));
    });
}
