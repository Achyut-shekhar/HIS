// The tariff timeline planner (spec section 3.3), pure: every row of the table
// for SET and END, the basis in each case, void rows ignored, each flag at its
// boundary, and the summary's limits.
import { describe, expect, it } from "vitest";
import { changeBlockedBy, FLAG, latestRow, lineFlags, PLAN_CODE, planLine, rowInForce, summariseChange } from "./tariff-change.policy.js";

const TODAY = "2027-01-10";
const D = "2027-02-01";
const row = (id, validFrom, validTo, amountPaise = 50_000) => ({ id, amountPaise, validFrom, validTo });
const set = (rows, amountPaise, effectiveFrom = D) => planLine({ rows, action: "SET", amountPaise, effectiveFrom, today: TODAY });
const end = (rows, effectiveFrom = D) => planLine({ rows, action: "END", effectiveFrom, today: TODAY });

describe("planLine: no row", () => {
  it("SET inserts [D, open); END has nothing to end", () => {
    expect(set([], 60_000)).toEqual({
      ok: true,
      end: null,
      insert: { amountPaise: 60_000, validFrom: D },
      basisTariffId: null,
      basisAmountPaise: null,
      flags: [FLAG.NEW_PRICE],
    });
    expect(end([])).toEqual({ ok: false, code: PLAN_CODE.NOTHING_TO_END });
  });
});

describe("planLine: an open row that started before D", () => {
  const rows = [row("old", "2026-12-01", "2027-01-01", 40_000), row("open", "2027-01-01", null, 50_000)];

  it("SET of the same amount: no_change", () => {
    expect(set(rows, 50_000)).toEqual({ ok: false, code: PLAN_CODE.NO_CHANGE });
  });

  it("SET of another amount ends it at D and inserts [D, open), the basis being the open row", () => {
    expect(set(rows, 55_000)).toEqual({
      ok: true,
      end: { tariffId: "open", validTo: D, cancel: false },
      insert: { amountPaise: 55_000, validFrom: D },
      basisTariffId: "open",
      basisAmountPaise: 50_000,
      flags: [],
    });
  });

  it("END ends it at D", () => {
    expect(end(rows)).toEqual({
      ok: true,
      end: { tariffId: "open", validTo: D, cancel: false },
      insert: null,
      basisTariffId: "open",
      basisAmountPaise: 50_000,
      flags: [FLAG.ENDS_PRICE],
    });
  });

  it("D may be today (a price that started yesterday changes from today)", () => {
    const yesterday = [row("y", "2027-01-09", null, 50_000)];
    expect(set(yesterday, 70_000, TODAY)).toMatchObject({ ok: true, end: { tariffId: "y", validTo: TODAY, cancel: false }, insert: { validFrom: TODAY } });
  });
});

describe("planLine: an open row that starts on D", () => {
  const scheduled = [row("now", "2027-01-01", "2027-02-01", 40_000), row("sched", D, null, 50_000)];

  it("D after today, SET of the same amount: no_change", () => {
    expect(set(scheduled, 50_000)).toEqual({ ok: false, code: PLAN_CODE.NO_CHANGE });
  });

  it("D after today, SET of another amount voids it (valid_to = D) and inserts, flagged replaces_scheduled", () => {
    expect(set(scheduled, 45_000)).toEqual({
      ok: true,
      end: { tariffId: "sched", validTo: D, cancel: true },
      insert: { amountPaise: 45_000, validFrom: D },
      basisTariffId: "sched",
      basisAmountPaise: 50_000,
      flags: [FLAG.REPLACES_SCHEDULED],
    });
  });

  it("D after today, END voids it", () => {
    expect(end(scheduled)).toEqual({
      ok: true,
      end: { tariffId: "sched", validTo: D, cancel: true },
      insert: null,
      basisTariffId: "sched",
      basisAmountPaise: 50_000,
      flags: [FLAG.ENDS_PRICE],
    });
  });

  it("D = today: price_in_force_today for SET and END", () => {
    const today = [row("t", TODAY, null)];
    expect(set(today, 1, TODAY)).toEqual({ ok: false, code: PLAN_CODE.PRICE_IN_FORCE_TODAY });
    expect(end(today, TODAY)).toEqual({ ok: false, code: PLAN_CODE.PRICE_IN_FORCE_TODAY });
  });
});

