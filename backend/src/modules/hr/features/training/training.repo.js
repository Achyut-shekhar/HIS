// Training: courses, the mandatory list, sessions, attendees, completions and the due list (slice 31, Hospital HR 6). Every value is bound as a parameter. Instants come back as
// Dates (the service makes them ISO strings), dates as YYYY-MM-DD text. The due status is decided in SQL (hr_training_due_status, valid_until by hr_training_valid_until), which mirror
// shared/src/training-rules.js; training.test.js proves both agree. `today` is always passed in (the hospital date of the app clock), never read from the database.
import { Prisma } from "@prisma/client";
import { staffInScopeSql } from "./scope.js";

const LIKE_ESCAPE = /[\\%_]/g;
const likeStart = (q) => q.trim().replace(LIKE_ESCAPE, (c) => `\\${c}`);

// ---- Courses
const COURSE = Prisma.sql`c.id::text AS id, c.code, c.name, c.validity_months AS "validityMonths", c.active, c.version`;
export function listCourses(db, { includeInactive }) {
  return db.$queryRaw`SELECT ${COURSE} FROM hr_training_course c WHERE ${includeInactive ? Prisma.sql`TRUE` : Prisma.sql`c.active`} ORDER BY c.code`;
}
export async function findCourse(db, id) {
  const [row] = await db.$queryRaw`SELECT ${COURSE} FROM hr_training_course c WHERE c.id = ${id}::uuid`;
  return row ?? null;
}
export async function lockCourse(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${COURSE} FROM hr_training_course c WHERE c.id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}
export async function courseCodeTaken(db, code) {
  const [row] = await db.$queryRaw`SELECT 1 AS x FROM hr_training_course c WHERE c.code = ${code}`;
  return Boolean(row);
}
export async function insertCourse(tx, { code, name, validityMonths }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO hr_training_course (code, name, validity_months) VALUES (${code}, ${name}, ${validityMonths}::int) RETURNING id::text AS id`;
  return row.id;
}
/** A version-checked change; returns the number of rows changed (0 = stale). Only the given fields change. */
export function updateCourse(tx, id, version, { name, validityMonths, active }) {
  return tx.$executeRaw`
    UPDATE hr_training_course SET
      name = ${name === undefined ? Prisma.sql`name` : Prisma.sql`${name}`},
      validity_months = ${validityMonths === undefined ? Prisma.sql`validity_months` : Prisma.sql`${validityMonths}::int`},
      active = ${active === undefined ? Prisma.sql`active` : Prisma.sql`${active}::boolean`},
      version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int`;
}

// ---- The mandatory list
const REQUIREMENT = Prisma.sql`
  r.id::text AS id, c.id::text AS "courseId", c.code AS "courseCode", c.name AS "courseName", d.id::text AS "designationId", d.name AS "designationName", r.active`;
export function listRequirements(db) {
  return db.$queryRaw`
    SELECT ${REQUIREMENT} FROM hr_training_requirement r JOIN hr_training_course c ON c.id = r.course_id LEFT JOIN designation d ON d.id = r.designation_id
     ORDER BY c.code, d.name NULLS FIRST, r.id`;
}
export async function findRequirement(db, id) {
  const [row] = await db.$queryRaw`
    SELECT ${REQUIREMENT} FROM hr_training_requirement r JOIN hr_training_course c ON c.id = r.course_id LEFT JOIN designation d ON d.id = r.designation_id WHERE r.id = ${id}::uuid`;
  return row ?? null;
}
export async function lockRequirementPair(tx, courseId, designationId) {
  const [row] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.active FROM hr_training_requirement r
     WHERE r.course_id = ${courseId}::uuid AND r.designation_id IS NOT DISTINCT FROM ${designationId}::uuid FOR UPDATE`;
  return row ?? null;
}
export async function insertRequirement(tx, { courseId, designationId }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO hr_training_requirement (course_id, designation_id) VALUES (${courseId}::uuid, ${designationId}::uuid) RETURNING id::text AS id`;
  return row.id;
}
export function setRequirementActive(tx, id, active) {
  return tx.$executeRaw`UPDATE hr_training_requirement SET active = ${active}::boolean WHERE id = ${id}::uuid`;
}
export async function findDesignation(db, id) {
  const [row] = await db.$queryRaw`SELECT d.id::text AS id, d.name FROM designation d WHERE d.id = ${id}::uuid`;
  return row ?? null;
}

// ---- Sessions
const SESSION = Prisma.sql`
  x.id::text AS id, c.id::text AS "courseId", c.code AS "courseCode", c.name AS "courseName", x.starts_at AS "startsAt", x.ends_at AS "endsAt", x.place, x.trainer, x.capacity,
  x.status::text AS status, x.cancel_reason AS "cancelReason", x.version,
  (SELECT count(*)::int FROM hr_training_attendee a WHERE a.session_id = x.id AND a.removed_at IS NULL) AS booked`;
export function sessionsBetween(db, { from, to, courseId, status }) {
  return db.$queryRaw`
    SELECT ${SESSION} FROM hr_training_session x JOIN hr_training_course c ON c.id = x.course_id
     WHERE hospital_date(x.starts_at) BETWEEN ${from}::date AND ${to}::date
       AND (${courseId}::uuid IS NULL OR x.course_id = ${courseId}::uuid) AND (${status}::text IS NULL OR x.status::text = ${status}::text)
     ORDER BY x.starts_at, x.id LIMIT 500`;
}
export async function findSession(db, id) {
  const [row] = await db.$queryRaw`SELECT ${SESSION} FROM hr_training_session x JOIN hr_training_course c ON c.id = x.course_id WHERE x.id = ${id}::uuid`;
  return row ?? null;
}
/** The session row locked FOR UPDATE (the booking, the attendance, the cancel and the change take it first: they are counted one after the other). */
export async function lockSession(tx, id) {
  await tx.$queryRaw`SELECT x.id FROM hr_training_session x WHERE x.id = ${id}::uuid FOR UPDATE`;
  return findSession(tx, id);
}
export async function insertSession(tx, { courseId, startsAt, endsAt, place, trainer, capacity }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO hr_training_session (course_id, starts_at, ends_at, place, trainer, capacity)
    VALUES (${courseId}::uuid, ${startsAt}::timestamptz, ${endsAt}::timestamptz, ${place}, ${trainer}, ${capacity}::int) RETURNING id::text AS id`;
  return row.id;
}
export function updateSession(tx, id, version, { startsAt, endsAt, place, trainer, capacity }) {
  return tx.$executeRaw`
    UPDATE hr_training_session SET
      starts_at = ${startsAt === undefined ? Prisma.sql`starts_at` : Prisma.sql`${startsAt}::timestamptz`},
      ends_at = ${endsAt === undefined ? Prisma.sql`ends_at` : Prisma.sql`${endsAt}::timestamptz`},
      place = ${place === undefined ? Prisma.sql`place` : Prisma.sql`${place}`},
      trainer = ${trainer === undefined ? Prisma.sql`trainer` : Prisma.sql`${trainer}`},
      capacity = ${capacity === undefined ? Prisma.sql`capacity` : Prisma.sql`${capacity}::int`},
      version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int`;
}
export function setSessionHeld(tx, id) {
  return tx.$executeRaw`UPDATE hr_training_session SET status = 'HELD' WHERE id = ${id}::uuid AND status = 'SCHEDULED'`;
}
export function setSessionCancelled(tx, id, reason) {
  return tx.$executeRaw`
    UPDATE hr_training_session SET status = 'CANCELLED', cancel_reason = ${reason}, cancelled_by_id = his_current_user_id(), cancelled_at = now(), version = version + 1
     WHERE id = ${id}::uuid AND status = 'SCHEDULED'`;
}

