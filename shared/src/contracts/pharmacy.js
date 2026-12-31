// Request schemas for OPD dispensing (Phase 1 slice 8,
// docs/decisions/0011-opd-dispensing.md, section 4), shared by the API
// and the web app. Every object is strict: an unknown key (a price, a batch,
// a status, a store, onHand, ...) is a 422. Nothing here carries a price for
// a dispensed line: billing prices it from the batch's MRP. The goods receipt
// carries the MRP and cost per pack because that is what the vendor's invoice
// says; they are stock facts, not a charge.
//
// The answers are in the spec's section 4 (vendors, goods receipts, stock,
// near expiry, dispense plan, dispenses, medicine dues, bounces, registers).
import { z } from "zod";
import { PAYMENT_MODES, paymentReference } from "./billing.js";
import { MAX_CASH_PAISE } from "../billing-limits.js";
import { isDateOnly } from "../dates.js";
import {
  BOUNCE_REASONS,
  DISPENSE_STATUSES,
  MAX_DISPENSE_LINES,
  MAX_DISPENSE_QUANTITY,
  MAX_MRP_PAISE,
  MAX_PACK_SIZE,
  MAX_RECEIPT_LINES,
  MAX_RECEIVED_QUANTITY,
} from "../pharmacy-rules.js";
import { hold, noteText, orNull, requiredText, rowVersion, searchText, uuid } from "./common.js";

export * from "../pharmacy-rules.js";

const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
export const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const noRepeats = (list) => new Set(list).size === list.length;

// ---- Params and queries
export const dispenseIdParams = z.object({ id: uuid("Not a valid dispense id") }).strict();
export const goodsReceiptIdParams = z.object({ id: uuid("Not a valid goods receipt id") }).strict();
export const prescriptionIdParams = z.object({ id: uuid("Not a valid prescription id") }).strict();

/** A store's code (OPD_PHARMACY, MAIN, OT, TRANSIT, PHARMACY...): upper-case letters, digits and _ (the server checks the store exists). */
export const storeCode = z
  .string({ error: "Choose the store" })
  .trim()
  .regex(/^[A-Z][A-Z0-9_]{1,19}$/, hold("Choose the store"));
/** GET /pharmacy/stock?q=&storeCode=: a code or words of a drug name; blank or absent lists the first ones by name. storeCode absent = OPD_PHARMACY (slice 29: the store picker). */
export const stockQuery = z.object({ q: orNull(searchText).optional(), storeCode: storeCode.optional() }).strict();
/** GET /pharmacy/near-expiry?storeCode=: absent = OPD_PHARMACY, as before (slice 29: the store picker). */
export const nearExpiryQuery = z.object({ storeCode: storeCode.optional() }).strict();
/** GET /pharmacy/dispenses?status=: one status; absent lists the PREPARED ones. */
export const dispensesQuery = z.object({ status: z.enum(DISPENSE_STATUSES, { error: "Choose a status" }).optional() }).strict();
/** GET /pharmacy/bounces?date=: a hospital date; absent is today. */
export const bouncesQuery = z.object({ date: date.optional() }).strict();
/** GET /pharmacy/registers/h1 and /narcotic: a range of hospital dates; absent is today. */
export const registerQuery = z
  .object({ from: date.optional(), to: date.optional() })
  .strict()
  .refine((q) => q.from === undefined || q.to === undefined || q.from <= q.to, { error: "The first date is after the last", path: ["from"] });

// ---- Goods receipt (POST /pharmacy/goods-receipts, with an Idempotency-Key)
export const batchNo = z
  .string({ error: "Enter the batch number" })
  .overwrite((s) => s.trim().toUpperCase())
  .refine((s) => /^[A-Z0-9][A-Z0-9/._-]{0,29}$/.test(s), hold("Enter the batch number as printed: letters, digits and / . _ - (up to 30)"));
export const invoiceNo = z
  .string({ error: "Enter the invoice number" })
  .overwrite((s) => s.trim())
  .refine((s) => /^[A-Za-z0-9][A-Za-z0-9/._ -]{0,39}$/.test(s) && !/ {2}/.test(s), hold("Enter the invoice number as printed: letters, digits and / . _ - (up to 40)"));
const MRP_MESSAGE = `Enter the MRP of a pack in paise, from 0 up to ${MAX_MRP_PAISE}`;

export const goodsReceiptLine = z
  .object({
    itemId: uuid("Choose the drug"),
    batchNo,
    expiryDate: date,
    packSize: z.int(hold("Enter how many units a pack holds")).min(1, hold("A pack holds at least 1 unit")).max(MAX_PACK_SIZE, hold(`A pack holds at most ${MAX_PACK_SIZE} units`)),
    quantity: z.int(hold("Enter the quantity received in units")).min(1, hold("Receive at least 1 unit")).max(MAX_RECEIVED_QUANTITY, hold(`Receive at most ${MAX_RECEIVED_QUANTITY} units at a time`)),
    mrpPackPaise: z.int(hold(MRP_MESSAGE)).min(1, hold(MRP_MESSAGE)).max(MAX_MRP_PAISE, hold(MRP_MESSAGE)),
    costPackPaise: z.int(hold(MRP_MESSAGE)).min(0, hold(MRP_MESSAGE)).max(MAX_MRP_PAISE, hold(MRP_MESSAGE)),
  })
  .strict()
  .refine((l) => l.costPackPaise <= l.mrpPackPaise, { error: "The cost of a pack is never above its MRP", path: ["costPackPaise"] });

