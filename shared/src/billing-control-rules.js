// Pure rules of Billing's controls (Phase 2 slice 28): approval limits by role, inpatient concessions, the monthly discounts report,
// the Not billed lists and the interim bill on a set day. Shared by the API, the database tests and the web app; no I/O. Amounts are
// integer paise; dates are YYYY-MM-DD hospital dates (Asia/Kolkata); instants are Date or ISO strings.
import { addDays, addMonths, daysBetween, hospitalDate, isDateOnly, startOfHospitalDay } from "./dates.js";
import { payerAndPatientParts } from "./insurance-rules.js";
import { deciderLimit, limitChangeProblem, limitDecision, limitText, withinLimit } from "./approval-limit-rules.js";

// The generic limit rules (the decider's limit, the refusal, the texts) live in approval-limit-rules.js (shared with the pharmacy purchase limits); re-exported so every import keeps working.
export { deciderLimit, limitChangeProblem, limitDecision, limitText, withinLimit };

const freeze = Object.freeze;
const paise = (n, name) => {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`${name} must be whole paise from 0`);
  return n;
};

// ---- Approval limits (E2)
/** What a limit covers: an OPD line discount, an inpatient concession, a claim closed with deductions or a write-off. */
export const LIMIT_SCOPES = freeze(["DISCOUNT", "CONCESSION", "WRITE_OFF"]);
export const LIMIT_SCOPE_LABELS = freeze({ DISCOUNT: "OPD discount", CONCESSION: "Inpatient concession", WRITE_OFF: "Claim write-off and deductions" });
/** The approval kinds a limit applies to, and the scope each uses. */
export const LIMITED_KINDS = freeze({ "billing.discount": "DISCOUNT", "billing.ip_concession": "CONCESSION", "billing.claim_close": "WRITE_OFF" });
export const scopeOfKind = (kind) => LIMITED_KINDS[kind] ?? null;
/** The default limits seeded (BL1); max null = no limit. */
export const DEFAULT_LIMITS = freeze({
  billing_head: freeze({ DISCOUNT: 500_000, CONCESSION: 2_500_000, WRITE_OFF: 2_500_000 }),
  medical_superintendent: freeze({ DISCOUNT: null, CONCESSION: null, WRITE_OFF: null }),
});
/** `blockedBy` value the approvals list carries for a request above the viewer's limit. */
export const ABOVE_YOUR_LIMIT = "above_your_limit";
export const ABOVE_YOUR_LIMIT_TEXT = "Above your limit: the medical superintendent decides";
export const LIMIT_CHANGE_REASON_MIN = 20;
export const LIMIT_CHANGE_REASON_MAX = 300;
/** A limit is a whole number of paise from 1 (a limit of 0 is "no row": the role cannot approve), or null for no limit. */
export const MAX_LIMIT_PAISE = 10_000_000_000;

/**
 * The amount an approval is checked against (E2). discount: the discount. ip_concession: the concession plus every concession already approved
 * on the admission (BL4). claim_close: the write-off plus every deduction recorded on the case.
 */
export function limitAmountPaise(kind, f) {
  switch (kind) {
    case "billing.discount":
      return paise(f.discountPaise, "discountPaise");
    case "billing.ip_concession":
      return paise(f.concessionPaise, "concessionPaise") + paise(f.approvedOnAdmissionPaise ?? 0, "approvedOnAdmissionPaise");
    case "billing.claim_close":
      return paise(f.writeOffPaise ?? 0, "writeOffPaise") + paise(f.deductionsPaise ?? 0, "deductionsPaise");
    default:
      throw new RangeError("not a limited kind");
  }
}
export const LIMIT_CHANGE_PROBLEM_TEXT = freeze({ SAME_LIMIT: "That is already the limit" });

