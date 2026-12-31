import { describe, expect, it } from "vitest";
import { MAX_CASH_PAISE } from "../billing-limits.js";
import {
  BILL_ENTRY_TYPES,
  BILL_LINE_KINDS,
  cancelOrderItemRequest,
  MAX_ORDER_ITEMS,
  ORDER_ITEM_STATUSES,
  ORDER_PAYMENT_STATUSES,
  ORDER_PRIORITIES,
  orderablesQuery,
  orderDuesQuery,
  orderItemIdParams,
  orderPaymentRequest,
  ORDERABLE_CATEGORIES,
  placeOrdersRequest,
} from "./orders.js";

// Synthetic values only.
const ch = (...codes) => String.fromCharCode(...codes);
const RLM = ch(0x200f);
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const errorsOf = (schema, value) => {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const out = {};
  for (const i of r.error.issues) (out[i.path.join(".")] ??= []).push(i.message);
  return out;
};
const unrecognised = (schema, value) => {
  const r = schema.safeParse(value);
  return !r.success && r.error.issues.some((i) => i.code === "unrecognized_keys");
};
const item = (over = {}) => ({ serviceId: ID(1), priority: "ROUTINE", ...over });
const pay = (over = {}) => ({ orderItemIds: [ID(1)], mode: "CASH", expectedAmountPaise: 30_000, ...over });

describe("constants", () => {
  it("match the database enums and are frozen", () => {
    expect(ORDER_PRIORITIES).toEqual(["ROUTINE", "URGENT"]);
    expect(ORDER_ITEM_STATUSES).toEqual(["ORDERED", "CANCELLED"]);
    expect(ORDERABLE_CATEGORIES).toEqual(["INVESTIGATION", "PROCEDURE"]);
    expect(ORDER_PAYMENT_STATUSES).toEqual(["DUE", "PAID", "PANEL", "FREE", "NO_TARIFF", "CANCELLED"]);
    expect(BILL_LINE_KINDS).toEqual(["CONSULTATION", "ORDER"]);
    expect(BILL_ENTRY_TYPES).toEqual(["CHARGE", "REVERSAL"]);
    for (const l of [ORDER_PRIORITIES, ORDER_ITEM_STATUSES, ORDERABLE_CATEGORIES, ORDER_PAYMENT_STATUSES, BILL_LINE_KINDS, BILL_ENTRY_TYPES]) expect(Object.isFrozen(l)).toBe(true);
  });
});

