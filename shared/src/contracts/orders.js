// Request schemas for OPD orders and the OPD bill (Phase 1 slice 5,
// docs/decisions/0008-opd-orders-and-bill.md, section 4), shared by the API
// and the web app. Every object is strict: an unknown key (amountPaise,
// status, priceListId, orderedBy, ...) is a 422. Nothing here carries a price:
// billing prices each ordered item from the visit's price list, and the order
// payment states only the amount the cashier's screen showed.
//
// The answers (the API builds them in one place each):
//
// Orderables (GET /opd/orderables?q=): { orderables: [{ id, code, name, category, departmentName, imaging, usesContrast, ready, notReadyText }] (slice 13: ready is false and notReadyText says why when a laboratory or imaging test is not set up yet) }
//   at most MAX_ORDERABLES active INVESTIGATION or PROCEDURE services; no prices.
//
// Orders (GET /opd/visits/:id/orders; POST /opd/visits/:id/orders answers 201 with the same):
//   { visitId, items: [{ id, version, orderId,
//       service: { id, code, name, category, departmentName },
//       priority, note, status, orderedAt, orderedBy: { staffId, fullName },
//       cancelledAt, cancelReason,
//       payment: { status: ORDER_PAYMENT_STATUSES, amountPaise?, receiptId? } }] }
//   amountPaise and receiptId only for a user holding billing.payment.collect or
//   billing.charge.read; the doctor and the OPD nurse never receive an amount.
//   Items are oldest first.
//
// Cancel (POST /opd/order-items/:id/cancel): 200 { visitId, items } (the visit's orders as above).
//
// Order dues (GET /opd/order-dues?cursor=): { dues: [{ visitId, visitNo, serviceDate,
//   patient: { id, uhid, fullName }, doctor: { fullName },
//   items: [{ id, name, amountPaise, chargeId, payablePaise, discount, refund }],
//   fee: { chargeId, name, amountPaise, payablePaise, discount } | null, totalDuePaise }], nextCursor }
//   cash visits with unpaid ORDERED items above zero, any date, oldest visit first. `fee` (slice 10b): the visit's
//   consultation fee that could not be priced when the visit was made and was priced later, once the patient is with the
//   doctor or finished; it is collected with the items (includeFee in the order payment). totalDuePaise sums the payables.
//
// Order payment (POST /opd/visits/:id/order-payment): 201 { receipt } (as GET /billing/receipts/:id).
//
// OPD bill (GET /opd/visits/:id/bill):
//   { visit: { id, visitNo, serviceDate, patient: { id, uhid, fullName, sex, ageText },
//              doctor: { fullName }, department: { name }, payer: { kind, priceListName, reference } },
//     lines: [{ chargeId, kind: BILL_LINE_KINDS, name, entryType: "CHARGE" | "REVERSAL", amountPaise,
//               serviceDate, paid: { receiptNo } | null }],
//     receipts: [{ id, receiptNo, createdAt, mode, amountPaise }],
//     totals: { chargedPaise, reversedPaise, paidPaise, duePaise, panelPaise } }
import { z } from "zod";
import { PAYMENT_MODES, paymentReference } from "./billing.js";
import { MAX_CASH_PAISE } from "../billing-limits.js";
import { hold, listCursor, optionalText, orNull, requiredText, rowVersion, searchText, uuid } from "./common.js";

export { visitIdParams } from "./opd.js";

export const ORDER_PRIORITIES = Object.freeze(["ROUTINE", "URGENT"]);
export const ORDER_ITEM_STATUSES = Object.freeze(["ORDERED", "CANCELLED"]);
/** What the services of an order may be: billing's categories. */
export const ORDERABLE_CATEGORIES = Object.freeze(["INVESTIGATION", "PROCEDURE"]);
/**
 * An item's payment, in words: DUE (a cash price to collect), PAID, PANEL (a
 * panel pays), FREE (priced at zero), NO_TARIFF (no price in force yet),
 * CANCELLED.
 */
