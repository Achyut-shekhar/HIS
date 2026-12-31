import { describe, expect, it } from "vitest";
import {
  caseAnswer,
  caseEventRequest,
  caseIdParams,
  caseListAnswer,
  caseSearchRequest,
  closeClaimRequest,
  deductionsQuery,
  eligibilityRequest,
  outstandingAnswer,
  payerCreditFromCaseRequest,
  payerRuleRequest,
  priceListIdParams,
} from "./insurance.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const at = "2026-03-10T10:00:00.000Z";
const base = { version: 2, occurredAt: at };
const ok = (schema, v) => schema.safeParse(v).success;

const elig = {
  version: 0,
  payerId: ID,
  policyNumber: "POL/2026-1234",
  memberName: "Meena Rawat",
  relationship: "SPOUSE",
  policyValidUntil: "2027-03-31",
  idProof: { type: "AADHAAR", last4: "1234" },
  consentSignedOn: "2026-03-10",
};

describe("params and search", () => {
  it("ids are uuids; the search is a body with an enum tab", () => {
    for (const bad of ["", "x", ID + "1", null, undefined]) {
      expect(ok(caseIdParams, { id: bad }), String(bad)).toBe(false);
      expect(ok(priceListIdParams, { priceListId: bad }), String(bad)).toBe(false);
    }
    expect(caseSearchRequest.parse({}).tab).toBe("TO_ACT");
    expect(ok(caseSearchRequest, { text: "Meena", tab: "CLAIMS", payerId: ID })).toBe(true);
    for (const bad of [{ text: "a" }, { text: "a".repeat(61) }, { text: "ab\u202Ec" }, { tab: "ALL" }, { payerId: "x" }, { policyNumber: "1234" }, { cursor: "x".repeat(101) }]) expect(ok(caseSearchRequest, bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("eligibility", () => {
  it("accepts a full form and defaults the optional fields to null", () => {
    const r = eligibilityRequest.parse(elig);
    expect(r).toMatchObject({ sumInsuredPaise: null, coPayPercent: null, eligibleBedClass: null, eligibleRoomRentPaise: null, policyWarningAcknowledged: false });
  });
  it("policy number: 4 to 40 characters of the allowed set", () => {
    for (const policyNumber of ["abc", "a".repeat(41), "AB<script>", "12\u200B34", "", null, 1234, "A\u0000B1"]) expect(ok(eligibilityRequest, { ...elig, policyNumber }), String(policyNumber)).toBe(false);
    for (const policyNumber of ["AB12", "  P  1234  ", "A".repeat(40)]) expect(ok(eligibilityRequest, { ...elig, policyNumber }), policyNumber).toBe(true);
  });
  it("the ID proof is its kind and exactly 4 characters, never the full number", () => {
    for (const idProof of [{ type: "AADHAAR", last4: "123456789012" }, { type: "AADHAAR", last4: "12A4" }, { type: "PAN", last4: "AB1" }, { type: "BADGE", last4: "ABCD" }, { type: "PAN", last4: "AB 1" }, { type: "PAN" }, { last4: "ABCD" }, { type: "PAN", last4: "ABCD", number: "ABCDE1234F" }, null, "ABCD"]) {
      expect(ok(eligibilityRequest, { ...elig, idProof }), JSON.stringify(idProof)).toBe(false);
    }
    expect(ok(eligibilityRequest, { ...elig, idProof: { type: "PAN", last4: "4F1A" } })).toBe(true);
    expect(ok(eligibilityRequest, { ...elig, idProofNumber: "123412341234" })).toBe(false);
  });
  it("co-pay 0 to 100, amounts whole paise, class or room rent but not both", () => {
    for (const coPayPercent of [-1, 101, 12.5, "10", Number.NaN]) expect(ok(eligibilityRequest, { ...elig, coPayPercent }), String(coPayPercent)).toBe(false);
    for (const coPayPercent of [0, 100, null]) expect(ok(eligibilityRequest, { ...elig, coPayPercent }), String(coPayPercent)).toBe(true);
    for (const sumInsuredPaise of [0, -5, 1.5, 1_000_000_001, "5"]) expect(ok(eligibilityRequest, { ...elig, sumInsuredPaise }), String(sumInsuredPaise)).toBe(false);
    expect(ok(eligibilityRequest, { ...elig, eligibleBedClass: "PRIVATE" })).toBe(true);
    expect(ok(eligibilityRequest, { ...elig, eligibleRoomRentPaise: 300000 })).toBe(true);
    expect(ok(eligibilityRequest, { ...elig, eligibleBedClass: "PRIVATE", eligibleRoomRentPaise: 300000 })).toBe(false);
    expect(ok(eligibilityRequest, { ...elig, eligibleBedClass: "SUITE" })).toBe(false);
  });
  it("dates are real, the member and the version are required", () => {
    for (const policyValidUntil of ["2027-02-30", "31/03/2027", "", null]) expect(ok(eligibilityRequest, { ...elig, policyValidUntil }), String(policyValidUntil)).toBe(false);
    expect(ok(eligibilityRequest, { ...elig, consentSignedOn: "2026-13-01" })).toBe(false);
    expect(ok(eligibilityRequest, { ...elig, memberName: "A" })).toBe(false);
    expect(ok(eligibilityRequest, { ...elig, relationship: "FRIEND" })).toBe(false);
    const { version, ...noVersion } = elig;
    expect(version).toBe(0);
    expect(ok(eligibilityRequest, noVersion)).toBe(false);
    expect(ok(eligibilityRequest, { ...elig, status: "ELIGIBILITY" })).toBe(false);
  });
});

describe("one strict body per step kind", () => {
  const pre = { kind: "PREAUTH_SENT", ...base, requestedPaise: 25_000_000, provisionalDiagnosis: "Cholelithiasis", plannedTreatment: "Laparoscopic cholecystectomy", expectedDays: 3, reference: "PA-889", howSent: "PORTAL", documents: ["PREAUTH_FORM", "ID_AND_CARD_COPIES"] };
  const steps = {
    PREAUTH_SENT: pre,
    QUERY_RECEIVED: { kind: "QUERY_RECEIVED", ...base, question: "Please send the CT report" },
    QUERY_ANSWERED: { kind: "QUERY_ANSWERED", ...base, answer: "CT report attached", documents: ["RADIOLOGY_REPORTS"] },
    APPROVED: { kind: "APPROVED", ...base, approvedPaise: 20_000_000, reference: "AP-1" },
    DENIED: { kind: "DENIED", ...base, reason: "Waiting period not served" },
    ENHANCEMENT_SENT: { kind: "ENHANCEMENT_SENT", ...base, requestedPaise: 30_000_000, reason: "ICU stay needed", howSent: "EMAIL", documents: ["ESTIMATE"] },
    FINAL_SENT: { kind: "FINAL_SENT", ...base, howSent: "NHCX", documents: ["DISCHARGE_SUMMARY", "FULL_FILE"] },
    FINAL_RECEIVED: { kind: "FINAL_RECEIVED", ...base, approvedPaise: 28_000_000, reference: "FA-7" },
    CLAIM_SUBMITTED: { kind: "CLAIM_SUBMITTED", ...base, claimNumber: "CL-100", howSent: "PORTAL", documents: ["CLAIM_FORM"] },
    PAYMENT_RECEIVED: { kind: "PAYMENT_RECEIVED", version: 4, amountPaise: 1_000_000, receivedOn: "2026-03-10", paymentReference: "UTR123456" },
    DEDUCTION: { kind: "DEDUCTION", ...base, amountPaise: 50_000, reasonCode: "CO_PAY" },
    CLAIM_REJECTED: { kind: "CLAIM_REJECTED", ...base, reason: "Policy lapsed" },
  };
  it("every kind parses, and every one refuses an unknown key", () => {
    for (const [kind, body] of Object.entries(steps)) {
      expect(ok(caseEventRequest, body), kind).toBe(true);
      expect(ok(caseEventRequest, { ...body, status: "SETTLED" }), kind).toBe(false);
      expect(ok(caseEventRequest, { ...body, outstandingPaise: 0 }), kind).toBe(false);
      expect(ok(caseEventRequest, { ...body, version: undefined }), kind).toBe(false);
    }
  });
  it("an unknown or missing kind is refused", () => {
    for (const kind of ["ELIGIBILITY", "CLOSED", "", "preauth_sent", null, undefined, 5]) expect(ok(caseEventRequest, { ...pre, kind }), String(kind)).toBe(false);
  });
  it("defaults: no co-pay and no non-payable amount, an empty answer pack", () => {
    expect(caseEventRequest.parse(steps.FINAL_RECEIVED)).toMatchObject({ coPayPaise: 0, nonPayablePaise: 0, note: null });
    expect(caseEventRequest.parse(steps.QUERY_ANSWERED).medicoLegalReleaseId).toBeNull();
    expect(caseEventRequest.parse({ ...steps.QUERY_ANSWERED, documents: undefined }).documents).toEqual([]);
  });
  it("amounts are whole paise from 1 (a co-pay from 0), at the cap", () => {
    for (const amountPaise of [0, -1, 1.5, "5", null, 1_000_000_001, Number.NaN, Infinity]) expect(ok(caseEventRequest, { ...steps.PAYMENT_RECEIVED, amountPaise }), String(amountPaise)).toBe(false);
    expect(ok(caseEventRequest, { ...steps.PAYMENT_RECEIVED, amountPaise: 1 })).toBe(true);
    expect(ok(caseEventRequest, { ...steps.PAYMENT_RECEIVED, amountPaise: 1_000_000_000 })).toBe(true);
    for (const requestedPaise of [0, -1, 0.5]) expect(ok(caseEventRequest, { ...pre, requestedPaise })).toBe(false);
    expect(ok(caseEventRequest, { ...steps.FINAL_RECEIVED, coPayPaise: 0, nonPayablePaise: 0 })).toBe(true);
    expect(ok(caseEventRequest, { ...steps.FINAL_RECEIVED, coPayPaise: -1 })).toBe(false);
  });
  it("times are instants with an offset; a payment is dated by a real day", () => {
    for (const occurredAt of ["2026-03-10", "2026-03-10 10:00", "yesterday", "", null, 5]) expect(ok(caseEventRequest, { ...steps.APPROVED, occurredAt }), String(occurredAt)).toBe(false);
    expect(ok(caseEventRequest, { ...steps.APPROVED, occurredAt: "2026-03-10T15:30:00+05:30" })).toBe(true);
    for (const receivedOn of ["2026-02-30", "10/03/2026", "", null]) expect(ok(caseEventRequest, { ...steps.PAYMENT_RECEIVED, receivedOn }), String(receivedOn)).toBe(false);
    expect(ok(caseEventRequest, { ...steps.PAYMENT_RECEIVED, occurredAt: at })).toBe(false);
  });
  it("document steps list known kinds, once each; the steps that must name one do", () => {
    for (const documents of [[], ["PASSPORT"], ["ESTIMATE", "ESTIMATE"], "ESTIMATE", [null]]) expect(ok(caseEventRequest, { ...pre, documents }), JSON.stringify(documents)).toBe(false);
    expect(ok(caseEventRequest, { ...steps.QUERY_ANSWERED, documents: [] })).toBe(true);
    expect(ok(caseEventRequest, { ...steps.FINAL_SENT, documents: [] })).toBe(false);
    expect(ok(caseEventRequest, { ...steps.CLAIM_SUBMITTED, documents: undefined })).toBe(false);
    expect(ok(caseEventRequest, { ...pre, medicoLegalReleaseId: ID })).toBe(true);
    expect(ok(caseEventRequest, { ...pre, medicoLegalReleaseId: "x" })).toBe(false);
  });
  it("pre-authorisation: ICD-10 code shape, expected days, how sent", () => {
    expect(caseEventRequest.parse({ ...pre, diagnosisCode: " k80.2 " }).diagnosisCode).toBe("K80.2");
    for (const diagnosisCode of ["K8", "KK80", "80.2", "K80.123"]) expect(ok(caseEventRequest, { ...pre, diagnosisCode }), diagnosisCode).toBe(false);
    for (const expectedDays of [0, 366, 1.5, "3"]) expect(ok(caseEventRequest, { ...pre, expectedDays }), String(expectedDays)).toBe(false);
    expect(ok(caseEventRequest, { ...pre, howSent: "FAX" })).toBe(false);
    expect(ok(caseEventRequest, { ...pre, reference: "R".repeat(41) })).toBe(false);
    expect(ok(caseEventRequest, { ...pre, reference: "" })).toBe(false);
    expect(ok(caseEventRequest, { ...pre, provisionalDiagnosis: "ab" })).toBe(false);
  });
  it("a deduction names a reason from the list; Other needs a note", () => {
    expect(ok(caseEventRequest, { ...steps.DEDUCTION, reasonCode: "OTHER" })).toBe(false);
    expect(ok(caseEventRequest, { ...steps.DEDUCTION, reasonCode: "OTHER", note: "Consumables capped by the payer" })).toBe(true);
    expect(ok(caseEventRequest, { ...steps.DEDUCTION, reasonCode: "MADE_UP" })).toBe(false);
    expect(ok(caseEventRequest, { ...steps.DEDUCTION, reasonCode: undefined })).toBe(false);
  });
  it("free text refuses hidden characters", () => {
    expect(ok(caseEventRequest, { ...steps.QUERY_RECEIVED, question: "Send the\u202Ereport" })).toBe(false);
    expect(ok(caseEventRequest, { ...steps.QUERY_RECEIVED, question: "a".repeat(1001) })).toBe(false);
    expect(ok(caseEventRequest, { ...steps.QUERY_RECEIVED, question: "ab" })).toBe(false);
  });
});

describe("close, credit, reports and rules", () => {
  it("close: a direct close or a write-off with a reason of 20 characters", () => {
    expect(closeClaimRequest.parse({ version: 3 }).writeOff).toBeNull();
    expect(ok(closeClaimRequest, { version: 3, writeOff: { amountPaise: 100, reason: "Payer rejected the claim; no appeal" } })).toBe(true);
    expect(ok(closeClaimRequest, { version: 3, writeOff: { amountPaise: 0, reason: "Deductions were the whole shortfall" } })).toBe(true);
    for (const writeOff of [{ amountPaise: -1, reason: "a".repeat(30) }, { amountPaise: 1.5, reason: "a".repeat(30) }, { amountPaise: 100, reason: "short" }, { amountPaise: 100 }, { reason: "a".repeat(30) }, { amountPaise: 100, reason: "a".repeat(30), approve: true }, "all"]) {
      expect(ok(closeClaimRequest, { version: 3, writeOff }), JSON.stringify(writeOff)).toBe(false);
    }
    expect(ok(closeClaimRequest, { writeOff: null })).toBe(false);
    expect(ok(closeClaimRequest, { version: 3, status: "CLOSED" })).toBe(false);
  });
  it("the credit from a case carries no amount, reason or reference", () => {
    expect(ok(payerCreditFromCaseRequest, { finalBillId: ID })).toBe(true);
    for (const extra of [{ amountPaise: 5 }, { reason: "PAYER_WILL_PAY" }, { payerReference: "X" }]) expect(ok(payerCreditFromCaseRequest, { finalBillId: ID, ...extra })).toBe(false);
    expect(ok(payerCreditFromCaseRequest, { finalBillId: "x" })).toBe(false);
  });
  it("month and upload days", () => {
    for (const month of ["2026-03", "1999-12"]) expect(ok(deductionsQuery, { month })).toBe(true);
    for (const month of ["2026-13", "2026-00", "2026-3", "202603", "2026-03-01", "", undefined, null]) expect(ok(deductionsQuery, { month }), String(month)).toBe(false);
    for (const claimUploadDays of [1, 7, 90]) expect(ok(payerRuleRequest, { claimUploadDays })).toBe(true);
    for (const claimUploadDays of [0, 91, -1, 7.5, "7", null, Number.NaN]) expect(ok(payerRuleRequest, { claimUploadDays }), String(claimUploadDays)).toBe(false);
    expect(ok(payerRuleRequest, { claimUploadDays: 7, priceListId: ID })).toBe(false);
  });
});

describe("answers", () => {
  it("the list, case and outstanding answers refuse a wrong shape", () => {
    expect(ok(caseListAnswer, {})).toBe(false);
    expect(ok(caseAnswer, { case: { id: ID } })).toBe(false);
    expect(ok(outstandingAnswer, { today: "2026-03-10", buckets: [], payers: [], totals: { byBucket: {}, count: 0, amountPaise: 0 }, claims: [] })).toBe(false);
    const cell = { count: 0, amountPaise: 0 };
    const byBucket = { D0_30: cell, D31_60: cell, D61_90: cell, D91_180: cell, D181_PLUS: cell };
    expect(ok(outstandingAnswer, { today: "2026-03-10", buckets: [{ code: "D0_30", label: "0-30 days" }], payers: [], totals: { byBucket, count: 0, amountPaise: 0 }, claims: [] })).toBe(true);
  });
});