// ---- Inpatient concessions (E3)
export const CONCESSION_STATUSES = freeze(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN"]);
export const CONCESSION_STATUS_LABELS = freeze({ PENDING: "Waiting for approval", APPROVED: "Approved", REJECTED: "Rejected", WITHDRAWN: "Withdrawn" });
/** The order the server checks a concession (409 concession_not_allowed { reason }): the first that applies is the answer, at proposal and again at approval. */
export const CONCESSION_REFUSALS = freeze([
  "ADMISSION_CANCELLED",
  "ENDED_AND_SETTLED",
  "CREDIT_OR_SETTLEMENT_WAITING",
  "NO_FINAL_APPROVAL",
  "NOTHING_OWED",
  "MORE_THAN_OWED",
  "MORE_THAN_PATIENT_PART",
]);
export const CONCESSION_REFUSAL_TEXT = freeze({
  ADMISSION_CANCELLED: "The admission was cancelled",
  ENDED_AND_SETTLED: "The patient has left with the gate pass issued and nothing due",
  CREDIT_OR_SETTLEMENT_WAITING: "A discharge credit or a settlement is waiting: finish or withdraw it first",
  NO_FINAL_APPROVAL: "The insurance case has no final approval yet, so the payer's part is not known",
  NOTHING_OWED: "The patient owes nothing now",
  MORE_THAN_OWED: "The concession is more than the patient owes now",
  MORE_THAN_PATIENT_PART: "The concession is more than the patient's part",
});
/**
 * What the patient owes now and who pays what (E3): the net charges after the package (before any concession), less the concessions already approved,
 * is the amount due; an open insurance case with a final approval A makes the payer pay min(A, due) and the patient the rest. A concession never lowers the
 * payer's part (it is capped at the patient's part, so min(A, due) does not change). Deposits are not counted.
 * `insurance` is null (cash, panel without a case) or { finalApprovalPaise: number | null }. Returns { known, duePaise, payerPaysPaise, patientPaysPaise }:
 * known is false (and the paise are null) when the case has no final approval.
 */
export function concessionPosition({ netChargesPaise, approvedConcessionsPaise = 0, insurance = null, balanceDuePaise = null, departed = null }) {
  paise(netChargesPaise, "netChargesPaise");
  paise(approvedConcessionsPaise, "approvedConcessionsPaise");
  const beforeReceipts = Math.max(0, netChargesPaise - approvedConcessionsPaise);
  // A stay that can no longer be billed (a discharge; `departed` = { payerCreditPaise }, the approved "Payer will pay" credits on its live final bill): what is owed is the dues
  // still left after deposits, the payer's part is that credit (capped at the dues) and the patient's the rest, so a concession never lowers what a payer agreed to pay (BLV-1..3).
  const unknownFinal = insurance !== null && insurance !== undefined && (insurance.finalApprovalPaise === null || insurance.finalApprovalPaise === undefined);
  if (departed !== null && departed !== undefined && balanceDuePaise !== null && balanceDuePaise !== undefined && !unknownFinal) {
    const duePaise = paise(balanceDuePaise, "balanceDuePaise");
    const payerPaysPaise = Math.min(paise(departed.payerCreditPaise ?? 0, "payerCreditPaise"), duePaise);
    return { known: true, duePaise, payerPaysPaise, patientPaysPaise: duePaise - payerPaysPaise };
  }
  if (insurance === null || insurance === undefined) return { known: true, duePaise: beforeReceipts, payerPaysPaise: 0, patientPaysPaise: beforeReceipts };
  if ((insurance.finalApprovalPaise === null || insurance.finalApprovalPaise === undefined)) return { known: false, duePaise: null, payerPaysPaise: null, patientPaysPaise: null };
  // An insured stay counts receipts first, as the bill's insurance block and the discharge credit do (BL-M1): `balanceDuePaise` is what is still due after deposits and
  // settlements (max(0, -balance), concessions already counted), so a concession comes off the patient's part and never the payer's. Without it, the amount due before receipts.
  const duePaise = balanceDuePaise === null || balanceDuePaise === undefined ? beforeReceipts : paise(balanceDuePaise, "balanceDuePaise");
  const { payerPaysPaise, patientPaysPaise } = payerAndPatientParts(paise(insurance.finalApprovalPaise, "finalApprovalPaise"), duePaise);
  return { known: true, duePaise, payerPaysPaise, patientPaysPaise };
}
/** The most one more concession may be: the patient's part now (0 when it is not known). */
export const maxConcessionPaise = (position) => (position.known ? position.patientPaysPaise : 0);
/**
 * The first reason a concession of `amountPaise` is refused, or null. Facts: status (INPATIENT_ADMISSION_STATUSES), gatePassIssued, nothingDue (the admission's
 * amount due is 0), creditLive (a discharge credit or a settlement is waiting, CREDIT_LIVE of decision 0028), netChargesPaise, approvedConcessionsPaise,
 * insurance (null or { finalApprovalPaise }). Ended stays with dues remaining are allowed (BL14).
 */
export function concessionRefusal(f) {
  if (f.status === "CANCELLED") return "ADMISSION_CANCELLED";
  if (f.status === "ENDED" && f.gatePassIssued === true && f.nothingDue === true) return "ENDED_AND_SETTLED";
  if (f.creditLive === true) return "CREDIT_OR_SETTLEMENT_WAITING";
  const pos = concessionPosition(f);
  if (!pos.known) return "NO_FINAL_APPROVAL";
  paise(f.amountPaise, "amountPaise");
  if (pos.duePaise === 0) return "NOTHING_OWED";
  if (f.amountPaise > pos.duePaise) return "MORE_THAN_OWED";
  if (f.amountPaise > pos.patientPaysPaise) return "MORE_THAN_PATIENT_PART";
  return null;
}
/** Concessions on a bill: the approved ones add to discountsPaise; a bill made before an approval is not current (remake it). */
export const approvedConcessionsPaise = (concessions) => (concessions ?? []).filter((c) => c.status === "APPROVED").reduce((s, c) => s + paise(c.amountPaise, "amountPaise"), 0);
export const CONCESSION_LINE_LABEL = "Concession";
export const CONCESSION_NOTE_MAX = 300;
/** A final bill made before a concession was approved on its admission is no longer current. */
export const billStaleAfterConcession = (billMadeAt, latestConcessionApprovedAt) =>
  latestConcessionApprovedAt !== null && latestConcessionApprovedAt !== undefined && new Date(latestConcessionApprovedAt).getTime() > new Date(billMadeAt).getTime();

// ---- The monthly discounts report (E4)
/** The kinds of discount the report lists. */
export const DISCOUNT_KINDS = freeze(["OPD_DISCOUNT", "IP_CONCESSION", "CLAIM_WRITE_OFF", "CLAIM_DEDUCTION"]);
export const DISCOUNT_KIND_LABELS = freeze({
  OPD_DISCOUNT: "OPD discount",
  IP_CONCESSION: "Inpatient concession",
  CLAIM_WRITE_OFF: "Claim write-off",
  CLAIM_DEDUCTION: "Claim deduction",
});
export const SCOPE_OF_DISCOUNT_KIND = freeze({ OPD_DISCOUNT: "DISCOUNT", IP_CONCESSION: "CONCESSION", CLAIM_WRITE_OFF: "WRITE_OFF", CLAIM_DEDUCTION: "WRITE_OFF" });
export const isMonthText = (v) => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) && v >= "0001-01" && v <= "9998-12";
/** The first and last hospital date of a month, and the UTC instants it spans (BL13: by approval date, in hospital time). */
export function monthRange(month) {
  if (!isMonthText(month)) throw new TypeError("expected YYYY-MM");
  const from = `${month}-01`;
  const nextFirst = addMonths(from, 1);
  const to = addDays(nextFirst, -1);
  return { month, from, to, startsAt: startOfHospitalDay(from), endsBefore: startOfHospitalDay(nextFirst) };
}
/** The month (YYYY-MM) a hospital date or instant falls in, in hospital time. */
export const monthOf = (when) => (isDateOnly(when) ? when : hospitalDate(new Date(when))).slice(0, 7);
/** The report's custom range: from and to inclusive hospital dates, at most this many days. */
export const REPORT_MAX_DAYS = 366;
export const reportRangeProblem = (from, to) => {
  if (!isDateOnly(from) || !isDateOnly(to)) return "NOT_A_DATE";
  if (from > to) return "FROM_AFTER_TO";
  return daysBetween(from, to) >= REPORT_MAX_DAYS ? "TOO_LONG" : null;
};
/** A discount above its approver's limit at the time (must be 0 in the report): `limitPaise` null = no limit, undefined = no row. */
export const aboveLimit = (amountPaise, limitPaise) => limitPaise !== null && (limitPaise === undefined || amountPaise > limitPaise);
export const CSV_COLUMNS = freeze(["date", "kind", "number", "department", "amount_rs", "reason", "proposedBy", "approvedBy"]);

