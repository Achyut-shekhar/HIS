import { describe, expect, it } from "vitest";
import {
  admissionIdParams,
  deviceDaysQuery,
  deviceIdParams,
  deviceInsertRequest,
  deviceRemoveRequest,
  enteredInErrorRequest,
  icuBoardQuery,
  icuEntryIdParams,
  icuEntryRequest,
  icuFlowsheetQuery,
} from "./icu.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const at = "2026-12-19T10:00:00.000Z";
const bad = (schema, input) => expect(schema.safeParse(input).success, JSON.stringify(input)).toBe(false);
const ok = (schema, input) => {
  const r = schema.safeParse(input);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};

describe("icuEntryRequest", () => {
  const base = { observedAt: at, pulse: 88 };
  it("takes a minimal entry and fills the rest with null, empty lists and no note", () => {
    const d = ok(icuEntryRequest, base);
    expect(d.ventMode).toBeNull();
    expect(d.infusions).toEqual([]);
    expect(d.fluids).toEqual([]);
    expect(d.note).toBeNull();
  });
  it("takes a full entry", () => {
    ok(icuEntryRequest, {
      ...base, respiratoryRate: 18, spo2: 96, onOxygen: true, systolicBp: 120, diastolicBp: 80, temperatureTenths: 368, consciousness: "VOICE", painScore: 2,
      cvpCmH2o: 8, gcsEye: 3, gcsVerbal: "T", gcsMotor: 5, pupilLeftMm: 3, pupilLeftReaction: "BRISK", pupilRightMm: 4, pupilRightReaction: "SLUGGISH",
      rass: -2, ventMode: "SIMV", fio2: 40, peep: 5, setRate: 14, tidalVolumeMl: 450, peakPressure: 22, glucoseMgDl: 140,
      infusions: ["Noradrenaline 4 mL/h"], fluids: [{ direction: "IN", route: "IV", volumeMl: 100 }, { direction: "OUT", route: "URINE", volumeMl: 60, note: "clear" }], note: "settled",
    });
  });
  it("is satisfied by an ICU measure or a fluid line alone", () => {
    ok(icuEntryRequest, { observedAt: at, rass: 0 });
    ok(icuEntryRequest, { observedAt: at, fluids: [{ direction: "OUT", route: "URINE", volumeMl: 30 }] });
    bad(icuEntryRequest, { observedAt: at });
    bad(icuEntryRequest, { observedAt: at, note: "only a note", infusions: ["x y"] });
  });
  it("checks every bound at its edges", () => {
    const edge = (field, lo, hi, more = {}) => {
      ok(icuEntryRequest, { ...base, ...more, [field]: lo });
      ok(icuEntryRequest, { ...base, ...more, [field]: hi });
      bad(icuEntryRequest, { ...base, ...more, [field]: lo - 1 });
      bad(icuEntryRequest, { ...base, ...more, [field]: hi + 1 });
    };
    edge("cvpCmH2o", -5, 40);
    edge("rass", -5, 4);
    edge("fio2", 21, 100);
    edge("setRate", 0, 60, { ventMode: "VC" });
    edge("tidalVolumeMl", 50, 1500, { ventMode: "VC" });
    edge("peakPressure", 0, 80, { ventMode: "VC" });
    edge("glucoseMgDl", 20, 800);
    edge("pupilLeftMm", 1, 9);
    edge("pupilRightMm", 1, 9);
    ok(icuEntryRequest, { ...base, ventMode: "VC", peep: 0 });
    ok(icuEntryRequest, { ...base, ventMode: "VC", peep: 30 });
    bad(icuEntryRequest, { ...base, ventMode: "VC", peep: 31 });
    bad(icuEntryRequest, { ...base, ventMode: "VC", peep: -1 });
  });
  it("needs all three GCS parts or none, and accepts verbal T", () => {
    ok(icuEntryRequest, { ...base, gcsEye: 4, gcsVerbal: 5, gcsMotor: 6 });
    ok(icuEntryRequest, { ...base, gcsEye: 1, gcsVerbal: "T", gcsMotor: 1 });
    bad(icuEntryRequest, { ...base, gcsEye: 4 });
    bad(icuEntryRequest, { ...base, gcsEye: 4, gcsMotor: 6 });
    bad(icuEntryRequest, { ...base, gcsVerbal: "T" });
    bad(icuEntryRequest, { ...base, gcsEye: 5, gcsVerbal: 5, gcsMotor: 6 });
    bad(icuEntryRequest, { ...base, gcsEye: 4, gcsVerbal: 6, gcsMotor: 6 });
    bad(icuEntryRequest, { ...base, gcsEye: 4, gcsVerbal: "5", gcsMotor: 6 });
    bad(icuEntryRequest, { ...base, gcsEye: 4, gcsVerbal: "t", gcsMotor: 6 });
    bad(icuEntryRequest, { ...base, gcsEye: 0, gcsVerbal: 1, gcsMotor: 1 });
  });
  it("needs a mode before ventilator settings but not for FiO2", () => {
    ok(icuEntryRequest, { ...base, fio2: 40 });
    bad(icuEntryRequest, { ...base, peep: 5 });
    bad(icuEntryRequest, { ...base, tidalVolumeMl: 400 });
    ok(icuEntryRequest, { ...base, ventMode: "NIV", peep: 5 });
    bad(icuEntryRequest, { ...base, ventMode: "ET_TUBE" });
  });
  it("keeps the diastolic below the systolic", () => {
    ok(icuEntryRequest, { ...base, systolicBp: 100, diastolicBp: 99 });
    bad(icuEntryRequest, { ...base, systolicBp: 100, diastolicBp: 100 });
  });
  it("limits the infusions and the fluid lines to 10 and checks their text", () => {
    const line = { direction: "IN", route: "IV", volumeMl: 10 };
    ok(icuEntryRequest, { ...base, infusions: Array.from({ length: 10 }, () => "Heparin 1000 u/h"), fluids: Array.from({ length: 10 }, () => line) });
    bad(icuEntryRequest, { ...base, infusions: Array.from({ length: 11 }, () => "Heparin 1000 u/h") });
    bad(icuEntryRequest, { ...base, fluids: Array.from({ length: 11 }, () => line) });
    bad(icuEntryRequest, { ...base, infusions: ["x"] });
    bad(icuEntryRequest, { ...base, infusions: ["a".repeat(121)] });
    bad(icuEntryRequest, { ...base, infusions: [5] });
    bad(icuEntryRequest, { ...base, infusions: "Heparin" });
    bad(icuEntryRequest, { ...base, fluids: [{ direction: "IN", route: "URINE", volumeMl: 10 }] });
    bad(icuEntryRequest, { ...base, fluids: [{ direction: "IN", route: "IV", volumeMl: 0 }] });
    bad(icuEntryRequest, { ...base, fluids: [{ ...line, observedAt: at }] });
  });
  it("refuses hostile values, computed fields and unknown keys", () => {
    for (const extra of [
      { meanArterialPressure: 90 }, { map: 90 }, { gcsTotal: 15 }, { score: 3 }, { band: "HIGH" }, { recordedBy: ID }, { status: "ACTIVE" },
      { price: 100 }, { admissionId: ID }, { __proto__: { x: 1 }, constructor: 1, unknown: 1 },
    ]) bad(icuEntryRequest, { ...base, ...extra });
    for (const v of ["", "garbage", "2026-12-19", "2026-12-19T10:00:00", 123, null, undefined, {}, []]) bad(icuEntryRequest, { ...base, observedAt: v });
    bad(icuEntryRequest, { ...base, pulse: "88" });
    bad(icuEntryRequest, { ...base, pulse: 88.5 });
    bad(icuEntryRequest, { ...base, pulse: NaN });
    bad(icuEntryRequest, { ...base, pulse: Infinity });
    bad(icuEntryRequest, { ...base, onOxygen: "yes" });
    bad(icuEntryRequest, { ...base, pupilLeftReaction: "NORMAL" });
    bad(icuEntryRequest, { ...base, note: "a".repeat(501) });
    bad(icuEntryRequest, { ...base, note: "bad\u202Etext" });
    bad(icuEntryRequest, { ...base, infusions: ["bad\u0000text here"] });
    for (const v of [null, undefined, "string", 5, []]) bad(icuEntryRequest, v);
  });
});

