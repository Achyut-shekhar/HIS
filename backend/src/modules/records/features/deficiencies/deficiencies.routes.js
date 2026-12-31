// GET /api/v1/records/deficiencies?cursor= (header of shared/src/contracts/records.js): the Records to complete list. A work list: no ACCESS row, no patient data in the URL.
import express from "express";
import { deficienciesQuery } from "@his/shared/contracts/records";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import { DEFICIENCY_READ, callerOf } from "../charts/charts.scope.js";
import * as svc from "./deficiencies.service.js";

export function deficienciesRoutes({ prisma, now }) {
  return express.Router().get("/deficiencies", requirePermission(DEFICIENCY_READ), validate({ query: deficienciesQuery }), async (req, res) => {
    res.json(await svc.listDeficiencies({ prisma, caller: callerOf(req), query: res.locals.query, now: now() }));
  });
}
