// The incident reporting SQL (slice 34, E2): raw SQL, as the reviews are. The guards (HIS42, migration incidents) are the backstop for every rule the service checks first.
// The rules written once more in SQL here (overdue: an INVESTIGATING incident whose due date is before the hospital date; an OPEN action whose due date is before it; the seriousness of a grading)
// mirror shared/src/incident-rules.js, and incidents.test.js proves the two agree at the edges (a due date that is today is not overdue).
// Nothing here decides who may see what: the views per viewer are incidents.view.js, built from these rows in one place.
import { Prisma } from "@prisma/client";

export const LOCK_TIMEOUT = "5s";
export const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

const INSTANT_KEY = (col) => Prisma.raw(`to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);

// ---- Lookups
export const activeUnit = async (db, id) => (await db.$queryRaw`SELECT id::text AS id, name FROM unit WHERE id = ${id}::uuid AND active`)[0] ?? null;
export const activeUnits = (db) => db.$queryRaw`SELECT id::text AS id, name FROM unit WHERE active ORDER BY name, id`;

/** Whether `id` is a member of staff with a live login who has not left (ACTIVE or NOTICE; an ACTIVE login not past its end): who may investigate or own an action. */
export async function isLiveStaff(db, id) {
  const [r] = await db.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM staff s JOIN app_user u ON u.staff_id = s.id
                    WHERE s.id = ${id}::uuid AND s.status IN ('ACTIVE', 'NOTICE') AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())) AS live`;
  return r.live === true;
}

