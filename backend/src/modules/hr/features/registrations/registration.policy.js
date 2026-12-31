// Professional registrations (docs/decisions/0005-professional-registration.md)
// as pure rules: the names the feature shares, a registration's status as the
// API reports it (R5), the entry's date rules (R4), why a waiting request can
// no longer be approved, and the approval request's summary. No database here.
import { PROFESSION_WORDS, REGISTRATION_EXPIRY_WARNING_DAYS } from "@his/shared/contracts/hr";
import { addDays, isDateOnly } from "@his/shared/dates";
import { isCurrentRegistration, isPastLastValidDay } from "#platform/authz/registrations.js";
import { problems } from "#platform/http/problem.js";

/** The approval kind HR's verification goes through. */
export const REGISTRATION_KIND = "hr.professional_registration";
/**
 * The named lock entering, verifying and revoking registrations take (after
 * the idempotency key, before any row), so a second waiting request for one
 * person and profession cannot slip in beside the first.
 */
export const REGISTRATION_LOCK = "hr.registration";
/** The Idempotency-Key scope of POST /hr/staff/:id/registrations. */
export const CREATE_REGISTRATION_SCOPE = "hr.registration_create";
/** How long a registration write waits for a lock another change holds, before 503 try_again. */
export const REGISTRATION_LOCK_TIMEOUT = "3s";

/** What the request's status says while no verification happened (APPROVED always comes with one). */
const UNVERIFIED = new Set(["PENDING", "REJECTED", "WITHDRAWN"]);

function checkToday(today) {
  if (!isDateOnly(today)) throw new TypeError("today is the hospital date, YYYY-MM-DD");
}

/** Revoke reasons that come from the council: they revoke every verified registration of that profession (review fix 2). */
export const COUNCIL_REVOKE_REASONS = Object.freeze(["SUSPENDED_BY_COUNCIL", "REMOVED_FROM_REGISTER"]);

/**
 * R5: one of REGISTRATION_STATUSES for `row` ({ verifiedAt, revokedAt,
 * validUntil (YYYY-MM-DD or null), registeredName, staffName,
 * approvalStatus }) on `today`. A verified, unrevoked one that is not
 * current is EXPIRED past its last valid day, else NAME_CHANGED (the staff
 * member's name is no longer the one it was entered under).
 */
export function registrationStatus(row, today) {
  checkToday(today);
  if (row.revokedAt !== null) return "REVOKED";
  if (row.verifiedAt !== null) {
    if (isCurrentRegistration(row, today)) return "VERIFIED";
    return isPastLastValidDay(row, today) ? "EXPIRED" : "NAME_CHANGED";
  }
  // The approval and the verification are written in one transaction: an
  // APPROVED request (or none) on an unverified row is a broken guarantee.
  if (!UNVERIFIED.has(row.approvalStatus)) throw new Error("hr.professional_registration: an unverified registration without a waiting or closed request");
  return row.approvalStatus;
}

/** Whether a current registration (R5) runs out within REGISTRATION_EXPIRY_WARNING_DAYS of `today`. */
export function isExpiringSoon(row, today) {
  return isCurrentRegistration(row, today) && row.validUntil !== null && row.validUntil <= addDays(today, REGISTRATION_EXPIRY_WARNING_DAYS);
}

/**
 * R4, the rules a new registration needs today (no data read): a
 * registration date not after `today`, a last valid day not before it.
 * Throws 422 with every failing field.
 */
export function checkNewRegistration(body, today) {
  checkToday(today);
  const errors = [];
  if (body.registeredOn !== null && body.registeredOn > today) {
    errors.push({ field: "registeredOn", message: "The registration date cannot be in the future" });
  }
  if (body.validUntil !== null && body.validUntil < today) {
    errors.push({ field: "validUntil", message: "This registration has already run out; enter the renewed one" });
  }
  if (errors.length > 0) throw problems.validation(errors);
}

/**
 * Whether the staff member's name (`staffName`, now) is still the one the
 * registration was entered under (`registeredName`). Both are required.
 */
export function enteredUnderCurrentName({ registeredName, staffName }) {
  if (typeof registeredName !== "string" || typeof staffName !== "string") throw new TypeError("enteredUnderCurrentName needs both names");
  return registeredName === staffName;
}

/**
 * Why a waiting verification can no longer be approved on `today`, or null:
 * "staff_exited" (R12), then "staff_renamed" (the staff member's name is no
 * longer the one it was entered under, which is what the verifier checks
 * against the council's register), then "registration_expired" (its last
 * valid day has passed). The approvals screens show it as blockedBy.
 */
export function registrationBlockedBy({ staffStatus, validUntil, registeredName, staffName }, today) {
  checkToday(today);
  if (staffStatus === "EXITED") return "staff_exited";
  if (!enteredUnderCurrentName({ registeredName, staffName })) return "staff_renamed";
  if (validUntil !== null && validUntil < today) return "registration_expired";
  return null;
}

// The engine refuses a summary holding a run of 10 digits (a mobile number or
// a UHID could be one); an employee number may hold one.
const TEN_DIGITS = /[0-9]{10}/;

/**
 * The approval request's summary: the profession in words and the employee
 * number, never the registration number. "Medical (doctor) registration for
 * EMP-1003"; an employee number with a run of 10 digits is left out.
 */
export function registrationSummary({ profession, employeeNo }) {
  const words = PROFESSION_WORDS[profession];
  if (!words) throw new TypeError("registrationSummary: unknown profession");
  return TEN_DIGITS.test(employeeNo) ? `${words} registration for a staff member` : `${words} registration for ${employeeNo}`;
}
