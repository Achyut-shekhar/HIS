// Scoring v1, pure: every row of the evidence table (§4.3), the band rules and
// every worked example (§4.4). Similarities are fed in as numbers.
import { describe, expect, it } from "vitest";
import { addDays, addYears } from "@his/shared/dates";
import {
  band,
  BAND,
  birthEvidence,
  candidatesToShow,
  compareCandidates,
  MAX_POSSIBLE_CANDIDATES,
  nameEvidence,
  SCORER_VERSION,
  scoreCandidate,
} from "./duplicate-check.policy.js";

const TODAY = "2026-12-13";

/** A draft and a candidate that agree on nothing scoreable but the name, unless overridden. */
const draft = (over = {}) => ({ sex: "OTHER", birthDate: "1980-01-01", birthDateEstimated: true, mobile: null, pinCode: null, ...over });
const cand = (over = {}) => ({
  sex: "OTHER",
  birthDate: addDays("1980-01-01", 2000), // an adult's near is 730: 2000 days apart is neither near (<= 1460) nor far (> 2920)
  birthDateEstimated: true,
  mobile: null,
  pinCode: null,
  nameSimilarity: 0,
  relativeSimilarity: null,
  sameIdentifier: false,
  ...over,
});
const score = (d, c) => scoreCandidate(draft(d), cand(c), { today: TODAY });

describe("name evidence", () => {
  it.each([
    [1, 40, "same_name"],
    [0.9, 40, "same_name"],
    [0.8999, 30, "similar_name"],
    [0.7, 30, "similar_name"],
    [0.6999, 20, "similar_name"],
    [0.6, 20, "similar_name"], // the spec's 30-point band started here; tuned (see the policy)
    [0.45, 20, "similar_name"],
    [0.4499, 10, "similar_name"],
    [0.3, 10, "similar_name"],
    [0.2999, 0, undefined],
    [0, 0, undefined],
  ])("similarity %f gives %i points (%s)", (s, points, reason) => {
    expect(nameEvidence(s)).toEqual(reason ? { points, reason } : { points: 0 });
  });
});