// ---- Not billed (E5)
export const NOT_BILLED_TABS = freeze(["DONE_NO_CHARGE", "DONE_AFTER_REVERSAL", "EXCEPTION_WAITING"]);
export const NOT_BILLED_TAB_LABELS = freeze({ DONE_NO_CHARGE: "Done, no charge", DONE_AFTER_REVERSAL: "Done after the charge was reversed", EXCEPTION_WAITING: "Exceptions waiting" });
/** Sources of the first list, the charge.source_type values the view covers (the backend map finds each one's rule). */
export const NOT_BILLED_SOURCES = freeze([
  "OPD_CONSULTATION", "OPD_ORDER_ITEM", "PHARMACY_DISPENSE_OPD", "PHARMACY_DISPENSE_WARD", "BED_DAY", "OT_PROCEDURE", "OT_ANAESTHESIA", "OT_TIME", "OT_ITEM",
]);
/** An open charge exception is "waiting too long" after this many days (BL8). */
export const EXCEPTION_WAIT_DAYS = 2;
export const exceptionWaitingTooLong = (createdAt, now) => new Date(now).getTime() - new Date(createdAt).getTime() > EXCEPTION_WAIT_DAYS * 86_400_000;
export const NOT_BILLED_MAX_DAYS = 93;
export const notBilledRangeProblem = (from, to) => {
  const p = reportRangeProblem(from, to);
  if (p) return p;
  return daysBetween(from, to) >= NOT_BILLED_MAX_DAYS ? "TOO_LONG" : null;
};
export const NOT_BILLED_JOB_KEY = "billing.not_billed_check";
export const NOT_BILLED_JOB_HOUR = 2;
/** The nightly check's run status: any count above 0 needs review (not FAILED). */
export const notBilledRunStatus = (counts) => (NOT_BILLED_TABS.some((t) => (counts?.[t] ?? 0) > 0) ? "NEEDS_REVIEW" : "SUCCEEDED");

