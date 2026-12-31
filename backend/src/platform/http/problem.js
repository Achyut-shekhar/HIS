// Every error leaves the API as RFC 9457 application/problem+json with a
// stable `code` the screens branch on, a plain-language `title`, and the
// `requestId` that IT can find in the logs. Internal details (SQL, stack
// traces, Prisma messages) never reach the client, and values from the request
// never reach the logs.
import { PROBLEM } from "@his/shared/problems";
import { pgCode } from "../db/tx.js";

// RFC 9110 token characters for a header name; visible ASCII and tabs for a value.
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_VALUE = /^[\t\x20-\x7e]*$/;

/**
 * Response headers a problem carries (Retry-After, say). Checked when the
 * problem is made, so a bad header fails where the bug is, never later inside
 * the error handler, where Node would refuse it mid-response.
 */
function problemHeaders(headers) {
  if (headers === undefined || headers === null) return Object.freeze({});
  if (typeof headers !== "object" || Array.isArray(headers)) throw new TypeError("HttpProblem headers must be an object");
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    const text = String(value);
    if (!HEADER_NAME.test(name) || !HEADER_VALUE.test(text)) {
      throw new TypeError("HttpProblem header names and values must be plain ASCII");
    }
    out[name] = text;
  }
  return Object.freeze(out);
}

export class HttpProblem extends Error {
  constructor(status, code, title, extra = {}, { headers } = {}) {
    super(title);
    this.title = title;
    this.status = status;
    this.code = code;
    this.extra = extra;
    this.headers = problemHeaders(headers);
  }
}

// Retry-After is whole seconds. A limiter that is not counting (or a bug) must
// still give a usable answer, so anything unusable becomes a cautious minute.
const MAX_RETRY_AFTER_SEC = 86_400; // the longest limiter window (one day)
function retryAfterSeconds(sec) {
  if (typeof sec !== "number" || !Number.isFinite(sec)) return 60;
  return Math.min(Math.max(1, Math.ceil(sec)), MAX_RETRY_AFTER_SEC);
}

export const problems = {
  unauthorized: (code = PROBLEM.AUTH_REQUIRED, title = "Login required") => new HttpProblem(401, code, title),
  forbidden: (code = PROBLEM.FORBIDDEN, title = "You do not have permission for this") => new HttpProblem(403, code, title),
  notFound: () => new HttpProblem(404, PROBLEM.NOT_FOUND, "Not found"),
  conflict: (title = "This record was changed by someone else; reload and try again") =>
    new HttpProblem(409, PROBLEM.CONFLICT, title),
  validation: (errors) => new HttpProblem(422, PROBLEM.VALIDATION_FAILED, "Some fields need attention", { errors }),
  /** 429 with Retry-After: too many requests in a window. Screens wait; they do not repeat the request. */
  rateLimited: (retryAfterSec) => {
    const sec = retryAfterSeconds(retryAfterSec);
    return new HttpProblem(
      429,
      PROBLEM.RATE_LIMITED,
      "Too many requests in a short time; wait before trying again",
      { retryAfterSec: sec },
      { headers: { "Retry-After": String(sec) } },
    );
  },
};

// Database unreachable, restarting or out of connections.
const UNAVAILABLE_PRISMA = new Set(["P1001", "P1002", "P1008", "P1017", "P2024"]);
const UNAVAILABLE_PG = new Set(["57P01", "57P02", "57P03", "53300", "53400"]);
const UNAVAILABLE_NODE = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "EHOSTUNREACH"]);

function nodeErrorCode(err) {
  for (let e = err, i = 0; e && i < 6; e = e.cause, i++) {
    if (typeof e.code === "string" && UNAVAILABLE_NODE.has(e.code)) return e.code;
    if (Array.isArray(e.errors)) {
      const inner = e.errors.find((x) => UNAVAILABLE_NODE.has(x?.code)); // AggregateError from net.connect
      if (inner) return inner.code;
    }
  }
  return undefined;
}

