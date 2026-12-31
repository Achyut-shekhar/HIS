// Pure rules of the insurance desk (Phase 2 slice 27, the manual tracker of cashless insurance, workflows Cashless insurance and government
// schemes 1 to 6): case statuses and words, the allowed event order, the next step, flags, the outstanding formula, ageing buckets, deduction
// reasons, how a document pack was sent, the ID proof, the 7-days-back rule for step times. Shared by the API and the web app; no clock is
// read here (callers pass `now` as an instant and `today` as a hospital date, Asia/Kolkata, from ./dates.js). Money is integer paise.
import { addDays, daysBetween, hospitalDate, isDateOnly } from "./dates.js";
import { BED_CLASSES } from "./inpatient-rules.js";
import { DOCUMENT_KINDS } from "./records-rules.js";
import { ID_LAST4_PATTERN, ID_PROOF_TYPES } from "./stay-end-rules.js";

export { ID_PROOF_TYPES };
const freeze = (o) => Object.freeze(o);

/** Price list payer types that open an insurance case (CORPORATE keeps "Payer will pay" without a case, BI9; CASH has none). */
export const CASE_PAYER_TYPES = freeze(["INSURER", "TPA", "GOVT_SCHEME"]);
export const opensInsuranceCase = (payerType) => CASE_PAYER_TYPES.includes(payerType);

// ---- Statuses
export const CASE_STATUSES = freeze(["ELIGIBILITY", "PREAUTH_SENT", "QUERY", "APPROVED", "DENIED", "ENHANCEMENT_SENT", "FINAL_SENT", "FINAL_APPROVED", "CLAIM_SUBMITTED", "SETTLED", "CLOSED", "CANCELLED"]);
export const CASE_STATUS_LABELS = freeze({
  ELIGIBILITY: "Eligibility",
  PREAUTH_SENT: "Pre-authorisation sent",
  QUERY: "Query from the payer",
  APPROVED: "Approved",
  DENIED: "Denied",
  ENHANCEMENT_SENT: "Enhancement sent",
  FINAL_SENT: "Final approval sent",
  FINAL_APPROVED: "Final approval received",
  CLAIM_SUBMITTED: "Claim submitted",
  SETTLED: "Settled",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
});
export const CASE_ENDED_STATUSES = freeze(["CLOSED", "CANCELLED"]);

// ---- Events (one ins_case_event row per step)
/** The steps the desk records through POST .../events, one body per kind. */
export const STEP_KINDS = freeze(["PREAUTH_SENT", "QUERY_RECEIVED", "QUERY_ANSWERED", "APPROVED", "DENIED", "ENHANCEMENT_SENT", "FINAL_SENT", "FINAL_RECEIVED", "CLAIM_SUBMITTED", "PAYMENT_RECEIVED", "DEDUCTION", "CLAIM_REJECTED"]);
/** Every kind an event row can have: the steps, plus the eligibility save (PUT) and the close (POST .../close). */
export const EVENT_KINDS = freeze(["ELIGIBILITY", ...STEP_KINDS, "CLOSED", "CANCELLED"]);
export const EVENT_KIND_LABELS = freeze({
  ELIGIBILITY: "Eligibility checked",
  PREAUTH_SENT: "Pre-authorisation sent",
  QUERY_RECEIVED: "Query received",
  QUERY_ANSWERED: "Query answered",
  APPROVED: "Approved",
  DENIED: "Denied",
  ENHANCEMENT_SENT: "Enhancement sent",
  FINAL_SENT: "Final approval sent",
  FINAL_RECEIVED: "Final approval received",
  CLAIM_SUBMITTED: "Claim submitted",
  PAYMENT_RECEIVED: "Payment received",
  DEDUCTION: "Deduction",
  CLAIM_REJECTED: "Claim rejected",
  CLOSED: "Claim closed",
  CANCELLED: "Case cancelled",
});
/** Steps that send documents to the payer: each also writes a record_release row (E6). */
export const DOCUMENT_STEPS = freeze(["PREAUTH_SENT", "QUERY_ANSWERED", "ENHANCEMENT_SENT", "FINAL_SENT", "CLAIM_SUBMITTED"]);
/** Of those, the ones that must name at least one document (a query answer may be words only). */
export const DOCUMENTS_REQUIRED_STEPS = freeze(["PREAUTH_SENT", "ENHANCEMENT_SENT", "FINAL_SENT", "CLAIM_SUBMITTED"]);