// ---- Attendees
/**
 * The people on a session (not those taken off), each with their due status for the session's course on `today` (null when the course is not mandatory for them). `scope` narrows the
 * rows to the reader's reach; `notShown` is how many were left out.
 */
export function attendeesOf(db, sessionId, { scope, today }) {
  return db.$queryRaw`
    SELECT st.id::text AS id, st.full_name AS "fullName", st.employee_no AS "employeeNo", d.name AS designation, dp.name AS department,
           a.attendance::text AS attendance, a.result::text AS result, his_user_staff_name(a.marked_by_id) AS "markedByName", a.marked_at AS "markedAt",
           ${DUE_STATUS_OF_STAFF(today)} AS "dueStatus"
      FROM hr_training_attendee a
      JOIN hr_training_session x ON x.id = a.session_id
      JOIN staff st ON st.id = a.staff_id JOIN designation d ON d.id = st.designation_id LEFT JOIN department dp ON dp.id = st.department_id
     WHERE a.session_id = ${sessionId}::uuid AND a.removed_at IS NULL AND ${staffInScopeSql(scope)}
     ORDER BY st.full_name, st.id`;
}
/** The due status of staff alias `st` for the course of session alias `x`: null when the course is not mandatory for the person. */
const DUE_STATUS_OF_STAFF = (today) => Prisma.sql`(
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM hr_training_requirement q WHERE q.course_id = x.course_id AND q.active AND (q.designation_id IS NULL OR q.designation_id = st.designation_id)) THEN NULL
              ELSE hr_training_due_status(lk.completed_on IS NOT NULL, lk.valid_until, ${today}::date) END
    FROM (SELECT 1) one
    LEFT JOIN LATERAL (SELECT k.completed_on, k.valid_until FROM hr_training_completion k
                        WHERE k.staff_id = st.id AND k.course_id = x.course_id AND k.voided_at IS NULL ORDER BY k.completed_on DESC, k.created_at DESC LIMIT 1) lk ON true)`;
