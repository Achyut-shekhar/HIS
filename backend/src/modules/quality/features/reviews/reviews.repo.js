// The quality module's reviews (slice 25, E9): raw SQL. The guards (HIS33) are the backstop for every rule the services check first. A case is opened in the
// event's own transaction by openReviewCase and voided by voidReviewCase; the Reviews API (list, open, save, close, addendum, actions) is built on this file.
import { Prisma } from "@prisma/client";

/**
 * Opens the review of an inpatient end record or an emergency disposition: { endRecordId } or { edDispositionId }. `kind` is DEATH, LAMA or REFERRAL;
 * `eventAt` the event time; `medicoLegal` the flag only; `broughtDead` an emergency death only. The due date is computed by the database
 * (7 days after the event's hospital date, 14 for a referral). Returns the review's id.
 */
export async function insertReview(tx, { kind, endRecordId = null, edDispositionId = null, patientId, departmentId, eventAt, medicoLegal = false, broughtDead = null }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO case_review (kind, end_record_id, ed_disposition_id, patient_id, department_id, event_at, medico_legal, brought_dead)
    VALUES (${kind}, ${endRecordId}::uuid, ${edDispositionId}::uuid, ${patientId}::uuid, ${departmentId}::uuid, ${typeof eventAt === "string" && !eventAt.includes("T") ? eventAt : new Date(eventAt)}::timestamptz, ${medicoLegal === true}, ${broughtDead}::boolean)
    RETURNING id::text AS id`;
  return r.id;
}

/** Voids the OPEN review of an end record (its LAMA or referral withdrawn, its death voided). The rows changed (0 when there is no open review). */
export function voidReviewOf(tx, endRecordId) {
  return tx.$executeRaw`
    UPDATE case_review SET status = 'VOID', voided_at = now(), version = version + 1 WHERE end_record_id = ${endRecordId}::uuid AND status = 'OPEN'`;
}

/** The status of the review's inpatient end record (RECORDED until the patient or body leaves), or null for a review of an emergency disposition. */
export async function endRecordStatusOf(db, reviewId) {
  const [r] = await db.$queryRaw`SELECT er.status::text AS status FROM case_review r JOIN ip_end_record er ON er.id = r.end_record_id WHERE r.id = ${reviewId}::uuid`;
  return r?.status ?? null;
}

/** The id of the review of an end record or an emergency disposition, or null. */
export async function reviewIdOf(db, { endRecordId = null, edDispositionId = null }) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id FROM case_review WHERE (${endRecordId}::uuid IS NOT NULL AND end_record_id = ${endRecordId}::uuid)
                                              OR (${edDispositionId}::uuid IS NOT NULL AND ed_disposition_id = ${edDispositionId}::uuid)`;
  return r?.id ?? null;
}

// ---- The Reviews API (slice 25, E9). Nothing here reads the restricted MLC record: a case carries only its medico-legal flag.

const REVIEW_COLUMNS = Prisma.sql`
  r.id::text AS id, r.kind, r.status, r.version, r.patient_id::text AS "patientId", p.uhid, p.full_name AS "patientName", r.department_id::text AS "departmentId", d.name AS "departmentName",
  (r.end_record_id IS NOT NULL) AS inpatient, er.admission_id::text AS "admissionId", x.ed_case_id::text AS "edCaseId", r.event_at AS "eventAt", r.due_date::text AS "dueDate",
  r.medico_legal AS "medicoLegal", r.brought_dead AS "broughtDead", r.meeting_date::text AS "meetingDate", r.attendees, r.findings,
  r.death_classification AS "deathClassification", r.lama_main_reason AS "lamaMainReason", r.lama_preventable AS "lamaPreventable",
  r.referral_appropriate AS "referralAppropriate", r.referral_gap AS "referralGap", r.closed_at AS "closedAt",
  to_char(r.closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "closedText", r.closed_by_staff_id::text AS "closedById", cs.full_name AS "closedByName", r.closed_late AS "closedLate"`;
const REVIEW_FROM = Prisma.sql`
  FROM case_review r JOIN patient p ON p.id = r.patient_id JOIN department d ON d.id = r.department_id
  LEFT JOIN ip_end_record er ON er.id = r.end_record_id LEFT JOIN ed_disposition x ON x.id = r.ed_disposition_id LEFT JOIN staff cs ON cs.id = r.closed_by_staff_id`;
const inDepartment = (departmentId) => (departmentId === null ? Prisma.empty : Prisma.sql`AND r.department_id = ${departmentId}::uuid`);

/** One review row (REVIEW_COLUMNS) or null; `departmentId` limits it to a department's cases (a head of department), null for every case. */
export async function reviewRow(db, id, { departmentId = null } = {}) {
  const [r] = await db.$queryRaw`SELECT ${REVIEW_COLUMNS} ${REVIEW_FROM} WHERE r.id = ${id}::uuid ${inDepartment(departmentId)}`;
  return r ?? null;
}

