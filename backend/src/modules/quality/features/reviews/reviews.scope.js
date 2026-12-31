// Who may see and write which review cases (slice 25, E1, E9, SE14). The medical superintendent and the quality team see and write every case; a head of
// department only its own department's (the department of its staff record), and a case of another department is a 404 for it. Permissions are read on the server
// from the role grants, never from the token: a holder of the head of department's discharge-advice permission who is not the superintendent is narrowed (a user who
// holds both roles is narrowed too, which is the safer side).
import { problems } from "#platform/http/problem.js";
import * as repo from "./reviews.repo.js";

export const REVIEW_READ = "quality.review.read";
export const REVIEW_WRITE = "quality.review.write";

const held = (caller, code) => caller.perms?.has(code) === true;
/** A head of department: holds the advice permission of a treating department and cannot approve a death void (the medical superintendent's). */
export const narrowsToDepartment = (caller) => held(caller, "inpatient.discharge.advise") && !held(caller, "inpatient.death.void.approve");

/**
 * The department the caller's reads and writes are limited to: undefined-free, `null` for every department, a uuid for a head of department, and the string "NONE"
 * for a head of department whose staff record has no department (it sees nothing).
 */
export async function departmentScope(db, caller) {
  if (!narrowsToDepartment(caller)) return null;
  return (await repo.departmentOfStaff(db, caller.staffId)) ?? "NONE";
}

/** The scope as the repo takes it: a department id or null; "NONE" becomes an id no row has. */
export const NO_DEPARTMENT = "00000000-0000-0000-0000-000000000000";
export const scopeId = (scope) => (scope === "NONE" ? NO_DEPARTMENT : scope);

export async function scopeOrThrow(db, caller, code) {
  if (!held(caller, code)) throw problems.forbidden();
  return scopeId(await departmentScope(db, caller));
}
