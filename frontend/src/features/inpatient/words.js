// What the admission desk's screens say, in plain words: statuses, urgency,
// ward types, waiting times and the API's refusals. A code without words here
// is never shown raw.
import { BED_STATE_LABELS, DEPOSIT_STATUS_LABELS, INPATIENT_ADMISSION_STATUS_LABELS, TRANSFER_STATUS_LABELS } from "@his/shared/contracts/inpatient";
import { EXTERNAL_IP_NUMBER_MAX } from "@his/shared/contracts/outcome";
import { formatRupees } from "../../shared/rupees.js";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../shared/errors.js";

export const REQUEST_STATUS_WORDS = Object.freeze({
  REQUESTED: "Waiting for a bed",
  ADMITTED: "Admitted",
  ADMITTED_EXTERNALLY: "Admitted",
  CANCELLED: "Cancelled",
});
export const requestStatusWords = (s) => REQUEST_STATUS_WORDS[s] ?? "Unknown";

export const WARD_TYPE_WORDS = Object.freeze({ GENERAL: "General", SEMI_PRIVATE: "Semi-private", PRIVATE: "Private", ICU: "ICU", HDU: "HDU" });
export const wardTypeWords = (w) => WARD_TYPE_WORDS[w] ?? "Unknown";

export const URGENCY_WORDS = Object.freeze({ ROUTINE: "Routine", URGENT: "Urgent" });
export const urgencyWords = (u) => URGENCY_WORDS[u] ?? "Unknown";

export const SEX_SHORT = Object.freeze({ FEMALE: "F", MALE: "M", OTHER: "O", UNKNOWN: "U" });

/** Where a request came from (slice 14): a doctor in OPD, or the emergency department. */
export const SOURCE_WORDS = Object.freeze({ OPD: "OPD", EMERGENCY: "Emergency" });
export const sourceWords = (s) => SOURCE_WORDS[s] ?? "OPD";

export const IP_NUMBER_MAX = EXTERNAL_IP_NUMBER_MAX;
export const CANCEL_REASON_MAX = 200;
export const CANCEL_REASON_MIN = 3;

/** "4 min", "1 h 5 min", "2 d 3 h": a whole number of minutes as a waiting time. */
export function waitingWords(minutes) {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 0) return "-";
  const whole = Math.floor(minutes);
  if (whole < 60) return `${whole} min`;
  const hours = Math.floor(whole / 60);
  if (hours < 24) {
    const rest = whole - hours * 60;
    return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours - days * 24;
  return restHours > 0 ? `${days} d ${restHours} h` : `${days} d`;
}

/** "J06.9 Acute upper respiratory infection" or the free text the doctor typed. */
export function diagnosisWords(diagnosis) {
  if (!diagnosis) return "-";
  return [diagnosis.code, diagnosis.text].filter(Boolean).join(" ") || "-";
}

const HANDLE_WORDS = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to handle admission requests. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This request is not there any more. Go back to the list.",
  [PROBLEM.CONFLICT]: "This request was changed on another screen just now. It has been read again: check it, then try again.",
  [PROBLEM.INVALID_STATE]: "This request was already handled (admitted or cancelled). It has been read again.",
  [PROBLEM.VALIDATION_FAILED]: "Check the form: something was refused (for example the IP number is too long, or the reason is missing).",
});

/** The words for a refused Admitted or Cancel, else the server's own words. */
export function handleRefusalText(err) {
  if (!err) return null;
  return HANDLE_WORDS[err.code] ?? describeError(err).message;
}

/** The words for a refused read of the list or one request. */
export function readRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.FORBIDDEN) return "You do not have access to admission requests. Ask IT if you need it.";
  if (err.code === PROBLEM.NOT_FOUND) return "This request is not there. Go back to the list.";
  return describeError(err).message;
}

// ---- Slice 16: admissions, beds, wards, transfers.
export const admissionStatusWords = (s) => INPATIENT_ADMISSION_STATUS_LABELS[s] ?? "Unknown";
export const transferStatusWords = (s) => TRANSFER_STATUS_LABELS[s] ?? "Unknown";
export const bedStateWords = (s) => BED_STATE_LABELS[s] ?? "Unknown";

export const CONSENT_LANGUAGE_WORDS = Object.freeze({ ENGLISH: "English", HINDI: "Hindi", OTHER: "Another language" });
export const CONSCIOUSNESS_WORDS = Object.freeze({ ALERT: "Alert", VOICE: "Responds to voice", PAIN: "Responds to pain", UNRESPONSIVE: "Unresponsive" });
export const MOBILITY_WORDS = Object.freeze({ INDEPENDENT: "Walks alone", ASSISTED: "Needs help", BEDBOUND: "Bed-bound" });
export const RISK_WORDS = Object.freeze({ LOW: "Low", HIGH: "High" });
export const DIET_WORDS = Object.freeze({ NORMAL: "Normal", NIL_BY_MOUTH: "Nil by mouth", SPECIAL: "Special" });

