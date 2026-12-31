import { describe, expect, it } from "vitest";
import {
  acceptMissingRequest,
  admissionIdParams,
  cancelReleaseRequest,
  chartListAnswer,
  changedAfterClosure,
  chartListQuery,
  closeChartRequest,
  codeSearchQuery,
  codingRequest,
  createReleaseRequest,
  deficienciesAnswer,
  deficienciesQuery,
  manualItemsRequest,
  receiveFileRequest,
  recordAnswer,
  recordReleaseRequest,
  releaseAnswer,
  releaseIdParams,
  releaseListAnswer,
  releasePatientSearchRequest,
  releaseSearchRequest,
  releaseSlip,
  reopenProposalRequest,
  retentionProposalRequest,
  retentionRulesAnswer,
} from "./records.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const ID2 = "7f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b12";
const NOW = "2026-12-21T05:00:00.000Z";
const ok = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(schema.safeParse(v).error?.issues)).toBe(true);
const bad = (schema, v) => expect(schema.safeParse(v).success).toBe(false);
const HOSTILE = ["", " ", "\u202Eabc", "a\u0000b", "<script>", null, 0, -1, 1e21, {}, [], true];

describe("every request is strict", () => {
  const cases = [
    [receiveFileRequest, { receivedOn: "2026-12-21", version: 0 }],
    [manualItemsRequest, { paperPagesFiled: true, version: 1 }],
    [acceptMissingRequest, { itemId: "DEATH_SUMMARY_SIGNED", reason: "The body left before the summary was written", version: 1 }],
    [codingRequest, { principal: "J06.9", version: 1 }],
    [closeChartRequest, { version: 2 }],
    [reopenProposalRequest, { reason: "A late lab amendment must be reviewed", version: 2 }],
    [deficienciesQuery, {}],
    [codeSearchQuery, { q: "fracture" }],
    [releasePatientSearchRequest, { text: "Rawat" }],
    [releaseSearchRequest, {}],
    [cancelReleaseRequest, { reason: "Asked by mistake", version: 0 }],
    [recordReleaseRequest, { mode: "POST", copies: 3, receivedBy: "A Person", version: 1 }],
    [chartListQuery, {}],
  ];
  it.each(cases.map((c, i) => [i, ...c]))("%i accepts its shape and refuses an extra key, a status, a retention date or an approver", (_i, schema, valid) => {
    ok(schema, valid);
    for (const extra of [{ status: "CLOSED" }, { retainUntil: "2030-01-01" }, { closureNo: 3 }, { approvedBy: ID }, { releasedAt: NOW }, { number: "RL-1" }, { price: 5 }]) bad(schema, { ...valid, ...extra });
  });
  it("params are strict uuids", () => {
    ok(admissionIdParams, { admissionId: ID.toUpperCase() });
    expect(admissionIdParams.parse({ admissionId: ID.toUpperCase() }).admissionId).toBe(ID);
    for (const v of ["", "1", "../x", ID + "x", null, 5]) {
      bad(admissionIdParams, { admissionId: v });
      bad(releaseIdParams, { id: v });
    }
    bad(releaseIdParams, { id: ID, extra: 1 });
  });
  it("a missing or hostile version is refused", () => {
    for (const v of [-1, 1.5, 2 ** 31, "1", NaN, null, undefined]) bad(closeChartRequest, { version: v });
  });
});

describe("chart list query", () => {
  it("defaults to the To do tab and checks each filter", () => {
    expect(chartListQuery.parse({}).tab).toBe("TO_DO");
    ok(chartListQuery, { tab: "DUE_REVIEW", departmentId: ID, endKind: "DEATH", endedFrom: "2026-12-01", endedTo: "2026-12-21", overdue: "true", cursor: "abc" });
    for (const q of [{ tab: "ALL" }, { departmentId: "x" }, { endKind: "FLED" }, { endedFrom: "2026-02-30" }, { endedFrom: "21-12-2026" }, { overdue: "yes" }, { overdue: true }, { cursor: "x".repeat(101) }]) bad(chartListQuery, q);
    bad(chartListQuery, { endedFrom: "2026-12-21", endedTo: "2026-12-20" });
    ok(chartListQuery, { endedFrom: "2026-12-21", endedTo: "2026-12-21" });
  });
});

