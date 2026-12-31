// Staffing norms and rosters: reads and writes (slice 30, Hospital HR 3). Every value is bound as a parameter by the tagged templates. Dates come back as
// YYYY-MM-DD text and instants as Dates (the service makes them ISO strings). The database's own guards (HIS39, the double-booking exclusion constraint)
// are the backstop for everything written here; the service checks first.
import { Prisma } from "@prisma/client";

const NURSING = "NURSING";

// ---- Who the caller is (the SQL functions the guards use, so the service and the database cannot disagree)
/** Whether the user keeps every UNIT roster for the permission (the nursing superintendent). */
export async function keepsUnits(db, userId, permission) {
  const [row] = await db.$queryRaw`SELECT hr_user_keeps_units(${userId}::uuid, ${permission}) AS ok`;
  return row.ok === true;
}
/** The unit kinds a hospital-wide nurse role of the user reads (opd_nurse: OPD, emergency_nurse: EMERGENCY), from live grants with no unit. */
export async function nurseAllKinds(db, userId) {
  const rows = await db.$queryRaw`
    SELECT DISTINCT r.code AS code
      FROM public.user_role ur
      JOIN public.role r ON r.id = ur.role_id AND r.code IN ('opd_nurse', 'emergency_nurse')
      JOIN public.role_permission rp ON rp.role_id = r.id AND rp.permission = 'hr.roster.read'
     WHERE ur.user_id = ${userId}::uuid AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now()) AND ur.unit_id IS NULL`;
  return rows.map((x) => (x.code === "opd_nurse" ? "OPD" : "EMERGENCY"));
}
/** The department id whose rosters the user keeps for the permission (the head of department's own), or null. */
export async function keepsDepartment(db, userId, permission) {
  const [row] = await db.$queryRaw`SELECT hr_user_keeps_department(${userId}::uuid, ${permission})::text AS id`;
  return row.id ?? null;
}

// ---- Units, departments, beds
const UNIT = Prisma.sql`u.id::text AS id, u.code, u.name, u.kind::text AS kind, u.active, u.department_id::text AS "departmentId"`;
export async function findUnit(db, id) {
  const [row] = await db.$queryRaw`SELECT ${UNIT} FROM unit u WHERE u.id = ${id}::uuid AND u.kind::text IN ('WARD', 'ICU', 'EMERGENCY', 'OT', 'OPD')`;
  return row ?? null;
}
export async function findDepartment(db, id) {
  const [row] = await db.$queryRaw`SELECT d.id::text AS id, d.code, d.name, d.active FROM department d WHERE d.id = ${id}::uuid`;
  return row ?? null;
}
export async function activeBeds(db, unitId) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM bed b WHERE b.unit_id = ${unitId}::uuid AND b.active`;
  return row.n;
}
/** Active units that keep a nursing roster, with their active beds. */
export function rosterUnits(db) {
  return db.$queryRaw`
    SELECT ${UNIT}, (SELECT count(*)::int FROM bed b WHERE b.unit_id = u.id AND b.active) AS "activeBeds"
      FROM unit u WHERE u.active AND u.kind::text IN ('WARD', 'ICU', 'EMERGENCY', 'OT', 'OPD') ORDER BY u.name, u.id`;
}
export function activeDepartments(db) {
  return db.$queryRaw`SELECT d.id::text AS id, d.code, d.name FROM department d WHERE d.active ORDER BY d.name, d.id`;
}

// ---- Norms
/** Every norm row of a scope, OLDEST first (valid_from, then seq: normInForce's tie rule). */
export function normsOf(db, { unitId = null, departmentId = null }) {
  return db.$queryRaw`
    SELECT n.id::text AS id, n.shift::text AS shift, n.patients_per_staff AS "patientsPerStaff", n.minimum_staff AS "minimumStaff", n.valid_from::text AS "validFrom",
           his_user_staff_name(n.created_by_id) AS "setByName", n.created_at AS "setAt"
      FROM hr_staffing_norm n
     WHERE (${unitId}::uuid IS NOT NULL AND n.unit_id = ${unitId}::uuid) OR (${departmentId}::uuid IS NOT NULL AND n.department_id = ${departmentId}::uuid)
     ORDER BY n.valid_from, n.seq`;
}
/** The norms of many scopes at once (rosters of a page): rows carry unitId and departmentId. Oldest first. */
export function normsOfMany(db, { unitIds, departmentIds }) {
  return db.$queryRaw`
    SELECT n.unit_id::text AS "unitId", n.department_id::text AS "departmentId", n.shift::text AS shift, n.patients_per_staff AS "patientsPerStaff",
           n.minimum_staff AS "minimumStaff", n.valid_from::text AS "validFrom"
      FROM hr_staffing_norm n
     WHERE n.unit_id = ANY(${unitIds}::uuid[]) OR n.department_id = ANY(${departmentIds}::uuid[])
     ORDER BY n.valid_from, n.seq`;
}
export async function insertNorm(tx, { unitId, departmentId, shift, patientsPerStaff, minimumStaff, validFrom }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO hr_staffing_norm (unit_id, department_id, shift, patients_per_staff, minimum_staff, valid_from)
    VALUES (${unitId}::uuid, ${departmentId}::uuid, ${shift}::hr_roster_shift, ${patientsPerStaff}::int, ${minimumStaff}::int, ${validFrom}::date)
    RETURNING id::text AS id`;
  return row.id;
}
export async function findNorm(db, id) {
  const [row] = await db.$queryRaw`
    SELECT n.id::text AS id, n.shift::text AS shift, n.patients_per_staff AS "patientsPerStaff", n.minimum_staff AS "minimumStaff", n.valid_from::text AS "validFrom",
           his_user_staff_name(n.created_by_id) AS "setByName", n.created_at AS "setAt", n.unit_id::text AS "unitId", n.department_id::text AS "departmentId"
      FROM hr_staffing_norm n WHERE n.id = ${id}::uuid`;
  return row ?? null;
}