/** Whether this member of staff is the investigator of an incident still being investigated: who may load the owner picker without quality.incident.manage. */
export async function investigatesOpen(db, staffId) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM qa_incident WHERE investigator_staff_id = ${staffId}::uuid AND status IN ('INVESTIGATING', 'FINDINGS_RECORDED')) AS yes`;
  return r.yes === true;
}

/** The picker: live staff with a login, as { staffId, fullName, designation, department } and nothing more. `q` (2 or more characters) is the start of a name: at most 50 answers; none: the first `limit`. */
export function peopleList(db, limit, q = null) {
  const like = q === null ? null : `${q.replace(/[\\%_]/g, "\\$&")}%`;
  const name = like === null ? Prisma.empty : Prisma.sql`AND s.full_name ILIKE ${like}`;
  return db.$queryRaw`
    SELECT s.id::text AS "staffId", s.full_name AS "fullName", d.name AS designation, dep.name AS department
      FROM staff s JOIN designation d ON d.id = s.designation_id LEFT JOIN department dep ON dep.id = s.department_id
     WHERE s.status IN ('ACTIVE', 'NOTICE')
       AND EXISTS (SELECT 1 FROM app_user u WHERE u.staff_id = s.id AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now()))
       ${name}
     ORDER BY s.full_name, s.id LIMIT ${like === null ? limit : Math.min(limit, 50)}`;
}

// ---- Writes
/** Inserts the report. The guard sets the time of the report and the serious mark. The id. */
export async function insertIncident(tx, i) {
  const [r] = await tx.$queryRaw`
    INSERT INTO qa_incident (number, reported_by_staff_id, reported_at, occurred_at, unit_id, category, description, immediate_action, reporter_harm, patient_id, patient_uhid_entered)
    VALUES (${i.number}, ${i.reportedById}::uuid, now(), ${i.occurredAt}::timestamptz, ${i.unitId}::uuid, ${i.category}, ${i.description}, ${i.immediateAction}, ${i.reporterHarm}, ${i.patientId}::uuid, ${i.uhidEntered})
    RETURNING id::text AS id`;
  return r.id;
}

export function insertEvent(tx, { incidentId, kind, byId, note = null }) {
  return tx.$executeRaw`INSERT INTO qa_incident_event (incident_id, kind, by_staff_id, note) VALUES (${incidentId}::uuid, ${kind}, ${byId}::uuid, ${note})`;
}

/** The incident locked FOR UPDATE (waits up to the lock timeout), or null. */
export async function lockIncident(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT i.id::text AS id, i.number, i.status, i.version, i.serious, i.category, i.unit_id::text AS "unitId", i.reporter_harm AS "reporterHarm",
           i.reported_by_staff_id::text AS "reportedById", i.investigator_staff_id::text AS "investigatorId", i.investigation_due_on::text AS "investigationDueOn"
      FROM qa_incident i WHERE i.id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** Each returns the new serious flag (the guard computes it) and the version, or null when the row's version has moved. */
export async function gradeIncident(tx, { id, version, harm, category, byId, investigatorId, dueOn }) {
  const [r] = await tx.$queryRaw`
    UPDATE qa_incident SET status = 'INVESTIGATING', version = version + 1, graded_harm = ${harm}, graded_category = ${category}, graded_by_staff_id = ${byId}::uuid, graded_at = now(),
                           investigator_staff_id = ${investigatorId}::uuid, investigation_due_on = ${dueOn}::date
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'REPORTED' RETURNING serious`;
  return r ?? null;
}
export async function changeInvestigator(tx, { id, version, investigatorId }) {
  const [r] = await tx.$queryRaw`UPDATE qa_incident SET version = version + 1, investigator_staff_id = ${investigatorId}::uuid WHERE id = ${id}::uuid AND version = ${version} AND status = 'INVESTIGATING' RETURNING id`;
  return r ?? null;
}
export async function changeDueDate(tx, { id, version, dueOn }) {
  const [r] = await tx.$queryRaw`UPDATE qa_incident SET version = version + 1, investigation_due_on = ${dueOn}::date WHERE id = ${id}::uuid AND version = ${version} AND status = 'INVESTIGATING' RETURNING id`;
  return r ?? null;
}
export async function recordFindings(tx, { id, version, findings, factors, byId }) {
  const [r] = await tx.$queryRaw`
    UPDATE qa_incident SET status = 'FINDINGS_RECORDED', version = version + 1, findings = ${findings}, contributing_factors = ${factors}::text[], findings_by_staff_id = ${byId}::uuid, findings_at = now()
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'INVESTIGATING' RETURNING id`;
  return r ?? null;
}
export async function closeIncident(tx, { id, version, note, byId }) {
  const [r] = await tx.$queryRaw`
    UPDATE qa_incident SET status = 'CLOSED', version = version + 1, closure_note = ${note}, closed_by_staff_id = ${byId}::uuid, closed_at = now()
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'FINDINGS_RECORDED' RETURNING id`;
  return r ?? null;
}
export async function declineIncident(tx, { id, version, reason, duplicateOfId }) {
  const [r] = await tx.$queryRaw`
    UPDATE qa_incident SET status = 'DECLINED', version = version + 1, declined_reason = ${reason}, duplicate_of_id = ${duplicateOfId}::uuid
     WHERE id = ${id}::uuid AND version = ${version} AND status IN ('REPORTED', 'INVESTIGATING') RETURNING id`;
  return r ?? null;
}
export async function incidentExists(db, id) {
  const [r] = await db.$queryRaw`SELECT 1 AS one FROM qa_incident WHERE id = ${id}::uuid`;
  return r !== undefined;
}

export async function insertAction(tx, { incidentId, description, ownerId, dueOn }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO qa_incident_action (incident_id, description, owner_staff_id, due_on) VALUES (${incidentId}::uuid, ${description}, ${ownerId}::uuid, ${dueOn}::date) RETURNING id::text AS id`;
  return r.id;
}
/** The action's incident id (to lock the incident first, as every action change does), or null. */
export async function incidentIdOfAction(db, actionId) {
  const [r] = await db.$queryRaw`SELECT incident_id::text AS id FROM qa_incident_action WHERE id = ${actionId}::uuid`;
  return r?.id ?? null;
}
export async function lockAction(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT a.id::text AS id, a.incident_id::text AS "incidentId", a.status, a.version, a.owner_staff_id::text AS "ownerId" FROM qa_incident_action a WHERE a.id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}
export async function markActionDone(tx, { id, version, note }) {
  const [r] = await tx.$queryRaw`UPDATE qa_incident_action SET status = 'DONE', version = version + 1, done_note = ${note}, done_at = now() WHERE id = ${id}::uuid AND version = ${version} AND status = 'OPEN' RETURNING id`;
  return r ?? null;
}
export async function dropAction(tx, { id, version, reason, byId }) {
  const [r] = await tx.$queryRaw`
    UPDATE qa_incident_action SET status = 'DROPPED', version = version + 1, dropped_reason = ${reason}, dropped_by_staff_id = ${byId}::uuid WHERE id = ${id}::uuid AND version = ${version} AND status = 'OPEN' RETURNING id`;
  return r ?? null;
}

