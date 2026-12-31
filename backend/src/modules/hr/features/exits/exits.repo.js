// Exits and clearance (slice 31, Hospital HR 8, spec E4): reads and writes in SQL. Every value is a bound parameter. Dates come back as YYYY-MM-DD text. The exit's `note` is selected only
// by `exitRecordRow` (the one query the services give to a holder of hr.exit.manage); no list selects it. Lock order everywhere: platform.admins, the staff row, the exit row.
import { Prisma } from "@prisma/client";
import { CLEARANCE_ITEMS } from "@his/shared/exit-rules";

const STAFF_COLUMNS = Prisma.sql`st.id::text AS "staffId", st.full_name AS "fullName", st.employee_no AS "employeeNo", d.name AS designation, dp.name AS department`;
const STAFF_JOINS = Prisma.sql`JOIN staff st ON st.id = e.staff_id JOIN designation d ON d.id = st.designation_id LEFT JOIN department dp ON dp.id = st.department_id`;
const SUMMARY_COLUMNS = Prisma.sql`
  e.id::text AS id, e.kind::text AS kind, e.status::text AS status, e.notice_given_on::text AS "noticeGivenOn", e.last_working_date::text AS "lastWorkingDate",
  e.access_ends_at AS "accessEndsAt", e.access_ended_at AS "accessEndedAt", e.version,
  (SELECT count(*)::int FROM hr_exit_clearance c WHERE c.exit_id = e.id AND c.cleared_at IS NOT NULL) AS "clearanceCleared",
  (SELECT count(*)::int FROM hr_exit_clearance c WHERE c.exit_id = e.id) AS "clearanceTotal",
  ${STAFF_COLUMNS}`;

// ---- Locks and facts for a change
/** Locks the staff row: { id, status, version, lastWorkingDate, loginId, fullName }, or null. */
export async function lockStaff(tx, staffId) {
  const [row] = await tx.$queryRaw`
    SELECT st.id::text AS id, st.status::text AS status, st.version, st.last_working_date::text AS "lastWorkingDate", st.full_name AS "fullName"
      FROM staff st WHERE st.id = ${staffId}::uuid FOR UPDATE`;
  if (!row) return null;
  const [login] = await tx.$queryRaw`SELECT u.id::text AS id FROM app_user u WHERE u.staff_id = ${staffId}::uuid`;
  return { ...row, loginId: login?.id ?? null };
}
/** The staff id of an exit (no lock), or null: the services lock the staff row before the exit row. */
export async function staffIdOfExit(db, exitId) {
  const [row] = await db.$queryRaw`SELECT staff_id::text AS id FROM hr_staff_exit WHERE id = ${exitId}::uuid`;
  return row?.id ?? null;
}
/** Locks one exit: { id, staffId, status, version, noticeGivenOn, lastWorkingDate, accessEndsAt, accessEndedAt }, or null. */
export async function lockExit(tx, exitId) {
  const [row] = await tx.$queryRaw`
    SELECT e.id::text AS id, e.staff_id::text AS "staffId", e.status::text AS status, e.version, e.notice_given_on::text AS "noticeGivenOn", e.last_working_date::text AS "lastWorkingDate",
           e.access_ends_at AS "accessEndsAt", e.access_ended_at AS "accessEndedAt"
      FROM hr_staff_exit e WHERE e.id = ${exitId}::uuid FOR UPDATE`;
  return row ?? null;
}
export async function openExitIdOf(tx, staffId) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id FROM hr_staff_exit WHERE staff_id = ${staffId}::uuid AND status = 'OPEN'`;
  return row?.id ?? null;
}
/** The database clock (an instant), for comparing with an access end. */
export async function dbNow(db) {
  const [row] = await db.$queryRaw`SELECT now() AS now`;
  return row.now;
}

// ---- Writes (the database guards repeat every rule: HIS40)
export async function insertExit(tx, { staffId, kind, noticeGivenOn, lastWorkingDate, note, accessEndsAt }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO hr_staff_exit (staff_id, kind, notice_given_on, last_working_date, note, access_ends_at)
    VALUES (${staffId}::uuid, ${kind}::hr_exit_kind, ${noticeGivenOn}::date, ${lastWorkingDate}::date, ${note}, ${accessEndsAt}::timestamptz)
    RETURNING id::text AS id`;
  for (const item of CLEARANCE_ITEMS) await tx.$executeRaw`INSERT INTO hr_exit_clearance (exit_id, item) VALUES (${row.id}::uuid, ${item}::hr_clearance_item)`;
  return row.id;
}
/** Moves the last working day, at `version`. Returns the rows changed (1, or 0 when the version moved). */
export const changeDate = (tx, { id, version, lastWorkingDate, accessEndsAt, reason }) => tx.$executeRaw`
  UPDATE hr_staff_exit SET last_working_date = ${lastWorkingDate}::date, access_ends_at = ${accessEndsAt}::timestamptz, change_reason = ${reason}, version = version + 1
   WHERE id = ${id}::uuid AND version = ${version} AND status = 'OPEN'`;