export async function attendeeCount(db, sessionId, scope) {
  const [row] = await db.$queryRaw`
    SELECT count(*)::int AS n FROM hr_training_attendee a JOIN staff st ON st.id = a.staff_id
     WHERE a.session_id = ${sessionId}::uuid AND a.removed_at IS NULL AND ${staffInScopeSql(scope)}`;
  return row.n;
}
/** The staff ids booked (not taken off) among `staffIds`. */
export async function bookedAmong(db, sessionId, staffIds) {
  const rows = await db.$queryRaw`
    SELECT a.staff_id::text AS id FROM hr_training_attendee a WHERE a.session_id = ${sessionId}::uuid AND a.removed_at IS NULL AND a.staff_id = ANY(${staffIds}::uuid[])`;
  return new Set(rows.map((r) => r.id));
}
export async function insertAttendee(tx, sessionId, staffId) {
  const [row] = await tx.$queryRaw`INSERT INTO hr_training_attendee (session_id, staff_id) VALUES (${sessionId}::uuid, ${staffId}::uuid) RETURNING id::text AS id`;
  return row.id;
}
export function removeAttendee(tx, sessionId, staffId) {
  return tx.$executeRaw`
    UPDATE hr_training_attendee SET removed_at = now(), removed_by_id = his_current_user_id()
     WHERE session_id = ${sessionId}::uuid AND staff_id = ${staffId}::uuid AND removed_at IS NULL`;
}
export function markAttendee(tx, sessionId, staffId, { attendance, result }) {
  return tx.$executeRaw`
    UPDATE hr_training_attendee SET attendance = ${attendance}::hr_training_attendance, result = ${result}::hr_training_result, marked_by_id = his_current_user_id(), marked_at = now()
     WHERE session_id = ${sessionId}::uuid AND staff_id = ${staffId}::uuid AND removed_at IS NULL`;
}
/** Whether the designation suggests a role that requires the NURSING profession (the nursing superintendent's scope). */
export async function designationIsNursing(db, designationId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM designation_role dr JOIN role r ON r.id = dr.role_id WHERE dr.designation_id = ${designationId}::uuid AND r.required_profession::text = 'NURSING') AS ok`;
  return row.ok === true;
}
export async function lookups(db, scope) {
  const nursing = Prisma.sql`EXISTS (SELECT 1 FROM designation_role dr JOIN role r ON r.id = dr.role_id WHERE dr.designation_id = d.id AND r.required_profession::text = 'NURSING')`;
  const designations = scope.all
    ? await db.$queryRaw`SELECT d.id::text AS id, d.name FROM designation d WHERE d.active ORDER BY d.name, d.id`
    : scope.nursing
      ? await db.$queryRaw`SELECT d.id::text AS id, d.name FROM designation d WHERE d.active AND ${nursing} ORDER BY d.name, d.id`
      : [];
  const departments = await db.$queryRaw`SELECT id::text AS id, name FROM department WHERE active ORDER BY name, id`;
  return { designations, departments };
}
export async function bookedStaffOf(db, sessionId) {
  const rows = await db.$queryRaw`SELECT a.staff_id::text AS id FROM hr_training_attendee a WHERE a.session_id = ${sessionId}::uuid AND a.removed_at IS NULL`;
  return new Set(rows.map((r) => r.id));
}

// ---- Completions
const COMPLETION = Prisma.sql`
  k.id::text AS id, c.id::text AS "courseId", c.code AS "courseCode", c.name AS "courseName", k.completed_on::text AS "completedOn", k.valid_until::text AS "validUntil",
  k.source::text AS source, k.session_id::text AS "sessionId", k.issuer, k.certificate_no AS "certificateNo", (k.voided_at IS NOT NULL) AS voided, k.void_reason AS "voidReason",
  k.staff_id::text AS "staffId"`;
export async function findCompletion(db, id) {
  const [row] = await db.$queryRaw`SELECT ${COMPLETION} FROM hr_training_completion k JOIN hr_training_course c ON c.id = k.course_id WHERE k.id = ${id}::uuid`;
  return row ?? null;
}
export function completionsOfStaff(db, staffId) {
  return db.$queryRaw`
    SELECT ${COMPLETION} FROM hr_training_completion k JOIN hr_training_course c ON c.id = k.course_id
     WHERE k.staff_id = ${staffId}::uuid ORDER BY k.completed_on DESC, k.created_at DESC, k.id LIMIT 200`;
}
export async function externalDuplicate(db, { staffId, courseId, completedOn }) {
  const [row] = await db.$queryRaw`
    SELECT 1 AS x FROM hr_training_completion k
     WHERE k.staff_id = ${staffId}::uuid AND k.course_id = ${courseId}::uuid AND k.completed_on = ${completedOn}::date AND k.source = 'EXTERNAL' AND k.voided_at IS NULL`;
  return Boolean(row);
}
export async function insertExternal(tx, { staffId, courseId, completedOn, issuer, certificateNo, validityMonths }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO hr_training_completion (staff_id, course_id, completed_on, valid_until, source, issuer, certificate_no)
    VALUES (${staffId}::uuid, ${courseId}::uuid, ${completedOn}::date, hr_training_valid_until(${completedOn}::date, ${validityMonths}::int), 'EXTERNAL', ${issuer}, ${certificateNo})
    RETURNING id::text AS id`;
  return row.id;
}
export function voidCompletion(tx, id, reason) {
  return tx.$executeRaw`
    UPDATE hr_training_completion SET voided_at = now(), voided_by_id = his_current_user_id(), void_reason = ${reason} WHERE id = ${id}::uuid AND voided_at IS NULL`;
}

