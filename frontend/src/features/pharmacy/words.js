// What the pharmacy screens say, in plain words: dispense and payment states,
// bounce reasons, registers, and the API's refusals. A code without words here
// is never shown raw.
//
// The problem codes and bounce reasons are named here as plain strings until
// @his/shared lists them (slice 8): the API sends exactly these.
import {
  DISCARD_REASONS,
  DISCARD_REASON_LABELS,
  MED_ORDER_STATUS_LABELS,
  RETURN_REASON_LABELS,
} from "@his/shared/medication-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../shared/errors.js";

export const PHARMACY_PROBLEM = Object.freeze({
  TOO_CLOSE_TO_EXPIRY: "too_close_to_expiry", // 422 on goods receipt: expires within 90 days
  BATCH_MISMATCH: "batch_mismatch", // 409 on goods receipt: the batch exists with another expiry, pack size or MRP
  INSUFFICIENT_STOCK: "insufficient_stock", // 409 { prescriptionLineId, onHand }
  ALREADY_DISPENSED: "already_dispensed", // 409 on dispense: a dispense is already active
  PAYMENT_DUE: "payment_due", // 409 on hand-over: not paid yet
});

export const DISPENSE_STATUS_WORDS = Object.freeze({ PREPARED: "Prepared", HANDED_OVER: "Handed over", CANCELLED: "Cancelled" });
export const dispenseStatusWords = (s) => DISPENSE_STATUS_WORDS[s] ?? "Unknown";

export const PAYMENT_STATUS_WORDS = Object.freeze({
  DUE: "Payment due",
  PAID: "Paid",
  PANEL: "Billed to the panel",
  FREE: "No charge",
});
export const paymentStatusWords = (s) => PAYMENT_STATUS_WORDS[s] ?? "Unknown";
/** Whether a dispense with this payment status may be handed over. */
export const mayHandOver = (paymentStatus) => paymentStatus === "PAID" || paymentStatus === "PANEL" || paymentStatus === "FREE";
/**
 * Whether a dispense is an emergency one still to be paid (slice 14): it carries emergency: true, and is never held
 * for payment, so it is handed over unpaid and shown as Pay later.
 */
export const isPayLater = (dispense) => dispense?.emergency === true && dispense?.payment?.status === "DUE";
/** Whether this dispense may be handed over now: paid, billed elsewhere, free, or an unpaid emergency one. */
export const mayHandOverDispense = (dispense) => mayHandOver(dispense?.payment?.status) || isPayLater(dispense);

/** The reasons a line is bounced: the API's values and their words. */
export const BOUNCE_REASONS = Object.freeze([
  Object.freeze({ value: "OUT_OF_STOCK", label: "Out of stock" }),
  Object.freeze({ value: "NOT_IN_FORMULARY", label: "Not in formulary" }),
  Object.freeze({ value: "PATIENT_DECLINED", label: "Patient declined" }),
  Object.freeze({ value: "SUBSTITUTE_REFUSED", label: "Substitute refused" }),
]);
export const bounceReasonWords = (v) => BOUNCE_REASONS.find((r) => r.value === v)?.label ?? "Unknown";

export const SCHEDULE_WORDS = Object.freeze({ H: "Schedule H", H1: "Schedule H1", X: "Schedule X", NDPS: "NDPS" });
/** "Schedule H1" for a scheduled drug; "" for NONE or nothing. */
export const scheduleWords = (s) => SCHEDULE_WORDS[s] ?? "";

const COMMON = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This is not there any more. Reload the page.",
});

/** The words for a refused goods receipt. */
export function goodsReceiptRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PHARMACY_PROBLEM.TOO_CLOSE_TO_EXPIRY:
      return "Not saved: a batch expires within 90 days of today, so it cannot be received. Remove that line or check the expiry date.";
    case PHARMACY_PROBLEM.BATCH_MISMATCH:
      return "Not saved: a batch number you typed is already in stock with a different expiry date, pack size or MRP. Check the batch on the pack.";
    case PROBLEM.VENDOR_INACTIVE:
      return "Not saved: this vendor has been made inactive. Choose another vendor.";
    case PROBLEM.ITEM_INACTIVE: {
      const ids = err.problem?.itemIds ?? err.itemIds;
      const n = Array.isArray(ids) ? ids.length : 1;
      return `Not saved: ${n > 1 ? `${n} medicines on this receipt are` : "a medicine on this receipt is"} inactive and cannot be received. Remove ${n > 1 ? "those lines" : "that line"} and save again.`;
    }
    case PROBLEM.VALIDATION_FAILED:
      return "Check the form: something was refused.";
    case PROBLEM.IDEMPOTENCY_KEY_REUSED:
      return "This goods receipt was already saved.";
    default:
      return COMMON[err.code] ?? describeError(err).message;
  }
}