// ---- Rosters
const ROSTER = Prisma.sql`
  r.id::text AS id, r.unit_id::text AS "unitId", r.department_id::text AS "departmentId", r.week_start::text AS "weekStart", r.status::text AS status, r.version,
  r.published_at AS "publishedAt", his_user_staff_name(r.published_by_id) AS "publishedByName",
  u.code AS "unitCode", u.name AS "unitName", u.kind::text AS "unitKind", d.code AS "departmentCode", d.name AS "departmentName"`;
const ROSTER_FROM = Prisma.sql`FROM hr_roster r LEFT JOIN unit u ON u.id = r.unit_id LEFT JOIN department d ON d.id = r.department_id`;

export async function findRoster(db, id) {
  const [row] = await db.$queryRaw`SELECT ${ROSTER} ${ROSTER_FROM} WHERE r.id = ${id}::uuid`;
  return row ?? null;
}
/** The roster of a scope and week, or null. */
export async function findRosterOf(db, { unitId = null, departmentId = null, weekStart }) {
  const [row] = await db.$queryRaw`
    SELECT ${ROSTER} ${ROSTER_FROM}
     WHERE r.week_start = ${weekStart}::date AND ((${unitId}::uuid IS NOT NULL AND r.unit_id = ${unitId}::uuid) OR (${departmentId}::uuid IS NOT NULL AND r.department_id = ${departmentId}::uuid))`;
  return row ?? null;
}
/** Locks the roster row for a change: { id, status, version } or null. */
export async function lockRoster(tx, id) {
  const [row] = await tx.$queryRaw`SELECT r.id::text AS id, r.status::text AS status, r.version FROM hr_roster r WHERE r.id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}
export async function insertRoster(tx, { unitId, departmentId, weekStart }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO hr_roster (unit_id, department_id, week_start) VALUES (${unitId}::uuid, ${departmentId}::uuid, ${weekStart}::date) RETURNING id::text AS id`;
  return row.id;
}
/**
 * A page of rosters the caller may see, latest week first: `scope` is { all (every roster), unitKeeper (every unit roster), departmentId (a keeper's department roster),
 * publishedUnitIds (published rosters of these units), publishedKinds (published rosters of units of these kinds: a hospital-wide nurse's own kinds) }. After the cursor { weekStart, id }.
 */