// ---- One incident, whole: the rows the view per viewer is cut from
/** The incident with every name (the reporter's too: the view decides who sees it), or null. */
export async function incidentRow(db, id) {
  const [r] = await db.$queryRaw`
    SELECT i.id::text AS id, i.number, i.status, i.category, i.unit_id::text AS "unitId", u.name AS "unitName", i.version, i.reported_at AS "reportedAt", i.occurred_at AS "occurredAt",
           i.description, i.immediate_action AS "immediateAction", i.reporter_harm AS "reporterHarm", i.closure_note AS "closureNote",
           i.patient_id::text AS "patientId", p.uhid AS "patientUhid", p.full_name AS "patientName", i.patient_uhid_entered AS "uhidEntered",
           i.graded_harm AS "gradedHarm", i.graded_category AS "gradedCategory", i.graded_by_staff_id::text AS "gradedById", gs.full_name AS "gradedByName", i.graded_at AS "gradedAt",
           i.serious, i.investigator_staff_id::text AS "investigatorId", inv.full_name AS "investigatorName", i.investigation_due_on::text AS "investigationDueOn",
           i.findings, i.contributing_factors AS "contributingFactors", i.findings_by_staff_id::text AS "findingsById", fs.full_name AS "findingsByName", i.findings_at AS "findingsAt",
           i.closed_by_staff_id::text AS "closedById", cs.full_name AS "closedByName", i.closed_at AS "closedAt", i.declined_reason AS "declinedReason",
           i.duplicate_of_id::text AS "duplicateOfId", dup.number AS "duplicateOfNumber", i.reported_by_staff_id::text AS "reportedById", rs.full_name AS "reportedByName"
      FROM qa_incident i
      JOIN unit u ON u.id = i.unit_id JOIN staff rs ON rs.id = i.reported_by_staff_id
      LEFT JOIN patient p ON p.id = i.patient_id LEFT JOIN staff gs ON gs.id = i.graded_by_staff_id LEFT JOIN staff inv ON inv.id = i.investigator_staff_id
      LEFT JOIN staff fs ON fs.id = i.findings_by_staff_id LEFT JOIN staff cs ON cs.id = i.closed_by_staff_id LEFT JOIN qa_incident dup ON dup.id = i.duplicate_of_id
     WHERE i.id = ${id}::uuid`;
  return r ?? null;
}

export function actionsOf(db, incidentId) {
  return db.$queryRaw`
    SELECT a.id::text AS id, a.version, a.description, a.owner_staff_id::text AS "ownerId", o.full_name AS "ownerName", a.due_on::text AS "dueOn", a.status,
           a.done_at AS "doneAt", a.done_note AS "doneNote", a.dropped_reason AS "droppedReason"
      FROM qa_incident_action a JOIN staff o ON o.id = a.owner_staff_id WHERE a.incident_id = ${incidentId}::uuid ORDER BY a.created_at, a.id`;
}

export function eventsOf(db, incidentId) {
  return db.$queryRaw`
    SELECT e.id::text AS id, e.kind, e.at, e.by_staff_id::text AS "byId", s.full_name AS "byName", e.note
      FROM qa_incident_event e JOIN staff s ON s.id = e.by_staff_id WHERE e.incident_id = ${incidentId}::uuid ORDER BY e.at, e.created_at, e.id`;
}

// ---- Lists. Every list is scoped to what the caller may see by its own WHERE clause (their reports, their investigations, their actions, or everything for a read holder).
const OVERDUE_INVESTIGATION = (today) => Prisma.sql`(i.status = 'INVESTIGATING' AND i.investigation_due_on < ${today}::date)`;