/**
 * Which steps may be recorded in each status (the database refuses any other order, HIS35).
 * Eligibility itself is saved by PUT in any status before the claim is submitted (see eligibilityEditable). A payer's query can come on a
 * pre-authorisation, an enhancement or the final approval; answering it returns the case to where it was (queryFrom).
 */
export const ALLOWED_STEPS = freeze({
  ELIGIBILITY: freeze(["PREAUTH_SENT"]),
  PREAUTH_SENT: freeze(["QUERY_RECEIVED", "APPROVED", "DENIED"]),
  QUERY: freeze(["QUERY_ANSWERED"]),
  APPROVED: freeze(["ENHANCEMENT_SENT", "FINAL_SENT"]),
  DENIED: freeze(["PREAUTH_SENT"]),
  ENHANCEMENT_SENT: freeze(["QUERY_RECEIVED", "APPROVED", "DENIED"]),
  FINAL_SENT: freeze(["QUERY_RECEIVED", "FINAL_RECEIVED"]),
  FINAL_APPROVED: freeze(["CLAIM_SUBMITTED"]),
  CLAIM_SUBMITTED: freeze(["PAYMENT_RECEIVED", "DEDUCTION", "CLAIM_REJECTED"]),
  SETTLED: freeze([]),
  CLOSED: freeze([]),
  CANCELLED: freeze([]),
});
export const allowedSteps = (status) => ALLOWED_STEPS[status] ?? [];
export const stepAllowed = (status, kind) => allowedSteps(status).includes(kind);
/** Statuses from which eligibility can still be corrected: until the claim is submitted (a new event each time). */
export const ELIGIBILITY_EDITABLE_STATUSES = freeze(["ELIGIBILITY", "PREAUTH_SENT", "QUERY", "APPROVED", "DENIED", "ENHANCEMENT_SENT", "FINAL_SENT", "FINAL_APPROVED"]);
export const eligibilityEditable = (status) => ELIGIBILITY_EDITABLE_STATUSES.includes(status);
/** Statuses a case can be closed from: with outstanding 0 by the executive, otherwise by a write-off the billing head approves. */
export const CLOSABLE_STATUSES = freeze(["DENIED", "CLAIM_SUBMITTED", "SETTLED"]);
export const closable = (status) => CLOSABLE_STATUSES.includes(status);

/**
 * The status after a step. ctx: { queryFrom } (the status the case was in when the query came: PREAUTH_SENT, ENHANCEMENT_SENT or FINAL_SENT),
 * { outstandingAfterPaise } (for a payment, deduction or rejection: when it reaches 0 the case is SETTLED). Throws for a step not allowed in `status`.
 * A refused enhancement (DENIED while ENHANCEMENT_SENT) returns to APPROVED at the old amount.
 */
export function statusAfterStep(status, kind, ctx = {}) {
  if (!stepAllowed(status, kind)) throw new RangeError(`${kind} is not allowed in ${status}`);
  switch (kind) {
    case "PREAUTH_SENT":
      return "PREAUTH_SENT";
    case "QUERY_RECEIVED":
      return "QUERY";
    case "QUERY_ANSWERED":
      return ctx.queryFrom ?? "PREAUTH_SENT";
    case "APPROVED":
      return "APPROVED";
    case "DENIED":
      return status === "ENHANCEMENT_SENT" ? "APPROVED" : "DENIED";
    case "ENHANCEMENT_SENT":
      return "ENHANCEMENT_SENT";
    case "FINAL_SENT":
      return "FINAL_SENT";
    case "FINAL_RECEIVED":
      return "FINAL_APPROVED";
    case "CLAIM_SUBMITTED":
      return "CLAIM_SUBMITTED";
    default:
      return ctx.outstandingAfterPaise === 0 ? "SETTLED" : "CLAIM_SUBMITTED";
  }
}

// ---- The next step
export const NEXT_STEP_WORDS = freeze({
  ELIGIBILITY_TO_DO: "Check eligibility",
  PREAUTH_TO_SEND: "Send the pre-authorisation",
  WAIT_FOR_PAYER: "Waiting for the payer",
  QUERY_TO_ANSWER: "Answer the payer's query",
  ENHANCEMENT_TO_SEND: "Send an enhancement",
  WAIT_FOR_DISCHARGE: "Waiting for the discharge",
  FINAL_TO_SEND: "Send the final approval request",
  FINAL_TO_RECORD: "Record the payer's final approval",
  PAYER_PART_TO_COLLECT: "Collect the patient's part, then propose Payer will pay",
  CLAIM_TO_SUBMIT: "Submit the claim",
  PAYMENT_TO_RECEIVE: "Waiting for the payer's payment",
  CLOSE_CLAIM: "Close the claim",
  PREAUTH_DENIED: "Pre-authorisation denied: send again or close",
  NONE: "Nothing more to do",
});
/**
 * The next step in words and the kind of step it is (or null when the desk only waits or the case is done).
 * facts: { status, eligibilityDone, runningBillPaise, approvedPaise, finalBillCurrent, stayEnded, creditApproved, outstandingPaise }.
 */
