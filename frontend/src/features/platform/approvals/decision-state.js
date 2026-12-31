// A decision on one approval request, as a pure reducer, and the words for
// each way the server can refuse it.
//
// The server decides who may approve, reject or withdraw, and enforces it
// (maker != checker, decided once, the payload hash); this only keeps the
// screen from offering what the server would refuse anyway:
// - Approve and Reject only when the request is PENDING, the server says
//   canDecide, and it is not the user's own request.
// - Withdraw only on the user's own PENDING request.
// - Reject needs a note of at least 3 characters; Approve and Withdraw take
//   an optional one.
// - Approve signs the payload hash of the request as the page loaded it.
// Nothing is ever retried on its own: a refusal is shown, and the user
// reloads the request or rejects it.
import { approveRequest, rejectRequest, withdrawRequest } from "@his/shared/contracts/approvals";
import { PROBLEM } from "@his/shared/problems";
import { formatDay } from "../../../shared/when.js";

export const DECISION = Object.freeze({ APPROVE: "approve", REJECT: "reject", WITHDRAW: "withdraw" });
const MODES = new Set(Object.values(DECISION));
export const NOTE_MAX_LENGTH = 500;

/** The decisions the user may take on `request` (an ApprovalSummary), in button order. */
export function availableDecisions(request) {
  if (!request || request.status !== "PENDING") return [];
  if (request.mine) return [DECISION.WITHDRAW];
  return request.canDecide ? [DECISION.APPROVE, DECISION.REJECT] : [];
}

export function initDecision() {
  return Object.freeze({ mode: null, note: "" });
}

/** Actions: { type: "open", mode }, { type: "note", note }, { type: "cancel" }. */
export function decisionReducer(state, action) {
  switch (action.type) {
    case "open":
      if (!MODES.has(action.mode)) return state;
      return Object.freeze({ mode: action.mode, note: state.mode === action.mode ? state.note : "" });
    case "note":
      return state.mode === null ? state : Object.freeze({ ...state, note: String(action.note ?? "").slice(0, NOTE_MAX_LENGTH) });
    case "cancel":
      return initDecision();
    default:
      return state;
  }
}

const SCHEMA = Object.freeze({
  [DECISION.APPROVE]: approveRequest,
  [DECISION.REJECT]: rejectRequest,
  [DECISION.WITHDRAW]: withdrawRequest,
});

/**
 * The body for POST /approvals/:id/<mode>, checked with the API's own schema:
 * { ok: true, body } or { ok: false, message }. Approve carries the payload
 * hash of `request` as loaded (GET /approvals/:id); without one it is refused.
 */
export function decisionRequest(mode, note, request) {
  if (!MODES.has(mode)) throw new TypeError("a decision is approve, reject or withdraw");
  const text = String(note ?? "").trim() === "" ? null : note;
  const body = mode === DECISION.APPROVE ? { expectedPayloadHash: request?.payloadHash, note: text } : { note: text };
  const parsed = SCHEMA[mode].safeParse(body);
  if (parsed.success) return { ok: true, body: parsed.data };
  const issue = parsed.error.issues[0];
  if (mode === DECISION.REJECT && issue.path[0] === "note" && text === null) return { ok: false, message: "Say why, so the requester can correct it" };
  if (issue.path[0] === "note" && mode !== DECISION.REJECT) return { ok: false, message: "Write at least 3 characters, or leave the note empty" };
  return { ok: false, message: issue.message };
}

// ---- Refusals, in words (spec section 7, Approvals: Outcomes).

const STATUS_WORDS = Object.freeze({ APPROVED: "approved", REJECTED: "rejected", WITHDRAWN: "withdrawn", PENDING: "pending" });
const REASON_WORDS = Object.freeze({
  STAFF_NOT_ACTIVE: "suspended or has left",
  NO_ACTIVE_LOGIN: "has no working login",
  NOT_A_DOCTOR: "does not hold the doctor role",
  NO_CURRENT_REGISTRATION: "has no current verified medical registration",
});

const lineList = (lines) => [...new Set(lines.map((l) => l.line))].sort((a, b) => a - b).join(", ");

/**
 * What the screen says after a refused decision: { code, message, lines,
 * offerReject } where lines are [{ line, text }] for the refusals that name
 * lines, and offerReject says the request can only be rejected now.
 * `lineCodeWords` (from the kind) turns a line code into words.
 * `outcomeWords` (from the kind) says a refusal in the kind's own words:
 * { [code]: (problem) => ({ message, offerReject }) }, used before the
 * words below.
 */