export const withdraw = (tx, { id, version, reason, userId }) => tx.$executeRaw`
  UPDATE hr_staff_exit SET status = 'WITHDRAWN', withdraw_reason = ${reason}, withdrawn_at = now(), withdrawn_by_id = ${userId}::uuid, version = version + 1
   WHERE id = ${id}::uuid AND version = ${version} AND status = 'OPEN'`;
/** End access now: access end and end instant are this transaction's now(); the last working day becomes today if it was later (today is the hospital date `today`). */
export const endNow = (tx, { id, version, reason, today }) => tx.$executeRaw`
  UPDATE hr_staff_exit SET ended_now_reason = ${reason}, access_ended_at = now(), access_ends_at = now(), last_working_date = LEAST(last_working_date, ${today}::date), version = version + 1
   WHERE id = ${id}::uuid AND version = ${version} AND status = 'OPEN'`;
/** The staff record's side of an exit (status and last working date), version bumped. */
export const setStaff = (tx, { id, status, lastWorkingDate }) => tx.$executeRaw`
  UPDATE staff SET status = ${status}::hr_staff_status, last_working_date = ${lastWorkingDate}::date, version = version + 1 WHERE id = ${id}::uuid`;
/** The login's access end: an ISO instant, or null (withdrawn), or `useDbNow` for End access now (the exit row holds the exact instant; read from it). */
export const setLoginAccessEnd = (tx, { loginId, staffId }) => tx.$executeRaw`
  UPDATE app_user u SET access_ends_at = (SELECT e.access_ends_at FROM hr_staff_exit e WHERE e.staff_id = ${staffId}::uuid AND e.status = 'OPEN'), version = version + 1
   WHERE u.id = ${loginId}::uuid`;
export const clearLoginAccessEnd = (tx, loginId) => tx.$executeRaw`UPDATE app_user SET access_ends_at = NULL, version = version + 1 WHERE id = ${loginId}::uuid`;

// ---- Clearance
/** Locks one item of an exit: { id, exitId, item, cleared }, or null. */
export async function lockItem(tx, exitId, itemId) {
  const [row] = await tx.$queryRaw`
    SELECT c.id::text AS id, c.exit_id::text AS "exitId", c.item::text AS item, (c.cleared_at IS NOT NULL) AS cleared
      FROM hr_exit_clearance c WHERE c.id = ${itemId}::uuid AND c.exit_id = ${exitId}::uuid FOR UPDATE`;
  return row ?? null;
}
export const clearItem = (tx, { id, outcome, note, userId }) => tx.$executeRaw`
  UPDATE hr_exit_clearance SET cleared_at = now(), cleared_by_id = ${userId}::uuid, outcome = ${outcome}::hr_clearance_outcome, note = ${note} WHERE id = ${id}::uuid AND cleared_at IS NULL`;
