// The goods receipt against an order: the request is the shared one, carries no pack size or cost, and the form says beforehand what will be rejected.
import { describe, expect, it } from "vitest";
import { receiveAgainstOrderRequest } from "@his/shared/contracts/stores";
import { buildOrderReceipt, lineSummary, newBatch, willBeRejected } from "./order-receipt-form.js";
import { LINE_A, order } from "../../stores/purchase-orders/purchase-fixtures.js";

const TODAY = "2026-12-22";
const batch = (over = {}) => ({ ...newBatch(), batchNo: "ZQB1", expiryDate: "2028-06-30", mrp: "60.00", packs: "10", damagedPacks: "", excessPacks: "", ...over });
const o = order({ lines: [{ id: LINE_A, item: { id: "00000000-0000-4000-8000-0000000000a1", code: "ZQ-PARA", name: "Zqparacetamol 500", essential: true }, packs: 20, packSize: 10, ratePackPaise: 5000, lineTotalPaise: 100000, acceptedPacks: 5, duePacks: 15, nonFormulary: false }] });

describe("buildOrderReceipt", () => {
  it("builds the shared request: batches with packs, no pack size, no cost", () => {
    const built = buildOrderReceipt({ invoiceNo: " INV  7 ", invoiceDate: "2026-12-21", order: o, rows: { [LINE_A]: [batch({ damagedPacks: "1", excessPacks: "2" }), newBatch()] }, today: TODAY });
    expect(built.errors).toBeUndefined();
    expect(built.body).toEqual({ invoiceNo: "INV 7", invoiceDate: "2026-12-21", lines: [{ lineId: LINE_A, batches: [{ batchNo: "ZQB1", expiryDate: "2028-06-30", mrpPackPaise: 6000, packs: 10, damagedPacks: 1, excessPacks: 2 }] }] });
    expect(receiveAgainstOrderRequest.safeParse(built.body).success).toBe(true);
    expect(JSON.stringify(built.body)).not.toMatch(/cost|packSize|rate/i);
  });

  it("refuses accepted packs above what is due and tells to enter the extra as excess", () => {
    const { errors } = buildOrderReceipt({ invoiceNo: "I", invoiceDate: "2026-12-21", order: o, rows: { [LINE_A]: [batch({ packs: "16" })] }, today: TODAY });
    expect(errors[LINE_A].batches).toMatch(/still due \(15\).*excess/);
  });

  it("a short-dated batch is rejected, so it does not count against what is due", () => {
    const short = batch({ expiryDate: "2027-01-30", packs: "16" });
    expect(willBeRejected(short, TODAY)).toBe(true);
    const sum = lineSummary(o.lines[0], [short], TODAY);
    expect(sum).toMatchObject({ acceptedPacks: 0, rejectedPacks: 16, stillDuePacks: 15, over: false });
    expect(buildOrderReceipt({ invoiceNo: "I", invoiceDate: "2026-12-21", order: o, rows: { [LINE_A]: [short] }, today: TODAY }).body.lines[0].batches[0].packs).toBe(16);
  });

  it("names the fields that are wrong, and needs a line", () => {
    const bad = batch({ batchNo: "", expiryDate: "", mrp: "", packs: "x" });
    const { errors } = buildOrderReceipt({ invoiceNo: "", invoiceDate: "", order: o, rows: { [LINE_A]: [bad] }, today: TODAY });
    expect(errors.invoiceNo).toBeTruthy();
    expect(errors.invoiceDate).toBeTruthy();
    expect(Object.keys(errors[LINE_A][bad.key]).sort()).toEqual(["batchNo", "expiryDate", "mrp", "packs"]);
    expect(buildOrderReceipt({ invoiceNo: "I", invoiceDate: "2026-12-21", order: o, rows: {}, today: TODAY }).errors.lines).toMatch(/at least one line/);
    expect(buildOrderReceipt({ invoiceNo: "I", invoiceDate: "2026-12-21", order: o, rows: { [LINE_A]: [batch({ packs: "0" })] }, today: TODAY }).errors[LINE_A]).toBeTruthy();
  });

  it("refuses one batch number twice on a line", () => {
    const { errors } = buildOrderReceipt({ invoiceNo: "I", invoiceDate: "2026-12-21", order: o, rows: { [LINE_A]: [batch({ packs: "1" }), batch({ packs: "2" })] }, today: TODAY });
    expect(errors[LINE_A].batches).toMatch(/only once/);
  });
});