describe("enteredInErrorRequest", () => {
  it("needs the version and a reason", () => {
    ok(enteredInErrorRequest, { version: 0, reason: "Wrong patient" });
    bad(enteredInErrorRequest, { reason: "Wrong patient" });
    bad(enteredInErrorRequest, { version: 0, reason: "no" });
    bad(enteredInErrorRequest, { version: -1, reason: "Wrong patient" });
    bad(enteredInErrorRequest, { version: 0, reason: "Wrong patient", status: "x" });
  });
});

describe("deviceInsertRequest", () => {
  const vent = { kind: "VENTILATOR", detail: "ENDOTRACHEAL_TUBE", insertedAt: at, insertedWhere: "EMERGENCY" };
  const line = { kind: "CENTRAL_LINE", detail: "INTERNAL_JUGULAR", side: "RIGHT", insertedAt: at, insertedWhere: "THIS_UNIT", insertedByStaffId: ID };
  it("takes each kind", () => {
    const d = ok(deviceInsertRequest, vent);
    expect(d.side).toBeNull();
    expect(d.insertedByStaffId).toBeNull();
    ok(deviceInsertRequest, line);
    ok(deviceInsertRequest, { kind: "URINARY_CATHETER", detail: "SUPRAPUBIC", insertedAt: at, insertedWhere: "WARD", insertedByStaffId: ID, note: "late record, from the chart" });
    ok(deviceInsertRequest, { ...line, detail: "OTHER", side: null });
  });
  it("matches the detail to the kind", () => {
    bad(deviceInsertRequest, { ...vent, detail: "FEMORAL" });
    bad(deviceInsertRequest, { ...vent, detail: "URETHRAL" });
    bad(deviceInsertRequest, { ...line, detail: "ENDOTRACHEAL_TUBE" });
    bad(deviceInsertRequest, { ...vent, detail: "" });
    bad(deviceInsertRequest, { ...vent, detail: "x".repeat(31) });
    bad(deviceInsertRequest, { ...vent, detail: 5 });
    bad(deviceInsertRequest, { ...vent, kind: "PACEMAKER" });
  });
  it("needs a side for a central line and refuses one elsewhere", () => {
    bad(deviceInsertRequest, { ...line, side: null });
    bad(deviceInsertRequest, { ...line, side: "MIDDLE" });
    bad(deviceInsertRequest, { ...vent, side: "LEFT" });
  });
  it("needs who inserted it unless it came from outside or the emergency", () => {
    bad(deviceInsertRequest, { ...line, insertedByStaffId: null });
    bad(deviceInsertRequest, { ...vent, insertedWhere: "OT" });
    ok(deviceInsertRequest, { ...vent, insertedWhere: "OUTSIDE_HOSPITAL" });
    bad(deviceInsertRequest, { ...line, insertedByStaffId: "not-a-uuid" });
  });
  it("refuses hostile values and unknown keys", () => {
    for (const extra of [{ removedAt: at }, { status: "IN_PLACE" }, { recordedBy: ID }, { admissionId: ID }, { patientId: ID }, { day: 1 }, { price: 1 }]) bad(deviceInsertRequest, { ...vent, ...extra });
    bad(deviceInsertRequest, { ...vent, insertedAt: "yesterday" });
    bad(deviceInsertRequest, { ...vent, insertedWhere: "HOME" });
    bad(deviceInsertRequest, { ...vent, note: "a".repeat(201) });
    bad(deviceInsertRequest, { ...vent, note: "bad\u200Btext" });
    bad(deviceInsertRequest, {});
    bad(deviceInsertRequest, null);
  });
});

