// Pure rules for the other ways a stay ends (Phase 2 slice 25): LAMA, referral out, absconded and death, and the death, LAMA and
// referral reviews. No I/O. Shared by the API, the database tests and the web app, so each rule is written once.
// Instants are ISO strings or Dates (UTC); dates are YYYY-MM-DD hospital dates (dates.js). Money is integer paise (money.js).
import { addDays, daysBetween, hospitalDate, isDateOnly } from "./dates.js";
import { isPaise } from "./money.js";

// ---- Kinds and statuses (E2)
/** The kinds of end record this slice adds; a discharge has no end record. The same words as ADMISSION_END_KINDS. */
export const END_RECORD_KINDS = Object.freeze(["LAMA", "DEATH", "REFERRED", "ABSCONDED"]);
export const END_RECORD_KIND_LABELS = Object.freeze({ LAMA: "Left against medical advice", DEATH: "Died", REFERRED: "Referred out", ABSCONDED: "Absconded" });
/** Short names for buttons and tabs. */
export const END_RECORD_KIND_SHORT = Object.freeze({ LAMA: "LAMA", DEATH: "Death", REFERRED: "Referral out", ABSCONDED: "Absconded" });
/** The reason written on every medicine order stopped by an end (E2). */
export const END_STOP_REASON = Object.freeze({ LAMA: "LAMA", DEATH: "Died", REFERRED: "Referred out", ABSCONDED: "Absconded" });
/** The kind in words inside "Stay ended: <kind>", the reason of the discharge advice closed and of each pending order cancelled (E2). */
export const STAY_ENDED_WORDS = Object.freeze({ LAMA: "LAMA", DEATH: "death", REFERRED: "referred out", ABSCONDED: "absconded" });
export const stayEndedReason = (kind) => {
  if (!Object.hasOwn(STAY_ENDED_WORDS, kind)) throw new TypeError("not an end record kind");
  return `Stay ended: ${STAY_ENDED_WORDS[kind]}`;
};

/** RECORDED (recorded, the stay not ended yet) then ENDED, or WITHDRAWN (LAMA and referral, before the departure), or VOIDED (death, through the approval). */
export const END_RECORD_STATUSES = Object.freeze(["RECORDED", "ENDED", "WITHDRAWN", "VOIDED"]);
export const END_RECORD_STATUS_LABELS = Object.freeze({ RECORDED: "Recorded", ENDED: "Stay ended", WITHDRAWN: "Withdrawn", VOIDED: "Voided" });
/** The statuses the "one live end record per admission" index covers. */
export const END_RECORD_LIVE_STATUSES = Object.freeze(["RECORDED", "ENDED"]);
export const END_RECORD_WITHDRAWABLE_KINDS = Object.freeze(["LAMA", "REFERRED"]);
export const END_RECORD_DEPARTURE_KINDS = Object.freeze(["LAMA", "REFERRED"]);
export const isWithdrawable = (kind, status) => status === "RECORDED" && END_RECORD_WITHDRAWABLE_KINDS.includes(kind);
/** "Patient left" after a LAMA or a referral: the record is RECORDED (E3, E4). */
export const mayRecordDeparture = (kind, status) => status === "RECORDED" && END_RECORD_DEPARTURE_KINDS.includes(kind);

// ---- Times (E2)
/** A clinical time may be at most this far ahead of the server clock. */
export const FUTURE_TOLERANCE_SECONDS = 120;
export const STAY_END_TIME_PROBLEMS = Object.freeze(["INVALID", "FUTURE", "BEFORE_ARRIVAL"]);
export const STAY_END_TIME_PROBLEM_TEXT = Object.freeze({
  INVALID: "Enter the date and time",
  FUTURE: "That time is in the future",
  BEFORE_ARRIVAL: "That time is before the patient reached the ward",
});
const ms = (t) => (t instanceof Date ? t.getTime() : Date.parse(t));
/**
 * Why a clinical time (death, form signed, noticed, informed, handed over) is refused, or null: not a real instant, more than
 * FUTURE_TOLERANCE_SECONDS after `now` (exactly that much is allowed), or before the admission's ward arrival (equal is allowed).
 */
