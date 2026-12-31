import { describe, expect, it } from "vitest";
import {
  boardSearchRequest,
  dispositionRequest,
  edCaseIdParams,
  handoverRequest,
  markMlcRequest,
  medicationRequest,
  mlcIdParams,
  mlcSearchRequest,
  mlcVersionRequest,
  registerCaseRequest,
  takeCaseRequest,
  triageRequest,
} from "./emergency.js";
import { PATIENT_SEX, PATIENT_SEX_STORED, identifyPatientRequest, registerPatientRequest, patientSearchRequest } from "./patients.js";

// Synthetic values only.
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const RLM = String.fromCharCode(0x200f);
const ZWSP = String.fromCharCode(0x200b);
const ok = (schema, v) => schema.safeParse(v).success;
const unrecognised = (schema, v) => {
  const r = schema.safeParse(v);
  return !r.success && JSON.stringify(r.error.issues).includes("unrecognized_keys");
};
const NOW = "2026-12-17T10:00:00Z";

describe("registerCaseRequest", () => {
  const reg = (patient, over = {}) => ({ patient, arrivalMode: "AMBULANCE", ...over });
  const unknown = { kind: "UNKNOWN", sex: "MALE", ageYears: 35 };
  const newP = { kind: "NEW", fullName: "Rakesh Bisht", sex: "MALE", birth: { kind: "AGE", years: 40 } };
  it("accepts the three modes, and defaults the payer to cash", () => {
    expect(registerCaseRequest.parse(reg({ kind: "EXISTING", patientId: ID(1) })).payer).toEqual({ kind: "CASH" });
    expect(ok(registerCaseRequest, reg(newP, { broughtBy: { name: "Sunita Bisht", phone: "+91 98765 43210", relation: "Wife" }, chiefComplaint: "Chest pain" }))).toBe(true);
    expect(registerCaseRequest.parse(reg(unknown)).patient).toEqual(unknown);
    expect(ok(registerCaseRequest, reg({ kind: "UNKNOWN", sex: "UNKNOWN", ageYears: 0 }))).toBe(true);
  });
  it("lets a new patient have no mobile but never a sex of UNKNOWN", () => {
    expect(registerCaseRequest.parse(reg(newP)).patient.mobile).toBeNull();
    expect(ok(registerCaseRequest, reg({ ...newP, sex: "UNKNOWN" }))).toBe(false);
  });
  it("refuses a hostile unknown patient", () => {
    for (const ageYears of [-1, 121, 1.5, "35", null, NaN, Infinity]) expect(ok(registerCaseRequest, reg({ ...unknown, ageYears })), String(ageYears)).toBe(false);
    for (const sex of ["OTHER", "male", "", null]) expect(ok(registerCaseRequest, reg({ ...unknown, sex }))).toBe(false);
    expect(unrecognised(registerCaseRequest, reg({ ...unknown, fullName: "Ravi Kumar" }))).toBe(true);
  });
  it("refuses a typed price, status, category, uhid or time, at any level", () => {
    for (const k of ["pricePaise", "status", "category", "arrivedAt", "uhid", "visitNo"]) expect(unrecognised(registerCaseRequest, { ...reg(unknown), [k]: 1 }), k).toBe(true);
    expect(unrecognised(registerCaseRequest, reg({ ...newP, uhid: "x" }))).toBe(true);
    expect(unrecognised(registerCaseRequest, reg({ kind: "EXISTING", patientId: ID(1), fullName: "X" }))).toBe(true);
  });
  it("refuses a bad arrival mode, patient id, kind, name and brought-by", () => {
    expect(ok(registerCaseRequest, reg(unknown, { arrivalMode: "TAXI" }))).toBe(false);
    expect(ok(registerCaseRequest, { patient: unknown })).toBe(false);
    expect(ok(registerCaseRequest, reg({ kind: "EXISTING", patientId: "x" }))).toBe(false);
    expect(ok(registerCaseRequest, reg({ kind: "OTHER" }))).toBe(false);
    expect(ok(registerCaseRequest, reg({ ...newP, fullName: `Ravi${RLM} Kumar` }))).toBe(false);
    expect(ok(registerCaseRequest, reg(newP, { broughtBy: { phone: "12345" } }))).toBe(false);
    expect(ok(registerCaseRequest, reg(unknown, { chiefComplaint: `Pain${ZWSP}` }))).toBe(false);
    expect(ok(registerCaseRequest, reg(unknown, { chiefComplaint: "x".repeat(501) }))).toBe(false);
    expect(ok(registerCaseRequest, reg(unknown, { payer: { kind: "PANEL", priceListId: ID(2) } }))).toBe(false);
    expect(ok(registerCaseRequest, reg(unknown, { payer: { kind: "PANEL", priceListId: ID(2), reference: "POL-1" } }))).toBe(true);
  });
});

