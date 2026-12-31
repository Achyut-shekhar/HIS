import { describe, expect, it } from "vitest";
import { START_B, STOP, barRuns, code128Values, encodeCode128, isEncodable, patternOf } from "./code128.js";

const decodeWidths = (modules) => {
  // The run lengths of a module string, as digits: they must equal the patterns joined.
  const runs = [];
  for (let i = 0; i < modules.length; ) {
    let j = i;
    while (modules[j] === modules[i]) j += 1;
    runs.push(j - i);
    i = j;
  }
  return runs.join("");
};

describe("Code 128 set B", () => {
  it("has the standard patterns for the symbols everyone knows", () => {
    // Start B, space (value 0) and Stop, as printed in the Code 128 specification.
    expect(encodeCode128(" ").startsWith("11010010000" + "11011001100")).toBe(true);
    expect(encodeCode128(" ").endsWith("1100011101011")).toBe(true);
    expect(patternOf(START_B)).toBe("211214");
    expect(patternOf(STOP)).toBe("2331112");
  });

  it("every symbol is 11 modules wide, the stop 13, so every pattern table row adds up", () => {
    for (let v = 0; v <= 105; v += 1) expect([...patternOf(v)].reduce((s, d) => s + Number(d), 0)).toBe(11);
    expect([...patternOf(STOP)].reduce((s, d) => s + Number(d), 0)).toBe(13);
    // Every pattern is distinct.
    expect(new Set(Array.from({ length: 107 }, (_, v) => patternOf(v))).size).toBe(107);
  });

  it("computes the start, data and checksum values", () => {
    // "A" = 65 - 32 = 33; checksum = (104 + 33 * 1) mod 103 = 34.
    expect(code128Values("A")).toEqual([104, 33, 34, 106]);
    // "SM-1": S=51, M=45, '-'=13, '1'=17 -> 104 + 51 + 90 + 39 + 68 = 352 mod 103 = 43.
    expect(code128Values("SM-1")).toEqual([104, 51, 45, 13, 17, 43, 106]);
  });

  it("a sample number encodes to the right length and reads back as its own widths", () => {
    const text = "SM-2627-000001";
    const modules = encodeCode128(text);
    // Start + 14 characters + checksum = 16 symbols of 11 modules, plus the 13-module stop.
    expect(modules.length).toBe(16 * 11 + 13);
    expect(modules).toMatch(/^[01]+$/);
    const expected = code128Values(text).map(patternOf).join("");
    expect(decodeWidths(modules)).toBe(expected);
  });

  it("draws bars as runs that start on a bar and cover every 1", () => {
    const modules = encodeCode128("SM-2627-000001");
    const runs = barRuns(modules);
    expect(runs[0].x).toBe(0);
    expect(runs.reduce((s, r) => s + r.width, 0)).toBe([...modules].filter((m) => m === "1").length);
    for (const r of runs) expect(modules.slice(r.x, r.x + r.width)).toBe("1".repeat(r.width));
  });

  it("refuses what it cannot draw", () => {
    expect(isEncodable("SM-2627-000001")).toBe(true);
    for (const bad of ["", "é", "a\nb", "x".repeat(41), null, 5]) {
      expect(isEncodable(bad)).toBe(false);
      expect(() => encodeCode128(bad)).toThrow(TypeError);
    }
  });
});
