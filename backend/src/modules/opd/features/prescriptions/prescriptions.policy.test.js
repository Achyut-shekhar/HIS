import { describe, expect, it } from "vitest";
import { checkLines, isAdult, signProblems, toPrescriptionView } from "./prescriptions.policy.js";

// Synthetic values only.
const GEN_A = "00000000-0000-4000-8000-0000000000a1";
const GEN_B = "00000000-0000-4000-8000-0000000000b1";
const items = new Map([
  ["i1", { id: "i1", genericId: GEN_A, name: "Amoxicillin", allergyTerms: ["amoxicillin", "penicillin"] }],
  ["i2", { id: "i2", genericId: GEN_A, name: "Amoxicillin", allergyTerms: ["amoxicillin", "penicillin"] }],
  ["i3", { id: "i3", genericId: GEN_B, name: "Cetirizine", allergyTerms: ["cetirizine"] }],
]);
const rules = new Map([[`${GEN_A}|ORAL|CAPSULE`, { id: "rule-1", minSingle: "1.000", maxSingle: "2.000", maxDaily: "6.000", unit: "CAPSULE" }]]);
const base = { items, rules, allergies: [], earlier: new Map(), adult: true };
const L = (itemId, over = {}) => ({ itemId, dose: 1, doseUnit: "CAPSULE", route: "ORAL", frequency: "TDS", ...over });

describe("isAdult", () => {
  it("is true from the 18th birthday, false before, false without a date", () => {
    expect(isAdult("2008-12-16", "2026-12-16")).toBe(true);
    expect(isAdult("2008-12-17", "2026-12-16")).toBe(false);
    expect(isAdult(null, "2026-12-16")).toBe(false);
  });
});

describe("checkLines", () => {
  it("names the rule used, numbers not text, and the allergy substances", () => {
    const [c] = checkLines({ ...base, lines: [L("i1")], allergies: [{ substance: "Penicillin" }] });
    expect(c).toEqual({
      index: 0,
      allergy: { match: true, substances: ["Penicillin"] },
      dose: { result: "IN_RANGE", rule: { minSingle: 1, maxSingle: 2, maxDaily: 6, unit: "CAPSULE" }, dailyDose: 3 },
      duplicate: null,
      ruleId: "rule-1",
    });
  });
  it("gives NO_RULE and no rule id without a rule, and for a child even with one", () => {
    expect(checkLines({ ...base, lines: [L("i3", { doseUnit: "TABLET" })] })[0]).toMatchObject({ dose: { result: "NO_RULE", rule: null }, ruleId: null });
    expect(checkLines({ ...base, adult: false, lines: [L("i1")] })[0]).toMatchObject({ dose: { result: "NO_RULE", rule: null }, ruleId: null });
  });
  it("marks both lines of one generic, and one against an earlier prescription", () => {
    const two = checkLines({ ...base, lines: [L("i1"), L("i2")] });
    expect(two.map((c) => c.duplicate)).toEqual([{ generic: "Amoxicillin", where: "THIS_PRESCRIPTION" }, { generic: "Amoxicillin", where: "THIS_PRESCRIPTION" }]);
    const earlier = checkLines({ ...base, earlier: new Map([[GEN_B, "Cetirizine"]]), lines: [L("i1"), L("i3")] });
    expect(earlier.map((c) => c.duplicate)).toEqual([null, { generic: "Cetirizine", where: "EARLIER_PRESCRIPTION" }]);
  });
});

describe("signProblems", () => {
  it("lists the lines still needing a reason or free of a duplicate", () => {
    const lines = [L("i1"), L("i3")];
    const checks = checkLines({ ...base, lines: [L("i1", { dose: 3 }), L("i3")], allergies: [{ substance: "Penicillin" }] });
    expect(signProblems(checks, lines)).toEqual([{ index: 0, problems: ["allergy_reason_required", "dose_reason_required"] }]);
    const reasoned = [L("i1", { allergyOverrideReason: "x", doseOverrideReason: "y" }), L("i3")];
    expect(signProblems(checks, reasoned)).toEqual([]);
  });
});

describe("toPrescriptionView", () => {
  it("shows doses as numbers and times as ISO text", () => {
    const at = new Date("2026-12-16T05:00:00Z");
    const v = toPrescriptionView(
      { id: "p", version: 0, status: "SIGNED", signedAt: at, cancelledAt: null, cancelReason: null, doctorName: "Dr X" },
      [{ code: "C", genericName: "G", strength: "5 mg", form: "TABLET", dose: "1.500", doseUnit: "TABLET", route: "ORAL", frequency: "OD", durationDays: 2, instructions: null, allergyCheck: "NONE", allergyOverrideReason: null, doseCheck: "NO_RULE", doseOverrideReason: null }],
    );
    expect(v.signedAt).toBe("2026-12-16T05:00:00.000Z");
    expect(v.lines[0].dose).toBe(1.5);
  });
});
