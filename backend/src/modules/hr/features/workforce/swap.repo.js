// Shift swaps: reads and writes (slice 30, Hospital HR 5). Every value is bound as a parameter by the tagged templates. Dates come back as YYYY-MM-DD text, instants as Dates.
import { Prisma } from "@prisma/client";

const NURSING = "NURSING";

// ---- Reading
const SWAP = (viewer) => Prisma.sql`
  w.id::text AS id, w.status::text AS status, w.created_at AS "createdAt", w.decline_note AS "declineNote",
  w.proposer_staff_id::text AS "proposerId", w.partner_staff_id::text AS "partnerId", w.give_entry_id::text AS "giveEntryId", w.take_entry_id::text AS "takeEntryId",
  ps.full_name AS "proposerName", ps.employee_no AS "proposerEmployeeNo", pdg.name AS "proposerDesignation",
  qs.full_name AS "partnerName", qs.employee_no AS "partnerEmployeeNo", qdg.name AS "partnerDesignation",
  ge.roster_id::text AS "giveRosterId", coalesce(gu.name, gd.name) AS "giveScope", ge.date::text AS "giveDate", ge.shift::text AS "giveShift", ge.starts_at AS "giveStartsAt", ge.ends_at AS "giveEndsAt",
  te.roster_id::text AS "takeRosterId", coalesce(tu.name, td.name) AS "takeScope", te.date::text AS "takeDate", te.shift::text AS "takeShift", te.starts_at AS "takeStartsAt", te.ends_at AS "takeEndsAt",
  ar.id::text AS "approvalRequestId", his_user_staff_name(w.decided_by_id) AS "decidedByName",
  (${viewer.staffId}::uuid IS NOT NULL AND w.partner_staff_id = ${viewer.staffId}::uuid) AS "viewerIsPartner",
  (${viewer.staffId}::uuid IS NOT NULL AND w.proposer_staff_id = ${viewer.staffId}::uuid) AS "viewerIsProposer"`;
const SWAP_FROM = Prisma.sql`
  FROM hr_shift_swap w
  JOIN staff ps ON ps.id = w.proposer_staff_id JOIN designation pdg ON pdg.id = ps.designation_id
  JOIN staff qs ON qs.id = w.partner_staff_id JOIN designation qdg ON qdg.id = qs.designation_id
  JOIN hr_roster_entry ge ON ge.id = w.give_entry_id JOIN hr_roster gr ON gr.id = ge.roster_id LEFT JOIN unit gu ON gu.id = gr.unit_id LEFT JOIN department gd ON gd.id = gr.department_id
  LEFT JOIN hr_roster_entry te ON te.id = w.take_entry_id LEFT JOIN hr_roster tr ON tr.id = te.roster_id LEFT JOIN unit tu ON tu.id = tr.unit_id LEFT JOIN department td ON td.id = tr.department_id
  LEFT JOIN approval_request ar ON ar.kind = 'hr.shift_swap' AND ar.subject_id = w.id`;

/** One swap with the viewer's flags ({ staffId } of the viewer or null), or null. */
export async function findSwap(db, id, viewer) {
  const [row] = await db.$queryRaw`SELECT ${SWAP(viewer)} ${SWAP_FROM} WHERE w.id = ${id}::uuid`;
  return row ?? null;
}
/** The swaps of a person: the ones they proposed and the ones waiting for them, newest first (at most 100). */
export function swapsOfStaff(db, staffId) {
  return db.$queryRaw`
    SELECT ${SWAP({ staffId })} ${SWAP_FROM}
     WHERE w.proposer_staff_id = ${staffId}::uuid OR w.partner_staff_id = ${staffId}::uuid
     ORDER BY w.created_at DESC, w.id DESC LIMIT 100`;
}
/** The entry ids (of the given) that are in a PROPOSED or AGREED swap, as either shift. */
export async function openSwapEntryIds(db, entryIds) {
  if (entryIds.length === 0) return new Set();
  const rows = await db.$queryRaw`
    SELECT w.give_entry_id::text AS "giveId", w.take_entry_id::text AS "takeId" FROM hr_shift_swap w
     WHERE w.status IN ('PROPOSED', 'AGREED') AND (w.give_entry_id = ANY(${entryIds}::uuid[]) OR w.take_entry_id = ANY(${entryIds}::uuid[]))`;
  const open = new Set();
  for (const r of rows) {
    open.add(r.giveId);
    if (r.takeId) open.add(r.takeId);
  }
  return open;
}
/** Locks a swap row: { id, status, giveEntryId, takeEntryId, proposerId, partnerId } or null. */
export async function lockSwap(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT w.id::text AS id, w.status::text AS status, w.give_entry_id::text AS "giveEntryId", w.take_entry_id::text AS "takeEntryId",
           w.proposer_staff_id::text AS "proposerId", w.partner_staff_id::text AS "partnerId"
      FROM hr_shift_swap w WHERE w.id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}
