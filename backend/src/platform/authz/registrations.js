// Professional registrations and clinical roles (docs/decisions/
// 0005-professional-registration.md, R5 and R10), as pure rules: no
// database here. A role is clinical when it names a required profession
// (role.required_profession); a grant of it counts only while the staff
// member has a current registration of that profession. The grant row is
// kept: it counts again once a renewed registration is verified.
//
// A registration is bound to the name it was entered under (the council's
// register lists the number under a name, and that is what the verifier
// checked): it counts only while the staff member's name is still that one.
//
// "Current" is written once more in SQL, for the database's own checks
// (his_staff_has_current_registration, migrations professional_registration
// and registration_name_bound); test/registration-db.test.js compares the two
// on the same rows.
import { isDateOnly } from "@his/shared/dates";

function checkToday(today) {
  if (!isDateOnly(today)) throw new TypeError("today is the hospital date, YYYY-MM-DD");
}

/**
 * R5: whether `registration` ({ verifiedAt, revokedAt, validUntil,
 * registeredName, staffName }) counts on `today` (the hospital date,
 * YYYY-MM-DD): verified, not revoked, its last valid day (YYYY-MM-DD) is
 * today or later, or none is recorded, and it was entered under the name the
 * staff member has now (`registeredName`, the name it was entered under;
 * `staffName`, the staff record's full name at the time of the check, both
 * required). Valid on its last valid day, not the day after.
 */
export function isCurrentRegistration(registration, today) {
  checkToday(today);
  if (!registration || typeof registration !== "object") throw new TypeError("isCurrentRegistration needs a registration");
  const { verifiedAt, revokedAt, validUntil, registeredName, staffName } = registration;
  if (validUntil !== null && !isDateOnly(validUntil)) throw new TypeError("validUntil is YYYY-MM-DD or null");
  if (typeof registeredName !== "string" || typeof staffName !== "string") {
    throw new TypeError("isCurrentRegistration needs the name the registration was entered under and the staff member's name now");
  }
  return (
    verifiedAt !== null &&
    verifiedAt !== undefined &&
    (revokedAt === null || revokedAt === undefined) &&
    (validUntil === null || validUntil >= today) &&
    registeredName === staffName
  );
}

/** Whether `registration` ({ validUntil }) is past its last valid day on `today` (none recorded: never). */
export function isPastLastValidDay(registration, today) {
  checkToday(today);
  return registration.validUntil !== null && registration.validUntil !== undefined && registration.validUntil < today;
}

/** The professions `registrations` hold a current registration of on `today`: a Set of codes. */
export function currentProfessions(registrations, today) {
  checkToday(today);
  return new Set(registrations.filter((r) => isCurrentRegistration(r, today)).map((r) => r.profession));
}

/** Whether any of `grants` ({ role: { requiredProfession } }) is of a clinical role: only then must registrations be read. */
export function needsRegistrations(grants) {
  return grants.some((g) => (g.role?.requiredProfession ?? null) !== null);
}

/**
 * R10: the grants that count on `today`. A grant of a role with a required
 * profession is dropped unless `registrations` (the staff member's; [] for a
 * login without a staff record) hold a current one of that profession.
 * Every other grant is kept as it is.
 */
export function grantsInEffect(grants, registrations, today) {
  const held = currentProfessions(registrations, today);
  return grants.filter((g) => {
    const needs = g.role?.requiredProfession ?? null;
    return needs === null || held.has(needs);
  });
}

/**
 * Whether a grant of a role needing `requiredProfession` would count now:
 * "registration" when it would not (the admin screens show it as not in
 * effect), else null.
 */
export function notInEffect(requiredProfession, professionsHeld) {
  return requiredProfession !== null && requiredProfession !== undefined && !professionsHeld.has(requiredProfession) ? "registration" : null;
}
