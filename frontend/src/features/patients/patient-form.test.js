import { describe, expect, it } from "vitest";
import { patientFields, registerPatientRequest, updatePatientRequest } from "@his/shared/contracts/patients";
import {
  conflictRows,
  editChanges,
  editedChangeFields,
  EMPTY_FORM,
  firstErrorField,
  formFieldFor,
  formFromDraft,
  formFromPatient,
  isBlankForm,
  mapErrors,
  patientChanges,
  readPatientForm,
  rebaseForm,
  sameAsSaved,
} from "./patient-form.js";

const TODAY = "2026-12-13";
const filled = {
  ...EMPTY_FORM,
  fullName: "  Qwerty   Asdfgh ",
  sex: "FEMALE",
  birthText: "34",
  mobile: "+91 98765 43210",
  relation: "HUSBAND",
  relativeName: "Zxcvbn Poiuyt",
  relativePhone: "+91 98765 11111",
  email: "  Patient@Example.COM  ",
  pinCode: "248001",
  cityOrVillage: "Dehradun",
  legacyMrn: "opd 42",
};

const stored = {
  id: "11111111-1111-4111-8111-111111111111",
  uhid: "48219937010",
  status: "ACTIVE",
  mergedInto: null,
  fullName: "Qwerty Asdfgh",
  sex: "FEMALE",
  birthDate: "1992-12-13",
  birthDateEstimated: true,
  relative: { relation: "HUSBAND", name: "Zxcvbn Poiuyt" },
  mobileLast4: "3210",
  mobile: "9876543210",
  relativePhone: null,
  email: null,
  cityOrVillage: "Dehradun",
  pinCode: "248001",
  addressLine: null,
  identifiers: [],
  version: 3,
  registeredAt: "2026-12-13T05:00:00.000Z",
  registeredBy: { displayName: "Clerk" },
};

describe("readPatientForm", () => {
  it("reads a filled form into what POST /patients takes, normalised", () => {
    const { patient, errors } = readPatientForm(filled, TODAY);
    expect(errors).toEqual({});
    expect(patient).toMatchObject({
      fullName: "Qwerty Asdfgh",
      birth: { kind: "AGE", years: 34, months: 0, days: 0 },
      mobile: "9876543210",
      noMobile: false,
      relative: { relation: "HUSBAND", name: "Zxcvbn Poiuyt" },
      relativePhone: "9876511111",
      email: "patient@example.com",
      addressLine: null,
      legacyMrn: "OPD42",
    });
    expect(registerPatientRequest.safeParse({ patient }).success).toBe(true);
  });

  it("puts each problem on its field: the age reader, the contract, then the rules", () => {
    expect(readPatientForm(EMPTY_FORM, TODAY).errors).toMatchObject({
      fullName: expect.any(String),
      sex: "Choose the sex",
      birthText: "Enter the age or the date of birth",
      mobile: "Enter a mobile number or tick 'No mobile'",
    });
    expect(readPatientForm({ ...filled, birthText: "31/02/1990" }, TODAY).errors).toEqual({ birthText: expect.stringMatching(/does not exist/) });
    expect(readPatientForm({ ...filled, relation: "" }, TODAY).errors).toEqual({ relation: "Choose the relation" });
    expect(readPatientForm({ ...filled, relativeName: "" }, TODAY).errors).toEqual({ relativeName: expect.any(String) });
    expect(readPatientForm({ ...filled, fullName: "Mr. Ramesh" }, TODAY).errors.fullName).toMatch(/titles/);
    // A rule that needs today: a child needs a parent or guardian.
    expect(readPatientForm({ ...filled, birthText: "10" }, TODAY).errors).toEqual({ relation: "A child needs a parent or guardian" });
    expect(readPatientForm({ ...filled, birthText: "10", relation: "MOTHER" }, TODAY).errors).toEqual({});
  });

  it("says the contract's own words for 'a mobile or No mobile', even while other fields are wrong", () => {
    const contract = patientFields.safeParse({ fullName: "Qwerty Asdfgh", sex: "FEMALE", birth: { kind: "AGE", years: 30 } });
    expect(contract.error.issues.map((i) => i.path.join("."))).toEqual(["mobile"]);
    expect(readPatientForm(EMPTY_FORM, TODAY).errors.mobile).toBe(contract.error.issues[0].message);
    expect(readPatientForm({ ...filled, mobile: "" }, TODAY).errors).toEqual({ mobile: contract.error.issues[0].message });
  });

  it("No mobile ignores a typed number; edit leaves the old hospital number out", () => {
    expect(readPatientForm({ ...filled, mobile: "12", noMobile: true }, TODAY).patient).toMatchObject({ mobile: null, noMobile: true });
    expect(readPatientForm({ ...filled, legacyMrn: "!!" }, TODAY, { withLegacyMrn: false }).patient.legacyMrn).toBeNull();
  });
});