/** The swap without a lock (what the approval signs, and the kind's lists). */
export async function swapCore(db, id) {
  const [row] = await db.$queryRaw`
    SELECT w.id::text AS id, w.status::text AS status, w.give_entry_id::text AS "giveEntryId", w.take_entry_id::text AS "takeEntryId",
           w.proposer_staff_id::text AS "proposerId", w.partner_staff_id::text AS "partnerId"
      FROM hr_shift_swap w WHERE w.id = ${id}::uuid`;
  return row ?? null;
}

// ---- Facts the checks need
/** A shift with its roster and the person: or null. */
export async function entryFacts(db, entryId) {
  const [row] = await db.$queryRaw`
    SELECT e.id::text AS id, e.staff_id::text AS "staffId", e.status::text AS status, (e.removed_at IS NOT NULL) AS removed, e.date::text AS date, e.shift::text AS shift,
           e.starts_at AS "startsAt", e.ends_at AS "endsAt", e.roster_id::text AS "rosterId", r.unit_id::text AS "unitId", r.department_id::text AS "departmentId",
           r.status::text AS "rosterStatus", coalesce(u.name, d.name) AS "scopeName", u.kind::text AS "unitKind"
      FROM hr_roster_entry e JOIN hr_roster r ON r.id = e.roster_id LEFT JOIN unit u ON u.id = r.unit_id LEFT JOIN department d ON d.id = r.department_id
     WHERE e.id = ${entryId}::uuid`;
  return row ?? null;
}
export async function lockEntries(tx, ids) {
  return tx.$queryRaw`SELECT e.id::text AS id FROM hr_roster_entry e WHERE e.id = ANY(${ids}::uuid[]) ORDER BY e.id FOR UPDATE`;
}
/** Whether the person works here (ACTIVE or NOTICE). */
export async function staffWorks(db, staffId) {
  const [row] = await db.$queryRaw`SELECT (s.status::text IN ('ACTIVE', 'NOTICE')) AS ok FROM staff s WHERE s.id = ${staffId}::uuid`;
  return row?.ok === true;
}
/** The reason (hr_not_rosterable's code) the person cannot be rostered on that date for the roster's scope, or null. */
export async function notRosterableReason(db, { staffId, date, unitId, departmentId }) {
  const [row] = await db.$queryRaw`SELECT hr_not_rosterable(${staffId}::uuid, ${date}::date, ${unitId}::uuid, ${departmentId}::uuid) AS reason`;
  return row.reason ?? null;
}
/**
 * Whether the person has an ON_DUTY shift overlapping the window, or any shift not removed (ON_LEAVE from a cancelled leave included) on the same roster, date and shift
 * (the one-shift-each index), other than the excluded entries.
 */