/** The stores a goods receipt may go into (slice 22, O2): the OPD pharmacy (the default) and the OT store (consumables, implants and OT drugs). */
export const RECEIPT_STORE_CODES = Object.freeze(["OPD_PHARMACY", "OT"]);

/** GET /pharmacy/receipt-items?q=&storeCode=: items a receipt into that store may hold (the OT store adds consumables and implants). */
export const receiptItemsQuery = z.object({ q: orNull(searchText).optional(), storeCode: z.enum(RECEIPT_STORE_CODES, { error: "Choose the store" }).default("OPD_PHARMACY") }).strict();

export const goodsReceiptRequest = z
  .object({
    storeCode: z.enum(RECEIPT_STORE_CODES, { error: "Choose the store" }).default("OPD_PHARMACY"),
    vendorId: uuid("Choose the vendor"),
    invoiceNo,
    invoiceDate: date,
    lines: z
      .array(goodsReceiptLine, { error: "Add at least one batch" })
      .min(1, hold("Add at least one batch"))
      .max(MAX_RECEIPT_LINES, hold(`Receive at most ${MAX_RECEIPT_LINES} batches at a time`)),
  })
  .strict()
  .refine((r) => noRepeats(r.lines.map((l) => `${l.itemId}|${l.batchNo}`)), { error: "Each batch of a drug can be on the receipt only once", path: ["lines"] });

// ---- Dispense (POST /pharmacy/prescriptions/:id/dispenses, with an Idempotency-Key)
const quantityLine = z
  .object({
    prescriptionLineId: uuid("Not a valid prescription line"),
    quantity: z.int(hold("Enter the quantity in units")).min(1, hold("Enter at least 1 unit, or bounce the line")).max(MAX_DISPENSE_QUANTITY, hold(`Dispense at most ${MAX_DISPENSE_QUANTITY} units of a drug`)),
  })
  .strict();
const bounceLine = z
  .object({
    prescriptionLineId: uuid("Not a valid prescription line"),
    bounce: z
      .object({
        reason: z.enum(BOUNCE_REASONS, { error: "Choose why the drug is not dispensed" }),
        note: noteText(200).default(null),
      })
      .strict(),
  })
  .strict();

/**
 * Every line of the prescription is either a quantity to dispense or a bounce with a reason. The server decides
 * batches and prices. A dispense with every line bounced is allowed: it records the bounces and owes nothing.
 */
export const dispenseRequest = z
  .object({
    lines: z
      .array(z.union([quantityLine, bounceLine], { error: "Give a quantity or a bounce reason for each drug" }), { error: "Give a quantity or a bounce reason for each drug" })
      .min(1, hold("Give a quantity or a bounce reason for each drug"))
      .max(MAX_DISPENSE_LINES, hold(`At most ${MAX_DISPENSE_LINES} drugs`)),
  })
  .strict()
  .refine((r) => noRepeats(r.lines.map((l) => l.prescriptionLineId)), { error: "Each drug can be on the dispense only once", path: ["lines"] });

// ---- Hand over, cancel
export const handOverRequest = z.object({ version: rowVersion }).strict();
export const cancelDispenseRequest = z
  .object({
    version: rowVersion,
    reason: requiredText(200, 3, "Say why the dispense is cancelled"),
  })
  .strict();

// ---- Payment of medicines (POST /pharmacy/dispenses/:id/payment, with an Idempotency-Key)
const EXPECTED_MESSAGE = "Reload the dispense: the amount on your screen is missing";
const NO_REFERENCE = "A cash payment has no reference";
const NEEDS_REFERENCE = "Enter the reference number from the card slip or the UPI screen";

/** The whole dispense is paid in one receipt; the amount is the server's, the screen states the one it showed. */
export const medicinePaymentRequest = z
  .object({
    mode: z.enum(PAYMENT_MODES, { error: "Choose Cash, Card or UPI" }),
    reference: orNull(paymentReference).default(null),
    expectedAmountPaise: z.int(hold(EXPECTED_MESSAGE)).min(1, hold(EXPECTED_MESSAGE)).max(MAX_CASH_PAISE, hold(EXPECTED_MESSAGE)),
  })
  .strict()
  .refine((p) => p.mode === "CASH" || p.reference !== null, { error: NEEDS_REFERENCE, path: ["reference"] })
  .refine((p) => p.mode !== "CASH" || p.reference === null, { error: NO_REFERENCE, path: ["reference"] });
