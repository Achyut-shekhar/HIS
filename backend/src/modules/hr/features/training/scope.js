// Who a reader or a manager of training, renewals and exits reaches (slice 31, E1). One definition for the whole slice: the services of training, renewals and exits use it.
// - HR (hr_manager, hr_executive) and the medical superintendent read everyone (HR manages everyone).
// - The nursing superintendent reaches nursing staff: staff whose designation suggests a role with required_profession NURSING.
// - A head of department reaches the staff of their OWN department (the department of the head's staff record); never to manage.
// The roles are read from LIVE hospital-wide grants in SQL (the same helpers the roster and the leave decider use), never from the token. A person outside the scope is a 404, as
// everywhere (a guessed id answers like an unknown one).
import { Prisma } from "@prisma/client";
import { problems } from "#platform/http/problem.js";

const WIDE_ROLES = ["hr_manager", "hr_executive", "medical_superintendent"];

/**
 * { all, nursing, departmentId } for `permission` (hr.training.read, hr.training.manage, hr.renewal.read, hr.exit.read ...): the caller's reach through the roles that hold it.
 * `all` is true for HR and the medical superintendent; `nursing` for the nursing superintendent (hospital-wide); `departmentId` for a head of department.
 */
export async function scopeOf(db, userId, permission) {
  const [row] = await db.$queryRaw`
    SELECT (hr_user_holds_role_wide(${userId}::uuid, ${WIDE_ROLES[0]}, ${permission}) OR hr_user_holds_role_wide(${userId}::uuid, ${WIDE_ROLES[1]}, ${permission})
            OR hr_user_holds_role_wide(${userId}::uuid, ${WIDE_ROLES[2]}, ${permission})) AS "all",
           hr_user_keeps_units(${userId}::uuid, ${permission}) AS nursing,
           hr_user_keeps_department(${userId}::uuid, ${permission})::text AS "departmentId"`;
  return { all: row.all === true, nursing: row.nursing === true, departmentId: row.departmentId ?? null };
}
export const scopeEmpty = (s) => !s.all && !s.nursing && s.departmentId === null;
/** The union of two scopes (the staff picker: a booker of training or a recorder of exits). */
export const unionScope = (a, b) => ({ all: a.all || b.all, nursing: a.nursing || b.nursing, departmentId: a.departmentId ?? b.departmentId });

/** 403 when the caller reaches nobody through the permission (the route already checked they hold it; this is for a role of a unit only). */
export function requireScope(scope) {
  if (scopeEmpty(scope)) throw problems.forbidden();
  return scope;
}

/** SQL fragment: whether staff alias `st` is inside the scope. */
export function staffInScopeSql(scope, alias = "st") {
  if (scope.all) return Prisma.sql`TRUE`;
  const st = Prisma.raw(alias);
  const dept = scope.departmentId === null ? Prisma.sql`FALSE` : Prisma.sql`${st}.department_id = ${scope.departmentId}::uuid`;
  const nurse = scope.nursing
    ? Prisma.sql`EXISTS (SELECT 1 FROM designation_role sdr JOIN role sr ON sr.id = sdr.role_id WHERE sdr.designation_id = ${st}.designation_id AND sr.required_profession::text = 'NURSING')`
    : Prisma.sql`FALSE`;
  return Prisma.sql`(${dept} OR ${nurse})`;
}

/** The staff record `id` when it is inside the scope, else null: { id, fullName, employeeNo, status, lastWorkingDate, designationId, departmentId, designation, department }. */
export async function staffInScope(db, scope, id) {
  const [row] = await db.$queryRaw`
    SELECT st.id::text AS id, st.full_name AS "fullName", st.employee_no AS "employeeNo", st.status::text AS status, st.last_working_date::text AS "lastWorkingDate",
           st.designation_id::text AS "designationId", st.department_id::text AS "departmentId", d.name AS designation, dp.name AS department
      FROM staff st JOIN designation d ON d.id = st.designation_id LEFT JOIN department dp ON dp.id = st.department_id
     WHERE st.id = ${id}::uuid AND ${staffInScopeSql(scope)}`;
  return row ?? null;
}
/** The same for many ids: the records inside the scope (an id outside it is simply missing from the answer). */
export function staffManyInScope(db, scope, ids) {
  return db.$queryRaw`
    SELECT st.id::text AS id, st.full_name AS "fullName", st.employee_no AS "employeeNo", st.status::text AS status, st.last_working_date::text AS "lastWorkingDate",
           st.designation_id::text AS "designationId", st.department_id::text AS "departmentId", d.name AS designation, dp.name AS department
      FROM staff st JOIN designation d ON d.id = st.designation_id LEFT JOIN department dp ON dp.id = st.department_id
     WHERE st.id = ANY(${ids}::uuid[]) AND ${staffInScopeSql(scope)}`;
}
export const staffRef = (r) => ({ id: r.id, fullName: r.fullName, employeeNo: r.employeeNo, designation: r.designation ?? null, department: r.department ?? null });