export function nextStep({ status, eligibilityDone = false, runningBillPaise = 0, approvedPaise = null, finalBillCurrent = false, stayEnded = false, creditApproved = false, outstandingPaise = 0 }) {
  const step = (code, kind = null) => ({ code, text: NEXT_STEP_WORDS[code], kind });
  switch (status) {
    case "ELIGIBILITY":
      return eligibilityDone ? step("PREAUTH_TO_SEND", "PREAUTH_SENT") : step("ELIGIBILITY_TO_DO", "ELIGIBILITY");
    case "PREAUTH_SENT":
    case "ENHANCEMENT_SENT":
      return step("WAIT_FOR_PAYER");
    case "QUERY":
      return step("QUERY_TO_ANSWER", "QUERY_ANSWERED");
    case "APPROVED":
      if (approvedPaise !== null && runningBillPaise > approvedPaise) return step("ENHANCEMENT_TO_SEND", "ENHANCEMENT_SENT");
      return finalBillCurrent ? step("FINAL_TO_SEND", "FINAL_SENT") : step("WAIT_FOR_DISCHARGE");
    case "DENIED":
      return step("PREAUTH_DENIED", "PREAUTH_SENT");
    case "FINAL_SENT":
      return step("FINAL_TO_RECORD", "FINAL_RECEIVED");
    case "FINAL_APPROVED":
      return stayEnded && creditApproved ? step("CLAIM_TO_SUBMIT", "CLAIM_SUBMITTED") : step("PAYER_PART_TO_COLLECT");
    case "CLAIM_SUBMITTED":
      return outstandingPaise > 0 ? step("PAYMENT_TO_RECEIVE", "PAYMENT_RECEIVED") : step("CLOSE_CLAIM", "CLOSED");
    case "SETTLED":
      return step("CLOSE_CLAIM", "CLOSED");
    default:
      return step("NONE");
  }
}

// ---- Flags
/** Pre-authorisation is expected within this many hours of admission (BI20). Late means strictly after the 24th hour. */
export const PREAUTH_EXPECTED_HOURS = 24;
export const CASE_FLAGS = freeze(["ELIGIBILITY_PENDING", "PREAUTH_LATE", "QUERY_OPEN", "ENHANCEMENT_NEEDED", "FINAL_TO_SEND", "FINAL_TO_RECORD", "DENIED", "UPLOAD_OVERDUE", "CLOSE_READY"]);
export const CASE_FLAG_LABELS = freeze({
  ELIGIBILITY_PENDING: "Eligibility not done",
  PREAUTH_LATE: "Pre-authorisation late",
  QUERY_OPEN: "Query open",
  ENHANCEMENT_NEEDED: "Enhancement needed",
  FINAL_TO_SEND: "Final approval to send",
  FINAL_TO_RECORD: "Final approval to record",
  DENIED: "Pre-authorisation denied",
  UPLOAD_OVERDUE: "Upload overdue",
  CLOSE_READY: "Ready to close",
});
/** Whole hours from `admittedAt` to `now` (instants; ISO strings or Dates). */
const hoursBetween = (a, b) => (new Date(b).getTime() - new Date(a).getTime()) / 3_600_000;
/** Pre-authorisation late: nothing sent yet and more than PREAUTH_EXPECTED_HOURS since admission (exactly 24 hours is not late). Only while the case is open at ELIGIBILITY or DENIED-free. */
export const preauthLate = ({ status, admittedAt, now }) => status === "ELIGIBILITY" && hoursBetween(admittedAt, now) > PREAUTH_EXPECTED_HOURS;
/** Enhancement needed: approved, and the running bill is above the approved amount (BI11). */
export const enhancementNeeded = ({ status, runningBillPaise, approvedPaise }) => status === "APPROVED" && approvedPaise !== null && runningBillPaise > approvedPaise;
export const CLAIM_UPLOAD_DAYS_DEFAULT = 7;
export const CLAIM_UPLOAD_DAYS_MIN = 1;
export const CLAIM_UPLOAD_DAYS_MAX = 90;
/** The last hospital date to submit the claim: the gate pass date plus the payer's claim upload days. */
export const claimUploadDeadline = (gatePassDate, uploadDays = CLAIM_UPLOAD_DAYS_DEFAULT) => addDays(gatePassDate, uploadDays);
/** Upload overdue: the stay has a gate pass date, the claim is not submitted, and today is after the deadline (the deadline day itself is not overdue). */
export function uploadOverdue({ status, gatePassDate, today, uploadDays = CLAIM_UPLOAD_DAYS_DEFAULT }) {
  if (!gatePassDate || status !== "FINAL_APPROVED") return false;
  return today > claimUploadDeadline(gatePassDate, uploadDays);
}
/**
 * The flags of a case, in CASE_FLAGS order. facts: { status, eligibilityDone, admittedAt, now, today, runningBillPaise, approvedPaise, finalBillCurrent,
 * gatePassDate, uploadDays, outstandingPaise }.
 */
