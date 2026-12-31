// The billing screens' words for the API's codes. Unknown codes are shown as
// they are, with underscores as spaces, so a new code is never blank.
import { MAX_REASON_NOTE } from "@his/shared/contracts/billing";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../shared/errors.js";
import { formatRupees } from "../../shared/Money.jsx";
import { formatDay } from "../../shared/when.js";

// 409 on a fee: an earlier day's visit (slice 9); named here until shared/problems lists it.
const asWords = (code) => String(code ?? "").replace(/_/g, " ").toLowerCase();
const lookup = (table) => (code) => table[code] ?? asWords(code);

export const CATEGORY_LABEL = Object.freeze({
  CONSULTATION: "Consultation",
  INVESTIGATION: "Investigation",
  PROCEDURE: "Procedure",
  ACCOMMODATION: "Accommodation",
  OTHER: "Other",
});
export const categoryLabel = lookup(CATEGORY_LABEL);

export const PAYER_LABEL = Object.freeze({
  CASH: "Cash",
  CORPORATE: "Corporate",
  INSURER: "Insurer",
  TPA: "TPA",
  GOVT_SCHEME: "Government scheme",
});
export const payerLabel = lookup(PAYER_LABEL);

export const REASON_LABEL = Object.freeze({
  NEW_SERVICE: "New service",
  REVISION: "Revision",
  PANEL_AGREEMENT: "Panel agreement",
  CORRECTION: "Correction",
  DISCONTINUE: "Discontinue",
  OTHER: "Other (write a note)",
});
export const reasonLabel = lookup(REASON_LABEL);

export const ACTION_LABEL = Object.freeze({ SET: "Set a price", END: "End the price" });
export const actionLabel = lookup(ACTION_LABEL);

export const OP_LABEL = Object.freeze({
  SERVICE_CREATE: "New service",
  SERVICE_UPDATE: "Change a service",
  SERVICE_DEACTIVATE: "Deactivate a service",
  PRICE_LIST_CREATE: "New panel",
  PRICE_LIST_DEACTIVATE: "Deactivate a panel",
});
export const opLabel = lookup(OP_LABEL);

export const TARIFF_FLAG_LABEL = Object.freeze({
  new_price: "New price",
  ends_price: "Ends the price",
  replaces_scheduled: "Replaces a scheduled price",
  zero_price: "Zero price",
  large_increase: "Large increase (2x or more)",
  large_decrease: "Large decrease (half or less)",
});
export const tariffFlagLabel = lookup(TARIFF_FLAG_LABEL);
/** Flags an approver must not miss. */
export const WARNING_FLAGS = new Set(["zero_price", "large_increase", "large_decrease", "replaces_scheduled", "ends_price"]);

export const CATALOGUE_FLAG_LABEL = Object.freeze({
  doctor_pricing_on: "Doctor-specific prices allowed",
  doctor_pricing_off: "Doctor-specific prices no longer allowed",
  fallback_to_cash: "Uses cash prices: patients pay cash prices where this panel has none",
});
export const catalogueFlagLabel = lookup(CATALOGUE_FLAG_LABEL);

export { LINE_CODE_WORDS } from "./line-code-words.js";

export const DOCTOR_REASON_WORDS = Object.freeze({
  STAFF_NOT_ACTIVE: "suspended or has left",
  NO_ACTIVE_LOGIN: "has no working login",
  NOT_A_DOCTOR: "does not hold the doctor role",
  NO_CURRENT_REGISTRATION: "has no current verified medical registration",
});

export const TARIFF_STATE_LABEL = Object.freeze({ CURRENT: "Current", FUTURE: "Scheduled", ENDED: "Ended", CANCELLED: "Cancelled" });

/** The arrow between an old and a new value ("old -> new"). */
export const ARROW = "\u2192";

// ---- The cashier: payment modes, sessions, and the API's refusals (slice 3).

export const PAYMENT_MODE_WORDS = Object.freeze({ CASH: "Cash", CARD: "Card", UPI: "UPI" });
export const paymentModeWords = lookup(PAYMENT_MODE_WORDS);
/** Where a card or UPI reference is read from. */
export const REFERENCE_HINT = Object.freeze({ CARD: "From the card machine's slip", UPI: "The UPI transaction number on the payer's screen" });

/** Why a consultation could not be priced (charge_exception reason). */
export const CHARGE_EXCEPTION_WORDS = Object.freeze({
  NOT_IN_LIST: "No price on the visit's price list",
  NOT_IN_LIST_OR_CASH: "No price on the panel's list, nor on the cash list it falls back to",
});
export const chargeExceptionWords = lookup(CHARGE_EXCEPTION_WORDS);