/** "Met", "Short by ₹2,000.00", "Not needed: panel admission": the deposit status as the admission page says it. */
export function depositWords(deposit) {
  if (!deposit) return "";
  if (deposit.status === "SHORT") return `Short by ${formatRupees(deposit.shortByPaise)}`;
  return DEPOSIT_STATUS_LABELS[deposit.status] ?? "Unknown";
}
/** The same for a list row that carries only the status. */
export const depositStatusWords = (status) => (status ? (DEPOSIT_STATUS_LABELS[status] ?? "Unknown") : "");

/** "Day 3" for a day of stay, or "-" before allotment. */
export const dayWords = (n) => (Number.isInteger(n) && n >= 1 ? `Day ${n}` : "-");

export const WRITE_REASON_MIN = 3;
export const REASON_MAX = 300;
export const BLOCK_REASON_MAX = 200;
export const FORM_NO_MAX = 30;

const ADMISSION_WORDS = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This is not there any more, or not in your ward. It has been read again.",
  [PROBLEM.CONFLICT]: "This was changed on another screen just now. It has been read again: check it, then try again.",
  [PROBLEM.ADMISSION_NOT_STARTABLE]: "An admission cannot be started for this request (it was handled, or the patient's record was merged).",
  [PROBLEM.ADMISSION_LIVE_EXISTS]: "This patient, or this request, already has an admission in progress.",
  [PROBLEM.ADMISSION_STATE_CHANGED]: "The admission moved on while you were on this screen. It has been read again.",
  [PROBLEM.BED_NOT_AVAILABLE]: "That bed is no longer available. The board has been read again: choose another bed.",
  [PROBLEM.BED_CLASS_REASON_REQUIRED]: "This bed is of a different class than was asked for. Say why it is being used.",
  [PROBLEM.BED_TRANSITION_REFUSED]: "That bed cannot be changed that way now. The board has been read again.",
  [PROBLEM.CONSENT_REQUIRED]: "A general consent must be recorded before a bed is allotted.",
  [PROBLEM.CONSENT_EXISTS]: "A consent is already recorded. Void it first if it is wrong.",
  [PROBLEM.DEPOSIT_SHORT]: "The deposit is short. The cashier takes the deposit, or ask for a waiver.",
  [PROBLEM.DEPOSIT_NOT_ALLOWED]: "A deposit cannot be taken on this admission.",
  [PROBLEM.WAIVER_NOT_ALLOWED]: "A waiver cannot be asked for here: it is for a cash admission, not an emergency, that is short of its deposit.",
  [PROBLEM.RESERVATION_NOT_LIVE]: "That reservation has already ended. It has been read again.",
  [PROBLEM.TRANSFER_LIVE_EXISTS]: "This patient already has a transfer waiting.",
  [PROBLEM.TRANSFER_STATE_CHANGED]: "The transfer changed while you were on this screen. It has been read again.",
  [PROBLEM.WRISTBAND_CHECK_REQUIRED]: "Check the wristband against the patient and tick the box.",
  [PROBLEM.REPRINT_REASON_REQUIRED]: "A wristband was printed before. Say why it is printed again.",
  [PROBLEM.VALIDATION_FAILED]: "Check the form: something was refused.",
});

/** The words for a refused admission, bed, ward or transfer action, else the server's own words. */
export function admissionRefusalText(err) {
  if (!err) return null;
  return ADMISSION_WORDS[err.code] ?? describeError(err).message;
}

// ---- Slice 17: the midnight census (W6).
const CENSUS_WORDS = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to the census, or to run it again. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "There is no census for that day. Go back to the list.",
  [PROBLEM.CENSUS_RUNNING]: "The census of this day is running now. Wait for it to finish, then look at the result.",
  [PROBLEM.VALIDATION_FAILED]: "Check the form: the reason must be at least 10 characters.",
});
const CENSUS_DATE_WORDS = Object.freeze({
  INVALID: "There is no finished census of this day to run again.",
  NOT_YET: "The census of a day can be run again only after that day has ended.",
  BEFORE_START: "That day is before the census was switched on. Earlier days are not charged.",
  NOT_SWITCHED_ON: "The census is not switched on yet.",
});

/** The words for a refused read of the day list (a bad date range), else as censusRefusalText. */
export function censusListRefusalText(err) {
  if (err?.code === PROBLEM.VALIDATION_FAILED) return "Check the dates: at most 366 days, and From before To.";
  return censusRefusalText(err);
}