// ---- Due
/** The mandatory courses of every staff member who works here (ACTIVE or NOTICE), each with the latest unvoided completion. One row per person and course. */
const MANDATORY = (today) => Prisma.sql`
  SELECT DISTINCT ON (st.id, c.id) st.id AS staff_id, st.full_name, st.employee_no, st.department_id, st.designation_id, c.id AS course_id, c.code AS course_code, c.name AS course_name,
         lk.completed_on, lk.valid_until, hr_training_due_status(lk.completed_on IS NOT NULL, lk.valid_until, ${today}::date) AS due_status
    FROM staff st
    JOIN hr_training_requirement q ON q.active AND (q.designation_id IS NULL OR q.designation_id = st.designation_id)
    JOIN hr_training_course c ON c.id = q.course_id AND c.active
    LEFT JOIN LATERAL (SELECT k.completed_on, k.valid_until FROM hr_training_completion k
                        WHERE k.staff_id = st.id AND k.course_id = c.id AND k.voided_at IS NULL ORDER BY k.completed_on DESC, k.created_at DESC LIMIT 1) lk ON true
   WHERE st.status IN ('ACTIVE', 'NOTICE')`;
/** A page of due rows (DUE, EXPIRING, EXPIRED) in the scope, by name then person then course code. `after` = { name, id, code }. */
export function dueRows(db, { scope, today, departmentId, designationId, courseId, status, after, limit }) {
  return db.$queryRaw`
    SELECT m.staff_id::text AS "staffId", m.full_name AS "fullName", m.employee_no AS "employeeNo", d.name AS designation, dp.name AS department, m.course_id::text AS "courseId",
           m.course_code AS "courseCode", m.course_name AS "courseName", m.due_status AS status, m.completed_on::text AS "completedOn", m.valid_until::text AS "validUntil",
           (m.valid_until - ${today}::date) AS "daysLeft"
      FROM (${MANDATORY(today)}) m
      JOIN staff st ON st.id = m.staff_id
      JOIN designation d ON d.id = m.designation_id LEFT JOIN department dp ON dp.id = m.department_id
     WHERE m.due_status <> 'CURRENT' AND ${staffInScopeSql(scope)}
       AND (${departmentId}::uuid IS NULL OR m.department_id = ${departmentId}::uuid)
       AND (${designationId}::uuid IS NULL OR m.designation_id = ${designationId}::uuid)
       AND (${courseId}::uuid IS NULL OR m.course_id = ${courseId}::uuid)
       AND (${status}::text IS NULL OR m.due_status = ${status}::text)
       AND (${after?.id ?? null}::uuid IS NULL OR (m.full_name, m.staff_id, m.course_code) > (${after?.name ?? null}::text, ${after?.id ?? null}::uuid, ${after?.code ?? null}::text))
     ORDER BY m.full_name, m.staff_id, m.course_code
     LIMIT ${limit}::int`;
}
/** One person's mandatory courses with their status (CURRENT included). */
export function dueOfStaff(db, staffId, today) {
  return db.$queryRaw`
    SELECT m.course_id::text AS "courseId", m.course_code AS "courseCode", m.course_name AS "courseName", m.due_status AS status, m.completed_on::text AS "completedOn",
           m.valid_until::text AS "validUntil", (m.valid_until - ${today}::date) AS "daysLeft"
      FROM (${MANDATORY(today)}) m WHERE m.staff_id = ${staffId}::uuid
     ORDER BY CASE m.due_status WHEN 'DUE' THEN 0 WHEN 'EXPIRED' THEN 1 WHEN 'EXPIRING' THEN 2 ELSE 3 END, m.course_code`;
}
/** The sessions a person is booked on or attended, newest first. */
export function sessionsOfStaff(db, staffId) {
  return db.$queryRaw`
    SELECT ${SESSION}, a.attendance::text AS attendance, a.result::text AS result
      FROM hr_training_attendee a JOIN hr_training_session x ON x.id = a.session_id JOIN hr_training_course c ON c.id = x.course_id
     WHERE a.staff_id = ${staffId}::uuid AND a.removed_at IS NULL ORDER BY x.starts_at DESC, x.id LIMIT 50`;
}

