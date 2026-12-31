// POST /api/v1/mis/numbers/search (the header of shared/src/contracts/mis.js). A search is a POST; the range is at most 92 days.
import express from "express";
import { numbersSearchRequest } from "@his/shared/contracts/mis";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import * as svc from "./numbers.service.js";

export function numbersRoutes({ prisma }) {
  return express.Router().post("/numbers/search", requirePermission("mis.numbers.read", { hospitalWide: true }), validate({ body: numbersSearchRequest }), async (req, res) => {
    res.json(await svc.search({ prisma, body: req.body }));
  });
}
