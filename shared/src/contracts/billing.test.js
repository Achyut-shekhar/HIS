import { describe, expect, it } from "vitest";
import { MAX_EFFECTIVE_AHEAD_DAYS, MAX_FORM_LINES } from "../billing-limits.js";
import { MAX_TARIFF_PAISE } from "../money.js";
import { MAX_CASH_PAISE, MAX_FLOAT_PAISE } from "../billing-limits.js";
import {
  amountPaise,
  CASHIER_SESSION_STATUSES,
  cashierSessionIdParams,
  CATALOGUE_OPS,
  CHARGE_EXCEPTION_REASONS,
  closeCashierSessionRequest,
  counterName,
  noQuery,
  openCashierSessionRequest,
  PAYMENT_MODES,
  paymentReference,
  receiptIdParams,
  catalogueChangeRequest,
  catalogueLineInput,
  departmentCode,
  DOCTOR_INELIGIBLE_REASONS,
  effectiveDate,
  employeeNo,
  listTariffsQuery,
  PANEL_PAYER_TYPES,
  PAYER_TYPES,
  priceListCode,
  priceListIdParams,
  priceListName,
  SERVICE_CATEGORIES,
  serviceCode,
  serviceIdParams,
  serviceListQuery,
  serviceName,
  TARIFF_ACTIONS,
  TARIFF_CHANGE_REASONS,
  tariffChangeRequest,
  tariffLineInput,
  proposeDiscountRequest,
  proposeRefundRequest,
  withdrawProposalRequest,
  discountIdParams,
  refundIdParams,
  discountSearchRequest,
  refundSearchRequest,
  refundsToPayQuery,
  payRefundRequest,
  closeDayRequest,
  dayCloseDateParams,
  dayClosesQuery,
  chargeExceptionsQuery,
  chargeExceptionIdParams,
  DISCOUNT_REASON_CODES,
  REFUND_REASON_CODES,
} from "./billing.js";

// Synthetic values only.
const ch = (...codes) => String.fromCharCode(...codes);
const DOTLESS_I = ch(0x131);
const RLM = ch(0x200f); // right-to-left mark
const LRO = ch(0x202d); // left-to-right override
const NBSP = ch(0xa0);
const UUID_UPPER = "8F3B1C2A-1D2E-4F5A-9B6C-7D8E9F0A1B2C";

/** { field: [messages] } for a failed parse, or null when it passes. */
function errorsOf(schema, value) {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const out = {};
  for (const i of r.error.issues) (out[i.path.join(".")] ??= []).push(i.message);
  return out;
}

const setLine = (over = {}) => ({ priceListCode: "cash", serviceCode: "cons-gen", action: "SET", amountPaise: 50000, ...over });
const change = (over = {}) => ({ effectiveFrom: "2027-04-01", reason: "REVISION", lines: [setLine()], ...over });
const serviceLine = (over = {}) => ({ op: "SERVICE_CREATE", code: "lab-cbc", name: "Complete blood count", category: "INVESTIGATION", doctorPricing: false, ...over });
const panelLine = (over = {}) => ({ op: "PRICE_LIST_CREATE", code: "demo-tpa", name: "Demo TPA", payerType: "TPA", fallbackToCash: true, ...over });

describe("constants", () => {
  it("match the database enums and are frozen", () => {
    expect(PAYER_TYPES).toEqual(["CASH", "CORPORATE", "INSURER", "TPA", "GOVT_SCHEME"]);
    expect(PANEL_PAYER_TYPES).toEqual(["CORPORATE", "INSURER", "TPA", "GOVT_SCHEME"]);
    expect(SERVICE_CATEGORIES).toEqual(["CONSULTATION", "INVESTIGATION", "PROCEDURE", "ACCOMMODATION", "OTHER"]);
    expect(TARIFF_ACTIONS).toEqual(["SET", "END"]);
    expect(TARIFF_CHANGE_REASONS).toEqual(["NEW_SERVICE", "REVISION", "PANEL_AGREEMENT", "CORRECTION", "DISCONTINUE", "OTHER"]);
    expect(CATALOGUE_OPS).toEqual(["SERVICE_CREATE", "SERVICE_UPDATE", "SERVICE_DEACTIVATE", "PRICE_LIST_CREATE", "PRICE_LIST_DEACTIVATE"]);
    expect(DOCTOR_INELIGIBLE_REASONS).toEqual(["STAFF_NOT_ACTIVE", "NO_ACTIVE_LOGIN", "NOT_A_DOCTOR", "NO_CURRENT_REGISTRATION"]);
    for (const list of [PAYER_TYPES, PANEL_PAYER_TYPES, SERVICE_CATEGORIES, TARIFF_ACTIONS, TARIFF_CHANGE_REASONS, CATALOGUE_OPS, DOCTOR_INELIGIBLE_REASONS]) {
      expect(Object.isFrozen(list)).toBe(true);
    }
  });

  it("limits are the documented values", () => {
    expect(MAX_FORM_LINES).toBe(100);
    expect(MAX_EFFECTIVE_AHEAD_DAYS).toBe(366);
  });
});