describe("receive, manual items, exceptions, reopen", () => {
  it("receivedOn is a real date", () => {
    for (const v of ["2026-02-29", "2026-13-01", "today", "", null, 20261221]) bad(receiveFileRequest, { receivedOn: v, version: 0 });
    ok(receiveFileRequest, { receivedOn: "2028-02-29", version: 0 });
  });
  it("paperPagesFiled is a boolean", () => {
    for (const v of ["true", 1, null, undefined]) bad(manualItemsRequest, { paperPagesFiled: v, version: 0 });
  });
  it("accept as missing needs a known item and 20 characters after collapsing", () => {
    const base = { itemId: "ORDERS_RESOLVED", version: 1 };
    ok(acceptMissingRequest, { ...base, reason: "x".repeat(20) });
    bad(acceptMissingRequest, { ...base, reason: "x".repeat(19) });
    bad(acceptMissingRequest, { ...base, reason: `${"x".repeat(10)}${" ".repeat(30)}${"y".repeat(5)}` });
    bad(acceptMissingRequest, { ...base, reason: "x".repeat(501) });
    for (const id of ["CODING", "coding", "", null, "__proto__", "constructor"]) bad(acceptMissingRequest, { itemId: id, reason: "x".repeat(25), version: 1 });
    for (const r of HOSTILE) bad(acceptMissingRequest, { ...base, reason: r });
  });
  it("reopen needs a reason of 20 characters", () => {
    bad(reopenProposalRequest, { reason: "too short", version: 1 });
    bad(reopenProposalRequest, { reason: "x".repeat(20) });
    ok(reopenProposalRequest, { reason: "x".repeat(20), version: 1 });
  });
});

describe("coding", () => {
  it("defaults the parts and normalises codes to upper case", () => {
    const c = codingRequest.parse({ principal: " j06.9 ", secondary: ["i10"], version: 0 });
    expect(c.principal).toBe("J06.9");
    expect(c.secondary).toEqual(["I10"]);
    expect(c.externalCause).toBeNull();
    expect(c.procedures).toEqual([]);
  });
  it("refuses malformed codes", () => {
    for (const v of ["J06.", "J0", "JJ6.9", "06.9", "J06.999", "J06 9", "J06.9; DROP", "", "ICD", 5, {}]) bad(codingRequest, { principal: v, version: 0 });
  });
  it("refuses repeats, the principal also secondary and more than 20 secondary or procedures", () => {
    bad(codingRequest, { principal: "J06.9", secondary: ["J06.9"], version: 0 });
    bad(codingRequest, { secondary: ["I10", "I10"], version: 0 });
    const many = Array.from({ length: 21 }, (_, i) => `A${String(i).padStart(2, "0")}`);
    bad(codingRequest, { secondary: many, version: 0 });
    ok(codingRequest, { secondary: many.slice(0, 20), version: 0 });
    const procs = Array.from({ length: 21 }, (_, i) => ({ code: `P${i}X`, doneOn: "2026-12-01" }));
    bad(codingRequest, { procedures: procs, version: 0 });
    ok(codingRequest, { procedures: procs.slice(0, 20), version: 0 });
    bad(codingRequest, { procedures: [{ code: "P1X", doneOn: "2026-12-01" }, { code: "p1x", doneOn: "2026-12-01" }], version: 0 });
  });
  it("procedures need a code, a real date and may name an OT case", () => {
    ok(codingRequest, { procedures: [{ code: "0SR9019", doneOn: "2026-12-01", otCaseId: ID }], version: 0 });
    for (const p of [{ code: "", doneOn: "2026-12-01" }, { code: "P1X", doneOn: "2026-02-30" }, { code: "P1X" }, { code: "P1X", doneOn: "2026-12-01", otCaseId: "x" }, { code: "P1X", doneOn: "2026-12-01", price: 1 }, { code: "x y", doneOn: "2026-12-01" }, { code: "P1X;--", doneOn: "2026-12-01" }]) bad(codingRequest, { procedures: [p], version: 0 });
  });
  it("a draft's code-range problems are not decided here, only structure", () => {
    ok(codingRequest, { principal: "S72.0", version: 0 });
    bad(codingRequest, { principal: "S72.0", externalCause: "T98.0", version: 0 });
    bad(codingRequest, { underlyingCause: "I21.9", secondary: "I10", version: 0 });
  });
});

