// What to tell the user about an error. Screens show these words; they never
// show raw messages from exceptions.
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { STAY_END_BLOCK_TEXT } from "@his/shared/contracts/stay-ends";

const ACCOUNT_UNAVAILABLE_WORDS = "This login is not active. If your access has ended or you have left the hospital, contact HR; otherwise contact IT.";

/** One sentence for the user, plus the reference IT needs for server faults. */
export function describeError(err) {
  if (!err) return null;
  if (err.name !== "ApiError") {
    return { message: "Something went wrong on this screen. Reload the page; if it happens again, tell IT.", reference: null, retryable: false };
  }
  const serverFault = err.status >= 500 || err.code === PROBLEM.INTERNAL;
  // A deceased patient (slice 25): every screen that starts new work says it in the same words, whatever its own word list holds.
  let message = err.code === PROBLEM.PATIENT_DECEASED ? `${STAY_END_BLOCK_TEXT.PATIENT_DECEASED}.` : err.message;
  // A login that cannot be used (slice 31: a leaver's access has ended) says who to ask, in plain words.
  if (err.code === PROBLEM.ACCOUNT_UNAVAILABLE) message = ACCOUNT_UNAVAILABLE_WORDS;
  return {
    message,
    reference: serverFault ? err.requestId ?? null : null,
    retryable: RETRYABLE.includes(err.code),
  };
}

/** Field errors from a 422 problem, as { field: message }. */
export function fieldErrors(err) {
  return Object.fromEntries((err?.errors ?? []).map((e) => [e.field, e.message]));
}

/** Seconds to wait after a 429 (the problem's retryAfterSec), whole and at least 1; 60 when it is missing. */
export function retryAfterSec(err) {
  const sec = err?.problem?.retryAfterSec;
  return typeof sec === "number" && Number.isFinite(sec) && sec > 0 ? Math.ceil(sec) : 60;
}

const ENDED = {
  idle: "You were logged out after a period without activity.",
  expired: "Your session reached its maximum length. Please log in again.",
  access_ended: "Your access has ended. If you have left the hospital this is expected; contact HR if it is wrong.",
  staff_exited: "Your access has ended because your staff record shows you have left. Contact HR if this is wrong.",
  staff_suspended: "Your access is paused because your staff record is suspended. Contact HR if this is wrong.",
  revoked: "You were logged out.",
  token_version: "You were logged out on this computer because you logged out everywhere or changed your password.",
  no_session: "Your session was not found. Please log in again.",
  no_user: "Your login no longer exists. Contact IT if this is wrong.",
  not_a_staff_login: "This login is not a staff login. Contact IT if this is wrong.",
  user_locked: "Your login is locked. Contact IT to unlock it.",
  user_disabled: "Your login has been switched off. Contact IT if this is wrong.",
  no_password: "Your password was reset. Log in with the one-time password IT gives you.",
  no_staff_record: "Your login is not linked to a staff record. Contact HR.",
};
// A status the list does not name (user_<status>, staff_<status>) still gets words that say whom to ask.
const ENDED_BY_PREFIX = [
  ["user_", "Your login cannot be used at the moment. Contact IT."],
  ["staff_", "Your access is paused because of your staff record. Contact HR if this is wrong."],
];

/** Why the session ended, for the login screen. */
export function sessionEndedMessage(err) {
  if (!err) return null;
  if (err.code === PROBLEM.SESSION_COMPROMISED) {
    return "For your safety you were logged out: your session was used from somewhere else. Log in again and tell IT if this keeps happening.";
  }
  if (ENDED[err.reason]) return ENDED[err.reason];
  const byPrefix = typeof err.reason === "string" ? ENDED_BY_PREFIX.find(([prefix]) => err.reason.startsWith(prefix)) : null;
  return byPrefix ? byPrefix[1] : "Your session has ended. Please log in again.";
}
