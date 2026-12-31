// The cashier's numbers: totals by mode, the drawer's difference, typed
// rupees, and the fees-due filter.
import { describe, expect, it } from "vitest";
import { RUPEE } from "../../../shared/rupees.js";
import { differencePaise, differenceWords, filterDues, modeTotals, readRupees, sumPaise } from "./cashier-money.js";

describe("modeTotals", () => {
  it("lists Cash, Card and UPI in that order, 0 where nothing was taken", () => {
    expect(modeTotals({ totals: [{ mode: "UPI", count: 2, amountPaise: 100000 }] })).toEqual([
      { mode: "CASH", count: 0, amountPaise: 0 },
      { mode: "CARD", count: 0, amountPaise: 0 },
      { mode: "UPI", count: 2, amountPaise: 100000 },
    ]);
    expect(modeTotals(null).map((t) => t.amountPaise)).toEqual([0, 0, 0]);
  });
});

describe("sumPaise and differencePaise", () => {
  it("adds and subtracts whole paise", () => {
    expect(sumPaise([50000, 25050, 0])).toBe(75050);
    expect(differencePaise(100000, 100000)).toBe(0);
    expect(differencePaise(99000, 100000)).toBe(-1000);
    expect(differencePaise(100500, 100000)).toBe(500);
  });

  it.each([[[1.5]], [[-1]], [["100"]]])("refuses %j", (amounts) => {
    expect(() => sumPaise(amounts)).toThrow(TypeError);
  });

  it("refuses a difference of anything but whole paise", () => {
    expect(() => differencePaise(1.5, 1)).toThrow(TypeError);
  });
});

describe("differenceWords", () => {
  it.each([
    [0, "Matches the expected cash"],
    [500, `${RUPEE}5.00 more than expected`],
    [-125050, `${RUPEE}1,250.50 less than expected`],
  ])("%i paise -> %s", (diff, words) => {
    expect(differenceWords(diff)).toBe(words);
  });
});

describe("readRupees", () => {
  it("reads typed rupees into paise, and says how they read", () => {
    expect(readRupees(" 500 ")).toEqual({ ok: true, paise: 50000, text: `${RUPEE}500.00` });
    expect(readRupees("1250.5")).toEqual({ ok: true, paise: 125050, text: `${RUPEE}1,250.50` });
    expect(readRupees("0")).toEqual({ ok: true, paise: 0, text: `${RUPEE}0.00` });
  });

  it("an empty box is not an error yet; anything else unreadable says why", () => {
    expect(readRupees("")).toEqual({ ok: false, message: null });
    expect(readRupees("1,250").ok).toBe(false);
    expect(readRupees("12.345")).toEqual({ ok: false, message: "At most 2 decimal places" });
    expect(readRupees("-5").ok).toBe(false);
  });
});

describe("filterDues", () => {
  const due = (fullName, uhid) => ({ visitId: uhid, patient: { fullName, uhid } });
  const DUES = [due("Qwerty Asdf", "48219937010"), due("Zxcv Qwerty", "12345678901"), due("Poiu Lkjh", "99999999990")];

  it("keeps every row for an empty box", () => {
    expect(filterDues(DUES, "  ")).toBe(DUES);
  });

  it("matches part of the name in any case", () => {
    expect(filterDues(DUES, "qwerty").map((d) => d.patient.fullName)).toEqual(["Qwerty Asdf", "Zxcv Qwerty"]);
    expect(filterDues(DUES, "POIU  lk").map((d) => d.patient.fullName)).toEqual(["Poiu Lkjh"]);
  });

  it("matches UHID digits, typed with or without spaces and dashes", () => {
    expect(filterDues(DUES, "4821 9937").map((d) => d.patient.uhid)).toEqual(["48219937010"]);
    expect(filterDues(DUES, "1234-5678").map((d) => d.patient.uhid)).toEqual(["12345678901"]);
    expect(filterDues(DUES, "000")).toEqual([]);
  });
});
