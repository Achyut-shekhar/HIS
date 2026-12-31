import { describe, expect, it } from "vitest";
import { MAX_CASH_PAISE } from "../billing-limits.js";
import { DOCTOR_INELIGIBLE_REASONS } from "./billing.js";
import {
  cancelVisitRequest,
  leftOpenQuery,
  notSeenRequest,
  VISIT_DAY_STATES,
  createVisitRequest,
  departmentIdParams,
  FEE_STATUSES,
  OPD_DOCTOR_INELIGIBLE_REASONS,
  opdNoQuery,
  panelReference,
  patientVisitsParams,
  PAYER_KINDS,
  PAYMENT_MODES,
  QUEUE_REFRESH_SECONDS,
  VISIT_HISTORY_DAYS,
  VISIT_STATUSES,
  VISIT_TYPES,
  visitIdParams,
  visitPayer,
  visitPaymentRequest,
  visitStepRequest,
} from "./opd.js";

// Synthetic values only.
const ch = (...codes) => String.fromCharCode(...codes);
const RLM = ch(0x200f);
const UUID_UPPER = "8F3B1C2A-1D2E-4F5A-9B6C-7D8E9F0A1B2C";
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;

/** { field: [messages] } for a failed parse, or null when it passes. */
function errorsOf(schema, value) {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const out = {};
  for (const i of r.error.issues) (out[i.path.join(".")] ??= []).push(i.message);
  return out;
}
const unrecognised = (schema, value) => {
  const r = schema.safeParse(value);
  return !r.success && r.error.issues.some((i) => i.code === "unrecognized_keys");
};

const visit = (over = {}) => ({ departmentId: ID(1), doctorStaffId: ID(2), serviceId: ID(3), visitType: "NEW", payer: { kind: "CASH" }, ...over });
const panel = (over = {}) => ({ kind: "PANEL", priceListId: ID(4), reference: "POL-2291/7", ...over });
const pay = (over = {}) => ({ mode: "CASH", expectedAmountPaise: 50_000, ...over });

describe("constants", () => {
  it("match the database enums and are frozen", () => {
    expect(VISIT_TYPES).toEqual(["NEW", "FOLLOW_UP"]);
    expect(VISIT_STATUSES).toEqual(["REGISTERED", "WAITING", "IN_CONSULTATION", "COMPLETED", "CANCELLED", "NOT_SEEN"]);
    expect(PAYER_KINDS).toEqual(["CASH", "PANEL"]);
    expect(FEE_STATUSES).toEqual(["DUE", "PAID", "PANEL", "FREE", "NO_TARIFF", "CANCELLED"]);
    expect(PAYMENT_MODES).toEqual(["CASH", "CARD", "UPI"]);
    expect(OPD_DOCTOR_INELIGIBLE_REASONS).toEqual([...DOCTOR_INELIGIBLE_REASONS, "NOT_IN_DEPARTMENT"]);
    expect(VISIT_HISTORY_DAYS).toBe(90);
    expect(QUEUE_REFRESH_SECONDS).toBe(15);
    for (const list of [VISIT_TYPES, VISIT_STATUSES, PAYER_KINDS, FEE_STATUSES, OPD_DOCTOR_INELIGIBLE_REASONS]) expect(Object.isFrozen(list)).toBe(true);
  });
});