// ---- The interim bill on a set day (E6)
export const INTERIM_JOB_KEY = "billing.interim_bills";
export const INTERIM_JOB_HOUR = 6;
export const INTERIM_DAYS_DEFAULT = 7;
export const INTERIM_DAYS_MIN = 2;
export const INTERIM_DAYS_MAX = 30;
export const interimDaysValid = (n) => Number.isSafeInteger(n) && n >= INTERIM_DAYS_MIN && n <= INTERIM_DAYS_MAX;
/** The day of the stay: the admission's hospital date is day 1. */
export const stayDayNumber = (stayStartedOn, today) => daysBetween(stayStartedOn, today) + 1;
/**
 * Does the job make an interim bill for this admission today? Yes when it is in the ward, today is day N, 2N, 3N ... of the stay and no interim
 * bill (the system's or the executive's) has a bill date in the last N days (today included). { due, dayNumber, reason: null | "NOT_IN_WARD" | "NOT_SET_DAY" | "BILL_IN_LAST_DAYS" }.
 */
export function interimDue({ status, stayStartedOn, today, everyDays = INTERIM_DAYS_DEFAULT, lastInterimOn = null }) {
  if (!interimDaysValid(everyDays)) throw new RangeError("the set day is a whole number of days");
  const dayNumber = stayDayNumber(stayStartedOn, today);
  if (status !== "IN_WARD") return { due: false, dayNumber, reason: "NOT_IN_WARD" };
  if (dayNumber < everyDays || dayNumber % everyDays !== 0) return { due: false, dayNumber, reason: "NOT_SET_DAY" };
  if (lastInterimOn !== null && lastInterimOn !== undefined && daysBetween(lastInterimOn, today) < everyDays) return { due: false, dayNumber, reason: "BILL_IN_LAST_DAYS" };
  return { due: true, dayNumber, reason: null };
}
/** What the bill says when the system made it. */
export const systemInterimText = (dayNumber) => `Made by the system on day ${dayNumber} of the stay`;
