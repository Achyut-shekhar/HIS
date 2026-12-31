import { describe, expect, it } from "vitest";
import {
  AGEING_BUCKETS,
  ALLOWED_STEPS,
  CASE_STATUSES,
  CASE_STATUS_LABELS,
  DEDUCTION_REASONS,
  EVENT_KINDS,
  EVENT_KIND_LABELS,
  STEP_KINDS,
  ageingBucket,
  ageingDays,
  ageingDaysAt,
  amountFitsOutstanding,
  caseFlags,
  caseTab,
  claimUploadDeadline,
  closable,
  closeRoute,
  creditFromCaseProblem,
  deductionNoteProblem,
  eligibilityChecks,
  eligibilityEditable,
  enhancementNeeded,
  idProofProblem,
  nextStep,
  opensInsuranceCase,
  outstandingPaise,
  payerAndPatientParts,
  preauthLate,
  statusAfterStep,
  stepAllowed,
  stepDateProblem,
  stepTimeProblem,
  uploadOverdue,
  waitedText,
} from "./insurance-rules.js";

describe("statuses and steps", () => {
  it("every status has words and an entry, and every allowed step is a step", () => {
    expect(CASE_STATUSES).toHaveLength(12);
    for (const s of CASE_STATUSES) {
      expect(CASE_STATUS_LABELS[s]).toBeTruthy();
      for (const k of ALLOWED_STEPS[s]) expect(STEP_KINDS).toContain(k);
    }
    for (const k of EVENT_KINDS) expect(EVENT_KIND_LABELS[k]).toBeTruthy();
  });
  it("which payers open a case", () => {
    for (const t of ["INSURER", "TPA", "GOVT_SCHEME"]) expect(opensInsuranceCase(t)).toBe(true);
    for (const t of ["CASH", "CORPORATE", "", undefined, "insurer"]) expect(opensInsuranceCase(t)).toBe(false);
  });
  it("the order of the six steps", () => {
    expect(stepAllowed("ELIGIBILITY", "PREAUTH_SENT")).toBe(true);
    expect(stepAllowed("ELIGIBILITY", "APPROVED")).toBe(false);
    expect(stepAllowed("PREAUTH_SENT", "CLAIM_SUBMITTED")).toBe(false);
    expect(stepAllowed("CLAIM_SUBMITTED", "PAYMENT_RECEIVED")).toBe(true);
    expect(stepAllowed("SETTLED", "PAYMENT_RECEIVED")).toBe(false);
    expect(stepAllowed("CLOSED", "PREAUTH_SENT")).toBe(false);
    expect(stepAllowed("NOPE", "PREAUTH_SENT")).toBe(false);
    expect(stepAllowed("QUERY", "APPROVED")).toBe(false);
  });
  it("statusAfterStep follows the flow and returns a query to where it came from", () => {
    expect(statusAfterStep("ELIGIBILITY", "PREAUTH_SENT")).toBe("PREAUTH_SENT");
    expect(statusAfterStep("PREAUTH_SENT", "QUERY_RECEIVED")).toBe("QUERY");
    expect(statusAfterStep("QUERY", "QUERY_ANSWERED", { queryFrom: "FINAL_SENT" })).toBe("FINAL_SENT");
    expect(statusAfterStep("QUERY", "QUERY_ANSWERED")).toBe("PREAUTH_SENT");
    expect(statusAfterStep("PREAUTH_SENT", "DENIED")).toBe("DENIED");
    expect(statusAfterStep("ENHANCEMENT_SENT", "DENIED")).toBe("APPROVED");
    expect(statusAfterStep("FINAL_SENT", "FINAL_RECEIVED")).toBe("FINAL_APPROVED");
    expect(statusAfterStep("CLAIM_SUBMITTED", "PAYMENT_RECEIVED", { outstandingAfterPaise: 0 })).toBe("SETTLED");
    expect(statusAfterStep("CLAIM_SUBMITTED", "DEDUCTION", { outstandingAfterPaise: 1 })).toBe("CLAIM_SUBMITTED");
    expect(() => statusAfterStep("ELIGIBILITY", "APPROVED")).toThrow(RangeError);
  });
  it("eligibility is editable until the claim is submitted; closing from three statuses", () => {
    expect(eligibilityEditable("FINAL_APPROVED")).toBe(true);
    expect(eligibilityEditable("CLAIM_SUBMITTED")).toBe(false);
    expect(eligibilityEditable("CLOSED")).toBe(false);
    expect(closable("SETTLED")).toBe(true);
    expect(closable("PREAUTH_SENT")).toBe(false);
    expect(closeRoute(0)).toBe("DIRECT");
    expect(closeRoute(1)).toBe("WRITE_OFF_PROPOSAL");
  });
});

