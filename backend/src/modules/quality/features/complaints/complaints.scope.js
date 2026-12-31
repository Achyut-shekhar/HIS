// Who may see which complaints (slice 35, E1 and E5), in ONE place: the read, the search, the counts, the reports and the alert's open path (the alert opens /quality/complaints/<id>, which is the read)
// all use it. quality.complaint.read (hospital-wide) sees every complaint; quality.complaint.handle (a head of department, hospital-wide grant) sees the complaints of the department of its own staff record;
// nobody else sees any, and a complaint outside the scope is a 404 (never a 403). quality.complaint.manage alone sees none: the manager is the quality team, who hold read as well.
import { problems } from "#platform/http/problem.js";
import { Prisma } from "@prisma/client";

export const READ = "quality.complaint.read";
export const MANAGE = "quality.complaint.manage";
export const HANDLE = "quality.complaint.handle";
export const RECORD = "quality.complaint.record";
export const FEEDBACK_READ = "quality.feedback.read";

/** An id no row has: a head whose staff record has no department sees nothing. */
export const NO_DEPARTMENT = "00000000-0000-0000-0000-000000000000";

const heldAll = (caller, code) => caller.perms?.get(code)?.all === true;
export const isManager = (caller) => heldAll(caller, MANAGE);
export const canRecord = (caller) => caller.perms?.has(RECORD) === true;

/** The department of a staff record, or null. */
export async function departmentOfStaff(db, staffId) {
  if (!staffId) return null;
  const [r] = await db.$queryRaw`SELECT department_id::text AS id FROM staff WHERE id = ${staffId}::uuid`;
  return r?.id ?? null;
}

/**
 * The complaint scope of the caller: { all, own, handles, none }. `all`: reads every complaint. `own`: the department id a head handles (NO_DEPARTMENT for a head with no department), else null.
 * `none`: reads nothing. A login that holds both (a head who is also in the quality team) reads everything and still handles its own department.
 */
export async function scopeOf(db, caller) {
  const all = heldAll(caller, READ);
  const handles = heldAll(caller, HANDLE);
  const own = handles ? ((await departmentOfStaff(db, caller.staffId ?? null)) ?? NO_DEPARTMENT) : null;
  return { all, own, handles, none: !all && !handles };
}

/** Whether a complaint of `departmentId` is inside the scope. */
export const sees = (scope, departmentId) => scope.all || (scope.own !== null && scope.own === departmentId);
/** Whether the caller is a head of that department (handles it): may reply and close. */
export const isHeadOf = (scope, departmentId) => scope.own !== null && scope.own === departmentId;

/** The SQL condition of the scope over a department column (the same rule as `sees`, for every list, count and report). */
export function scopeSql(scope, column) {
  const col = Prisma.raw(column);
  if (scope.all) return Prisma.sql`TRUE`;
  if (scope.own !== null) return Prisma.sql`${col} = ${scope.own}::uuid`;
  return Prisma.sql`FALSE`;
}

/** 404 unless the scope reads something. */
export function requireReader(scope) {
  if (scope.none) throw problems.notFound();
}

/**
 * The scope of the reports (scores, comments, complaint times) and their lookups: quality.feedback.read hospital-wide sees all departments; a head (quality.complaint.handle) only the
 * own department. { all, own, none }.
 */
export async function reportScopeOf(db, caller) {
  const all = heldAll(caller, FEEDBACK_READ);
  const handles = heldAll(caller, HANDLE);
  const own = !all && handles ? ((await departmentOfStaff(db, caller.staffId ?? null)) ?? NO_DEPARTMENT) : null;
  return { all, own, handles, none: !all && !handles };
}