export function clinicalTimeProblem(eventAt, { wardArrivedAt, now }) {
  const t = ms(eventAt);
  const n = ms(now);
  if (!Number.isFinite(t) || !Number.isFinite(n)) return "INVALID";
  if (t > n + FUTURE_TOLERANCE_SECONDS * 1000) return "FUTURE";
  if (wardArrivedAt !== null && wardArrivedAt !== undefined) {
    const a = ms(wardArrivedAt);
    if (Number.isFinite(a) && t < Math.floor(a / 60_000) * 60_000) return "BEFORE_ARRIVAL"; // whole minutes: the arrival is stamped with seconds
  }
  return null;
}

// ---- Age (E3): a patient under 18 at the moment of the form cannot sign it
export const ADULT_AGE_YEARS = 18;
/** Completed years at the hospital date of `at`; a birth date after that date counts as 0. The server stores this number on the LAMA record. */
export function ageYearsAt(dateOfBirth, at) {
  if (!isDateOnly(dateOfBirth)) throw new TypeError("expected a real YYYY-MM-DD date");
  const day = hospitalDate(at instanceof Date ? at : new Date(at));
  // The month-day comparison PostgreSQL's age() makes (the database guard of the LAMA form uses it), so a 29 February birthday is reached on 1 March in a common year.
  return dateOfBirth > day ? 0 : Number(day.slice(0, 4)) - Number(dateOfBirth.slice(0, 4)) - (day.slice(5) < dateOfBirth.slice(5) ? 1 : 0);
}
/** The 18th birthday itself (hospital date) is an adult: 2008-12-21 is under 18 until 2026-12-20 23:59:59 IST and 18 from 2026-12-21 00:00 IST. */
export const isUnder18At = (dateOfBirth, at) => ageYearsAt(dateOfBirth, at) < ADULT_AGE_YEARS;
/** A relative must sign when the patient is under 18 or the doctor marks the patient as not able to sign. Returns the reason code or null. */
export function lamaRelativeRequired({ under18, unableToSign }) {
  if (under18 === true) return "UNDER_18";
  if (unableToSign === true) return "UNABLE_TO_SIGN";
  return null;
}
export const LAMA_RELATIVE_REQUIRED_TEXT = Object.freeze({
  UNDER_18: "The patient is under 18: a relative signs the LAMA form",
  UNABLE_TO_SIGN: "The patient cannot sign: a relative signs the LAMA form",
});

// ---- Dues at the event (E2): the balance is computed by the server, never typed
export const DUES_STATUSES = Object.freeze(["SETTLED", "OUTSTANDING", "PANEL"]);
export const DUES_STATUS_LABELS = Object.freeze({ SETTLED: "Settled", OUTSTANDING: "Dues outstanding", PANEL: "Panel: billed to the payer" });
/** The balance is signed (inpatientBalancePaise): zero or more is settled, below zero is dues. A panel admission is PANEL whatever the balance. */
export function duesStatus({ balancePaise, isPanel = false }) {
  if (!Number.isSafeInteger(balancePaise)) throw new TypeError("balancePaise must be a whole number of paise");
  if (isPanel) return "PANEL";
  return balancePaise >= 0 ? "SETTLED" : "OUTSTANDING";
}

// ---- Free-text limits
export const STAY_END_LIMITS = Object.freeze({
  risksMin: 20,
  risksMax: 1000,
  reasonTextMax: 500,
  withdrawReasonMin: 10,
  withdrawReasonMax: 300,
  hospitalNameMax: 200,
  personNameMax: 100,
  departmentMax: 100,
  relationMax: 40,
  phoneMax: 20,
  paperFormNoMax: 40,
  searchMin: 20,
  searchMax: 1000,
  policeReasonMin: 10,
  policeReasonMax: 300,
  policeStationMax: 100,
  policeReferenceMax: 60,
  rankMax: 40,
  badgeMax: 40,
  causeMax: 200,
  intervalMax: 60,
  otherConditionsMax: 500,
  resuscitationNoteMax: 300,
  medicoLegalNoteMax: 300,
  noRelativeNoteMin: 10,
  noRelativeNoteMax: 300,
  voidReasonMin: 20,
  voidReasonMax: 500,
  amendReasonMin: 10,
  amendReasonMax: 300,
  registrationRefMax: 60,
  acknowledgeNoteMax: 300,
  idProofLast4: 4,
});
export const PHONE_PATTERN = /^[0-9+\-() ]{6,20}$/;
export const ID_LAST4_PATTERN = /^[A-Za-z0-9]{4}$/;