/** The words for a refused read or Run again of the census, else the server's own words. */
export function censusRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.CENSUS_DATE_NOT_ALLOWED) return CENSUS_DATE_WORDS[err.reason] ?? "The census cannot be run for that day.";
  return CENSUS_WORDS[err.code] ?? describeError(err).message;
}

// ---- Slice 17: bed setup and room classes and deposits (W12).
const SETUP_WORDS = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "That ward, bed or class is not there any more. The list has been read again.",
  [PROBLEM.CONFLICT]: "Another change was approved after this was written. The list has been read again: check it, then write the change again.",
  [PROBLEM.UNIT_CODE_TAKEN]: "A ward or unit with this code already exists. Codes are unique in the hospital: choose another.",
  [PROBLEM.SETUP_PROPOSAL_PENDING]: "A change to this is already waiting for approval. Wait for it to be decided, or ask the approver to reject it.",
  [PROBLEM.BED_NOT_VACANT_FOR_SETUP]: "Only a vacant or blocked bed can be changed. Wait until the bed is free.",
  [PROBLEM.LOW_BALANCE_NOT_BELOW_MINIMUM]: "The low-balance line must be below the minimum deposit.",
  [PROBLEM.SERVICE_NOT_ACCOMMODATION]: "Choose a room service from the list: it must be an active accommodation service.",
  [PROBLEM.VALIDATION_FAILED]: "Check the form: something was refused.",
});

const RULE_WORDS = Object.freeze({
  no_change: "Nothing would change: the values are the same as now.",
  WARD_HAS_ACTIVE_BEDS: "Deactivate every bed of the ward first.",
  ward_not_active: "That ward is not active.",
  department_not_active: "That department is not active.",
  bed_class_not_active: "That bed class is not active.",
  no_deposit_rule: "This class has no deposit rule to change. Ask IT.",
});

/** The words for a refused setup proposal or read, else the server's own words. A bed code already used names the codes. */
export function setupRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.BED_CODE_TAKEN) {
    const codes = Array.isArray(err.problem?.codes) ? err.problem.codes.filter((c) => typeof c === "string") : [];
    return codes.length > 0 ? `These bed codes are already used in the hospital: ${codes.join(", ")}. Bed codes are unique across all wards.` : "A bed code is already used in the hospital. Bed codes are unique across all wards.";
  }
  if (err.code === PROBLEM.CONFLICT) {
    return SETUP_WORDS[PROBLEM.CONFLICT];
  }
  if (err.code === PROBLEM.RULE_VIOLATED) {
    const first = Array.isArray(err.errors) ? err.errors[0] : null;
    return RULE_WORDS[first?.code] ?? (typeof first?.message === "string" && first.message ? first.message : "This change breaks a rule.");
  }
  return SETUP_WORDS[err.code] ?? describeError(err).message;
}

export const RULE_STATUS_WORDS = Object.freeze({ PROVISIONAL: "Provisional", APPROVED: "Approved" });

// ---- Slice 19: ward care, the chart and inpatient orders. One table of words for every refusal the chart's writes and
// reads can meet (round notes, orders, observations, intake and output, risks, reviews), so every tab says it the same way.
const WARD_CARE_WORDS = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This admission or entry is not there, or not in your ward or department. Go back to the list.",
  [PROBLEM.CONFLICT]: "This was changed on another screen just now. It has been read again: check it, then try again.",
  [PROBLEM.INVALID_STATE]: "This was changed on another screen just now. It has been read again.",
  [PROBLEM.ADMISSION_NOT_IN_WARD]: "The patient is not in the ward now (not received yet, or the admission has ended), so the chart can be read but not written.",
  [PROBLEM.ADMISSION_STATE_CHANGED]: "The admission moved on while you were on this screen. It has been read again.",
  [PROBLEM.ALLERGIES_NOT_REVIEWED]: "Not saved: review the allergy list first (Mark reviewed, above), then try again.",
  [PROBLEM.ALLERGIES_NOT_RECORDED]: "Not saved: nothing is recorded about allergies. Add them or select No known allergies, then mark the list reviewed.",
  [PROBLEM.ALLERGIES_CHANGED]: "Not saved: the allergy list changed after it was reviewed. Review it again, then try again.",
  [PROBLEM.NOT_YOUR_NOTE]: "Only the doctor who wrote a round note can amend it.",
  [PROBLEM.NOTE_VERSION_CHANGED]: "This note was amended on another screen just now. It has been read again: check it, then amend again.",
  [PROBLEM.ALREADY_ORDERED_TODAY]: "This test is already ordered today. Cancel it first if it should be done again.",
  [PROBLEM.SERVICE_NOT_SET_UP]: "Not placed: a test or study you picked is not set up in the laboratory or radiology yet, so it cannot be ordered. Remove it and search again.",
  [PROBLEM.NOT_ORDERABLE]: "One of these cannot be ordered (it is not an active test or procedure). Search again.",
  [PROBLEM.CLINICAL_QUESTION_REQUIRED]: "Not placed: an imaging study needs a clinical question (at least 5 characters). Write it in the note of each imaging study.",
  [PROBLEM.ITEM_CANCELLED]: "This order is already cancelled. The list has been read again.",
  [PROBLEM.ORDER_TOO_LATE]: "Too late to cancel: the lab has collected the sample or radiology has checked the patient in. The list has been read again.",
  [PROBLEM.OBSERVATION_TOO_OLD]: "Observations can be entered up to 2 hours after they were taken. This one is older.",
  [PROBLEM.OBSERVATION_IN_FUTURE]: "The time taken is in the future. Check the time.",
  [PROBLEM.OBSERVATION_BEFORE_ARRIVAL]: "The time taken is before the patient reached the ward.",
  [PROBLEM.ALREADY_REVIEWED]: "A doctor has already recorded a review of this observation. It has been read again.",
  [PROBLEM.REVIEW_NOT_NEEDED]: "Only an observation scored Medium or High, not entered in error, needs a review. It has been read again.",
  [PROBLEM.ENTRY_IN_ERROR]: "This entry was already marked as entered in error, or was changed on another screen. It has been read again.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This was already saved. The chart has been read again.",
  [PROBLEM.VALIDATION_FAILED]: "Check the form: something was refused (for example a section is missing or too long).",
});