/**
 * The words for a refused payment (POST /opd/visits/:id/payment). 409
 * amount_changed is said by the dialog, which shows the new amount.
 */
export function paymentRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.NO_OPEN_SESSION:
      return "Your cashier session is not open (it may have been closed on another screen). Open a session, then collect.";
    case PROBLEM.SESSION_STALE: {
      // 409 session_stale { sessionId, businessDate }: the session is of an earlier hospital day.
      const day = formatDay(err.problem?.businessDate);
      return `Nothing was taken: your session is from ${day || "an earlier day"}, and a session belongs to one day. Close it, then open a new session for today and collect.`;
    }
    case PROBLEM.VISIT_DAY_ENDED:
      return "This visit's day has ended. Front office closes it as not seen; the patient starts a new visit today.";
    case PROBLEM.ALREADY_PAID:
      return "This fee has already been paid. Open the receipt instead of collecting again.";
    case PROBLEM.INVALID_STATE:
      return "This visit no longer has a fee due: it was paid or cancelled on another screen. The list has been read again.";
    case PROBLEM.NOT_FOUND:
      return "This visit is not there any more. The list has been read again.";
    case PROBLEM.FORBIDDEN:
      return "You do not have access to do this. Ask IT if you need it.";
    case PROBLEM.IDEMPOTENCY_KEY_REUSED:
      return "This payment was already taken. Open the receipt.";
    default:
      return describeError(err).message;
  }
}

/** The words for a refused open or close of a cashier session. */
export function sessionRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.SESSION_OPEN:
      return "You already have an open session. It is shown now.";
    case PROBLEM.CONFLICT:
      return "Your session changed meanwhile (a payment was taken, or it was closed on another screen). It has been read again: check the totals, then close it.";
    case PROBLEM.INVALID_STATE:
      return "This session is already closed. It has been read again.";
    case PROBLEM.NOT_FOUND:
      return "This session is not there any more, or is not yours. The screen has been read again.";
    case PROBLEM.FORBIDDEN:
      return "You do not have access to do this. Ask IT if you need it.";
    default:
      return describeError(err).message;
  }
}

// ---- Orders and the OPD bill (slice 5).
const ORDER_CODES = Object.freeze({
  ITEM_CANCELLED: PROBLEM.ITEM_CANCELLED,
});

/** The words for a refused order payment (POST /opd/visits/:id/order-payment). 409 amount_changed is said by the dialog. */
export function orderPaymentRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case ORDER_CODES.ITEM_CANCELLED:
      return "A ticked item was cancelled by the doctor. Nothing was taken. The list has been read again.";
    case PROBLEM.ALREADY_PAID:
      return "A ticked item has already been paid. Nothing was taken. The list has been read again.";
    case PROBLEM.VALIDATION_FAILED:
      return "One of the ticked items cannot be paid here (a panel or unpriced item, or one of another visit). Nothing was taken.";
    default:
      return paymentRefusalText(err);
  }
}

export const BILL_KIND_WORDS = Object.freeze({ CONSULTATION: "Consultation", ORDER: "Test or procedure" });
export const billKindWords = lookup(BILL_KIND_WORDS);
export const ENTRY_TYPE_WORDS = Object.freeze({ CHARGE: "Charge", REVERSAL: "Cancelled (reversed)" });
export const entryTypeWords = lookup(ENTRY_TYPE_WORDS);

/**
 * The words for a refused medicine payment (POST /pharmacy/dispenses/:id/payment).
 * 409 amount_changed is said by the dialog. The dispense was cancelled or already
 * handed over: invalid_state; paid: already_paid.
 */
export function medicinePaymentRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.ALREADY_PAID:
      return "These medicines have already been paid. Nothing was taken. The list has been read again.";
    case PROBLEM.INVALID_STATE:
      return "These medicines are no longer due: the pharmacist cancelled the dispense. Nothing was taken. The list has been read again.";
    case PROBLEM.NOT_FOUND:
      return "This dispense is not there any more. The list has been read again.";
    case PROBLEM.VALIDATION_FAILED:
      return "Check the payment: something was refused (for example the reference number).";
    default:
      return paymentRefusalText(err);
  }
}

// ---- Discounts and refunds (slice 10a). The reason codes are the hospital's
// seeded lookup (spec section 2); the codes are named here until shared lists them.

export const DISCOUNT_REASON_WORDS = Object.freeze({
  STAFF: "Staff",
  SENIOR_CITIZEN: "Senior citizen",
  FINANCIAL_HARDSHIP: "Financial hardship",
  DOCTOR_REQUEST: "Doctor's request",
  MANAGEMENT: "Management decision",
  OTHER: "Other (write a note)",
});
export const discountReasonWords = lookup(DISCOUNT_REASON_WORDS);