export const reopenItem = (tx, { id, reason, userId }) => tx.$executeRaw`
  UPDATE hr_exit_clearance SET cleared_at = NULL, cleared_by_id = NULL, outcome = NULL, note = NULL, reopen_reason = ${reason}, reopened_at = now(), reopened_by_id = ${userId}::uuid
   WHERE id = ${id}::uuid AND cleared_at IS NOT NULL`;
/** { nursing, hasHead } of a leaver: the two facts clearanceRoles (shared/exit-rules.js) needs; the SQL function hr_clearance_roles mirrors the rule from the same facts. */
export async function clearanceFacts(db, staffId) {
  const [row] = await db.$queryRaw`SELECT hr_staff_is_nursing(${staffId}::uuid) AS nursing, hr_staff_has_head(${staffId}::uuid) AS "hasHead"`;
  return { nursing: row.nursing === true, hasHead: row.hasHead === true };
}
/** Which of `roles` the user holds hospital-wide with hr.exit.clear (live grants). */
export async function rolesHeldForClearing(db, userId, roles) {
  const rows = await db.$queryRaw`SELECT r AS role FROM unnest(${roles}::text[]) r WHERE hr_user_holds_role_wide(${userId}::uuid, r, 'hr.exit.clear')`;
  return rows.map((r) => r.role);
}
/** Whether the user clears the item of the leaver: a clearing role held hospital-wide with hr.exit.clear, and for the head of department only the leaver's own department (SQL hr_user_clears_item). */
export async function userClearsItem(db, userId, item, staffId) {
  const [row] = await db.$queryRaw`SELECT hr_user_clears_item(${userId}::uuid, ${item}::text, ${staffId}::uuid) AS ok`;
  return row.ok === true;
}
/** The clearance roles of every function the user can clear, for the Clearance page: the roles of CLEARANCE_ROLE_CODES the user holds hospital-wide with hr.exit.clear. */
export const heldClearanceRoles = (db, userId, allRoles) => rolesHeldForClearing(db, userId, allRoles);