describe("pre-authorisation late (24 hours, strictly after)", () => {
  const admittedAt = "2026-03-01T04:00:00.000Z";
  it("is not late at exactly 24 hours, late one millisecond later, never once sent", () => {
    expect(preauthLate({ status: "ELIGIBILITY", admittedAt, now: "2026-03-02T04:00:00.000Z" })).toBe(false);
    expect(preauthLate({ status: "ELIGIBILITY", admittedAt, now: "2026-03-02T04:00:00.001Z" })).toBe(true);
    expect(preauthLate({ status: "PREAUTH_SENT", admittedAt, now: "2026-03-09T00:00:00Z" })).toBe(false);
    expect(preauthLate({ status: "ELIGIBILITY", admittedAt, now: "2026-03-01T03:00:00Z" })).toBe(false);
  });
});

describe("enhancement needed", () => {
  it("only when approved and the bill is above the approved amount", () => {
    expect(enhancementNeeded({ status: "APPROVED", runningBillPaise: 101, approvedPaise: 100 })).toBe(true);
    expect(enhancementNeeded({ status: "APPROVED", runningBillPaise: 100, approvedPaise: 100 })).toBe(false);
    expect(enhancementNeeded({ status: "APPROVED", runningBillPaise: 0, approvedPaise: 0 })).toBe(false);
    expect(enhancementNeeded({ status: "ENHANCEMENT_SENT", runningBillPaise: 500, approvedPaise: 100 })).toBe(false);
    expect(enhancementNeeded({ status: "APPROVED", runningBillPaise: 500, approvedPaise: null })).toBe(false);
  });
});

describe("upload overdue and the deadline", () => {
  it("the deadline is the gate pass date plus the upload days; overdue only the day after", () => {
    expect(claimUploadDeadline("2026-03-01")).toBe("2026-03-08");
    expect(claimUploadDeadline("2026-02-25", 7)).toBe("2026-03-04");
    const f = { status: "FINAL_APPROVED", gatePassDate: "2026-03-01", uploadDays: 7 };
    expect(uploadOverdue({ ...f, today: "2026-03-08" })).toBe(false);
    expect(uploadOverdue({ ...f, today: "2026-03-09" })).toBe(true);
    expect(uploadOverdue({ ...f, today: "2026-03-09", status: "CLAIM_SUBMITTED" })).toBe(false);
    expect(uploadOverdue({ ...f, today: "2026-03-09", gatePassDate: null })).toBe(false);
    expect(uploadOverdue({ ...f, today: "2026-03-02", uploadDays: 1 })).toBe(false);
    expect(uploadOverdue({ ...f, today: "2026-03-03", uploadDays: 1 })).toBe(true);
  });
});