export function caseFlags(f) {
  const out = [];
  if (f.status === "ELIGIBILITY" && !f.eligibilityDone) out.push("ELIGIBILITY_PENDING");
  if (preauthLate(f)) out.push("PREAUTH_LATE");
  if (f.status === "QUERY") out.push("QUERY_OPEN");
  if (enhancementNeeded(f)) out.push("ENHANCEMENT_NEEDED");
  if (f.status === "APPROVED" && f.finalBillCurrent === true && !enhancementNeeded(f)) out.push("FINAL_TO_SEND");
  if (f.status === "FINAL_SENT") out.push("FINAL_TO_RECORD");
  if (f.status === "DENIED") out.push("DENIED");
  if (uploadOverdue(f)) out.push("UPLOAD_OVERDUE");
  if (f.status === "SETTLED") out.push("CLOSE_READY");
  return out;
}

// ---- The lists (tabs of Insurance cases)
export const CASE_TABS = freeze(["TO_ACT", "WAITING", "CLAIMS", "OUTSTANDING"]);
export const CASE_TAB_LABELS = freeze({ TO_ACT: "To act", WAITING: "Waiting for payer", CLAIMS: "Claims", OUTSTANDING: "Outstanding" });
/**
 * The one tab a case is listed in (priority TO_ACT, CLAIMS, OUTSTANDING, WAITING), or null for a closed or cancelled case.
 * facts: { status, flags, outstandingPaise }.
 */
export function caseTab({ status, flags = [], outstandingPaise = 0 }) {
  if (CASE_ENDED_STATUSES.includes(status)) return null;
  if (flags.length > 0 && !(flags.length === 1 && flags[0] === "UPLOAD_OVERDUE")) return "TO_ACT";
  if (status === "FINAL_APPROVED") return "CLAIMS";
  if (status === "CLAIM_SUBMITTED" && outstandingPaise > 0) return "OUTSTANDING";
  return "WAITING";
}

// ---- Settlement: outstanding and ageing
/** Outstanding = the credit - payments received - deductions recorded. Throws when payments and deductions exceed the credit (the API and the database refuse that). */
export function outstandingPaise({ creditPaise, paymentsPaise = 0, deductionsPaise = 0 }) {
  for (const n of [creditPaise, paymentsPaise, deductionsPaise]) if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("amounts are whole paise from 0");
  const left = creditPaise - paymentsPaise - deductionsPaise;
  if (left < 0) throw new RangeError("payments and deductions are above the credit");
  return left;
}
/** Whether `amountPaise` more fits: it is positive and not above what is outstanding (at the limit is allowed). */
export const amountFitsOutstanding = (amountPaise, outstanding) => Number.isSafeInteger(amountPaise) && amountPaise > 0 && amountPaise <= outstanding;