describe("placeOrdersRequest", () => {
  it("parses items, lower-casing ids, collapsing the note, blank note is null", () => {
    const out = placeOrdersRequest.parse({ items: [item({ serviceId: ID(1).toUpperCase(), note: "  fasting   sample " }), item({ serviceId: ID(2), priority: "URGENT", note: "  " })] });
    expect(out.items[0]).toEqual({ serviceId: ID(1), priority: "ROUTINE", note: "fasting sample" });
    expect(out.items[1].note).toBeNull();
    expect(placeOrdersRequest.parse({ items: [item()] }).items[0].note).toBeNull();
  });

  it("takes 1 to 20 items, each service once", () => {
    expect(errorsOf(placeOrdersRequest, { items: [] })).toEqual({ items: ["Add at least one test or procedure"] });
    expect(errorsOf(placeOrdersRequest, {})).toHaveProperty("items");
    const many = Array.from({ length: MAX_ORDER_ITEMS + 1 }, (_, i) => item({ serviceId: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}` }));
    expect(errorsOf(placeOrdersRequest, { items: many })).toEqual({ items: [`Order at most ${MAX_ORDER_ITEMS} items at a time`] });
    expect(placeOrdersRequest.safeParse({ items: many.slice(0, MAX_ORDER_ITEMS) }).success).toBe(true);
    expect(errorsOf(placeOrdersRequest, { items: [item(), item({ priority: "URGENT" })] })).toEqual({ items: ["Each test or procedure can be added only once"] });
    expect(errorsOf(placeOrdersRequest, { items: [item({ serviceId: ID(1).toUpperCase() }), item()] })).toEqual({ items: ["Each test or procedure can be added only once"] });
  });

  it("never takes a price, a status, a patient, a doctor or a payer", () => {
    for (const extra of [{ amountPaise: 0 }, { priceListId: ID(3) }, { status: "ORDERED" }, { patientId: ID(4) }, { orderedBy: ID(5) }, { price: 1 }]) {
      expect(unrecognised(placeOrdersRequest, { items: [item(extra)] }), JSON.stringify(extra)).toBe(true);
    }
    expect(unrecognised(placeOrdersRequest, { items: [item()], visitId: ID(2) })).toBe(true);
  });

  it("each field has its own message, never the typed value", () => {
    expect(errorsOf(placeOrdersRequest, { items: [item({ serviceId: "CBC" })] })).toEqual({ "items.0.serviceId": ["Choose the test or procedure"] });
    expect(errorsOf(placeOrdersRequest, { items: [item({ priority: "STAT" })] })).toEqual({ "items.0.priority": ["Choose Routine or Urgent"] });
    expect(errorsOf(placeOrdersRequest, { items: [item({ priority: "urgent" })] })).toEqual({ "items.0.priority": ["Choose Routine or Urgent"] });
    expect(errorsOf(placeOrdersRequest, { items: [item({ note: "x".repeat(501) })] })).toEqual({ "items.0.note": ["Use at most 500 characters"] });
    expect(errorsOf(placeOrdersRequest, { items: [item({ note: `a${RLM}b` })] })).toEqual({ "items.0.note": ["Remove hidden characters (control or text-direction marks)"] });
    const r = placeOrdersRequest.safeParse({ items: [item({ serviceId: "secret-typed-value" })] });
    expect(JSON.stringify(r.error.issues.map((i) => i.message))).not.toContain("secret-typed-value");
  });

  it("refuses hostile shapes", () => {
    for (const bad of [null, [], "orders", 42, undefined, { items: "x" }, { items: [null] }, { items: [[]] }, { items: { length: 1 } }]) {
      expect(placeOrdersRequest.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(unrecognised(placeOrdersRequest, JSON.parse(`{"items":[{"serviceId":"${ID(1)}","priority":"ROUTINE","__proto__":{"x":1}}]}`))).toBe(true);
  });
});

describe("cancelOrderItemRequest", () => {
  it("needs a reason of 3 to 200 clean characters and the version", () => {
    expect(cancelOrderItemRequest.parse({ reason: "  Patient  declined ", version: 0 })).toEqual({ reason: "Patient declined", version: 0 });
    expect(errorsOf(cancelOrderItemRequest, { version: 0 })).toEqual({ reason: ["Say why the item is cancelled"] });
    expect(errorsOf(cancelOrderItemRequest, { reason: "no", version: 0 })).toEqual({ reason: ["Say why the item is cancelled"] });
    expect(errorsOf(cancelOrderItemRequest, { reason: "x".repeat(201), version: 0 })).toEqual({ reason: ["Use at most 200 characters"] });
    expect(errorsOf(cancelOrderItemRequest, { reason: `Left ${RLM}early`, version: 0 })).toEqual({ reason: ["Remove hidden characters (control or text-direction marks)"] });
    for (const v of [undefined, null, -1, 1.5, "3", 2 ** 31]) expect(errorsOf(cancelOrderItemRequest, { reason: "Patient declined", version: v }), String(v)).toHaveProperty("version");
    for (const extra of [{ status: "CANCELLED" }, { amountPaise: 0 }, { cancelledAt: "2026-12-16T10:00:00Z" }]) {
      expect(unrecognised(cancelOrderItemRequest, { reason: "Patient declined", version: 1, ...extra }), JSON.stringify(extra)).toBe(true);
    }
  });
});

describe("orderPaymentRequest", () => {
  it("cash needs no reference (blank means none); card and UPI need one", () => {
    expect(orderPaymentRequest.parse(pay())).toEqual({ orderItemIds: [ID(1)], mode: "CASH", reference: null, expectedAmountPaise: 30_000, includeFee: false });
    expect(orderPaymentRequest.parse(pay({ reference: "  " })).reference).toBeNull();
    expect(orderPaymentRequest.parse(pay({ mode: "UPI", reference: " 4417 2290 " })).reference).toBe("4417 2290");
    expect(errorsOf(orderPaymentRequest, pay({ mode: "CARD" }))).toEqual({ reference: ["Enter the reference number from the card slip or the UPI screen"] });
    expect(errorsOf(orderPaymentRequest, pay({ reference: "AUTH77" }))).toEqual({ reference: ["A cash payment has no reference"] });
  });

  it("includeFee (slice 10b) collects the late-priced fee too, and lets the item list be empty", () => {
    expect(orderPaymentRequest.parse(pay({ includeFee: true })).includeFee).toBe(true);
    expect(orderPaymentRequest.parse(pay({ orderItemIds: [], includeFee: true }))).toMatchObject({ orderItemIds: [], includeFee: true });
    expect(errorsOf(orderPaymentRequest, pay({ orderItemIds: [], includeFee: false }))).toEqual({ orderItemIds: ["Choose the items to pay for"] });
    expect(errorsOf(orderPaymentRequest, pay({ includeFee: "yes" }))).toHaveProperty("includeFee");
  });

  it("the items: 1 to 100 distinct ids", () => {
    expect(errorsOf(orderPaymentRequest, pay({ orderItemIds: [] }))).toEqual({ orderItemIds: ["Choose the items to pay for"] });
    expect(errorsOf(orderPaymentRequest, pay({ orderItemIds: undefined }))).toHaveProperty("orderItemIds");
    expect(errorsOf(orderPaymentRequest, pay({ orderItemIds: [ID(1), ID(1).toUpperCase()] }))).toEqual({ orderItemIds: ["Each item can be paid for only once"] });
    expect(errorsOf(orderPaymentRequest, pay({ orderItemIds: ["CBC"] }))).toEqual({ "orderItemIds.0": ["Choose the items to pay for"] });
    expect(errorsOf(orderPaymentRequest, pay({ orderItemIds: ID(1) }))).toHaveProperty("orderItemIds");
    const many = Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-000000000${String(i).padStart(3, "0")}`);
    expect(errorsOf(orderPaymentRequest, pay({ orderItemIds: many }))).toEqual({ orderItemIds: ["Too many items in one payment"] });
  });

  it("the expected amount is an integer of paise from 1 to the cash limit", () => {
    expect(orderPaymentRequest.safeParse(pay({ expectedAmountPaise: MAX_CASH_PAISE })).success).toBe(true);
    for (const v of [undefined, null, 0, -1, 1.5, "300", MAX_CASH_PAISE + 1, Number.NaN, Infinity]) {
      expect(errorsOf(orderPaymentRequest, pay({ expectedAmountPaise: v })), String(v)).toHaveProperty("expectedAmountPaise");
    }
  });

  it("never takes a price per item, a visit, a patient or a session", () => {
    for (const extra of [{ amountPaise: 100 }, { items: [{ id: ID(1), amountPaise: 1 }] }, { visitId: ID(2) }, { cashierSessionId: ID(3) }, { receiptNo: "RC-2627-000001" }]) {
      expect(unrecognised(orderPaymentRequest, pay(extra)), JSON.stringify(extra)).toBe(true);
    }
    for (const bad of [null, [], "pay", undefined]) expect(orderPaymentRequest.safeParse(bad).success).toBe(false);
  });
});

describe("params and queries", () => {
  it("the item id is a UUID, lower-cased", () => {
    expect(orderItemIdParams.parse({ id: ID(1).toUpperCase() })).toEqual({ id: ID(1) });
    expect(errorsOf(orderItemIdParams, { id: "1" })).toEqual({ id: ["Not a valid order item id"] });
    expect(unrecognised(orderItemIdParams, { id: ID(1), x: 1 })).toBe(true);
  });

  it("the orderables search: 2 to 60 clean characters, or none", () => {
    expect(orderablesQuery.parse({ q: "  cbc  " })).toEqual({ q: "cbc" });
    expect(orderablesQuery.parse({})).toEqual({});
    expect(orderablesQuery.parse({ q: "  " })).toEqual({ q: null });
    expect(errorsOf(orderablesQuery, { q: "c" })).toEqual({ q: ["Type at least 2 characters"] });
    expect(errorsOf(orderablesQuery, { q: "x".repeat(61) })).toEqual({ q: ["Use at most 60 characters"] });
    expect(errorsOf(orderablesQuery, { q: `a${RLM}b` })).toEqual({ q: ["Remove hidden characters (control or text-direction marks)"] });
    expect(unrecognised(orderablesQuery, { q: "cbc", category: "PROCEDURE" })).toBe(true);
  });

  it("the dues take only a bounded cursor", () => {
    expect(orderDuesQuery.parse({})).toEqual({});
    expect(orderDuesQuery.parse({ cursor: "abc" })).toEqual({ cursor: "abc" });
    expect(errorsOf(orderDuesQuery, { cursor: "x".repeat(101) })).toEqual({ cursor: ["Not a valid page"] });
    expect(orderDuesQuery.safeParse({ cursor: 5 }).success).toBe(false);
    expect(unrecognised(orderDuesQuery, { date: "2026-12-16" })).toBe(true);
  });
});
