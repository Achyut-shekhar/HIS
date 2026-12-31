// Request schemas and answer shapes for deposits (Phase 2 slice 16, Billing step 3; docs/specs AD3 to AD5), shared by the
// API and the web app. Strict objects: an unknown key (a balance, a receipt number, a minimum, ...) is a 422. The
// amount typed is the deposit being taken; the minimum, balance and charges are computed by the server.
// Paths under /api/v1/billing. Creating POSTs take an Idempotency-Key.
//
// POST /deposits (IK, billing.deposit.collect, the caller's own open cashier session) -> 201
//   { receipt: DepositReceipt, balance: DepositBalance }
//   DepositReceipt: { id, number ("RC-2627-000123"), kind: "DEPOSIT", admissionId, admissionNo, patient: { id, uhid, fullName },
//     amountPaise, mode: PAYMENT_MODES, reference | null, receivedAt, receivedBy: { staffId, fullName }, sessionId,
//     refund: { id, status: REFUND_STATUSES, number | null } | null (the live refund of this receipt) }
//   409 deposit_not_allowed (admission not live), 409 no open session (the existing cashier-session problem).
// GET /admissions/:id/deposits (billing.deposit.read; also inpatient.admission.manage for the desk's own view) ->
//   { admissionId, admissionNo, status: INPATIENT_ADMISSION_STATUSES, patient: { id, uhid, fullName }, deposit: DepositState (inpatient.js header), balance: DepositBalance, receipts: [DepositReceipt] }
//   DepositBalance: { depositsPaise, depositRefundsPaidPaise, netChargesPaise (charges - reversals - approved discounts), balancePaise (signed:
//     may be negative), lowBalancePaise, isLow: boolean, canRefund: boolean (admission CANCELLED) }
//     balancePaise = admissionBalancePaise(...) in inpatient-rules.js, read through one server function.
// POST /deposits/search (billing.deposit.read; a POST because rows name patients) -> { now, refreshSeconds, entries: [DepositRow], nextCursor }
//   DepositRow: { admissionId, admissionNo, status, patient: { id, uhid, fullName }, bedClass, className, bed: { code, unitName } | null, payerKind: "CASH" | "PANEL",
//     isEmergency, depositStatus: DEPOSIT_STATUSES, shortByPaise (0 when no deposit state), depositsPaise, netChargesPaise, balancePaise, lowBalancePaise, isLow }
//   Live admissions with deposits or charges; panel and emergency admissions are listed with their status and never Low. Low ones first, then lowest balance.
//
// Deposit refunds reuse the refunds routes. POST /refunds (IK) takes either the existing { chargeId, reasonCode, note } or
// { depositReceiptId, reasonCode, note } (proposeRefundBody): the amount is the whole receipt, never typed; only for a deposit receipt of a CANCELLED
// admission, one live refund per receipt. Refund rows and vouchers gain kind: REFUND_KINDS ("CHARGE" | "DEPOSIT") and, for a deposit,
// depositReceipt: { id, number, admissionNo } (charge null); the existing approve, withdraw, search, to-pay and pay routes are unchanged.
// Receipts (existing receipt answers) gain kind: RECEIPT_KINDS; day-close totals and the accounts CSV carry a `kind` column (CHARGES or DEPOSIT).
import { z } from "zod";
import { MAX_CASH_PAISE } from "../billing-limits.js";
import { MAX_REASON_NOTE, PAYMENT_MODES, paymentReference, proposeRefundRequest, reasonCode } from "./billing.js";
import { listCursor, noteText, orNull, searchText, uuid } from "./common.js";

export { RECEIPT_KINDS, REFUND_KINDS } from "../inpatient-rules.js";

const AMOUNT_MESSAGE = "Enter the deposit as a whole number of paise from 1";
/** POST /deposits */
export const takeDepositRequest = z
  .object({
    admissionId: uuid("Choose the admission"),
    amountPaise: z.int(AMOUNT_MESSAGE).min(1, AMOUNT_MESSAGE).max(MAX_CASH_PAISE, "Enter a smaller amount"),
    mode: z.enum(PAYMENT_MODES, { error: "Choose Cash, Card or UPI" }),
    reference: orNull(paymentReference).default(null),
  })
  .strict()
  .refine((p) => p.mode === "CASH" || p.reference !== null, { error: "Enter the reference number", path: ["reference"] })
  .refine((p) => p.mode !== "CASH" || p.reference === null, { error: "A cash deposit has no reference number", path: ["reference"] });

/** POST /deposits/search: text is an IP number or a UHID (or a name); lowOnly lists only the Low ones. */
export const depositSearchRequest = z
  .object({
    text: searchText.optional(),
    lowOnly: z.boolean({ error: "Choose yes or no" }).default(false),
    cursor: listCursor.optional(),
  })
  .strict();

/** POST /refunds for a deposit receipt (a CANCELLED admission only). */
export const proposeDepositRefundRequest = z
  .object({
    depositReceiptId: uuid("Choose a deposit receipt"),
    reasonCode,
    note: noteText(MAX_REASON_NOTE).default(null),
  })
  .strict()
  .refine((v) => v.reasonCode !== "OTHER" || v.note !== null, { error: "Add a note when the reason is Other", path: ["note"] });

/** POST /refunds body: of a charge (as before) or of a deposit receipt. Exactly one of chargeId and depositReceiptId. */
export const proposeRefundBody = z.union([proposeRefundRequest, proposeDepositRefundRequest], { error: "Choose a charge or a deposit receipt" });