/** The words for a refused ward-care read or write, else the server's own words. */
export function wardCareRefusalText(err) {
  if (!err) return null;
  return WARD_CARE_WORDS[err.code] ?? describeError(err).message;
}

// ---- Slice 20: the medication loop (medicine orders, the dose grid, charting, returns). One table for every refusal the
// Medicines tab's reads and writes can meet, so the doctor's and the nurse's screens say it the same way.
const MEDICATION_WORDS = Object.freeze({
  [PROBLEM.WRONG_PATIENT]: "Wrong patient. This wristband or label belongs to someone else. Nothing was charted.",
  [PROBLEM.WRONG_MEDICINE]: "This medicine is not for this order. Nothing was charted.",
  [PROBLEM.SCAN_REQUIRED]: "Scan the wristband and the medicine label, or choose why you cannot.",
  [PROBLEM.MEDICINE_ALREADY_ORDERED]: "Already ordered: stop the current order first, or use Change on it. The list has been read again.",
  [PROBLEM.MEDICATION_REASONS_REQUIRED]: "Not saved: a check needs a reason. Run Check again and give each reason it asks for.",
  [PROBLEM.ORDER_NOT_VERIFIED]: "This order is not verified by the pharmacy (or was stopped), so no dose can be charted. It has been read again.",
  [PROBLEM.ORDER_STATE_CHANGED]: "This order was changed on another screen just now (stopped, verified or rejected). It has been read again: check it, then try again.",
  [PROBLEM.NOT_A_DOSE_TIME]: "That is not one of this order's dose times.",
  [PROBLEM.SLOT_ALREADY_CHARTED]: "This dose was already charted on another screen. It has been read again.",
  [PROBLEM.NO_UNITS_LEFT]: "No units left on this label.",
  [PROBLEM.NON_FORMULARY_NOT_APPROVED]: "That medicine is not in the formulary and has no approved non-formulary use for this patient. Use Request non-formulary medicine first.",
  [PROBLEM.NOT_IN_FORMULARY]: "That medicine is not in the formulary, so it cannot be ordered. Search again.",
  [PROBLEM.RETURN_EXCEEDS_UNITS]: "More units than are left on this label.",
});
const WRONG_TIME_WORDS = Object.freeze({
  EARLY: "This dose is not due yet. Choose Given early and say why, or wait.",
  LATE: "This dose is past its time. Choose Given late and say why.",
  TOO_SOON: "Sooner than the least time between doses of this when-needed order. Give a reason, or wait.",
});

/** The words for a refused medication read or write, else the ward-care words. */
export function medicationRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.INVALID_STATE && err.problem?.status === "NOT_MISSED") return "A dose can be closed as missed only after its shift has ended.";
  if (err.code === PROBLEM.INVALID_STATE && (err.problem?.reason ?? err.reason) === "PHARMACY_CLEARED") {
    return "The pharmacy has cleared this patient for discharge, so no more medicine can be returned. Ask the pharmacy to undo its clearance first.";
  }
  if (err.code === PROBLEM.WRONG_TIME) return WRONG_TIME_WORDS[err.reason] ?? "Wrong time for this dose. Give a reason for the timing.";
  return MEDICATION_WORDS[err.code] ?? wardCareRefusalText(err);
}