/** My reports, newest first: keyset on (reported_at, id) descending. `after` is { k: microsecond instant, id }. */
export async function mineRows(db, { staffId, status, after, limit }) {
  const afterSql = after === null ? Prisma.empty : Prisma.sql`AND (i.reported_at, i.id) < (${after.k}::timestamptz, ${after.id}::uuid)`;
  const statusSql = status === undefined ? Prisma.empty : Prisma.sql`AND i.status = ${status}`;
  return db.$queryRaw`
    SELECT i.id::text AS id, i.number, i.reported_at AS "reportedAt", i.occurred_at AS "occurredAt", i.unit_id::text AS "unitId", u.name AS "unitName", i.category, i.status,
           i.closure_note AS "closureNote", ${INSTANT_KEY("i.reported_at")} AS "key"
      FROM qa_incident i JOIN unit u ON u.id = i.unit_id
     WHERE i.reported_by_staff_id = ${staffId}::uuid ${statusSql} ${afterSql}
     ORDER BY i.reported_at DESC, i.id DESC LIMIT ${limit}`;
}

/** The incidents I investigate and that are being investigated, by due date: keyset on (due date, id) ascending. */
export async function investigationRows(db, { staffId, after, limit }) {
  const afterSql = after === null ? Prisma.empty : Prisma.sql`AND (i.investigation_due_on, i.id) > (${after.k}::date, ${after.id}::uuid)`;
  return db.$queryRaw`
    SELECT i.id::text AS id, i.number, i.category, i.unit_id::text AS "unitId", u.name AS "unitName", i.status, i.reported_at AS "reportedAt",
           i.investigation_due_on::text AS "investigationDueOn", i.investigation_due_on::text AS "key"
      FROM qa_incident i JOIN unit u ON u.id = i.unit_id
     WHERE i.investigator_staff_id = ${staffId}::uuid AND i.status = 'INVESTIGATING' ${afterSql}
     ORDER BY i.investigation_due_on, i.id LIMIT ${limit}`;
}

/** The open actions I own on incidents still being worked, by due date: keyset on (due date, id) ascending. Only the incident's number, category, unit and status are read. */
export async function myActionRows(db, { staffId, after, limit }) {
  const afterSql = after === null ? Prisma.empty : Prisma.sql`AND (a.due_on, a.id) > (${after.k}::date, ${after.id}::uuid)`;
  return db.$queryRaw`
    SELECT a.id::text AS id, a.version, a.description, a.due_on::text AS "dueOn", a.status, a.due_on::text AS "key",
           i.id::text AS "incidentId", i.number, i.category, i.status AS "incidentStatus", i.unit_id::text AS "unitId", u.name AS "unitName"
      FROM qa_incident_action a JOIN qa_incident i ON i.id = a.incident_id JOIN unit u ON u.id = i.unit_id
     WHERE a.owner_staff_id = ${staffId}::uuid AND a.status = 'OPEN' AND i.status NOT IN ('CLOSED', 'DECLINED') ${afterSql}
     ORDER BY a.due_on, a.id LIMIT ${limit}`;
}

/** The Incidents page (quality.incident.read): filters are enums, ids and dates only. The report's date is the hospital date. Newest first: keyset on (reported_at, id). */
export async function searchRows(db, { f, today, after, limit }) {
  const where = [Prisma.sql`true`];
  if (f.status !== undefined) where.push(Prisma.sql`i.status = ${f.status}`);
  if (f.category !== undefined) where.push(Prisma.sql`i.category = ${f.category}`);
  if (f.unitId !== undefined) where.push(Prisma.sql`i.unit_id = ${f.unitId}::uuid`);
  if (f.serious !== undefined) where.push(Prisma.sql`i.serious = ${f.serious}`);
  if (f.overdue === true) where.push(OVERDUE_INVESTIGATION(today));
  if (f.overdue === false) where.push(Prisma.sql`NOT ${OVERDUE_INVESTIGATION(today)}`);
  if (f.from !== undefined) where.push(Prisma.sql`public.hospital_date(i.reported_at) BETWEEN ${f.from}::date AND ${f.to}::date`);
  if (after !== null) where.push(Prisma.sql`(i.reported_at, i.id) < (${after.k}::timestamptz, ${after.id}::uuid)`);
  return db.$queryRaw`
    SELECT i.id::text AS id, i.number, i.reported_at AS "reportedAt", i.occurred_at AS "occurredAt", i.unit_id::text AS "unitId", u.name AS "unitName", i.category,
           i.reporter_harm AS "reporterHarm", i.graded_harm AS "gradedHarm", i.serious, i.status, i.reported_by_staff_id::text AS "reportedById", rs.full_name AS "reportedByName",
           i.investigator_staff_id::text AS "investigatorId", inv.full_name AS "investigatorName", i.investigation_due_on::text AS "investigationDueOn",
           (SELECT count(*)::int FROM qa_incident_action a WHERE a.incident_id = i.id AND a.status = 'OPEN') AS "openActions",
           (SELECT count(*)::int FROM qa_incident_action a WHERE a.incident_id = i.id AND a.status = 'OPEN' AND a.due_on < ${today}::date) AS "overdueActions",
           ${INSTANT_KEY("i.reported_at")} AS "key"
      FROM qa_incident i JOIN unit u ON u.id = i.unit_id JOIN staff rs ON rs.id = i.reported_by_staff_id LEFT JOIN staff inv ON inv.id = i.investigator_staff_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY i.reported_at DESC, i.id DESC LIMIT ${limit}`;
}

