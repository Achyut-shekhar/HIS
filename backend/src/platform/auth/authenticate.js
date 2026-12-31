// Route guard for staff requests: a valid access cookie, a live session, a
// CSRF token bound to that session on state-changing requests, no pending
// forced password change, and then (the enrol gate, D7) no pending two-step
// login enrolment for a user whose roles require it.
//
// A route opts in to a pending step only when it is part of finishing it:
// allowPendingPasswordChange for /auth/me, /auth/logout-all and
// /auth/password; allowPendingMfaEnrolment for those and /auth/mfa*. The
// password change comes first, so /auth/mfa* do not take the first option.
import { PROBLEM } from "@his/shared/problems";
import { readCookies } from "../http/cookies.js";
import { HttpProblem, problems } from "../http/problem.js";
import { COOKIE } from "./cookies.js";
import { csrfMismatch } from "./csrf.js";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
const OPTIONS = new Set(["allowPendingPasswordChange", "allowPendingMfaEnrolment"]);

export function createAuthenticate({ service, csrf }) {
  return function authenticate(options = {}) {
    // A misspelt option must fail when the router is built, never quietly let a gate stand (or fall).
    if (options === null || typeof options !== "object" || Array.isArray(options)) throw new TypeError("authenticate: options must be an object");
    for (const [name, value] of Object.entries(options)) {
      if (!OPTIONS.has(name) || typeof value !== "boolean") {
        throw new TypeError(`authenticate: unknown option ${name}; the options are ${[...OPTIONS].join(", ")} (booleans)`);
      }
    }
    const { allowPendingPasswordChange = false, allowPendingMfaEnrolment = false } = options;
    return async (req, res, next) => {
      const tokens = readCookies(req).get(COOKIE.access) ?? [];
      if (tokens.length !== 1) throw problems.unauthorized(PROBLEM.AUTH_REQUIRED);
      const principal = await service.authenticate(tokens[0], {
        // Polling screens send this so they do not keep an idle session alive.
        passive: req.get("x-his-passive") === "1",
        requestId: res.locals.requestId,
      });
      if (!SAFE.has(req.method) && res.locals.csrfBinding !== csrf.bindingFor(principal.sessionId)) {
        throw csrfMismatch();
      }
      if (principal.mustChangePassword && !allowPendingPasswordChange) {
        throw new HttpProblem(403, PROBLEM.PASSWORD_CHANGE_REQUIRED, "Change your password to continue");
      }
      // Fails closed: only a principal that says it is enrolled passes when two-step login is required.
      if (principal.mfaRequired !== false && principal.mfaEnrolled !== true && !allowPendingMfaEnrolment) {
        throw new HttpProblem(403, PROBLEM.MFA_ENROLMENT_REQUIRED, "Set up two-step login to continue");
      }
      req.auth = principal;
      next();
    };
  };
}