export function listRosters(db, { scope, unitId, departmentId, from, to, status, after, limit }) {
  const afterSql = after === null ? Prisma.empty : Prisma.sql`AND (r.week_start, r.id) < (${after.weekStart}::date, ${after.id}::uuid)`;
  return db.$queryRaw`
    SELECT ${ROSTER}, (SELECT count(*)::int FROM hr_roster_entry e WHERE e.roster_id = r.id AND e.removed_at IS NULL) AS "entryCount"
      ${ROSTER_FROM}
     WHERE (${scope.all}::boolean
            OR (r.unit_id IS NOT NULL AND (${scope.unitKeeper}::boolean
                  OR (r.status = 'PUBLISHED' AND (r.unit_id = ANY(${scope.publishedUnitIds}::uuid[]) OR u.kind::text = ANY(${scope.publishedKinds}::text[])))))
            OR (r.department_id IS NOT NULL AND r.department_id = ${scope.departmentId}::uuid))
       AND (${unitId}::uuid IS NULL OR r.unit_id = ${unitId}::uuid)
       AND (${departmentId}::uuid IS NULL OR r.department_id = ${departmentId}::uuid)
       AND (${from}::date IS NULL OR r.week_start + 6 >= ${from}::date)
       AND (${to}::date IS NULL OR r.week_start <= ${to}::date)
       AND (${status}::text IS NULL OR r.status::text = ${status})
       ${afterSql}
     ORDER BY r.week_start DESC, r.id DESC
     LIMIT ${limit}::int`;
}
/** Entry counts per roster, date and shift (ON_DUTY, not removed) for many rosters: a page's coverage. */
/** `now` is the app clock: a person no longer rostered counts only for shifts that have not started. */
export function dutyCounts(db, rosterIds, now = () => new Date()) {
  const at = now();
  return db.$queryRaw`
    SELECT e.roster_id::text AS "rosterId", e.date::text AS date, e.shift::text AS shift, count(*)::int AS n
      FROM hr_roster_entry e
      JOIN hr_roster r ON r.id = e.roster_id
     WHERE e.roster_id = ANY(${rosterIds}::uuid[]) AND e.status = 'ON_DUTY' AND e.removed_at IS NULL
       AND (e.starts_at <= ${at}::timestamptz OR hr_not_rosterable(e.staff_id, e.date, r.unit_id, r.department_id) IS NULL)
     GROUP BY e.roster_id, e.date, e.shift`;
}
export function acksOfMany(db, rosterIds) {
  return db.$queryRaw`
    SELECT a.roster_id::text AS "rosterId", a.date::text AS date, a.shift::text AS shift, a.required, a.rostered, a.note, a.created_at AS "at",
           his_user_staff_name(a.created_by_id) AS "byName"
      FROM hr_roster_ack a WHERE a.roster_id = ANY(${rosterIds}::uuid[]) ORDER BY a.created_at, a.id`;
}

const entryColumns = (at) => Prisma.sql`
  e.id::text AS id, e.roster_id::text AS "rosterId", e.staff_id::text AS "staffId", e.date::text AS date, e.shift::text AS shift, e.starts_at AS "startsAt", e.ends_at AS "endsAt",
  e.status::text AS status, e.source::text AS source, e.note, e.leave_id::text AS "leaveId",
  s.full_name AS "fullName", s.employee_no AS "employeeNo", dg.name AS "designationName", s.status::text AS "staffStatus",
  CASE WHEN e.status = 'ON_DUTY' AND e.starts_at > ${at}::timestamptz THEN hr_not_rosterable(e.staff_id, e.date, er.unit_id, er.department_id) END AS "notRosterable"`;