describe("birth evidence", () => {
  const exact = (birthDate) => ({ birthDate, birthDateEstimated: false });
  const est = (birthDate) => ({ birthDate, birthDateEstimated: true });

  it("both exact and equal: +30 same_birth_date, corroborating", () => {
    expect(birthEvidence(exact("1990-05-12"), exact("1990-05-12"), TODAY)).toEqual({ points: 30, reason: "same_birth_date", corroborating: true });
  });

  it("equal but estimated on either side is not corroborating: it is only close", () => {
    expect(birthEvidence(est("1990-05-12"), exact("1990-05-12"), TODAY)).toEqual({ points: 20, reason: "birth_close" });
    expect(birthEvidence(exact("1990-05-12"), est("1990-05-12"), TODAY)).toEqual({ points: 20, reason: "birth_close" });
  });

  it("both exact, same year, day and month swapped: +20 birth_date_swapped", () => {
    expect(birthEvidence(exact("1990-05-12"), exact("1990-12-05"), TODAY)).toEqual({ points: 20, reason: "birth_date_swapped" });
    // another year is not a swap; nor is an estimated side
    expect(birthEvidence(exact("1990-05-12"), exact("1991-12-05"), TODAY).reason).not.toBe("birth_date_swapped");
    expect(birthEvidence(est("1990-05-12"), exact("1990-12-05"), TODAY).reason).not.toBe("birth_date_swapped");
  });

  it("an adult's near is 730 days: <= 730 close, <= 1460 near, > 2920 far, between nothing", () => {
    const b = "1960-06-01"; // 66 years old: 10% is far above the 730-day cap
    expect(birthEvidence(est(b), est(addDays(b, 730)), TODAY)).toEqual({ points: 20, reason: "birth_close" });
    expect(birthEvidence(est(b), est(addDays(b, 731)), TODAY)).toEqual({ points: 10, reason: "birth_near" });
    expect(birthEvidence(est(b), est(addDays(b, 1460)), TODAY)).toEqual({ points: 10, reason: "birth_near" });
    expect(birthEvidence(est(b), est(addDays(b, 1461)), TODAY)).toEqual({ points: 0 });
    expect(birthEvidence(est(b), est(addDays(b, 2920)), TODAY)).toEqual({ points: 0 });
    expect(birthEvidence(est(b), est(addDays(b, 2921)), TODAY)).toEqual({ points: -20, reason: "birth_far", conflict: true });
  });

  it("near is 10% of the OLDER age: the same gap is close for the old and near for the young", () => {
    // 1000 days apart. Older one 12 000 days old: near 730 (cap) -> near band.
    // Older one 25 000 days old: still the cap.
    const older = addDays(TODAY, -12_000);
    expect(birthEvidence(est(older), est(addDays(older, 1000)), TODAY).reason).toBe("birth_near");
    // 5 000 days old (about 13.7 y): near 500, so 400 apart is close, 600 near.
    const teen = addDays(TODAY, -5000);
    expect(birthEvidence(est(teen), est(addDays(teen, 400)), TODAY).reason).toBe("birth_close");
    expect(birthEvidence(est(addDays(teen, 600)), est(teen), TODAY).reason).toBe("birth_near"); // order does not matter
  });

  it("infant tolerance: 60 days apart at age 1 gives +10, not +20", () => {
    const one = addYears(TODAY, -1);
    expect(birthEvidence(est(one), est(addDays(one, 60)), TODAY)).toEqual({ points: 10, reason: "birth_near" });
  });

  it("near is never under 30 days: 30 days apart at 3 months old is still close", () => {
    const baby = addDays(TODAY, -90);
    expect(birthEvidence(est(baby), est(addDays(baby, 30)), TODAY)).toEqual({ points: 20, reason: "birth_close" });
    expect(birthEvidence(est(baby), est(addDays(baby, 31)), TODAY)).toEqual({ points: 10, reason: "birth_near" });
  });

  it("far needs more than 730 days even when 4 x near is less", () => {
    const child = addDays(TODAY, -3000); // near 300: far needs > max(4 x 300, 730) = 1200
    expect(birthEvidence(est(child), est(addDays(child, 1200)), TODAY)).toEqual({ points: 0 });
    expect(birthEvidence(est(child), est(addDays(child, 1201)), TODAY).reason).toBe("birth_far");
    const baby = addDays(TODAY, -400); // near 40, 4 x near 160: far still needs > 730
    expect(birthEvidence(est(addDays(baby, -730)), est(baby), TODAY)).toEqual({ points: 0 });
    expect(birthEvidence(est(addDays(baby, -731)), est(baby), TODAY).reason).toBe("birth_far");
  });
});

describe("sex, mobile, relative and PIN evidence", () => {
  it.each([
    ["FEMALE", "FEMALE", 10, "same_sex"],
    ["MALE", "MALE", 10, "same_sex"],
    ["MALE", "FEMALE", -30, "different_sex"],
    ["FEMALE", "MALE", -30, "different_sex"],
    ["OTHER", "OTHER", 0, null],
    ["OTHER", "MALE", 0, null],
    ["FEMALE", "OTHER", 0, null],
  ])("sex %s vs %s: %i", (a, b, points, reason) => {
    const r = score({ sex: a }, { sex: b, nameSimilarity: 1 });
    expect(r.score).toBe(40 + points);
    if (reason) expect(r.reasons).toContain(reason);
    else expect(r.reasons).toEqual(["same_name"]);
  });

  it("mobile: both present and equal +20 same_mobile; one missing or different, nothing", () => {
    expect(score({ mobile: "9876543210" }, { mobile: "9876543210", nameSimilarity: 1 })).toMatchObject({ score: 60, reasons: ["same_name", "same_mobile"] });
    expect(score({ mobile: "9876543210" }, { mobile: "9876543211", nameSimilarity: 1 }).score).toBe(40);
    expect(score({ mobile: null }, { mobile: null, nameSimilarity: 1 }).score).toBe(40);
    expect(score({ mobile: "9876543210" }, { mobile: null, nameSimilarity: 1 }).score).toBe(40);
  });

  it.each([
    [1, 15, "same_relative"],
    [0.6, 15, "same_relative"],
    [0.5999, 0, null],
    [0.3, 0, null],
    [0.2999, -15, "different_relative"],
    [0, -15, "different_relative"],
    [null, 0, null],
  ])("relative similarity %s: %i", (rs, points, reason) => {
    const r = score({}, { nameSimilarity: 1, relativeSimilarity: rs });
    expect(r.score).toBe(40 + points);
    expect(r.reasons).toEqual(reason ? ["same_name", reason] : ["same_name"]);
  });

  it("PIN: both present and equal +5 same_pin", () => {
    expect(score({ pinCode: "248001" }, { pinCode: "248001", nameSimilarity: 1 })).toMatchObject({ score: 45, reasons: ["same_name", "same_pin"] });
    expect(score({ pinCode: "248001" }, { pinCode: "248002", nameSimilarity: 1 }).score).toBe(40);
    expect(score({ pinCode: null }, { pinCode: "248001", nameSimilarity: 1 }).score).toBe(40);
  });
});

