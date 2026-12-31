// What the administration screens say, in plain words: statuses, reasons,
// security event kinds and the API's refusals. A code without words here is
// never shown raw.
import { PROFESSION_WORDS } from "@his/shared/contracts/hr";
import { daysBetween, isDateOnly } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../shared/errors.js";
import { formatDay } from "../../shared/when.js";
import { notConfirmed } from "../platform/auth/index.js";

export const STAFF_STATUS_WORDS = Object.freeze({ ACTIVE: "Active", NOTICE: "On notice", SUSPENDED: "Suspended", EXITED: "Left the hospital" });
export const LOGIN_STATUS_WORDS = Object.freeze({ ACTIVE: "Active", LOCKED: "Locked", DISABLED: "Disabled" });
export const DISABLE_REASON_WORDS = Object.freeze({
  LEFT_HOSPITAL: "Left the hospital",
  LONG_LEAVE: "On long leave",
  SECURITY_CONCERN: "Security concern",
  OTHER: "Other reason",
});

export const staffStatusWords = (s) => STAFF_STATUS_WORDS[s] ?? "Unknown";
export const loginStatusWords = (s) => LOGIN_STATUS_WORDS[s] ?? "Unknown";

/** Security event kinds (GET /admin/users/:id events) in plain words. */
export const EVENT_WORDS = Object.freeze({
  login_success: "Logged in",
  login_second_step: "Password accepted; asked for the two-step code",
  login_failed: "Wrong password at login",
  login_blocked: "Login refused: too many failed attempts",
  login_refused: "Login refused: the login is not active",
  login_locked: "Locked after too many failed attempts",
  user_locked: "Locked after too many failed attempts",
  session_after_password_change: "Logged in again after changing the password",
  logout: "Logged out",
  logout_all: "Logged out on every computer",
  refresh_reuse: "Session ended: it was used from somewhere else",
  refresh_duplicate_cookie: "Session check failed",
  password_changed: "Changed their password",
  password_change_failed: "Wrong current password when changing it",
  password_change_blocked: "Password change refused: too many failed attempts",
  password_reset: "Password reset",
  password_reset_by_admin: "Password reset by IT",
  login_created: "Login created",
  user_disabled: "Login disabled",
  user_enabled: "Login enabled again",
  user_unlocked: "Login unlocked",
  sessions_ended_by_admin: "Sessions ended by IT",
  role_granted: "Role given",
  role_revoked: "Role removed",
  mfa_reset_by_admin: "Two-step login reset by IT",
  mfa_failed: "Wrong two-step code",
  mfa_enrolled: "Two-step login set up",
  recovery_code_used: "Logged in with a recovery code",
  recovery_codes_regenerated: "New recovery codes made",
  reauth_ok: "Confirmed their password for a sensitive action",
  reauth_failed: "Wrong password or code when confirming an action",
  privileged_grant_by_command: "Role given by a command on the server",
});

export const eventWords = (kind) => EVENT_WORDS[kind] ?? "Other security event";

const REFUSAL_WORDS = Object.freeze({
  [PROBLEM.SELF_CHANGE_FORBIDDEN]: "You cannot change your own login or roles here. Ask another IT administrator.",
  [PROBLEM.LAST_ADMIN]: "Not done: this is the last active IT administrator for the whole hospital. Give another login that role first.",
  [PROBLEM.STAFF_HAS_LOGIN]: "This staff member already has a login.",
  [PROBLEM.STAFF_NOT_ACTIVE]: "A login can be created only for staff who are active or on notice.",
  [PROBLEM.GRANT_EXISTS]: "This login already has that role there.",
  [PROBLEM.SEPARATION_OF_DUTIES]:
    "Not done: one login may not both keep staff records (HR) and give out logins or roles (IT). Revoke the other role first, or use another login.",
  [PROBLEM.NOT_A_STAFF_LOGIN]: "This is not a staff login; it cannot be managed here.",
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "It is no longer there. Reload the page.",
});