describe("codes", () => {
  it("are trimmed and upper-cased", () => {
    expect(serviceCode.parse(" cons-gen ")).toBe("CONS-GEN");
    expect(serviceCode.parse("X1")).toBe("X1");
    expect(serviceCode.parse("A".repeat(24))).toHaveLength(24);
    expect(priceListCode.parse("demo_tpa")).toBe("DEMO_TPA");
    expect(priceListCode.parse("A".repeat(16))).toHaveLength(16);
    expect(departmentCode.parse(" laboratory ")).toBe("LABORATORY");
    expect(departmentCode.parse("x")).toBe("X");
  });

  it("are upper-cased only after the ASCII check, so look-alike letters are refused", () => {
    // The dotless i and the long s upper-case to I and S: refused before that can happen.
    for (const bad of [`${DOTLESS_I}D-1`, `LAB-${ch(0x17f)}`, `C${ch(0x430)}SH`]) {
      expect(errorsOf(serviceCode, bad), bad).not.toBeNull();
      expect(errorsOf(priceListCode, bad), bad).not.toBeNull();
      expect(errorsOf(departmentCode, bad), bad).not.toBeNull();
    }
  });

  it("refuse the wrong shapes, without echoing them", () => {
    for (const bad of ["", "A", "-AB", "A B", "A_B", "A".repeat(25), "A/B"]) {
      const errors = errorsOf(serviceCode, bad);
      expect(errors, bad).toEqual({ "": ["A service code has 2 to 24 letters, digits or hyphens, and starts with a letter or digit"] });
    }
    for (const bad of ["", "C", "1CASH", "_A", "A".repeat(17), "A.B"]) expect(errorsOf(priceListCode, bad), bad).not.toBeNull();
    for (const bad of ["", "-X", "A".repeat(33), "A B"]) expect(errorsOf(departmentCode, bad), bad).not.toBeNull();
    expect(errorsOf(serviceCode, 42)).not.toBeNull();
  });

  it("employee numbers are kept as typed (the column has no case rule)", () => {
    expect(employeeNo.parse(" e-0001/b_2 ")).toBe("e-0001/b_2");
    for (const bad of ["", "/E1", "E 1", "E".repeat(33), `E${DOTLESS_I}`]) expect(errorsOf(employeeNo, bad), bad).not.toBeNull();
  });
});

describe("amounts and dates", () => {
  it("amountPaise is a whole number from 0 to the cap", () => {
    expect(amountPaise.parse(0)).toBe(0);
    expect(amountPaise.parse(MAX_TARIFF_PAISE)).toBe(MAX_TARIFF_PAISE);
    for (const bad of [1.5, -1, MAX_TARIFF_PAISE + 1, "500", NaN, Infinity, null]) {
      expect(errorsOf(amountPaise, bad), String(bad)).not.toBeNull();
    }
  });

  it("effectiveDate is a real YYYY-MM-DD date", () => {
    expect(effectiveDate.parse("2028-02-29")).toBe("2028-02-29");
    for (const bad of ["2027-02-29", "2027-4-1", "01/04/2027", "2027-04-01T00:00:00Z", "", 20270401]) {
      expect(errorsOf(effectiveDate, bad), String(bad)).toEqual({ "": ["Enter a real date as YYYY-MM-DD"] });
    }
  });
});