/**
 * The actions list (quality.incident.read): OVERDUE and OPEN are the open actions of incidents still being worked (OVERDUE: due before the hospital date), oldest due first; DONE are the done ones,
 * the latest due first. Keyset on (due date, id) in the direction of the order.
 */
export async function actionListRows(db, { filter, today, after, limit }) {
  const done = filter === "DONE";
  const where = [done ? Prisma.sql`a.status = 'DONE'` : Prisma.sql`a.status = 'OPEN' AND i.status NOT IN ('CLOSED', 'DECLINED')`];
  if (filter === "OVERDUE") where.push(Prisma.sql`a.due_on < ${today}::date`);
  if (after !== null) where.push(done ? Prisma.sql`(a.due_on, a.id) < (${after.k}::date, ${after.id}::uuid)` : Prisma.sql`(a.due_on, a.id) > (${after.k}::date, ${after.id}::uuid)`);
  const order = done ? Prisma.sql`a.due_on DESC, a.id DESC` : Prisma.sql`a.due_on, a.id`;
  return db.$queryRaw`
    SELECT a.id::text AS id, a.version, a.description, a.owner_staff_id::text AS "ownerId", o.full_name AS "ownerName", a.due_on::text AS "dueOn", a.status, a.due_on::text AS "key",
           i.id::text AS "incidentId", i.number, i.category, i.unit_id::text AS "unitId", u.name AS "unitName"
      FROM qa_incident_action a JOIN qa_incident i ON i.id = a.incident_id JOIN unit u ON u.id = i.unit_id JOIN staff o ON o.id = a.owner_staff_id
     WHERE ${Prisma.join(where, " AND ")} ORDER BY ${order} LIMIT ${limit}`;
}

// ---- Counts
/** What a read holder's menu shows: incidents to grade, investigations past their due date, open actions past theirs (the hospital date). */
export async function readerCounts(db, today) {
  const [r] = await db.$queryRaw`
    SELECT (SELECT count(*)::int FROM qa_incident WHERE status = 'REPORTED') AS "toGrade",
           (SELECT count(*)::int FROM qa_incident i WHERE ${OVERDUE_INVESTIGATION(today)}) AS "overdueInvestigations",
           (SELECT count(*)::int FROM qa_incident_action a JOIN qa_incident i ON i.id = a.incident_id
             WHERE a.status = 'OPEN' AND a.due_on < ${today}::date AND i.status NOT IN ('CLOSED', 'DECLINED')) AS "overdueActions"`;
  return r;
}

/** My open work: incidents I investigate that are being investigated, and the open actions I own on incidents still being worked. */
export async function myWorkCounts(db, staffId) {
  const [r] = await db.$queryRaw`
    SELECT (SELECT count(*)::int FROM qa_incident WHERE investigator_staff_id = ${staffId}::uuid AND status = 'INVESTIGATING') AS "toInvestigate",
           (SELECT count(*)::int FROM qa_incident_action a JOIN qa_incident i ON i.id = a.incident_id
             WHERE a.owner_staff_id = ${staffId}::uuid AND a.status = 'OPEN' AND i.status NOT IN ('CLOSED', 'DECLINED')) AS "myActions"`;
  return r;
}