// ---- Reads
/** One exit with its person, no note: the summary shape. */
export async function exitSummaryRow(db, id) {
  const [row] = await db.$queryRaw`SELECT ${SUMMARY_COLUMNS} FROM hr_staff_exit e ${STAFF_JOINS} WHERE e.id = ${id}::uuid`;
  return row ?? null;
}
/** The record: the summary and what only the record shows. `withNote` only for a holder of hr.exit.manage (the services decide). */
export async function exitRecordRow(db, id, { withNote }) {
  const [row] = await db.$queryRaw`
    SELECT ${SUMMARY_COLUMNS}, e.ended_now_reason AS "endedNowReason", his_user_staff_name(e.created_by_id) AS "recordedByName",
           ${withNote ? Prisma.sql`e.note` : Prisma.sql`NULL::text`} AS note
      FROM hr_staff_exit e ${STAFF_JOINS} WHERE e.id = ${id}::uuid`;
  return row ?? null;
}
export function clearanceRows(db, exitId) {
  return db.$queryRaw`
    SELECT c.id::text AS id, c.item::text AS item, c.cleared_at AS "clearedAt", c.outcome::text AS outcome, c.note, his_user_staff_name(c.cleared_by_id) AS "clearedByName"
      FROM hr_exit_clearance c WHERE c.exit_id = ${exitId}::uuid`;
}
/** The exits (newest first, or soonest first for OPEN), 101 at most: a keyset page. */
export function searchExits(db, { status, kind, departmentId, after, ascending, limit }) {
  const cond = [Prisma.sql`TRUE`];
  if (status) cond.push(Prisma.sql`e.status = ${status}::hr_exit_status`);
  if (kind) cond.push(Prisma.sql`e.kind = ${kind}::hr_exit_kind`);
  if (departmentId) cond.push(Prisma.sql`st.department_id = ${departmentId}::uuid`);
  if (after) cond.push(ascending ? Prisma.sql`(e.last_working_date, e.id) > (${after.d}::date, ${after.i}::uuid)` : Prisma.sql`(e.last_working_date, e.id) < (${after.d}::date, ${after.i}::uuid)`);
  const order = ascending ? Prisma.sql`e.last_working_date ASC, e.id ASC` : Prisma.sql`e.last_working_date DESC, e.id DESC`;
  return db.$queryRaw`SELECT ${SUMMARY_COLUMNS} FROM hr_staff_exit e ${STAFF_JOINS} WHERE ${Prisma.join(cond, " AND ")} ORDER BY ${order} LIMIT ${limit}`;
}
/** A person's exits, the latest first (the staff page's history). */
export function exitsOfStaff(db, staffId) {
  return db.$queryRaw`SELECT ${SUMMARY_COLUMNS} FROM hr_staff_exit e ${STAFF_JOINS} WHERE e.staff_id = ${staffId}::uuid ORDER BY e.created_at DESC, e.id DESC`;
}
/** The id of the person's OPEN exit, else their latest one, else null. */
export async function currentExitIdOf(db, staffId) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id FROM hr_staff_exit WHERE staff_id = ${staffId}::uuid ORDER BY (status = 'OPEN') DESC, created_at DESC, id DESC LIMIT 1`;
  return row?.id ?? null;
}
export async function staffExists(db, staffId) {
  const [row] = await db.$queryRaw`SELECT 1 AS one FROM staff WHERE id = ${staffId}::uuid`;
  return row !== undefined;
}

/**
 * The clearance rows the user's functions clear: items of OPEN or COMPLETED exits whose clearing roles (hr_clearance_roles, from the leaver) include one of `myRoles`, never the
 * user's own exit. state WAITING (not cleared) or CLEARED. No exit kind, no note.
 */
export function clearanceForRoles(db, { userId, ownStaffId, state, item, after, limit }) {
  const cond = [
    Prisma.sql`e.status IN ('OPEN', 'COMPLETED')`,
    state === "CLEARED" ? Prisma.sql`c.cleared_at IS NOT NULL` : Prisma.sql`c.cleared_at IS NULL`,
    Prisma.sql`hr_user_clears_item(${userId}::uuid, c.item::text, e.staff_id)`,
  ];
  if (ownStaffId) cond.push(Prisma.sql`e.staff_id <> ${ownStaffId}::uuid`);
  if (item) cond.push(Prisma.sql`c.item = ${item}::hr_clearance_item`);
  if (after) cond.push(Prisma.sql`(e.last_working_date, c.id) > (${after.d}::date, ${after.i}::uuid)`);
  return db.$queryRaw`
    SELECT c.id::text AS id, e.id::text AS "exitId", c.item::text AS item, e.status::text AS status, e.last_working_date::text AS "lastWorkingDate", e.access_ends_at AS "accessEndsAt",
           e.access_ended_at AS "accessEndedAt", c.cleared_at AS "clearedAt", c.outcome::text AS outcome, his_user_staff_name(c.cleared_by_id) AS "clearedByName", ${STAFF_COLUMNS}
      FROM hr_exit_clearance c JOIN hr_staff_exit e ON e.id = c.exit_id ${STAFF_JOINS}
     WHERE ${Prisma.join(cond, " AND ")} ORDER BY e.last_working_date ASC, c.id ASC LIMIT ${limit}`;
}
/** One clearance row (the answer to Clear), by item id. */
export async function clearanceRowById(db, itemId) {
  const [row] = await db.$queryRaw`
    SELECT c.id::text AS id, e.id::text AS "exitId", c.item::text AS item, e.status::text AS status, e.last_working_date::text AS "lastWorkingDate", e.access_ends_at AS "accessEndsAt",
           e.access_ended_at AS "accessEndedAt", c.cleared_at AS "clearedAt", c.outcome::text AS outcome, his_user_staff_name(c.cleared_by_id) AS "clearedByName", ${STAFF_COLUMNS}
      FROM hr_exit_clearance c JOIN hr_staff_exit e ON e.id = c.exit_id ${STAFF_JOINS} WHERE c.id = ${itemId}::uuid`;
  return row ?? null;
}

/** What the last working day leaves behind: counts and the first date, no names. Only the kinds with something in them. */
export async function warningsFor(db, staffId, lastWorkingDate) {
  const [rostered] = await db.$queryRaw`
    SELECT count(*)::int AS count, min(date)::text AS "firstDate" FROM hr_roster_entry WHERE staff_id = ${staffId}::uuid AND removed_at IS NULL AND status = 'ON_DUTY' AND date > ${lastWorkingDate}::date`;
  const [training] = await db.$queryRaw`
    SELECT count(*)::int AS count, min(hospital_date(s.starts_at))::text AS "firstDate"
      FROM hr_training_attendee a JOIN hr_training_session s ON s.id = a.session_id
     WHERE a.staff_id = ${staffId}::uuid AND a.removed_at IS NULL AND s.status = 'SCHEDULED' AND hospital_date(s.starts_at) > ${lastWorkingDate}::date`;
  const [leave] = await db.$queryRaw`
    SELECT count(*)::int AS count, min(GREATEST(l.from_date, ${lastWorkingDate}::date + 1))::text AS "firstDate"
      FROM hr_leave l WHERE l.staff_id = ${staffId}::uuid AND l.status = 'WAITING' AND l.to_date > ${lastWorkingDate}::date`;
  const [swaps] = await db.$queryRaw`
    SELECT count(*)::int AS count, min(LEAST(CASE WHEN g.date > ${lastWorkingDate}::date THEN g.date END, CASE WHEN t.date > ${lastWorkingDate}::date THEN t.date END))::text AS "firstDate"
      FROM hr_shift_swap w JOIN hr_roster_entry g ON g.id = w.give_entry_id LEFT JOIN hr_roster_entry t ON t.id = w.take_entry_id
     WHERE w.status IN ('PROPOSED', 'AGREED') AND (w.proposer_staff_id = ${staffId}::uuid OR w.partner_staff_id = ${staffId}::uuid)
       AND (g.date > ${lastWorkingDate}::date OR t.date > ${lastWorkingDate}::date)`;
  return [
    ["ROSTERED_AFTER", rostered],
    ["TRAINING_AFTER", training],
    ["LEAVE_AFTER", leave],
    ["SWAP_AFTER", swaps],
  ]
    .filter(([, r]) => r.count > 0)
    .map(([kind, r]) => ({ kind, count: r.count, firstDate: r.firstDate }));
}

// ---- The nightly job
/** The ids of OPEN exits whose last working date is before `today` (the rule exitDueForJob), oldest first. */
export async function dueExitIds(db, today) {
  const rows = await db.$queryRaw`SELECT id::text AS id FROM hr_staff_exit WHERE status = 'OPEN' AND last_working_date < ${today}::date ORDER BY last_working_date, id`;
  return rows.map((r) => r.id);
}
/** The exit becomes COMPLETED; the instant access ended is End access now's, else the planned access end. */
export const completeExit = (tx, id) => tx.$executeRaw`
  UPDATE hr_staff_exit SET status = 'COMPLETED', access_ended_at = COALESCE(access_ended_at, access_ends_at), version = version + 1 WHERE id = ${id}::uuid AND status = 'OPEN'`;
export const markExited = (tx, id) => tx.$executeRaw`UPDATE staff SET status = 'EXITED', version = version + 1 WHERE id = ${id}::uuid`;
/** Revokes every unrevoked role grant of the login (expired ones too: a grant that lapsed by date is still a row to close). Returns how many. */
export const revokeAllGrants = (tx, userId, at) => tx.$executeRaw`UPDATE user_role SET revoked_at = ${at.toISOString()}::timestamptz WHERE user_id = ${userId}::uuid AND revoked_at IS NULL`;
