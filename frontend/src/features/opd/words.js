// What the OPD screens say, in plain words: visit statuses, visit types,
// payers, fee states and the API's refusals. A code without words here is
// never shown raw.
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../shared/errors.js";

/** A conflict on Sign or Amend: the note is read again and the editor shows the server's text. */
export const NOTE_CONFLICT_RELOADED =
  "This note was changed on another screen just now. It has been read again: check it, then try again.";

export const VISIT_STATUS_WORDS = Object.freeze({
  REGISTERED: "Fee due",
  WAITING: "Waiting",
  IN_CONSULTATION: "With the doctor",
  COMPLETED: "Finished",
  CANCELLED: "Cancelled",
  NOT_SEEN: "Not seen",
});
/** What a visit's day says next to its status (the API's dayState); an open day says nothing. */
export const DAY_STATE_WORDS = Object.freeze({ CLOSED: "Closed", LEFT_OPEN: "Left open" });
export const dayStateWords = (s) => DAY_STATE_WORDS[s] ?? null;
export const visitStatusWords = (s) => VISIT_STATUS_WORDS[s] ?? "Unknown";
export const VISIT_TYPE_WORDS = Object.freeze({ NEW: "New", FOLLOW_UP: "Follow-up" });
export const visitTypeWords = (t) => VISIT_TYPE_WORDS[t] ?? "Unknown";

export const SEX_SHORT = Object.freeze({ FEMALE: "F", MALE: "M", OTHER: "O" });

/** "Cash", or "Panel: <list name>" with its reference. */
export function payerWords(payer) {
  if (!payer) return "";
  if (payer.kind === "CASH") return "Cash";
  const name = payer.priceListName ? `Panel: ${payer.priceListName}` : "Panel";
  return payer.reference ? `${name} (reference ${payer.reference})` : name;
}

/** What the fee line says, for everyone (the amount is added only where the API sends it). */
export const FEE_STATUS_WORDS = Object.freeze({
  DUE: "Due at the cashier",
  PAID: "Paid",
  PANEL: "Billed to the panel",
  FREE: "No fee",
  NO_TARIFF: "No price set for this consultation: the token was issued, and billing follows it up",
  CANCELLED: "Cancelled: no fee to collect",
});
export const feeStatusWords = (s) => FEE_STATUS_WORDS[s] ?? "Unknown";

/** Why a doctor cannot see patients now (409 doctor_not_eligible reason). */
export const DOCTOR_REASON_WORDS = Object.freeze({
  STAFF_NOT_ACTIVE: "is suspended or has left",
  NO_ACTIVE_LOGIN: "has no working login",
  NOT_A_DOCTOR: "does not hold the doctor role",
  NO_CURRENT_REGISTRATION: "has no current verified medical registration",
  NOT_IN_DEPARTMENT: "is not in this department",
});

/** "4 min", "1 h 5 min": a whole number of minutes as a short wait. */
export function waitWords(minutes) {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 0) return "-";
  const whole = Math.floor(minutes);
  if (whole < 60) return `${whole} min`;
  const hours = Math.floor(whole / 60);
  const rest = whole - hours * 60;
  return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
}

// Problem codes of slice 4 (vitals and the consultation). Named here until
// @his/shared/problems lists them; the API sends exactly these strings.
export const CLINICAL_PROBLEM = Object.freeze({
  NOTE_NOT_SIGNED: PROBLEM.NOTE_NOT_SIGNED ?? "note_not_signed", // 409 on finish: no signed note yet
  ALLERGIES_NOT_REVIEWED: PROBLEM.ALLERGIES_NOT_REVIEWED ?? "allergies_not_reviewed", // 409 on sign
  NO_PRINCIPAL_DIAGNOSIS: PROBLEM.NO_PRINCIPAL_DIAGNOSIS ?? "no_principal_diagnosis", // 409 on sign
  REASON_REQUIRED: PROBLEM.REASON_REQUIRED ?? "reason_required", // 409 on signing an amendment without a reason
  ALLERGIES_CHANGED: PROBLEM.ALLERGIES_CHANGED ?? "allergies_changed", // 409 on review: the list changed since it was read
  ALLERGIES_NOT_RECORDED: PROBLEM.ALLERGIES_NOT_RECORDED ?? "allergies_not_recorded", // 409 on review or sign: nothing recorded yet
  OUTCOME_REQUIRED: PROBLEM.OUTCOME_REQUIRED, // 409 on finish: no outcome recorded yet (slice 7)
});

