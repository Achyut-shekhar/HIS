// Planned discharge and the inpatient bill rules (Phase 2 slice 24, workflows Discharge 1 to 7 and Billing 4 and 6), pure and
// shared. The server decides with them; the screens preview with them. Nothing here reads the clock: callers pass `now`
// (a Date or an ISO instant string, UTC). Hospital dates are YYYY-MM-DD in Asia/Kolkata (dates.js). Money is integer paise
// (money.js): every function that takes or returns an amount refuses anything but a safe integer. DC1 to DC16 are the
// defaults the hospital confirms (spec D17).
import { addDays, financialYearLabel, hospitalDate, isDateOnly } from "./dates.js";

const MIN = 60_000;
const DAY = 86_400_000;

function ms(value, what) {
  const t = value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(t)) throw new TypeError(`${what} must be a real instant`);
  return t;
}
function paise(n, what) {
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(`${what} must be whole paise from 0`);
  return n;
}
function signedPaise(n, what) {
  if (!Number.isSafeInteger(n)) throw new TypeError(`${what} must be whole paise`);
  return n;
}
const count = (n, what) => {
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(`${what} must be a whole number from 0`);
  return n;
};

// ---- Discharge advice (D2)
export const ADVICE_STATUSES = Object.freeze(["LIVE", "WITHDRAWN", "REPLACED"]);
export const ADVICE_STATUS_LABELS = Object.freeze({ LIVE: "Advised", WITHDRAWN: "Withdrawn", REPLACED: "Expected time changed" });
/** The expected departure may be this many minutes before now (clock drift, a patient already at the door) ... */
export const EXPECTED_DEPARTURE_PAST_MINUTES = 5;
/** ... and at most this many days ahead. */
export const EXPECTED_DEPARTURE_AHEAD_DAYS = 7;
export const ADVICE_NOTE_MAX = 300;
export const ADVICE_REASON_MIN = 10;
export const ADVICE_REASON_MAX = 300;
export const EXPECTED_DEPARTURE_PROBLEMS = Object.freeze(["PAST", "TOO_FAR"]);
export const EXPECTED_DEPARTURE_PROBLEM_TEXT = Object.freeze({
  PAST: `The expected departure cannot be more than ${EXPECTED_DEPARTURE_PAST_MINUTES} minutes in the past`,
  TOO_FAR: `The expected departure cannot be more than ${EXPECTED_DEPARTURE_AHEAD_DAYS} days ahead`,
});

/** null when `expectedAt` is allowed at `now`, else "PAST" or "TOO_FAR". Exactly 5 minutes back and exactly 7 days ahead are allowed. */
export function expectedDepartureProblem(expectedAt, now) {
  const t = ms(expectedAt, "expectedAt");
  const n = ms(now, "now");
  if (t < n - EXPECTED_DEPARTURE_PAST_MINUTES * MIN) return "PAST";
  if (t > n + EXPECTED_DEPARTURE_AHEAD_DAYS * DAY) return "TOO_FAR";
  return null;
}

/**
 * The advice-to-departure clock (DC12). `adviceAt` is the first advice of an unbroken chain (a changed expected time does not
 * restart it; a withdrawn advice breaks the chain). `endAt` is the departure when the patient has left, else now. Whole minutes
 * elapsed (never negative), plus the hospital dates it started and ended on, so a clock across midnight reads right.
 */