/** The words for a failed write: a refusal in plain words, "not done" after a cancelled password check, else the server's own words. */
export function refusalText(err) {
  if (!err) return null;
  if (notConfirmed(err)) return "Not done: your password was not confirmed.";
  return REFUSAL_WORDS[err.code] ?? describeError(err).message;
}

/**
 * refusalText for a write that may be sent for approval (a grant, a password
 * or two-step reset): there a 409 conflict means the same request is already
 * waiting for another IT administrator.
 */
export function approvalRefusalText(err) {
  if (err?.code === PROBLEM.CONFLICT) return "Not sent: the same request is already waiting for approval by another IT administrator.";
  return refusalText(err);
}

// ---- Privileged changes that need a second IT administrator (spec section 10).

/** What a waiting request asks for (LoginDetail pendingRequests[].action), as a short label. */
export const PENDING_ACTION_WORDS = Object.freeze({
  GRANT_ROLE: "Give a role",
  RESET_PASSWORD: "Reset the password",
  RESET_TWO_STEP: "Reset two-step login",
});
export const pendingActionWords = (action) => PENDING_ACTION_WORDS[action] ?? "Change access";

/** A login as people read it: "Full Name (username)", or the username alone. */
export function loginName(target) {
  if (!target) return "a login";
  const name = target.staff?.fullName ?? target.displayName;
  return name && target.username && name !== target.username ? `${name} (${target.username})` : (target.username ?? name ?? "a login");
}

/**
 * One sentence for a platform.privileged_access request: "<requester> asks
 * to give <role> to <target>", "... to reset the password of <target>", "...
 * to reset two-step login of <target>". `requester` is the fallback name when
 * the detail has none. Never a code: an unknown action reads as a change of access.
 */
export function privilegedAskWords(detail, requester = null) {
  const who = detail?.requestedBy?.displayName ?? requester ?? "Someone";
  const target = loginName(detail?.target);
  switch (detail?.action) {
    case "GRANT_ROLE": {
      const where = detail.unit?.name ? ` in ${detail.unit.name}` : "";
      return `${who} asks to give ${detail.role?.name ?? "a role"}${where} to ${target}.`;
    }
    case "RESET_PASSWORD":
      return `${who} asks to reset the password of ${target}.`;
    case "RESET_TWO_STEP":
      return `${who} asks to reset two-step login of ${target}.`;
    default:
      return `${who} asks to change the access of ${target}.`;
  }
}

// ---- Professional registrations (spec phase-0-professional-registration.md).

/** A profession in words ("Medical (doctor)"); never the code. */
export const professionWords = (p) => PROFESSION_WORDS[p] ?? "Professional";

/** A registration's status (REGISTRATION_STATUSES) in words. */
export const REGISTRATION_STATUS_WORDS = Object.freeze({
  PENDING: "Waiting for verification",
  VERIFIED: "Verified",
  EXPIRED: "Expired",
  NAME_CHANGED: "Name changed",
  REVOKED: "Revoked",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
});
export const registrationStatusWords = (s) => REGISTRATION_STATUS_WORDS[s] ?? "Unknown";

/** Why HR revoked a registration (REGISTRATION_REVOKE_REASONS) in words. */
export const REVOKE_REASON_WORDS = Object.freeze({
  ENTERED_IN_ERROR: "Entered in error",
  SUSPENDED_BY_COUNCIL: "Suspended by the council",
  REMOVED_FROM_REGISTER: "Removed from the register",
  OTHER: "Other reason",
});
export const revokeReasonWords = (r) => REVOKE_REASON_WORDS[r] ?? "Other reason";

/** "Expires in 12 days" for a registration whose last valid day is `validUntil`, seen on hospital date `today`. */
export function expiresInWords(validUntil, today) {
  if (!isDateOnly(validUntil) || !isDateOnly(today)) return "Expires soon";
  const days = daysBetween(today, validUntil);
  if (days <= 0) return "Expires after today";
  return `Expires in ${days} day${days === 1 ? "" : "s"}`;
}

