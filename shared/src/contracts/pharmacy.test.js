import { describe, expect, it } from "vitest";
import {
  bouncesQuery,
  cancelDispenseRequest,
  dispenseRequest,
  dispensesQuery,
  goodsReceiptRequest,
  handOverRequest,
  medicinePaymentRequest,
  registerQuery,
  stockQuery,
} from "./pharmacy.js";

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
  return !r.success && JSON.stringify(r.error.issues).includes("unrecognized_keys");
};

const rline = (over = {}) => ({ itemId: ID(1), batchNo: "ab-123", expiryDate: "2028-05-31", packSize: 10, quantity: 100, mrpPackPaise: 5000, costPackPaise: 3500, ...over });
const receipt = (over = {}) => ({ vendorId: ID(2), invoiceNo: "INV/26-27/001", invoiceDate: "2026-12-15", lines: [rline()], ...over });

describe("goodsReceiptRequest", () => {
  it("parses a receipt, upper-casing the batch number and lower-casing ids", () => {
    const out = goodsReceiptRequest.parse(receipt({ vendorId: ID(2).toUpperCase(), lines: [rline({ batchNo: " ab-123 " })] }));
    expect(out.lines[0].batchNo).toBe("AB-123");
    expect(out.vendorId).toBe(ID(2));
  });
  it("receives into the OPD store unless the OT store is named, and no other", () => {
    expect(goodsReceiptRequest.parse(receipt()).storeCode).toBe("OPD_PHARMACY");
    expect(goodsReceiptRequest.parse(receipt({ storeCode: "OT" })).storeCode).toBe("OT");
    expect(errorsOf(goodsReceiptRequest, receipt({ storeCode: "WARD" }))).toHaveProperty("storeCode");
  });
  it("takes 1 to 50 lines", () => {
    expect(errorsOf(goodsReceiptRequest, receipt({ lines: [] }))).toHaveProperty("lines");
    const many = Array.from({ length: 51 }, (_, i) => rline({ batchNo: `B${i}` }));
    expect(errorsOf(goodsReceiptRequest, receipt({ lines: many }))).toHaveProperty("lines");
    expect(goodsReceiptRequest.safeParse(receipt({ lines: many.slice(0, 50) })).success).toBe(true);
  });
  it("refuses an unknown key anywhere: a price, a store, a status, onHand", () => {
    for (const extra of [{ storeId: ID(3) }, { status: "RECEIVED" }, { totalPaise: 1 }]) expect(unrecognised(goodsReceiptRequest, receipt(extra))).toBe(true);
    for (const extra of [{ onHand: 5 }, { batchId: ID(3) }, { amountPaise: 1 }]) expect(unrecognised(goodsReceiptRequest, receipt({ lines: [rline(extra)] }))).toBe(true);
  });
  it("refuses the same batch of a drug twice but takes the same batch number of two drugs", () => {
    expect(errorsOf(goodsReceiptRequest, receipt({ lines: [rline(), rline({ batchNo: "AB-123", quantity: 5 })] }))).toHaveProperty("lines");
    expect(goodsReceiptRequest.safeParse(receipt({ lines: [rline(), rline({ itemId: ID(4) })] })).success).toBe(true);
  });
  it("refuses hostile quantities, pack sizes, prices and dates", () => {
    for (const bad of [0, -1, 1.5, 1_000_001, "5", null, Number.NaN, Infinity]) {
      expect(goodsReceiptRequest.safeParse(receipt({ lines: [rline({ quantity: bad })] })).success, `quantity ${String(bad)}`).toBe(false);
    }
    for (const bad of [0, -1, 2.5, 10001, "10"]) expect(goodsReceiptRequest.safeParse(receipt({ lines: [rline({ packSize: bad })] })).success, `pack ${String(bad)}`).toBe(false);
    for (const bad of [0, -5, 0.5, 5_000_001, "100", Number.MAX_SAFE_INTEGER + 1]) {
      expect(goodsReceiptRequest.safeParse(receipt({ lines: [rline({ mrpPackPaise: bad })] })).success, `mrp ${String(bad)}`).toBe(false);
    }
    for (const bad of [-1, 0.1, 5_000_001]) expect(goodsReceiptRequest.safeParse(receipt({ lines: [rline({ costPackPaise: bad })] })).success).toBe(false);
    expect(goodsReceiptRequest.safeParse(receipt({ lines: [rline({ costPackPaise: 0 })] })).success).toBe(true);
    for (const bad of ["2028-02-30", "2028-5-1", "31/05/2028", "", null, 20280531, "2028-05-31T00:00:00Z"]) {
      expect(goodsReceiptRequest.safeParse(receipt({ lines: [rline({ expiryDate: bad })] })).success, `expiry ${String(bad)}`).toBe(false);
    }
    expect(goodsReceiptRequest.safeParse(receipt({ invoiceDate: "2026-13-01" })).success).toBe(false);
  });
  it("refuses a cost above the MRP", () => {
    expect(errorsOf(goodsReceiptRequest, receipt({ lines: [rline({ costPackPaise: 5001 })] }))).toHaveProperty("lines.0.costPackPaise");
  });
  it("refuses hidden characters, spaces and formula starts in the batch and invoice numbers", () => {
    for (const bad of [`A${RLM}1`, "=1+1", " ", "", "A B", "A".repeat(31), "-A", "A\nB", "<script>"]) {
      expect(goodsReceiptRequest.safeParse(receipt({ lines: [rline({ batchNo: bad })] })).success, JSON.stringify(bad)).toBe(false);
    }
    for (const bad of [`INV${RLM}1`, "=cmd", "", "x".repeat(41), "A  B", "A\tB"]) expect(goodsReceiptRequest.safeParse(receipt({ invoiceNo: bad })).success, JSON.stringify(bad)).toBe(false);
  });
  it("refuses a vendor or item that is not an id", () => {
    expect(goodsReceiptRequest.safeParse(receipt({ vendorId: "x" })).success).toBe(false);
    expect(goodsReceiptRequest.safeParse(receipt({ lines: [rline({ itemId: "1" })] })).success).toBe(false);
  });
});