describe("releases", () => {
  const stay = { admissionId: ID, documents: ["DISCHARGE_SUMMARY"] };
  const patient = {
    patientId: ID2,
    items: [stay],
    requesterKind: "PATIENT",
    requesterName: "Meena Rawat",
    idProof: { type: "AADHAAR", last4: "1234" },
    purpose: "Second opinion",
    legalBasis: "PATIENT_REQUEST",
  };
  it("accepts a patient's own request and defaults the optional parts", () => {
    const r = createReleaseRequest.parse(patient);
    expect(r.relation).toBeNull();
    expect(r.evidence).toEqual({ reference: null, date: null, authority: null, officer: null });
  });
  it("refuses unknown keys, a status, an approver or a request number", () => {
    for (const extra of [{ status: "APPROVED" }, { approvedBy: ID }, { number: "RL-1" }, { needsMs: false }, { requestedAt: NOW }]) bad(createReleaseRequest, { ...patient, ...extra });
    bad(createReleaseRequest, { ...patient, idProof: { type: "AADHAAR", last4: "1234", number: "123412341234" } });
  });
  it("never accepts a full ID number", () => {
    for (const last4 of ["123412341234", "12345", "123", "12 3", "", "\u202E123"]) bad(createReleaseRequest, { ...patient, idProof: { type: "AADHAAR", last4 } });
    bad(createReleaseRequest, { ...patient, idProof: { type: "AADHAAR", last4: "12AB" } });
    ok(createReleaseRequest, { ...patient, idProof: { type: "PASSPORT", last4: "12AB" } });
  });
  it("needs stays and documents, without repeats", () => {
    bad(createReleaseRequest, { ...patient, items: [] });
    bad(createReleaseRequest, { ...patient, items: [{ admissionId: ID, documents: [] }] });
    bad(createReleaseRequest, { ...patient, items: [{ admissionId: ID, documents: ["LAB_REPORTS", "LAB_REPORTS"] }] });
    bad(createReleaseRequest, { ...patient, items: [{ admissionId: ID, documents: ["MEDICO_LEGAL_FILE"] }] });
    bad(createReleaseRequest, { ...patient, items: [stay, { admissionId: ID.toUpperCase(), documents: ["LAB_REPORTS"] }] });
    bad(createReleaseRequest, { ...patient, items: Array.from({ length: 11 }, (_, i) => ({ admissionId: `6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b${String(i).padStart(2, "0")}`, documents: ["LAB_REPORTS"] })) });
  });
  it("applies the requester-to-basis rules", () => {
    bad(createReleaseRequest, { ...patient, legalBasis: "COURT_ORDER" });
    bad(createReleaseRequest, { ...patient, requesterKind: "RELATIVE", legalBasis: "PATIENT_CONSENT", evidence: { reference: "C1", date: "2026-12-01" } });
    ok(createReleaseRequest, { ...patient, requesterKind: "RELATIVE", relation: "Son", legalBasis: "PATIENT_CONSENT", evidence: { reference: "C1", date: "2026-12-01" } });
    bad(createReleaseRequest, { ...patient, requesterKind: "RELATIVE", relation: "Son", legalBasis: "PATIENT_CONSENT", evidence: { reference: "C1" } });
    ok(createReleaseRequest, { ...patient, requesterKind: "INSURER", idProof: null, requesterName: "Star TPA", legalBasis: "PATIENT_CONSENT", evidence: { reference: "C1", date: "2026-12-01" } });
    bad(createReleaseRequest, { ...patient, requesterKind: "POLICE", idProof: null, legalBasis: "POLICE_REQUISITION", evidence: { reference: "R1", date: "2026-12-01", authority: "Station" } });
    ok(createReleaseRequest, { ...patient, requesterKind: "POLICE", idProof: null, legalBasis: "POLICE_REQUISITION", evidence: { reference: "R1", date: "2026-12-01", authority: "Station", officer: "SI Rao" } });
    bad(createReleaseRequest, { ...patient, requesterKind: "COURT", idProof: null, legalBasis: "COURT_ORDER", evidence: { reference: "O1", date: "2026-02-30", authority: "Court" } });
    bad(createReleaseRequest, { ...patient, evidence: { reference: "x1" } });
    bad(createReleaseRequest, { ...patient, idProof: null });
  });
  it("hostile text fields are refused", () => {
    for (const v of ["", " ", "\u202Eabc", "a\u0000b", "x".repeat(101), null, 5]) bad(createReleaseRequest, { ...patient, requesterName: v });
    for (const v of ["", "\u202Eabc", "x".repeat(301), null]) bad(createReleaseRequest, { ...patient, purpose: v });
    bad(createReleaseRequest, { ...patient, patientId: "1 OR 1=1" });
  });
  it("search takes statuses, a patient text and a date range", () => {
    ok(releaseSearchRequest, { statuses: ["REFUSED", "CANCELLED"], patientText: "Rawat", requesterKind: "INSURER", requestedFrom: "2026-12-01", requestedTo: "2026-12-21", cursor: "c" });
    for (const q of [{ statuses: [] }, { statuses: ["DONE"] }, { statuses: "REQUESTED" }, { patientText: "a" }, { patientText: "\u202Eab" }, { requesterKind: "X" }, { requestedFrom: "2026-12-21", requestedTo: "2026-12-01" }]) bad(releaseSearchRequest, q);
  });
  it("recording a release needs the receiver, and an ID proof exactly for a release in person", () => {
    const base = { mode: "IN_PERSON", copies: 12, receivedBy: "Meena Rawat", receivedIdProof: { type: "AADHAAR", last4: "1234" }, version: 1 };
    ok(recordReleaseRequest, base);
    bad(recordReleaseRequest, { ...base, receivedIdProof: null });
    bad(recordReleaseRequest, { ...base, mode: "POST" });
    ok(recordReleaseRequest, { ...base, mode: "POST", receivedIdProof: null });
    for (const copies of [0, -1, 1.5, 5001, "3", null]) bad(recordReleaseRequest, { ...base, copies });
    for (const mode of ["COURIER", "", null]) bad(recordReleaseRequest, { ...base, mode });
    bad(recordReleaseRequest, { ...base, receivedBy: "" });
  });
  it("cancel needs a short reason", () => {
    bad(cancelReleaseRequest, { reason: "no", version: 0 });
    ok(cancelReleaseRequest, { reason: "wrong patient", version: 0 });
  });
});

