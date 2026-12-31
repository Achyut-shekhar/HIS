import { describe, expect, it } from "vitest";
import {
  acknowledgeAbscondingRequest,
  admissionEndRecordAnswer,
  admissionIdParams,
  amendCertificateRequest,
  bodyHandoverRequest,
  bodyLeftRequest,
  causeOfDeathFields,
  deathVoidProposalRequest,
  deceasedMark,
  duesAnswer,
  duesQuery,
  endDepartureRequest,
  endRecordAnswer,
  endRecordIdParams,
  recordAbscondingRequest,
  recordDeathRequest,
  recordLamaRequest,
  recordReferralRequest,
  registrarReportRequest,
  relativesInformedRequest,
  signCertificateRequest,
  stayEndsAnswer,
  stayEndsQuery,
  withdrawEndRequest,
} from "./stay-ends.js";
import { refundRequestRequest } from "./discharge.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const ID2 = "7a2d2f1f-9b63-4e3c-8e9f-4b2e8e1b2c22";
const T = "2026-12-20T10:00:00.000Z";
const bad = (schema, input) => expect(schema.safeParse(input).success, JSON.stringify(input)).toBe(false);
const ok = (schema, input) => {
  const r = schema.safeParse(input);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
const HOSTILE = [null, undefined, "", " ", 0, -1, 1.5, NaN, Infinity, "<script>", "\u202e", "a\u0000b", [], {}, true, "' OR 1=1 --", "\u200b"];
/** Every listed key set to every hostile value must fail. */
// Plain text such as "<script>" is stored as typed (screens escape it); the contract refuses what cannot be stored or shown honestly.
const TEXT_OK = new Set(["<script>", "' OR 1=1 --"]);
const noHostile = (schema, valid, keys) => {
  for (const k of keys) for (const h of HOSTILE) if (!TEXT_OK.has(h)) bad(schema, { ...valid, [k]: h });
};
const person = { staffId: ID, fullName: "Dr A" };
const patient = { id: ID, uhid: "U1", fullName: "P", sex: "F", ageText: "30 years", ageYears: 30 };

describe("ids in the path", () => {
  for (const [name, schema] of Object.entries({ endRecordIdParams, admissionIdParams })) {
    it(`${name} takes a uuid and nothing else`, () => {
      expect(ok(schema, { id: ID.toUpperCase() }).id).toBe(ID);
      for (const h of HOSTILE) bad(schema, { id: h });
      bad(schema, { id: ID, extra: 1 });
      bad(schema, {});
    });
  }
});

const lama = {
  counsellingDone: true,
  risksExplained: "Risk of worsening and death was explained.",
  reasonCategory: "FINANCIAL",
  reasonText: "Cannot pay",
  formSignedBy: "PATIENT",
  witnessStaffId: ID2,
  formSignedAt: T,
};
describe("recordLamaRequest", () => {
  it("accepts the patient signing, and a relative signing", () => {
    const d = ok(recordLamaRequest, lama);
    expect(d.patientUnableToSign).toBe(false);
    expect(d.counselledById).toBeNull();
    expect(d.paperFormNo).toBeNull();
    ok(recordLamaRequest, { ...lama, formSignedBy: "RELATIVE", signerName: "Ravi", signerRelation: "Son", paperFormNo: "L-12" });
  });
  it("needs counselling ticked true", () => {
    bad(recordLamaRequest, { ...lama, counsellingDone: false });
    const { counsellingDone: _c, ...rest } = lama;
    bad(recordLamaRequest, rest);
  });
  it("needs 20 characters of risks, collapsing spaces", () => {
    bad(recordLamaRequest, { ...lama, risksExplained: "x".repeat(19) });
    ok(recordLamaRequest, { ...lama, risksExplained: "x".repeat(20) });
    bad(recordLamaRequest, { ...lama, risksExplained: `${"x".repeat(10)}${" ".repeat(30)}${"y".repeat(5)}` });
    bad(recordLamaRequest, { ...lama, risksExplained: "x".repeat(1001) });
  });
  it("a relative needs a name and relation; the patient has none; a patient unable to sign is represented", () => {
    bad(recordLamaRequest, { ...lama, formSignedBy: "RELATIVE" });
    bad(recordLamaRequest, { ...lama, formSignedBy: "RELATIVE", signerName: "Ravi" });
    bad(recordLamaRequest, { ...lama, signerName: "Ravi", signerRelation: "Son" });
    bad(recordLamaRequest, { ...lama, patientUnableToSign: true });
    ok(recordLamaRequest, { ...lama, formSignedBy: "RELATIVE", patientUnableToSign: true, signerName: "Ravi", signerRelation: "Son" });
  });
  it("refuses hostile values and unknown keys (an age, dues, a recorder, a status)", () => {
    noHostile(recordLamaRequest, lama, ["risksExplained", "reasonCategory", "reasonText", "formSignedBy", "witnessStaffId", "formSignedAt"]);
    for (const k of ["patientAgeYears", "admissionBalancePaise", "duesStatus", "recordedBy", "status", "kind", "balancePaise", "admissionId"]) bad(recordLamaRequest, { ...lama, [k]: 1 });
    bad(recordLamaRequest, { ...lama, reasonCategory: "BORED" });
    bad(recordLamaRequest, { ...lama, formSignedAt: "2026-12-20" });
    bad(recordLamaRequest, { ...lama, formSignedAt: "2026-12-20T10:00:00" });
    bad(recordLamaRequest, { ...lama, witnessStaffId: "not-a-uuid" });
  });
});

const referral = {
  reasonCategory: "NO_ICU_BED",
  reasonText: "No ICU bed",
  receivingHospital: "City Hospital",
  acceptedByName: "Dr B",
  acceptedByDepartment: "ICU",
  acceptanceConfirmed: true,
  acceptanceConfirmedAt: T,
  summarySentVia: "BOTH",
  transport: "HOSPITAL_AMBULANCE",
  escort: "NURSE",
  condition: "SERIOUS",
};
describe("recordReferralRequest", () => {
  it("accepts a confirmed and an unconfirmed acceptance", () => {
    ok(recordReferralRequest, referral);
    ok(recordReferralRequest, { ...referral, acceptanceConfirmed: false, acceptanceConfirmedAt: null, acceptedByPhone: "+91 98765 43210" });
  });
  it("ties the confirmation time to the confirmation", () => {
    bad(recordReferralRequest, { ...referral, acceptanceConfirmedAt: null });
    bad(recordReferralRequest, { ...referral, acceptanceConfirmed: false });
  });
  it("limits the hospital to 200 characters and checks the phone", () => {
    ok(recordReferralRequest, { ...referral, receivingHospital: "h".repeat(200) });
    bad(recordReferralRequest, { ...referral, receivingHospital: "h".repeat(201) });
    bad(recordReferralRequest, { ...referral, acceptedByPhone: "abc" });
    bad(recordReferralRequest, { ...referral, acceptedByPhone: "1".repeat(21) });
  });
  it("refuses hostile values and unknown keys", () => {
    noHostile(recordReferralRequest, referral, ["reasonCategory", "reasonText", "receivingHospital", "acceptedByName", "acceptedByDepartment", "summarySentVia", "transport", "escort", "condition"]);
    bad(recordReferralRequest, { ...referral, transport: "WALKING" });
    for (const k of ["balancePaise", "recordedBy", "status", "summarySigned"]) bad(recordReferralRequest, { ...referral, [k]: 1 });
  });
});

const abscond = {
  noticedAt: T,
  lastSeenAt: "2026-12-20T09:00:00.000Z",
  searchDone: "Searched all floors and the gate with security",
  msInformedAt: T,
  relativesInformed: false,
  securityInformed: true,
  policeInformed: false,
  policeNotInformedReason: "Not required, patient is an adult",
};
describe("recordAbscondingRequest", () => {
  it("accepts police told or not told, relatives told or not", () => {
    ok(recordAbscondingRequest, abscond);
    ok(recordAbscondingRequest, { ...abscond, policeInformed: true, policeNotInformedReason: null, policeStation: "Central", policeReference: "DD 12", relativesInformed: true, relativeName: "Ravi", relativeRelation: "Son", relativeInformedAt: T });
  });
  it("needs the MS time and a last seen at or before noticed", () => {
    const { msInformedAt: _m, ...rest } = abscond;
    bad(recordAbscondingRequest, rest);
    bad(recordAbscondingRequest, { ...abscond, lastSeenAt: "2026-12-20T10:00:00.001Z" });
    ok(recordAbscondingRequest, { ...abscond, lastSeenAt: T });
  });
  it("needs 20 characters of search and 10 of the reason the police were not told", () => {
    bad(recordAbscondingRequest, { ...abscond, searchDone: "x".repeat(19) });
    bad(recordAbscondingRequest, { ...abscond, policeNotInformedReason: "x".repeat(9) });
    bad(recordAbscondingRequest, { ...abscond, policeNotInformedReason: null });
  });
  it("keeps the yes and no branches clean", () => {
    bad(recordAbscondingRequest, { ...abscond, policeInformed: true });
    bad(recordAbscondingRequest, { ...abscond, policeInformed: true, policeStation: "C" });
    bad(recordAbscondingRequest, { ...abscond, policeInformed: true, policeStation: "Central", policeNotInformedReason: "Not required, patient is an adult" });
    bad(recordAbscondingRequest, { ...abscond, policeStation: "Central" });
    bad(recordAbscondingRequest, { ...abscond, relativesInformed: true });
    bad(recordAbscondingRequest, { ...abscond, relativeName: "Ravi", relativeRelation: "Son", relativeInformedAt: T });
  });
  it("refuses hostile values and unknown keys", () => {
    noHostile(recordAbscondingRequest, abscond, ["noticedAt", "lastSeenAt", "searchDone", "msInformedAt"]);
    for (const h of [null, "yes", 1, [], {}]) {
      bad(recordAbscondingRequest, { ...abscond, securityInformed: h });
      bad(recordAbscondingRequest, { ...abscond, policeInformed: h });
      bad(recordAbscondingRequest, { ...abscond, relativesInformed: h });
    }
    for (const k of ["acknowledged", "status", "balancePaise"]) bad(recordAbscondingRequest, { ...abscond, [k]: 1 });
  });
  it("acknowledging takes a version and an optional short note, nothing else", () => {
    expect(ok(acknowledgeAbscondingRequest, { version: 0 }).note).toBeNull();
    ok(acknowledgeAbscondingRequest, { version: 3, note: "Told by phone" });
    bad(acknowledgeAbscondingRequest, {});
    bad(acknowledgeAbscondingRequest, { version: 1, by: ID });
    bad(acknowledgeAbscondingRequest, { version: 1, note: "x".repeat(301) });
    for (const h of [null, "1", -1, 1.5, 2 ** 31, NaN, [], {}]) bad(acknowledgeAbscondingRequest, { version: h });
  });
});

describe("withdraw and Patient left", () => {
  it("withdraw needs 10 characters", () => {
    bad(withdrawEndRequest, { version: 1, reason: "x".repeat(9) });
    ok(withdrawEndRequest, { version: 1, reason: "x".repeat(10) });
    bad(withdrawEndRequest, { version: 1 });
    bad(withdrawEndRequest, { reason: "x".repeat(10) });
    bad(withdrawEndRequest, { version: 1, reason: "x".repeat(301) });
    bad(withdrawEndRequest, { version: 1, reason: "x".repeat(10), status: "WITHDRAWN" });
  });
  it("departure takes only the version, and no gate pass", () => {
    ok(endDepartureRequest, { version: 2 });
    bad(endDepartureRequest, {});
    bad(endDepartureRequest, { version: 2, gatePassNumber: "GP-2627-000123" });
  });
});

const cause = { immediate: { text: "Cardiac arrest" }, mannerOfDeath: "NATURAL" };
const death = { timeOfDeath: T, resuscitationAttempted: false, cause };
describe("recordDeathRequest", () => {
  it("accepts the certificate layout with an optional interval and defaults", () => {
    const d = ok(recordDeathRequest, death);
    expect(d.medicoLegal).toBe(false);
    expect(d.cause.antecedentB).toBeNull();
    expect(d.cause.immediate.interval).toBeNull();
    ok(recordDeathRequest, {
      ...death,
      resuscitationAttempted: true,
      resuscitationNote: "CPR for 30 minutes",
      medicoLegal: true,
      medicoLegalNote: "Sudden death",
      cause: { immediate: { text: "aaa", interval: "minutes" }, antecedentB: { text: "bbb", interval: "2 days" }, antecedentC: { text: "ccc" }, otherConditions: "Diabetes", mannerOfDeath: "PENDING_INVESTIGATION" },
    });
  });
  it("needs the immediate cause and refuses a cause line (c) without (b)", () => {
    bad(recordDeathRequest, { ...death, cause: { mannerOfDeath: "NATURAL" } });
    bad(recordDeathRequest, { ...death, cause: { ...cause, antecedentC: { text: "ccc" } } });
    bad(recordDeathRequest, { ...death, cause: { ...cause, immediate: { text: "" } } });
  });
  it("never accepts the underlying cause: it is the server's", () => {
    bad(recordDeathRequest, { ...death, cause: { ...cause, underlying: { line: "A", text: "x" } } });
    bad(causeOfDeathFields, { ...cause, underlying: "x" });
  });
  it("needs a resuscitation note exactly when resuscitation was attempted", () => {
    bad(recordDeathRequest, { ...death, resuscitationAttempted: true });
    bad(recordDeathRequest, { ...death, resuscitationNote: "CPR" });
  });
  it("a medico-legal note belongs only to a medico-legal death", () => {
    bad(recordDeathRequest, { ...death, medicoLegalNote: "Sudden death" });
  });
  it("refuses hostile values, a bad manner and unknown keys", () => {
    noHostile(recordDeathRequest, death, ["timeOfDeath", "resuscitationAttempted", "cause"]);
    bad(recordDeathRequest, { ...death, cause: { ...cause, mannerOfDeath: "NATURAL_CAUSES" } });
    for (const h of [null, "yes", 1, 0, [], {}]) bad(recordDeathRequest, { ...death, medicoLegal: h });
    for (const k of ["deceasedAt", "status", "recordedBy", "mlcFromCase", "stopReason", "balancePaise"]) bad(recordDeathRequest, { ...death, [k]: 1 });
    bad(recordDeathRequest, { ...death, timeOfDeath: "20 Dec 2026" });
    bad(recordDeathRequest, { ...death, cause: { ...cause, immediate: { text: "x".repeat(201) } } });
  });
});

describe("certificate sign and amend", () => {
  it("sign takes only a version", () => {
    ok(signCertificateRequest, { version: 1 });
    bad(signCertificateRequest, {});
    bad(signCertificateRequest, { version: 1, signedBy: ID });
  });
  it("amend needs the base version, 10 characters of reason and the whole cause", () => {
    const amend = { basedOnVersionNo: 1, reason: "Corrected the cause", cause };
    ok(amendCertificateRequest, amend);
    for (const h of [0, -1, 1.5, "1", null, 1001]) bad(amendCertificateRequest, { ...amend, basedOnVersionNo: h });
    bad(amendCertificateRequest, { ...amend, reason: "short" });
    bad(amendCertificateRequest, { ...amend, cause: undefined });
    bad(amendCertificateRequest, { ...amend, signedAt: T });
  });
});

describe("relativesInformedRequest", () => {
  it("accepts a relative told, and no relative known with a note", () => {
    ok(relativesInformedRequest, { noRelativeKnown: false, name: "Ravi", relation: "Son", informedAt: T, phone: "9876543210" });
    ok(relativesInformedRequest, { noRelativeKnown: true, note: "Brought by police, no relative known" });
  });
  it("keeps the branches clean", () => {
    bad(relativesInformedRequest, { noRelativeKnown: false, name: "Ravi", relation: "Son" });
    bad(relativesInformedRequest, { noRelativeKnown: true });
    bad(relativesInformedRequest, { noRelativeKnown: true, note: "x".repeat(9) });
    bad(relativesInformedRequest, { noRelativeKnown: true, note: "Brought by police, no relative", name: "Ravi" });
    bad(relativesInformedRequest, { noRelativeKnown: false, name: "Ravi", relation: "Son", informedAt: T, phone: "call me" });
  });
});

const rel = { handedTo: "RELATIVES", relativeName: "R S", relativeRelation: "Son", idProofType: "AADHAAR", idProofLast4: "1234", relativePhone: "9876543210", handedAt: T, witnessStaffId: ID2 };
const pol = { handedTo: "POLICE", officerName: "O P", officerRank: "SI", badgeNo: "B-77", policeStation: "Central", policeReference: "Inquest 5/26", handedAt: T, witnessStaffId: ID2 };
describe("body left the ward and the handover", () => {
  it("accepts the mortuary without a handover, and a handover at the same time", () => {
    ok(bodyLeftRequest, { version: 1, leftAt: T, destination: "MORTUARY" });
    ok(bodyLeftRequest, { version: 1, leftAt: T, destination: "HANDED_OVER", handover: rel });
    ok(bodyLeftRequest, { version: 1, leftAt: T, destination: "HANDED_OVER", handover: pol });
  });
  it("ties the handover to the destination", () => {
    bad(bodyLeftRequest, { version: 1, leftAt: T, destination: "HANDED_OVER" });
    bad(bodyLeftRequest, { version: 1, leftAt: T, destination: "MORTUARY", handover: rel });
    bad(bodyLeftRequest, { version: 1, leftAt: T, destination: "OUTSIDE" });
  });
  it("a handover to relatives needs the ID type and exactly 4 characters of it", () => {
    ok(bodyHandoverRequest, { version: 1, handover: rel });
    for (const h of ["123", "12345", "12 4", "12-4", "", null, 1234]) bad(bodyHandoverRequest, { version: 1, handover: { ...rel, idProofLast4: h } });
    bad(bodyHandoverRequest, { version: 1, handover: { ...rel, idProofType: "SELFIE" } });
    bad(bodyHandoverRequest, { version: 1, handover: { ...rel, relativePhone: "x" } });
  });
  it("a handover to the police needs officer, rank, badge, station, reference, witness and time", () => {
    ok(bodyHandoverRequest, { version: 1, handover: pol });
    for (const k of ["officerName", "officerRank", "badgeNo", "policeStation", "policeReference", "witnessStaffId", "handedAt"]) {
      const { [k]: _gone, ...rest } = pol;
      bad(bodyHandoverRequest, { version: 1, handover: rest });
    }
  });
  it("refuses a mix of the two parties, another recipient and unknown keys", () => {
    bad(bodyHandoverRequest, { version: 1, handover: { ...rel, officerName: "Off" } });
    bad(bodyHandoverRequest, { version: 1, handover: { ...pol, relativeName: "Rav" } });
    bad(bodyHandoverRequest, { version: 1, handover: { ...rel, handedTo: "UNDERTAKER" } });
    bad(bodyHandoverRequest, { version: 1, handover: { ...rel, handedById: ID } });
    bad(bodyHandoverRequest, { version: 1, handover: { ...rel, duesPaise: 100 } });
    bad(bodyHandoverRequest, { version: 1 });
    bad(bodyHandoverRequest, { version: 1, handover: null });
  });
});

describe("registrar report and the death void proposal", () => {
  const report = { version: 1, reportedOn: "2026-12-25", registrationReference: "REG/2026/881", certificateCopySent: true };
  it("takes a real date, a reference and the copy flag", () => {
    ok(registrarReportRequest, report);
    for (const h of ["2026-02-30", "25-12-2026", "", null, T]) bad(registrarReportRequest, { ...report, reportedOn: h });
    bad(registrarReportRequest, { ...report, registrationReference: "" });
    bad(registrarReportRequest, { ...report, certificateCopySent: "yes" });
    bad(registrarReportRequest, { ...report, dueDate: "2027-01-10" });
  });
  it("a death void needs 20 characters of reason", () => {
    ok(deathVoidProposalRequest, { version: 1, reason: "Recorded on the wrong patient" });
    bad(deathVoidProposalRequest, { version: 1, reason: "x".repeat(19) });
    bad(deathVoidProposalRequest, { version: 1, reason: "x".repeat(501) });
    bad(deathVoidProposalRequest, { reason: "Recorded on the wrong patient" });
  });
});

describe("queries", () => {
  it("Stay ends defaults to the last 30 days and open steps, and takes enums and ids only", () => {
    expect(ok(stayEndsQuery, {}).view).toBe("RECENT");
    ok(stayEndsQuery, { view: "OPEN", kind: "DEATH", unitId: ID, departmentId: ID2 });
    for (const h of HOSTILE.filter((v) => v !== undefined)) {
      bad(stayEndsQuery, { view: h });
      bad(stayEndsQuery, { kind: h });
      bad(stayEndsQuery, { unitId: h });
    }
    bad(stayEndsQuery, { kind: "DISCHARGED" });
    bad(stayEndsQuery, { patientName: "Asha" });
  });
  it("Dues accepts any end kind, a state and a cursor", () => {
    const d = ok(duesQuery, {});
    expect(d.state).toBe("ALL");
    ok(duesQuery, { endKind: "DISCHARGED", state: "AMOUNT_DUE", cursor: "abc" });
    bad(duesQuery, { endKind: "SWAM" });
    bad(duesQuery, { state: "PAID" });
    bad(duesQuery, { cursor: "x".repeat(101) });
    bad(duesQuery, { uhid: "U1" });
  });
});

describe("the refund request's payee", () => {
  const base = { finalBillId: ID };
  it("takes both the name and the relation, or neither", () => {
    expect(ok(refundRequestRequest, base)).toMatchObject({ payeeName: null, payeeRelation: null });
    ok(refundRequestRequest, { ...base, payeeName: "Ravi Sharma", payeeRelation: "Son" });
    bad(refundRequestRequest, { ...base, payeeName: "Ravi Sharma" });
    bad(refundRequestRequest, { ...base, payeeRelation: "Son" });
  });
  it("never takes an amount", () => {
    for (const k of ["amountPaise", "amount", "creditPaise"]) bad(refundRequestRequest, { ...base, [k]: 100 });
    bad(refundRequestRequest, { ...base, payeeName: "R".repeat(101), payeeRelation: "Son" });
  });
});

const step = { code: "LEFT", label: "Patient left", done: false, at: null, by: null, dueDate: null, overdue: false };
const record = {
  id: ID,
  version: 0,
  admissionId: ID2,
  ipNo: "IP-2627-000001",
  kind: "LAMA",
  status: "RECORDED",
  patient,
  department: { id: ID, name: "Medicine" },
  ward: null,
  bed: { id: ID, code: "B1" },
  recordedBy: person,
  recordedAt: T,
  eventAt: T,
  endedAt: null,
  dues: { status: "OUTSTANDING", balancePaise: -12500 },
  withdrawal: null,
  voided: null,
  lama: {
    counsellingDone: true,
    counselledBy: person,
    risksExplained: "r",
    reasonCategory: "FINANCIAL",
    reasonText: "t",
    formSignedBy: "PATIENT",
    patientUnableToSign: false,
    signerName: null,
    signerRelation: null,
    patientAgeYears: 40,
    witness: person,
    formSignedAt: T,
    paperFormNo: null,
  },
  referral: null,
  abscond: null,
  death: null,
  steps: [step],
  openSteps: ["LEFT"],
  reviewId: ID,
  youCan: {
    withdraw: true,
    patientLeft: true,
    acknowledge: false,
    signCertificate: false,
    amendCertificate: false,
    recordRelativesInformed: false,
    recordBodyLeft: false,
    recordBodyHandover: false,
    recordRegistrarReport: false,
    proposeVoid: false,
    printLamaForm: true,
    printReferralLetter: false,
    printCertificate: false,
    printDeathSummary: false,
  },
};
describe("answer shapes", () => {
  it("an end record answer needs every named field and carries money as whole paise", () => {
    ok(endRecordAnswer, { endRecord: record });
    ok(admissionEndRecordAnswer, { endRecord: null, youCan: record.youCan });
    for (const k of Object.keys(record)) {
      const { [k]: _gone, ...rest } = record;
      bad(endRecordAnswer, { endRecord: rest });
    }
    for (const h of [1.5, "100", NaN, Infinity, null, 2 ** 53]) bad(endRecordAnswer, { endRecord: { ...record, dues: { ...record.dues, balancePaise: h } } });
    bad(endRecordAnswer, { endRecord: { ...record, kind: "DISCHARGED" } });
    bad(endRecordAnswer, { endRecord: { ...record, status: "DONE" } });
    bad(endRecordAnswer, { endRecord: { ...record, steps: [{ ...step, code: "NOPE" }] } });
  });
  it("Stay ends rows need their steps and flags", () => {
    const row = {
      endRecordId: ID,
      admissionId: ID2,
      ipNo: "IP-2627-000001",
      kind: "DEATH",
      status: "ENDED",
      patient,
      department: { id: ID, name: "Medicine" },
      ward: null,
      bed: null,
      eventAt: T,
      recordedAt: T,
      endedAt: T,
      medicoLegal: true,
      steps: [step],
      openSteps: ["REGISTRAR_REPORTED"],
      acknowledged: null,
      registrarDueDate: "2027-01-10",
      registrarState: "DUE",
      youCan: { openChart: true, openRecord: true, acknowledge: false },
    };
    const answer = { now: T, refreshSeconds: 60, view: "RECENT", units: [], departments: [], rows: [row] };
    ok(stayEndsAnswer, answer);
    bad(stayEndsAnswer, { ...answer, rows: [{ ...row, registrarState: "LATE" }] });
    bad(stayEndsAnswer, { ...answer, rows: [{ ...row, registrarDueDate: "2027-02-30" }] });
    bad(stayEndsAnswer, { ...answer, refreshSeconds: 0 });
  });
  it("Dues rows carry paise as whole numbers, null before the final bill", () => {
    const row = {
      admissionId: ID,
      ipNo: "IP-2627-000001",
      patient: { id: ID, uhid: "U1", fullName: "P" },
      endKind: "DISCHARGED",
      endedAt: T,
      daysSinceEnd: 3,
      state: "AMOUNT_DUE",
      payerKind: "CASH",
      finalBill: { id: ID, number: "FB-2627-000001", current: true },
      amountDuePaise: 4500,
      credit: null,
      youCan: { openBill: true },
    };
    ok(duesAnswer, { now: T, rows: [row], nextCursor: null });
    ok(duesAnswer, { now: T, rows: [{ ...row, state: "FINAL_BILL_NOT_MADE", finalBill: null, amountDuePaise: null }], nextCursor: "c" });
    for (const h of [1.5, -1, "45", NaN, 2 ** 53]) bad(duesAnswer, { now: T, rows: [{ ...row, amountDuePaise: h }], nextCursor: null });
    bad(duesAnswer, { now: T, rows: [{ ...row, daysSinceEnd: -1 }], nextCursor: null });
  });
  it("the deceased mark has an instant, a date and a source", () => {
    ok(deceasedMark, { at: T, date: "2026-12-20", source: "ED_DEATH" });
    bad(deceasedMark, { at: T, date: "2026-12-20", source: "OPD" });
    bad(deceasedMark, { at: T, date: "20-12-2026", source: "ED_DEATH" });
    bad(deceasedMark, { date: "2026-12-20", source: "ED_DEATH" });
  });
});