export const REFUND_REASON_WORDS = Object.freeze({
  NOT_SEEN: "Patient was not seen",
  TEST_NOT_DONE: "Test will not be done",
  ORDER_CANCELLED: "Order cancelled",
  BILLING_ERROR: "Billing error",
  OTHER: "Other (write a note)",
});
export const refundReasonWords = lookup(REFUND_REASON_WORDS);

/** The reason that needs the note. */
export const NOTE_REQUIRED_REASON = "OTHER";
export const ADJUSTMENT_NOTE_MAX = MAX_REASON_NOTE;

export const DISCOUNT_STATUS_WORDS = Object.freeze({ PENDING: "Awaiting approval", APPROVED: "Approved", REJECTED: "Rejected", WITHDRAWN: "Withdrawn" });
export const discountStatusWords = lookup(DISCOUNT_STATUS_WORDS);
export const REFUND_STATUS_WORDS = Object.freeze({
  PENDING: "Awaiting approval",
  APPROVED: "Approved, to be paid",
  PAID: "Paid",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
});
export const refundStatusWords = lookup(REFUND_STATUS_WORDS);


/** What a bill line says about its discount, or null when it has none in force. */
export function discountLineWords(discount) {
  if (!discount) return null;
  if (discount.status === "PENDING") return "Discount awaiting approval";
  if (discount.status === "APPROVED") return "Discount approved";
  return null;
}

/** What a bill line says about its refund, or null when it has none in force. */
export function refundLineWords(refund) {
  if (!refund) return null;
  if (refund.status === "PENDING") return "Refund awaiting approval";
  if (refund.status === "APPROVED") return "Refund approved, not yet paid";
  if (refund.status === "PAID") return refund.number ? `Refunded (${refund.number})` : "Refunded";
  return null;
}

/**
 * The words for a refused discount or refund (POST /billing/discounts,
 * /billing/refunds, their withdraw and pay).
 */
export function adjustmentRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.DISCOUNT_PENDING:
      return "This line has a discount waiting for approval. Wait for the billing head, or withdraw the discount.";
    case PROBLEM.NOT_REFUNDABLE:
      return "This line cannot be refunded here. Only a paid test or procedure, or the fee of a patient who was not seen, can be refunded.";
    case PROBLEM.ALREADY_REFUNDED:
      return "This line already has a refund. Open Refunds to see it.";
    case PROBLEM.DISCOUNT_TOO_LARGE:
      return err.problem?.chargeAmountPaise === undefined ? "The discount cannot be more than the amount of the line." : `The discount cannot be more than the amount of the line (${formatRupees(err.problem.chargeAmountPaise)}).`;
    case PROBLEM.ALREADY_PAID:
      return "This line has already been paid. A discount can only be given on an unpaid line; ask for a refund instead.";
    case PROBLEM.INVALID_STATE:
    case PROBLEM.CONFLICT:
      return "This changed on another screen. It has been read again: check it, then try again.";
    case PROBLEM.NOT_FOUND:
      return "This line is not there any more. The screen has been read again.";
    case PROBLEM.FORBIDDEN:
      return "You do not have access to do this. Ask IT if you need it.";
    case PROBLEM.IDEMPOTENCY_KEY_REUSED:
      return "This request was already sent. Open Refunds or Discounts to see it.";
    default:
      return describeError(err).message;
  }
}

/** The words for a refused refund payment (POST /billing/refunds/:id/pay). */
export function refundPayRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.NO_OPEN_SESSION:
      return "Your cashier session is not open. Open a session on the Cashier screen, then pay the refund.";
    case PROBLEM.SESSION_STALE:
      return "Your session is from an earlier day, and a session belongs to one day. Close it, open a new session for today, then pay the refund.";
    case PROBLEM.BILL_NOT_CURRENT:
      return "The final bill was made again after this refund was approved, so it cannot be paid. Ask for the refund again on the current bill.";
    case PROBLEM.INVALID_STATE:
    case PROBLEM.CONFLICT:
      return "This refund was paid or changed on another screen. The list has been read again.";
    case PROBLEM.NOT_FOUND:
      return "This refund is not there any more. The list has been read again.";
    case PROBLEM.REFUND_PAYEE_REQUIRED:
      return "After a death the refund is paid to a named relative. Enter the relative's name and how they are related.";
    default:
      return adjustmentRefusalText(err);
  }
}

// ---- Day close and pricing an exception (slice 10b).

export const SESSION_STATUS_WORDS = Object.freeze({ OPEN: "Still open", CLOSED: "Closed" });
export const sessionStatusWords = lookup(SESSION_STATUS_WORDS);

