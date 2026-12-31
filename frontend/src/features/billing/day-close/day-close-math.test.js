import { describe, expect, it } from "vitest";
import { byMode, dayDifferences, netOf } from "./day-close-math.js";

const receipts = [{ mode: "CASH", count: 3, amountPaise: 150000 }, { mode: "CARD", count: 1, amountPaise: 40000 }];
const refunds = [{ mode: "CARD", count: 1, amountPaise: 10000 }];

describe("day close numbers", () => {
  it("lists every mode, zero when none", () => {
    expect(byMode(receipts)).toEqual([
      { mode: "CASH", count: 3, amountPaise: 150000 },
      { mode: "CARD", count: 1, amountPaise: 40000 },
      { mode: "UPI", count: 0, amountPaise: 0 },
    ]);
    expect(byMode(undefined).every((r) => r.amountPaise === 0)).toBe(true);
  });
  it("net is receipts less refunds, and can be negative", () => {
    expect(netOf("CARD", receipts, refunds)).toBe(30000);
    expect(netOf("UPI", [], [{ mode: "UPI", count: 1, amountPaise: 500 }])).toBe(-500);
  });
  it("differences: counted or settled minus what the system holds; unknown stays null", () => {
    const base = { receipts, refunds, expectedCashPaise: 150000 };
    expect(dayDifferences({ ...base, countedCashPaise: 150000, cardSettledPaise: 30000, upiSettledPaise: 0 })).toEqual({ cash: 0, card: 0, upi: 0, any: false });
    expect(dayDifferences({ ...base, countedCashPaise: 149000, cardSettledPaise: 30000, upiSettledPaise: 100 })).toEqual({ cash: -1000, card: 0, upi: 100, any: true });
    expect(dayDifferences({ ...base, countedCashPaise: null, cardSettledPaise: null, upiSettledPaise: null })).toEqual({ cash: null, card: null, upi: null, any: false });
  });
});