describe("names", () => {
  it("are trimmed with single spaces, and may hold any clean script after the first character", () => {
    expect(serviceName.parse("  X-ray   chest  (PA view) ")).toBe("X-ray chest (PA view)");
    expect(serviceName.parse(`ECG${NBSP}12 lead`)).toBe("ECG 12 lead");
    expect(serviceName.parse(`2D Echo ${ch(0x0907, 0x0915, 0x094b)}`)).toBe(`2D Echo ${ch(0x0907, 0x0915, 0x094b)}`);
    expect(priceListName.parse("Demo TPA")).toBe("Demo TPA");
  });

  it("refuse a first character that is not a letter or digit", () => {
    for (const bad of ["=HYPERLINK(1)", "-5 tablets", "+Consult", "@SUM", " =X-ray", ".X-ray", `${ch(0xff1d)}X`]) {
      expect(errorsOf(serviceName, bad), JSON.stringify(bad)).toEqual({ "": ["Start the name with a letter or digit"] });
      expect(errorsOf(priceListName, bad), JSON.stringify(bad)).toEqual({ "": ["Start the name with a letter or digit"] });
    }
  });

  it("refuse hidden characters, line breaks and tabs included, before spaces are collapsed", () => {
    // The last four are format characters: a zero-width space (also first, where it would hide the
    // character a name starts with), a soft hyphen and a byte-order mark.
    for (const bad of [`${RLM}X-ray`, `X-ray ${LRO}chest`, "X-ray\nchest", "X-ray\tchest", "CBC\r", "CBC\u0000", `X-ray${ch(0x200b)}chest`, `${ch(0x200b)}X-ray`, `X-${ch(0xad)}ray`, `CBC${ch(0xfeff)}`]) {
      expect(errorsOf(serviceName, bad), JSON.stringify(bad)).toEqual({ "": ["Remove hidden characters (control or text-direction marks)"] });
    }
  });

  it("have 2 to 120 (service) or 100 (price list) characters", () => {
    expect(serviceName.parse("A".repeat(120))).toHaveLength(120);
    expect(errorsOf(serviceName, "A".repeat(121))).toEqual({ "": ["Use at most 120 characters"] });
    expect(priceListName.parse("A".repeat(100))).toHaveLength(100);
    expect(errorsOf(priceListName, "A".repeat(101))).toEqual({ "": ["Use at most 100 characters"] });
    expect(errorsOf(serviceName, "A")).toEqual({ "": ["Use at least 2 characters"] });
    expect(errorsOf(serviceName, "   ")).toEqual({ "": ["Enter the service name"] });
    expect(errorsOf(priceListName, undefined)).toEqual({ "": ["Enter the price list name"] });
  });
});

describe("tariffLineInput", () => {
  it("normalises codes and fills defaults", () => {
    expect(tariffLineInput.parse(setLine())).toEqual({
      priceListCode: "CASH",
      serviceCode: "CONS-GEN",
      doctorEmployeeNo: null,
      action: "SET",
      amountPaise: 50000,
    });
    expect(tariffLineInput.parse(setLine({ doctorEmployeeNo: "  " })).doctorEmployeeNo).toBeNull();
    expect(tariffLineInput.parse(setLine({ doctorEmployeeNo: " DEMO-0003 " })).doctorEmployeeNo).toBe("DEMO-0003");
    expect(tariffLineInput.parse({ priceListCode: "CASH", serviceCode: "CONS-GEN", action: "END" }).amountPaise).toBeNull();
  });

  it("a SET line needs an amount and an END line has none", () => {
    expect(errorsOf(tariffLineInput, setLine({ amountPaise: undefined }))).toEqual({ amountPaise: ["Enter the new price"] });
    expect(errorsOf(tariffLineInput, setLine({ amountPaise: null }))).toEqual({ amountPaise: ["Enter the new price"] });
    expect(errorsOf(tariffLineInput, setLine({ action: "END" }))).toEqual({ amountPaise: ["An END line has no amount"] });
    expect(tariffLineInput.parse(setLine({ amountPaise: 0 })).amountPaise).toBe(0); // zero is a price
  });

  it("is strict: ids and rupees are refused", () => {
    for (const extra of [{ priceListId: UUID_UPPER }, { serviceId: UUID_UPPER }, { amountRupees: "500" }]) {
      const r = tariffLineInput.safeParse(setLine(extra));
      expect(r.success, JSON.stringify(extra)).toBe(false);
      expect(r.error.issues.some((i) => i.code === "unrecognized_keys")).toBe(true);
    }
    expect(errorsOf(tariffLineInput, setLine({ action: "set" }))).toEqual({ action: ["Choose SET or END"] });
  });
});

describe("tariffChangeRequest", () => {
  it("parses a change with defaults", () => {
    expect(tariffChangeRequest.parse(change())).toEqual({
      effectiveFrom: "2027-04-01",
      reason: "REVISION",
      note: null,
      lines: [{ priceListCode: "CASH", serviceCode: "CONS-GEN", doctorEmployeeNo: null, action: "SET", amountPaise: 50000 }],
    });
  });

  it("holds 1 to 100 lines", () => {
    expect(tariffChangeRequest.parse(change({ lines: Array.from({ length: MAX_FORM_LINES }, () => setLine()) })).lines).toHaveLength(100);
    expect(errorsOf(tariffChangeRequest, change({ lines: Array.from({ length: MAX_FORM_LINES + 1 }, () => setLine()) }))).toEqual({
      lines: ["At most 100 lines in one change"],
    });
    expect(errorsOf(tariffChangeRequest, change({ lines: [] }))).toEqual({ lines: ["Add at least one line"] });
    expect(errorsOf(tariffChangeRequest, change({ lines: undefined }))).toEqual({ lines: ["Add at least one line"] });
  });

  it("OTHER needs a note; a note has 3 to 500 clean characters", () => {
    expect(errorsOf(tariffChangeRequest, change({ reason: "OTHER" }))).toEqual({ note: ["Add a note when the reason is Other"] });
    expect(errorsOf(tariffChangeRequest, change({ reason: "OTHER", note: "   " }))).toEqual({ note: ["Add a note when the reason is Other"] });
    expect(tariffChangeRequest.parse(change({ reason: "OTHER", note: " Board  decision " })).note).toBe("Board decision");
    expect(errorsOf(tariffChangeRequest, change({ note: "ok" }))).toEqual({ note: ["Write at least 3 characters"] });
    expect(errorsOf(tariffChangeRequest, change({ note: "x".repeat(501) }))).toEqual({ note: ["Use at most 500 characters"] });
    expect(errorsOf(tariffChangeRequest, change({ note: `Board ${RLM}decision` }))).toEqual({
      note: ["Remove hidden characters (control or text-direction marks)"],
    });
  });

  it("is strict, and the reason is one of the list", () => {
    expect(errorsOf(tariffChangeRequest, change({ source: "CSV" }))).not.toBeNull();
    expect(errorsOf(tariffChangeRequest, change({ reason: "WHIM" }))).toEqual({ reason: ["Choose the reason for the change"] });
    expect(errorsOf(tariffChangeRequest, change({ effectiveFrom: "2027-02-30" }))).toEqual({ effectiveFrom: ["Enter a real date as YYYY-MM-DD"] });
  });
});

