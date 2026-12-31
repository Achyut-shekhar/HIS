import { describe, expect, it } from "vitest";
import {
  addLine,
  checkBody,
  doseCheckWords,
  drugTitle,
  lineErrors,
  lineSentence,
  newLine,
  patchLine,
  signBody,
  signingNeeds,
} from "./prescription-form.js";

const PARA = { id: "i1", code: "P1", name: "Paracetamol", genericName: "Paracetamol", strength: "500 mg", form: "TABLET", doseUnit: "TABLET", defaultRoute: "ORAL" };

describe("prescription form", () => {
  it("builds the title and the sentence in plain words", () => {
    expect(drugTitle(PARA)).toBe("Paracetamol 500 mg tablet");
    expect(drugTitle({ ...PARA, name: "Paracetamol 500 mg tablet" })).toBe("Paracetamol 500 mg tablet");
    const line = { ...newLine(PARA), frequency: "TDS", durationDays: "3" };
    expect(lineSentence(line)).toBe("Paracetamol 500 mg tablet: 1 tablet by mouth three times a day for 3 days");
    expect(lineSentence({ ...line, dose: "2", frequency: "STAT" })).toBe("Paracetamol 500 mg tablet: 2 tablets by mouth once, immediately");
    expect(lineSentence({ ...line, doseUnit: "MG", dose: "500", frequency: "SOS", durationDays: "1" })).toBe("Paracetamol 500 mg tablet: 500 mg by mouth when needed for 1 day");
  });

  it("defaults the unit and route from the item and refuses a bad dose or days", () => {
    const line = newLine(PARA);
    expect(line).toMatchObject({ doseUnit: "TABLET", route: "ORAL", dose: "1" });
    expect(lineErrors(line)).toEqual({ durationDays: "Enter 1 to 90 days" });
    expect(lineErrors({ ...line, dose: "0", durationDays: "91" })).toMatchObject({ dose: "Enter a dose above 0 (up to 3 decimal places)", durationDays: "Enter 1 to 90 days" });
    expect(lineErrors({ ...line, durationDays: "3" })).toEqual({});
  });

  it("sends no reasons to Check, and only the needed reasons when signing", () => {
    const lines = [{ ...newLine(PARA), durationDays: "3", allergyReason: "tolerated before", doseReason: "x y z" }];
    expect(checkBody(lines).lines[0]).toEqual({ itemId: "i1", dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "OD", durationDays: 3 });
    const ok = [{ allergy: { match: false }, dose: { result: "IN_RANGE" }, duplicate: null }];
    expect(signBody(lines, ok).lines[0]).not.toHaveProperty("allergyOverrideReason");
    const warn = [{ allergy: { match: true, substances: ["Penicillin"] }, dose: { result: "OUT_OF_RANGE" }, duplicate: null }];
    expect(signBody(lines, warn).lines[0]).toMatchObject({ allergyOverrideReason: "tolerated before", doseOverrideReason: "x y z" });
  });

  it("says what stops signing", () => {
    const lines = [{ ...newLine(PARA), durationDays: "3" }];
    expect(signingNeeds(lines, null)[0]).toMatch(/Select Check/);
    const warn = [{ allergy: { match: true, substances: ["Penicillin"] }, dose: { result: "NO_RULE" }, duplicate: null }];
    expect(signingNeeds(lines, warn)[0]).toMatch(/reason for prescribing/);
    expect(signingNeeds(patchLine(lines, lines[0].key, { allergyReason: "tolerated before" }), warn)).toEqual([]);
    const dup = [{ allergy: { match: false }, dose: { result: "NO_RULE" }, duplicate: { generic: "Paracetamol", where: "THIS_PRESCRIPTION" } }];
    expect(signingNeeds(lines, dup)[0]).toMatch(/duplicate/);
  });

  it("reads a dose result in words, never calling no rule safe", () => {
    const rule = { minSingle: 500, maxSingle: 1000, maxDaily: 4000, unit: "MG" };
    expect(doseCheckWords({ dose: { result: "OUT_OF_RANGE", rule, dailyDose: 1500 } }, { dose: "1500" })).toBe("Dose above the range (max 1000 mg)");
    expect(doseCheckWords({ dose: { result: "OUT_OF_RANGE", rule, dailyDose: 100 } }, { dose: "100" })).toBe("Dose below the range (min 500 mg)");
    expect(doseCheckWords({ dose: { result: "OUT_OF_RANGE", rule, dailyDose: 5000 } }, { dose: "1000" })).toBe("Daily dose above the range (max 4000 mg a day)");
    expect(doseCheckWords({ dose: { result: "NO_RULE", rule: null } }, { dose: "1" })).toBe("No dose rule");
    expect(addLine(Array.from({ length: 20 }, () => newLine(PARA)), PARA)).toHaveLength(20);
  });
});
