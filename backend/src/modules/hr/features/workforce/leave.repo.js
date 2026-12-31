// Leave: reads and writes (slice 30, Hospital HR 5). Every value is bound as a parameter by the tagged templates. Dates come back as YYYY-MM-DD text and instants as
// Dates. A leave's REASON and cancel reason are selected here but the service blanks them for everyone but the person, HR and the decider (WF16): they never leave this
// module's services for another reader, and they are in no roster, card or attendance query (those do not select them).
import { Prisma } from "@prisma/client";

const NURSING = "NURSING";

// ---- People
/** A staff member's facts for a leave: { id, status, fullName, employeeNo, designation, departmentId } or null. */
export async function staffFacts(db, staffId) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id, s.status::text AS status, s.full_name AS "fullName", s.employee_no AS "employeeNo", dg.name AS designation, s.department_id::text AS "departmentId"
      FROM staff s JOIN designation dg ON dg.id = s.designation_id WHERE s.id = ${staffId}::uuid`;
  return row ?? null;
}

// ---- Writing
/** The id of a WAITING or APPROVED leave of the person overlapping from..to, or null. */
export async function overlappingLeave(db, { staffId, from, to }) {
  const [row] = await db.$queryRaw`
    SELECT l.id::text AS id FROM hr_leave l
     WHERE l.staff_id = ${staffId}::uuid AND l.status IN ('WAITING', 'APPROVED') AND l.from_date <= ${to}::date AND l.to_date >= ${from}::date LIMIT 1`;
  return row?.id ?? null;
}
export async function insertLeave(tx, { staffId, type, from, to, reason }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO hr_leave (staff_id, type, from_date, to_date, reason)
    VALUES (${staffId}::uuid, ${type}::hr_leave_type, ${from}::date, ${to}::date, ${reason})
    RETURNING id::text AS id`;
  return row.id;
}
export function insertCover(tx, { leaveId, entryId, coverStaffId }) {
  return tx.$executeRaw`INSERT INTO hr_leave_cover (leave_id, entry_id, cover_staff_id) VALUES (${leaveId}::uuid, ${entryId}::uuid, ${coverStaffId}::uuid)`;
}
/** Locks a leave row: its columns (no reason) or null. */
export async function lockLeave(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT l.id::text AS id, l.staff_id::text AS "staffId", l.type::text AS type, l.from_date::text AS "fromDate", l.to_date::text AS "toDate", l.status::text AS status
      FROM hr_leave l WHERE l.id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}
/** Records the decision (APPROVED or REJECTED) as the acting user; the guard checks the decider. */
export function setDecided(tx, id, status) {
  return tx.$executeRaw`
    UPDATE hr_leave SET status = ${status}::hr_leave_status, decided_by_id = his_current_user_id(), decided_at = now() WHERE id = ${id}::uuid AND status = 'WAITING'`;
}
export function setWithdrawn(tx, id) {
  return tx.$executeRaw`UPDATE hr_leave SET status = 'WITHDRAWN' WHERE id = ${id}::uuid AND status = 'WAITING'`;
}
export function setCancelled(tx, id, reason) {
  return tx.$executeRaw`
    UPDATE hr_leave SET status = 'CANCELLED', cancel_reason = ${reason}, cancelled_by_id = his_current_user_id(), cancelled_at = now() WHERE id = ${id}::uuid AND status = 'APPROVED'`;
}
/** The covers named on a leave: [{ entryId, coverStaffId }]. */
export function coversOf(db, leaveId) {
  return db.$queryRaw`SELECT c.entry_id::text AS "entryId", c.cover_staff_id::text AS "coverStaffId" FROM hr_leave_cover c WHERE c.leave_id = ${leaveId}::uuid ORDER BY c.entry_id`;
}
/** Locks the person's ON_DUTY shifts (not taken off) from..to on every roster, draft and published. */
export function lockDutyShifts(tx, { staffId, from, to }) {
  return tx.$queryRaw`
    SELECT e.id::text AS id, e.roster_id::text AS "rosterId", e.date::text AS date, e.shift::text AS shift, e.starts_at AS "startsAt", e.ends_at AS "endsAt"
      FROM hr_roster_entry e
     WHERE e.staff_id = ${staffId}::uuid AND e.status = 'ON_DUTY' AND e.removed_at IS NULL AND e.date BETWEEN ${from}::date AND ${to}::date
     ORDER BY e.starts_at, e.id FOR UPDATE`;
}
export function markOnLeave(tx, ids, leaveId) {
  return tx.$executeRaw`UPDATE hr_roster_entry SET status = 'ON_LEAVE', leave_id = ${leaveId}::uuid WHERE id = ANY(${ids}::uuid[]) AND status = 'ON_DUTY'`;
}
export function insertCoverEntry(tx, { rosterId, staffId, date, shift, leaveId }) {
  return tx.$executeRaw`
    INSERT INTO hr_roster_entry (roster_id, staff_id, date, shift, starts_at, ends_at, source, leave_id)
    VALUES (${rosterId}::uuid, ${staffId}::uuid, ${date}::date, ${shift}::hr_roster_shift, hr_shift_starts_at(${date}::date, ${shift}::hr_roster_shift),
            hr_shift_ends_at(${date}::date, ${shift}::hr_roster_shift), 'COVER', ${leaveId}::uuid)`;
}