describe("error paths and drafts", () => {
  it.each([
    ["patient.fullName", "fullName"],
    ["patient.birth.date", "birthText"],
    ["birth", "birthText"],
    ["changes.birth", "birthText"],
    ["patient.relative", "relation"],
    ["patient.relative.relation", "relation"],
    ["changes.relative.name", "relativeName"],
    ["patient.noMobile", "noMobile"],
    ["note", "note"],
    ["duplicateReview.decisions", null],
    ["changes", null],
  ])("%s is shown on %s", (path, field) => {
    expect(formFieldFor(path)).toBe(field);
  });

  it("mapErrors keeps the first message per field, and the rest as messages", () => {
    const { fields, other } = mapErrors([
      { field: "patient.relative", message: "A child needs a parent or guardian" },
      { field: "patient.relative.relation", message: "second" },
      { path: ["changes"], message: "Change at least one field" },
    ]);
    expect(fields).toEqual({ relation: "A child needs a parent or guardian" });
    expect(other).toEqual(["Change at least one field"]);
    expect(firstErrorField({ pinCode: "x", sex: "y" })).toBe("sex");
  });

  it("a draft keeps only known fields and values", () => {
    expect(formFromDraft({ fullName: "kavita m", birthText: "34", sex: "FEMALE", evil: "<x>", relation: "UNCLE" })).toEqual({
      ...EMPTY_FORM,
      fullName: "kavita m",
      birthText: "34",
      sex: "FEMALE",
    });
    expect(formFromDraft(null)).toEqual(EMPTY_FORM);
    expect(formFromDraft({ sex: "MAN", noMobile: "yes" })).toEqual(EMPTY_FORM);
    expect(isBlankForm(EMPTY_FORM)).toBe(true);
    expect(isBlankForm({ ...EMPTY_FORM, pinCode: " 2" })).toBe(false);
  });
});

