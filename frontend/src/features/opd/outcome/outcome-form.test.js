import { describe, expect, it } from "vitest";
import { checkOutcomeForm, EMPTY_OUTCOME_FORM, formFromOutcome, outcomeDirty, principalDiagnosis, serverOutcomeErrors, withDepartment, withKind } from "./outcome-form.js";
import { outcomeLine } from "./outcome-words.js";

const CTX = { version: 0, serviceDate: "2026-12-16", visitDepartmentId: "dep-own" };
const form = (over) => ({ ...EMPTY_OUTCOME_FORM, ...over });

describe("checkOutcomeForm", () => {
  it("needs a choice first", () => {
    expect(checkOutcomeForm(form(), CTX).errors.kind).toBeTruthy();
  });
  it("No follow-up needed sends the kind and the version only", () => {
    expect(checkOutcomeForm(form({ kind: "NONE" }), { ...CTX, version: 3 }).body).toEqual({ version: 3, kind: "NONE" });
  });
  it("a follow-up date must be after the visit and at most 365 days ahead", () => {
    const check = (followUpDate) => checkOutcomeForm(form({ kind: "FOLLOW_UP", followUpDate }), CTX);
    expect(check("").errors.followUpDate).toBeTruthy();
    expect(check("2026-12-16").errors.followUpDate).toMatch(/after the visit date/);
    expect(check("2027-12-17").errors.followUpDate).toMatch(/365 days/);
    expect(check("2027-12-16").body).toEqual({ version: 0, kind: "FOLLOW_UP", followUpDate: "2027-12-16" });
    expect(check("2026-12-23").body.followUpDate).toBe("2026-12-23");
  });
  it("a referral needs another department and a reason; the doctor is optional", () => {
    const base = { kind: "REFERRAL", departmentId: "dep-x", reason: "  Chest pain  " };
    expect(checkOutcomeForm(form({ ...base, departmentId: "dep-own" }), CTX).errors.departmentId).toMatch(/another department/);
    expect(checkOutcomeForm(form({ ...base, reason: " " }), CTX).errors.reason).toBeTruthy();
    expect(checkOutcomeForm(form(base), CTX).body.referral).toEqual({ departmentId: "dep-x", reason: "Chest pain" });
    expect(checkOutcomeForm(form({ ...base, doctorStaffId: "doc-1" }), CTX).body.referral.doctorStaffId).toBe("doc-1");
  });
  it("an admission needs department, consultant, ward type, urgency and a diagnosis (code or text)", () => {
    const base = { kind: "ADMISSION", departmentId: "d", consultantStaffId: "c", wardType: "ICU", urgency: "URGENT", diagnosisCode: "J06.9" };
    expect(checkOutcomeForm(form({ kind: "ADMISSION" }), CTX).errors).toMatchObject({ departmentId: expect.any(String), consultantStaffId: expect.any(String), wardType: expect.any(String), diagnosis: expect.any(String) });
    expect(checkOutcomeForm(form(base), CTX).body.admission).toEqual({ departmentId: "d", consultantStaffId: "c", wardType: "ICU", urgency: "URGENT", diagnosisCode: "J06.9" });
    expect(checkOutcomeForm(form({ ...base, diagnosisCode: "", diagnosisText: " sepsis " }), CTX).body.admission.diagnosisText).toBe("sepsis");
  });
  it("sends a trimmed note when there is one", () => {
    expect(checkOutcomeForm(form({ kind: "NONE", note: " ok " }), CTX).body.note).toBe("ok");
  });
});

describe("form state", () => {
  it("choosing another kind clears what belonged to the old one, and a department change clears the doctor", () => {
    const f = withKind(form({ kind: "REFERRAL", departmentId: "d", reason: "x", note: "keep" }), "FOLLOW_UP");
    expect(f).toMatchObject({ kind: "FOLLOW_UP", departmentId: "", reason: "", note: "keep" });
    expect(withDepartment(form({ departmentId: "a", doctorStaffId: "b", consultantStaffId: "c" }), "z")).toMatchObject({ departmentId: "z", doctorStaffId: "", consultantStaffId: "" });
  });
  it("fills the form from a saved outcome and knows when it changed", () => {
    const outcome = { kind: "FOLLOW_UP", version: 2, followUpDate: "2026-12-23" };
    const f = formFromOutcome(outcome);
    expect(f).toMatchObject({ kind: "FOLLOW_UP", followUpDate: "2026-12-23" });
    expect(outcomeDirty(f, outcome)).toBe(false);
    expect(outcomeDirty({ ...f, followUpDate: "2026-12-24" }, outcome)).toBe(true);
  });
  it("finds the note's principal diagnosis", () => {
    expect(principalDiagnosis({ draft: { diagnoses: [{ code: "A", isPrincipal: false }, { code: "J06.9", title: "T", isPrincipal: true }] } })).toEqual({ code: "J06.9", title: "T" });
    expect(principalDiagnosis(null)).toBeNull();
  });
  it("maps the server's field errors", () => {
    expect(serverOutcomeErrors([{ field: "followUpDate", message: "late" }, { field: "admission.consultantStaffId", message: "no" }, { field: "zzz", message: "x" }])).toEqual({ followUpDate: "late", consultantStaffId: "no" });
  });
});

describe("outcomeLine", () => {
  it("says each outcome in words, using only what was sent", () => {
    expect(outcomeLine(null)).toBe("No outcome recorded yet");
    expect(outcomeLine({ kind: "NONE" })).toBe("No follow-up needed");
    expect(outcomeLine({ kind: "FOLLOW_UP", followUpDate: "2026-12-23" })).toBe("Follow-up on 23 Dec 2026");
    expect(outcomeLine({ kind: "REFERRAL", referral: { department: { name: "Cardiology" }, doctor: null } })).toBe("Referred to Cardiology");
    expect(outcomeLine({ kind: "REFERRAL", referral: { department: { name: "Cardiology" }, doctor: { fullName: "Dr X" } } })).toBe("Referred to Cardiology (Dr X)");
  });
});