/** The review row locked FOR UPDATE (scope applied), or null. */
export async function lockReview(tx, id, { departmentId = null } = {}) {
  const [r] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.kind, r.status, r.version, r.due_date::text AS "dueDate" FROM case_review r WHERE r.id = ${id}::uuid ${inDepartment(departmentId)} FOR UPDATE OF r`;
  return r ?? null;
}

/** Counts of the live (not removed) actions of each review in `ids`: Map id -> { total, open, overdue } (`today` is the hospital date). */
export async function actionCounts(db, ids, today) {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT review_id::text AS id, count(*)::int AS total, count(*) FILTER (WHERE status = 'OPEN')::int AS open,
           count(*) FILTER (WHERE status = 'OPEN' AND due_date < ${today}::date)::int AS overdue
      FROM case_review_action WHERE review_id = ANY(${ids}::uuid[]) AND removed_at IS NULL GROUP BY review_id`;
  return new Map(rows.map((r) => [r.id, { total: r.total, open: r.open, overdue: r.overdue }]));
}

const ACTION_COLUMNS = Prisma.sql`
  a.id::text AS id, a.review_id::text AS "reviewId", r.kind, a.text, a.owner_staff_id::text AS "ownerId", o.full_name AS "ownerName", a.due_date::text AS "dueDate",
  a.status, a.done_at AS "doneAt", a.done_note AS "doneNote", a.version, r.patient_id::text AS "patientId", p.uhid, p.full_name AS "patientName",
  r.status AS "reviewStatus", r.department_id::text AS "departmentId"`;
const ACTION_FROM = Prisma.sql`FROM case_review_action a JOIN case_review r ON r.id = a.review_id JOIN staff o ON o.id = a.owner_staff_id JOIN patient p ON p.id = r.patient_id`;

/** The live actions of one review, oldest first. */
export function actionsOf(db, reviewId) {
  return db.$queryRaw`SELECT ${ACTION_COLUMNS} ${ACTION_FROM} WHERE a.review_id = ${reviewId}::uuid AND a.removed_at IS NULL ORDER BY a.created_at, a.id`;
}

export async function addendaOf(db, reviewId) {
  return db.$queryRaw`
    SELECT d.id::text AS id, d.text, d.added_by_staff_id::text AS "byId", s.full_name AS "byName", d.added_at AS "addedAt"
      FROM case_review_addendum d JOIN staff s ON s.id = d.added_by_staff_id WHERE d.review_id = ${reviewId}::uuid ORDER BY d.added_at, d.id`;
}

/** The departments that have a review case (or only `departmentId`), for the page's filter. */
export function departmentsWithReviews(db, { departmentId = null } = {}) {
  return db.$queryRaw`
    SELECT d.id::text AS id, d.name FROM department d WHERE EXISTS (SELECT 1 FROM case_review r WHERE r.department_id = d.id)
       ${departmentId === null ? Prisma.empty : Prisma.sql`AND d.id = ${departmentId}::uuid`} ORDER BY d.name, d.id`;
}

/**
 * One page of reviews: `kinds` (the tab), `filter` OPEN | OVERDUE | CLOSED, `departmentId` (the caller's own department, or null) and `pick` (the page's own department filter).
 * Open and overdue are soonest due first (due date, id); closed is latest closed first (closed_at to the microsecond, id). `after` is { key, id } from the page before.
 */
export async function listReviews(db, { kinds, filter, departmentId, pick, today, after, limit }) {
  const status = filter === "CLOSED" ? Prisma.sql`r.status = 'CLOSED'` : filter === "OVERDUE" ? Prisma.sql`r.status = 'OPEN' AND r.due_date < ${today}::date` : Prisma.sql`r.status = 'OPEN'`;
  const picked = pick === undefined ? Prisma.empty : Prisma.sql`AND r.department_id = ${pick}::uuid`;
  let page = Prisma.empty;
  let order = Prisma.sql`ORDER BY r.due_date, r.id`;
  if (filter === "CLOSED") {
    order = Prisma.sql`ORDER BY r.closed_at DESC, r.id DESC`;
    if (after) page = Prisma.sql`AND (r.closed_at, r.id) < (${after.key}::timestamptz, ${after.id}::uuid)`;
  } else if (after) page = Prisma.sql`AND (r.due_date, r.id) > (${after.key}::date, ${after.id}::uuid)`;
  return db.$queryRaw`SELECT ${REVIEW_COLUMNS} ${REVIEW_FROM} WHERE r.kind = ANY(${kinds}::text[]) AND ${status} ${inDepartment(departmentId)} ${picked} ${page} ${order} LIMIT ${limit}`;
}