describe("flags, tabs and the next step", () => {
  const f = { eligibilityDone: false, admittedAt: "2026-03-01T04:00:00Z", now: "2026-03-01T05:00:00Z", today: "2026-03-01", runningBillPaise: 0, approvedPaise: null, finalBillCurrent: false, gatePassDate: null, uploadDays: 7, outstandingPaise: 0 };
  it("flags per status", () => {
    expect(caseFlags({ ...f, status: "ELIGIBILITY" })).toEqual(["ELIGIBILITY_PENDING"]);
    expect(caseFlags({ ...f, status: "ELIGIBILITY", eligibilityDone: true, now: "2026-03-02T05:00:00Z" })).toEqual(["PREAUTH_LATE"]);
    expect(caseFlags({ ...f, status: "QUERY" })).toEqual(["QUERY_OPEN"]);
    expect(caseFlags({ ...f, status: "APPROVED", approvedPaise: 100, runningBillPaise: 150 })).toEqual(["ENHANCEMENT_NEEDED"]);
    expect(caseFlags({ ...f, status: "APPROVED", approvedPaise: 100, runningBillPaise: 100, finalBillCurrent: true })).toEqual(["FINAL_TO_SEND"]);
    expect(caseFlags({ ...f, status: "FINAL_SENT" })).toEqual(["FINAL_TO_RECORD"]);
    expect(caseFlags({ ...f, status: "FINAL_APPROVED", gatePassDate: "2026-02-01", today: "2026-03-01" })).toEqual(["UPLOAD_OVERDUE"]);
    expect(caseFlags({ ...f, status: "SETTLED" })).toEqual(["CLOSE_READY"]);
    expect(caseFlags({ ...f, status: "PREAUTH_SENT" })).toEqual([]);
  });
  it("one tab per case", () => {
    expect(caseTab({ status: "ELIGIBILITY", flags: ["ELIGIBILITY_PENDING"] })).toBe("TO_ACT");
    expect(caseTab({ status: "PREAUTH_SENT", flags: [] })).toBe("WAITING");
    expect(caseTab({ status: "FINAL_APPROVED", flags: [] })).toBe("CLAIMS");
    expect(caseTab({ status: "FINAL_APPROVED", flags: ["UPLOAD_OVERDUE"] })).toBe("CLAIMS");
    expect(caseTab({ status: "CLAIM_SUBMITTED", flags: [], outstandingPaise: 1 })).toBe("OUTSTANDING");
    expect(caseTab({ status: "CLOSED" })).toBeNull();
    expect(caseTab({ status: "CANCELLED", flags: ["QUERY_OPEN"] })).toBeNull();
  });
  it("next step", () => {
    expect(nextStep({ status: "ELIGIBILITY" })).toMatchObject({ code: "ELIGIBILITY_TO_DO", kind: "ELIGIBILITY" });
    expect(nextStep({ status: "ELIGIBILITY", eligibilityDone: true })).toMatchObject({ kind: "PREAUTH_SENT" });
    expect(nextStep({ status: "PREAUTH_SENT" }).kind).toBeNull();
    expect(nextStep({ status: "QUERY" }).kind).toBe("QUERY_ANSWERED");
    expect(nextStep({ status: "APPROVED", approvedPaise: 10, runningBillPaise: 11 }).kind).toBe("ENHANCEMENT_SENT");
    expect(nextStep({ status: "APPROVED", approvedPaise: 10, runningBillPaise: 10, finalBillCurrent: true }).kind).toBe("FINAL_SENT");
    expect(nextStep({ status: "FINAL_APPROVED", stayEnded: true, creditApproved: true }).kind).toBe("CLAIM_SUBMITTED");
    expect(nextStep({ status: "FINAL_APPROVED", stayEnded: false }).code).toBe("PAYER_PART_TO_COLLECT");
    expect(nextStep({ status: "CLAIM_SUBMITTED", outstandingPaise: 5 }).kind).toBe("PAYMENT_RECEIVED");
    expect(nextStep({ status: "CLAIM_SUBMITTED", outstandingPaise: 0 }).kind).toBe("CLOSED");
    expect(nextStep({ status: "CLOSED" }).code).toBe("NONE");
  });
  it("waited words", () => {
    expect([waitedText(0), waitedText(-1), waitedText(1), waitedText(12)]).toEqual(["Today", "Today", "1 day", "12 days"]);
  });
});