// ---- E3 LAMA
export const LAMA_REASONS = Object.freeze(["FINANCIAL", "WANTS_OTHER_HOSPITAL", "NOT_SATISFIED", "FAMILY_REASONS", "FEELS_BETTER", "OTHER"]);
export const LAMA_REASON_LABELS = Object.freeze({
  FINANCIAL: "Financial",
  WANTS_OTHER_HOSPITAL: "Wants another hospital",
  NOT_SATISFIED: "Not satisfied with the care",
  FAMILY_REASONS: "Family reasons",
  FEELS_BETTER: "Feels better",
  OTHER: "Other",
});
/** Who signed the LAMA form. */
export const LAMA_SIGNERS = Object.freeze(["PATIENT", "RELATIVE"]);
export const LAMA_SIGNER_LABELS = Object.freeze({ PATIENT: "The patient", RELATIVE: "A relative" });

// ---- E4 Referral out
export const REFERRAL_REASONS = Object.freeze(["NO_BED", "NO_ICU_BED", "NO_SPECIALIST", "NO_FACILITY", "PATIENT_WISH", "OTHER"]);
export const REFERRAL_REASON_LABELS = Object.freeze({
  NO_BED: "No bed",
  NO_ICU_BED: "No ICU bed",
  NO_SPECIALIST: "No specialist",
  NO_FACILITY: "No facility",
  PATIENT_WISH: "Patient's wish",
  OTHER: "Other",
});
export const SUMMARY_SENT_VIA = Object.freeze(["WITH_PATIENT", "EMAIL", "BOTH"]);
export const SUMMARY_SENT_VIA_LABELS = Object.freeze({ WITH_PATIENT: "With the patient", EMAIL: "By email", BOTH: "Both" });
export const REFERRAL_TRANSPORTS = Object.freeze(["HOSPITAL_AMBULANCE", "OTHER_AMBULANCE", "OWN"]);
export const REFERRAL_TRANSPORT_LABELS = Object.freeze({ HOSPITAL_AMBULANCE: "Hospital ambulance", OTHER_AMBULANCE: "Another ambulance", OWN: "Own transport" });
export const REFERRAL_ESCORTS = Object.freeze(["DOCTOR", "NURSE", "NONE"]);
export const REFERRAL_ESCORT_LABELS = Object.freeze({ DOCTOR: "Doctor", NURSE: "Nurse", NONE: "No escort" });
export const REFERRAL_CONDITIONS = Object.freeze(["STABLE", "SERIOUS", "CRITICAL"]);
export const REFERRAL_CONDITION_LABELS = Object.freeze({ STABLE: "Stable", SERIOUS: "Serious", CRITICAL: "Critical" });
/** The title the slice 24 summary prints under for each end (E3, E4, E6). */
export const SUMMARY_TITLE_BY_END = Object.freeze({ DISCHARGED: "Discharge summary", LAMA: "LAMA summary", REFERRED: "Referral summary", DEATH: "Death summary", ABSCONDED: "Discharge summary" });

// ---- E5 Absconded: nothing typed beyond the fields; the steps are in END_STEPS.

// ---- E6 Death
export const MANNERS_OF_DEATH = Object.freeze(["NATURAL", "ACCIDENT", "SUICIDE", "HOMICIDE", "PENDING_INVESTIGATION"]);
export const MANNER_OF_DEATH_LABELS = Object.freeze({
  NATURAL: "Natural",
  ACCIDENT: "Accident",
  SUICIDE: "Suicide",
  HOMICIDE: "Homicide",
  PENDING_INVESTIGATION: "Pending investigation",
});
/** Where the body goes when it leaves the ward (step 4). */
export const BODY_DESTINATIONS = Object.freeze(["MORTUARY", "HANDED_OVER"]);
export const BODY_DESTINATION_LABELS = Object.freeze({ MORTUARY: "Mortuary", HANDED_OVER: "Handed over" });
/** To whom the body is handed (step 5). */
export const HANDOVER_TO = Object.freeze(["RELATIVES", "POLICE"]);
export const HANDOVER_TO_LABELS = Object.freeze({ RELATIVES: "Relatives", POLICE: "The police" });
export const ID_PROOF_TYPES = Object.freeze(["AADHAAR", "VOTER_ID", "DRIVING_LICENCE", "PASSPORT", "PAN", "OTHER"]);
export const ID_PROOF_TYPE_LABELS = Object.freeze({ AADHAAR: "Aadhaar", VOTER_ID: "Voter ID", DRIVING_LICENCE: "Driving licence", PASSPORT: "Passport", PAN: "PAN", OTHER: "Other" });