export async function dutyOverlaps(db, { staffId, startsAt, endsAt, excludeIds, rosterId, date, shift }) {
  const [row] = await db.$queryRaw`
    SELECT (EXISTS (SELECT 1 FROM hr_roster_entry x
                    WHERE x.staff_id = ${staffId}::uuid AND x.status = 'ON_DUTY' AND x.removed_at IS NULL AND NOT (x.id = ANY(${excludeIds}::uuid[]))
                      AND tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(${startsAt}::timestamptz, ${endsAt}::timestamptz, '[)'))
            OR EXISTS (SELECT 1 FROM hr_roster_entry y
                        WHERE y.staff_id = ${staffId}::uuid AND y.roster_id = ${rosterId}::uuid AND y.date = ${date}::date AND y.shift = ${shift}::hr_roster_shift
                          AND y.removed_at IS NULL AND NOT (y.id = ANY(${excludeIds}::uuid[])))) AS yes`;
  return row.yes === true;
}
/** Whether the user keeps the roster of this scope for hr.swap.approve (the same function the guards use). */
export async function keepsForSwap(db, userId, { unitId, departmentId }) {
  const [row] = await db.$queryRaw`SELECT hr_user_keeps(${userId}::uuid, 'hr.swap.approve', ${unitId}::uuid, ${departmentId}::uuid) AS ok`;
  return row.ok === true;
}
export async function keepsForSwapMany(db, userId, swapIds) {
  if (swapIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT w.id::text AS id, hr_user_keeps(${userId}::uuid, 'hr.swap.approve', r.unit_id, r.department_id) AS ok
      FROM hr_shift_swap w JOIN hr_roster_entry e ON e.id = w.give_entry_id JOIN hr_roster r ON r.id = e.roster_id WHERE w.id = ANY(${swapIds}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r.ok === true]));
}
/** The login's own staff id (his_user_staff_id). */
export async function staffOfUser(db, userId) {
  const [row] = await db.$queryRaw`SELECT his_user_staff_id(${userId}::uuid)::text AS id`;
  return row.id ?? null;
}

