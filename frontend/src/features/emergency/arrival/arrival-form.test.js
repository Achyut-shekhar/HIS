import { describe, expect, it } from "vitest";
import { registerCaseRequest } from "@his/shared/contracts/emergency";
import { checkArrival, EMPTY_ARRIVAL, serverArrivalErrors } from "./arrival-form.js";

const TODAY = "2026-12-17";
const PATIENT = { id: "5b7a1c2e-4d3f-4a6b-8c9d-0e1f2a3b4c5d", uhid: "10000000001", fullName: "Ramesh Negi" };
const make = (over) => ({ ...EMPTY_ARRIVAL, arrivalMode: "AMBULANCE", ...over });

describe("checkArrival", () => {
  it("a known patient: sends the patient's id and the arrival mode, cash by default", () => {
    const { body } = checkArrival(make({ kind: "EXISTING", patient: PATIENT, chiefComplaint: "  chest pain  " }), TODAY);
    expect(body).toEqual({ patient: { kind: "EXISTING", patientId: PATIENT.id }, arrivalMode: "AMBULANCE", broughtBy: null, chiefComplaint: "chest pain", payer: { kind: "CASH" } });
    expect(registerCaseRequest.safeParse(body).success).toBe(true);
  });

  it("asks for the patient to be chosen", () => {
    expect(checkArrival(make({ kind: "EXISTING" }), TODAY).errors).toEqual({ patient: "Search for the patient and choose them" });
  });

  it("a new patient: name, age typed as years, sex, an optional mobile", () => {
    const { body } = checkArrival(make({ kind: "NEW", fullName: "Sunita Devi", sex: "FEMALE", birthText: "34", mobile: "9876543210", broughtByName: "Mohan Devi", broughtByRelation: "Husband" }), TODAY);
    expect(body.patient).toMatchObject({ kind: "NEW", fullName: "Sunita Devi", sex: "FEMALE", mobile: "9876543210", birth: { kind: "AGE", years: 34 } });
    expect(body.broughtBy).toEqual({ name: "Mohan Devi", phone: null, relation: "Husband" });
  });

  it("a new patient needs no mobile", () => {
    const { body, errors } = checkArrival(make({ kind: "NEW", fullName: "Sunita Devi", sex: "FEMALE", birthText: "34" }), TODAY);
    expect(errors).toBeUndefined();
    expect(body.patient.mobile).toBeNull();
  });

  it("says what is missing on a new patient", () => {
    const { errors } = checkArrival(make({ kind: "NEW" }), TODAY);
    expect(Object.keys(errors)).toEqual(expect.arrayContaining(["fullName", "sex", "birthText"]));
  });

  it("an unknown patient: only sex and an estimated age, never a name", () => {
    const { body } = checkArrival(make({ kind: "UNKNOWN", unknownSex: "MALE", unknownAge: "35", arrivalMode: "POLICE" }), TODAY);
    expect(body.patient).toEqual({ kind: "UNKNOWN", sex: "MALE", ageYears: 35 });
    expect(JSON.stringify(body)).not.toMatch(/fullName/);
  });

  it("refuses an unknown patient without sex or with a bad age", () => {
    expect(checkArrival(make({ kind: "UNKNOWN", unknownAge: "35" }), TODAY).errors.unknownSex).toBeTruthy();
    expect(checkArrival(make({ kind: "UNKNOWN", unknownSex: "MALE", unknownAge: "130" }), TODAY).errors.unknownAge).toMatch(/0 to 120/);
    expect(checkArrival(make({ kind: "UNKNOWN", unknownSex: "MALE", unknownAge: "" }), TODAY).errors.unknownAge).toBeTruthy();
  });

  it("needs the arrival mode", () => {
    expect(checkArrival({ ...EMPTY_ARRIVAL, kind: "UNKNOWN", unknownSex: "MALE", unknownAge: "40" }, TODAY).errors.arrivalMode).toBeTruthy();
  });

  it("a panel needs its name and reference", () => {
    const base = make({ kind: "UNKNOWN", unknownSex: "MALE", unknownAge: "40", payerKind: "PANEL" });
    expect(checkArrival(base, TODAY).errors.priceListId).toBeTruthy();
    const ok = checkArrival({ ...base, priceListId: "6c8b2d3f-5e4a-4b7c-9d0e-1f2a3b4c5d6e", reference: "POL-77" }, TODAY);
    expect(ok.body.payer).toEqual({ kind: "PANEL", priceListId: "6c8b2d3f-5e4a-4b7c-9d0e-1f2a3b4c5d6e", reference: "POL-77" });
  });

  it("never sends a price, dues, a name for an unknown patient or a time", () => {
    const { body } = checkArrival(make({ kind: "UNKNOWN", unknownSex: "UNKNOWN", unknownAge: "8" }), TODAY);
    expect(Object.keys(body).sort()).toEqual(["arrivalMode", "broughtBy", "chiefComplaint", "patient", "payer"]);
  });
});

describe("serverArrivalErrors", () => {
  it("maps the server's field paths to the form's fields", () => {
    const { errors, other } = serverArrivalErrors(
      [
        { field: "patient.sex", message: "Choose Male, Female or Unknown" },
        { field: "patient.ageYears", message: "Enter the estimated age in years" },
        { field: "something.else", message: "odd" },
      ],
      "UNKNOWN",
    );
    expect(errors).toEqual({ unknownSex: "Choose Male, Female or Unknown", unknownAge: "Enter the estimated age in years" });
    expect(other).toEqual(["odd"]);
  });
});