export function decisionOutcome(err, { lineCodeWords = {}, outcomeWords = {} } = {}) {
  const problem = err?.problem ?? {};
  const own = err?.code && Object.hasOwn(outcomeWords, err.code) ? outcomeWords[err.code](problem) : null;
  if (own?.message) return { code: err.code, message: own.message, lines: [], offerReject: own.offerReject === true };
  const lines = Array.isArray(problem.lines) ? problem.lines.filter((l) => Number.isSafeInteger(l?.line)) : [];
  const codeWords = (code) => lineCodeWords[code] ?? String(code ?? "").replace(/_/g, " ");
  switch (err?.code) {
    case PROBLEM.APPROVAL_ALREADY_DECIDED: {
      const status = STATUS_WORDS[problem.status] ?? "decided";
      const by = problem.decidedByYou === true ? "by you" : "by someone else";
      return { code: err.code, message: `Already ${status} (${by}).`, lines: [], offerReject: false };
    }
    case PROBLEM.EFFECTIVE_DATE_PASSED:
      return {
        code: err.code,
        message: `This change was meant to start on ${formatDay(problem.effectiveFrom) || "a date that has passed"}. It can no longer be approved: reject it with a note so it is proposed again.`,
        lines: [],
        offerReject: true,
      };
    case PROBLEM.TARIFF_CHANGE_STALE:
      return {
        code: err.code,
        message: `Prices changed since this was proposed (lines ${lineList(lines)}). Reject it; the requester proposes again.`,
        lines: lines.map((l) => ({ line: l.line, text: codeWords(l.code) })),
        offerReject: true,
      };
    case PROBLEM.DOCTOR_NOT_ELIGIBLE: {
      const who = lines.map((l) => `${l.employeeNo}: ${REASON_WORDS[l.reason] ?? "not eligible"}`);
      return {
        code: err.code,
        message: `These doctors can no longer have their own price: ${[...new Set(who)].join("; ")} (lines ${lineList(lines)}). Reject it; the requester proposes again.`,
        lines: lines.map((l) => ({ line: l.line, text: `${l.employeeNo}: ${REASON_WORDS[l.reason] ?? "not eligible"}` })),
        offerReject: true,
      };
    }
    case PROBLEM.CATALOGUE_CHANGE_STALE:
      return {
        code: err.code,
        message: `The catalogue changed since this was proposed (lines ${lineList(lines)}). Reject it; the requester proposes again.`,
        lines: lines.map((l) => ({ line: l.line, text: codeWords(l.code) })),
        offerReject: true,
      };
    case PROBLEM.TARIFF_OVERLAP:
      return { code: err.code, message: "Another price for the same list, service and doctor covers these dates. Reject it; the requester proposes again.", lines: [], offerReject: true };
    case PROBLEM.APPROVAL_PAYLOAD_CHANGED:
      return { code: err.code, message: "This request is not the one on your screen. Reload it.", lines: [], offerReject: false };
    case PROBLEM.APPROVAL_OWN_REQUEST:
      return { code: err.code, message: "Someone else must decide a request you made.", lines: [], offerReject: false };
    case PROBLEM.REAUTH_REQUIRED:
      return { code: err.code, message: "Not done: your password was not confirmed.", lines: [], offerReject: false };
    case PROBLEM.SELF_CHANGE_FORBIDDEN:
      return { code: err.code, message: "You cannot approve or reject a request about your own login.", lines: [], offerReject: false };
    case PROBLEM.MFA_ENROLMENT_REQUIRED:
      return { code: err.code, message: "Set up two-step login before approving privileged access.", lines: [], offerReject: false };
    case PROBLEM.GRANT_EXISTS:
      return { code: err.code, message: "This login already holds that role there. Reject this request.", lines: [], offerReject: true };
    case PROBLEM.SEPARATION_OF_DUTIES:
      return { code: err.code, message: "Giving this role would combine staff records and access duties. Reject this request.", lines: [], offerReject: true };
    case PROBLEM.LAST_ADMIN:
      return { code: err.code, message: "This is the last active IT administrator for the whole hospital. Reject this request.", lines: [], offerReject: true };
    case PROBLEM.REGISTRATION_EXPIRED:
      return {
        code: err.code,
        message: `The last valid day of this registration (${formatDay(problem.validUntil) || "a date that has passed"}) has passed. Reject it; HR enters the renewed registration.`,
        lines: [],
        offerReject: true,
      };
    case PROBLEM.REGISTRATION_REQUIRED:
      return {
        code: err.code,
        message: "This role needs a current verified professional registration, and the person has none. Reject this request.",
        lines: [],
        offerReject: true,
      };
    case PROBLEM.BILL_NOT_CURRENT:
    case PROBLEM.NOT_REFUNDABLE:
      return {
        code: err.code,
        message: "The final bill was made again or charges were posted after it. Reject this and have it proposed again.",
        lines: [],
        offerReject: true,
      };
    case PROBLEM.CONFLICT:
      return { code: err.code, message: err.message || "This request can no longer be approved. Reject it with a note.", lines: [], offerReject: true };
    default:
      return null;
  }
}