describe("score and bands", () => {
  it("the score is clamped to 0..100", () => {
    const all = { sex: "FEMALE", birthDate: "1990-05-12", birthDateEstimated: false, mobile: "9876543210", pinCode: "248001" };
    expect(score(all, { ...all, nameSimilarity: 1, relativeSimilarity: 1 }).score).toBe(100); // 40+30+10+20+15+5 = 120
    const none = score({ sex: "MALE" }, { sex: "FEMALE", nameSimilarity: 0, relativeSimilarity: 0, birthDate: "1900-01-01" });
    expect(none.score).toBe(0); // -30 -15 -20
    expect(none.band).toBeNull();
  });

  it("SAME_IDENTIFIER always gives 100, whatever else disagrees", () => {
    const r = score({ sex: "MALE" }, { sex: "FEMALE", nameSimilarity: 0, relativeSimilarity: 0, sameIdentifier: true });
    expect(r).toMatchObject({ score: 100, band: BAND.SAME_IDENTIFIER });
    expect(r.reasons[0]).toBe("same_identifier");
  });

  it("LIKELY needs score >= 70, name points >= 30, a corroborating fact and no hard conflict", () => {
    const base = { score: 70, nameScore: 30, corroborating: true, conflict: false };
    expect(band(base)).toBe(BAND.LIKELY);
    expect(band({ ...base, score: 69 })).toBe(BAND.POSSIBLE);
    expect(band({ ...base, nameScore: 20 })).toBe(BAND.POSSIBLE);
    expect(band({ ...base, corroborating: false })).toBe(BAND.POSSIBLE);
    expect(band({ ...base, conflict: true })).toBe(BAND.POSSIBLE);
    expect(band({ ...base, score: 45, corroborating: false })).toBe(BAND.POSSIBLE);
    expect(band({ ...base, score: 44, corroborating: false })).toBeNull();
    expect(band({ ...base, score: 0, sameIdentifier: true })).toBe(BAND.SAME_IDENTIFIER);
  });

  it("each corroborating fact on its own makes a LIKELY; each hard conflict on its own spoils it", () => {
    // 40 name + 20 close birth + 10 same sex = 70, nothing corroborating: POSSIBLE
    const d = { sex: "FEMALE", birthDate: "1980-03-03", birthDateEstimated: true, mobile: "9876543210", pinCode: "248001" };
    const c = { sex: "FEMALE", birthDate: "1980-09-03", birthDateEstimated: true, nameSimilarity: 1 };
    expect(score(d, c).band).toBe(BAND.POSSIBLE);
    expect(score(d, { ...c, mobile: "9876543210" }).band).toBe(BAND.LIKELY);
    expect(score(d, { ...c, pinCode: "248001" }).band).toBe(BAND.LIKELY);
    expect(score(d, { ...c, relativeSimilarity: 0.8 }).band).toBe(BAND.LIKELY);
    expect(score({ ...d, birthDateEstimated: false }, { ...c, birthDate: d.birthDate, birthDateEstimated: false }).band).toBe(BAND.LIKELY);
    // with a phone in common (corroborating, 90), each conflict alone leaves it POSSIBLE
    const likely = { ...c, mobile: "9876543210" };
    expect(score(d, { ...likely, relativeSimilarity: 0.1 }).band).toBe(BAND.POSSIBLE);
    expect(score({ ...d, sex: "MALE" }, likely).band).toBe(BAND.POSSIBLE);
    expect(score(d, { ...likely, birthDate: "1950-01-01" }).band).not.toBe(BAND.LIKELY);
  });

  it("refuses malformed input rather than scoring it", () => {
    expect(() => scoreCandidate(draft(), cand(), { today: "13/12/2026" })).toThrow(TypeError);
    expect(() => scoreCandidate(draft({ birthDate: "1990-02-30" }), cand(), { today: TODAY })).toThrow(TypeError);
    expect(() => scoreCandidate(draft(), cand({ sex: "UNKNOWN" }), { today: TODAY })).toThrow(TypeError);
    expect(() => scoreCandidate(draft(), cand({ nameSimilarity: "0.9" }), { today: TODAY })).toThrow(TypeError);
    expect(() => scoreCandidate(draft(), cand({ nameSimilarity: Number.NaN }), { today: TODAY })).toThrow(TypeError);
    expect(() => scoreCandidate(draft(), cand({ nameSimilarity: 1.5 }), { today: TODAY })).toThrow(TypeError);
    expect(() => scoreCandidate(draft(), cand({ relativeSimilarity: -0.1 }), { today: TODAY })).toThrow(TypeError);
  });

  it("reason codes are snake_case words, as the decision table's CHECK requires", () => {
    const all = { sex: "FEMALE", birthDate: "1990-05-12", birthDateEstimated: false, mobile: "9876543210", pinCode: "248001" };
    const r = score(all, { ...all, nameSimilarity: 0.7, relativeSimilarity: 0.9, sameIdentifier: true });
    expect(r.reasons).toEqual(["same_identifier", "similar_name", "same_birth_date", "same_sex", "same_mobile", "same_relative", "same_pin"]);
    for (const reason of r.reasons) expect(reason).toMatch(/^[a-z]+(_[a-z]+)*$/);
    expect(SCORER_VERSION).toBe(1);
  });
});