describe("dispenseRequest", () => {
  it("takes a quantity or a bounce for each line", () => {
    const out = dispenseRequest.parse({ lines: [{ prescriptionLineId: ID(1), quantity: 15 }, { prescriptionLineId: ID(2), bounce: { reason: "OUT_OF_STOCK" } }] });
    expect(out.lines[1].bounce).toEqual({ reason: "OUT_OF_STOCK", note: null });
    expect(dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1), bounce: { reason: "PATIENT_DECLINED", note: "  too costly " } }] }).data.lines[0].bounce.note).toBe("too costly");
  });
  it("refuses a line with both a quantity and a bounce, or neither", () => {
    expect(dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1), quantity: 1, bounce: { reason: "OUT_OF_STOCK" } }] }).success).toBe(false);
    expect(dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1) }] }).success).toBe(false);
  });
  it("refuses a price, a batch or any other key", () => {
    for (const extra of [{ amountPaise: 1 }, { batchId: ID(3) }, { mrpPackPaise: 1 }, { status: "HANDED_OVER" }]) {
      expect(dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1), quantity: 1, ...extra }] }).success, JSON.stringify(extra)).toBe(false);
    }
    expect(unrecognised(dispenseRequest, { lines: [{ prescriptionLineId: ID(1), quantity: 1 }], storeId: ID(2) })).toBe(true);
  });
  it("refuses hostile quantities", () => {
    for (const bad of [0, -3, 1.5, 1001, "5", null, Number.NaN, Infinity, 2 ** 53]) {
      expect(dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1), quantity: bad }] }).success, String(bad)).toBe(false);
    }
  });
  it("refuses an unknown bounce reason and a hidden-character note", () => {
    expect(dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1), bounce: { reason: "OTHER" } }] }).success).toBe(false);
    expect(dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1), bounce: { reason: "OUT_OF_STOCK", note: `a${RLM}b` } }] }).success).toBe(false);
    expect(dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1), bounce: { reason: "OUT_OF_STOCK", note: "x".repeat(201) } }] }).success).toBe(false);
  });
  it("takes 1 to 20 distinct lines", () => {
    expect(dispenseRequest.safeParse({ lines: [] }).success).toBe(false);
    expect(dispenseRequest.safeParse({}).success).toBe(false);
    const ids = Array.from({ length: 21 }, (_, n) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`);
    expect(dispenseRequest.safeParse({ lines: ids.map((id) => ({ prescriptionLineId: id, quantity: 1 })) }).success).toBe(false);
    expect(dispenseRequest.safeParse({ lines: ids.slice(0, 20).map((id) => ({ prescriptionLineId: id, quantity: 1 })) }).success).toBe(true);
    // Ids are lower-cased first, so a repeat in another letter case is still a repeat.
    expect(dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1), quantity: 1 }, { prescriptionLineId: ID(1).toUpperCase(), quantity: 2 }] }).success).toBe(false);
  });
  it("refuses the same line twice", () => {
    const r = dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1), quantity: 1 }, { prescriptionLineId: ID(1), quantity: 2 }] });
    expect(r.success).toBe(false);
  });
  it("allows every line bounced", () => {
    expect(dispenseRequest.safeParse({ lines: [{ prescriptionLineId: ID(1), bounce: { reason: "NOT_IN_FORMULARY" } }] }).success).toBe(true);
  });
});

describe("hand over, cancel and payment", () => {
  it("handOverRequest takes the version only", () => {
    expect(handOverRequest.parse({ version: 0 })).toEqual({ version: 0 });
    for (const bad of [{}, { version: -1 }, { version: 1.5 }, { version: "1" }, { version: 2 ** 31 }]) expect(handOverRequest.safeParse(bad).success).toBe(false);
    expect(unrecognised(handOverRequest, { version: 1, status: "HANDED_OVER" })).toBe(true);
  });
  it("cancelDispenseRequest needs a reason of 3 to 200 characters and a version", () => {
    expect(cancelDispenseRequest.parse({ version: 1, reason: "  Patient   left " })).toEqual({ version: 1, reason: "Patient left" });
    for (const bad of [{ version: 1 }, { version: 1, reason: "ab" }, { version: 1, reason: "x".repeat(201) }, { version: 1, reason: `a${RLM}bc` }, { reason: "left" }]) {
      expect(cancelDispenseRequest.safeParse(bad).success).toBe(false);
    }
    expect(unrecognised(cancelDispenseRequest, { version: 1, reason: "left", refundPaise: 5 })).toBe(true);
  });
  it("medicinePaymentRequest needs the mode, the reference for card and UPI only, and the amount shown", () => {
    expect(medicinePaymentRequest.parse({ mode: "CASH", expectedAmountPaise: 12345 })).toEqual({ mode: "CASH", reference: null, expectedAmountPaise: 12345 });
    expect(medicinePaymentRequest.safeParse({ mode: "UPI", reference: "UTR123", expectedAmountPaise: 100 }).success).toBe(true);
    for (const bad of [
      { mode: "UPI", expectedAmountPaise: 100 },
      { mode: "CASH", reference: "X1", expectedAmountPaise: 100 },
      { mode: "CHEQUE", expectedAmountPaise: 100 },
      { mode: "CASH", expectedAmountPaise: 0 },
      { mode: "CASH", expectedAmountPaise: -5 },
      { mode: "CASH", expectedAmountPaise: 1.5 },
      { mode: "CASH", expectedAmountPaise: "100" },
      { mode: "CASH", expectedAmountPaise: 10_000_000_001 },
      { mode: "CASH" },
      { mode: "CASH", expectedAmountPaise: 100, amountPaise: 1 },
    ]) {
      expect(medicinePaymentRequest.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("queries", () => {
  it("stockQuery: 2 to 60 characters, hidden characters refused, blank or absent allowed", () => {
    expect(stockQuery.parse({})).toEqual({});
    expect(stockQuery.parse({ q: "" })).toEqual({ q: null });
    expect(stockQuery.safeParse({ q: "a" }).success).toBe(false);
    expect(stockQuery.safeParse({ q: `pa${RLM}ra` }).success).toBe(false);
    expect(unrecognised(stockQuery, { q: "para", limit: 5 })).toBe(true);
  });
  it("dispensesQuery takes one known status", () => {
    expect(dispensesQuery.parse({ status: "PREPARED" })).toEqual({ status: "PREPARED" });
    expect(dispensesQuery.safeParse({ status: "DONE" }).success).toBe(false);
    expect(dispensesQuery.safeParse({ status: "prepared" }).success).toBe(false);
  });
  it("bouncesQuery and registerQuery take real dates, the range in order", () => {
    expect(bouncesQuery.parse({ date: "2026-12-16" })).toEqual({ date: "2026-12-16" });
    expect(bouncesQuery.safeParse({ date: "2026-02-30" }).success).toBe(false);
    expect(registerQuery.parse({ from: "2026-12-01", to: "2026-12-16" })).toEqual({ from: "2026-12-01", to: "2026-12-16" });
    expect(registerQuery.safeParse({ from: "2026-12-17", to: "2026-12-16" }).success).toBe(false);
    expect(registerQuery.safeParse({ from: "x" }).success).toBe(false);
  });
});