describe("createVisitRequest", () => {
  it("parses a cash visit and a panel visit, ids lower-cased", () => {
    expect(createVisitRequest.parse(visit({ departmentId: UUID_UPPER }))).toEqual({ ...visit(), departmentId: UUID_UPPER.toLowerCase() });
    expect(createVisitRequest.parse(visit({ visitType: "FOLLOW_UP", payer: panel({ reference: "  pol  77 " }) })).payer).toEqual({
      kind: "PANEL",
      priceListId: ID(4),
      reference: "pol 77",
    });
  });

  it("never takes a price, a status, a token, a date or a patient", () => {
    for (const extra of [{ amountPaise: 0 }, { status: "WAITING" }, { tokenNo: 1 }, { serviceDate: "2026-12-15" }, { patientId: ID(5) }, { priceListId: ID(4) }, { visitNo: "1234567890" }]) {
      expect(unrecognised(createVisitRequest, visit(extra)), JSON.stringify(extra)).toBe(true);
    }
  });

  it("a cash payer has nothing else; a panel needs its list and a reference", () => {
    expect(unrecognised(createVisitRequest, visit({ payer: { kind: "CASH", priceListId: ID(4) } }))).toBe(true);
    expect(unrecognised(createVisitRequest, visit({ payer: { kind: "CASH", reference: "X1" } }))).toBe(true);
    expect(errorsOf(createVisitRequest, visit({ payer: panel({ reference: undefined }) }))).toEqual({ "payer.reference": ["Enter the panel's reference number"] });
    expect(errorsOf(createVisitRequest, visit({ payer: panel({ reference: "   " }) }))).toEqual({ "payer.reference": ["Enter the panel's reference number"] });
    expect(errorsOf(createVisitRequest, visit({ payer: panel({ priceListId: "CASH" }) }))).toEqual({ "payer.priceListId": ["Choose the panel"] });
    expect(errorsOf(createVisitRequest, visit({ payer: { kind: "INSURANCE" } }))).toEqual({ "payer.kind": ["Choose Cash or a panel"] });
    expect(errorsOf(createVisitRequest, visit({ payer: undefined }))).not.toBeNull();
    expect(unrecognised(createVisitRequest, visit({ payer: panel({ amountPaise: 100 }) }))).toBe(true);
  });

  it("a panel reference: 1 to 40 characters, a letter or digit first, no hidden characters", () => {
    expect(panelReference.parse("A".repeat(40))).toHaveLength(40);
    expect(errorsOf(panelReference, "A".repeat(41))).toEqual({ "": ["Use at most 40 characters"] });
    for (const bad of ["=HYPERLINK(1)", "+1", "-1", "@A"]) expect(errorsOf(panelReference, bad), bad).toEqual({ "": ["Start with a letter or digit"] });
    for (const bad of [`POL${RLM}1`, "POL\n1", `POL${ch(0x202e)}1`, `${ch(0xad)}POL`]) {
      expect(errorsOf(panelReference, bad), JSON.stringify(bad)).toEqual({ "": ["Remove hidden characters (control or text-direction marks)"] });
    }
  });

  it("each field has its own message, never the typed value", () => {
    expect(errorsOf(createVisitRequest, visit({ departmentId: "MEDICINE" }))).toEqual({ departmentId: ["Choose the department"] });
    expect(errorsOf(createVisitRequest, visit({ doctorStaffId: "DEMO-0003" }))).toEqual({ doctorStaffId: ["Choose the doctor"] });
    expect(errorsOf(createVisitRequest, visit({ serviceId: "CONS-GEN" }))).toEqual({ serviceId: ["Choose the consultation"] });
    expect(errorsOf(createVisitRequest, visit({ visitType: "new" }))).toEqual({ visitType: ["Choose New or Follow-up"] });
    const r = createVisitRequest.safeParse(visit({ serviceId: "secret-typed-value" }));
    expect(JSON.stringify(r.error.issues.map((i) => i.message))).not.toContain("secret-typed-value");
  });

  it("refuses hostile shapes", () => {
    for (const bad of [null, [], "visit", 42, undefined]) expect(createVisitRequest.safeParse(bad).success, String(bad)).toBe(false);
    // A "__proto__" key from JSON is an own key: refused as unknown, never merged into the prototype.
    expect(unrecognised(createVisitRequest, JSON.parse(`{"departmentId":"${ID(1)}","doctorStaffId":"${ID(2)}","serviceId":"${ID(3)}","visitType":"NEW","payer":{"kind":"CASH"},"__proto__":{"x":1}}`))).toBe(true);
    expect(visitPayer.safeParse({ kind: "PANEL", priceListId: [ID(4)], reference: "X1" }).success).toBe(false);
  });
});