export function adviceClock(adviceAt, endAt) {
  const a = ms(adviceAt, "adviceAt");
  const e = ms(endAt, "endAt");
  const minutes = Math.max(0, Math.floor((e - a) / MIN));
  return { minutes, text: adviceClockText(minutes), adviceDate: hospitalDate(new Date(a)), endDate: hospitalDate(new Date(Math.max(a, e))) };
}
/** 0 -> "0 min", 75 -> "1 h 15 min", 1500 -> "1 d 1 h" (minutes drop out from a day). */
export function adviceClockText(minutes) {
  count(minutes, "minutes");
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  if (h < 24) return `${h} h ${minutes % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

// ---- Discharge summary (D3)
export const CONDITIONS = Object.freeze(["IMPROVED", "STABLE", "UNCHANGED", "DETERIORATED"]);
export const CONDITION_LABELS = Object.freeze({ IMPROVED: "Improved", STABLE: "Stable", UNCHANGED: "Unchanged", DETERIORATED: "Deteriorated" });
export const SUMMARY_VERSION_STATUSES = Object.freeze(["DRAFT", "SIGNED"]);
export const SUMMARY_VERSION_STATUS_LABELS = Object.freeze({ DRAFT: "Draft", SIGNED: "Signed" });

/** The sections in print order. `source`: TYPED by the doctor, SERVER filled at every read (and frozen into the signed version), or MIXED. */
export const SUMMARY_SECTIONS = Object.freeze([
  Object.freeze({ key: "header", label: "Patient and stay", source: "SERVER", requiredToSign: false }),
  Object.freeze({ key: "diagnoses", label: "Diagnoses", source: "MIXED", requiredToSign: true }),
  Object.freeze({ key: "procedures", label: "Procedures", source: "MIXED", requiredToSign: false }),
  Object.freeze({ key: "keyResults", label: "Key results", source: "MIXED", requiredToSign: false }),
  Object.freeze({ key: "course", label: "Course in hospital", source: "TYPED", requiredToSign: true }),
  Object.freeze({ key: "condition", label: "Condition at discharge", source: "TYPED", requiredToSign: true }),
  Object.freeze({ key: "medicines", label: "Medicines on discharge", source: "TYPED", requiredToSign: false }),
  Object.freeze({ key: "allergies", label: "Allergies", source: "SERVER", requiredToSign: false }),
  Object.freeze({ key: "followUp", label: "Follow-up", source: "TYPED", requiredToSign: false }),
  Object.freeze({ key: "advice", label: "Advice", source: "TYPED", requiredToSign: false }),
]);
export const SUMMARY_LIMITS = Object.freeze({
  finalDiagnoses: 10,
  diagnosisChars: 200,
  bedsideProcedures: 10,
  procedureChars: 200,
  keyResults: 30,
  courseMax: 4000,
  conditionTextMax: 500,
  medicineLines: 30,
  medicineNameMax: 120,
  doseMax: 60,
  routeMax: 40,
  frequencyMax: 60,
  durationDaysMax: 365,
  medicineInstructionsMax: 200,
  followUpInstructionsMax: 500,
  adviceMax: 1000,
  amendReasonMin: 10,
  amendReasonMax: 300,
  withdrawReasonMin: 10,
});
/** The follow-up date must be after today (D3): the earliest allowed date, and how far ahead (a year). */
export const FOLLOW_UP_MAX_DAYS_AHEAD = 366;
/** The earliest follow-up date given the hospital date `today`. */
export const earliestFollowUpDate = (today) => addDays(today, 1);
/** null when `date` is a real date after `today` and at most 366 days ahead, else "NOT_AFTER_TODAY", "TOO_FAR" or "NOT_A_DATE". */
export function followUpDateProblem(date, today) {
  if (!isDateOnly(date)) return "NOT_A_DATE";
  if (date <= today) return "NOT_AFTER_TODAY";
  if (date > addDays(today, FOLLOW_UP_MAX_DAYS_AHEAD)) return "TOO_FAR";
  return null;
}
export const FOLLOW_UP_PROBLEM_TEXT = Object.freeze({
  NOT_A_DATE: "Enter the follow-up date as a date",
  NOT_AFTER_TODAY: "The follow-up date must be after today",
  TOO_FAR: "The follow-up date is too far ahead",
});

export const SUMMARY_BLOCK_CODES = Object.freeze(["NO_LIVE_ADVICE", "NO_FINAL_DIAGNOSIS", "NO_COURSE", "NO_CONDITION", "NOT_A_DRAFT"]);
export const SUMMARY_BLOCK_TEXT = Object.freeze({
  NO_LIVE_ADVICE: "Advise discharge before signing the summary",
  NO_FINAL_DIAGNOSIS: "Add at least one final diagnosis",
  NO_COURSE: "Write the course in hospital",
  NO_CONDITION: "Choose the condition at discharge",
  NOT_A_DRAFT: "Only a draft can be signed",
});
/**
 * What signing needs (D3): a live advice, a final diagnosis, the course in hospital and the condition. Takes the typed part of the draft
 * ({ finalDiagnoses: [string], course: string | null, condition: CONDITIONS | null }), `hasLiveAdvice` and `isDraft`. Returns the
 * reasons in a fixed order ([] = may be signed), each { code, text }. A blank course (only spaces) counts as missing.
 */
export function summarySignProblems({ finalDiagnoses = [], course = null, condition = null, hasLiveAdvice = false, isDraft = true } = {}) {
  const out = [];
  if (!isDraft) out.push("NOT_A_DRAFT");
  if (!hasLiveAdvice) out.push("NO_LIVE_ADVICE");
  if (!Array.isArray(finalDiagnoses) || !finalDiagnoses.some((d) => typeof d === "string" && d.trim() !== "")) out.push("NO_FINAL_DIAGNOSIS");
  if (typeof course !== "string" || course.trim() === "") out.push("NO_COURSE");
  if (!CONDITIONS.includes(condition)) out.push("NO_CONDITION");
  return out.map((code) => ({ code, text: SUMMARY_BLOCK_TEXT[code] }));
}
/**
 * DC1: only the admission's consultant (the IPD encounter's doctor) or the head of the admission's department signs. The ICU doctor
 * drafts but never signs (`holdsSign` is inpatient.discharge.summary.sign: the ICU doctor does not hold it).
 */
export const mayProposeSign = ({ holdsSign, isConsultant, isHeadOfDepartment }) => holdsSign === true && (isConsultant === true || isHeadOfDepartment === true);
/** A summary can be printed only when its version is signed ("the consultant signs before it is printed"). */
export const summaryPrintable = (versionStatus) => versionStatus === "SIGNED";

// ---- Clearances (D4)
export const CLEARANCE_KINDS = Object.freeze(["NURSING", "PHARMACY"]);
export const CLEARANCE_KIND_LABELS = Object.freeze({ NURSING: "Nursing clearance", PHARMACY: "Pharmacy clearance" });
/** The nursing ticks (DC6). All must be true to record the clearance. The wristband is not a tick: it stays on until the patient leaves. */
export const NURSING_CLEARANCE_ITEMS = Object.freeze([
  Object.freeze({ key: "linesAndDevicesRemoved", label: "Lines and devices removed" }),
  Object.freeze({ key: "belongingsHandedOver", label: "Belongings handed over" }),
  Object.freeze({ key: "medicinesSentBack", label: "Medicines sent back to the pharmacy" }),
]);
export const CLEARANCE_BLOCK_CODES = Object.freeze(["DEVICE_ACTIVE", "RETURN_PENDING", "NO_LIVE_ADVICE", "ALREADY_RECORDED"]);
/** Words for a clearance refusal. `detail.device` is the device's label (deviceLabel() in icu-rules.js), `detail.count` the open labels or returns. */
export function clearanceBlockText(code, detail = {}) {
  switch (code) {
    case "DEVICE_ACTIVE":
      return typeof detail.device === "string" && detail.device !== "" ? `Remove the ${detail.device} on the Devices tab first` : "Remove the devices on the Devices tab first";
    case "RETURN_PENDING":
      return "Returned medicines are credited before the final bill: the pharmacy has returns still to check";
    case "NO_LIVE_ADVICE":
      return "Advise discharge first";
    case "ALREADY_RECORDED":
      return "This clearance is recorded already";
    default:
      throw new TypeError("not a clearance block code");
  }
}
/** True when every nursing tick is exactly `true`. */
export const nursingTicksComplete = (ticks) => NURSING_CLEARANCE_ITEMS.every((i) => ticks?.[i.key] === true);
export const CLEARANCE_UNDO_REASON_MIN = 10;
export const CLEARANCE_UNDO_REASON_MAX = 300;

// ---- Readiness of the final bill and of the gate pass (D6 and D8)
export const FINAL_BILL_REASON_CODES = Object.freeze([
  "NO_LIVE_ADVICE",
  "PHARMACY_CLEARANCE_MISSING",
  "PENDING_LAB_ORDER",
  "PENDING_RADIOLOGY_ORDER",
  "PENDING_OT_BOOKING",
  "RETURN_PENDING",
  "CHARGE_EXCEPTION_OPEN",
  "CENSUS_NOT_RUN",
]);
export const GATE_PASS_REASON_CODES = Object.freeze([
  "NO_LIVE_ADVICE",
  "SUMMARY_NOT_SIGNED",
  "NURSING_CLEARANCE_MISSING",
  "PHARMACY_CLEARANCE_MISSING",
  "NO_CURRENT_FINAL_BILL",
  "NOT_SETTLED",
  "REFUND_NOT_REQUESTED",
]);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/**
 * The words of one reason. `detail`: { count } for the pending lists, { dates: [YYYY-MM-DD] } for CENSUS_NOT_RUN (the dates whose census has
 * not run, oldest first). Throws on a code that is not a reason code of the check (final or gate pass).
 */
export function readinessReasonText(code, detail = {}) {
  switch (code) {
    case "NO_LIVE_ADVICE":
      return "Discharge has not been advised";
    case "PHARMACY_CLEARANCE_MISSING":
      return "The pharmacy clearance is not recorded";
    case "PENDING_LAB_ORDER":
      return `${plural(count(detail.count ?? 1, "count"), "lab test is", "lab tests are")} still waiting for a result`;
    case "PENDING_RADIOLOGY_ORDER":
      return `${plural(count(detail.count ?? 1, "count"), "imaging study is", "imaging studies are")} not finished yet`;
    case "PENDING_OT_BOOKING":
      return `${plural(count(detail.count ?? 1, "count"), "operation is", "operations are")} booked and not closed`;
    case "RETURN_PENDING":
      return "Returned medicines are credited before the final bill: a return waits for the pharmacy check";
    case "CHARGE_EXCEPTION_OPEN":
      return `${plural(count(detail.count ?? 1, "count"), "charge has", "charges have")} no price yet: billing prices them first`;
    case "CENSUS_NOT_RUN": {
      const dates = Array.isArray(detail.dates) ? detail.dates : [];
      if (dates.length === 0 || !dates.every(isDateOnly)) throw new TypeError("CENSUS_NOT_RUN needs the dates that have not run");
      return dates.length === 1 ? `Last night's census (${dates[0]}) has not run yet` : `The census of ${dates.length} nights has not run yet (from ${dates[0]})`;
    }
    case "SUMMARY_NOT_SIGNED":
      return "The discharge summary is not signed";
    case "NURSING_CLEARANCE_MISSING":
      return "The nursing clearance is not recorded";
    case "NO_CURRENT_FINAL_BILL":
      return "There is no current final bill: make it again if charges were posted after it";
    case "NOT_SETTLED":
      return "The amount due is not paid and no discharge credit is approved for this bill";
    case "REFUND_NOT_REQUESTED":
      return "The deposit left over has no refund request";
    default:
      throw new TypeError("not a readiness reason code");
  }
}
const reason = (code, detail) => ({ code, text: readinessReasonText(code, detail), ...(detail?.count !== undefined ? { count: detail.count } : {}), ...(detail?.dates !== undefined ? { dates: detail.dates } : {}) });

