// Clinical roles and professional registrations as the admin API sees them
// (docs/decisions/0005-professional-registration.md, R9 to R11). A role is
// clinical when it names a required profession (role.required_profession);
// a grant of it needs, and keeps counting only with, a current verified
// registration of that profession on the login's staff record. HR enters
// and verifies registrations (the hr module); the admin API only reads them,
// and only the profession and the last valid day.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { currentProfessions, isCurrentRegistration, needsRegistrations } from "../authz/registrations.js";
import { HttpProblem } from "../http/problem.js";
import * as repo from "./logins.repo.js";

/** 409 registration_required { profession }: the role needs a current registration the staff record does not hold. */
export const registrationRequired = (profession) =>
  new HttpProblem(
    409,
    PROBLEM.REGISTRATION_REQUIRED,
    "This role needs a current verified professional registration; HR enters it on the staff record and a second person verifies it",
    { profession },
  );

/**
 * The current registrations (R5, on the hospital date of `now`) of the
 * login's staff record: [{ profession, validUntil }], by profession, the
 * latest last valid day first. [] for a login without a staff record.
 */
export async function currentRegistrationsOf(db, userId, now) {
  const today = hospitalDate(now);
  const rows = await repo.registrationsOfLogin(db, userId);
  return rows.filter((r) => isCurrentRegistration(r, today)).map((r) => ({ profession: r.profession, validUntil: r.validUntil }));
}

/**
 * For a page of logins: Map<userId, Set of professions held now> (R5, on
 * the hospital date of `now`), read in one query and only for the logins in
 * `logins` ([{ id, roles: [{ requiredProfession }] }]) holding a clinical
 * role; a login missing from the Map holds none.
 */
export async function professionsHeldByLogins(db, logins, now) {
  const ids = logins.filter((l) => needsRegistrations((l.roles ?? []).map((role) => ({ role })))).map((l) => l.id);
  const rows = await repo.registrationsOfLogins(db, ids);
  const today = hospitalDate(now);
  const byLogin = new Map();
  for (const r of rows) (byLogin.get(r.userId) ?? byLogin.set(r.userId, []).get(r.userId)).push(r);
  return new Map([...byLogin].map(([id, regs]) => [id, currentProfessions(regs, today)]));
}

/** The Set of professions the login's staff record holds a current registration of at `now`. */
export async function professionsHeldBy(db, userId, now) {
  return new Set((await currentRegistrationsOf(db, userId, now)).map((r) => r.profession));
}

/**
 * R9: throws 409 registration_required when `role` ({ requiredProfession })
 * needs a profession the login holds no current registration of at `now`.
 * The database's user_role_registration_guard (HIS10) is the backstop.
 */
export async function assertMayHoldRole(db, userId, role, now) {
  const needs = role.requiredProfession ?? null;
  if (needs === null) return;
  if (!(await professionsHeldBy(db, userId, now)).has(needs)) throw registrationRequired(needs);
}
