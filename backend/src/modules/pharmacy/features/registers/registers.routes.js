// The registers and bounces (spec slice 8, section 4). Reads.
//   GET /pharmacy/bounces?date=                                pharmacy.register.read (the bounce list names patients; the stores roles hold stock.read, not this)
//   GET /pharmacy/registers/h1?from=&to=  and  /narcotic       pharmacy.register.read
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { bouncesQuery, registerQuery } from "@his/shared/contracts/pharmacy";
import { requirePermission } from "#platform/authz/permissions.js";
import { validate } from "#platform/http/validate.js";
import { getBounces, getRegister } from "./registers.service.js";

export function registersRoutes({ prisma, now }) {
  const registers = requirePermission("pharmacy.register.read", { hospitalWide: true });
  const today = () => hospitalDate(now());

  return express
    .Router()
    .get("/bounces", registers, validate({ query: bouncesQuery }), async (_req, res) => {
      res.json(await getBounces(prisma, res.locals.query, today()));
    })
    .get("/registers/h1", registers, validate({ query: registerQuery }), async (_req, res) => {
      res.json(await getRegister(prisma, "h1", res.locals.query, today()));
    })
    .get("/registers/narcotic", registers, validate({ query: registerQuery }), async (_req, res) => {
      res.json(await getRegister(prisma, "narcotic", res.locals.query, today()));
    });
}