describe("boardSearchRequest, params", () => {
  it("defaults to open cases only and is strict", () => {
    expect(boardSearchRequest.parse({}).includeHandedOver).toBe(false);
    expect(ok(boardSearchRequest, { includeHandedOver: "yes" })).toBe(false);
    expect(unrecognised(boardSearchRequest, { name: "x" })).toBe(true);
  });
  it("params take a UUID only", () => {
    expect(edCaseIdParams.parse({ id: ID(1).toUpperCase() }).id).toBe(ID(1));
    expect(ok(edCaseIdParams, { id: "../x" })).toBe(false);
    expect(ok(mlcIdParams, { mlcId: ID(1) })).toBe(true);
    expect(ok(mlcIdParams, { id: ID(1) })).toBe(false);
  });
});

describe("triageRequest", () => {
  const tri = (o = {}) => ({ version: 0, category: "RED", chiefComplaint: "Road accident, head injury", ...o });
  it("accepts with or without vitals", () => {
    expect(triageRequest.parse(tri()).vitals).toBeNull();
    expect(ok(triageRequest, tri({ vitals: { systolic: 90, diastolic: 60, pulse: 120, spo2: 92 } }))).toBe(true);
  });
  it("runs the OPD vitals rules on the vitals", () => {
    expect(ok(triageRequest, tri({ vitals: {} }))).toBe(false);
    expect(ok(triageRequest, tri({ vitals: { systolic: 90 } }))).toBe(false);
    expect(ok(triageRequest, tri({ vitals: { systolic: 60, diastolic: 90 } }))).toBe(false);
  });
  it("refuses a bad category, complaint, version and unknown keys", () => {
    for (const category of ["BLUE", "red", "", null, undefined]) expect(ok(triageRequest, tri({ category }))).toBe(false);
    for (const chiefComplaint of ["", "ab", "x".repeat(501), `a${RLM}bc`, null]) expect(ok(triageRequest, tri({ chiefComplaint }))).toBe(false);
    for (const version of [-1, 1.5, "1", null, 2 ** 31]) expect(ok(triageRequest, tri({ version }))).toBe(false);
    expect(unrecognised(triageRequest, tri({ triagedAt: NOW }))).toBe(true);
    expect(ok(triageRequest, { category: "RED", chiefComplaint: "abc" })).toBe(false);
  });
});

describe("takeCaseRequest", () => {
  it("takes an optional reason", () => {
    expect(takeCaseRequest.parse({ version: 1 }).reason).toBeNull();
    expect(takeCaseRequest.parse({ version: 1, reason: "  Shift   change " }).reason).toBe("Shift change");
    expect(ok(takeCaseRequest, { version: 1, reason: "ab" })).toBe(false);
    expect(ok(takeCaseRequest, { version: 1, reason: "x".repeat(501) })).toBe(false);
    expect(unrecognised(takeCaseRequest, { version: 1, doctorStaffId: ID(1) })).toBe(true);
  });
});