describe("outstanding", () => {
  it("is the credit less payments and deductions, never negative", () => {
    expect(outstandingPaise({ creditPaise: 1000, paymentsPaise: 400, deductionsPaise: 100 })).toBe(500);
    expect(outstandingPaise({ creditPaise: 0 })).toBe(0);
    expect(outstandingPaise({ creditPaise: 1000, paymentsPaise: 1000 })).toBe(0);
    expect(outstandingPaise({ creditPaise: 1000, paymentsPaise: 900, deductionsPaise: 100 })).toBe(0);
    expect(() => outstandingPaise({ creditPaise: 1000, paymentsPaise: 900, deductionsPaise: 101 })).toThrow(RangeError);
    expect(() => outstandingPaise({ creditPaise: -1 })).toThrow(RangeError);
    expect(() => outstandingPaise({ creditPaise: 1.5 })).toThrow(RangeError);
  });
  it("a payment fits up to the outstanding amount", () => {
    expect(amountFitsOutstanding(500, 500)).toBe(true);
    expect(amountFitsOutstanding(501, 500)).toBe(false);
    expect(amountFitsOutstanding(0, 500)).toBe(false);
    expect(amountFitsOutstanding(-5, 500)).toBe(false);
    expect(amountFitsOutstanding(1.5, 500)).toBe(false);
    expect(amountFitsOutstanding(1, 0)).toBe(false);
  });
});

describe("ageing", () => {
  it("bucket edges", () => {
    const edges = [[0, "D0_30"], [30, "D0_30"], [31, "D31_60"], [60, "D31_60"], [61, "D61_90"], [90, "D61_90"], [91, "D91_180"], [180, "D91_180"], [181, "D181_PLUS"], [5000, "D181_PLUS"]];
    for (const [d, code] of edges) expect(ageingBucket(d), String(d)).toBe(code);
    expect(() => ageingBucket(-1)).toThrow(RangeError);
    expect(() => ageingBucket(1.5)).toThrow(RangeError);
    expect(AGEING_BUCKETS).toHaveLength(5);
  });
  it("days from the gate pass date, never negative", () => {
    expect(ageingDays("2026-03-01", "2026-03-01")).toBe(0);
    expect(ageingDays("2026-03-01", "2026-03-31")).toBe(30);
    expect(ageingDays("2026-03-01", "2026-02-20")).toBe(0);
  });
  it("turns over at midnight IST, not after 24 hours", () => {
    // 23:30 IST on 1 March is 18:00 UTC; 00:30 IST on 2 March is 19:00 UTC: one hour apart, one day older.
    expect(ageingDaysAt("2026-03-01T18:00:00Z", "2026-03-01T19:00:00Z")).toBe(1);
    expect(ageingDaysAt("2026-03-01T18:00:00Z", "2026-03-01T18:29:00Z")).toBe(0);
    // 30 days after, just before and after IST midnight.
    expect(ageingBucket(ageingDaysAt("2026-03-01T04:00:00Z", "2026-03-31T18:29:59Z"))).toBe("D0_30");
    expect(ageingBucket(ageingDaysAt("2026-03-01T04:00:00Z", "2026-03-31T18:30:00Z"))).toBe("D31_60");
  });
});