/** The medico-legal mark only ever goes from false to true (SE7). */
export const medicoLegalAfter = (current, requested) => current === true || requested === true;
/** Who may receive the body of a medico-legal death: only the police (SE7). Other deaths: either. */
export const bodyMayGoTo = ({ medicoLegal, handedTo }) => (medicoLegal === true ? handedTo === "POLICE" : HANDOVER_TO.includes(handedTo));
/** A body is never held for dues (SE8): money is not an input of any release rule. */
export const BODY_NEVER_HELD_FOR_DUES = true;

/**
 * The cause lines as on the medical certificate of cause of death (SE6): immediate (a), antecedent (b) and (c). The underlying cause
 * is the last line filled; it is never typed. Returns { line: "A" | "B" | "C", text } or null when (a) is empty. (c) without (b) is a hole: null for it too.
 */
export function underlyingCause({ immediate, antecedentB = null, antecedentC = null } = {}) {
  const text = (l) => (l && typeof l.text === "string" && l.text.trim() !== "" ? l.text : null);
  if (!text(immediate)) return null;
  if (text(antecedentC)) return text(antecedentB) ? { line: "C", text: text(antecedentC) } : null;
  if (text(antecedentB)) return { line: "B", text: text(antecedentB) };
  return { line: "A", text: text(immediate) };
}
/** The certificate lines in order, for printing. */
export const CAUSE_LINES = Object.freeze([
  { key: "immediate", line: "a", label: "Immediate cause" },
  { key: "antecedentB", line: "b", label: "Due to (antecedent cause)" },
  { key: "antecedentC", line: "c", label: "Due to (antecedent cause)" },
]);

/** The registrar of births and deaths is told within 21 days of the death (SE10); the date counted is the death's hospital date. */
export const REGISTRAR_DUE_DAYS = 21;
export const registrarDueDate = (timeOfDeath) => addDays(hospitalDate(timeOfDeath instanceof Date ? timeOfDeath : new Date(timeOfDeath)), REGISTRAR_DUE_DAYS);
export const REGISTRAR_STATES = Object.freeze(["REPORTED", "DUE", "OVERDUE"]);
export const REGISTRAR_STATE_LABELS = Object.freeze({ REPORTED: "Reported", DUE: "Due", OVERDUE: "Overdue" });
/** Due until the end of the due date; overdue from the day after. */
export function registrarState({ dueDate, reportedOn = null, today }) {
  if (reportedOn !== null && reportedOn !== undefined) return "REPORTED";
  return today > dueDate ? "OVERDUE" : "DUE";
}
/** A void is proposed only before the body leaves the ward (SE16). */
export const mayProposeDeathVoid = ({ status, bodyLeftAt }) => status === "RECORDED" && (bodyLeftAt === null || bodyLeftAt === undefined);

