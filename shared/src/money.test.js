import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatPaise, formatPaisePlain, isPaise, MAX_TARIFF_PAISE, rupeesToPaise } from "./money.js";

const RUPEE = String.fromCharCode(0x20b9);
const SHAPE = `Write the amount in rupees, e.g. 1250 or 1250.50, without commas or ${RUPEE}`;

/** A small seeded generator, so a failure can be replayed. */
function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("rupeesToPaise", () => {
  it.each([
    ["0", 0],
    ["500", 50000],
    ["500.5", 50050],
    ["500.05", 50005],
    ["0.01", 1],
    ["0.5", 50],
    ["1250.50", 125050],
    ["10000000", MAX_TARIFF_PAISE],
    ["10000000.00", MAX_TARIFF_PAISE],
  ])("%s is %i paise", (text, paise) => {
    expect(rupeesToPaise(text)).toEqual({ ok: true, paise });
  });

  it.each([
    "1,250",
    `${RUPEE}500`,
    "-5",
    "+5",
    "5.",
    ".5",
    "1e3",
    "05",
    "00.5",
    " 5",
    "5 ",
    String.fromCharCode(0xff11, 0xff12), // full-width digits
    String.fromCharCode(0x0661, 0x0662), // Arabic-Indic digits
    "",
    "NaN",
    "Infinity",
    "0x10",
    "5.5.5",
  ])("refuses %j, saying how to write it", (text) => {
    expect(rupeesToPaise(text)).toEqual({ ok: false, message: SHAPE });
  });

  it("refuses more than 2 decimals with its own message, never rounding", () => {
    for (const text of ["5.123", "0.001", "1250.505"]) expect(rupeesToPaise(text), text).toEqual({ ok: false, message: "At most 2 decimal places" });
  });

  it("refuses more than the cap", () => {
    for (const text of ["10000000.01", "10000001", "99999999", "100000000", "1000000000000"]) {
      expect(rupeesToPaise(text), text).toEqual({ ok: false, message: `At most ${RUPEE}1,00,00,000` });
    }
  });

  it("refuses anything but a string", () => {
    for (const v of [500, 5n, null, undefined, {}, ["5"]]) expect(rupeesToPaise(v)).toEqual({ ok: false, message: SHAPE });
  });
});

describe("formatPaise", () => {
  it.each([
    [0, "0.00"],
    [5, "0.05"],
    [50, "0.50"],
    [100, "1.00"],
    [99999, "999.99"],
    [100000, "1,000.00"],
    [125050, "1,250.50"],
    [10000000, "1,00,000.00"],
    [12345678901, "12,34,56,789.01"],
    [MAX_TARIFF_PAISE, "1,00,00,000.00"],
    [Number.MAX_SAFE_INTEGER, "9,00,71,99,25,47,409.91"],
  ])("%i is %s", (paise, text) => {
    expect(formatPaise(paise)).toBe(text);
  });

  it("treats -0 as 0", () => {
    expect(formatPaise(-0)).toBe("0.00");
  });

  it.each([[-1], [1.5], [2 ** 53], [NaN], [Infinity], ["125050"], [null], [undefined]])("throws a TypeError on %j", (bad) => {
    expect(() => formatPaise(bad)).toThrow(TypeError);
  });

  it("throws a TypeError on a BigInt (convert with fromDbPaise first)", () => {
    expect(() => formatPaise(5n)).toThrow(TypeError);
  });
});

describe("isPaise", () => {
  it("is a safe integer from 0 to the cap, or to a given maximum", () => {
    expect(isPaise(0)).toBe(true);
    expect(isPaise(MAX_TARIFF_PAISE)).toBe(true);
    expect(isPaise(MAX_TARIFF_PAISE + 1)).toBe(false);
    expect(isPaise(MAX_TARIFF_PAISE + 1, Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isPaise(Number.MAX_SAFE_INTEGER + 1, Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    for (const bad of [-1, 0.5, NaN, "5", 5n, null, undefined]) expect(isPaise(bad), String(bad)).toBe(false);
  });
});

describe("round trip", () => {
  it("rupeesToPaise(formatPaise(p) without commas) gives p back, for 10,000 random amounts and the edges", () => {
    const random = mulberry32(20261213);
    const values = [0, 1, 9, 10, 99, 100, 101, 999_999_999, MAX_TARIFF_PAISE];
    for (let i = 0; i < 10_000; i++) values.push(Math.floor(random() * (MAX_TARIFF_PAISE + 1)));
    for (const p of values) {
      const r = rupeesToPaise(formatPaise(p).replaceAll(",", ""));
      if (!r.ok || r.paise !== p) expect({ p, r }).toEqual({ p, r: { ok: true, paise: p } });
    }
  });
});

describe("money.js source", () => {
  it("uses no parseFloat and no division by 100", () => {
    const source = readFileSync(new URL("./money.js", import.meta.url), "utf8");
    expect(source).not.toMatch(/parseFloat/);
    expect(source).not.toMatch(/\/\s*100\b/);
    expect(source).not.toMatch(/toFixed|Intl\./);
  });
});

describe("formatPaisePlain (the accounts file)", () => {
  it("is plain rupees and two decimals: no grouping, no sign, no rupee symbol", () => {
    expect(formatPaisePlain(0)).toBe("0.00");
    expect(formatPaisePlain(5)).toBe("0.05");
    expect(formatPaisePlain(100)).toBe("1.00");
    expect(formatPaisePlain(125_050)).toBe("1250.50");
    expect(formatPaisePlain(1_000_000_000)).toBe("10000000.00");
  });
  it("agrees with formatPaise once its grouping commas are taken away", () => {
    for (const paise of [0, 1, 99, 100, 123_456, 98_765_432_109]) expect(formatPaisePlain(paise)).toBe(formatPaise(paise).replaceAll(",", ""));
  });
  it("throws on anything but a whole number of paise from 0", () => {
    for (const bad of [-1, 1.5, "100", null, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) expect(() => formatPaisePlain(bad)).toThrow(TypeError);
  });
});