// ---- The staff picker
/** Staff who work here (ACTIVE or NOTICE) whose name starts a word of `q` or whose employee number starts with it, with their due status for `courseId` when given. At most 50. */
export function pickerRows(db, { scope, q, courseId, today }) {
  const like = `${likeStart(q)}%`;
  const wordLike = `% ${likeStart(q)}%`;
  return db.$queryRaw`
    SELECT st.id::text AS id, st.full_name AS "fullName", st.employee_no AS "employeeNo", d.name AS designation, dp.name AS department,
           CASE WHEN ${courseId}::uuid IS NULL THEN NULL
                WHEN NOT EXISTS (SELECT 1 FROM hr_training_requirement qq WHERE qq.course_id = ${courseId}::uuid AND qq.active AND (qq.designation_id IS NULL OR qq.designation_id = st.designation_id)) THEN NULL
                ELSE hr_training_due_status(lk.completed_on IS NOT NULL, lk.valid_until, ${today}::date) END AS "dueStatus"
      FROM staff st JOIN designation d ON d.id = st.designation_id LEFT JOIN department dp ON dp.id = st.department_id
      LEFT JOIN LATERAL (SELECT k.completed_on, k.valid_until FROM hr_training_completion k
                          WHERE k.staff_id = st.id AND k.course_id = ${courseId}::uuid AND k.voided_at IS NULL ORDER BY k.completed_on DESC, k.created_at DESC LIMIT 1) lk ON true
     WHERE st.status IN ('ACTIVE', 'NOTICE') AND ${staffInScopeSql(scope)}
       AND (st.full_name ILIKE ${like} OR st.full_name ILIKE ${wordLike} OR st.employee_no ILIKE ${like})
     ORDER BY st.full_name, st.id LIMIT 50`;
}