/** The words for a refused Prepare (POST /pharmacy/prescriptions/:id/dispenses). */
export function dispenseRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PHARMACY_PROBLEM.INSUFFICIENT_STOCK:
      return "Not enough stock for a line (shown on the line). Lower the quantity or bounce the line, then prepare again.";
    case PHARMACY_PROBLEM.ALREADY_DISPENSED:
      return "This prescription has already been dispensed (or is being). Open the dispense instead of preparing a second one.";
    case PROBLEM.INVALID_STATE:
      return "This prescription is no longer signed (it may have been cancelled). Go back to the list.";
    case PROBLEM.VALIDATION_FAILED:
      return "Check the lines: every line needs a quantity or a bounce reason.";
    case PROBLEM.IDEMPOTENCY_KEY_REUSED:
      return "This dispense was already prepared. Open it from To hand over.";
    default:
      return COMMON[err.code] ?? describeError(err).message;
  }
}

/** The words for a refused hand-over or cancel of a dispense. */
export function dispenseActionRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PHARMACY_PROBLEM.PAYMENT_DUE:
      return "Not handed over: the medicines are not paid yet. Send the patient to the cashier.";
    case PROBLEM.ALREADY_PAID:
      return "Not cancelled: the patient has paid for these medicines. Hand them over instead.";
    case PROBLEM.INVALID_STATE:
      return "This dispense has moved on (handed over or cancelled on another screen). It has been read again.";
    case PROBLEM.CONFLICT:
      return "This dispense was changed on another screen just now. It has been read again: check it, then try again.";
    case PROBLEM.VALIDATION_FAILED:
      return "Check the reason: something was refused.";
    default:
      return COMMON[err.code] ?? describeError(err).message;
  }
}

// ---- Slice 20: the medication loop (medicine orders, ward dispensing, labels, returns).
export { DISCARD_REASONS, DISCARD_REASON_LABELS };
export const medOrderStatusWords = (s) => MED_ORDER_STATUS_LABELS[s] ?? "Unknown";
export const returnReasonWords = (r) => RETURN_REASON_LABELS[r] ?? "Unknown";

export const ORDER_TAB_WORDS = Object.freeze({ verify: "To verify", "second-check": "Second checks", rejected: "Rejected today" });
export const ORDER_TAB_EMPTY = Object.freeze({
  verify: "No medicine order is waiting to be verified.",
  "second-check": "No high-alert medicine is waiting for a second check.",
  rejected: "No medicine order has been rejected today.",
});

export const SEVERITY_WORDS = Object.freeze({ MAJOR: "Major", MODERATE: "Moderate" });
export const severityWords = (s) => SEVERITY_WORDS[s] ?? "Unknown";
export const SEX_WORDS = Object.freeze({ FEMALE: "Female", MALE: "Male", OTHER: "Other", UNKNOWN: "Unknown" });

/** The words for a refused verify, reject, second check, dispense, label, cancel of a line or return check. */
export function medicationRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.ORDER_STATE_CHANGED:
      return "This order has changed (stopped, verified by someone else, or changed by the doctor). The list has been read again: check it, then try again.";
    case PROBLEM.ORDER_NOT_VERIFIED:
      return "Only a verified order that is not stopped can be dispensed. The list has been read again.";
    case PROBLEM.INSUFFICIENT_STOCK:
      return "Not enough stock in that batch for a line. Choose another batch, or split the quantity into two lines.";
    case PROBLEM.ADMISSION_NOT_IN_WARD:
      return "This patient is no longer in a ward. The list has been read again.";
    case PROBLEM.LINE_ALREADY_CHARTED:
      return "Not cancelled: a nurse has already charted a dose from this label. Use Returns for what is left.";
    case PROBLEM.LINE_CANCELLED:
      return "This label was cancelled. Nothing can be done with it.";
    case PROBLEM.RETURN_ALREADY_CHECKED:
      return "This return was already checked on another screen. The list has been read again.";
    case PROBLEM.RETURN_EXCEEDS_UNITS:
      return "More units were returned than were left on the label. Ask the ward to check the return.";
    case PROBLEM.CREDIT_EXCEEDS_CHARGE:
      return "The credit for this return would be more than was charged for the line. Ask the billing office.";
    case PROBLEM.INVALID_STATE:
      if (err.problem?.status === "RETURNED") return "Medicines were returned from this label: it cannot be cancelled.";
      return "This changed on another screen just now. The list has been read again: check it, then try again.";
    case PROBLEM.CONFLICT:
      return "This changed on another screen just now. The list has been read again: check it, then try again.";
    case PROBLEM.IDEMPOTENCY_KEY_REUSED:
      return "This was already saved.";
    case PROBLEM.VALIDATION_FAILED:
      return "Check the form: something was refused.";
    default:
      return COMMON[err.code] ?? describeError(err).message;
  }
}