// ---- Shifts and covers
/** The person's ON_DUTY shifts from..to (draft and published rosters), with the roster they are on: the shifts a leave touches. */
export function dutyShifts(db, { staffId, from, to }) {
  return db.$queryRaw`
    SELECT e.id::text AS "entryId", e.roster_id::text AS "rosterId", coalesce(u.name, d.name) AS "scopeName", e.date::text AS date, e.shift::text AS shift,
           e.starts_at AS "startsAt", e.ends_at AS "endsAt", (r.status = 'PUBLISHED') AS published, r.unit_id::text AS "unitId", r.department_id::text AS "departmentId"
      FROM hr_roster_entry e JOIN hr_roster r ON r.id = e.roster_id LEFT JOIN unit u ON u.id = r.unit_id LEFT JOIN department d ON d.id = r.department_id
     WHERE e.staff_id = ${staffId}::uuid AND e.status = 'ON_DUTY' AND e.removed_at IS NULL AND e.date BETWEEN ${from}::date AND ${to}::date
     ORDER BY e.starts_at, e.id`;
}
/**
 * Of the (cover, entry) pairs, those that cannot be covered now: [{ idx, entryId, reason }], reason NOT_ROSTERABLE:<code> (hr_not_rosterable on that shift's date for that
 * roster's scope: not active, past the last working day, not of the scope, on leave) or DOUBLE_BOOKED (an ON_DUTY shift of theirs overlaps, on any roster).
 */
export function uncoverable(db, { coverIds, entryIds }) {
  return db.$queryRaw`
    SELECT t.idx::int AS idx, oe.id::text AS "entryId",
           coalesce(hr_not_rosterable(t.cover, oe.date, ro.unit_id, ro.department_id), 'DOUBLE_BOOKED') AS reason
      FROM unnest(${coverIds}::uuid[], ${entryIds}::uuid[]) WITH ORDINALITY AS t(cover, entry, idx)
      JOIN hr_roster_entry oe ON oe.id = t.entry
      JOIN hr_roster ro ON ro.id = oe.roster_id
     WHERE hr_not_rosterable(t.cover, oe.date, ro.unit_id, ro.department_id) IS NOT NULL
        OR EXISTS (SELECT 1 FROM hr_roster_entry x
                    WHERE x.staff_id = t.cover AND x.status = 'ON_DUTY' AND x.removed_at IS NULL
                      AND tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(oe.starts_at, oe.ends_at, '[)'))
        -- a shift of theirs on that very roster, date and shift that is not removed, ON_LEAVE from a cancelled leave included (the one-shift-each index would refuse a cover)
        OR EXISTS (SELECT 1 FROM hr_roster_entry y
                    WHERE y.roster_id = oe.roster_id AND y.staff_id = t.cover AND y.date = oe.date AND y.shift = oe.shift AND y.removed_at IS NULL)`;
}
/** The people each shift could be covered by (the same roster could take them, free, not on leave): up to 50 per shift, by name. */
export function coverCandidates(db, { entryIds }) {
  return db.$queryRaw`
    SELECT e.id::text AS "entryId", c.id::text AS id, c.full_name AS "fullName", c.employee_no AS "employeeNo", cd.name AS designation
      FROM hr_roster_entry e
      JOIN hr_roster r ON r.id = e.roster_id
      JOIN LATERAL (
        SELECT s.id, s.full_name, s.employee_no, s.designation_id
          FROM staff s
         WHERE s.id <> e.staff_id AND s.status IN ('ACTIVE', 'NOTICE')
           AND ((r.unit_id IS NOT NULL AND EXISTS (SELECT 1 FROM designation_role dr JOIN role ro ON ro.id = dr.role_id
                                                    WHERE dr.designation_id = s.designation_id AND ro.required_profession::text = ${NURSING}))
                OR (r.unit_id IS NULL AND s.department_id = r.department_id))
           AND hr_not_rosterable(s.id, e.date, r.unit_id, r.department_id) IS NULL
           AND NOT EXISTS (SELECT 1 FROM hr_roster_entry x
                            WHERE x.staff_id = s.id AND x.status = 'ON_DUTY' AND x.removed_at IS NULL
                              AND tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(e.starts_at, e.ends_at, '[)'))
           AND NOT EXISTS (SELECT 1 FROM hr_roster_entry y
                            WHERE y.roster_id = e.roster_id AND y.staff_id = s.id AND y.date = e.date AND y.shift = e.shift AND y.removed_at IS NULL)
         ORDER BY s.full_name, s.id LIMIT 50) c ON true
      JOIN designation cd ON cd.id = c.designation_id
     WHERE e.id = ANY(${entryIds}::uuid[])
     ORDER BY e.starts_at, e.id, c.full_name, c.id`;
}

