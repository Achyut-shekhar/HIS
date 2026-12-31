import { describe, expect, it } from "vitest";
import {
  earliestAcceptableExpiry,
  isExpired,
  isNearExpiry,
  linePricePaise,
  MAX_DISPENSE_QUANTITY,
  pickFefo,
  priceOfPicks,
  suggestedQuantity,
  tooCloseToExpiry,
} from "./pharmacy-rules.js";

const TODAY = "2026-12-16";
const batch = (id, expiryDate, onHand, batchNo = id) => ({ batchId: id, batchNo, expiryDate, onHand });

describe("linePricePaise", () => {
  it("is floor(quantity x MRP per pack / pack size)", () => {
    expect(linePricePaise(10, 5000, 10)).toBe(5000); // a whole pack
    expect(linePricePaise(1, 5000, 10)).toBe(500);
    expect(linePricePaise(1, 1001, 10)).toBe(100); // 100.1 floors
    expect(linePricePaise(3, 1001, 10)).toBe(300); // 300.3 floors
    expect(linePricePaise(7, 999, 15)).toBe(466); // 466.2
  });
  it("is never above the MRP of the packs it spans", () => {
    for (const [q, mrp, pack] of [[1, 1, 3], [29, 12345, 30], [30, 12345, 30], [1000, 4999999, 1000], [1, 0, 1]]) {
      expect(linePricePaise(q, mrp, pack)).toBeLessThanOrEqual((q * mrp) / pack);
      expect(Number.isInteger(linePricePaise(q, mrp, pack))).toBe(true);
    }
  });
  it("sums the price of each batch a line was taken from", () => {
    expect(priceOfPicks([{ quantity: 4, mrpPackPaise: 1001, packSize: 10 }, { quantity: 3, mrpPackPaise: 1500, packSize: 10 }])).toBe(400 + 450);
  });
  it("refuses a quantity, MRP or pack size that is not whole", () => {
    expect(() => linePricePaise(1.5, 100, 10)).toThrow(RangeError);
    expect(() => linePricePaise(0, 100, 10)).toThrow(RangeError);
    expect(() => linePricePaise(1, -1, 10)).toThrow(RangeError);
    expect(() => linePricePaise(1, 100, 0)).toThrow(RangeError);
    expect(() => linePricePaise(1, 100.5, 10)).toThrow(RangeError);
    expect(() => linePricePaise(Number.NaN, 100, 10)).toThrow(RangeError);
  });
});

describe("expiry rules", () => {
  it("refuses a batch expiring within 90 days (the 90th day included), accepts the 91st", () => {
    expect(tooCloseToExpiry("2027-03-16", TODAY)).toBe(true); // today + 90
    expect(tooCloseToExpiry("2027-03-17", TODAY)).toBe(false); // today + 91
    expect(earliestAcceptableExpiry(TODAY)).toBe("2027-03-17");
    expect(tooCloseToExpiry("2026-01-01", TODAY)).toBe(true);
  });
  it("lists a batch as near expiry within 180 days, expired ones too", () => {
    expect(isNearExpiry("2027-06-14", TODAY)).toBe(true); // today + 180
    expect(isNearExpiry("2027-06-15", TODAY)).toBe(false);
    expect(isNearExpiry("2026-12-01", TODAY)).toBe(true);
  });
  it("treats the expiry date as the last usable day", () => {
    expect(isExpired(TODAY, TODAY)).toBe(false);
    expect(isExpired("2026-12-15", TODAY)).toBe(true);
  });
});

describe("pickFefo", () => {
  it("takes the earliest expiry first and spans batches", () => {
    const r = pickFefo([batch("b2", "2028-01-31", 50), batch("b1", "2027-06-30", 8)], 20, TODAY);
    expect(r).toEqual({ ok: true, picks: [{ batchId: "b1", quantity: 8 }, { batchId: "b2", quantity: 12 }] });
  });
  it("never picks an expired or an empty batch", () => {
    const r = pickFefo([batch("old", "2026-12-15", 100), batch("zero", "2027-01-01", 0), batch("ok", "2028-01-01", 5)], 5, TODAY);
    expect(r).toEqual({ ok: true, picks: [{ batchId: "ok", quantity: 5 }] });
    expect(pickFefo([batch("old", "2026-12-15", 100)], 1, TODAY)).toEqual({ ok: false, available: 0 });
  });
  it("may take a batch that expires today", () => {
    expect(pickFefo([batch("t", TODAY, 3)], 3, TODAY).ok).toBe(true);
  });
  it("answers what the usable batches hold when they hold too little", () => {
    expect(pickFefo([batch("a", "2027-01-01", 3), batch("b", "2027-02-01", 4)], 8, TODAY)).toEqual({ ok: false, available: 7 });
  });
  it("orders equal expiries by batch number, then id, whatever order they arrive in", () => {
    const a = batch("2", "2027-05-01", 5, "B-2");
    const b = batch("1", "2027-05-01", 5, "B-1");
    expect(pickFefo([a, b], 1, TODAY).picks[0].batchId).toBe("1");
    expect(pickFefo([b, a], 1, TODAY).picks[0].batchId).toBe("1");
  });
  it("does not change its input", () => {
    const input = [batch("b", "2028-01-01", 5), batch("a", "2027-01-01", 5)];
    pickFefo(input, 6, TODAY);
    expect(input.map((x) => x.batchId)).toEqual(["b", "a"]);
  });
  it("refuses a quantity that is not a whole number from 1", () => {
    for (const q of [0, -1, 1.5, Number.NaN, "3"]) expect(() => pickFefo([], q, TODAY)).toThrow(RangeError);
  });
});

describe("suggestedQuantity", () => {
  const rx = (over) => ({ dose: 1, doseUnit: "TABLET", frequency: "TDS", durationDays: 5, ...over });
  it("is dose x doses a day x days when the dose is counted in tablets or capsules", () => {
    expect(suggestedQuantity(rx())).toBe(15);
    expect(suggestedQuantity(rx({ dose: 2, frequency: "BD", durationDays: 7, doseUnit: "CAPSULE" }))).toBe(28);
  });
  it("rounds a part of a unit up", () => {
    expect(suggestedQuantity(rx({ dose: 0.5, frequency: "BD", durationDays: 3 }))).toBe(3);
    expect(suggestedQuantity(rx({ dose: 0.5, frequency: "OD", durationDays: 3 }))).toBe(2); // 1.5
  });
  it("is null when the dose is in mg, ml and the like, for SOS, or beyond the limit", () => {
    expect(suggestedQuantity(rx({ doseUnit: "MG", dose: 500 }))).toBeNull();
    expect(suggestedQuantity(rx({ doseUnit: "ML", dose: 5 }))).toBeNull();
    expect(suggestedQuantity(rx({ frequency: "SOS" }))).toBeNull();
    expect(suggestedQuantity(rx({ dose: 100, durationDays: 90, frequency: "QID" }))).toBeNull();
    expect(MAX_DISPENSE_QUANTITY).toBe(1000);
  });
  it("is null for a dose or duration it cannot count", () => {
    expect(suggestedQuantity(rx({ dose: 0 }))).toBeNull();
    expect(suggestedQuantity(rx({ dose: 0.0001 }))).toBeNull();
    expect(suggestedQuantity(rx({ durationDays: 0 }))).toBeNull();
    expect(suggestedQuantity(rx({ frequency: "NOPE" }))).toBeNull();
  });
});