describe("retention proposal", () => {
  const base = { class: "GENERAL", hold: false, years: 12, effectiveFrom: "2027-01-01", reason: "Policy updated" };
  it("accepts a rule and refuses broken ones", () => {
    ok(retentionProposalRequest, base);
    ok(retentionProposalRequest, { class: "MLC", hold: true, effectiveFrom: "2027-01-01", reason: "Held" });
    ok(retentionProposalRequest, { class: "MINOR", hold: false, years: 10, minorUntilAge: 21, effectiveFrom: "2027-01-01", reason: "Policy" });
    for (const p of [{ years: 0 }, { years: 101 }, { years: 1.5 }, { years: null }, { hold: true }, { class: "MINOR" }, { minorUntilAge: 21 }, { class: "OTHER" }, { effectiveFrom: "2027-02-30" }, { reason: "" }, { reason: "ab" }, { approvedAt: NOW }]) bad(retentionProposalRequest, { ...base, ...p });
    bad(retentionProposalRequest, { class: "MINOR", hold: false, years: 10, minorUntilAge: 17, effectiveFrom: "2027-01-01", reason: "Policy" });
  });
});

describe("answers", () => {
  const person = { staffId: "s1", fullName: "A B" };
  const patient = { id: "p1", uhid: "U1", fullName: "P Q", sex: "F", ageText: "30 years", ageYears: 30 };
  const dept = { id: "d1", name: "Medicine" };
  const row = {
    admissionId: ID, ipNo: "IP-1", patient: { id: "p1", uhid: "U1", fullName: "P Q" }, department: dept, consultant: person, endKind: "DISCHARGED", endedAt: NOW, daysSinceEnd: 2,
    overdue: false, status: "NOT_STARTED", completeness: { resolved: 3, total: 5 }, coded: false, medicoLegal: false, closedAt: null, retainUntil: null, retentionHold: false, changedAfterClosure: false,
  };
  const item = { id: "GENERAL_CONSENT", label: "General consent recorded", status: "ok", owner: "NURSE", detail: null, manual: false, fixAt: null, accepted: null };
  const view = {
    admissionId: ID, ipNo: "IP-1", patient, department: dept, consultant: person, ward: null, bed: null, admittedAt: NOW, endKind: "DEATH", endedAt: NOW, daysSinceEnd: 1, overdue: false, medicoLegal: true,
    chart: { id: null, status: "NOT_STARTED", version: 0, fileReceivedOn: null, fileReceivedBy: null, closureNo: 0, closedAt: null, closedBy: null, retentionClass: null, retainUntil: null, retentionHold: false, retentionRuleId: null },
    completeness: { items: [item], resolved: 1, total: 1 },
    coding: { principal: null, secondary: [], externalCause: null, underlyingCause: null, procedures: [] },
    suggestions: { provisional: null, finalDiagnoses: [], deathCause: null, procedures: [] },
    history: [], changedAfterClosure: [], reopenPending: null, blockers: [{ code: "ITEMS_OPEN", text: "x" }],
    youCan: { receive: true, tickManual: true, acceptMissing: true, saveCoding: true, close: false, proposeReopen: false, openChart: true },
  };
  const release = {
    id: ID, version: 0, number: "RL-2627-000001", status: "REQUESTED", origin: "RECORDS", patient, requesterKind: "PATIENT", requesterName: "P Q", relation: null, idProof: { type: "AADHAAR", last4: "1234" }, purpose: "x",
    legalBasis: "PATIENT_REQUEST", evidence: { reference: null, date: null, authority: null, officer: null },
    items: [{ admissionId: ID, ipNo: "IP-1", endKind: "DISCHARGED", endedAt: NOW, medicoLegal: false, documents: ["FULL_FILE"] }], needsMs: false, requestedBy: person, requestedAt: NOW, approvalRequestId: null,
    decision: null, cancelled: null, released: null, youCan: { cancel: true, record: false, printSlip: false },
  };
  it("the chart list, the record, deficiencies, releases and retention read their documented fields", () => {
    ok(chartListAnswer, { now: NOW, today: "2026-12-21", refreshSeconds: 60, tab: "TO_DO", counts: { TO_DO: 1, READY: 0, CLOSED: 0, CHANGED: 0, DUE_REVIEW: 0 }, departments: [dept], rows: [row], nextCursor: null });
    ok(recordAnswer, { chart: view });
    ok(deficienciesAnswer, { now: NOW, rows: [{ admissionId: ID, ipNo: "IP-1", patient: row.patient, department: dept, endedAt: NOW, daysSinceEnd: 4, overdue: false, items: [{ id: "ROUND_NOTE_SIGNED", label: "x", owner: "DOCTOR", fixAt: null }] }], nextCursor: null });
    ok(releaseAnswer, { release });
    ok(releaseListAnswer, { now: NOW, rows: [release], nextCursor: null });
    ok(releaseSlip, { release: { ...release, status: "RELEASED", released: { at: NOW, mode: "POST", copies: 3, receivedBy: "X Y", receivedIdProof: null, by: person } }, printedAt: NOW, printedBy: person });
    ok(retentionRulesAnswer, { rules: [], inForce: [{ id: "r1", class: "MLC", years: null, minorUntilAge: null, hold: true, effectiveFrom: "2020-01-01", approvedAt: NOW, approvedBy: null }] });
  });
  it("a missing documented field fails (screens read only what the contract names)", () => {
    const { youCan: _youCan, ...noYouCan } = view;
    bad(recordAnswer, { chart: noYouCan });
    bad(chartListAnswer, { now: NOW, today: "2026-12-21", refreshSeconds: 30, tab: "TO_DO", counts: {}, departments: [], rows: [], nextCursor: null });
    bad(releaseAnswer, { release: { ...release, status: "PENDING" } });
    bad(recordAnswer, { chart: { ...view, endKind: "FLED" } });
  });
});

describe("changed after closure (MR-A7)", () => {
  const change = { kind: "LAB_REPORT", reportId: "r1", test: "CBC", versionNo: 2, changedAt: "2026-12-21T10:00:00.000Z", by: { staffId: "s1", fullName: "A B" } };
  it("accepts a releaser whose staff record is unknown (staffId null, name Unknown), which the server sends", () => {
    expect(changedAfterClosure.safeParse({ ...change, by: { staffId: null, fullName: "Unknown" } }).success).toBe(true);
    expect(changedAfterClosure.safeParse(change).success).toBe(true);
    expect(changedAfterClosure.safeParse({ ...change, by: { fullName: "Unknown" } }).success).toBe(false);
  });
});
