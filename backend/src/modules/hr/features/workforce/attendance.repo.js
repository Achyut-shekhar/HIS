// Attendance: punches, punch-file imports and the attendance of rostered shifts (slice 30, Hospital HR 4). Every value is bound as a parameter. Instants come back as Dates
// (the service makes them ISO strings), dates as YYYY-MM-DD text. The SQL here mirrors the shared rules in shared/src/attendance-rules.js (the punch window of WF8 and the
// status of WF6 and WF7); test/workforce-attendance-db.test.js and attendance.test.js prove both agree.
import { Prisma } from "@prisma/client";
import { PUNCH_WINDOW_AFTER_MINUTES, PUNCH_WINDOW_BEFORE_MINUTES } from "@his/shared/attendance-rules";

const BEFORE = Prisma.raw(`interval '${PUNCH_WINDOW_BEFORE_MINUTES} minutes'`);
const AFTER = Prisma.raw(`interval '${PUNCH_WINDOW_AFTER_MINUTES} minutes'`);

// ---- Staff
/** Staff by upper-cased employee number: Map of NUMBER -> { id, lastWorkingDate }. Two staff with one number (never, by the unique index) leave the first. */
export async function staffByEmployeeNumbers(db, numbers) {
  if (numbers.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT s.id::text AS id, upper(s.employee_no) AS "employeeNo", s.last_working_date::text AS "lastWorkingDate"
      FROM staff s WHERE upper(s.employee_no) = ANY(${numbers}::text[]) ORDER BY s.id`;
  const out = new Map();
  for (const r of rows) if (!out.has(r.employeeNo)) out.set(r.employeeNo, r);
  return out;
}
export async function findStaff(db, id) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id, s.full_name AS "fullName", s.last_working_date::text AS "lastWorkingDate"
      FROM staff s WHERE s.id = ${id}::uuid`;
  return row ?? null;
}

// ---- Imports
/**
 * One statement writes the import row and its punches: the punches that are new (a file punch is unique on staff, instant and device, so a punch already there is skipped,
 * also a repeat inside the file) and the import's counts from what was really added. `rows` are { staffId, at, deviceCode }. Returns { added, alreadyThere }.
 */
export async function insertImport(tx, { id, fileName, rows, refused, refusedRows }) {
  const staffIds = rows.map((r) => r.staffId);
  const at = rows.map((r) => r.at);
  const devices = rows.map((r) => r.deviceCode);
  const [row] = await tx.$queryRaw`
    WITH ins AS (
      INSERT INTO hr_attendance_punch (staff_id, punched_at, source, device_code, import_id)
      SELECT t.staff_id, t.punched_at, 'DEVICE_FILE'::hr_punch_source, t.device_code, ${id}::uuid
        FROM unnest(${staffIds}::uuid[], ${at}::timestamptz[], ${devices}::text[]) AS t(staff_id, punched_at, device_code)
      ON CONFLICT (staff_id, punched_at, device_code) WHERE source = 'DEVICE_FILE' DO NOTHING
      RETURNING 1
    ), n AS (SELECT count(*)::int AS added FROM ins),
    imp AS (
      INSERT INTO hr_attendance_import (id, file_name, added, already_there, refused, refused_rows)
      SELECT ${id}::uuid, ${fileName}, n.added, ${rows.length}::int - n.added, ${refused}::int, ${JSON.stringify(refusedRows)}::jsonb FROM n
      RETURNING added, already_there
    )
    SELECT added, already_there AS "alreadyThere" FROM imp`;
  return row;
}
const IMPORT = Prisma.sql`
  i.id::text AS id, i.file_name AS "fileName", i.added, i.already_there AS "alreadyThere", i.refused, i.refused_rows AS "refusedRows",
  his_user_staff_name(i.created_by_id) AS "byName", i.created_at AS at`;
export async function findImport(db, id) {
  const [row] = await db.$queryRaw`SELECT ${IMPORT} FROM hr_attendance_import i WHERE i.id = ${id}::uuid`;
  return row ?? null;
}
export function recentImports(db, limit) {
  return db.$queryRaw`SELECT ${IMPORT} FROM hr_attendance_import i ORDER BY i.created_at DESC, i.id DESC LIMIT ${limit}::int`;
}

// ---- Manual punches
export async function insertManualPunch(tx, { staffId, punchedAt, reason, userId }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO hr_attendance_punch (staff_id, punched_at, source, reason, recorded_by_id)
    VALUES (${staffId}::uuid, ${punchedAt}::timestamptz, 'MANUAL'::hr_punch_source, ${reason}, ${userId}::uuid)
    RETURNING id::text AS id`;
  return row.id;
}
export async function findPunch(db, id) {
  const [row] = await db.$queryRaw`
    SELECT p.id::text AS id, p.staff_id::text AS "staffId", p.punched_at AS "punchedAt", p.source::text AS source, p.reason,
           his_user_staff_name(p.recorded_by_id) AS "recordedByName"
      FROM hr_attendance_punch p WHERE p.id = ${id}::uuid`;
  return row ?? null;
}
/**
 * Whether the person is ON_DUTY on a roster the caller keeps (a unit roster for the nursing superintendent, the head's own department's) in a shift whose punch window holds
 * the instant: a keeper marks only people they roster.
 */
export async function onKeptRoster(db, { staffId, at, unitKeeper, departmentId }) {
  const [row] = await db.$queryRaw`
    SELECT EXISTS (
      SELECT 1 FROM hr_roster_entry e JOIN hr_roster r ON r.id = e.roster_id
       WHERE e.staff_id = ${staffId}::uuid AND e.status = 'ON_DUTY' AND e.removed_at IS NULL
         AND ${at}::timestamptz >= e.starts_at - ${BEFORE} AND ${at}::timestamptz <= e.ends_at + ${AFTER}
         AND ((${unitKeeper}::boolean AND r.unit_id IS NOT NULL) OR (${departmentId}::uuid IS NOT NULL AND r.department_id = ${departmentId}::uuid))) AS ok`;
  return row.ok === true;
}

// ---- Attendance of rostered shifts
/**
 * The ON_DUTY and ON_LEAVE shifts of PUBLISHED rosters (a shift taken off is gone), newest first, with each shift's matched punches: a punch belongs to the EARLIEST ON_DUTY shift
 * of the person (any PUBLISHED roster: a draft shows on no screen and takes nothing) whose punch window holds it, which is exactly matchPunches' "each shift takes every punch no earlier shift has taken".
 * Scope: `scope` = { all, allUnits, departmentId, unitIds } narrows what the caller may read; unitId, departmentId and shift narrow further. `filter` is ALL, ABSENT or LATE,
 * decided by hr_attendance_status (the SQL twin of attendanceOf). Keyset order on (starts_at, id): `after` = { startsAt, id }. Rows carry first, last and count of the matched punches.
 */
export function attendanceRows(db, { scope, unitId = null, departmentId = null, shift = null, from, to, filter = "ALL", after = null, limit, now }) {
  return db.$queryRaw`
    SELECT * FROM (
      SELECT e.id::text AS "entryId", r.id::text AS "rosterId", e.date::text AS date, e.shift::text AS shift, e.starts_at AS "startsAt", e.ends_at AS "endsAt",
             e.status::text AS "entryStatus", e.staff_id::text AS "staffId", s.full_name AS "fullName", s.employee_no AS "employeeNo", d.name AS "designationName",
             r.unit_id::text AS "unitId", r.department_id::text AS "departmentId", coalesce(u.name, dep.name) AS "scopeName",
             m.first_at AS "firstAt", m.last_at AS "lastAt", coalesce(m.n, 0) AS n, coalesce(m.by_hand, false) AS "byHand",
             hr_attendance_status(e.status, e.starts_at, m.first_at, ${now}::timestamptz) AS "attStatus"
        FROM hr_roster_entry e
        JOIN hr_roster r ON r.id = e.roster_id AND r.status = 'PUBLISHED'
        JOIN staff s ON s.id = e.staff_id
        LEFT JOIN designation d ON d.id = s.designation_id
        LEFT JOIN unit u ON u.id = r.unit_id
        LEFT JOIN department dep ON dep.id = r.department_id
        LEFT JOIN LATERAL (
          SELECT min(p.punched_at) AS first_at, max(p.punched_at) AS last_at, count(*)::int AS n, bool_or(p.source = 'MANUAL') AS by_hand
            FROM hr_attendance_punch p
           WHERE e.status = 'ON_DUTY' AND p.staff_id = e.staff_id
             AND p.punched_at >= e.starts_at - ${BEFORE} AND p.punched_at <= e.ends_at + ${AFTER}
             AND NOT EXISTS (
               SELECT 1 FROM hr_roster_entry e2 JOIN hr_roster r2 ON r2.id = e2.roster_id AND r2.status = 'PUBLISHED'
                WHERE e2.staff_id = e.staff_id AND e2.status = 'ON_DUTY' AND e2.removed_at IS NULL
                  AND (e2.starts_at, e2.id) < (e.starts_at, e.id)
                  AND p.punched_at >= e2.starts_at - ${BEFORE} AND p.punched_at <= e2.ends_at + ${AFTER})
        ) m ON true
       WHERE e.removed_at IS NULL AND e.date BETWEEN ${from}::date AND ${to}::date
         AND (${scope.all}::boolean
              OR (r.unit_id IS NOT NULL AND (${scope.allUnits}::boolean OR r.unit_id = ANY(${scope.unitIds}::uuid[])))
              OR (r.department_id IS NOT NULL AND r.department_id = ${scope.departmentId}::uuid))
         AND (${unitId}::uuid IS NULL OR r.unit_id = ${unitId}::uuid)
         AND (${departmentId}::uuid IS NULL OR r.department_id = ${departmentId}::uuid)
         AND (${shift}::text IS NULL OR e.shift::text = ${shift}::text)
    ) t
    WHERE (${filter}::text = 'ALL' OR t."attStatus" = ${filter}::text)
      AND (${after?.startsAt ?? null}::timestamptz IS NULL OR (t."startsAt", t."entryId"::uuid) < (${after?.startsAt ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    ORDER BY t."startsAt" DESC, t."entryId" DESC
    LIMIT ${limit}::int`;
}

// ---- The Staff this shift card
/** The published roster of a unit for a week, if any. */
export async function publishedRosterOfUnit(db, { unitId, weekStart }) {
  const [row] = await db.$queryRaw`SELECT r.id::text AS id FROM hr_roster r WHERE r.unit_id = ${unitId}::uuid AND r.week_start = ${weekStart}::date AND r.status = 'PUBLISHED'`;
  return row ?? null;
}
export async function requiredFor(db, { unitId, shift, date }) {
  const [row] = await db.$queryRaw`SELECT hr_required_staff(${unitId}::uuid, NULL::uuid, ${shift}::hr_roster_shift, ${date}::date) AS n`;
  return row.n ?? null;
}