describe("catalogueLineInput", () => {
  it("parses each op", () => {
    expect(catalogueLineInput.parse(serviceLine({ departmentCode: " laboratory " }))).toEqual({
      op: "SERVICE_CREATE",
      code: "LAB-CBC",
      name: "Complete blood count",
      category: "INVESTIGATION",
      departmentCode: "LABORATORY",
      doctorPricing: false,
    });
    expect(catalogueLineInput.parse(serviceLine({ op: "SERVICE_UPDATE", departmentCode: "" })).departmentCode).toBeNull();
    expect(catalogueLineInput.parse({ op: "SERVICE_DEACTIVATE", code: "lab-cbc" })).toEqual({ op: "SERVICE_DEACTIVATE", code: "LAB-CBC" });
    expect(catalogueLineInput.parse(panelLine())).toEqual({ op: "PRICE_LIST_CREATE", code: "DEMO-TPA", name: "Demo TPA", payerType: "TPA", fallbackToCash: true });
    expect(catalogueLineInput.parse({ op: "PRICE_LIST_DEACTIVATE", code: "demo-tpa" })).toEqual({ op: "PRICE_LIST_DEACTIVATE", code: "DEMO-TPA" });
  });

  it("each arm refuses the other arms' fields", () => {
    const unrecognised = (value) => {
      const r = catalogueLineInput.safeParse(value);
      return !r.success && r.error.issues.some((i) => i.code === "unrecognized_keys");
    };
    expect(unrecognised({ op: "SERVICE_DEACTIVATE", code: "LAB-CBC", name: "Complete blood count" })).toBe(true);
    expect(unrecognised(panelLine({ category: "OTHER" }))).toBe(true);
    expect(unrecognised(serviceLine({ payerType: "TPA" }))).toBe(true);
    expect(unrecognised(serviceLine({ fallbackToCash: false }))).toBe(true);
    expect(unrecognised({ op: "PRICE_LIST_DEACTIVATE", code: "DEMO-TPA", payerType: "TPA" })).toBe(true);
    expect(unrecognised(serviceLine({ serviceId: UUID_UPPER }))).toBe(true);
    expect(errorsOf(catalogueLineInput, { op: "SERVICE_RENAME", code: "LAB-CBC" })).not.toBeNull();
  });

  it("never creates a cash list", () => {
    expect(errorsOf(catalogueLineInput, panelLine({ payerType: "CASH" }))).toEqual({ payerType: ["The cash list already exists"] });
    expect(errorsOf(catalogueLineInput, panelLine({ code: "cash" }))).toEqual({ code: ["The cash list already exists"] });
    expect(errorsOf(catalogueLineInput, panelLine({ payerType: "PANEL" }))).toEqual({ payerType: ["Choose the payer type"] });
  });

  it("service lines need every field, and the name rules apply", () => {
    expect(errorsOf(catalogueLineInput, serviceLine({ doctorPricing: undefined }))).toEqual({
      doctorPricing: ["Say whether doctor-specific prices are allowed"],
    });
    expect(errorsOf(catalogueLineInput, serviceLine({ category: "LAB" }))).toEqual({ category: ["Choose the category"] });
    expect(errorsOf(catalogueLineInput, serviceLine({ name: "=cmd|' /C calc'!A0" }))).toEqual({ name: ["Start the name with a letter or digit"] });
    expect(errorsOf(catalogueLineInput, serviceLine({ name: "A".repeat(121) }))).toEqual({ name: ["Use at most 120 characters"] });
    expect(errorsOf(catalogueLineInput, panelLine({ name: "A".repeat(101) }))).toEqual({ name: ["Use at most 100 characters"] });
    expect(errorsOf(catalogueLineInput, serviceLine({ departmentCode: `LAB${DOTLESS_I}` }))).not.toBeNull();
    expect(errorsOf(catalogueLineInput, panelLine({ fallbackToCash: "yes" }))).toEqual({
      fallbackToCash: ["Say whether this panel uses cash prices where it has none"],
    });
  });
});