describe("worked examples (§4.4)", () => {
  const F = "FEMALE";
  const M = "MALE";
  const mobile = "9876543210";
  const pin = "248001";
  // Ages are relative to TODAY (2026-12-13).
  const examples = [
    {
      name: "Laxmi/Lakshmi Devi, estimated ages 1 y apart, F, same mobile",
      d: { sex: F, birthDate: "1986-12-13", birthDateEstimated: true, mobile },
      c: { sex: F, birthDate: "1985-12-13", birthDateEstimated: true, mobile, nameSimilarity: 1 },
      score: 90, band: BAND.LIKELY, reasons: ["same_name", "birth_close", "same_sex", "same_mobile"],
    },
    {
      name: "same person, new phone, no relative: nothing corroborates",
      d: { sex: F, birthDate: "1986-12-13", birthDateEstimated: true, mobile },
      c: { sex: F, birthDate: "1985-12-13", birthDateEstimated: true, mobile: "9876500000", nameSimilarity: 1 },
      score: 70, band: BAND.POSSIBLE, reasons: ["same_name", "birth_close", "same_sex"],
    },
    {
      name: "as above, but the same father's name",
      d: { sex: F, birthDate: "1986-12-13", birthDateEstimated: true, mobile },
      c: { sex: F, birthDate: "1985-12-13", birthDateEstimated: true, mobile: "9876500000", nameSimilarity: 1, relativeSimilarity: 1 },
      score: 85, band: BAND.LIKELY, reasons: ["same_name", "birth_close", "same_sex", "same_relative"],
    },
    {
      name: "two different Ramesh Kumars, same age and sex, fathers differ (hard conflict)",
      d: { sex: M, birthDate: "1980-12-13", birthDateEstimated: true },
      c: { sex: M, birthDate: "1980-12-13", birthDateEstimated: true, nameSimilarity: 1, relativeSimilarity: 0.1 },
      score: 55, band: BAND.POSSIBLE, reasons: ["same_name", "birth_close", "same_sex", "different_relative"],
    },
    {
      name: "siblings, s = 0.5, 3 y apart, same sex, phone, father and PIN (name points 20)",
      d: { sex: M, birthDate: "1993-06-01", birthDateEstimated: false, mobile, pinCode: pin },
      c: { sex: M, birthDate: "1990-06-01", birthDateEstimated: false, mobile, pinCode: pin, nameSimilarity: 0.5, relativeSimilarity: 1 },
      score: 80, band: BAND.POSSIBLE, reasons: ["similar_name", "birth_near", "same_sex", "same_mobile", "same_relative", "same_pin"],
    },
    {
      name: "father and son, same name and phone, 62 and 34",
      d: { sex: M, birthDate: "1992-03-10", birthDateEstimated: false, mobile },
      c: { sex: M, birthDate: "1964-03-10", birthDateEstimated: false, mobile, nameSimilarity: 1 },
      score: 50, band: BAND.POSSIBLE, reasons: ["same_name", "birth_far", "same_sex", "same_mobile"],
    },
    {
      name: "twins Rohit and Mohit (s 0.57), same DOB, phone, father and PIN",
      d: { sex: M, birthDate: "2001-08-15", birthDateEstimated: false, mobile, pinCode: pin },
      c: { sex: M, birthDate: "2001-08-15", birthDateEstimated: false, mobile, pinCode: pin, nameSimilarity: 0.57, relativeSimilarity: 1 },
      score: 100, band: BAND.POSSIBLE, reasons: ["similar_name", "same_birth_date", "same_sex", "same_mobile", "same_relative", "same_pin"],
    },
    {
      name: "sex differs, everything else equal",
      d: { sex: F, birthDate: "1975-01-20", birthDateEstimated: false, mobile, pinCode: pin },
      c: { sex: M, birthDate: "1975-01-20", birthDateEstimated: false, mobile, pinCode: pin, nameSimilarity: 1, relativeSimilarity: 1 },
      score: 80, band: BAND.POSSIBLE, reasons: ["same_name", "same_birth_date", "different_sex", "same_mobile", "same_relative", "same_pin"],
    },
    {
      name: "day and month of the DOB swapped, same name and phone",
      d: { sex: F, birthDate: "1988-04-09", birthDateEstimated: false, mobile },
      c: { sex: F, birthDate: "1988-09-04", birthDateEstimated: false, mobile, nameSimilarity: 1 },
      score: 90, band: BAND.LIKELY, reasons: ["same_name", "birth_date_swapped", "same_sex", "same_mobile"],
    },
    {
      name: "known miss: initials only (s 0.37), nothing else in common, is hidden",
      d: { sex: M, birthDate: "1970-02-02", birthDateEstimated: true },
      c: { sex: M, birthDate: "1971-02-02", birthDateEstimated: true, nameSimilarity: 0.37 },
      score: 40, band: null, reasons: ["similar_name", "birth_close", "same_sex"],
    },
  ];

  it.each(examples.map((e) => [e.name, e]))("%s", (_, e) => {
    const r = scoreCandidate(draft(e.d), cand(e.c), { today: TODAY });
    expect(r).toEqual({ score: e.score, band: e.band, nameScore: expect.any(Number), reasons: e.reasons });
  });
});

