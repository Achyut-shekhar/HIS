// Deposits, under /api/v1/billing (shapes in shared/src/contracts/billing-deposits.js):
//   POST /deposits                    billing.deposit.collect (hospital-wide, Idempotency-Key; needs the cashier's own open session)  take a deposit in my open session -> 201
//   GET  /admissions/:id/deposits     billing.deposit.read or inpatient.admission.manage (hospital-wide)  the admission's deposits and balance (logged as an access)
//   POST /deposits/search             billing.deposit.read (a POST: the rows name patients)  the deposits and low-balance list
// Deposit refunds are the refunds routes (POST /refunds with depositReceiptId). Logged: ids and codes only, never an amount or a reference.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { admissionIdParams } from "@his/shared/contracts/inpatient";
import { depositSearchRequest, takeDepositRequest } from "@his/shared/contracts/billing-deposits";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { anyHospitalWide } from "../../internal/any-permission.js";
import { admissionDeposits, DEPOSIT_SCOPE, searchDeposits, takeDeposit } from "./deposits.service.js";

export function depositsRoutes({ prisma, now }) {
  const collect = requirePermission("billing.deposit.collect", { hospitalWide: true });
  const read = requirePermission("billing.deposit.read", { hospitalWide: true });
  const readOrDesk = anyHospitalWide("billing.deposit.read", "inpatient.admission.manage");
  return express
    .Router()
    .post("/deposits/search", read, validate({ body: depositSearchRequest }), async (req, res) => {
      res.json(await searchDeposits({ prisma, body: req.body, now: now() }));
    })
    .post("/deposits", collect, validate({ body: takeDepositRequest }), requireIdempotencyKey(DEPOSIT_SCOPE), async (req, res) => {
      const out = await takeDeposit({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body, today: hospitalDate(now()) });
      req.log.info({ action: "deposit-taken", receiptId: out.receipt.id, admissionId: out.receipt.admissionId, mode: out.receipt.mode, replayed: out.replayed }, "deposit taken");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.setHeader("Location", `/api/v1/billing/receipts/${out.receipt.id}`);
      res.status(out.status).json({ receipt: out.receipt, balance: out.balance });
    })
    .get("/admissions/:id/deposits", readOrDesk, validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await admissionDeposits({ prisma, ctx: requestContext(req, res), id: req.params.id }));
    });
}