/** One page of actions: `filter` OPEN | OVERDUE | DONE, oldest due date first (due date, id). */
export async function listActions(db, { filter, departmentId, pick, today, after, limit }) {
  const status = filter === "DONE" ? Prisma.sql`a.status = 'DONE'` : filter === "OVERDUE" ? Prisma.sql`a.status = 'OPEN' AND a.due_date < ${today}::date` : Prisma.sql`a.status = 'OPEN'`;
  const picked = pick === undefined ? Prisma.empty : Prisma.sql`AND r.department_id = ${pick}::uuid`;
  const page = after ? Prisma.sql`AND (a.due_date, a.id) > (${after.key}::date, ${after.id}::uuid)` : Prisma.empty;
  return db.$queryRaw`
    SELECT ${ACTION_COLUMNS} ${ACTION_FROM} WHERE a.removed_at IS NULL AND r.status <> 'VOID' AND ${status} ${inDepartment(departmentId)} ${picked} ${page}
     ORDER BY a.due_date, a.id LIMIT ${limit}`;
}

/** The action locked FOR UPDATE with its review's status and department, or null. */
export async function lockAction(tx, id) {
  const [a] = await tx.$queryRaw`
    SELECT a.id::text AS id, a.review_id::text AS "reviewId", a.owner_staff_id::text AS "ownerId", a.status, a.version, a.removed_at AS "removedAt", r.status AS "reviewStatus"
      FROM case_review_action a JOIN case_review r ON r.id = a.review_id WHERE a.id = ${id}::uuid FOR UPDATE OF a`;
  return a ?? null;
}
export async function actionRow(db, id) {
  const [a] = await db.$queryRaw`SELECT ${ACTION_COLUMNS} ${ACTION_FROM} WHERE a.id = ${id}::uuid`;
  return a ?? null;
}

/** Serving staff: [{ staffId, fullName }] by name, at most `limit`. */
export function servingStaffList(db, limit, q = null) {
  if (q !== null) {
    const like = `${q.replace(/[\\%_]/g, "\\$&")}%`;
    return db.$queryRaw`SELECT id::text AS "staffId", full_name AS "fullName" FROM staff WHERE status IN ('ACTIVE', 'NOTICE') AND full_name ILIKE ${like} ORDER BY full_name, id LIMIT ${Math.min(limit, 50)}`;
  }
  return db.$queryRaw`SELECT id::text AS "staffId", full_name AS "fullName" FROM staff WHERE status IN ('ACTIVE', 'NOTICE') ORDER BY full_name, id LIMIT ${limit}`;
}

export async function servingStaffIds(db, ids) {
  if (ids.length === 0) return new Set();
  const rows = await db.$queryRaw`SELECT id::text AS id FROM staff WHERE id = ANY(${ids}::uuid[]) AND status IN ('ACTIVE', 'NOTICE')`;
  return new Set(rows.map((r) => r.id));
}

/** The staff row's department of a user (a head of department's own), or null. */
export async function departmentOfStaff(db, staffId) {
  if (!staffId) return null;
  const [r] = await db.$queryRaw`SELECT department_id::text AS id FROM staff WHERE id = ${staffId}::uuid`;
  return r?.id ?? null;
}

// ---- Writes
/**
 * Saves the draft fields (and CLOSED when `close`); the version moves by one. The guard (HIS33) stamps who closed it and when, and whether it was late.
 * Returns the rows changed (0 when the version moved).
 */
export function saveReview(tx, { id, version, close, f }) {
  return tx.$executeRaw`
    UPDATE case_review SET version = version + 1, status = ${close ? "CLOSED" : "OPEN"}, meeting_date = ${f.meetingDate}::date, attendees = ${f.attendees}, findings = ${f.findings},
           death_classification = ${f.deathClassification}, lama_main_reason = ${f.lamaMainReason}, lama_preventable = ${f.lamaPreventable},
           referral_appropriate = ${f.referralAppropriate}, referral_gap = ${f.referralGap}
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'OPEN'`;
}

/** Removes the open actions of a draft (a soft remove; done ones stay), then adds the new ones. */
export async function replaceActions(tx, reviewId, actions) {
  await tx.$executeRaw`UPDATE case_review_action SET removed_at = now(), version = version + 1 WHERE review_id = ${reviewId}::uuid AND status = 'OPEN' AND removed_at IS NULL`;
  for (const a of actions) {
    await tx.$executeRaw`INSERT INTO case_review_action (review_id, text, owner_staff_id, due_date) VALUES (${reviewId}::uuid, ${a.text}, ${a.ownerId}::uuid, ${a.dueDate}::date)`;
  }
}

export function insertAddendum(tx, { reviewId, staffId, text }) {
  return tx.$executeRaw`INSERT INTO case_review_addendum (review_id, text, added_by_staff_id) VALUES (${reviewId}::uuid, ${text}, ${staffId}::uuid)`;
}

export function markActionDone(tx, { id, version, note }) {
  return tx.$executeRaw`UPDATE case_review_action SET status = 'DONE', done_note = ${note}, version = version + 1 WHERE id = ${id}::uuid AND version = ${version} AND status = 'OPEN' AND removed_at IS NULL`;
}