describe("deductions, ID proof, step times", () => {
  it("Other needs a note", () => {
    expect(DEDUCTION_REASONS).toContain("OTHER");
    expect(deductionNoteProblem("OTHER", null)).toBeTruthy();
    expect(deductionNoteProblem("OTHER", "x")).toBeNull();
    expect(deductionNoteProblem("CO_PAY", null)).toBeNull();
  });
  it("ID proof is only the last 4", () => {
    expect(idProofProblem("PAN", "AB12")).toBeNull();
    expect(idProofProblem("AADHAAR", "1234")).toBeNull();
    expect(idProofProblem("AADHAAR", "12A4")).toBeTruthy();
    expect(idProofProblem("PAN", "ABCDE")).toBeTruthy();
    expect(idProofProblem("PAN", "AB1")).toBeTruthy();
    expect(idProofProblem("PAN", "AB 1")).toBeTruthy();
    expect(idProofProblem("PAN", "AB12\n")).toBeTruthy();
    expect(idProofProblem("PAN", null)).toBeTruthy();
    expect(idProofProblem("BADGE", "AB12")).toBeTruthy();
  });
  const now = "2026-03-10T10:00:00.000Z";
  it("step time: up to 7 days back, never ahead", () => {
    expect(stepTimeProblem("2026-03-10T10:00:00.000Z", now)).toBeNull();
    expect(stepTimeProblem("2026-03-10T10:00:00.001Z", now)).toBe("FUTURE");
    expect(stepTimeProblem("2026-03-03T10:00:00.000Z", now)).toBeNull();
    expect(stepTimeProblem("2026-03-03T09:59:59.999Z", now)).toBe("TOO_OLD");
    expect(stepTimeProblem("garbage", now)).toBe("INVALID");
    expect(stepTimeProblem(undefined, now)).toBe("INVALID");
    expect(stepTimeProblem(now, "x")).toBe("INVALID");
  });
  it("step date: today and the 7 days before it, across midnight", () => {
    expect(stepDateProblem("2026-03-10", "2026-03-10")).toBeNull();
    expect(stepDateProblem("2026-03-11", "2026-03-10")).toBe("FUTURE");
    expect(stepDateProblem("2026-03-03", "2026-03-10")).toBeNull();
    expect(stepDateProblem("2026-03-02", "2026-03-10")).toBe("TOO_OLD");
    expect(stepDateProblem("2026-02-30", "2026-03-10")).toBe("INVALID");
    expect(stepDateProblem("2026-03-01", "2026-03-08")).toBeNull();
  });
});

describe("eligibility checks", () => {
  const base = { payerPriceListId: "p", admissionPriceListId: "p", policyValidUntil: "2026-03-01", admissionDate: "2026-03-01", eligibleBedClass: null, currentBedClass: null };
  it("payer, policy date (the last day counts) and bed class", () => {
    expect(eligibilityChecks(base)).toMatchObject({ payerMatches: true, policyValid: true, bedClass: "UNKNOWN" });
    expect(eligibilityChecks({ ...base, policyValidUntil: "2026-02-28" }).policyValid).toBe(false);
    expect(eligibilityChecks({ ...base, admissionPriceListId: "q" }).payerMatches).toBe(false);
    expect(eligibilityChecks({ ...base, eligibleBedClass: "SEMI_PRIVATE", currentBedClass: "PRIVATE" })).toMatchObject({ bedClass: "HIGHER", patientMayPayDifference: true });
    expect(eligibilityChecks({ ...base, eligibleBedClass: "PRIVATE", currentBedClass: "PRIVATE" }).bedClass).toBe("WITHIN");
    expect(eligibilityChecks({ ...base, eligibleRoomRentPaise: 300000, currentRatePaise: 300001 }).bedClass).toBe("HIGHER");
    expect(eligibilityChecks({ ...base, eligibleRoomRentPaise: 300000, currentRatePaise: 300000 }).bedClass).toBe("WITHIN");
    expect(eligibilityChecks({ ...base, policyValidUntil: "nope" }).policyValid).toBe(false);
  });
});

describe("final approval and the credit from a case", () => {
  it("payer pays min(A, due), patient pays the rest", () => {
    expect(payerAndPatientParts(500, 800)).toEqual({ payerPaysPaise: 500, patientPaysPaise: 300 });
    expect(payerAndPatientParts(800, 800)).toEqual({ payerPaysPaise: 800, patientPaysPaise: 0 });
    expect(payerAndPatientParts(900, 800)).toEqual({ payerPaysPaise: 800, patientPaysPaise: 0 });
    expect(payerAndPatientParts(0, 800)).toEqual({ payerPaysPaise: 0, patientPaysPaise: 800 });
    expect(() => payerAndPatientParts(-1, 5)).toThrow(RangeError);
  });
  it("the credit equals the amount due and the payer's part", () => {
    expect(creditFromCaseProblem({ creditPaise: 500, duePaise: 500, payerPartPaise: 500 })).toBeNull();
    expect(creditFromCaseProblem({ creditPaise: 400, duePaise: 500, payerPartPaise: 400 })).toBe("NOT_AMOUNT_DUE");
    expect(creditFromCaseProblem({ creditPaise: 500, duePaise: 500, payerPartPaise: 400 })).toBe("NOT_PAYER_PART");
  });
});