function uniqueFields(err) {
  const target = err?.meta?.target ?? err?.meta?.driverAdapterError?.cause?.constraint?.fields;
  return Array.isArray(target) && target.every((f) => typeof f === "string") ? target : undefined;
}

/** The columns of the unique index a Prisma or pg error violated (23505), or undefined for any other error. */
export function uniqueViolationFields(err) {
  return pgCode(err) === "23505" ? uniqueFields(err) : undefined;
}

/**
 * Maps any thrown value to { status, code, title, extra, headers, level }.
 * `level` says how loudly to log it: "error" for bugs and outages, "warn" for
 * expected-but-notable conditions, null for ordinary client errors.
 */
export function classifyError(err) {
  if (err instanceof HttpProblem) {
    // Only an HttpProblem's own headers are sent: headers on any other error
    // (an HTTP client's response, say) are not ours to forward.
    return { status: err.status, code: err.code, title: err.title, extra: err.extra, headers: err.headers, level: err.status >= 500 ? "error" : null };
  }

  // Body parser and router errors (Express, body-parser, raw-body).
  if (err?.type === "entity.too.large" || err?.status === 413) {
    return { status: 413, code: PROBLEM.PAYLOAD_TOO_LARGE, title: "The request is too large", level: "warn" };
  }
  if (typeof err?.status === "number" && err.status >= 400 && err.status < 500 && (err.expose || err.type)) {
    return { status: err.status === 415 ? 415 : 400, code: PROBLEM.BAD_REQUEST, title: "The request could not be read", level: null };
  }

  const pg = pgCode(err);
  const prisma = typeof err?.code === "string" && /^P\d{4}$/.test(err.code) ? err.code : undefined;

  if (
    err?.name === "PrismaClientInitializationError" ||
    UNAVAILABLE_PRISMA.has(prisma) ||
    (pg && (pg.startsWith("08") || UNAVAILABLE_PG.has(pg))) ||
    nodeErrorCode(err)
  ) {
    return {
      status: 503,
      code: PROBLEM.SERVICE_UNAVAILABLE,
      title: "The system cannot reach its database right now; try again in a minute",
      headers: { "Retry-After": "5" },
      level: "error",
    };
  }
  if (pg === "40001" || pg === "40P01") {
    // withTxRetry already retried; the records are still contended.
    return {
      status: 503,
      code: PROBLEM.TRY_AGAIN,
      title: "Someone else was changing the same records; try again",
      headers: { "Retry-After": "1" },
      level: "warn",
    };
  }
  if (pg === "55P03") {
    // lock_timeout ran out waiting for a row or advisory lock (lockByName), or a
    // NOWAIT lock was taken. Expected under load; a flood of these is a signal.
    return {
      status: 503,
      code: PROBLEM.TRY_AGAIN,
      title: "Someone else is working on the same records; try again",
      headers: { "Retry-After": "1" },
      level: "warn",
    };
  }
  if (prisma === "P2028") {
    // Transaction timed out or was closed: a slow transaction is a bug to fix.
    return { status: 503, code: PROBLEM.TRY_AGAIN, title: "The system was too busy to finish; try again", headers: { "Retry-After": "2" }, level: "error" };
  }
  if (prisma === "P2025") return { status: 404, code: PROBLEM.NOT_FOUND, title: "Not found", level: null };
  if (pg === "HIS34") {
    // Slice 26: the medical record of the stay is closed (the database's lock on its clinical writes). The services check first; this is the backstop for a write that raced a close.
    return { status: 409, code: PROBLEM.RECORD_CLOSED, title: "The medical record of this stay is closed: reopen it to change it", level: null };
  }
  if (pg === "HIS35") {
    // Slice 27: a rule of the payer, a package or an insurance case (the services check first; this is the backstop for a write that raced another).
    return { status: 409, code: PROBLEM.CONFLICT, title: "This changed while you were working: reload and try again", level: "warn" };
  }
  if (pg === "HIS36") {
    // Slice 28: a billing control (an approval above the decider's limit, a concession past the patient's part, a limit changed outside an approved change). The services check
    // first (403 above_approval_limit, 409 concession_not_allowed); this is the backstop for a write that raced a change of the limit, the bill or the case.
    return { status: 409, code: PROBLEM.CONFLICT, title: "This changed while you were working: reload and try again", level: "warn" };
  }
  if (pg === "HIS37") {
    // Slice 29: a purchase order or a stock adjustment approved above the decider's limit (the services check first: 403 above_approval_limit; this is the backstop for a write that raced a change of the limit).
    return { status: 403, code: PROBLEM.ABOVE_APPROVAL_LIMIT, title: "This is above your approval limit", level: "warn" };
  }
  if (pg === "HIS38") {
    // Slice 29: a stores document rule (a medicine outside the formulary without an approved use, a dispense from a store that is not a pharmacy, a limit or contract written outside an approved change).
    return { status: 409, code: PROBLEM.CONFLICT, title: "This changed while you were working: reload and try again", level: "warn" };
  }
  if (pg === "HIS39") {
    // Slice 30: a roster, attendance, leave or swap rule (a person booked twice, a shift for someone who cannot be rostered, a publish with an unacknowledged shortfall, a leave decided by the
    // person). The services check first with the specific codes (409 double_booked, not_rosterable, roster_shortfall, cover_unavailable, swap_unavailable); this is the backstop for a write that raced another.
    return { status: 409, code: PROBLEM.CONFLICT, title: "This changed while you were working: reload and try again", level: "warn" };
  }
  if (pg === "HIS40") {
    // Slice 31: a training, renewal or exit rule (the last seat taken, attendance outside its window, a mark or a certificate for oneself, an exit of oneself, a status EXITED outside the job). The
    // services check first with the specific codes (409 session_full, attendance_window_closed, training_not_bookable, 403 own_record, 409 exit_open ...); this is the backstop for a write that raced another.
    return { status: 409, code: PROBLEM.CONFLICT, title: "This changed while you were working: reload and try again", level: "warn" };
  }
  if (pg === "HIS41") {
    // Slice 32: a facilities rule (a request state or separation rule, an asset or contract guard, one open breakdown, a limit without its history). The services check first with the specific codes
    // (409 request_not_open, asset_retired, breakdown_open, 403 sign_off_not_allowed ...); this is the backstop for a write that raced another.
    // Slice 33 (reused, no new SQLSTATE): a cleaning round state or separation rule (an inspector who did the round, a done time before the window opens, MISSED before
    // the day has passed and its window has ended; MISSED set by a person rather than the job), a waste entry or handover guard (a void by someone who is neither the recorder nor the in-charge, a correction recorded by another person or with another recorded time, an entry changed after it was handed over, an operator whose authorisation ended, lines that do not equal the
    // entries), a licence or renewal guard (a term on a surrendered licence, a second open renewal, an owner who has left, a renewal closed with a term that is not its own) and a duty guard (a record done for another due date, a next due date not after the last date done, an inactive duty changed). Terms that overlap are 23P01, answered 409 conflict below. The services check first with round_not_due,
    // inspect_own_round, waste_entry_handed_over, operator_authorisation_ended, licence_surrendered, renewal_open, duty_inactive ...; this is the backstop for a race.
    return { status: 409, code: PROBLEM.CONFLICT, title: "This changed while you were working: reload and try again", level: "warn" };
  }
  if (pg === "HIS42") {
    // Slice 34: an alert or incident rule (an alert acknowledged by someone it did not reach, a level skipped, a change after it left OPEN, a reporter who grades, investigates, writes findings, declines or closes their
    // own report, a closer who investigated it, a close with an action open, an action done by someone other than its owner, an acknowledgement time changed or set in the past). The services check first with the specific
    // codes (403 not_alert_recipient, own_incident, not_action_owner, 409 alert_not_open, incident_not_open, actions_open ...); this is the backstop for a write that raced another.
    return { status: 409, code: PROBLEM.CONFLICT, title: "This changed while you were working: reload and try again", level: "warn" };
  }
  if (pg === "HIS43") {
    // Slice 35: a feedback or complaint rule (a link used twice, void or past its date; a second response for one visit or stay; a paper response without a staff login; a complaint state that moves outside OPEN to
    // REPLIED to CLOSED or WITHDRAWN, replied or closed by someone who is neither a head of its department nor a manager, a reply due date outside received to received + 30 days, a change after CLOSED or WITHDRAWN).
    // The services check first with the specific codes (409 feedback_already_received, complaint_not_open, complaint_wrong_state, complaint_reply_first ...); this is the backstop for a write that raced another. The
    // patient server (its own process) reads the message of his_feedback_submit's refusals (feedback_link_not_found, feedback_already_answered, feedback_link_expired, feedback_answers_invalid) itself.
    return { status: 409, code: PROBLEM.CONFLICT, title: "This changed while you were working: reload and try again", level: "warn" };
  }
  if (pg === "HIS44") {
    // Slice 36: a frozen record of the red flags and the digest (a daily number, a restatement, a rule version, a digest or one of its flags changed or deleted; a rule version out of order; an audience date in the past;
    // a flag naming another signal's rule version). The services check first with the specific codes (409 redflag_rule_stale, 422 digest_audience_date_not_allowed ...); this is the backstop for a write that raced another.
    return { status: 409, code: PROBLEM.CONFLICT, title: "This changed while you were working: reload and try again", level: "warn" };
  }
  if (pg === "23505") {
    const fields = uniqueFields(err);
    return { status: 409, code: PROBLEM.DUPLICATE, title: "A record with the same value already exists", extra: fields ? { fields } : {}, level: null };
  }
  if (pg === "23503") {
    return { status: 409, code: PROBLEM.CONFLICT, title: "This refers to a record that does not exist or is still in use", level: "warn" };
  }
  if (pg === "23P01") {
    return { status: 409, code: PROBLEM.CONFLICT, title: "This clashes with an existing booking or period", level: null };
  }
  if (pg === "23514" || pg === "23502") {
    return { status: 422, code: PROBLEM.RULE_VIOLATED, title: "This change breaks a rule the system enforces", level: "warn" };
  }
  if (pg === "22P02" || pg === "22007" || pg === "22008" || pg === "22003") {
    return { status: 400, code: PROBLEM.BAD_REQUEST, title: "A value had the wrong format", level: null };
  }
  return { status: 500, code: PROBLEM.INTERNAL, title: "Something went wrong; quote the reference number to IT", level: "error" };
}