describe("cancelVisitRequest and visitStepRequest", () => {
  it("a cancel needs a reason of 3 to 200 clean characters and the version", () => {
    expect(cancelVisitRequest.parse({ reason: "  Patient  left ", version: 0 })).toEqual({ reason: "Patient left", version: 0 });
    expect(errorsOf(cancelVisitRequest, { version: 0 })).toEqual({ reason: ["Say why the visit is cancelled"] });
    expect(errorsOf(cancelVisitRequest, { reason: "no", version: 0 })).toEqual({ reason: ["Say why the visit is cancelled"] });
    expect(errorsOf(cancelVisitRequest, { reason: "x".repeat(201), version: 0 })).toEqual({ reason: ["Use at most 200 characters"] });
    expect(errorsOf(cancelVisitRequest, { reason: `Left ${RLM}early`, version: 0 })).toEqual({ reason: ["Remove hidden characters (control or text-direction marks)"] });
    expect(errorsOf(cancelVisitRequest, { reason: "Patient left" })).toHaveProperty("version");
    expect(unrecognised(cancelVisitRequest, { reason: "Patient left", version: 0, status: "CANCELLED" })).toBe(true);
  });

  it("call and finish carry only the version", () => {
    expect(visitStepRequest.parse({ version: 7 })).toEqual({ version: 7 });
    for (const v of [undefined, null, -1, 1.5, "3", 2 ** 31]) expect(errorsOf(visitStepRequest, { version: v }), String(v)).toHaveProperty("version");
    for (const extra of [{ status: "COMPLETED" }, { doctorStaffId: ID(2) }, { calledAt: "2026-12-15T10:00:00Z" }]) {
      expect(unrecognised(visitStepRequest, { version: 1, ...extra }), JSON.stringify(extra)).toBe(true);
    }
  });
});

describe("notSeenRequest and leftOpenQuery (slice 9)", () => {
  it("a not-seen closing needs a reason of 3 to 200 clean characters and the version, nothing else", () => {
    expect(notSeenRequest.parse({ reason: "  Patient  never came ", version: 2 })).toEqual({ reason: "Patient never came", version: 2 });
    expect(errorsOf(notSeenRequest, { version: 0 })).toEqual({ reason: ["Say why the visit is closed as not seen"] });
    expect(errorsOf(notSeenRequest, { reason: "no", version: 0 })).toEqual({ reason: ["Say why the visit is closed as not seen"] });
    expect(errorsOf(notSeenRequest, { reason: "x".repeat(201), version: 0 })).toEqual({ reason: ["Use at most 200 characters"] });
    expect(errorsOf(notSeenRequest, { reason: `Left ${RLM}early`, version: 0 })).toHaveProperty("reason");
    expect(errorsOf(notSeenRequest, { reason: "Patient left" })).toHaveProperty("version");
    for (const extra of [{ status: "NOT_SEEN" }, { notSeenBy: ID(1) }, { refund: true }]) {
      expect(unrecognised(notSeenRequest, { reason: "Patient left", version: 0, ...extra }), JSON.stringify(extra)).toBe(true);
    }
  });

  it("the left-open list takes only a cursor (no filters)", () => {
    expect(leftOpenQuery.parse({})).toEqual({});
    expect(leftOpenQuery.parse({ cursor: "abc" })).toEqual({ cursor: "abc" });
    expect(unrecognised(leftOpenQuery, { patient: "Asha" })).toBe(true);
    expect(leftOpenQuery.safeParse({ cursor: "x".repeat(101) }).success).toBe(false);
    expect(VISIT_DAY_STATES).toEqual(["OPEN", "CLOSED", "LEFT_OPEN"]);
    expect(Object.isFrozen(VISIT_DAY_STATES)).toBe(true);
  });
});