describe("deviceRemoveRequest", () => {
  const base = { version: 1, removedAt: at, reason: "NO_LONGER_NEEDED" };
  it("takes a reason, with a note when it is Other", () => {
    ok(deviceRemoveRequest, base);
    ok(deviceRemoveRequest, { ...base, reason: "OTHER", reasonNote: "Pulled out during transfer" });
    bad(deviceRemoveRequest, { ...base, reason: "OTHER" });
    bad(deviceRemoveRequest, { ...base, reason: "OTHER", reasonNote: "  " });
    bad(deviceRemoveRequest, { ...base, reason: "OTHER", reasonNote: "ab" });
  });
  it("refuses hostile values", () => {
    bad(deviceRemoveRequest, { removedAt: at, reason: "REPLACED" });
    bad(deviceRemoveRequest, { ...base, reason: "BORED" });
    bad(deviceRemoveRequest, { ...base, removedAt: "2026-12-19" });
    bad(deviceRemoveRequest, { ...base, removedBy: ID });
    bad(deviceRemoveRequest, { ...base, version: "1" });
    bad(deviceRemoveRequest, { ...base, reasonNote: "a".repeat(201) });
  });
});

describe("queries and ids", () => {
  it("takes ids in the path as uuids only", () => {
    ok(admissionIdParams, { id: ID });
    ok(icuEntryIdParams, { id: ID.toUpperCase() });
    ok(deviceIdParams, { id: ID });
    for (const s of [admissionIdParams, icuEntryIdParams, deviceIdParams]) {
      bad(s, { id: "1" });
      bad(s, { id: ID, extra: 1 });
      bad(s, {});
      bad(s, { id: `${ID}/../x` });
    }
  });
  it("takes an optional window end for the flowsheet", () => {
    ok(icuFlowsheetQuery, {});
    ok(icuFlowsheetQuery, { to: at });
    bad(icuFlowsheetQuery, { to: "2026-12-19" });
    bad(icuFlowsheetQuery, { from: at });
  });
  it("takes an optional unit for the board", () => {
    ok(icuBoardQuery, {});
    ok(icuBoardQuery, { unitId: ID });
    bad(icuBoardQuery, { unitId: "x" });
    bad(icuBoardQuery, { unit: ID });
  });
  it("needs a real month for the report and defaults to ICU units", () => {
    expect(ok(deviceDaysQuery, { month: "2026-12" }).scope).toBe("ICU");
    ok(deviceDaysQuery, { month: "2026-02", scope: "ALL", unitId: ID });
    for (const month of ["2026-13", "2026-12-01", "Dec 2026", "", "2026-1", 202612, null, undefined]) bad(deviceDaysQuery, { month });
    bad(deviceDaysQuery, { month: "2026-12", scope: "WARDS" });
    bad(deviceDaysQuery, { month: "2026-12", patientId: ID });
    bad(deviceDaysQuery, { scope: "ICU" });
  });
});