// 409 on call in or fee collection (slice 9): an earlier day's visit.
export const VISIT_DAY_ENDED_WORDS = "This visit's day has ended. Front office closes it as not seen; the patient starts a new visit today.";

const NOTE_NOT_SIGNED_WORDS = "Sign the consultation note first: a visit is finished only once its note is signed. Open the consultation to sign it.";

const COMMON = Object.freeze({
  [CLINICAL_PROBLEM.NOTE_NOT_SIGNED]: NOTE_NOT_SIGNED_WORDS,
  [CLINICAL_PROBLEM.OUTCOME_REQUIRED]: "Record the outcome before finishing: choose what happens next in the Outcome panel and select Save outcome.",
  [PROBLEM.VISIT_DAY_ENDED]: VISIT_DAY_ENDED_WORDS,
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This visit is not there any more. Reload the page.",
  [PROBLEM.CONFLICT]: "Someone else changed this visit just now. It has been read again: check it, then try again.",
  [PROBLEM.INVALID_STATE]: "This visit has moved on (for example it was paid, cancelled or called in on another screen). It has been read again.",
  [PROBLEM.ALREADY_PAID]: "The fee for this visit has been paid, so it can no longer be cancelled here. A refund comes later. It has been read again.",
});

/** The words for a refused visit write (cancel, call in, finish), else the server's own words. */
export function visitRefusalText(err) {
  if (!err) return null;
  return COMMON[err.code] ?? describeError(err).message;
}

/** The words for a refused new visit. 409 visit_exists and doctor_not_eligible are said here; field errors by the form. */
export function newVisitRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.VISIT_EXISTS:
      return "This patient already has a visit with this doctor today. Open it instead of making a second one.";
    case PROBLEM.DOCTOR_NOT_ELIGIBLE: {
      const why = DOCTOR_REASON_WORDS[err.reason ?? err.problem?.reason];
      return why
        ? `This doctor cannot see patients now: the doctor ${why}. Choose another doctor, or ask HR or IT.`
        : "This doctor cannot see patients now. Choose another doctor, or ask HR or IT.";
    }
    case PROBLEM.IDEMPOTENCY_KEY_REUSED:
      return "Your earlier attempt was already saved.";
    case PROBLEM.VALIDATION_FAILED:
      return "Check the form: something was refused.";
    case PROBLEM.FORBIDDEN:
      return COMMON[PROBLEM.FORBIDDEN];
    case PROBLEM.NOT_FOUND:
      return "This patient, department, doctor or consultation is not there any more. Reload the page.";
    case PROBLEM.CONFLICT:
      return "Not saved: something changed meanwhile (for example the patient's record was merged). Reload the page.";
    default:
      return describeError(err).message;
  }
}

