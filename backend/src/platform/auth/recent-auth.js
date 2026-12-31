// Route guard for sensitive actions (decision D6): the session must have
// proved who is at the keyboard - completed a login, a password change, or a
// re-authentication - within the last few minutes. A walked-away, still
// logged-in PC then cannot hand out access. Mount it after authenticate():
//
//   router.post("/x", authenticate(), requirePermission(...), requireRecentAuth(), handler)
//
// The screen answers 403 reauth_required by asking for the password (and the
// code) again, then retries the request once.
import { REAUTH_MAX_AGE_SEC } from "@his/shared/contracts/auth";
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "../http/problem.js";

/** The longest window a route may ask for. */
export const REAUTH_MAX_AGE_LIMIT_SEC = 900;

// API processes share one clock source, so a proof dated more than a moment
// after this request was checked is not trusted: it counts as no proof.
const FUTURE_SKEW_MS = 5_000;

function reauthRequired() {
  return new HttpProblem(403, PROBLEM.REAUTH_REQUIRED, "Confirm it is you to continue");
}

function asTime(value) {
  return value instanceof Date && Number.isFinite(value.getTime()) ? value.getTime() : null;
}

/**
 * True when the principal's session proved who it is at most maxAgeSec
 * before this request was authenticated. Both times come from the auth
 * clock, so the check needs no clock of its own.
 */
export function isRecentAuth(principal, maxAgeSec = REAUTH_MAX_AGE_SEC) {
  const at = asTime(principal?.reauthAt);
  const checkedAt = asTime(principal?.authenticatedAt);
  if (at === null || checkedAt === null) return false;
  const age = checkedAt - at;
  return age >= -FUTURE_SKEW_MS && age <= maxAgeSec * 1000;
}

export function requireRecentAuth(maxAgeSec = REAUTH_MAX_AGE_SEC) {
  // A bad window is a bug in the route table: fail when the route is mounted.
  if (!Number.isInteger(maxAgeSec) || maxAgeSec < 1 || maxAgeSec > REAUTH_MAX_AGE_LIMIT_SEC) {
    throw new TypeError(`requireRecentAuth: maxAgeSec must be a whole number of seconds from 1 to ${REAUTH_MAX_AGE_LIMIT_SEC}`);
  }
  return (req, _res, next) => {
    // Without authenticate() first there is nobody to check: a wiring bug,
    // answered as a 500 rather than letting the request through.
    if (!req.auth) throw new Error("requireRecentAuth needs authenticate() before it");
    if (!isRecentAuth(req.auth, maxAgeSec)) throw reauthRequired();
    next();
  };
}