/** Ageing buckets of the outstanding claims, in days from the gate pass date (BI19). */
export const AGEING_BUCKETS = freeze([
  freeze({ code: "D0_30", label: "0-30 days", from: 0, to: 30 }),
  freeze({ code: "D31_60", label: "31-60 days", from: 31, to: 60 }),
  freeze({ code: "D61_90", label: "61-90 days", from: 61, to: 90 }),
  freeze({ code: "D91_180", label: "91-180 days", from: 91, to: 180 }),
  freeze({ code: "D181_PLUS", label: "Over 180 days", from: 181, to: null }),
]);
export const AGEING_BUCKET_CODES = freeze(AGEING_BUCKETS.map((b) => b.code));
/** Whole hospital days from the gate pass to today (0 on the day itself, never negative). Both are hospital dates. */
export const ageingDays = (gatePassDate, today) => Math.max(0, daysBetween(gatePassDate, today));
/** Days from the gate pass instant to `now`, counted in hospital dates, so the age turns over at midnight IST and not at 24 hours. */
export const ageingDaysAt = (gatePassAt, now) => ageingDays(hospitalDate(new Date(gatePassAt)), hospitalDate(new Date(now)));
export function ageingBucket(days) {
  if (!Number.isInteger(days) || days < 0) throw new RangeError("days must be a whole number from 0");
  return AGEING_BUCKETS.find((b) => days >= b.from && (b.to === null || days <= b.to)).code;
}
/** The waiting time shown on a list row, in words: "Today", "1 day", "12 days". */
export const waitedText = (days) => (days <= 0 ? "Today" : days === 1 ? "1 day" : `${days} days`);

// ---- Deductions (BI17)
export const DEDUCTION_REASONS = freeze(["NON_PAYABLE_ITEMS", "ROOM_RENT_DIFFERENCE", "ABOVE_PACKAGE_RATE", "CO_PAY", "DOCUMENTS_INCOMPLETE", "TARIFF_DIFFERENCE", "OTHER"]);
export const DEDUCTION_REASON_LABELS = freeze({
  NON_PAYABLE_ITEMS: "Non-payable items",
  ROOM_RENT_DIFFERENCE: "Room rent difference",
  ABOVE_PACKAGE_RATE: "Above package rate",
  CO_PAY: "Co-pay",
  DOCUMENTS_INCOMPLETE: "Documents incomplete",
  TARIFF_DIFFERENCE: "Tariff difference",
  OTHER: "Other",
});
export const DEDUCTION_OTHER_NEEDS_NOTE = "Add a note when the reason is Other";
export const deductionNoteProblem = (reason, note) => (reason === "OTHER" && !note ? DEDUCTION_OTHER_NEEDS_NOTE : null);

// ---- How a document pack was sent, the policy holder, the documents
export const HOW_SENT = freeze(["PORTAL", "EMAIL", "NHCX", "OTHER"]);
export const HOW_SENT_LABELS = freeze({ PORTAL: "Payer's portal", EMAIL: "Email", NHCX: "NHCX", OTHER: "Other" });
export const POLICY_RELATIONSHIPS = freeze(["SELF", "SPOUSE", "CHILD", "PARENT", "SIBLING", "OTHER"]);
export const POLICY_RELATIONSHIP_LABELS = freeze({ SELF: "Self", SPOUSE: "Spouse", CHILD: "Child", PARENT: "Parent", SIBLING: "Sibling", OTHER: "Other" });
/** Documents that can leave for a payer: the slice 26 kinds plus the payer ones (E6). */
export const PAYER_DOCUMENT_KINDS = freeze(["PREAUTH_FORM", "ID_AND_CARD_COPIES", "ESTIMATE", "CLAIM_FORM"]);
export const SENT_DOCUMENT_KINDS = freeze([...DOCUMENT_KINDS, ...PAYER_DOCUMENT_KINDS]);
export const PAYER_DOCUMENT_LABELS = freeze({ PREAUTH_FORM: "Pre-authorisation form", ID_AND_CARD_COPIES: "ID and card copies", ESTIMATE: "Estimate", CLAIM_FORM: "Claim form" });
/** The ID proof's characters kept: the last 4 only (BI21). */
export const ID_LAST4_LENGTH = 4;
export const POLICY_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9/._ -]{2,38}[A-Za-z0-9]$/;
export const POLICY_NUMBER_MIN = 4;
export const POLICY_NUMBER_MAX = 40;
export const REFERENCE_MAX = 40;

/** The ID proof's last 4: exactly 4 letters or digits, digits only for an Aadhaar. Never a longer value. */
export function idProofProblem(type, last4) {
  if (!ID_PROOF_TYPES.includes(type)) return "Choose the ID kind";
  if (typeof last4 !== "string" || !ID_LAST4_PATTERN.test(last4)) return "Enter exactly the last 4 letters or digits of the ID";
  if (type === "AADHAAR" && !/^[0-9]{4}$/.test(last4)) return "An Aadhaar's last 4 characters are digits";
  return null;
}