const CLINICAL = Object.freeze({
  vitals: Object.freeze({
    [PROBLEM.FORBIDDEN]: "You do not have access to record vitals. Ask IT if you need it.",
    [PROBLEM.NOT_FOUND]: "This visit or these vitals are not there any more. The list has been read again.",
    [PROBLEM.CONFLICT]: "These vitals were changed on another screen just now. They have been read again: check them, then try again.",
    [PROBLEM.ED_CASE_CLOSED]: "This emergency case is handed over and closed: nothing about it can change any more.",
    [PROBLEM.INVALID_STATE]:
      "This visit has moved on (for example cancelled), or these vitals were already marked entered in error. It has been read again.",
    [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "These vitals were already saved. The list has been read again.",
    [PROBLEM.VALIDATION_FAILED]: "Check the values: something was refused.",
  }),
  note: Object.freeze({
    [PROBLEM.FORBIDDEN]: "You do not have access to write consultation notes. Ask IT if you need it.",
    [PROBLEM.NOT_FOUND]: "Only the visit's own doctor can write its note, and only while the visit is theirs. Reload the page.",
    [PROBLEM.CONFLICT]: "This note was changed on another screen just now. It has been read again. Your text is still here: check it, then save again.",
    [PROBLEM.INVALID_STATE]: "This note has moved on (for example it was signed or amended on another screen). It has been read again.",
    [CLINICAL_PROBLEM.ALLERGIES_NOT_REVIEWED]: "Not signed: review the allergy list first (Mark reviewed, in the Allergies panel), then sign.",
    [CLINICAL_PROBLEM.ALLERGIES_CHANGED]: "Not signed: the allergy list changed after it was reviewed. Review it again, then sign.",
    [CLINICAL_PROBLEM.ALLERGIES_NOT_RECORDED]: "Not signed: nothing is recorded about allergies. Add them or select No known allergies, then mark the list reviewed.",
    [CLINICAL_PROBLEM.NO_PRINCIPAL_DIAGNOSIS]: "Not signed: add at least one diagnosis and mark one of them Principal, then sign.",
    [CLINICAL_PROBLEM.REASON_REQUIRED]: "Not signed: an amended note needs the reason for the amendment.",
    [PROBLEM.VALIDATION_FAILED]: "Check the note: something was refused (for example a section is too long, or a diagnosis code is not in the list).",
  }),
  review: Object.freeze({
    [PROBLEM.FORBIDDEN]: "You do not have access to review allergies for a consultation. Ask IT if you need it.",
    [PROBLEM.NOT_FOUND]: "Only the visit's own doctor can mark its allergy list reviewed. Reload the page.",
    [CLINICAL_PROBLEM.ALLERGIES_NOT_RECORDED]: "Nothing is recorded yet. Add the patient's allergies, or select No known allergies, then mark the list reviewed.",
    [CLINICAL_PROBLEM.ALLERGIES_CHANGED]: "The allergy list changed while it was on your screen. It has been read again: check it, then mark it reviewed.",
    [PROBLEM.CONFLICT]: "The allergy list changed while it was on your screen. It has been read again: check it, then mark it reviewed.",
    [PROBLEM.INVALID_STATE]: "This visit is not with the doctor now, so its allergy list cannot be reviewed. Reload the page.",
  }),
  finish: Object.freeze({
    [CLINICAL_PROBLEM.NOTE_NOT_SIGNED]: NOTE_NOT_SIGNED_WORDS,
  }),
  search: Object.freeze({}),
});

/**
 * The words for a refused vitals, note, review, finish or diagnosis-search
 * request (`action`), else the visit's words, else the server's own words.
 */
export function clinicalRefusalText(err, action) {
  if (!err) return null;
  return CLINICAL[action]?.[err.code] ?? COMMON[err.code] ?? describeError(err).message;
}

// ---- Orders (slice 5). Codes named here until @his/shared/problems lists them;
// the API sends exactly these strings.
export const ORDER_PROBLEM = Object.freeze({
  ORDER_EXISTS: PROBLEM.ORDER_EXISTS,
  ORDER_PAID: PROBLEM.ORDER_PAID,
  ITEM_CANCELLED: PROBLEM.ITEM_CANCELLED,
  NOT_ORDERABLE: PROBLEM.NOT_ORDERABLE,
});

/** What each order item's payment state says, for everyone (the amount is added only where the API sends it). */
export const ORDER_PAYMENT_WORDS = Object.freeze({
  DUE: "Payment due",
  PAID: "Paid",
  PANEL: "Panel",
  FREE: "No charge",
  NO_TARIFF: "Price pending",
  CANCELLED: "Cancelled",
});
export const orderPaymentWords = (s) => ORDER_PAYMENT_WORDS[s] ?? "Unknown";

export const ORDER_PRIORITY_WORDS = Object.freeze({ ROUTINE: "Routine", URGENT: "Urgent" });
export const orderPriorityWords = (p) => ORDER_PRIORITY_WORDS[p] ?? "Unknown";

export const ALLERGY_FIRST_WORDS = "Review the allergy list before ordering";

const ORDER_WORDS = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to place orders. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "Only the visit's own doctor can order or cancel here. Reload the page.",
  [CLINICAL_PROBLEM.ALLERGIES_NOT_REVIEWED]: "Not placed: review the allergy list first (Mark reviewed, in the Allergies panel), then place the orders.",
  [CLINICAL_PROBLEM.ALLERGIES_CHANGED]: "Not placed: the allergy list changed after it was reviewed. Review it again, then place the orders.",
  [CLINICAL_PROBLEM.ALLERGIES_NOT_RECORDED]: "Not placed: nothing is recorded about allergies. Add them or select No known allergies, then mark the list reviewed.",
  [ORDER_PROBLEM.ORDER_EXISTS]: "One of these is already ordered in this visit. The list has been read again: remove it from your selection.",
  [PROBLEM.SERVICE_NOT_SET_UP]: "Not placed: a test or study you picked is not set up in the laboratory or radiology yet, so it cannot be ordered. Remove it and search again.",
  [ORDER_PROBLEM.NOT_ORDERABLE]: "One of these cannot be ordered (it is not an active test or procedure). Search again.",
  [ORDER_PROBLEM.ORDER_PAID]: "This item has been paid, so it cannot be cancelled here. A refund comes later. The list has been read again.",
  [PROBLEM.CONFLICT]: "This item was changed on another screen just now. The list has been read again: check it, then try again.",
  [PROBLEM.ED_CASE_CLOSED]: "This emergency case is handed over and closed: nothing about it can change any more.",
  [PROBLEM.INVALID_STATE]: "This visit is not with the doctor now, or the item was already cancelled. The list has been read again.",
  [PROBLEM.CLINICAL_QUESTION_REQUIRED]: "Not placed: an imaging study needs a clinical question (at least 5 characters). Write it in the note of each imaging study.",
  [PROBLEM.VALIDATION_FAILED]: "Check the orders: something was refused (for example a note is too long, or a reason is missing).",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "These orders were already placed. The list has been read again.",
});