describe("medicationRequest", () => {
  const given = { outcome: "GIVEN", prescriptionLineId: ID(1), doseGiven: "1 g", route: "IV" };
  it("accepts GIVEN and NOT_GIVEN with their own fields", () => {
    expect(ok(medicationRequest, given)).toBe(true);
    expect(ok(medicationRequest, { ...given, givenAt: NOW })).toBe(true);
    expect(ok(medicationRequest, { outcome: "NOT_GIVEN", prescriptionLineId: ID(1), notGivenReason: "Patient vomiting" })).toBe(true);
  });
  it("refuses fields of the other outcome", () => {
    expect(unrecognised(medicationRequest, { ...given, notGivenReason: "x y z" })).toBe(true);
    expect(unrecognised(medicationRequest, { outcome: "NOT_GIVEN", prescriptionLineId: ID(1), notGivenReason: "abc", doseGiven: "1 g" })).toBe(true);
  });
  it("refuses missing dose or route, a short reason, bad ids and times", () => {
    expect(ok(medicationRequest, { ...given, doseGiven: undefined })).toBe(false);
    expect(ok(medicationRequest, { ...given, route: "ORALLY" })).toBe(false);
    expect(ok(medicationRequest, { outcome: "NOT_GIVEN", prescriptionLineId: ID(1), notGivenReason: "no" })).toBe(false);
    expect(ok(medicationRequest, { ...given, prescriptionLineId: "x" })).toBe(false);
    for (const givenAt of ["yesterday", "2026-12-17", "2026-12-17T10:00:00", 5, ""]) expect(ok(medicationRequest, { ...given, givenAt })).toBe(false);
    expect(ok(medicationRequest, { ...given, outcome: "MAYBE" })).toBe(false);
    expect(ok(medicationRequest, { ...given, doseGiven: `1${RLM}g` })).toBe(false);
  });
});

describe("dispositionRequest", () => {
  const b = { version: 3, reason: "Needs ICU care" };
  const admission = { departmentId: ID(1), consultantStaffId: ID(2), wardType: "ICU", urgency: "URGENT", diagnosisText: "Head injury" };
  const kinds = {
    ADMIT: { ...b, kind: "ADMIT", admission },
    HOME: { ...b, kind: "HOME" },
    OPD: { ...b, kind: "OPD", referral: { departmentId: ID(1) } },
    LAMA: { ...b, kind: "LAMA", signedByName: "Mohan Rawat", signedByRelation: "SELF", witnessStaffId: ID(3) },
    DEATH: { ...b, kind: "DEATH", deathAt: NOW, deathCause: "Cardiac arrest", broughtDead: false },
    REFERRED_OUT: { ...b, kind: "REFERRED_OUT", referredTo: "Higher centre", transport: "HOSPITAL_AMBULANCE" },
  };
  it("accepts each kind with its fields", () => {
    for (const [k, v] of Object.entries(kinds)) expect(ok(dispositionRequest, v), k).toBe(true);
    expect(dispositionRequest.parse(kinds.OPD).referral.doctorStaffId).toBeNull();
  });
  it("refuses each kind without any one of its required fields", () => {
    const needs = { ADMIT: ["admission"], OPD: ["referral"], LAMA: ["signedByName", "signedByRelation", "witnessStaffId"], DEATH: ["deathAt", "deathCause", "broughtDead"], REFERRED_OUT: ["referredTo", "transport"] };
    for (const [k, fields] of Object.entries(needs)) for (const f of fields) expect(ok(dispositionRequest, { ...kinds[k], [f]: undefined }), `${k}.${f}`).toBe(false);
    for (const k of Object.keys(kinds)) {
      expect(ok(dispositionRequest, { ...kinds[k], reason: undefined }), k).toBe(false);
      expect(ok(dispositionRequest, { ...kinds[k], reason: "ab" }), k).toBe(false);
      expect(ok(dispositionRequest, { ...kinds[k], version: undefined }), k).toBe(false);
    }
  });
  it("refuses the fields of another kind and typed dues", () => {
    expect(unrecognised(dispositionRequest, { ...kinds.HOME, deathAt: NOW })).toBe(true);
    expect(unrecognised(dispositionRequest, { ...kinds.LAMA, referredTo: "X Y" })).toBe(true);
    for (const k of Object.keys(kinds)) {
      expect(unrecognised(dispositionRequest, { ...kinds[k], duesPaise: 0 }), k).toBe(true);
      expect(unrecognised(dispositionRequest, { ...kinds[k], duesStatus: "SETTLED" }), k).toBe(true);
      expect(unrecognised(dispositionRequest, { ...kinds[k], disposedAt: NOW }), k).toBe(true);
    }
  });
  it("refuses bad kinds and bad values", () => {
    for (const kind of ["DISCHARGE", "home", "", null, undefined]) expect(ok(dispositionRequest, { ...b, kind })).toBe(false);
    expect(ok(dispositionRequest, { ...kinds.DEATH, deathAt: "2026-12-17" })).toBe(false);
    expect(ok(dispositionRequest, { ...kinds.DEATH, broughtDead: "no" })).toBe(false);
    expect(ok(dispositionRequest, { ...kinds.LAMA, signedByRelation: "NEIGHBOUR" })).toBe(false);
    expect(ok(dispositionRequest, { ...kinds.LAMA, witnessStaffId: "x" })).toBe(false);
    expect(ok(dispositionRequest, { ...kinds.REFERRED_OUT, transport: "WALKING" })).toBe(false);
    expect(ok(dispositionRequest, { ...kinds.ADMIT, admission: { ...admission, wardType: "VIP" } })).toBe(false);
    expect(ok(dispositionRequest, { ...kinds.ADMIT, admission: { ...admission, diagnosisText: null } })).toBe(false);
    expect(ok(dispositionRequest, { ...kinds.HOME, reason: `Fine${RLM}` })).toBe(false);
    expect(ok(dispositionRequest, { ...kinds.HOME, reason: "x".repeat(501) })).toBe(false);
  });
});

