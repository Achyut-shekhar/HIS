// What the Stores screens say, in plain words: the API's refusals of this slice and the state words. A code without words here falls back to the
// generic message (describeError), never shown raw. Plain text only: no patient data.
import {
  ADJUSTMENT_SOURCE_LABELS,
  ADJUSTMENT_STATUS_LABELS,
  COUNT_REASON_LABELS,
  COUNT_STATUS_LABELS,
  INDENT_STATUS_LABELS,
  ISSUE_STATUS_LABELS,
  LINE_CLOSE_REASON_LABELS,
  NON_FORMULARY_STATUS_LABELS,
  ORDER_STATUS_LABELS,
  PURCHASE_LIMIT_SCOPE_LABELS,
  RATE_CONTRACT_STATUS_LABELS,
  STORE_KIND_LABELS,
} from "@his/shared/stores-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../shared/errors.js";

/** The problem codes of this slice in plain words. */
export const STORES_PROBLEM_WORDS = Object.freeze({
  [PROBLEM.NO_RATE_CONTRACT]: "This vendor has no rate contract for an item on the order. Choose another vendor, or ask the purchase officer to propose a contract.",
  [PROBLEM.RATE_CONTRACT_CHANGED]: "A rate contract changed after this order was raised. Raise the order again.",
  [PROBLEM.STOCK_CHANGED]: "Stock moved since the count, so this adjustment would take a batch below zero. Count that batch again.",
  [PROBLEM.NOT_RECEIVABLE]: "This order cannot be received against now. Open it again to see its state.",
  [PROBLEM.RECEIPT_OVER_DUE]: "More packs were entered than are still due on a line. Another receipt may have taken them. Open the order again.",
  [PROBLEM.ORDER_NOT_CHANGEABLE]: "This order cannot be cancelled or short-closed in its state now.",
  [PROBLEM.INDENT_NOT_OPEN]: "This indent is closed or cancelled, or something was issued already.",
  [PROBLEM.ISSUE_STATE_CHANGED]: "This issue was received or changed on another screen. Open it again.",
  [PROBLEM.ISSUE_OVER_REQUEST]: "More units were entered than are still requested on a line.",
  [PROBLEM.COUNT_OPEN]: "This store already has a count in progress, or its count waits for approval. Finish or cancel it first.",
  [PROBLEM.COUNT_LINE_FROZEN]: "A line the system already showed as different cannot be counted again. Only its reason can be added.",
  [PROBLEM.COUNT_NOT_OPEN]: "This count is submitted, closed or cancelled and cannot be changed.",
  [PROBLEM.COUNT_LINES_MISSING]: "Count every batch, and give a reason for each difference, before submitting.",
  [PROBLEM.STORE_NOT_COUNTABLE]: "Nothing is counted, received into, dispensed or issued from the in-transit store.",
  [PROBLEM.NON_FORMULARY_NOT_APPROVED]: "This medicine is not in the formulary and has no approved non-formulary use. Request it first.",
  [PROBLEM.NON_FORMULARY_PENDING]: "A request for this medicine and patient already waits for the medical superintendent.",
  [PROBLEM.NON_FORMULARY_NOT_NEEDED]: "This medicine is in the formulary: no request is needed.",
  [PROBLEM.NO_ADJUSTMENT_NEEDED]: "There is no expired stock in this store to write off.",
  [PROBLEM.APPROVAL_PENDING_FOR_STORE]: "An adjustment for this store already waits for approval.",
  [PROBLEM.ABOVE_APPROVAL_LIMIT]: "This is above your approval limit. The medical superintendent decides.",
  [PROBLEM.APPROVAL_LIMIT_CHANGE_PENDING]: "A change to this limit already waits for the medical superintendent.",
  [PROBLEM.APPROVAL_LIMIT_UNCHANGED]: "That is already the limit.",
  [PROBLEM.INSUFFICIENT_STOCK]: "There is not enough unexpired stock for this. Lower the quantity or close the line.",
  [PROBLEM.BATCH_MISMATCH]: "A batch already in stock has another expiry date, pack size or MRP. Check the batch number.",
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This is not there any more. Reload the page.",
  [PROBLEM.CONFLICT]: "This changed on another screen just now. Reload it, check it, then try again.",
});

/** The words of a refusal: this slice's own, else the generic message. */
export function storesRefusalText(err) {
  return STORES_PROBLEM_WORDS[err?.code] ?? describeError(err).message;
}

const wordsOf = (labels) => (value) => labels[value] ?? "Unknown";
export const orderStatusWords = wordsOf(ORDER_STATUS_LABELS);
export const indentStatusWords = wordsOf(INDENT_STATUS_LABELS);
export const issueStatusWords = wordsOf(ISSUE_STATUS_LABELS);
export const countStatusWords = wordsOf(COUNT_STATUS_LABELS);
export const adjustmentStatusWords = wordsOf(ADJUSTMENT_STATUS_LABELS);
export const adjustmentSourceWords = wordsOf(ADJUSTMENT_SOURCE_LABELS);
export const nonFormularyStatusWords = wordsOf(NON_FORMULARY_STATUS_LABELS);
export const rateContractStatusWords = wordsOf(RATE_CONTRACT_STATUS_LABELS);
export const countReasonWords = wordsOf(COUNT_REASON_LABELS);
export const lineCloseReasonWords = wordsOf(LINE_CLOSE_REASON_LABELS);
export const storeKindWords = wordsOf(STORE_KIND_LABELS);
export const limitScopeWords = wordsOf(PURCHASE_LIMIT_SCOPE_LABELS);
