// The ICU board (slice 23, I6): GET /icu/board?unitId=  inpatient.icu.board.read (per unit for nurses and ICU doctors, hospital-wide for the
// superintendents). One ICU-kind unit at a time; a unit outside the caller's scope is a 404. No patient data in a URL or a log.
import express from "express";
import { icuBoardQuery } from "@his/shared/contracts/icu";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { callerOf } from "../../internal/common.js";
import { board, BOARD_PERMISSION } from "./icu-board.service.js";

export function icuBoardRoutes({ prisma, now }) {
  return express.Router().get("/icu/board", requirePermission(BOARD_PERMISSION), validate({ query: icuBoardQuery }), async (req, res) => {
    const out = await board({ prisma, ctx: requestContext(req, res), caller: callerOf(req), query: res.locals.query, now: now() });
    req.log.info({ action: "icu-board-opened", unitId: out.unit?.id ?? null, beds: out.beds.length }, "ICU board opened");
    res.json(out);
  });
}