describe("handoverRequest", () => {
  it("defaults to now, no note, form not signed", () => {
    expect(handoverRequest.parse({ version: 4 })).toEqual({ version: 4, departedAt: null, note: null, lamaFormSigned: false });
    expect(ok(handoverRequest, { version: 4, departedAt: NOW, note: "Left with son", lamaFormSigned: true })).toBe(true);
  });
  it("refuses a bad time, flag, note and unknown keys", () => {
    expect(ok(handoverRequest, { version: 4, departedAt: "tomorrow" })).toBe(false);
    expect(ok(handoverRequest, { version: 4, lamaFormSigned: "yes" })).toBe(false);
    expect(ok(handoverRequest, { version: 4, note: "ab" })).toBe(false);
    expect(unrecognised(handoverRequest, { version: 4, handedOverBy: ID(1) })).toBe(true);
    expect(ok(handoverRequest, {})).toBe(false);
  });
});

describe("MLC requests", () => {
  const details = { nature: "ROAD_TRAFFIC", historyAsTold: "Hit by a truck", injuriesNoted: "Scalp laceration", policeStation: "Dalanwala", intimatedAt: NOW, intimationMode: "PHONE", broughtByPolice: false };
  it("accepts details with optional officer and GD number", () => {
    expect(markMlcRequest.parse({ details }).details).toMatchObject({ officerName: null, gdEntryNo: null });
    expect(ok(markMlcRequest, { details: { ...details, officerName: "SI Negi", gdEntryNo: "123/26" } })).toBe(true);
    expect(ok(mlcVersionRequest, { basedOnVersionNo: 1, details })).toBe(true);
  });
  it("refuses missing or hostile details and an mlcNo or version typed in", () => {
    for (const k of ["nature", "historyAsTold", "injuriesNoted", "policeStation", "intimatedAt", "intimationMode", "broughtByPolice"]) expect(ok(markMlcRequest, { details: { ...details, [k]: undefined } }), k).toBe(false);
    expect(ok(markMlcRequest, { details: { ...details, nature: "THEFT" } })).toBe(false);
    expect(ok(markMlcRequest, { details: { ...details, intimationMode: "SMS" } })).toBe(false);
    expect(ok(markMlcRequest, { details: { ...details, historyAsTold: "x".repeat(4001) } })).toBe(false);
    expect(ok(markMlcRequest, { details: { ...details, policeStation: `Dal${RLM}anwala` } })).toBe(false);
    expect(unrecognised(markMlcRequest, { details, mlcNo: "MLC-2627-000001" })).toBe(true);
    expect(unrecognised(markMlcRequest, { details: { ...details, recordedBy: ID(1) } })).toBe(true);
    expect(ok(markMlcRequest, details)).toBe(false);
  });
  it("a new version names the version it is based on", () => {
    for (const basedOnVersionNo of [0, -1, 1.5, "1", null, undefined, 10_001]) expect(ok(mlcVersionRequest, { basedOnVersionNo, details }), String(basedOnVersionNo)).toBe(false);
  });
});