/**
 * The census dates whose run is needed before a final bill (D6 item 6): every hospital date from the one the first night starts on
 * (the date of the first bed stay's start) through yesterday. A stay that started today needs none. Oldest first.
 * The census of date D is taken as of 00:00 of D+1, so at 00:10 hospital time, "yesterday" is a night that has only just ended.
 */
export function censusDatesNeeded(firstStayStartedAt, now) {
  const first = hospitalDate(new Date(ms(firstStayStartedAt, "firstStayStartedAt")));
  const yesterday = addDays(hospitalDate(new Date(ms(now, "now"))), -1);
  const out = [];
  for (let d = first; d <= yesterday; d = addDays(d, 1)) out.push(d);
  return out;
}
/** The needed dates for which no current successful census run exists (`ranDates`: the dates that have one). Oldest first. */
export function missingCensusDates(neededDates, ranDates) {
  const ran = new Set(ranDates);
  return neededDates.filter((d) => !ran.has(d));
}

/**
 * Readiness check 1, before the final bill is made. `facts`: { hasLiveAdvice, pharmacyCleared, pendingLabOrders, pendingRadiologyOrders,
 * pendingOtBookings, pendingReturns, openChargeExceptions (counts, whole numbers from 0), missingCensusDates: [YYYY-MM-DD] }.
 * Returns every reason at once, in a fixed order; [] means the bill may be made. Anything not a boolean or count throws, never a silent pass.
 */