describe("catalogueChangeRequest", () => {
  it("holds 1 to 100 lines and an optional note", () => {
    const parsed = catalogueChangeRequest.parse({ lines: [serviceLine(), panelLine()] });
    expect(parsed.note).toBeNull();
    expect(parsed.lines).toHaveLength(2);
    expect(catalogueChangeRequest.parse({ lines: Array.from({ length: MAX_FORM_LINES }, () => serviceLine()) }).lines).toHaveLength(100);
    expect(errorsOf(catalogueChangeRequest, { lines: Array.from({ length: MAX_FORM_LINES + 1 }, () => serviceLine()) })).toEqual({
      lines: ["At most 100 lines in one change"],
    });
    expect(errorsOf(catalogueChangeRequest, { lines: [] })).toEqual({ lines: ["Add at least one line"] });
    expect(errorsOf(catalogueChangeRequest, { lines: [serviceLine()], note: "ok" })).toEqual({ note: ["Write at least 3 characters"] });
    expect(errorsOf(catalogueChangeRequest, { lines: [serviceLine()], source: "FORM" })).not.toBeNull();
  });
});

describe("queries and params", () => {
  it("serviceListQuery: a blank q means no search; otherwise 2 to 60 clean characters", () => {
    expect(serviceListQuery.parse({})).toEqual({});
    expect(serviceListQuery.parse({ q: "  " }).q).toBeNull();
    expect(serviceListQuery.parse({ q: "  blood   count " }).q).toBe("blood count");
    expect(errorsOf(serviceListQuery, { q: "x" })).toEqual({ q: ["Type at least 2 characters"] });
    expect(errorsOf(serviceListQuery, { q: "x".repeat(61) })).toEqual({ q: ["Use at most 60 characters"] });
    expect(errorsOf(serviceListQuery, { q: `cb${RLM}c` })).toEqual({ q: ["Remove hidden characters (control or text-direction marks)"] });
    expect(errorsOf(serviceListQuery, { q: ["ab", "cd"] })).not.toBeNull(); // a repeated query parameter
    expect(serviceListQuery.parse({ category: "PROCEDURE" }).category).toBe("PROCEDURE");
    expect(errorsOf(serviceListQuery, { category: "procedure" })).toEqual({ category: ["Choose the category"] });
    expect(errorsOf(serviceListQuery, { cursor: "c".repeat(101) })).not.toBeNull();
    expect(errorsOf(serviceListQuery, { page: "2" })).not.toBeNull();
  });

  it("listTariffsQuery takes an optional date", () => {
    expect(listTariffsQuery.parse({})).toEqual({});
    expect(listTariffsQuery.parse({ on: "2027-04-01" })).toEqual({ on: "2027-04-01" });
    expect(errorsOf(listTariffsQuery, { on: "today" })).toEqual({ on: ["Enter a real date as YYYY-MM-DD"] });
  });

  it("id params are UUIDs, kept lower-case", () => {
    expect(serviceIdParams.parse({ id: UUID_UPPER })).toEqual({ id: UUID_UPPER.toLowerCase() });
    expect(priceListIdParams.parse({ id: UUID_UPPER })).toEqual({ id: UUID_UPPER.toLowerCase() });
    expect(errorsOf(serviceIdParams, { id: "export" })).toEqual({ id: ["Not a valid service id"] });
    expect(errorsOf(priceListIdParams, { id: "1" })).toEqual({ id: ["Not a valid price list id"] });
  });
});

