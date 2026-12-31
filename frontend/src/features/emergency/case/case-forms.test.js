import { describe, expect, it } from "vitest";
import { dispositionRequest, mlcDetails, triageRequest } from "@his/shared/contracts/emergency";
import { checkDisposition, EMPTY_DISPOSITION, withKind } from "./disposition-form.js";
import { checkMlcForm, emptyMlcForm, mlcFormFrom } from "./mlc-form.js";
import { checkTriage, EMPTY_TRIAGE, triageFormFor } from "./triage-form.js";

const NOW = new Date("2026-12-17T08:00:00Z");
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;

describe("checkTriage", () => {
  it("needs a category and a complaint", () => {
    expect(checkTriage(EMPTY_TRIAGE, { version: 1 }).errors).toMatchObject({ category: expect.any(String), chiefComplaint: expect.any(String) });
  });
  it("sends no vitals when none is typed", () => {
    const { body } = checkTriage({ ...EMPTY_TRIAGE, category: "RED", chiefComplaint: "  Road accident, bleeding  " }, { version: 3 });
    expect(body).toEqual({ version: 3, category: "RED", chiefComplaint: "Road accident, bleeding", vitals: null });
    expect(triageRequest.safeParse(body).success).toBe(true);
  });
  it("sends the vitals typed, checked as Record vitals checks them", () => {
    const vitals = { ...EMPTY_TRIAGE.vitals, systolic: "90", diastolic: "60", pulse: "120", spo2: "92" };
    const { body } = checkTriage({ category: "YELLOW", chiefComplaint: "Chest pain", vitals }, { version: 1 });
    expect(body.vitals).toMatchObject({ systolic: 90, diastolic: 60, pulse: 120, spo2: 92 });
    expect(checkTriage({ category: "YELLOW", chiefComplaint: "Chest pain", vitals: { ...vitals, diastolic: "95" } }, { version: 1 }).errors.diastolic).toBeTruthy();
  });
  it("a re-triage starts from the latest category and complaint", () => {
    const f = triageFormFor({ chiefComplaint: "first", triage: [{ category: "GREEN", chiefComplaint: "cough" }, { category: "YELLOW", chiefComplaint: "cough and fever" }] });
    expect(f).toMatchObject({ category: "YELLOW", chiefComplaint: "cough and fever" });
  });
});

describe("checkMlcForm", () => {
  const filled = { ...emptyMlcForm(NOW), nature: "ROAD_TRAFFIC", historyAsTold: "Hit by a truck", injuriesNoted: "Fracture left femur", policeStation: "Dalanwala", intimationMode: "PHONE", broughtByPolice: "yes" };
  it("starts the police time at now, in hospital time", () => {
    expect(emptyMlcForm(NOW).intimatedAtText).toBe("2026-12-17T13:30");
  });
  it("builds the details with the hospital offset and no empty strings", () => {
    const { details } = checkMlcForm(filled, NOW);
    expect(details).toMatchObject({ nature: "ROAD_TRAFFIC", intimatedAt: "2026-12-17T13:30:00+05:30", broughtByPolice: true, officerName: null, gdEntryNo: null });
    expect(mlcDetails.safeParse(details).success).toBe(true);
  });
  it("makes the doctor say whether the police brought the patient, and refuses a future time", () => {
    expect(checkMlcForm({ ...filled, broughtByPolice: "" }, NOW).errors.broughtByPolice).toBeTruthy();
    expect(checkMlcForm({ ...filled, intimatedAtText: "2026-12-18T10:00" }, NOW).errors.intimatedAtText).toMatch(/future/);
    expect(checkMlcForm({ ...filled, nature: "" }, NOW).errors.nature).toBeTruthy();
  });
  it("an update starts from the latest version", () => {
    const v = { nature: "ASSAULT", historyAsTold: "He says he was hit", injuriesNoted: "Bruise", policeStation: "Rajpur", intimatedAt: "2026-12-17T05:00:00.000Z", intimationMode: "IN_PERSON", officerName: null, gdEntryNo: "12", broughtByPolice: false };
    expect(mlcFormFrom(v)).toMatchObject({ nature: "ASSAULT", intimatedAtText: "2026-12-17T10:30", officerName: "", gdEntryNo: "12", broughtByPolice: "no" });
  });
});

