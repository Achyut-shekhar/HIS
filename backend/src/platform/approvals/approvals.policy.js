// Pure rules of the approvals engine: what a kind definition must hold, what
// a summary may say, and who may see and decide a request. No database here.
import { isPermission } from "@his/shared/permissions";
import { isLockName } from "../db/locks.js";
import { isIdempotencyScope } from "../idempotency/index.js";

export const DEFAULT_TX_TIMEOUT_MS = 5000;
const MIN_TX_TIMEOUT_MS = 1000;
const MAX_TX_TIMEOUT_MS = 60_000;
const MAX_TITLE = 100;
export const MAX_SUMMARY = 200;

const KIND_KEYS = new Set([
  "kind",
  "title",
  "approvePermission",
  "readPermission",
  "lockName",
  "txTimeoutMs",
  "requiresTwoFactor",
  "requiresRecentAuth",
  "payload",
  "describe",
  "annotate",
  "checkDecider",
  "canDecideFor",
  "onDecided",
  "apply",
]);
const REQUIRED_FUNCTIONS = ["payload", "describe", "apply"];

/**
 * Checks a kind definition (\u00A73.2) and returns a frozen copy with its defaults
 * (txTimeoutMs 5000, annotate null). Throws a TypeError naming the problem:
 * an unknown key (a typo must not fall back to a default), a kind name that is
 * not dotted lower-case words, a permission code that is not registered, a
 * lock name lockByName would refuse, a bad timeout, or a missing function.
 */
export function checkKindDef(def) {
  if (def === null || typeof def !== "object" || Array.isArray(def)) throw new TypeError("An approval kind is an object");
  const unknown = Object.keys(def).filter((k) => !KIND_KEYS.has(k));
  if (unknown.length > 0) throw new TypeError(`An approval kind has no keys ${unknown.join(", ")}`);
  if (!isIdempotencyScope(def.kind)) throw new TypeError("An approval kind is named in dotted lower-case words, such as 'billing.tariff_change'");
  const name = def.kind;
  if (typeof def.title !== "string" || def.title.length < 1 || def.title.length > MAX_TITLE || def.title !== def.title.trim()) {
    throw new TypeError(`${name}: title is 1 to ${MAX_TITLE} characters`);
  }
  for (const key of ["approvePermission", "readPermission"]) {
    if (!isPermission(def[key])) throw new TypeError(`${name}: ${key} must be a code registered in shared/src/permissions.js`);
  }
  if (!isLockName(def.lockName)) throw new TypeError(`${name}: lockName must be a lower-case lock name, such as 'billing.tariff'`);
  const txTimeoutMs = def.txTimeoutMs ?? DEFAULT_TX_TIMEOUT_MS;
  if (!Number.isSafeInteger(txTimeoutMs) || txTimeoutMs < MIN_TX_TIMEOUT_MS || txTimeoutMs > MAX_TX_TIMEOUT_MS) {
    throw new TypeError(`${name}: txTimeoutMs is a whole number of milliseconds from ${MIN_TX_TIMEOUT_MS} to ${MAX_TX_TIMEOUT_MS}`);
  }
  for (const key of ["requiresTwoFactor", "requiresRecentAuth"]) {
    if (def[key] !== undefined && typeof def[key] !== "boolean") throw new TypeError(`${name}: ${key} must be true or false`);
  }
  for (const key of REQUIRED_FUNCTIONS) {
    if (typeof def[key] !== "function") throw new TypeError(`${name}: ${key} must be a function`);
  }
  for (const key of ["annotate", "checkDecider", "canDecideFor", "onDecided"]) {
    if (def[key] !== undefined && def[key] !== null && typeof def[key] !== "function") {
      throw new TypeError(`${name}: ${key}, when given, must be a function`);
    }
  }
  return Object.freeze({
    ...def,
    txTimeoutMs,
    requiresTwoFactor: def.requiresTwoFactor === true,
    requiresRecentAuth: def.requiresRecentAuth === true,
    annotate: def.annotate ?? null,
    checkDecider: def.checkDecider ?? null,
    canDecideFor: def.canDecideFor ?? null,
    onDecided: def.onDecided ?? null,
  });
}

// The characters his_is_clean_text refuses (control characters, format
// characters but the zero-width non-joiner and joiner, line and paragraph
// separators), plus unpaired surrogates, which cannot be stored.
const UNCLEAN = /(?![\u200C\u200D])[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u;
const TEN_DIGITS = /[0-9]{10}/;

/**
 * Why `summary` cannot be stored (the approval_request_summary CHECK), or
 * null. A summary is built by the kind's code from codes, counts and dates;
 * a run of 10 digits (a mobile number, a UHID) is refused as a tripwire.
 * The message never repeats the summary.
 */
export function summaryProblem(summary) {
  if (typeof summary !== "string") return "a summary is text";
  if (summary.length < 1 || summary.length > MAX_SUMMARY) return `a summary has 1 to ${MAX_SUMMARY} characters`;
  if (summary !== summary.replace(/^ +| +$/g, "")) return "a summary has no leading or trailing spaces";
  if (UNCLEAN.test(summary)) return "a summary has no control or format characters (such as text-direction marks), or line breaks";
  if (TEN_DIGITS.test(summary)) return "a summary never holds a run of 10 digits (it could be a mobile number or a UHID)";
  return null;
}

/**
 * Master text (a vendor's or a medicine's name or code) made fit for a summary: a
 * run of 10 or more digits, such as a phone number in a vendor's name, becomes
 * "…". The tripwire above stays for everything else a kind's code writes.
 */
export function summaryText(text) {
  return String(text).replace(/[0-9]{10,}/g, "…");
}

/**
 * The acting user as the engine sees them, built from req.auth. Only
 * hospital-wide grants count: approvals have no unit, so a grant for one ward
 * must not reach every request.
 */
export function actorFromAuth(auth) {
  const scope = (code) => auth?.permissions?.get(code);
  return Object.freeze({
    userId: auth?.userId,
    sessionId: auth?.sessionId ?? null,
    mfaEnrolled: auth?.mfaEnrolled === true,
    reauthAt: auth?.reauthAt ?? null,
    authenticatedAt: auth?.authenticatedAt ?? null,
    mayApprove: (def) => scope(def.approvePermission)?.all === true,
    mayRead: (def) => scope(def.readPermission)?.all === true || scope(def.approvePermission)?.all === true,
    /** Holds `code` only for some units (for the "needs it hospital-wide" message). */
    unitsOnly: (code) => scope(code) !== undefined && scope(code).all !== true,
  });
}

/** May the actor open this request: the requester, or a hospital-wide holder of the kind's read or approve permission. */
export function mayView(actor, def, request) {
  return request.createdById === actor.userId || actor.mayRead(def) === true;
}

/** Whether approve and reject apply to this actor now (the screen shows the buttons only then; decide() checks again). */
export function canDecide(actor, def, request) {
  return request.status === "PENDING" && request.createdById !== actor.userId && actor.mayApprove(def) === true;
}