// ---- The steps shown per kind (E11): ticks on the record's view and the Stay ends page
export const END_STEPS = Object.freeze({
  LAMA: Object.freeze(["LEFT"]),
  REFERRED: Object.freeze(["SUMMARY_SIGNED", "LEFT"]),
  ABSCONDED: Object.freeze(["MS_ACKNOWLEDGED"]),
  DEATH: Object.freeze(["CERTIFICATE_SIGNED", "SUMMARY_SIGNED", "RELATIVES_INFORMED", "BODY_LEFT_WARD", "BODY_HANDED_OVER", "REGISTRAR_REPORTED"]),
});
export const END_STEP_LABELS = Object.freeze({
  LEFT: "Patient left",
  SUMMARY_SIGNED: "Summary signed",
  MS_ACKNOWLEDGED: "Medical superintendent acknowledged",
  CERTIFICATE_SIGNED: "Certificate signed",
  RELATIVES_INFORMED: "Relatives informed",
  BODY_LEFT_WARD: "Body left the ward",
  BODY_HANDED_OVER: "Body handed over",
  REGISTRAR_REPORTED: "Registrar reported",
});
/** A step is open while the record is live (RECORDED or ENDED) and the step is not done. A withdrawn or voided record has no open step. */
export function openSteps(kind, status, done = {}) {
  if (!Object.hasOwn(END_STEPS, kind)) throw new TypeError("not an end record kind");
  if (!END_RECORD_LIVE_STATUSES.includes(status)) return [];
  return END_STEPS[kind].filter((s) => done[s] !== true);
}
/** The Stay ends page lists records of the last 30 days and every record with an open step. */
export const STAY_END_RECENT_DAYS = 30;
export const STAY_END_REFRESH_SECONDS = 60;
export const STAY_END_VIEWS = Object.freeze(["RECENT", "OPEN"]);
export const STAY_END_VIEW_LABELS = Object.freeze({ RECENT: "Last 30 days and open steps", OPEN: "Open steps only" });
/** Whether a record is listed: ended or recorded within the last 30 days (hospital dates), or with an open step. */
export function stayEndListed({ recordedAt, kind, status, done = {}, today }) {
  if (openSteps(kind, status, done).length > 0) return true;
  if (!END_RECORD_LIVE_STATUSES.includes(status)) return false;
  return daysBetween(hospitalDate(new Date(recordedAt)), today) <= STAY_END_RECENT_DAYS;
}

// ---- E7 Unused medicines after the end
/** A nurse of the last unit may raise a return for 72 hours after a non-discharge end (SE12); while a death is recorded and the body is on the bed (endedAt null) it is open. */
export const RETURN_WINDOW_HOURS = 72;
/** Open up to and including exactly 72 hours after the end, closed a millisecond later. */
export function returnWindowOpen({ endedAt = null, now }) {
  if (endedAt === null || endedAt === undefined) return true;
  const e = ms(endedAt);
  const n = ms(now);
  if (!Number.isFinite(e) || !Number.isFinite(n)) return false;
  return n - e <= RETURN_WINDOW_HOURS * 3_600_000;
}

// ---- E9 Reviews
export const REVIEW_KINDS = Object.freeze(["DEATH", "LAMA", "REFERRAL"]);
export const REVIEW_KIND_LABELS = Object.freeze({ DEATH: "Death", LAMA: "LAMA", REFERRAL: "Referral out" });
export const REVIEW_STATUSES = Object.freeze(["OPEN", "CLOSED", "VOID"]);
export const REVIEW_STATUS_LABELS = Object.freeze({ OPEN: "Open", CLOSED: "Closed", VOID: "Void" });
export const REVIEW_SOURCES = Object.freeze(["INPATIENT", "EMERGENCY"]);
/** The tabs of the Reviews page: Death and LAMA (7 days), Referrals (14 days). */
export const REVIEW_TABS = Object.freeze(["DEATH_LAMA", "REFERRALS"]);
export const REVIEW_TAB_LABELS = Object.freeze({ DEATH_LAMA: "Death and LAMA", REFERRALS: "Referrals" });
export const REVIEW_TAB_KINDS = Object.freeze({ DEATH_LAMA: Object.freeze(["DEATH", "LAMA"]), REFERRALS: Object.freeze(["REFERRAL"]) });
export const REVIEW_FILTERS = Object.freeze(["OPEN", "OVERDUE", "CLOSED"]);
export const REVIEW_FILTER_LABELS = Object.freeze({ OPEN: "Open", OVERDUE: "Overdue", CLOSED: "Closed" });
/** Days after the event's hospital date (SE13): 7 for a death and a LAMA (the workflows document), 14 for a referral (the hospital sets it). */
export const REVIEW_DUE_DAYS = Object.freeze({ DEATH: 7, LAMA: 7, REFERRAL: 14 });
export function reviewDueDate(kind, eventAt) {
  if (!Object.hasOwn(REVIEW_DUE_DAYS, kind)) throw new TypeError("not a review kind");
  return addDays(hospitalDate(eventAt instanceof Date ? eventAt : new Date(eventAt)), REVIEW_DUE_DAYS[kind]);
}
/** The review kind of an inpatient end kind; an absconding has none. */
export const REVIEW_KIND_OF_END = Object.freeze({ LAMA: "LAMA", DEATH: "DEATH", REFERRED: "REFERRAL" });
/** The review kind of an emergency disposition kind (DISPOSITION_KINDS); the others have none. */
export const REVIEW_KIND_OF_DISPOSITION = Object.freeze({ LAMA: "LAMA", DEATH: "DEATH", REFERRED_OUT: "REFERRAL" });
/** Days left until the due date (negative: overdue) on the hospital date `today`. */
export const reviewDaysLeft = (dueDate, today) => daysBetween(today, dueDate);
export const reviewOverdue = ({ status, dueDate, today }) => status === "OPEN" && today > dueDate;
export function reviewDaysText(daysLeft) {
  if (!Number.isSafeInteger(daysLeft)) throw new TypeError("daysLeft must be a whole number");
  if (daysLeft === 0) return "Due today";
  if (daysLeft > 0) return `${daysLeft} ${daysLeft === 1 ? "day" : "days"} left`;
  return `${-daysLeft} ${daysLeft === -1 ? "day" : "days"} overdue`;
}
/** A review closed after its due date is recorded as closed late. */
export const reviewClosedLate = ({ dueDate, closedAt }) => hospitalDate(closedAt instanceof Date ? closedAt : new Date(closedAt)) > dueDate;