const ENTRY_FROM = Prisma.sql`FROM hr_roster_entry e JOIN hr_roster er ON er.id = e.roster_id JOIN staff s ON s.id = e.staff_id JOIN designation dg ON dg.id = s.designation_id`;
/** The shifts of a roster that are on it (not taken off), by date, shift and name. */
export function entriesOf(db, rosterId, now = () => new Date()) {
  return db.$queryRaw`
    SELECT ${entryColumns(now())} ${ENTRY_FROM}
     WHERE e.roster_id = ${rosterId}::uuid AND e.removed_at IS NULL
     ORDER BY e.date, e.shift, s.full_name, e.id`;
}
/** Locks the given shifts of a roster and returns them (an id of another roster, or one already removed, is not returned). */
export function lockEntries(tx, rosterId, ids) {
  return tx.$queryRaw`
    SELECT e.id::text AS id, e.staff_id::text AS "staffId", e.date::text AS date, e.shift::text AS shift, e.status::text AS status
      FROM hr_roster_entry e
     WHERE e.roster_id = ${rosterId}::uuid AND e.removed_at IS NULL AND e.id = ANY(${ids}::uuid[]) ORDER BY e.id FOR UPDATE`;
}
export async function insertEntry(tx, { rosterId, staffId, date, shift, source }) {
  await tx.$executeRaw`
    INSERT INTO hr_roster_entry (roster_id, staff_id, date, shift, starts_at, ends_at, source)
    VALUES (${rosterId}::uuid, ${staffId}::uuid, ${date}::date, ${shift}::hr_roster_shift, hr_shift_starts_at(${date}::date, ${shift}::hr_roster_shift),
            hr_shift_ends_at(${date}::date, ${shift}::hr_roster_shift), ${source}::hr_roster_entry_source)`;
}
export function removeEntries(tx, ids) {
  return tx.$executeRaw`
    UPDATE hr_roster_entry SET removed_at = now(), removed_by_id = his_current_user_id() WHERE id = ANY(${ids}::uuid[]) AND removed_at IS NULL`;
}
export function insertAck(tx, { rosterId, date, shift, required, rostered, note }) {
  return tx.$executeRaw`
    INSERT INTO hr_roster_ack (roster_id, date, shift, required, rostered, note)
    VALUES (${rosterId}::uuid, ${date}::date, ${shift}::hr_roster_shift, ${required}::int, ${rostered}::int, ${note})`;
}
export function insertAmendment(tx, { rosterId, reason }) {
  return tx.$executeRaw`INSERT INTO hr_roster_amendment (roster_id, reason) VALUES (${rosterId}::uuid, ${reason})`;
}
export function publishRoster(tx, id) {
  return tx.$executeRaw`
    UPDATE hr_roster SET status = 'PUBLISHED', published_at = now(), published_by_id = his_current_user_id(), version = version + 1 WHERE id = ${id}::uuid AND status = 'DRAFT'`;
}

// ---- Who can be rostered
/** The reasons (NOT_ROSTERABLE_REASONS) per candidate entry, or null where the person may be rostered: [{ idx, reason }] for the refused. */
export function notRosterable(db, { staffIds, dates, unitId, departmentId }) {
  return db.$queryRaw`
    SELECT t.idx::int AS idx, hr_not_rosterable(t.staff_id, t.d, ${unitId}::uuid, ${departmentId}::uuid) AS reason
      FROM unnest(${staffIds}::uuid[], ${dates}::date[]) WITH ORDINALITY AS t(staff_id, d, idx)
     WHERE hr_not_rosterable(t.staff_id, t.d, ${unitId}::uuid, ${departmentId}::uuid) IS NOT NULL`;
}
/** The candidates for a roster: rosterable staff of its scope on the roster's last day (a nursing designation for a unit, the department), by name, at most 500. */
export function candidates(db, { unitId, departmentId, weekStart }) {
  return db.$queryRaw`
    SELECT s.id::text AS id, s.full_name AS "fullName", s.employee_no AS "employeeNo", dg.name AS designation
      FROM staff s JOIN designation dg ON dg.id = s.designation_id
     WHERE s.status IN ('ACTIVE', 'NOTICE') AND (s.last_working_date IS NULL OR s.last_working_date >= ${weekStart}::date)
       AND ((${unitId}::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM designation_role dr JOIN role ro ON ro.id = dr.role_id
                                                      WHERE dr.designation_id = s.designation_id AND ro.required_profession::text = ${NURSING}))
            OR (${unitId}::uuid IS NULL AND s.department_id = ${departmentId}::uuid))
     ORDER BY s.full_name, s.id LIMIT 500`;
}
/** Of the given (staff, start, end) triples, the indexes (1-based) where the person already has an ON_DUTY shift overlapping, in any roster. */
export function overlapping(db, { staffIds, starts, ends }) {
  return db.$queryRaw`
    SELECT t.idx::int AS idx
      FROM unnest(${staffIds}::uuid[], ${starts}::timestamptz[], ${ends}::timestamptz[]) WITH ORDINALITY AS t(staff_id, s, e, idx)
     WHERE EXISTS (SELECT 1 FROM hr_roster_entry x
                    WHERE x.staff_id = t.staff_id AND x.status = 'ON_DUTY' AND x.removed_at IS NULL
                      AND tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(t.s, t.e, '[)'))`;
}