/** What IT reads about a role that needs a registration the staff member has no current one of. */
export const needsRegistrationWords = (profession) => `Needs a verified ${professionWords(profession)} registration`;
export const REGISTRATION_HOW = "HR enters the registration on the staff record and a second person verifies it.";

/** "Verified Medical (doctor) registration, valid until 31 Dec 2027" (or "no last valid day recorded"). */
export function verifiedRegistrationWords({ profession, validUntil }) {
  const until = isDateOnly(validUntil) ? `valid until ${formatDay(validUntil)}` : "no last valid day recorded";
  return `Verified ${professionWords(profession)} registration, ${until}`;
}

/** The badge of a clinical grant that does not count now (Grant.notInEffect "registration"). */
export const notInEffectWords = (profession) =>
  profession ? `Not in effect: no current ${professionWords(profession)} registration` : "Not in effect: no current professional registration";

/**
 * The words for a refused registration write (add, or revoke when `revoke`):
 * your own staff record, a staff member who has left, a registration that was
 * never verified, else as refusalText. A conflict naming a waiting request is
 * said by the screen, with its link.
 */
export function registrationRefusalText(err, { revoke = false } = {}) {
  if (!err) return null;
  if (err.code === PROBLEM.SELF_CHANGE_FORBIDDEN) return "Nobody adds or revokes a registration on their own staff record. Ask someone else in HR.";
  if (err.code === PROBLEM.CONFLICT) {
    return revoke
      ? "Not done: this registration was never verified. Withdraw or reject its request instead."
      : "Not sent: this staff member has left the hospital, so no new registration can be entered.";
  }
  return refusalText(err);
}

/** The words for a 409 registration_required (the grant dialog, an approval): which registration, and how it is made. */
export const registrationRequiredText = (profession) => `${needsRegistrationWords(profession)}. ${REGISTRATION_HOW}`;

/** blockedBy of an hr.professional_registration request, in words. */
export const REGISTRATION_BLOCKED_WORDS = Object.freeze({
  staff_exited: "This staff member has left the hospital.",
  staff_renamed: "The staff member's name was changed after this registration was entered.",
  registration_expired: "The last valid day of this registration has passed.",
});

/** A refused decision on an hr.professional_registration request, in words (the approvals screen's outcomeWords). */
export const REGISTRATION_OUTCOME_WORDS = Object.freeze({
  [PROBLEM.SELF_CHANGE_FORBIDDEN]: () => ({ message: "You cannot approve or reject a request about your own registration.", offerReject: false }),
  [PROBLEM.REGISTRATION_EXPIRED]: (problem) => ({
    message: `The last valid day of this registration (${formatDay(problem.validUntil) || "a date that has passed"}) has passed, so it cannot be verified. Reject it; HR enters the renewed registration.`,
    offerReject: true,
  }),
  // 409 conflict { reason }: the staff member left (staff_exited), or was renamed after the registration was entered (staff_renamed).
  [PROBLEM.CONFLICT]: (problem) =>
    problem?.reason === "staff_renamed"
      ? {
          message:
            "The staff member's name was changed after this registration was entered, so it cannot be verified. Reject it; HR enters it again under the current name.",
          offerReject: true,
        }
      : { message: "This staff member has left the hospital, so the registration cannot be verified. Reject it with a note.", offerReject: true },
});

/** A refused decision on a platform.privileged_access request that only the registration rule explains. */
export const PRIVILEGED_OUTCOME_WORDS = Object.freeze({
  [PROBLEM.REGISTRATION_REQUIRED]: (problem) => ({
    message: `This role needs a verified ${professionWords(problem.profession)} registration, and the person has no current one. Reject this request. ${REGISTRATION_HOW}`,
    offerReject: true,
  }),
});
