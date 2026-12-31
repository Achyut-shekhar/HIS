import { randomInt } from "node:crypto";
import { describe, expect, it } from "vitest";
import { formatUhid, isValidUhid, makeUhid, normaliseUhid, parseUhid, UHID_LENGTH } from "./uhid.js";
import { isVerhoeffValid, verhoeffCheckDigit } from "./verhoeff.js";

const EXAMPLE = "48219937010"; // shown as "4821 9937 010"; 48219937016 fails its check digit

describe("UHID", () => {
  it("is 11 digits, never starts with 0, and carries a valid check digit", () => {
    for (let i = 0; i < 500; i++) {
      const uhid = makeUhid(randomInt);
      expect(uhid).toMatch(/^[1-9]\d{10}$/);
      expect(uhid).toHaveLength(UHID_LENGTH);
      expect(isVerhoeffValid(uhid)).toBe(true);
      expect(isValidUhid(uhid)).toBe(true);
    }
  });

  it("uses every first digit 1-9 evenly", () => {
    const counts = new Map();
    for (let i = 0; i < 9000; i++) {
      const first = makeUhid(randomInt)[0];
      counts.set(first, (counts.get(first) ?? 0) + 1);
    }
    expect([...counts.keys()].sort().join("")).toBe("123456789");
    for (const n of counts.values()) expect(n).toBeGreaterThan(800); // about 1000 each
  });

  it('normalises "4821 9937 010" and "4821-9937-010", and both pass', () => {
    for (const typed of ["4821 9937 010", "4821-9937-010", " 4821 9937-010\t", EXAMPLE]) {
      expect(normaliseUhid(typed)).toBe(EXAMPLE);
      expect(isValidUhid(normaliseUhid(typed))).toBe(true);
      expect(parseUhid(typed)).toBe(EXAMPLE);
    }
  });

  it("refuses a leading 0, 10 digits, 12 digits and a bad check digit", () => {
    const zeroBody = "0482199370";
    const leadingZero = zeroBody + verhoeffCheckDigit(zeroBody);
    expect(isVerhoeffValid(leadingZero)).toBe(true); // only the leading 0 is wrong
    const tooShort = "482199370" + verhoeffCheckDigit("482199370");
    const tooLong = "48219937010" + verhoeffCheckDigit("48219937010");
    expect(isVerhoeffValid(tooShort) && isVerhoeffValid(tooLong)).toBe(true);
    for (const bad of [leadingZero, tooShort, tooLong, "48219937016"]) {
      expect(isValidUhid(bad), bad).toBe(false);
      expect(parseUhid(bad), bad).toBeNull();
    }
  });

  it("does not normalise inside isValidUhid, and refuses non-digits and non-strings", () => {
    expect(isValidUhid("4821 9937 010")).toBe(false);
    for (const bad of ["", "4821993701O", "٤٨٢١٩٩٣٧٠١٠", "48219937010\n", 48219937010, null, undefined]) {
      expect(isValidUhid(bad), String(bad)).toBe(false);
    }
    expect(normaliseUhid(48219937010)).toBeNull();
    expect(parseUhid(null)).toBeNull();
    expect(parseUhid("4821.9937.010")).toBeNull();
  });

  it("parses a mistyped or wrong-length UHID to null", () => {
    const uhid = makeUhid(randomInt);
    const typo = uhid.slice(0, 5) + ((Number(uhid[5]) + 1) % 10) + uhid.slice(6);
    expect(parseUhid(typo)).toBeNull();
    expect(parseUhid(uhid.slice(0, 10))).toBeNull();
    expect(parseUhid(uhid + "0")).toBeNull();
  });

  it("is formatted 4-4-3 and parsed back from any spacing", () => {
    expect(formatUhid(EXAMPLE)).toBe("4821 9937 010");
    const uhid = makeUhid(randomInt);
    const shown = formatUhid(uhid);
    expect(shown).toMatch(/^\d{4} \d{4} \d{3}$/);
    expect(parseUhid(shown)).toBe(uhid);
    expect(parseUhid(` ${uhid.slice(0, 4)}-${uhid.slice(4, 8)}-${uhid.slice(8)} `)).toBe(uhid);
    expect(formatUhid(formatUhid(uhid))).toBe(shown);
  });

  it("formats an unexpected value as given rather than failing", () => {
    expect(formatUhid("12345")).toBe("12345");
    expect(formatUhid(null)).toBe("");
    expect(formatUhid(undefined)).toBe("");
  });
});