export function finalBillReasons(facts) {
  const out = [];
  if (facts?.hasLiveAdvice !== true) out.push(reason("NO_LIVE_ADVICE"));
  if (facts?.pharmacyCleared !== true) out.push(reason("PHARMACY_CLEARANCE_MISSING"));
  const lab = count(facts?.pendingLabOrders, "pendingLabOrders");
  const rad = count(facts?.pendingRadiologyOrders, "pendingRadiologyOrders");
  const ot = count(facts?.pendingOtBookings, "pendingOtBookings");
  const ret = count(facts?.pendingReturns, "pendingReturns");
  const exc = count(facts?.openChargeExceptions, "openChargeExceptions");
  if (lab > 0) out.push(reason("PENDING_LAB_ORDER", { count: lab }));
  if (rad > 0) out.push(reason("PENDING_RADIOLOGY_ORDER", { count: rad }));
  if (ot > 0) out.push(reason("PENDING_OT_BOOKING", { count: ot }));
  if (ret > 0) out.push(reason("RETURN_PENDING", { count: ret }));
  if (exc > 0) out.push(reason("CHARGE_EXCEPTION_OPEN", { count: exc }));
  const dates = facts?.missingCensusDates;
  if (!Array.isArray(dates)) throw new TypeError("missingCensusDates must be a list");
  if (dates.length > 0) out.push(reason("CENSUS_NOT_RUN", { dates }));
  return out;
}

