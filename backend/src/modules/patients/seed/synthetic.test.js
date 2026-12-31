// Synthetic people: repeatable when seeded, never resembling each other when not.
import { describe, expect, it } from "vitest";
import { patientFields } from "@his/shared/contracts/patients";
import { cryptoRandom, mulberry32, pickInt, randomDate, randomToken, syntheticMobile, syntheticPatient } from "./synthetic.js";

describe("synthetic data", () => {
  it("mulberry32 repeats exactly for a seed and differs between seeds", () => {
    const a = mulberry32(20261213);
    const b = mulberry32(20261213);
    const first = Array.from({ length: 5 }, () => a());
    expect(Array.from({ length: 5 }, () => b())).toEqual(first);
    expect(mulberry32(1)()).not.toBe(first[0]);
    for (const x of first) expect(x >= 0 && x < 1).toBe(true);
    expect(() => mulberry32(1.5)).toThrow(TypeError);
  });

  it("pickInt stays in range and refuses a broken source", () => {
    const r = mulberry32(7);
    for (let i = 0; i < 1000; i++) {
      const n = pickInt(r, 3);
      expect([0, 1, 2]).toContain(n);
    }
    expect(() => pickInt(() => 1, 3)).toThrow(RangeError);
    expect(() => pickInt(() => Number.NaN, 3)).toThrow(RangeError);
    expect(() => pickInt(cryptoRandom, 0)).toThrow(TypeError);
  });

  it("tokens are 6-9 letters; mobiles are 10 digits with the asked first digit", () => {
    for (let i = 0; i < 200; i++) {
      expect(randomToken()).toMatch(/^[A-Z][a-z]{5,8}$/);
      expect(syntheticMobile()).toMatch(/^6\d{9}$/);
      expect(syntheticMobile(cryptoRandom, "9")).toMatch(/^9\d{9}$/);
    }
    expect(() => syntheticMobile(cryptoRandom, "5")).toThrow(TypeError);
  });

  it("randomDate stays inside its bounds", () => {
    const r = mulberry32(3);
    for (let i = 0; i < 500; i++) {
      const d = randomDate(r, "2000-02-27", "2000-03-01");
      expect(["2000-02-27", "2000-02-28", "2000-02-29", "2000-03-01"]).toContain(d);
    }
    expect(() => randomDate(r, "2001-01-01", "2000-01-01")).toThrow(TypeError);
  });

  it("syntheticPatient is a valid registration patient: three random words, a 6xxxxxxxxx mobile, an adult", () => {
    const p = syntheticPatient();
    expect(p.fullName).toMatch(/^[A-Z][a-z]{5,8} [A-Z][a-z]{5,8} [A-Z][a-z]{5,8}$/);
    expect(p.mobile).toMatch(/^6\d{9}$/);
    expect(p.birth.date >= "1950-01-01" && p.birth.date <= "2000-12-31").toBe(true);
    expect(patientFields.safeParse(p).success).toBe(true);
    expect(syntheticPatient({ sex: "OTHER", mobile: null, noMobile: true })).toMatchObject({ sex: "OTHER", mobile: null, noMobile: true });
    expect(syntheticPatient().fullName).not.toBe(p.fullName);
  });
});
