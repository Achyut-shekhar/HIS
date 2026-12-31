import { describe, expect, it } from "vitest";
import { patientSearchRequest } from "@his/shared/contracts/patients";
import { makeUhid } from "@his/shared/uhid";
import { ADD_AGE_MESSAGE, BAD_CHECK_DIGIT_MESSAGE, parseSearchInput } from "./parse-search.js";

const TODAY = "2026-12-13";
const UHID = "48219937010"; // a valid textbook UHID (Verhoeff check digit 0)
const parse = (text) => parseSearchInput(text, TODAY);

/** A parsed request the shared contract accepts unchanged (what POST /patients/search receives). */
function expectAccepted(request) {
  const r = patientSearchRequest.safeParse(request);
  expect(r.success).toBe(true);
}

describe("parseSearchInput: numbers", () => {
  it.each([UHID, "4821 9937 010", "4821-9937-010", " 48219937010 "])("%s is a UHID", (text) => {
    const r = parse(text);
    expect(r.kind).toBe("search");
    expect(r.request).toEqual({ by: "uhid", uhid: UHID });
    expect(r.reading).toBe("UHID 4821 9937 010");
    expectAccepted(r.request);
  });

  it("refuses a UHID with a wrong check digit before any request", () => {
    expect(parse("48219937016")).toMatchObject({ kind: "error", message: BAD_CHECK_DIGIT_MESSAGE });
    expect(parse("4821 9937 016").request).toBeUndefined();
  });

  it("refuses every single-digit typo and every adjacent swap of random UHIDs", () => {
    let seed = 20261213;
    const randomInt = (max) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % max;
    };
    for (let n = 0; n < 50; n++) {
      const uhid = makeUhid(randomInt);
      expect(parse(uhid).kind).toBe("search");
      for (let i = 0; i < 11; i++) {
        for (let d = 0; d <= 9; d++) {
          const typo = uhid.slice(0, i) + d + uhid.slice(i + 1);
          if (typo === uhid || typo[0] === "0") continue;
          expect(parse(typo).kind).toBe("error");
        }
        if (i < 10 && uhid[i] !== uhid[i + 1]) {
          const swap = uhid.slice(0, i) + uhid[i + 1] + uhid[i] + uhid.slice(i + 2);
          if (swap[0] !== "0") expect(parse(swap).kind).toBe("error");
        }
      }
    }
  });

  it.each([
    ["9876543210", "9876543210"],
    ["98765 43210", "9876543210"],
    ["09876543210", "9876543210"],
    ["+91 98765 43210", "9876543210"],
    ["+919876543210", "9876543210"],
    ["919876543210", "9876543210"],
    ["0091 98765 43210", "9876543210"],
    ["6000000000", "6000000000"],
  ])("%s is the mobile %s", (text, mobile) => {
    const r = parse(text);
    expect(r).toMatchObject({ kind: "search", request: { by: "mobile", mobile } });
    expect(r.draft).toEqual({ mobile });
    expectAccepted(r.request);
  });

  it.each([
    ["1234567890", "A UHID has 11 digits"],
    ["5876543210", "A UHID has 11 digits"],
    ["123456789012", "Aadhaar is not used to find patients"],
    ["9999 8888 7777", "Aadhaar is not used to find patients"],
    ["01234567890", "A UHID does not start with 0"],
    ["0123456789", /10 digits starting with 6, 7, 8 or 9/],
    ["+91 5876543210", /\+91 and 10 digits/],
    ["+1 2025550123", /\+91 and 10 digits/],
    ["12345", /11 digits for a UHID or 10 for a mobile/],
  ])("%s is refused: %s", (text, message) => {
    const r = parse(text);
    expect(r.kind).toBe("error");
    expect(r.message).toMatch(message);
  });
});

describe("parseSearchInput: old hospital numbers", () => {
  it("# starts an old hospital number", () => {
    const r = parse("#abc/123");
    expect(r).toMatchObject({ kind: "search", request: { by: "legacyMrn", legacyMrn: "abc/123" }, reading: "Old hospital number ABC/123" });
    expectAccepted(r.request);
    expect(parse("# OPD 42").request).toEqual({ by: "legacyMrn", legacyMrn: "OPD42" });
  });

  it("a bare # asks for the number", () => {
    expect(parse("#  ").kind).toBe("error");
  });
});

describe("parseSearchInput: name and age", () => {
  it("kavita m 34 is the name 'kavita m', age 34", () => {
    const r = parse("kavita m 34");
    expect(r.request).toEqual({ by: "name", name: "kavita m", birth: { kind: "AGE", years: 34, months: 0, days: 0 } });
    expect(r.draft).toEqual({ fullName: "kavita m", birthText: "34" });
    expectAccepted(r.request);
  });

  it("laxmi devi 40 f adds the sex", () => {
    const r = parse("laxmi devi 40 f");
    expect(r.request).toEqual({ by: "name", name: "laxmi devi", birth: { kind: "AGE", years: 40, months: 0, days: 0 }, sex: "FEMALE" });
    expect(r.reading).toMatch(/^Name "laxmi devi" .* 40 years .* Female$/);
    expect(r.draft).toEqual({ fullName: "laxmi devi", birthText: "40", sex: "FEMALE" });
    expectAccepted(r.request);
  });

  it.each([
    ["ramesh 34y m", { kind: "AGE", years: 34, months: 0, days: 0 }, "MALE"],
    ["baby rani 8m", { kind: "AGE", years: 0, months: 8, days: 0 }, undefined],
    ["baby rani 15d o", { kind: "AGE", years: 0, months: 0, days: 15 }, "OTHER"],
    ["aarav 1y6m", { kind: "AGE", years: 1, months: 6, days: 0 }, undefined],
    ["aarav 1y 6m male", { kind: "AGE", years: 1, months: 6, days: 0 }, "MALE"],
    ["sita devi 12/05/1990", { kind: "DATE", date: "1990-05-12" }, undefined],
    ["sita devi 12-05-1990 F", { kind: "DATE", date: "1990-05-12" }, "FEMALE"],
  ])("%s", (text, birth, sex) => {
    const r = parse(text);
    expect(r.kind).toBe("search");
    expect(r.request.birth).toEqual(birth);
    expect(r.request.sex).toBe(sex);
    expectAccepted(r.request);
  });

  it("a name without an age asks for it, and still carries the name", () => {
    expect(parse("laxmi devi")).toMatchObject({ kind: "error", message: ADD_AGE_MESSAGE, draft: { fullName: "laxmi devi" } });
    expect(parse("kavita m")).toMatchObject({ kind: "error", message: ADD_AGE_MESSAGE });
  });

  it("refuses a bad age or date, a sex before the age, and words after the sex", () => {
    expect(parse("sita 31/02/1990").message).toMatch(/does not exist/);
    expect(parse("sita 12/05/90").message).toMatch(/4 digits/);
    expect(parse("sita 14/12/2026").message).toMatch(/future/);
    expect(parse("sita 40 x").message).toMatch(/only m, f or o/);
    expect(parse("sita 40 f extra").message).toMatch(/only m, f or o/);
    expect(parse("40 sita").message).toMatch(/name first/);
  });

  it("an empty box is empty", () => {
    expect(parse("   ").kind).toBe("empty");
    expect(parse(undefined).kind).toBe("empty");
  });
});
