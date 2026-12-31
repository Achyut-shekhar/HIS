// What the masters screens (formulary, vendors, lab test setup, imaging study setup) say in plain
// words, shared by the three departments: states, operations, and the API's refusals. A code
// without words here is never shown raw.
import { ERROR_TEXT, SETUP_STATE_TEXT } from "@his/shared/contracts/masters";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../errors.js";

export const STATE_COLOR = Object.freeze({ NOT_SET_UP: "gray", WAITING: "yellow", PROVISIONAL: "orange", APPROVED: "green" });
export const stateWords = (s) => SETUP_STATE_TEXT[s] ?? "Unknown";

export const STATUS_WORDS = Object.freeze({ PROVISIONAL: "Provisional", APPROVED: "Approved" });
export const statusWords = (s) => STATUS_WORDS[s] ?? "Unknown";
export const STATUS_COLOR = Object.freeze({ PROVISIONAL: "orange", APPROVED: "green" });

/** What a waiting or decided request does, by its op. */
export const OP_WORDS = Object.freeze({
  GENERIC_CREATE: "New generic",
  GENERIC_UPDATE: "Change to a generic",
  ITEM_CREATE: "New medicine",
  ITEM_UPDATE: "Change to a medicine",
  STOCK_ITEM_CREATE: "New consumable or implant",
  STOCK_ITEM_UPDATE: "Change to a consumable or implant",
  DOSE_RULES: "Dose rule changes",
  VENDOR_CREATE: "New vendor",
  VENDOR_UPDATE: "Change to a vendor",
  DEFINITION_CREATE: "Set up",
  DEFINITION_UPDATE: "Change to the setup",
  RANGE_SET: "New ranges",
  VERSION: "New version",
});
export const opWords = (op) => OP_WORDS[op] ?? "Change";

export const YES_NO = (v) => (v === true ? "Yes" : v === false ? "No" : "-");

const MASTER_WORDS = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This is not there any more. Reload the page.",
  [PROBLEM.MASTER_CHANGED]: "Another change was approved after this was written. Withdraw this request and propose it again from the current version.",
  [PROBLEM.DEFINITION_EXISTS]: "This already has a setup. Reload the page.",
  [PROBLEM.CODE_IN_USE]: "This code or name is already used. Choose another.",
  [PROBLEM.GENERIC_HAS_ACTIVE_ITEMS]: "A generic with active medicines cannot be deactivated. Deactivate its medicines first.",
  [PROBLEM.VENDOR_INACTIVE]: "This vendor is inactive and cannot be chosen.",
  [PROBLEM.ITEM_INACTIVE]: "This medicine is inactive and cannot be prescribed or received.",
  [PROBLEM.SERVICE_NOT_SET_UP]: "One of these has not been set up yet by the laboratory or radiology.",
  [PROBLEM.RULE_VIOLATED]: "Not sent: check the fields marked below.",
  [PROBLEM.VALIDATION_FAILED]: "Not sent: check the fields marked below.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This change was already sent.",
});

/** The words for a refused propose, check or search, else the server's own words. */
export function masterRefusalText(err) {
  if (!err) return null;
  // At proposal, master_changed means a change to the same row is already waiting (not that another was approved).
  if (err.code === PROBLEM.MASTER_CHANGED && /already waiting/i.test(err.message ?? "")) {
    return "A change to this is already waiting for approval. Wait for it to be decided, or ask its proposer to withdraw it.";
  }
  return MASTER_WORDS[err.code] ?? describeError(err).message;
}

/** "ranges.0.low", "change.ranges[0].low" and "ranges[0].low" all become "ranges[0].low". */
export function canonPath(p) {
  return String(p ?? "")
    .replace(/^change\./, "")
    .replace(/\.(\d+)(?=\.|$)/g, "[$1]");
}

/** The field errors of a refused propose or check as { "ranges[0].low": words }; the first per field. */
export function pathErrors(err) {
  const out = {};
  for (const e of err?.errors ?? []) {
    const key = canonPath(e.path ?? e.field);
    if (key && !(key in out)) out[key] = e.message || ERROR_TEXT[e.code] || "Check this";
  }
  return out;
}

/** A refused approval of a masters request, in words (a kind's `outcomeWords`): each can only be rejected now. */
export const MASTER_OUTCOME_WORDS = Object.freeze({
  [PROBLEM.MASTER_CHANGED]: () => ({ message: "Another version was approved after this was written, so this cannot be approved now. Reject it with a note; the proposer writes it again from the current version.", offerReject: true }),
  [PROBLEM.DEFINITION_EXISTS]: () => ({ message: "This service has a setup now. Reject this request.", offerReject: true }),
  [PROBLEM.CODE_IN_USE]: () => ({ message: "This code or name is taken now. Reject this request; the proposer chooses another.", offerReject: true }),
  [PROBLEM.GENERIC_HAS_ACTIVE_ITEMS]: () => ({ message: "This generic has active medicines, so it cannot be deactivated. Reject this request.", offerReject: true }),
  [PROBLEM.RULE_VIOLATED]: () => ({ message: "The values break a rule (for example a range or dose that does not hold together). Reject this request with a note.", offerReject: true }),
});