describe("checkDisposition", () => {
  const base = (over) => ({ ...withKind(EMPTY_DISPOSITION, over.kind, NOW), reason: "Needs ICU care", ...over });
  const opts = { version: 4, arrivedAt: "2026-12-17T06:00:00Z", now: NOW };
  const bodyOf = (form) => checkDisposition(form, opts).body;

  it("home needs only a reason", () => {
    expect(bodyOf(base({ kind: "HOME" }))).toEqual({ kind: "HOME", version: 4, reason: "Needs ICU care" });
    expect(checkDisposition(base({ kind: "HOME", reason: "" }), opts).errors.reason).toBeTruthy();
    expect(checkDisposition(EMPTY_DISPOSITION, opts).errors.kind).toBeTruthy();
  });
  it("admit carries the admission and one diagnosis field", () => {
    const body = bodyOf(base({ kind: "ADMIT", departmentId: ID(1), consultantStaffId: ID(2), wardType: "ICU", diagnosisCode: "I21.9" }));
    expect(body.admission).toEqual({ departmentId: ID(1), consultantStaffId: ID(2), wardType: "ICU", urgency: "URGENT", diagnosisCode: "I21.9", diagnosisText: null, note: null });
    expect(checkDisposition(base({ kind: "ADMIT", departmentId: ID(1), consultantStaffId: ID(2), wardType: "ICU" }), opts).errors.diagnosis).toBeTruthy();
    expect(dispositionRequest.safeParse(body).success).toBe(true);
  });
  it("to OPD carries the referral, the doctor optional", () => {
    expect(bodyOf(base({ kind: "OPD", departmentId: ID(1) })).referral).toEqual({ departmentId: ID(1), doctorStaffId: null });
    expect(checkDisposition(base({ kind: "OPD" }), opts).errors.departmentId).toBeTruthy();
  });
  it("LAMA needs the signer, the relation and a witness", () => {
    expect(Object.keys(checkDisposition(base({ kind: "LAMA" }), opts).errors).sort()).toEqual(["signedByName", "signedByRelation", "witnessStaffId"]);
    const body = bodyOf(base({ kind: "LAMA", signedByName: "Mohan Singh", signedByRelation: "FATHER", witnessStaffId: ID(3) }));
    expect(body).toMatchObject({ kind: "LAMA", signedByName: "Mohan Singh", signedByRelation: "FATHER", witnessStaffId: ID(3) });
  });
  it("death starts at now, is not long before arrival or in the future, and says brought dead explicitly", () => {
    const death = base({ kind: "DEATH", deathCause: "Cardiac arrest", broughtDead: "no" });
    expect(bodyOf(death)).toMatchObject({ kind: "DEATH", deathAt: "2026-12-17T13:30:00+05:30", deathCause: "Cardiac arrest", broughtDead: false });
    expect(checkDisposition({ ...death, deathAtText: "2026-12-10T10:00" }, opts).errors.deathAtText).toMatch(/before the patient arrived/);
    expect(checkDisposition({ ...death, broughtDead: "yes", deathAtText: "2026-12-17T08:00" }, opts).errors?.deathAtText).toBeUndefined();
    expect(checkDisposition({ ...death, broughtDead: "yes", deathAtText: "2026-12-10T10:00" }, opts).errors.deathAtText).toMatch(/more than a day/);
    expect(checkDisposition({ ...death, deathAtText: "2026-12-17T20:00" }, opts).errors.deathAtText).toMatch(/future/);
    expect(checkDisposition({ ...death, broughtDead: "" }, opts).errors.broughtDead).toBeTruthy();
  });
  it("referred out needs where and the transport", () => {
    expect(bodyOf(base({ kind: "REFERRED_OUT", referredTo: "AIIMS Rishikesh", transport: "HOSPITAL_AMBULANCE" }))).toMatchObject({ referredTo: "AIIMS Rishikesh", transport: "HOSPITAL_AMBULANCE" });
    expect(Object.keys(checkDisposition(base({ kind: "REFERRED_OUT" }), opts).errors).sort()).toEqual(["referredTo", "transport"]);
  });
  it("never sends dues, a time of disposition or who recorded it", () => {
    const body = bodyOf(base({ kind: "HOME" }));
    expect(Object.keys(body).sort()).toEqual(["kind", "reason", "version"]);
  });
});