describe("display order", () => {
  it("SAME_IDENTIFIER, then LIKELY, then POSSIBLE; by score within a band; then by UHID", () => {
    const list = [
      { band: BAND.POSSIBLE, score: 100, uhid: "2" },
      { band: BAND.LIKELY, score: 70, uhid: "9" },
      { band: BAND.POSSIBLE, score: 60, uhid: "1" },
      { band: BAND.SAME_IDENTIFIER, score: 100, uhid: "8" },
      { band: BAND.LIKELY, score: 90, uhid: "7" },
      { band: BAND.LIKELY, score: 90, uhid: "3" },
    ];
    expect(list.sort(compareCandidates).map((c) => `${c.band}:${c.score}:${c.uhid}`)).toEqual([
      "SAME_IDENTIFIER:100:8",
      "LIKELY:90:3",
      "LIKELY:90:7",
      "LIKELY:70:9",
      "POSSIBLE:100:2",
      "POSSIBLE:60:1",
    ]);
  });

  it("shows every SAME_IDENTIFIER and LIKELY candidate however many there are; only POSSIBLE ones are capped", () => {
    expect(MAX_POSSIBLE_CANDIDATES).toBe(10);
    const uhid = (i) => String(i).padStart(11, "1");
    const make = (b, n, score, from) => Array.from({ length: n }, (_, i) => ({ band: b, score, uhid: uhid(from + i) }));
    const likely = make(BAND.LIKELY, 11, 80, 100);
    const possible = make(BAND.POSSIBLE, 12, 95, 200); // higher scores than every LIKELY one
    const same = make(BAND.SAME_IDENTIFIER, 2, 100, 300);
    const shown = candidatesToShow([...possible, ...likely, ...same]);
    expect(shown.map((c) => c.band)).toEqual([...Array(2).fill(BAND.SAME_IDENTIFIER), ...Array(11).fill(BAND.LIKELY), ...Array(10).fill(BAND.POSSIBLE)]);
    expect(shown.slice(13).map((c) => c.uhid)).toEqual(possible.slice(0, 10).map((c) => c.uhid));
    expect(candidatesToShow(possible.slice(0, 3))).toHaveLength(3);
    expect(candidatesToShow([])).toEqual([]);
  });
});