export const REVIEW_LIMITS = Object.freeze({
  findingsMin: 30,
  findingsMax: 4000,
  attendeesMax: 500,
  actionTextMin: 5,
  actionTextMax: 500,
  actions: 20,
  addendumMin: 5,
  addendumMax: 2000,
  actionNoteMin: 3,
  actionNoteMax: 500,
});
export const DEATH_CLASSIFICATIONS = Object.freeze(["EXPECTED", "UNEXPECTED_NOT_PREVENTABLE", "POSSIBLY_PREVENTABLE", "PREVENTABLE"]);
export const DEATH_CLASSIFICATION_LABELS = Object.freeze({
  EXPECTED: "Expected",
  UNEXPECTED_NOT_PREVENTABLE: "Unexpected, not preventable",
  POSSIBLY_PREVENTABLE: "Possibly preventable",
  PREVENTABLE: "Preventable",
});
/** A LAMA review confirms the main reason (LAMA_REASONS) and says whether it was preventable. */
export const REFERRAL_GAPS = Object.freeze(["BED", "SPECIALIST", "FACILITY", "NONE"]);
export const REFERRAL_GAP_LABELS = Object.freeze({ BED: "A bed", SPECIALIST: "A specialist", FACILITY: "A facility", NONE: "No gap" });
export const REVIEW_ACTION_STATUSES = Object.freeze(["OPEN", "DONE"]);
export const REVIEW_ACTION_STATUS_LABELS = Object.freeze({ OPEN: "Open", DONE: "Done" });
export const REVIEW_ACTION_FILTERS = Object.freeze(["OPEN", "OVERDUE", "DONE"]);

