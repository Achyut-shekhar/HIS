// GET /billing/receipts/:id (billing.payment.collect for a charges receipt; billing.deposit.collect or billing.deposit.read for a deposit
// receipt; all hospital-wide): a receipt, for printing or reprinting. It names the patient, so opening it is logged (recordAccess on the
// receipt; billing.settlement.collect or billing.ip_bill.read for a settlement receipt, slice 24). A receipt of a kind the caller may not read is a 404. Taking a payment is opd's route (POST /opd/visits/:id/payment), which
// calls collectFee; taking a deposit is POST /billing/deposits.
import express from "express";
import { receiptIdParams } from "@his/shared/contracts/billing";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { anyHospitalWide } from "../../internal/any-permission.js";
import { getReceipt } from "./receipts.service.js";

export function receiptsRoutes({ prisma }) {
  const any = anyHospitalWide("billing.payment.collect", "billing.deposit.collect", "billing.deposit.read", "billing.settlement.collect", "billing.ip_bill.read");
  return express.Router().get("/receipts/:id", any, validate({ params: receiptIdParams }), async (req, res) => {
    const held = (code) => req.auth.permissions.get(code)?.all === true;
    const mayRead = (kind) =>
      kind === "DEPOSIT" ? held("billing.deposit.collect") || held("billing.deposit.read") : kind === "SETTLEMENT" ? held("billing.settlement.collect") || held("billing.ip_bill.read") : held("billing.payment.collect");
    res.json({ receipt: await getReceipt({ prisma, ctx: requestContext(req, res), id: req.params.id, mayRead }) });
  });
}