// ---- Writing
export async function insertSwap(tx, { giveEntryId, takeEntryId, proposerId, partnerId }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO hr_shift_swap (give_entry_id, take_entry_id, proposer_staff_id, partner_staff_id)
    VALUES (${giveEntryId}::uuid, ${takeEntryId}::uuid, ${proposerId}::uuid, ${partnerId}::uuid) RETURNING id::text AS id`;
  return row.id;
}
export function setAgreed(tx, id) {
  return tx.$executeRaw`UPDATE hr_shift_swap SET status = 'AGREED', agreed_at = now(), agreed_by_id = his_current_user_id() WHERE id = ${id}::uuid AND status = 'PROPOSED'`;
}
export function setDeclined(tx, id, note) {
  return tx.$executeRaw`UPDATE hr_shift_swap SET status = 'DECLINED', decline_note = ${note} WHERE id = ${id}::uuid AND status = 'PROPOSED'`;
}
export function setWithdrawn(tx, id) {
  return tx.$executeRaw`UPDATE hr_shift_swap SET status = 'WITHDRAWN' WHERE id = ${id}::uuid AND status IN ('PROPOSED', 'AGREED')`;
}
export function setDecided(tx, id, status) {
  return tx.$executeRaw`
    UPDATE hr_shift_swap SET status = ${status}::hr_swap_status, decided_by_id = his_current_user_id(), decided_at = now() WHERE id = ${id}::uuid AND status = 'AGREED'`;
}
export function deferDoubleBooking(tx) {
  return tx.$executeRaw`SET CONSTRAINTS hr_roster_entry_no_double_booking DEFERRED`;
}
export function checkDoubleBooking(tx) {
  return tx.$executeRaw`SET CONSTRAINTS hr_roster_entry_no_double_booking IMMEDIATE`;
}
export function changeHands(tx, entryId, staffId) {
  return tx.$executeRaw`UPDATE hr_roster_entry SET staff_id = ${staffId}::uuid, source = 'SWAP' WHERE id = ${entryId}::uuid AND status = 'ON_DUTY' AND removed_at IS NULL`;
}

// ---- Options for proposing
/**
 * The people a shift could be swapped with: colleagues of the entry's roster scope who could be rostered on its date and are free for its window (a take-over), or who have a shift on the
 * same roster (published, ON_DUTY, more than `leadAfter` from now) the proposer could work instead (an exchange). Up to 100 people, by name.
 */
export function swapPartners(db, { entryId, proposerId, leadAfter }) {
  return db.$queryRaw`
    SELECT s.id::text AS id, s.full_name AS "fullName", s.employee_no AS "employeeNo", dg.name AS designation
      FROM hr_roster_entry ge JOIN hr_roster r ON r.id = ge.roster_id
      JOIN staff s ON s.id <> ge.staff_id AND s.status IN ('ACTIVE', 'NOTICE')
      JOIN designation dg ON dg.id = s.designation_id
     WHERE ge.id = ${entryId}::uuid
       AND ((r.unit_id IS NOT NULL AND EXISTS (SELECT 1 FROM designation_role dr JOIN role ro ON ro.id = dr.role_id
                                                WHERE dr.designation_id = s.designation_id AND ro.required_profession::text = ${NURSING}))
            OR (r.unit_id IS NULL AND s.department_id = r.department_id))
       AND hr_not_rosterable(s.id, ge.date, r.unit_id, r.department_id) IS NULL
       AND NOT EXISTS (SELECT 1 FROM hr_roster_entry y WHERE y.roster_id = ge.roster_id AND y.staff_id = s.id AND y.date = ge.date AND y.shift = ge.shift AND y.removed_at IS NULL)
       AND (NOT EXISTS (SELECT 1 FROM hr_roster_entry x WHERE x.staff_id = s.id AND x.status = 'ON_DUTY' AND x.removed_at IS NULL
                         AND tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(ge.starts_at, ge.ends_at, '[)'))
            OR EXISTS (SELECT 1 FROM hr_roster_entry te WHERE te.roster_id = ge.roster_id AND te.staff_id = s.id AND te.status = 'ON_DUTY' AND te.removed_at IS NULL
                         AND te.starts_at > ${leadAfter}::timestamptz AND hr_not_rosterable(${proposerId}::uuid, te.date, r.unit_id, r.department_id) IS NULL))
     ORDER BY s.full_name, s.id LIMIT 100`;
}
/** The shifts a partner could give in exchange for the proposer's: on the same roster, ON_DUTY, not in an open swap, starting after `leadAfter`, free for the proposer. */
export function exchangeShifts(db, { entryId, partnerIds, proposerId, leadAfter }) {
  return db.$queryRaw`
    SELECT te.staff_id::text AS "staffId", te.id::text AS "entryId", te.roster_id::text AS "rosterId", coalesce(u.name, d.name) AS "scopeName", te.date::text AS date, te.shift::text AS shift,
           te.starts_at AS "startsAt", te.ends_at AS "endsAt"
      FROM hr_roster_entry ge JOIN hr_roster_entry te ON te.roster_id = ge.roster_id
      JOIN hr_roster r ON r.id = te.roster_id LEFT JOIN unit u ON u.id = r.unit_id LEFT JOIN department d ON d.id = r.department_id
     WHERE ge.id = ${entryId}::uuid AND te.staff_id = ANY(${partnerIds}::uuid[]) AND te.status = 'ON_DUTY' AND te.removed_at IS NULL AND te.starts_at > ${leadAfter}::timestamptz
       AND NOT (te.date = ge.date AND te.shift = ge.shift)
       AND NOT EXISTS (SELECT 1 FROM hr_shift_swap w WHERE w.status IN ('PROPOSED', 'AGREED') AND (w.give_entry_id = te.id OR w.take_entry_id = te.id))
       AND hr_not_rosterable(${proposerId}::uuid, te.date, r.unit_id, r.department_id) IS NULL
       AND NOT EXISTS (SELECT 1 FROM hr_roster_entry y WHERE y.roster_id = te.roster_id AND y.staff_id = ${proposerId}::uuid AND y.date = te.date AND y.shift = te.shift AND y.removed_at IS NULL AND y.id <> ge.id)
       AND NOT EXISTS (SELECT 1 FROM hr_roster_entry x WHERE x.staff_id = ${proposerId}::uuid AND x.status = 'ON_DUTY' AND x.removed_at IS NULL AND x.id <> ge.id
                        AND tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(te.starts_at, te.ends_at, '[)'))
     ORDER BY te.starts_at, te.id`;
}