/**
 * Readiness check 2, before the gate pass. `facts`: { hasLiveAdvice, summarySigned (the latest version is signed), nursingCleared,
 * pharmacyCleared (both recorded and not undone), currentFinalBill (a live final bill that is current), balancePaise (signed, as the bill
 * page shows it: deposits and settlements - refunds paid - net charges), creditApproved (an approved discharge credit bound to this final bill),
 * refundRequested (a refund request exists for the credit) }. Returns every reason at once; [] means the gate pass may be issued.
 * Settled: the balance is zero or more, or an approved credit covers the amount due. A positive balance needs a refund request (D8 item 6),
 * except that a balance already refunded in full reads as zero.
 */
export function gatePassReasons(facts) {
  const out = [];
  if (facts?.hasLiveAdvice !== true) out.push(reason("NO_LIVE_ADVICE"));
  if (facts?.summarySigned !== true) out.push(reason("SUMMARY_NOT_SIGNED"));
  if (facts?.nursingCleared !== true) out.push(reason("NURSING_CLEARANCE_MISSING"));
  if (facts?.pharmacyCleared !== true) out.push(reason("PHARMACY_CLEARANCE_MISSING"));
  const hasBill = facts?.currentFinalBill === true;
  if (!hasBill) out.push(reason("NO_CURRENT_FINAL_BILL"));
  const balance = signedPaise(facts?.balancePaise, "balancePaise");
  // Without a current final bill the balance is not final, so settlement and refund are not judged.
  if (hasBill) {
    if (balance < 0 && facts?.creditApproved !== true) out.push(reason("NOT_SETTLED"));
    if (balance > 0 && facts?.refundRequested !== true) out.push(reason("REFUND_NOT_REQUESTED"));
  }
  return out;
}