describe("edits", () => {
  it("an untouched form sends no change, even for an estimated birth", () => {
    const values = formFromPatient(stored);
    expect(values.birthText).toBe("13/12/1992");
    const { patient } = readPatientForm(values, TODAY, { withLegacyMrn: false });
    expect(patientChanges(patient, stored, { birthWasTouched: false })).toEqual({});
  });

  it("sends only what changed, in the PATCH contract's shape", () => {
    const values = { ...formFromPatient(stored), fullName: "Qwerty Asdfg", noMobile: true, relation: "", relativeName: "", addressLine: "12 Gali" };
    const { patient } = readPatientForm(values, TODAY, { withLegacyMrn: false });
    const changes = patientChanges(patient, stored, { birthWasTouched: false });
    expect(changes).toEqual({ fullName: "Qwerty Asdfg", mobile: null, relative: null, addressLine: "12 Gali" });
    expect(updatePatientRequest.safeParse({ version: 3, reason: "SPELLING_CORRECTION", changes }).success).toBe(true);
  });

  it("sends the birth when the field now means something else", () => {
    const read = (birthText) => readPatientForm({ ...formFromPatient(stored), birthText }, TODAY, { withLegacyMrn: false }).patient;
    // The same date typed exactly: estimated -> exact is a change.
    expect(patientChanges(read("13-12-1992"), stored, { birthWasTouched: true })).toEqual({ birth: { kind: "DATE", date: "1992-12-13" } });
    expect(patientChanges(read("35"), stored, { birthWasTouched: true })).toEqual({ birth: { kind: "AGE", years: 35, months: 0, days: 0 } });
    const exact = { ...stored, birthDateEstimated: false };
    expect(patientChanges(read("13.12.1992"), exact, { birthWasTouched: true })).toEqual({});
  });

  it("after a 409, says Saved only when the record holds every change", () => {
    const changes = { fullName: "Qwerty Asdfg", mobile: null, birth: { kind: "DATE", date: "1990-05-12" } };
    const fresh = { ...stored, fullName: "Qwerty Asdfg", mobile: null, birthDate: "1990-05-12", birthDateEstimated: false };
    expect(sameAsSaved(changes, fresh, TODAY)).toBe(true);
    expect(sameAsSaved(changes, { ...fresh, mobile: "9876543210" }, TODAY)).toBe(false);
    expect(sameAsSaved(changes, { ...fresh, birthDateEstimated: true }, TODAY)).toBe(false);
    expect(sameAsSaved({ birth: { kind: "AGE", years: 34, months: 0, days: 0 } }, stored, TODAY)).toBe(true);
    expect(sameAsSaved({ relative: null }, stored, TODAY)).toBe(false);
  });

  it("counts as changed only the fields this user changed; spaces alone are no change", () => {
    const values = { ...formFromPatient(stored), fullName: "  Qwerty   Asdfgh ", noMobile: true, relativeName: "Zxcvbn Poiuyz" };
    expect(editedChangeFields(values, stored)).toEqual(["mobile", "relative"]);
    expect(editedChangeFields(formFromPatient(stored), stored)).toEqual([]);
  });

  it("sends only the fields this user changed, not a stored value the contract would only re-space", () => {
    // The database allows a doubled inner space in an address (an import could store one);
    // the contract collapses it, so the parsed form differs from the record without any edit.
    const spaced = { ...stored, addressLine: "12  Gali" };
    const values = { ...formFromPatient(spaced), mobile: "9876500000" };
    const { patient } = readPatientForm(values, TODAY, { withLegacyMrn: false });
    expect(patientChanges(patient, spaced, { birthWasTouched: false })).toEqual({ mobile: "9876500000", addressLine: "12 Gali" });
    expect(editChanges(values, patient, spaced)).toEqual({ mobile: "9876500000" });
  });

  it("after a 409, rebases the form: fresh values, with only this user's changes on top", () => {
    const fresh = { ...stored, addressLine: "7 Other Lane", fullName: "Qwerty Asdfghi", relative: { relation: "FATHER", name: "Zxcvbn Poiuyt" }, version: 4 };
    const values = { ...formFromPatient(stored), mobile: "9876500000", fullName: "Qwerty Asdfgj", relativeName: "Zxcvbn Poiuyz" };
    const next = rebaseForm(values, stored, fresh);
    expect(next).toEqual({
      ...formFromPatient(fresh),
      mobile: "9876500000", // mine
      fullName: "Qwerty Asdfgj", // mine (they changed it too)
      relativeName: "Zxcvbn Poiuyz", // mine; the relation is theirs
    });
    expect(next.addressLine).toBe("7 Other Lane");
    expect(next.relation).toBe("FATHER");
    // Saving now sends only this user's changes, on the fresh record.
    const { patient } = readPatientForm(next, TODAY, { withLegacyMrn: false });
    expect(editChanges(next, patient, fresh)).toEqual({
      fullName: "Qwerty Asdfgj",
      mobile: "9876500000",
      relative: { relation: "FATHER", name: "Zxcvbn Poiuyz" },
    });
    // The compare lists the fields both changed, theirs beside yours: not the mobile (only mine), not the address (only theirs).
    expect(conflictRows(next, stored, fresh, TODAY)).toEqual([
      { label: "Full name", theirs: "Qwerty Asdfghi", yours: "Qwerty Asdfgj" },
      { label: "Relative", theirs: "D/o Zxcvbn Poiuyt", yours: "D/o Zxcvbn Poiuyz" },
    ]);
    // A field set back to the saved value is no longer a conflict.
    expect(conflictRows({ ...next, fullName: fresh.fullName }, stored, fresh, TODAY).map((r) => r.label)).toEqual(["Relative"]);
  });
});