describe("cashier sessions and receipts (slice 3)", () => {
  it("constants are frozen and match the database enums", () => {
    expect(PAYMENT_MODES).toEqual(["CASH", "CARD", "UPI"]);
    expect(CASHIER_SESSION_STATUSES).toEqual(["OPEN", "CLOSED"]);
    expect(CHARGE_EXCEPTION_REASONS).toEqual(["NOT_IN_LIST", "NOT_IN_LIST_OR_CASH"]);
    for (const list of [PAYMENT_MODES, CASHIER_SESSION_STATUSES, CHARGE_EXCEPTION_REASONS]) expect(Object.isFrozen(list)).toBe(true);
    expect(MAX_FLOAT_PAISE).toBe(100_000_000);
    expect(MAX_CASH_PAISE).toBe(10_000_000_000);
  });

  it("counter names and references: collapsed, 1 to 40 characters, a letter or digit first, no hidden characters", () => {
    expect(counterName.parse("  Counter   2 ")).toBe("Counter 2");
    expect(paymentReference.parse(" upi 4417 2290 ")).toBe("upi 4417 2290"); // case kept
    expect(paymentReference.parse("A".repeat(40))).toHaveLength(40);
    expect(errorsOf(paymentReference, "A".repeat(41))).toEqual({ "": ["Use at most 40 characters"] });
    expect(errorsOf(counterName, "   ")).toEqual({ "": ["Enter the counter name"] });
    expect(errorsOf(paymentReference, undefined)).toEqual({ "": ["Enter the reference number"] });
    for (const bad of ["=HYPERLINK(1)", "+91", "-5", "@SUM(A1)", ".x"]) {
      expect(errorsOf(paymentReference, bad), bad).toEqual({ "": ["Start with a letter or digit"] });
      expect(errorsOf(counterName, bad), bad).toEqual({ "": ["Start with a letter or digit"] });
    }
    for (const bad of [`TXN${RLM}1`, "TXN\n1", "TXN\t1", `${ch(0x200b)}TXN`, `TXN${ch(0xfeff)}`, "TXN\u0000"]) {
      expect(errorsOf(paymentReference, bad), JSON.stringify(bad)).toEqual({ "": ["Remove hidden characters (control or text-direction marks)"] });
    }
    for (const bad of [42, null, ["TXN"], { a: 1 }]) expect(errorsOf(paymentReference, bad), String(bad)).not.toBeNull();
  });

  it("openCashierSessionRequest: a whole number of paise from 0 to the cap, never rupees or a float", () => {
    expect(openCashierSessionRequest.parse({ counterName: "Counter 1", openingFloatPaise: 0 })).toEqual({ counterName: "Counter 1", openingFloatPaise: 0 });
    expect(openCashierSessionRequest.parse({ counterName: "C1", openingFloatPaise: MAX_FLOAT_PAISE }).openingFloatPaise).toBe(MAX_FLOAT_PAISE);
    for (const bad of [-1, 1.5, "500", null, NaN, Infinity, MAX_FLOAT_PAISE + 1, 2 ** 53]) {
      expect(errorsOf(openCashierSessionRequest, { counterName: "C1", openingFloatPaise: bad }), String(bad)).toHaveProperty("openingFloatPaise");
    }
    expect(errorsOf(openCashierSessionRequest, { counterName: "C1" })).toHaveProperty("openingFloatPaise");
    for (const extra of [{ cashierUserId: UUID_UPPER }, { businessDate: "2026-12-15" }, { openingFloatRupees: "500" }, { status: "CLOSED" }]) {
      const r = openCashierSessionRequest.safeParse({ counterName: "C1", openingFloatPaise: 0, ...extra });
      expect(r.success, JSON.stringify(extra)).toBe(false);
      expect(r.error.issues.some((i) => i.code === "unrecognized_keys")).toBe(true);
    }
  });

  it("closeCashierSessionRequest: counted cash, an optional reason of 3 to 200 clean characters, and the version", () => {
    expect(closeCashierSessionRequest.parse({ countedCashPaise: 150_000, version: 0 })).toEqual({ countedCashPaise: 150_000, differenceReason: null, version: 0 });
    expect(closeCashierSessionRequest.parse({ countedCashPaise: 0, differenceReason: "  ", version: 3 }).differenceReason).toBeNull();
    expect(closeCashierSessionRequest.parse({ countedCashPaise: MAX_CASH_PAISE, differenceReason: " Short by  one note ", version: 1 }).differenceReason).toBe("Short by one note");
    expect(errorsOf(closeCashierSessionRequest, { countedCashPaise: 1, differenceReason: "ok", version: 0 })).toEqual({ differenceReason: ["Write at least 3 characters"] });
    expect(errorsOf(closeCashierSessionRequest, { countedCashPaise: 1, differenceReason: `Short ${RLM}note`, version: 0 })).toEqual({
      differenceReason: ["Remove hidden characters (control or text-direction marks)"],
    });
    for (const bad of [-1, 0.5, "100", MAX_CASH_PAISE + 1]) {
      expect(errorsOf(closeCashierSessionRequest, { countedCashPaise: bad, version: 0 }), String(bad)).toHaveProperty("countedCashPaise");
    }
    for (const v of [undefined, -1, 1.5, "0", 2 ** 31]) expect(errorsOf(closeCashierSessionRequest, { countedCashPaise: 0, version: v }), String(v)).toHaveProperty("version");
    for (const extra of [{ expectedCashPaise: 0 }, { status: "CLOSED" }, { closedAt: "2026-12-15T10:00:00Z" }]) {
      expect(closeCashierSessionRequest.safeParse({ countedCashPaise: 0, version: 0, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it("ids are UUIDs kept lower-case; the lists take no query", () => {
    expect(receiptIdParams.parse({ id: UUID_UPPER })).toEqual({ id: UUID_UPPER.toLowerCase() });
    expect(cashierSessionIdParams.parse({ id: UUID_UPPER })).toEqual({ id: UUID_UPPER.toLowerCase() });
    expect(errorsOf(receiptIdParams, { id: "RC-2627-000001" })).toEqual({ id: ["Not a valid receipt id"] });
    expect(errorsOf(cashierSessionIdParams, { id: "current" })).toEqual({ id: ["Not a valid session id"] });
    expect(noQuery.parse({})).toEqual({});
    expect(noQuery.safeParse({ cursor: "x" }).success).toBe(false);
  });
});

describe("discounts and refunds (slice 10)", () => {
  const CHARGE = "8f3b1c2a-1d2e-4f5a-9b6c-7d8e9f0a1b2c";

  it("proposeDiscountRequest: a charge, whole paise from 1, a known-shaped code (upper-cased), OTHER needs a note", () => {
    expect(proposeDiscountRequest.parse({ chargeId: UUID_UPPER, amountPaise: 5000, reasonCode: "staff" })).toEqual({ chargeId: UUID_UPPER.toLowerCase(), amountPaise: 5000, reasonCode: "STAFF", note: null });
    expect(errorsOf(proposeDiscountRequest, { chargeId: CHARGE, amountPaise: 100, reasonCode: "OTHER" })).toHaveProperty("note");
    expect(proposeDiscountRequest.parse({ chargeId: CHARGE, amountPaise: 100, reasonCode: "OTHER", note: " Camp  patient " }).note).toBe("Camp patient");
    for (const bad of [0, -1, 1.5, "100", null, undefined, MAX_TARIFF_PAISE + 1]) {
      expect(errorsOf(proposeDiscountRequest, { chargeId: CHARGE, amountPaise: bad, reasonCode: "STAFF" }), String(bad)).toHaveProperty("amountPaise");
    }
    expect(errorsOf(proposeDiscountRequest, { chargeId: "x", amountPaise: 1, reasonCode: "STAFF" })).toEqual({ chargeId: ["Choose a line"] });
    expect(errorsOf(proposeDiscountRequest, { chargeId: CHARGE, amountPaise: 1, reasonCode: "no way" })).toHaveProperty("reasonCode");
    expect(errorsOf(proposeDiscountRequest, { chargeId: CHARGE, amountPaise: 1, reasonCode: "STAFF", note: `a${RLM}b` })).toHaveProperty("note");
    for (const extra of [{ patientId: CHARGE }, { status: "APPROVED" }, { approvedBy: CHARGE }]) {
      expect(proposeDiscountRequest.safeParse({ chargeId: CHARGE, amountPaise: 1, reasonCode: "STAFF", ...extra }).success).toBe(false);
    }
  });

  it("proposeRefundRequest takes no amount: a charge, a reason, a note", () => {
    expect(proposeRefundRequest.parse({ chargeId: CHARGE, reasonCode: "not_seen" })).toEqual({ chargeId: CHARGE, reasonCode: "NOT_SEEN", note: null });
    expect(errorsOf(proposeRefundRequest, { chargeId: CHARGE, reasonCode: "OTHER" })).toHaveProperty("note");
    expect(proposeRefundRequest.safeParse({ chargeId: CHARGE, reasonCode: "NOT_SEEN", amountPaise: 1 }).success).toBe(false);
  });

  it("the reason codes are the lookup's; withdraw and the ids", () => {
    expect(DISCOUNT_REASON_CODES).toContain("OTHER");
    expect(REFUND_REASON_CODES).toContain("NOT_SEEN");
    expect(withdrawProposalRequest.parse({ version: 0 })).toEqual({ version: 0 });
    expect(withdrawProposalRequest.safeParse({ version: -1 }).success).toBe(false);
    expect(withdrawProposalRequest.safeParse({ version: 0, reason: "x" }).success).toBe(false);
    expect(discountIdParams.parse({ id: UUID_UPPER })).toEqual({ id: UUID_UPPER.toLowerCase() });
    expect(errorsOf(refundIdParams, { id: "RF-2627-000001" })).toEqual({ id: ["Not a valid refund id"] });
  });

  it("searches: a date range of at most 366 days, a known status, no extras", () => {
    expect(discountSearchRequest.parse({ from: "2026-12-01", to: "2026-12-16" })).toEqual({ from: "2026-12-01", to: "2026-12-16" });
    expect(refundSearchRequest.parse({ from: "2026-12-01", to: "2026-12-01", status: "PAID" }).status).toBe("PAID");
    expect(errorsOf(discountSearchRequest, { from: "2026-12-16", to: "2026-12-01" })).toHaveProperty("from");
    expect(errorsOf(discountSearchRequest, { from: "2025-01-01", to: "2026-12-16" })).toHaveProperty("to");
    expect(errorsOf(discountSearchRequest, { from: "2026-02-30", to: "2026-03-01" })).toHaveProperty("from");
    expect(refundSearchRequest.safeParse({ from: "2026-12-01", to: "2026-12-16", status: "DONE" }).success).toBe(false);
    expect(discountSearchRequest.safeParse({ from: "2026-12-01", to: "2026-12-16", patient: "x" }).success).toBe(false);
    expect(refundsToPayQuery.parse({})).toEqual({});
    expect(refundsToPayQuery.safeParse({ name: "x" }).success).toBe(false);
  });

  it("payRefundRequest: a version, a mode, a reference for card and UPI only", () => {
    expect(payRefundRequest.parse({ version: 1, mode: "CASH" })).toEqual({ version: 1, mode: "CASH", reference: null, payeeName: null, payeeRelation: null });
    expect(errorsOf(payRefundRequest, { version: 1, mode: "CASH", payeeName: "Ravi Sharma" })).toBeTruthy();
    expect(payRefundRequest.parse({ version: 1, mode: "UPI", reference: " U123 " }).reference).toBe("U123");
    expect(errorsOf(payRefundRequest, { version: 1, mode: "CARD" })).toHaveProperty("reference");
    expect(errorsOf(payRefundRequest, { version: 1, mode: "CASH", reference: "X" })).toHaveProperty("reference");
    expect(errorsOf(payRefundRequest, { version: 1, mode: "CHEQUE" })).toHaveProperty("mode");
    expect(payRefundRequest.safeParse({ version: 1, mode: "CASH", amountPaise: 5 }).success).toBe(false);
  });
});

describe("day close and charge exceptions (slice 10b)", () => {
  const close = (over = {}) => ({ businessDate: "2026-12-15", cardSettledPaise: 50_000, upiSettledPaise: 0, ...over });

  it("closeDayRequest: a real date, whole paise from 0, a reason of 3 to 500 characters or none", () => {
    expect(closeDayRequest.parse(close())).toEqual({ businessDate: "2026-12-15", cardSettledPaise: 50_000, upiSettledPaise: 0, reason: null });
    expect(closeDayRequest.parse(close({ reason: "  Terminal   batch late " })).reason).toBe("Terminal batch late");
    expect(closeDayRequest.parse(close({ reason: "  " })).reason).toBeNull();
    expect(errorsOf(closeDayRequest, close({ reason: "ab" }))).toHaveProperty("reason");
    expect(errorsOf(closeDayRequest, close({ reason: "x".repeat(501) }))).toHaveProperty("reason");
    expect(errorsOf(closeDayRequest, close({ reason: `ok${RLM}` }))).toHaveProperty("reason");
    expect(errorsOf(closeDayRequest, close({ businessDate: "2026-02-30" }))).toHaveProperty("businessDate");
    expect(errorsOf(closeDayRequest, close({ businessDate: undefined }))).toHaveProperty("businessDate");
    for (const bad of [-1, 1.5, "100", null, MAX_CASH_PAISE + 1, Number.NaN]) {
      expect(errorsOf(closeDayRequest, close({ cardSettledPaise: bad })), String(bad)).toHaveProperty("cardSettledPaise");
      expect(errorsOf(closeDayRequest, close({ upiSettledPaise: bad })), String(bad)).toHaveProperty("upiSettledPaise");
    }
    expect(closeDayRequest.parse(close({ cardSettledPaise: MAX_CASH_PAISE })).cardSettledPaise).toBe(MAX_CASH_PAISE);
    expect(closeDayRequest.safeParse(close({ expectedCashPaise: 5 })).success).toBe(false); // the server computes it
    expect(closeDayRequest.safeParse(close({ patient: "x" })).success).toBe(false);
  });

  it("the params and queries are strict", () => {
    expect(dayCloseDateParams.parse({ date: "2026-12-15" })).toEqual({ date: "2026-12-15" });
    expect(errorsOf(dayCloseDateParams, { date: "15-12-2026" })).toHaveProperty("date");
    expect(errorsOf(dayCloseDateParams, { date: "2026-13-01" })).toHaveProperty("date");
    expect(dayClosesQuery.parse({})).toEqual({});
    expect(dayClosesQuery.safeParse({ cursor: "x".repeat(101) }).success).toBe(false);
    expect(dayClosesQuery.safeParse({ name: "x" }).success).toBe(false);
    expect(chargeExceptionsQuery.parse({})).toEqual({ status: "unresolved" });
    expect(chargeExceptionsQuery.parse({ status: "all" })).toEqual({ status: "all" });
    expect(chargeExceptionsQuery.safeParse({ status: "open" }).success).toBe(false);
    expect(chargeExceptionsQuery.safeParse({ status: "all", patient: "x" }).success).toBe(false);
    expect(chargeExceptionIdParams.parse({ id: UUID_UPPER })).toEqual({ id: UUID_UPPER.toLowerCase() });
    expect(errorsOf(chargeExceptionIdParams, { id: "1" })).toEqual({ id: ["Not a valid exception id"] });
  });
});