// ---- Money on the inpatient bill (D5, D7)
/**
 * The balance of an admission, signed paise: deposits + settlement receipts - deposit refunds paid - net charges (charges - reversals - credits
 * - approved discounts). Negative is an amount due, positive a deposit to refund. Extends admissionBalancePaise of inpatient-rules.js for the
 * SETTLEMENT receipt kind.
 */
export function inpatientBalancePaise({ depositsPaise, settlementsPaise = 0, depositRefundsPaidPaise, netChargesPaise }) {
  paise(depositsPaise, "depositsPaise");
  paise(settlementsPaise, "settlementsPaise");
  paise(depositRefundsPaidPaise, "depositRefundsPaidPaise");
  paise(netChargesPaise, "netChargesPaise");
  return depositsPaise + settlementsPaise - depositRefundsPaidPaise - netChargesPaise;
}
/** { duePaise, creditPaise } from a signed balance: exactly one of them is more than 0, or both are 0. */
export function settlementPosition(balancePaise) {
  signedPaise(balancePaise, "balancePaise");
  return balancePaise < 0 ? { duePaise: -balancePaise, creditPaise: 0 } : { duePaise: 0, creditPaise: balancePaise };
}
/** The most a settlement receipt may take: the amount due on the current final bill. null when `amountPaise` is allowed, else a problem code. */
export function settlementProblem(amountPaise, duePaise) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 1) return "NOT_POSITIVE";
  paise(duePaise, "duePaise");
  return amountPaise > duePaise ? "EXCEEDS_DUE" : null;
}
export const SETTLEMENT_PROBLEM_TEXT = Object.freeze({
  NOT_POSITIVE: "Enter the amount as a whole number of paise from 1",
  EXCEEDS_DUE: "The amount is more than the amount due",
});
/** The credit still to be refunded: the credit of the final bill less refunds already requested and not yet paid (computed, never typed). */
export function refundableCreditPaise(balancePaise, requestedUnpaidPaise = 0) {
  signedPaise(balancePaise, "balancePaise");
  paise(requestedUnpaidPaise, "requestedUnpaidPaise");
  return Math.max(0, balancePaise - requestedUnpaidPaise);
}
/**
 * Splits a refund of `creditPaise` across the deposit receipts, in the order given (the caller passes newest first), so each refund row stays
 * within one receipt's unrefunded amount. `receipts`: [{ id, unrefundedPaise }]. Returns [{ receiptId, amountPaise }] with amounts above 0 summing
 * to creditPaise. Throws a RangeError when the receipts cannot cover it (the server never lets that reach a refund).
 */
export function splitRefundAcrossReceipts(receipts, creditPaise) {
  paise(creditPaise, "creditPaise");
  let left = creditPaise;
  const out = [];
  for (const r of receipts) {
    if (left === 0) break;
    const room = paise(r.unrefundedPaise, "unrefundedPaise");
    const take = Math.min(room, left);
    if (take > 0) {
      out.push({ receiptId: r.id, amountPaise: take });
      left -= take;
    }
  }
  if (left > 0) throw new RangeError("the deposit receipts cannot cover the refund");
  return out;
}