// day_closed, day_not_closable and no_tariff are the server's codes (spec section 4); PROBLEM names them once shared lists them.
const DAY_CLOSED = PROBLEM.DAY_CLOSED ?? "day_closed";
const DAY_NOT_CLOSABLE = PROBLEM.DAY_NOT_CLOSABLE ?? "day_not_closable";
const NO_TARIFF = PROBLEM.NO_TARIFF ?? "no_tariff";

/** The words for a refused day close (POST /billing/day-closes). */
export function dayCloseRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case DAY_CLOSED:
      return "This day is already closed. It cannot be changed or closed again.";
    case DAY_NOT_CLOSABLE: {
      const open = err.problem?.openSessions;
      if (Number.isSafeInteger(open) && open > 0) {
        return `${open === 1 ? "A cashier session of this day is" : `${open} cashier sessions of this day are`} still open. Each cashier must close their session first, then read this day again.`;
      }
      return "Only a day before today can be closed.";
    }
    case PROBLEM.VALIDATION_FAILED:
      return "Check the figures and the reason, then try again.";
    case PROBLEM.FORBIDDEN:
      return "You do not have access to close a day. Ask IT if you need it.";
    case PROBLEM.IDEMPOTENCY_KEY_REUSED:
      return "This request was already sent. Read the day again to see whether it closed.";
    default:
      return describeError(err).message;
  }
}

/** The words for a refused Price now (POST /billing/charge-exceptions/:id/price). */
export function priceExceptionRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case NO_TARIFF:
      return "There is still no price for this service on the price list. Propose a price change, and once it is approved, price this again.";
    case DAY_CLOSED:
      return "The day this belongs to is closed, so it cannot be priced.";
    case PROBLEM.ITEM_CANCELLED:
      return "This test or procedure was cancelled, so it cannot be priced.";
    case PROBLEM.NOT_FOUND:
      return "This exception is not there any more. The list has been read again.";
    case PROBLEM.INVALID_STATE:
      if (err.problem?.status === "SUPERSEDED") return "A later census replaced this bed-day; nothing is charged for it. The list has been read again.";
      return "This was already priced, or its visit was cancelled or the patient was not seen, so it cannot be priced. The list has been read again.";
    case PROBLEM.CONFLICT:
      return "This changed on another screen. The list has been read again.";
    case PROBLEM.FORBIDDEN:
      return "You do not have access to price exceptions. Ask IT if you need it.";
    default:
      return describeError(err).message;
  }
}

// ---- Deposits (slice 16).

/** The words for a refused deposit (POST /billing/deposits) or deposit refund proposal. */
export function depositRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.NO_OPEN_SESSION:
      return "Your cashier session is not open. Open a session on the Cashier screen, then take the deposit.";
    case PROBLEM.SESSION_STALE:
      return "Your session is from an earlier day, and a session belongs to one day. Close it, open a new session for today, then take the deposit.";
    case PROBLEM.DEPOSIT_NOT_ALLOWED:
      return "A deposit cannot be taken on this admission: it is cancelled or has ended. Read the admission again.";
    case PROBLEM.NOT_REFUNDABLE:
      return "This deposit cannot be refunded here. Only the deposit of a cancelled admission can be refunded, once.";
    case PROBLEM.ALREADY_REFUNDED:
      return "This deposit already has a refund. Open Refunds to see it.";
    case PROBLEM.NOT_FOUND:
      return "This admission is not there any more. The screen has been read again.";
    case PROBLEM.IDEMPOTENCY_KEY_REUSED:
      return "This deposit was already taken. Open the admission's deposits to see its receipt.";
    default:
      return adjustmentRefusalText(err);
  }
}

/** What a deposit receipt shows for the kind of receipt. */
export const RECEIPT_KIND_WORDS = Object.freeze({ CHARGES: "Fee receipt", DEPOSIT: "Deposit receipt" });
export const receiptKindWords = lookup(RECEIPT_KIND_WORDS);

/** The deposit's status chip words (the server's status with the shortfall). */
export function depositStatusLine(status, shortByPaise) {
  switch (status) {
    case "MET":
      return "Met";
    case "SHORT":
      return Number.isSafeInteger(shortByPaise) ? `Short by ${formatRupees(shortByPaise)}` : "Short";
    case "NOT_NEEDED_EMERGENCY":
      return "Not needed: emergency admission";
    case "NOT_NEEDED_PANEL":
      return "Not needed: panel admission";
    case "WAIVED":
      return "Waived";
    case "WAIVER_PENDING":
      return "Waiver waiting for approval";
    default:
      return asWords(status);
  }
}
