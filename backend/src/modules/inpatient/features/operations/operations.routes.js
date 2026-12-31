// GET /operations/board  inpatient.operations.read (hospital-wide): the bed operations board for the desk and the medical superintendent.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { operationsBoardQuery } from "@his/shared/contracts/inpatient";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import { callerOf } from "../../internal/common.js";
import { operationsBoard } from "./operations.service.js";

export function operationsRoutes({ prisma, now }) {
  const read = requirePermission("inpatient.operations.read", { hospitalWide: true });
  return express.Router().get("/operations/board", read, validate({ query: operationsBoardQuery }), async (req, res) => {
    const at = now();
    res.json(await operationsBoard({ prisma, caller: callerOf(req), now: at, today: hospitalDate(at) }));
  });
}
