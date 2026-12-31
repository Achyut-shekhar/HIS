import { describe, expect, it } from "vitest";
import { amendBody, emptySections, formFromDraft, isDirty, releaseProblems, saveBody } from "./report-form.js";

const draft = { technique: "Axial CT", findings: "No mass.", impression: "Normal.", critical: false };

describe("report form", () => {
  it("starts from the draft", () => expect(formFromDraft(draft)).toEqual({ ...draft, reason: "" }));
  it("is not dirty until a section changes (line endings and edges ignored)", () => {
    expect(isDirty(draft, formFromDraft(draft))).toBe(false);
    expect(isDirty({ ...draft, findings: "a\nb" }, { ...formFromDraft(draft), findings: " a\r\nb " })).toBe(false);
    expect(isDirty(draft, { ...formFromDraft(draft), impression: "Abnormal." })).toBe(true);
    expect(isDirty(draft, { ...formFromDraft(draft), critical: true })).toBe(true);
  });
  it("release needs all three sections", () => {
    expect(emptySections({ technique: " ", findings: "x", impression: "" })).toEqual(["impression", "technique"]);
    expect(Object.keys(releaseProblems({ technique: "", findings: "", impression: "" })).sort()).toEqual(["findings", "impression", "technique"]);
    expect(releaseProblems(formFromDraft(draft))).toEqual({});
  });
  it("amend also needs a reason", () => {
    expect(releaseProblems(formFromDraft(draft), { amending: true }).reason).toMatch(/at least 5/);
    expect(releaseProblems({ ...formFromDraft(draft), reason: "Laterality corrected" }, { amending: true })).toEqual({});
  });
  it("requests carry only the allowed fields", () => {
    expect(saveBody(3, { ...formFromDraft(draft), reason: "ignored" })).toEqual({ version: 3, ...draft });
    expect(amendBody(3, { ...formFromDraft(draft), reason: "  Laterality   corrected " })).toEqual({ version: 3, ...draft, reason: "Laterality corrected" });
  });
});

describe("pasted text", () => {
  it("a tab becomes a space in what is sent (the database refuses a tab)", () => {
    const body = saveBody(2, { technique: "Axial", findings: "Liver:\tnormal.", impression: " ok ", critical: false });
    expect(body.findings).toBe("Liver: normal.");
    expect(body.impression).toBe("ok");
  });
});