export const ORDER_PAYMENT_STATUSES = Object.freeze(["DUE", "PAID", "PANEL", "FREE", "NO_TARIFF", "CANCELLED"]);
export const BILL_LINE_KINDS = Object.freeze(["CONSULTATION", "ORDER"]);
export const BILL_ENTRY_TYPES = Object.freeze(["CHARGE", "REVERSAL"]);

/** Items in one Place orders. */
export const MAX_ORDER_ITEMS = 20;
/** Characters in an item's note. */
export const ORDER_NOTE_MAX = 500;
/** The most orderables one search returns. */
export const MAX_ORDERABLES = 20;
/** Visits per page of the orders due. */
export const ORDER_DUES_PAGE = 50;
/** The most items one order payment names. */
export const MAX_PAID_ITEMS = 100;

const noRepeats = (list) => new Set(list).size === list.length;

// ---- Params and queries
export const orderItemIdParams = z.object({ id: uuid("Not a valid order item id") }).strict();

/** GET /opd/orderables?q=: a code or words of a name; blank or absent lists the first ones by name. */
export const orderablesQuery = z.object({ q: orNull(searchText).optional() }).strict();

/** GET /opd/order-dues?cursor=: the cursor the previous page gave. */
export const orderDuesQuery = z.object({ cursor: listCursor.optional() }).strict();

// ---- Place orders (POST /opd/visits/:id/orders, with an Idempotency-Key)

export const orderItemInput = z
  .object({
    serviceId: uuid("Choose the test or procedure"),
    priority: z.enum(ORDER_PRIORITIES, { error: "Choose Routine or Urgent" }),
    note: optionalText(ORDER_NOTE_MAX),
  })
  .strict();

export const placeOrdersRequest = z
  .object({
    items: z
      .array(orderItemInput, { error: "Add at least one test or procedure" })
      .min(1, hold("Add at least one test or procedure"))
      .max(MAX_ORDER_ITEMS, hold(`Order at most ${MAX_ORDER_ITEMS} items at a time`)),
  })
  .strict()
  .refine((r) => noRepeats(r.items.map((i) => i.serviceId)), { error: "Each test or procedure can be added only once", path: ["items"] });

// ---- Cancel an unpaid item (POST /opd/order-items/:id/cancel)

export const cancelOrderItemRequest = z
  .object({
    reason: requiredText(200, 3, "Say why the item is cancelled"),
    version: rowVersion,
  })
  .strict();

// ---- Pay for ordered items (POST /opd/visits/:id/order-payment, with an Idempotency-Key)

const EXPECTED_MESSAGE = "Reload the visit: the amount on your screen is missing";
const NO_REFERENCE = "A cash payment has no reference";
const NEEDS_REFERENCE = "Enter the reference number from the card slip or the UPI screen";

/**
 * The ticked items, the mode, the reference (CARD and UPI only) and the amount
 * the screen showed. The server computes the amount from those items'
 * unpaid cash charges; a different expectedAmountPaise is 409 amount_changed.
 */
export const orderPaymentRequest = z
  .object({
    orderItemIds: z
      .array(uuid("Choose the items to pay for"), { error: "Choose the items to pay for" })
      .max(MAX_PAID_ITEMS, hold("Too many items in one payment")),
    includeFee: z.boolean({ error: "Choose whether to collect the late-priced fee" }).default(false),
    mode: z.enum(PAYMENT_MODES, { error: "Choose Cash, Card or UPI" }),
    reference: orNull(paymentReference).default(null),
    expectedAmountPaise: z.int(hold(EXPECTED_MESSAGE)).min(1, hold(EXPECTED_MESSAGE)).max(MAX_CASH_PAISE, hold(EXPECTED_MESSAGE)),
  })
  .strict()
  .refine((p) => p.orderItemIds.length > 0 || p.includeFee, { error: "Choose the items to pay for", path: ["orderItemIds"] })
  .refine((p) => noRepeats(p.orderItemIds), { error: "Each item can be paid for only once", path: ["orderItemIds"] })
  .refine((p) => p.mode === "CASH" || p.reference !== null, { error: NEEDS_REFERENCE, path: ["reference"] })
  .refine((p) => p.mode !== "CASH" || p.reference === null, { error: NO_REFERENCE, path: ["reference"] });