// ---- Bills (D5, D6)
export const IP_BILL_KINDS = Object.freeze(["INTERIM", "FINAL"]);
export const IP_BILL_KIND_LABELS = Object.freeze({ INTERIM: "Interim bill", FINAL: "Final bill" });
/** A bill is LIVE until a newer final bill supersedes it (a final bill only; interim bills stay LIVE). */
export const IP_BILL_STATUSES = Object.freeze(["LIVE", "SUPERSEDED"]);
export const IP_BILL_STATUS_LABELS = Object.freeze({ LIVE: "Live", SUPERSEDED: "Superseded" });
export const IP_BILL_LINE_CATEGORIES = Object.freeze(["BED", "MEDICINE", "LAB", "RADIOLOGY", "OT", "ANAESTHESIA", "OT_TIME", "OT_ITEM", "OTHER", "PACKAGE"]);
export const IP_BILL_LINE_CATEGORY_LABELS = Object.freeze({
  BED: "Bed days",
  MEDICINE: "Ward medicines",
  LAB: "Laboratory",
  RADIOLOGY: "Imaging",
  OT: "Operation",
  ANAESTHESIA: "Anaesthesia",
  OT_TIME: "Operation theatre time",
  OT_ITEM: "Operation theatre items",
  OTHER: "Other",
  PACKAGE: "Package",
});
export const BILL_LINE_KINDS = Object.freeze(["CHARGE", "REVERSAL", "CREDIT", "PACKAGE", "CONCESSION"]);
export const BILL_LINE_KIND_LABELS = Object.freeze({ CHARGE: "Charge", REVERSAL: "Reversal", CREDIT: "Medicine return credit", PACKAGE: "Package", CONCESSION: "Concession" });
export const BILL_REASON_MIN = 10;
export const BILL_REASON_MAX = 300;
export const PACKAGES_NOT_SET_UP_TEXT = "Packages are not set up";
export const CHARGES_AFTER_BILL_TEXT = "Charges were posted after this final bill: make it again";
export const GATE_PASS_VOID_TEXT = "The final bill is no longer current: make the final bill again, then issue a new gate pass";

/** Number prefixes and the gap-free series each is counted in (the numbering engine's `series`; the period is the financial year label). */
export const DISCHARGE_NUMBER_PREFIX = Object.freeze({ INTERIM_BILL: "IB", FINAL_BILL: "FB", GATE_PASS: "GP" });
export const DISCHARGE_NUMBER_SERIES = Object.freeze({
  INTERIM_BILL: "billing.ip_bill.interim",
  FINAL_BILL: "billing.ip_bill.final",
  GATE_PASS: "inpatient.gate_pass",
});
export const BILL_NUMBER_PATTERN = /^(?:IB|FB)-\d{4}-\d{6}$/;
export const FINAL_BILL_NUMBER_PATTERN = /^FB-\d{4}-\d{6}$/;
export const GATE_PASS_NUMBER_PATTERN = /^GP-\d{4}-\d{6}$/;
/** "FB-2627-000123": the prefix, the financial year of the hospital date the document is made on and the 6-digit sequence from the numbering engine. */
export function dischargeNumber(kind, hospitalDay, sequence) {
  const prefix = DISCHARGE_NUMBER_PREFIX[kind];
  if (!Object.hasOwn(DISCHARGE_NUMBER_PREFIX, kind)) throw new TypeError("not a discharge document kind");
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > 999_999) throw new RangeError("the sequence must be 1 to 999999");
  return `${prefix}-${financialYearLabel(hospitalDay)}-${String(sequence).padStart(6, "0")}`;
}
/** The numbering-engine period of a document made on `hospitalDay`. */
export const dischargeNumberPeriod = (hospitalDay) => financialYearLabel(hospitalDay);

/**
 * `billed_through` (D6): the hospital date the final bill is made on. The census posts no bed-day for a census date on or before it.
 * True when an admission's bed-day for `censusDate` must be skipped because of the live final bill's `billedThrough` (null: no final bill).
 */
export function bedDaySkipped(censusDate, billedThrough) {
  if (!isDateOnly(censusDate)) throw new TypeError("censusDate must be a date");
  if (billedThrough === null || billedThrough === undefined) return false;
  if (!isDateOnly(billedThrough)) throw new TypeError("billedThrough must be a date");
  return censusDate <= billedThrough;
}
/** A final bill is current while nothing was posted on the admission after it (compares the ledger's newest posting time and the bill's time). */
export function finalBillIsCurrent(billMadeAt, latestPostingAt) {
  const bill = ms(billMadeAt, "billMadeAt");
  if (latestPostingAt === null || latestPostingAt === undefined) return true;
  return ms(latestPostingAt, "latestPostingAt") <= bill;
}