// ---- Reading leave (with what the viewer may see)
const LEAVE = (viewer, keeper) => Prisma.sql`
  l.id::text AS id, l.staff_id::text AS "staffId", s.full_name AS "fullName", s.employee_no AS "employeeNo", dg.name AS designation,
  l.type::text AS type, l.from_date::text AS "fromDate", l.to_date::text AS "toDate", l.status::text AS status, l.reason, l.cancel_reason AS "cancelReason",
  coalesce(his_user_staff_name(l.created_by_id), (SELECT au.display_name FROM app_user au WHERE au.id = l.created_by_id), '') AS "requestedByName",
  (l.created_by_id = ${viewer.userId}::uuid) AS "requestedByYou",
  ar.id::text AS "approvalRequestId",
  his_user_staff_name(l.decided_by_id) AS "decidedByName", l.decided_at AS "decidedAt", l.created_at AS "createdAt",
  (l.staff_id IS NOT DISTINCT FROM his_user_staff_id(${viewer.userId}::uuid)) AS "isOwn",
  hr_user_holds_permission(${viewer.userId}::uuid, 'hr.leave.record') AS "isHr",
  hr_user_decides_leave(${viewer.userId}::uuid, l.staff_id) AS "decides",
  EXISTS (SELECT 1 FROM hr_roster_entry ke JOIN hr_roster kr ON kr.id = ke.roster_id
           WHERE ke.leave_id = l.id AND ke.source <> 'COVER' AND ke.removed_at IS NULL
             AND ((${keeper.unitKeeper}::boolean AND kr.unit_id IS NOT NULL) OR (kr.department_id IS NOT NULL AND kr.department_id = ${keeper.departmentId}::uuid))) AS "keepsShift"`;
const LEAVE_FROM = Prisma.sql`
  FROM hr_leave l JOIN staff s ON s.id = l.staff_id JOIN designation dg ON dg.id = s.designation_id
  LEFT JOIN approval_request ar ON ar.kind = 'hr.leave' AND ar.subject_id = l.id`;

/** One leave with the viewer's flags (isOwn, isHr, decides, keepsShift), or null. `keeper` is { unitKeeper, departmentId }. */
export async function findLeave(db, id, viewer, keeper = { unitKeeper: false, departmentId: null }) {
  const [row] = await db.$queryRaw`SELECT ${LEAVE(viewer, keeper)} ${LEAVE_FROM} WHERE l.id = ${id}::uuid`;
  return row ?? null;
}
/** The person's own leave, newest first (at most 100). */
export function leaveOfStaff(db, staffId, viewer) {
  return db.$queryRaw`
    SELECT ${LEAVE(viewer, { unitKeeper: false, departmentId: null })} ${LEAVE_FROM}
     WHERE l.staff_id = ${staffId}::uuid ORDER BY l.created_at DESC, l.id DESC LIMIT 100`;
}
/**
 * A page of leave the viewer may list, newest first. `scope` is { isHr, canDecide (holds hr.leave.approve hospital-wide), unitKeeper, departmentId }: HR sees all; a decider the
 * people they decide for; a roster keeper the people on their rosters (a shift of the person inside the leave's dates on a roster they keep). After the cursor { at, id }.
 */