/**
 * What to log for an error. Prisma messages can embed the query's argument
 * values (patient data), so for Prisma errors only the type, codes and stack
 * frames are kept.
 */
export function errorForLog(err) {
  if (typeof err?.name === "string" && err.name.startsWith("PrismaClient")) {
    return {
      type: err.name,
      code: err.code,
      sqlState: pgCode(err),
      model: err.meta?.modelName,
      target: uniqueFields(err),
      stack: err.stack?.split("\n").filter((l) => l.trimStart().startsWith("at ")).slice(0, 8).join("\n"),
    };
  }
  return err;
}

export function sendProblem(res, { status, code, title, extra = {}, headers = {} }) {
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res
    .status(status)
    .type("application/problem+json")
    .json({ type: "about:blank", status, code, title, requestId: res.locals.requestId, ...extra });
}

export function notFoundHandler(req, res) {
  sendProblem(res, { status: 404, code: PROBLEM.NOT_FOUND, title: "Not found" });
}

// Express 5 forwards rejected async handlers here by itself.
export function errorHandler(err, req, res, next) {
  const log = req.log ?? console;
  if (res.headersSent) {
    log.error({ err: errorForLog(err) }, "error after the response had started");
    return next(err); // Express closes the connection
  }
  const problem = classifyError(err);
  if (problem.level === "error") log.error({ err: errorForLog(err), code: problem.code }, "request failed");
  else if (problem.level === "warn") log.warn({ err: errorForLog(err), code: problem.code }, problem.title);
  sendProblem(res, problem);
}