describe("planLine: an open row that starts after D", () => {
  it("later_change_exists { from } for SET and END", () => {
    const rows = [row("later", "2027-03-01", null)];
    expect(set(rows, 1)).toEqual({ ok: false, code: PLAN_CODE.LATER_CHANGE_EXISTS, from: "2027-03-01" });
    expect(end(rows)).toEqual({ ok: false, code: PLAN_CODE.LATER_CHANGE_EXISTS, from: "2027-03-01" });
  });
});

describe("planLine: the latest row ended at E (no open row)", () => {
  const ended = [row("e", "2027-01-01", "2027-01-20", 50_000)];

  it("D >= E: SET inserts (a new price: nothing is in force on D); END has nothing to end", () => {
    for (const day of ["2027-01-20", D]) {
      expect(set(ended, 50_000, day)).toEqual({
        ok: true,
        end: null,
        insert: { amountPaise: 50_000, validFrom: day },
        basisTariffId: "e",
        basisAmountPaise: null,
        flags: [FLAG.NEW_PRICE],
      });
      expect(end(ended, day)).toEqual({ ok: false, code: PLAN_CODE.NOTHING_TO_END });
    }
  });

  it("D < E: later_change_exists { from: E } for SET and END (valid_to is set once)", () => {
    expect(set(ended, 1, "2027-01-15")).toEqual({ ok: false, code: PLAN_CODE.LATER_CHANGE_EXISTS, from: "2027-01-20" });
    expect(end(ended, "2027-01-15")).toEqual({ ok: false, code: PLAN_CODE.LATER_CHANGE_EXISTS, from: "2027-01-20" });
  });
});

describe("void rows", () => {
  it("are ignored: never the latest, never in force", () => {
    const rows = [row("open", "2027-01-01", null, 50_000), row("void", "2027-03-01", "2027-03-01", 99_000)];
    expect(latestRow(rows).id).toBe("open");
    expect(rowInForce(rows, "2027-03-01").id).toBe("open");
    expect(set(rows, 60_000)).toMatchObject({ ok: true, basisTariffId: "open", basisAmountPaise: 50_000 });
    // Only a void row: as if there were none.
    expect(set([row("void", D, D)], 60_000)).toMatchObject({ ok: true, end: null, basisTariffId: null, basisAmountPaise: null });
    expect(end([row("void", D, D)])).toEqual({ ok: false, code: PLAN_CODE.NOTHING_TO_END });
  });
});

describe("refusals before planning", () => {
  it("a D before today, an unknown action and a SET without an amount throw (the callers check these first)", () => {
    expect(() => set([], 1, "2027-01-09")).toThrow(RangeError);
    expect(() => planLine({ rows: [], action: "MOVE", effectiveFrom: D, today: TODAY })).toThrow(TypeError);
    expect(() => planLine({ rows: [], action: "SET", amountPaise: 1.5, effectiveFrom: D, today: TODAY })).toThrow(TypeError);
  });
});