// ---- Eligibility checks the screen shows (E4.1)
/**
 * What the system checks and shows after eligibility is saved. facts: { payerPriceListId, admissionPriceListId, policyValidUntil, admissionDate,
 * eligibleBedClass, eligibleRoomRentPaise, currentBedClass, currentRatePaise }. A higher bed class than the eligible one, or a bed rate above the
 * eligible room rent, is flagged "Patient may pay the difference" (BI23; nothing is computed).
 */
export function eligibilityChecks(f) {
  const payerMatches = f.payerPriceListId === f.admissionPriceListId;
  const policyValid = isDateOnly(f.policyValidUntil) && isDateOnly(f.admissionDate) ? f.policyValidUntil >= f.admissionDate : false;
  let bedClass = "UNKNOWN";
  if (f.eligibleBedClass && f.currentBedClass) {
    const e = BED_CLASSES.indexOf(f.eligibleBedClass);
    const c = BED_CLASSES.indexOf(f.currentBedClass);
    bedClass = e === -1 || c === -1 ? "UNKNOWN" : c > e ? "HIGHER" : "WITHIN";
  } else if (Number.isSafeInteger(f.eligibleRoomRentPaise) && Number.isSafeInteger(f.currentRatePaise)) {
    bedClass = f.currentRatePaise > f.eligibleRoomRentPaise ? "HIGHER" : "WITHIN";
  }
  return { payerMatches, policyValid, bedClass, patientMayPayDifference: bedClass === "HIGHER" };
}
export const PATIENT_MAY_PAY_DIFFERENCE = "Patient may pay the difference";
export const POLICY_EXPIRED_WARNING = "The policy ends before the admission date: tick to record it anyway";

// ---- Step times (BI22)
/** A step time may be this many days in the past, never ahead. */
export const STEP_TIME_BACK_DAYS = 7;
export const STEP_TIME_PROBLEMS = freeze(["INVALID", "FUTURE", "TOO_OLD"]);
export const STEP_TIME_PROBLEM_TEXT = freeze({
  INVALID: "Enter a real date and time",
  FUTURE: "The time cannot be in the future",
  TOO_OLD: `The time cannot be more than ${STEP_TIME_BACK_DAYS} days ago`,
});
/** The problem with a step time (an instant) against `now`, or null. Exactly 7 days back is allowed; one millisecond more is not. */
export function stepTimeProblem(time, now) {
  const t = new Date(time).getTime();
  const n = new Date(now).getTime();
  if (!Number.isFinite(t) || !Number.isFinite(n)) return "INVALID";
  if (t > n) return "FUTURE";
  if (t < n - STEP_TIME_BACK_DAYS * 86_400_000) return "TOO_OLD";
  return null;
}
/** The same rule for a date (a payment's date received) against today's hospital date: today and the 7 days before it are allowed. */
export function stepDateProblem(date, today) {
  if (!isDateOnly(date) || !isDateOnly(today)) return "INVALID";
  if (date > today) return "FUTURE";
  if (date < addDays(today, -STEP_TIME_BACK_DAYS)) return "TOO_OLD";
  return null;
}

// ---- Final approval and the credit from a case (E4.4, BI12)
/** Payer pays min(approved amount A, amount due); the patient pays the rest. */
export function payerAndPatientParts(approvedPaise, duePaise) {
  for (const n of [approvedPaise, duePaise]) if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("amounts are whole paise from 0");
  const payer = Math.min(approvedPaise, duePaise);
  return { payerPaysPaise: payer, patientPaysPaise: duePaise - payer };
}
export const CREDIT_FROM_CASE_PROBLEMS = freeze(["NOT_AMOUNT_DUE", "NOT_PAYER_PART"]);
/** A "Payer will pay" credit from a case must equal the amount still due and the payer's part; null when it does. */
export function creditFromCaseProblem({ creditPaise, duePaise, payerPartPaise }) {
  if (creditPaise !== duePaise) return "NOT_AMOUNT_DUE";
  if (creditPaise !== payerPartPaise) return "NOT_PAYER_PART";
  return null;
}

// ---- Closing
export const CLOSE_REASON_MIN = 20;
export const CLOSE_REASON_MAX = 300;
/** How a close goes: directly at outstanding 0, otherwise a write-off proposal the billing head approves (BI18). */
export const closeRoute = (outstanding) => (outstanding === 0 ? "DIRECT" : "WRITE_OFF_PROPOSAL");
