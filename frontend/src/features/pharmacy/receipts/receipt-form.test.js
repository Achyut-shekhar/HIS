import { describe, expect, it } from "vitest";
import { buildReceipt, newReceiptLine } from "./receipt-form.js";

const ITEM = { id: "00000000-0000-4000-8000-0000000000b1", code: "ZQ-PCM", name: "Zq paracetamol" };
const line = (patch = {}) => ({ ...newReceiptLine(ITEM), batchNo: " ZQB1 ", expiryDate: "2027-08-31", packSize: "10", quantity: "100", mrp: "30.50", cost: "22", ...patch });
const form = (lines, patch = {}) => ({ vendorId: "v1", invoiceNo: " INV-1 ", invoiceDate: "2026-12-10", lines, ...patch });

describe("goods receipt form", () => {
  it("sends rupees as paise through the money helpers, and everything else as typed", () => {
    expect(buildReceipt(form([line()])).body).toEqual({
      storeCode: "OPD_PHARMACY",
      vendorId: "v1",
      invoiceNo: "INV-1",
      invoiceDate: "2026-12-10",
      lines: [{ itemId: ITEM.id, batchNo: "ZQB1", expiryDate: "2027-08-31", packSize: 10, quantity: 100, mrpPackPaise: 3050, costPackPaise: 2200 }],
    });
  });

  it.each([
    ["a missing vendor", form([line()], { vendorId: null }), "vendorId"],
    ["no lines", form([]), "lines"],
    ["a bad invoice date", form([line()], { invoiceDate: "10/12/2026" }), "invoiceDate"],
  ])("refuses %s", (_, input, key) => {
    expect(buildReceipt(input).errors[key]).toBeTruthy();
  });

  it.each([
    ["batchNo", ""],
    ["expiryDate", "soon"],
    ["packSize", "0"],
    ["quantity", "1.5"],
    ["mrp", "30,50"],
    ["mrp", "-1"],
    ["cost", ""],
  ])("refuses a line with %s = %j", (field, value) => {
    const l = line({ [field]: value });
    expect(Object.keys(buildReceipt(form([l])).errors[l.key])).toEqual([field === "mrp" || field === "cost" ? field : field]);
  });
});