export function searchLeave(db, { viewer, scope, status, staffId, from, to, after, limit }) {
  const afterSql = after === null ? Prisma.empty : Prisma.sql`AND (l.created_at, l.id) < (${after.at}::timestamptz, ${after.id}::uuid)`;
  return db.$queryRaw`
    SELECT ${LEAVE(viewer, scope)}, to_char(l.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt"
      ${LEAVE_FROM}
     WHERE (${scope.isHr}::boolean
            OR (${scope.canDecide}::boolean AND hr_user_decides_leave(${viewer.userId}::uuid, l.staff_id))
            OR EXISTS (SELECT 1 FROM hr_roster_entry se JOIN hr_roster sr ON sr.id = se.roster_id
                        WHERE se.staff_id = l.staff_id AND se.removed_at IS NULL AND se.date BETWEEN l.from_date AND l.to_date
                          AND ((${scope.unitKeeper}::boolean AND sr.unit_id IS NOT NULL) OR (sr.department_id IS NOT NULL AND sr.department_id = ${scope.departmentId}::uuid))))
       AND (${status}::text IS NULL OR l.status::text = ${status})
       AND (${staffId}::uuid IS NULL OR l.staff_id = ${staffId}::uuid)
       AND (${from}::date IS NULL OR l.to_date >= ${from}::date)
       AND (${to}::date IS NULL OR l.from_date <= ${to}::date)
       ${afterSql}
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT ${limit}::int`;
}

/**
 * The shifts of leave rows, with the named cover: for a WAITING leave the person's ON_DUTY shifts inside the dates (draft and published); for any other leave the shifts that
 * went on leave under it. Returns rows with leaveId.
 */
export async function shiftsOfLeaves(db, leaves) {
  const waiting = leaves.filter((l) => l.status === "WAITING").map((l) => l.id);
  const others = leaves.filter((l) => l.status !== "WAITING").map((l) => l.id);
  const COLS = Prisma.sql`
    l.id::text AS "leaveId", e.id::text AS "entryId", e.roster_id::text AS "rosterId", coalesce(u.name, d.name) AS "scopeName", e.date::text AS date, e.shift::text AS shift,
    e.starts_at AS "startsAt", e.ends_at AS "endsAt", cs.id::text AS "coverId", cs.full_name AS "coverName", cs.employee_no AS "coverEmployeeNo", cdg.name AS "coverDesignation"`;
  const JOINS = Prisma.sql`
    JOIN hr_roster r ON r.id = e.roster_id LEFT JOIN unit u ON u.id = r.unit_id LEFT JOIN department d ON d.id = r.department_id
    LEFT JOIN hr_leave_cover c ON c.leave_id = l.id AND c.entry_id = e.id
    LEFT JOIN staff cs ON cs.id = c.cover_staff_id LEFT JOIN designation cdg ON cdg.id = cs.designation_id`;
  const [a, b] = await Promise.all([
    waiting.length === 0
      ? []
      : db.$queryRaw`
          SELECT ${COLS} FROM hr_leave l
            JOIN hr_roster_entry e ON e.staff_id = l.staff_id AND e.date BETWEEN l.from_date AND l.to_date AND e.status = 'ON_DUTY' AND e.removed_at IS NULL
            ${JOINS}
           WHERE l.id = ANY(${waiting}::uuid[]) ORDER BY e.starts_at, e.id`,
    others.length === 0
      ? []
      : db.$queryRaw`
          SELECT ${COLS} FROM hr_leave l
            JOIN hr_roster_entry e ON e.leave_id = l.id AND e.status = 'ON_LEAVE' AND e.source <> 'COVER' AND e.removed_at IS NULL
            ${JOINS}
           WHERE l.id = ANY(${others}::uuid[]) ORDER BY e.starts_at, e.id`,
  ]);
  return [...a, ...b];
}

/** A leave's frozen core without the reason (what the approval signs, and what the kind re-reads): { id, staffId, type, fromDate, toDate, status } or null. */
export async function leaveCore(db, id) {
  const [row] = await db.$queryRaw`
    SELECT l.id::text AS id, l.staff_id::text AS "staffId", l.type::text AS type, l.from_date::text AS "fromDate", l.to_date::text AS "toDate", l.status::text AS status
      FROM hr_leave l WHERE l.id = ${id}::uuid`;
  return row ?? null;
}
/** For many leaves at once (the kind's lists): the viewer's right to decide each, by leave id: Map(leaveId -> boolean). */
export async function decidesMany(db, userId, leaveIds) {
  if (leaveIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT l.id::text AS id, hr_user_decides_leave(${userId}::uuid, l.staff_id) AS ok FROM hr_leave l WHERE l.id = ANY(${leaveIds}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r.ok === true]));
}
/** { own, decides }: whether the user is the leave's person and whether they decide it. */
export async function deciderFacts(db, userId, leaveId) {
  const [row] = await db.$queryRaw`
    SELECT (l.staff_id IS NOT DISTINCT FROM his_user_staff_id(${userId}::uuid)) AS own, hr_user_decides_leave(${userId}::uuid, l.staff_id) AS decides
      FROM hr_leave l WHERE l.id = ${leaveId}::uuid`;
  return row ?? null;
}