// ---- Warnings
/** The ON_DUTY shifts of people across ALL rosters from a day before the week to its end (a NIGHT shift spills over midnight): for rest and hours warnings. */
export function dutyAround(db, { staffIds, from, to }) {
  return db.$queryRaw`
    SELECT e.staff_id::text AS "staffId", e.date::text AS date, e.shift::text AS shift, e.status::text AS status
      FROM hr_roster_entry e
     WHERE e.staff_id = ANY(${staffIds}::uuid[]) AND e.status = 'ON_DUTY' AND e.removed_at IS NULL AND e.date BETWEEN ${from}::date AND ${to}::date`;
}
/** The professions each designation suggests a clinical role for (a role that needs a registration): [{ designationId, profession }]. */
export function designationProfessions(db, staffIds) {
  return db.$queryRaw`
    SELECT DISTINCT s.id::text AS "staffId", ro.required_profession::text AS profession
      FROM staff s JOIN designation_role dr ON dr.designation_id = s.designation_id JOIN role ro ON ro.id = dr.role_id
     WHERE s.id = ANY(${staffIds}::uuid[]) AND ro.required_profession IS NOT NULL`;
}
export function registrationsOf(db, staffIds) {
  return db.$queryRaw`
    SELECT pr.staff_id::text AS "staffId", pr.profession::text AS profession, pr.verified_at AS "verifiedAt", pr.revoked_at AS "revokedAt",
           pr.valid_until::text AS "validUntil", pr.registered_name AS "registeredName", s.full_name AS "staffName"
      FROM professional_registration pr JOIN staff s ON s.id = pr.staff_id WHERE pr.staff_id = ANY(${staffIds}::uuid[])`;
}

// ---- My shifts
export function shiftsOfStaff(db, { staffId, from, to }) {
  return db.$queryRaw`
    SELECT e.id::text AS "entryId", e.roster_id::text AS "rosterId", coalesce(u.name, d.name) AS "scopeName", e.date::text AS date, e.shift::text AS shift,
           e.starts_at AS "startsAt", e.ends_at AS "endsAt", e.status::text AS status, e.source::text AS source
      FROM hr_roster_entry e JOIN hr_roster r ON r.id = e.roster_id LEFT JOIN unit u ON u.id = r.unit_id LEFT JOIN department d ON d.id = r.department_id
     WHERE e.staff_id = ${staffId}::uuid AND e.removed_at IS NULL AND r.status = 'PUBLISHED' AND e.date BETWEEN ${from}::date AND ${to}::date
     ORDER BY e.starts_at, e.id`;
}
export async function staffRefOf(db, staffId) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id, s.full_name AS "fullName", s.employee_no AS "employeeNo", dg.name AS designation
      FROM staff s JOIN designation dg ON dg.id = s.designation_id WHERE s.id = ${staffId}::uuid`;
  return row ?? null;
}