/** The classification fields a review of `kind` needs, in the order the form shows them. */
export const REVIEW_CLASSIFICATION_FIELDS = Object.freeze({
  DEATH: Object.freeze(["deathClassification"]),
  LAMA: Object.freeze(["lamaMainReason", "lamaPreventable"]),
  REFERRAL: Object.freeze(["referralAppropriate", "referralGap"]),
});
/** Which classification fields of `kind` are still empty (null or absent). A boolean false is an answer. */
export function reviewClassificationMissing(kind, fields = {}) {
  if (!Object.hasOwn(REVIEW_CLASSIFICATION_FIELDS, kind)) throw new TypeError("not a review kind");
  return REVIEW_CLASSIFICATION_FIELDS[kind].filter((f) => fields[f] === null || fields[f] === undefined);
}
/** Fields of other kinds must stay empty: a death review has no LAMA reason. Returns the stray field names. */
export function reviewClassificationStray(kind, fields = {}) {
  const own = new Set(REVIEW_CLASSIFICATION_FIELDS[kind] ?? []);
  return Object.values(REVIEW_CLASSIFICATION_FIELDS).flat().filter((f) => !own.has(f) && fields[f] !== null && fields[f] !== undefined);
}
export const REVIEW_CLOSE_BLOCK_CODES = Object.freeze(["NO_MEETING_DATE", "MEETING_IN_FUTURE", "NO_FINDINGS", "NO_CLASSIFICATION", "STRAY_CLASSIFICATION"]);
export const REVIEW_CLOSE_BLOCK_TEXT = Object.freeze({
  NO_MEETING_DATE: "Enter the date of the meeting",
  MEETING_IN_FUTURE: "The meeting date cannot be later than today",
  NO_FINDINGS: `Write the findings (at least ${REVIEW_LIMITS.findingsMin} characters)`,
  NO_CLASSIFICATION: "Choose the classification",
  STRAY_CLASSIFICATION: "The classification does not belong to this kind of review",
});
/** Why a review cannot be closed yet: [{ code, text }] (the `missing` of review_not_closable), every one at once; [] when it can be closed. */
export function reviewCloseProblems({ kind, meetingDate = null, findings = null, classification = {} }, today) {
  const out = [];
  const add = (code) => out.push({ code, text: REVIEW_CLOSE_BLOCK_TEXT[code] });
  if (meetingDate === null || meetingDate === undefined) add("NO_MEETING_DATE");
  else if (!isDateOnly(meetingDate) || meetingDate > today) add("MEETING_IN_FUTURE");
  if (typeof findings !== "string" || findings.trim().length < REVIEW_LIMITS.findingsMin) add("NO_FINDINGS");
  if (reviewClassificationMissing(kind, classification).length > 0) add("NO_CLASSIFICATION");
  if (reviewClassificationStray(kind, classification).length > 0) add("STRAY_CLASSIFICATION");
  return out;
}

// ---- E8 Dues page and refunds
export const DUES_STATES = Object.freeze(["AMOUNT_DUE", "FINAL_BILL_NOT_MADE"]);
export const DUES_STATE_LABELS = Object.freeze({ AMOUNT_DUE: "Amount due", FINAL_BILL_NOT_MADE: "Final bill not made" });
export const DUES_FILTERS = Object.freeze(["ALL", "AMOUNT_DUE", "FINAL_BILL_NOT_MADE"]);
export const DUES_FILTER_LABELS = Object.freeze({ ALL: "All", AMOUNT_DUE: "Amount due", FINAL_BILL_NOT_MADE: "Final bill not made" });
/** Whole days from the end's hospital date to today (0 on the day of the end). */
export const daysSinceEnd = (endedAt, today) => daysBetween(hospitalDate(endedAt instanceof Date ? endedAt : new Date(endedAt)), today);
/** Whether an amount is a valid non-negative whole number of paise (a screen or an answer never carries a float). */
export const isAmountPaise = (n) => isPaise(n, Number.MAX_SAFE_INTEGER);
export const REFUND_PAYEE_NAME_MAX = 100;
export const REFUND_PAYEE_RELATION_MAX = 40;
/** After a death the refund goes to a named relative (E8): the name and the relation are both needed. */
export const refundPayeeRequired = (endKind) => endKind === "DEATH";
export const REFUND_PAYEE_REQUIRED_TEXT = "Enter the name of the relative the refund is paid to and how they are related";

// ---- Problem words (screens map the codes to these)
export const STAY_END_BLOCK_TEXT = Object.freeze({
  PATIENT_DECEASED: "This patient has died: no new visit, appointment, admission or clinical entry is possible",
  END_RECORD_EXISTS: "This admission already has a record of how the stay ended",
  REFERRAL_SUMMARY_UNSIGNED: "Sign the referral summary before the patient leaves",
  BODY_RELEASE_MLC: "A medico-legal death: the body goes only to the police",
  REVIEW_NOT_CLOSABLE: "The review cannot be closed yet",
  DEATH_VOID_TOO_LATE: "The body has left the ward: a death can no longer be voided here",
});
