// Staff records: reads and the HR edits. Every value is bound as a parameter
// by the tagged templates; there is no unsafe raw SQL here. A staff member's
// login is read only for HUMAN logins (D13), and only its id, username and
// status, never anything secret.
import { Prisma } from "@prisma/client";

/** LIKE's special characters (%, _ and the escape character \) escaped, so typed text matches only itself. */
export function escapeLike(text) {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const STAFF = Prisma.sql`
  s.id::text AS id, s.employee_no AS "employeeNo", s.full_name AS "fullName", s.status::text AS status,
  s.joined_on::text AS "joinedOn", s.last_working_date::text AS "lastWorkingDate", s.version,
  d.id::text AS "designationId", d.code AS "designationCode", d.name AS "designationName",
  dep.id::text AS "departmentId", dep.code AS "departmentCode", dep.name AS "departmentName",
  u.id::text AS "loginId", u.username AS "loginUsername", u.status::text AS "loginStatus"`;

const FROM = Prisma.sql`
  FROM staff s
  JOIN designation d ON d.id = s.designation_id
  LEFT JOIN department dep ON dep.id = s.department_id
  LEFT JOIN app_user u ON u.staff_id = s.id AND u.kind = 'HUMAN'`;

/**
 * One page of staff by employee number (byte order, the same for the
 * cursor), after `afterEmployeeNo` when given, at most `limit` rows: matching
 * `q` (an employee number prefix, as stored in upper case, or part of the
 * name, case ignored) and `status` when given.
 */
export function searchStaff(db, { q = null, status = null, afterEmployeeNo = null, limit }) {
  const like = q === null ? null : escapeLike(q);
  const text =
    like === null
      ? Prisma.empty
      : Prisma.sql`AND (s.employee_no LIKE upper(${like}) || '%' ESCAPE '\\' OR s.full_name ILIKE '%' || ${like} || '%' ESCAPE '\\')`;
  const byStatus = status === null ? Prisma.empty : Prisma.sql`AND s.status = ${status}::hr_staff_status`;
  const after = afterEmployeeNo === null ? Prisma.empty : Prisma.sql`AND s.employee_no COLLATE "C" > ${afterEmployeeNo}`;
  return db.$queryRaw`
    SELECT ${STAFF} ${FROM}
     WHERE true ${text} ${byStatus} ${after}
     ORDER BY s.employee_no COLLATE "C"
     LIMIT ${limit}::int`;
}

/** One staff row (as searchStaff), or null. */
export async function findStaff(db, id) {
  const [row] = await db.$queryRaw`SELECT ${STAFF} ${FROM} WHERE s.id = ${id}::uuid`;
  return row ?? null;
}

/**
 * Locks the staff row for an edit: { id, status, version, fullName,
 * designationId, departmentId, loginId (any kind: the self-edit check), or null.
 * The login is read after the lock is held, by its own statement, so a login
 * made by the transaction that held the lock is seen (a statement that
 * waited for a lock keeps the snapshot it started with).
 */
export async function lockStaff(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT s.id::text AS id, s.status::text AS status, s.version, s.full_name AS "fullName",
           s.designation_id::text AS "designationId", s.department_id::text AS "departmentId"
      FROM staff s WHERE s.id = ${id}::uuid FOR UPDATE`;
  if (!row) return null;
  const [login] = await tx.$queryRaw`SELECT u.id::text AS id FROM app_user u WHERE u.staff_id = ${id}::uuid`;
  return { ...row, loginId: login?.id ?? null };
}

/** The designation, or null: { id, active }. */
export function findDesignation(db, id) {
  return db.designation.findUnique({ where: { id }, select: { id: true, active: true } });
}

/** The department, or null: { id, active }. */
export function findDepartment(db, id) {
  return db.department.findUnique({ where: { id }, select: { id: true, active: true } });
}

export async function employeeNoTaken(db, employeeNo) {
  return (await db.staff.count({ where: { employeeNo } })) > 0;
}

export function insertStaff(tx, data) {
  return tx.staff.create({ data, select: { id: true } });
}

/** Writes `data` if the row is still at `version`, bumping it. Resolves to the number of rows changed (0 or 1). */
export async function updateStaff(tx, { id, version, data }) {
  const { count } = await tx.staff.updateMany({ where: { id, version }, data: { ...data, version: { increment: 1 } } });
  return count;
}