describe("flags", () => {
  const f = (amountPaise, oldAmountPaise) => lineFlags({ action: "SET", amountPaise, oldAmountPaise });

  it("large_increase at exactly 2x the old price, not at 1.99x; never from an old price of 0", () => {
    expect(f(20_000, 10_000)).toEqual([FLAG.LARGE_INCREASE]);
    expect(f(19_900, 10_000)).toEqual([]);
    expect(f(19_999, 10_000)).toEqual([]);
    expect(f(500, 0)).toEqual([]);
  });

  it("large_decrease at exactly half the old price, not just above it; zero_price for 0", () => {
    expect(f(5_000, 10_000)).toEqual([FLAG.LARGE_DECREASE]);
    expect(f(5_001, 10_000)).toEqual([]);
    expect(f(0, 10_000)).toEqual([FLAG.ZERO_PRICE, FLAG.LARGE_DECREASE]);
  });

  it("new_price without an old price, zero_price for a new price of 0, ends_price for END, replaces_scheduled when asked", () => {
    expect(f(10_000, null)).toEqual([FLAG.NEW_PRICE]);
    expect(f(0, null)).toEqual([FLAG.NEW_PRICE, FLAG.ZERO_PRICE]);
    expect(lineFlags({ action: "END", amountPaise: null, oldAmountPaise: 10_000 })).toEqual([FLAG.ENDS_PRICE]);
    expect(lineFlags({ action: "SET", amountPaise: 1, oldAmountPaise: 10_000, replacesScheduled: true })).toEqual([FLAG.LARGE_DECREASE, FLAG.REPLACES_SCHEDULED]);
  });

  it("are computed on whole numbers at the cap without overflow", () => {
    expect(f(1_000_000_000, 500_000_000)).toEqual([FLAG.LARGE_INCREASE]);
    expect(f(500_000_000, 1_000_000_000)).toEqual([FLAG.LARGE_DECREASE]);
  });
});

describe("changeBlockedBy", () => {
  it("is effective_date_passed only once the change's date is before today", () => {
    expect(changeBlockedBy("2027-01-09", TODAY)).toBe("effective_date_passed");
    expect(changeBlockedBy(TODAY, TODAY)).toBeNull();
    expect(changeBlockedBy("2027-01-11", TODAY)).toBeNull();
  });
});

describe("summariseChange", () => {
  const lines = (set, end) => [...Array(set).fill({ action: "SET" }), ...Array(end).fill({ action: "END" })];

  it("reads as the spec's example", () => {
    expect(
      summariseChange({ effectiveFrom: "2027-04-01", lines: lines(20, 4), priceListCodes: ["CASH", "DEMO-TPA", "CASH", "DEMO-CORP", "X-4"], source: "FORM" }),
    ).toBe("From 2027-04-01: 24 lines (20 set, 4 end) on CASH, DEMO-TPA, DEMO-CORP (+1 more); form");
    expect(summariseChange({ effectiveFrom: "2027-04-01", lines: lines(1, 0), priceListCodes: ["CASH"], source: "FORM" })).toBe(
      "From 2027-04-01: 1 line (1 set) on CASH; form",
    );
    expect(summariseChange({ effectiveFrom: "2027-04-01", lines: lines(0, 2), priceListCodes: ["CASH", "CASH"], source: "CSV" })).toBe(
      "From 2027-04-01: 2 lines (2 end) on CASH; csv",
    );
  });

  it("stays within 200 characters with 40 lists of the longest codes and 1,000 lines", () => {
    const codes = Array.from({ length: 40 }, (_, i) => `P${String(i).padStart(2, "0")}-ABCDEFGHIJKL`);
    const text = summariseChange({ effectiveFrom: "2027-04-01", lines: lines(600, 400), priceListCodes: codes, source: "FORM" });
    expect(text.length).toBeLessThanOrEqual(200);
    expect(text).toContain("(+37 more)");
  });

  it("never names a code holding a run of 10 digits (the summary CHECK refuses one), and never carries a note (it is not an input)", () => {
    const text = summariseChange({ effectiveFrom: "2027-04-01", lines: lines(2, 0), priceListCodes: ["P9876543210", "CASH"], source: "FORM" });
    expect(text).toBe("From 2027-04-01: 2 lines (2 set) on CASH (+1 more); form");
    expect(summariseChange({ effectiveFrom: "2027-04-01", lines: lines(1, 0), priceListCodes: ["P9876543210"], source: "FORM" })).toBe(
      "From 2027-04-01: 1 line (1 set) on 1 price list; form",
    );
    const withNote = summariseChange({ effectiveFrom: "2027-04-01", lines: lines(1, 0), priceListCodes: ["CASH"], source: "FORM", note: "Board minute twelve" });
    expect(withNote).not.toContain("Board");
  });
});