describe("visitPaymentRequest", () => {
  it("cash needs no reference (blank means none); card and UPI need one", () => {
    expect(visitPaymentRequest.parse(pay())).toEqual({ mode: "CASH", reference: null, expectedAmountPaise: 50_000 });
    expect(visitPaymentRequest.parse(pay({ reference: "  " })).reference).toBeNull();
    expect(visitPaymentRequest.parse(pay({ mode: "UPI", reference: " 4417 2290 " })).reference).toBe("4417 2290");
    expect(visitPaymentRequest.parse(pay({ mode: "CARD", reference: "AUTH77" })).mode).toBe("CARD");
    for (const mode of ["CARD", "UPI"]) {
      expect(errorsOf(visitPaymentRequest, pay({ mode })), mode).toEqual({ reference: ["Enter the reference number from the card slip or the UPI screen"] });
      expect(errorsOf(visitPaymentRequest, pay({ mode, reference: "" })), mode).toEqual({ reference: ["Enter the reference number from the card slip or the UPI screen"] });
    }
    expect(errorsOf(visitPaymentRequest, pay({ reference: "TXN1" }))).toEqual({ reference: ["A cash payment has no reference"] });
    expect(errorsOf(visitPaymentRequest, pay({ mode: "cash" }))).toEqual({ mode: ["Choose Cash, Card or UPI"] });
    expect(errorsOf(visitPaymentRequest, pay({ mode: "CHEQUE" }))).toEqual({ mode: ["Choose Cash, Card or UPI"] });
  });

  it("the expected amount is a whole number of paise from 0 (a fully discounted fee), never rupees, a float or a string", () => {
    expect(visitPaymentRequest.parse(pay({ expectedAmountPaise: 0 })).expectedAmountPaise).toBe(0);
    expect(visitPaymentRequest.parse(pay({ expectedAmountPaise: 1 })).expectedAmountPaise).toBe(1);
    expect(visitPaymentRequest.parse(pay({ expectedAmountPaise: MAX_CASH_PAISE })).expectedAmountPaise).toBe(MAX_CASH_PAISE);
    for (const bad of [-500, 500.5, "500", null, undefined, NaN, Infinity, MAX_CASH_PAISE + 1, 2 ** 53, 1e308]) {
      expect(errorsOf(visitPaymentRequest, pay({ expectedAmountPaise: bad })), String(bad)).toEqual({ expectedAmountPaise: ["Reload the visit: the amount on your screen is missing"] });
    }
  });

  it("never takes the amount to charge, a receipt number, a session or a patient", () => {
    for (const extra of [{ amountPaise: 1 }, { receiptNo: "RC-2627-000001" }, { cashierSessionId: ID(6) }, { patientId: ID(5) }, { chargeIds: [ID(7)] }]) {
      expect(unrecognised(visitPaymentRequest, pay(extra)), JSON.stringify(extra)).toBe(true);
    }
  });
});

describe("params and queries", () => {
  it("ids are UUIDs kept lower-case", () => {
    expect(visitIdParams.parse({ id: UUID_UPPER })).toEqual({ id: UUID_UPPER.toLowerCase() });
    expect(departmentIdParams.parse({ id: UUID_UPPER })).toEqual({ id: UUID_UPPER.toLowerCase() });
    expect(patientVisitsParams.parse({ patientId: UUID_UPPER })).toEqual({ patientId: UUID_UPPER.toLowerCase() });
    expect(errorsOf(visitIdParams, { id: "1234567890" })).toEqual({ id: ["Not a valid visit id"] });
    expect(errorsOf(patientVisitsParams, { patientId: "98765432101" })).toEqual({ patientId: ["Not a valid patient id"] });
    expect(errorsOf(departmentIdParams, { id: "MEDICINE" })).toEqual({ id: ["Not a valid department id"] });
  });

  it("the OPD lists take no query: a date or a filter in the URL is refused", () => {
    expect(opdNoQuery.parse({})).toEqual({});
    for (const q of [{ date: "2026-12-15" }, { doctorStaffId: ID(2) }, { q: "name" }]) expect(opdNoQuery.safeParse(q).success, JSON.stringify(q)).toBe(false);
  });
});
