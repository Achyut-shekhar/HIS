// The edit policy on its own (pure): applying changes, what counts as a
// change, and which records can be edited.
import { describe, expect, it } from "vitest";
import { applyChanges, changedFields, EDITABLE_COLUMNS, editable, ruleSubject } from "./demographics.policy.js";

const stored = Object.freeze({
  id: "00000000-0000-4000-8000-000000000001",
  status: "ACTIVE",
  version: 3,
  registeredOn: "2026-01-10",
  fullName: "Qwerty Asdfgh",
  sex: "FEMALE",
  birthDate: "1990-05-01",
  birthDateEstimated: false,
  mobile: "6123456789",
  relativeRelation: "FATHER",
  relativeName: "Zxcvbn Asdfgh",
  relativePhone: "9876543210",
  email: "patient@example.com",
  addressLine: "House 4",
  cityOrVillage: "Dehradun",
  pinCode: "248001",
});
const TODAY = "2026-06-30";

describe("applyChanges", () => {
  it("leaves absent keys as stored, and keeps only the editable columns", () => {
    const next = applyChanges(stored, { fullName: "Qwerty Asdfghj" }, TODAY);
    expect(next).toEqual({ ...pickEditable(stored), fullName: "Qwerty Asdfghj" });
    expect(Object.isFrozen(next)).toBe(true);
    expect("status" in next || "version" in next || "id" in next).toBe(false);
  });

  it("null clears mobile, address, city, PIN, email and the relative (all columns when cleared)", () => {
    const next = applyChanges(stored, { mobile: null, relativePhone: null, email: null, addressLine: null, cityOrVillage: null, pinCode: null, relative: null }, TODAY);
    expect(next).toMatchObject({ mobile: null, relativePhone: null, email: null, addressLine: null, cityOrVillage: null, pinCode: null, relativeRelation: null, relativeName: null });
  });

  it("an age becomes an estimated date counted back from today; a date is exact", () => {
    expect(applyChanges(stored, { birth: { kind: "AGE", years: 34, months: 0, days: 0 } }, TODAY)).toMatchObject({
      birthDate: "1992-06-30",
      birthDateEstimated: true,
    });
    const estimated = { ...stored, birthDateEstimated: true };
    expect(applyChanges(estimated, { birth: { kind: "DATE", date: "1990-05-01" } }, TODAY)).toMatchObject({
      birthDate: "1990-05-01",
      birthDateEstimated: false,
    });
  });

  it("a new relative replaces both columns", () => {
    expect(applyChanges(stored, { relative: { relation: "HUSBAND", name: "Poiuyt Lkjhgf" } }, TODAY)).toMatchObject({
      relativeRelation: "HUSBAND",
      relativeName: "Poiuyt Lkjhgf",
    });
  });
});

describe("changedFields", () => {
  it("lists only the columns whose value changes, with their old values and the new data", () => {
    const next = applyChanges(stored, { fullName: stored.fullName, sex: "MALE", mobile: null, birth: { kind: "DATE", date: "1990-05-02" } }, TODAY);
    expect(changedFields(stored, next)).toEqual({
      changedFields: ["sex", "birth_date", "mobile"],
      previous: { sex: "FEMALE", birth_date: "1990-05-01", mobile: "6123456789" },
      data: { sex: "MALE", birthDate: "1990-05-02", mobile: null },
    });
  });

  it("is empty when the edit only repeats what is stored", () => {
    const next = applyChanges(stored, { fullName: stored.fullName, pinCode: stored.pinCode, birth: { kind: "DATE", date: stored.birthDate } }, TODAY);
    expect(changedFields(stored, next)).toEqual({ changedFields: [], previous: {}, data: {} });
  });

  it("a change of case or of the estimated flag alone is a change", () => {
    expect(changedFields(stored, applyChanges(stored, { fullName: "QWERTY Asdfgh" }, TODAY)).changedFields).toEqual(["full_name"]);
    const estimated = { ...stored, birthDateEstimated: true };
    expect(changedFields(estimated, applyChanges(estimated, { birth: { kind: "DATE", date: stored.birthDate } }, TODAY)).changedFields).toEqual([
      "birth_date_estimated",
    ]);
  });

  it("names columns in snake_case, as the revision CHECK requires", () => {
    for (const { column } of EDITABLE_COLUMNS) expect(column).toMatch(/^[a-z]+(_[a-z]+)*$/);
  });
});

describe("ruleSubject", () => {
  it("passes the birth as sent, or the stored date; the relative as it will be", () => {
    const age = { kind: "AGE", years: 10, months: 0, days: 0 };
    expect(ruleSubject(applyChanges(stored, { birth: age }, TODAY), { birth: age })).toEqual({
      birth: age,
      relative: { relation: "FATHER", name: "Zxcvbn Asdfgh" },
    });
    expect(ruleSubject(applyChanges(stored, { relative: null }, TODAY), { relative: null })).toEqual({
      birth: { kind: "DATE", date: "1990-05-01" },
      relative: null,
    });
  });
});

describe("editable", () => {
  it("only an ACTIVE record can be edited", () => {
    expect(editable(stored)).toBe(true);
    expect(editable({ ...stored, status: "MERGED" })).toBe(false);
    expect(editable(null)).toBe(false);
    expect(editable({})).toBe(false);
  });
});

function pickEditable(p) {
  return Object.fromEntries(EDITABLE_COLUMNS.map(({ key }) => [key, p[key]]));
}
