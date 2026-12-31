// Doctors' weekly sessions and the days they are not available (tables
// opd_schedule_session and opd_doctor_unavailable). The triggers (HIS26) and the
// session exclusion constraint are the backstop for every rule here. Times are
// read as "HH:MM", dates as YYYY-MM-DD text.
import { Prisma } from "@prisma/client";

const SESSION_COLUMNS = Prisma.sql`
  s.id::text AS id, s.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName",
  s.department_id::text AS "departmentId", d.name AS "departmentName", s.weekday::int AS weekday,
  to_char(s.start_time, 'HH24:MI') AS start, to_char(s.end_time, 'HH24:MI') AS "end",
  s.slot_minutes::int AS "slotMinutes", s.per_slot::int AS "perSlot",
  s.valid_from::text AS "validFrom", s.valid_to::text AS "validTo", s.version`;

const SESSION_FROM = Prisma.sql`
  FROM opd_schedule_session s
  JOIN staff st ON st.id = s.doctor_staff_id
  JOIN department d ON d.id = s.department_id`;

const UNAVAILABLE_COLUMNS = Prisma.sql`
  u.id::text AS id, u.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName", u.date::text AS date,
  to_char(u.from_time, 'HH24:MI') AS "from", to_char(u.to_time, 'HH24:MI') AS "to", u.reason, u.withdrawn_at AS "withdrawnAt", u.version`;

const ids = (list) => list.map((id) => Prisma.sql`${id}::uuid`);

/**
 * Sessions that are in force or future on or after `from` (validTo null or >= from), by doctor and weekday.
 * Filter by doctor ids, department, or both; without any filter, every session. `limit` caps the rows.
 */
export async function sessionsFrom(db, { from, doctorStaffIds = null, departmentId = null, limit = 2000 }) {
  if (doctorStaffIds !== null && doctorStaffIds.length === 0) return [];
  const doctors = doctorStaffIds === null ? Prisma.empty : Prisma.sql`AND s.doctor_staff_id IN (${Prisma.join(ids(doctorStaffIds))})`;
  const dept = departmentId === null ? Prisma.empty : Prisma.sql`AND s.department_id = ${departmentId}::uuid`;
  return db.$queryRaw`
    SELECT ${SESSION_COLUMNS} ${SESSION_FROM}
     WHERE (s.valid_to IS NULL OR s.valid_to >= ${from}::date) ${doctors} ${dept}
     ORDER BY st.full_name, s.doctor_staff_id, s.weekday, s.start_time, s.valid_from
     LIMIT ${limit}`;
}

/** Unavailability in force (not withdrawn) dated on or after `from`, by doctor and date; filters as sessionsFrom. */
export async function unavailableFrom(db, { from, doctorStaffIds = null, departmentId = null, limit = 2000 }) {
  if (doctorStaffIds !== null && doctorStaffIds.length === 0) return [];
  const doctors = doctorStaffIds === null ? Prisma.empty : Prisma.sql`AND u.doctor_staff_id IN (${Prisma.join(ids(doctorStaffIds))})`;
  const dept = departmentId === null ? Prisma.empty : Prisma.sql`AND st.department_id = ${departmentId}::uuid`;
  return db.$queryRaw`
    SELECT ${UNAVAILABLE_COLUMNS}
      FROM opd_doctor_unavailable u JOIN staff st ON st.id = u.doctor_staff_id
     WHERE u.withdrawn_at IS NULL AND u.date >= ${from}::date ${doctors} ${dept}
     ORDER BY u.date, st.full_name, u.from_time NULLS FIRST
     LIMIT ${limit}`;
}

/** One session, locked FOR UPDATE until the transaction ends, or null. */
export async function lockSession(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${SESSION_COLUMNS} ${SESSION_FROM} WHERE s.id = ${id}::uuid FOR UPDATE OF s`;
  return row ?? null;
}

/** One session (no lock), or null. */
export async function sessionById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${SESSION_COLUMNS} ${SESSION_FROM} WHERE s.id = ${id}::uuid`;
  return row ?? null;
}

/** Inserts a session; its id. The exclusion constraint refuses an overlap (23P01). */
export async function insertSession(tx, s) {
  const [row] = await tx.$queryRaw`
    INSERT INTO opd_schedule_session (doctor_staff_id, department_id, weekday, start_time, end_time, slot_minutes, per_slot, valid_from)
    VALUES (${s.doctorStaffId}::uuid, ${s.departmentId}::uuid, ${s.weekday}::smallint, ${s.start}::time, ${s.end}::time,
            ${s.slotMinutes}::smallint, ${s.perSlot}::smallint, ${s.validFrom}::date)
    RETURNING id::text AS id`;
  return row.id;
}

/** Ends a locked session on `lastDate`, from `version`; the rows changed. */
export async function endSession(tx, { id, version, lastDate }) {
  return tx.$executeRaw`
    UPDATE opd_schedule_session SET valid_to = ${lastDate}::date, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}`;
}

/** One unavailability, locked FOR UPDATE, or null. */
export async function lockUnavailable(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT ${UNAVAILABLE_COLUMNS} FROM opd_doctor_unavailable u JOIN staff st ON st.id = u.doctor_staff_id
     WHERE u.id = ${id}::uuid FOR UPDATE OF u`;
  return row ?? null;
}

/** One unavailability by id (no lock), or null. */
export async function unavailableById(db, id) {
  const [row] = await db.$queryRaw`
    SELECT ${UNAVAILABLE_COLUMNS} FROM opd_doctor_unavailable u JOIN staff st ON st.id = u.doctor_staff_id WHERE u.id = ${id}::uuid`;
  return row ?? null;
}

/** Inserts an unavailability (from and to null = the whole day); its id. */
export async function insertUnavailable(tx, u) {
  const [row] = await tx.$queryRaw`
    INSERT INTO opd_doctor_unavailable (doctor_staff_id, date, from_time, to_time, reason)
    VALUES (${u.doctorStaffId}::uuid, ${u.date}::date, ${u.from}::time, ${u.to}::time, ${u.reason})
    RETURNING id::text AS id`;
  return row.id;
}

/** Withdraws a locked unavailability, from `version`; the rows changed. */
export async function withdrawUnavailable(tx, { id, version }) {
  return tx.$executeRaw`
    UPDATE opd_doctor_unavailable SET withdrawn_at = now(), withdrawn_by_id = his_current_user_id(), version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}`;
}

/** The doctor's department, or null when there is no such staff member. */
export async function activeDepartmentExists(db, id) {
  const [row] = await db.$queryRaw`SELECT 1 AS ok FROM department WHERE id = ${id}::uuid AND active`;
  return Boolean(row);
}

/**
 * The BOOKED appointments of a doctor dated on or after `from`, for the impact and to-rebook computations:
 * [{ id, date, slotStart, sessionId }].
 */
export async function bookedOfDoctors(db, { doctorStaffIds, from, to = null, limit = 5000 }) {
  if (doctorStaffIds.length === 0) return [];
  const upTo = to === null ? Prisma.empty : Prisma.sql`AND a.date <= ${to}::date`;
  return db.$queryRaw`
    SELECT a.id::text AS id, a.doctor_staff_id::text AS "doctorStaffId", a.date::text AS date,
           to_char(a.slot_start, 'HH24:MI') AS "slotStart", a.session_id::text AS "sessionId"
      FROM opd_appointment a
     WHERE a.status = 'BOOKED' AND a.doctor_staff_id IN (${Prisma.join(ids(doctorStaffIds))}) AND a.date >= ${from}::date ${upTo}
     ORDER BY a.date, a.slot_start, a.id
     LIMIT ${limit}`;
}