describe("mlcSearchRequest", () => {
  it("has no free text, takes dates, nature, state and a cursor", () => {
    expect(ok(mlcSearchRequest, {})).toBe(true);
    expect(ok(mlcSearchRequest, { from: "2026-12-01", to: "2026-12-17", nature: "BURNS", caseOpen: true, cursor: "abc" })).toBe(true);
    expect(unrecognised(mlcSearchRequest, { name: "Ravi" })).toBe(true);
    expect(unrecognised(mlcSearchRequest, { patientId: ID(1) })).toBe(true);
  });
  it("refuses bad dates, a reversed range, a bad nature or cursor", () => {
    for (const from of ["2026-13-01", "17-12-2026", "2026-02-30", "", 5]) expect(ok(mlcSearchRequest, { from }), String(from)).toBe(false);
    expect(ok(mlcSearchRequest, { from: "2026-12-17", to: "2026-12-01" })).toBe(false);
    expect(ok(mlcSearchRequest, { nature: "THEFT" })).toBe(false);
    expect(ok(mlcSearchRequest, { cursor: "x".repeat(101) })).toBe(false);
    expect(ok(mlcSearchRequest, { caseOpen: "yes" })).toBe(false);
  });
});

describe("identifyPatientRequest and the UNKNOWN sex", () => {
  const person = { fullName: "Mohan Rawat", sex: "MALE", birth: { kind: "AGE", years: 40 }, mobile: "9876543210" };
  it("accepts the two kinds", () => {
    expect(ok(identifyPatientRequest, { kind: "NO_OTHER_RECORD", version: 0, patient: person })).toBe(true);
    expect(ok(identifyPatientRequest, { kind: "HAS_RECORD", version: 0, existingUhid: "65555555552" })).toBe(true);
  });
  it("a new identity needs a real sex, a name, and a mobile or No mobile", () => {
    for (const sex of ["UNKNOWN", "", null]) expect(ok(identifyPatientRequest, { kind: "NO_OTHER_RECORD", version: 0, patient: { ...person, sex } }), String(sex)).toBe(false);
    expect(ok(identifyPatientRequest, { kind: "NO_OTHER_RECORD", version: 0, patient: { ...person, mobile: null } })).toBe(false);
    expect(ok(identifyPatientRequest, { kind: "NO_OTHER_RECORD", version: 0, patient: { ...person, mobile: null, noMobile: true } })).toBe(true);
    expect(ok(identifyPatientRequest, { kind: "NO_OTHER_RECORD", version: 0, patient: { ...person, fullName: "Unknown male" } })).toBe(true); // name rules stay the front office's
  });
  it("refuses a bad UHID, a missing version, another kind's fields and unknown keys", () => {
    for (const existingUhid of ["123", "abcdefghijk", "", null, "00000000000"]) expect(ok(identifyPatientRequest, { kind: "HAS_RECORD", version: 0, existingUhid }), String(existingUhid)).toBe(false);
    expect(ok(identifyPatientRequest, { kind: "HAS_RECORD", existingUhid: "65555555552" })).toBe(false);
    expect(unrecognised(identifyPatientRequest, { kind: "NO_OTHER_RECORD", version: 0, patient: person, existingUhid: "12345678901" })).toBe(true);
    expect(unrecognised(identifyPatientRequest, { kind: "NO_OTHER_RECORD", version: 0, patient: person, isUnknown: false })).toBe(true);
    expect(ok(identifyPatientRequest, { kind: "OTHER", version: 0 })).toBe(false);
  });
  it("UNKNOWN is a stored sex but is never accepted by registration or search", () => {
    expect(PATIENT_SEX_STORED).toEqual(["FEMALE", "MALE", "OTHER", "UNKNOWN"]);
    expect(PATIENT_SEX).not.toContain("UNKNOWN");
    expect(ok(registerPatientRequest, { patient: { ...person, sex: "UNKNOWN" } })).toBe(false);
    expect(ok(patientSearchRequest, { by: "name", name: "Ravi Kumar", birth: { kind: "AGE", years: 30 }, sex: "UNKNOWN" })).toBe(false);
  });
});
