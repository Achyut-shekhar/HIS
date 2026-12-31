// The purchase order form: the request is the shared one, never carries a price, and says what is wrong in words.
import { describe, expect, it } from "vitest";
import { raisePurchaseOrderRequest } from "@his/shared/contracts/stores";
import { buildOrder, newOrderLine, refusedItemIds } from "./order-form.js";
import { ITEM_A, ITEM_B, VENDOR } from "./purchase-fixtures.js";

const TODAY = "2026-12-22";

describe("buildOrder", () => {
  it("builds the shared request from items and packs only", () => {
    const built = buildOrder({ vendorId: VENDOR.id, expectedDate: "2026-12-30", note: "  Deliver  to   dock  ", lines: [newOrderLine(ITEM_A, 20), newOrderLine(ITEM_B, 5)], today: TODAY });
    expect(built.errors).toBeUndefined();
    expect(built.body).toEqual({ vendorId: VENDOR.id, expectedDate: "2026-12-30", note: "Deliver to dock", lines: [{ itemId: ITEM_A.id, packs: 20 }, { itemId: ITEM_B.id, packs: 5 }] });
    expect(raisePurchaseOrderRequest.safeParse(built.body).success).toBe(true);
    expect(JSON.stringify(built.body)).not.toMatch(/rate|price|paise|packSize/i);
  });

  it("a blank note is null", () => {
    expect(buildOrder({ vendorId: VENDOR.id, expectedDate: TODAY, note: "  ", lines: [newOrderLine(ITEM_A, 1)], today: TODAY }).body.note).toBeNull();
  });

  it("names what is missing or wrong", () => {
    const bad = newOrderLine(ITEM_A, "0");
    const { errors } = buildOrder({ vendorId: null, expectedDate: "2026-12-21", note: "", lines: [bad], today: TODAY });
    expect(errors.vendorId).toBe("Choose the vendor");
    expect(errors.expectedDate).toBe("The expected date is before today");
    expect(errors[bad.key].packs).toMatch(/whole packs from 1/);
    expect(buildOrder({ vendorId: VENDOR.id, expectedDate: "", note: "", lines: [], today: TODAY }).errors).toMatchObject({ expectedDate: "Choose the expected delivery date", lines: "Add at least one item" });
  });

  it("refuses an item twice and fractions", () => {
    expect(buildOrder({ vendorId: VENDOR.id, expectedDate: TODAY, note: "", lines: [newOrderLine(ITEM_A, 1), newOrderLine(ITEM_A, 2)], today: TODAY }).errors.lines).toMatch(/only once/);
    const frac = newOrderLine(ITEM_A, "1.5");
    expect(buildOrder({ vendorId: VENDOR.id, expectedDate: TODAY, note: "", lines: [frac], today: TODAY }).errors[frac.key]).toBeTruthy();
  });
});

describe("refusedItemIds", () => {
  it("reads item ids or objects of a refusal, and nothing from anything else", () => {
    expect([...refusedItemIds({ problem: { lines: [ITEM_A.id, { itemId: ITEM_B.id }] } })]).toEqual([ITEM_A.id, ITEM_B.id]);
    expect(refusedItemIds(null).size).toBe(0);
    expect(refusedItemIds({ problem: { lines: "x" } }).size).toBe(0);
  });
});