/** The words for a refused order, cancel or orderable search, else the server's own words. */
export function orderRefusalText(err) {
  if (!err) return null;
  return ORDER_WORDS[err.code] ?? describeError(err).message;
}

// ---- Prescriptions (slice 6). Codes named here until @his/shared/problems lists
// them; the API sends exactly these strings.
export const PRESCRIPTION_PROBLEM = Object.freeze({
  PRESCRIPTION_CHECKS: PROBLEM.PRESCRIPTION_CHECKS ?? "prescription_checks", // 409 on sign: a duplicate, or a reason missing
  NOT_IN_FORMULARY: PROBLEM.NOT_IN_FORMULARY ?? "not_in_formulary", // 422: a drug outside the formulary
});

export const PRESCRIBE_ALLERGY_FIRST_WORDS = "Review the allergy list before prescribing";

const PRESCRIPTION_WORDS = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to prescribe. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "Only the visit's own doctor can prescribe or cancel here. Reload the page.",
  // Slice 8: 409 on cancel once the pharmacy has an active dispense (code named here until @his/shared lists it).
  already_dispensed: "Not cancelled: the pharmacy has already prepared or handed over these medicines. Ask the pharmacist to cancel the dispense first (possible only while the patient has not paid).",
  [CLINICAL_PROBLEM.ALLERGIES_NOT_REVIEWED]: "Not signed: review the allergy list first (Mark reviewed, in the Allergies panel), then sign.",
  [CLINICAL_PROBLEM.ALLERGIES_CHANGED]: "Not signed: the allergy list changed after it was reviewed. Review it again, then check and sign.",
  [CLINICAL_PROBLEM.ALLERGIES_NOT_RECORDED]: "Not signed: nothing is recorded about allergies. Add them or select No known allergies, then mark the list reviewed.",
  [PRESCRIPTION_PROBLEM.PRESCRIPTION_CHECKS]:
    "Not signed: the checks found a problem (a duplicate drug, or a reason missing for an allergy or a dose outside the range). Select Check again and read each line.",
  [PROBLEM.NON_FORMULARY_NOT_APPROVED]: "A drug here is not in the formulary and has no approved non-formulary use for this patient. Use Request non-formulary medicine first, then prescribe it once it is approved.",
  [PRESCRIPTION_PROBLEM.NOT_IN_FORMULARY]: "One of these drugs is not in the formulary. Search again and pick a drug from the list.",
  [PROBLEM.CONFLICT]: "This prescription was changed on another screen just now. The list has been read again: check it, then try again.",
  [PROBLEM.ED_CASE_CLOSED]: "This emergency case is handed over and closed: nothing about it can change any more.",
  [PROBLEM.INVALID_STATE]: "This visit is not with the doctor now, or the prescription was already cancelled. The list has been read again.",
  [PROBLEM.VALIDATION_FAILED]: "Check the prescription: something was refused (for example a dose, the days or a reason).",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This prescription was already signed. The list has been read again.",
});

/** The words for a refused check, sign, cancel or formulary search, else the server's own words. */
export function prescriptionRefusalText(err) {
  if (!err) return null;
  return PRESCRIPTION_WORDS[err.code] ?? describeError(err).message;
}