// ---- Discharge credit (D7)
export const DISCHARGE_CREDIT_REASONS = Object.freeze(["PAYER_WILL_PAY", "DUES_ACCEPTED"]);
export const DISCHARGE_CREDIT_REASON_LABELS = Object.freeze({ PAYER_WILL_PAY: "Payer will pay", DUES_ACCEPTED: "Dues accepted" });
export const DISCHARGE_CREDIT_NOTE_MIN = 20;
export const DISCHARGE_CREDIT_NOTE_MAX = 500;
export const DISCHARGE_CREDIT_STATUSES = Object.freeze(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN", "VOID"]);
export const DISCHARGE_CREDIT_STATUS_LABELS = Object.freeze({ PENDING: "Waiting for approval", APPROVED: "Approved", REJECTED: "Rejected", WITHDRAWN: "Withdrawn", VOID: "Void: the final bill was made again" });
export const PAYER_REFERENCE_MAX = 40;

// ---- Gate pass and departure (D8, D9)
export const GATE_PASS_STATUSES = Object.freeze(["VALID", "VOID", "USED"]);
export const GATE_PASS_STATUS_LABELS = Object.freeze({ VALID: "Cleared to leave", VOID: "Void", USED: "Used: the patient left" });
/** Why a gate pass is VOID or refused at departure. */
export const GATE_PASS_REFUSALS = Object.freeze(["NOT_THIS_ADMISSION", "VOID", "USED", "NOT_FOUND"]);
export const GATE_PASS_REFUSAL_TEXT = Object.freeze({
  NOT_THIS_ADMISSION: "This gate pass belongs to another patient",
  VOID: GATE_PASS_VOID_TEXT,
  USED: "This gate pass was used already",
  NOT_FOUND: "No gate pass has this number",
});
/** The kinds of end record. Only DISCHARGED is allowed in slice 24 (the database CHECK); the next slice lifts it. */
export const ADMISSION_END_KINDS = Object.freeze(["DISCHARGED", "LAMA", "DEATH", "REFERRED", "ABSCONDED"]);
export const ADMISSION_END_KINDS_ALLOWED_NOW = Object.freeze(["DISCHARGED"]);
export const ADMISSION_END_KIND_LABELS = Object.freeze({ DISCHARGED: "Discharged", LAMA: "Left against medical advice", DEATH: "Died", REFERRED: "Referred out", ABSCONDED: "Absconded" });
/** The reason recorded on every medicine order still active when the patient leaves. */
export const DEPARTURE_STOP_REASON = "Discharged";

// ---- The Discharges board (D11)
export const DISCHARGE_BOARD_REFRESH_SECONDS = 60;
export const DISCHARGE_BOARD_VIEWS = Object.freeze(["ADVISED", "LEFT_TODAY", "ALL"]);
export const DISCHARGE_BOARD_VIEW_LABELS = Object.freeze({ ADVISED: "Advised, not left", LEFT_TODAY: "Left today", ALL: "All" });
/** The steps shown as ticks, in order. */
export const DISCHARGE_STEPS = Object.freeze(["SUMMARY_SIGNED", "NURSING_CLEARANCE", "PHARMACY_CLEARANCE", "FINAL_BILL", "SETTLED", "GATE_PASS", "LEFT"]);
export const DISCHARGE_STEP_LABELS = Object.freeze({
  SUMMARY_SIGNED: "Summary signed",
  NURSING_CLEARANCE: "Nursing clearance",
  PHARMACY_CLEARANCE: "Pharmacy clearance",
  FINAL_BILL: "Final bill",
  SETTLED: "Settled or credit approved",
  GATE_PASS: "Gate pass",
  LEFT: "Left",
});
/** The label a step shows when it is not done, for the final bill that is not current (DC7 / D6). */
export const FINAL_BILL_NOT_CURRENT_LABEL = "Final bill not current";
