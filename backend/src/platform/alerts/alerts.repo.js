// The alert engine's SQL (slice 34). Instants go in as Dates (the app clock's, so a clock test moves them) and come back as Dates, and as text ("Key") where a cursor needs the database's microseconds.
// The rules written once more in SQL here (the escalation candidates, the Overdue filter) mirror shared/src/alert-rules.js: a level is due AT or after its deadline (<=), and a level with no
// deadline shows Overdue TOP_LEVEL_OVERDUE_MINUTES after it started; test/alerts.test.js proves the two agree at the edges. The guards (HIS42) are the backstop for every rule the services check first.
import { Prisma } from "@prisma/client";
import { ALERT_KIND_CODES, TOP_LEVEL_OVERDUE_MINUTES, lastLevel } from "@his/shared/alert-rules";

export const LOCK_TIMEOUT = "5s";
export const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

// ---- Settings
/** Every version of the acknowledgement time of `kind`, oldest first (ties: the later insert last), as the shared ackMinutesInForce wants them. */
export function settingVersions(db, kind) {
  return db.$queryRaw`
    SELECT id::text AS id, kind, level, minutes, effective_from AS "effectiveFrom"
      FROM alert_ack_setting WHERE kind = ${kind} ORDER BY effective_from, created_at, id`;
}

export function allSettingVersions(db) {
  return db.$queryRaw`
    SELECT s.id::text AS id, s.kind, s.level, s.minutes, s.effective_from AS "effectiveFrom", s.reason, s.set_by_staff_id::text AS "setById", st.full_name AS "setByName"
      FROM alert_ack_setting s LEFT JOIN staff st ON st.id = s.set_by_staff_id
     ORDER BY s.effective_from, s.created_at, s.id`;
}

export async function insertSetting(tx, { kind, level, minutes, effectiveFrom, reason, setById }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO alert_ack_setting (kind, level, minutes, effective_from, reason, set_by_staff_id)
    VALUES (${kind}, ${level}::int, ${minutes}::int, ${effectiveFrom}::timestamptz, ${reason}, ${setById}::uuid) RETURNING id::text AS id`;
  return r.id;
}

// ---- Raising, escalating, settling
export async function openAlertOf(db, { kind, sourceId }) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM alert WHERE kind = ${kind} AND source_id = ${sourceId}::uuid AND status = 'OPEN'`;
  return r?.id ?? null;
}

/** The newest alert of a source, whatever its status (the id), or null. */
export async function latestAlertOf(db, { kind, sourceId }) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM alert WHERE kind = ${kind} AND source_id = ${sourceId}::uuid ORDER BY raised_at DESC, id DESC LIMIT 1`;
  return r?.id ?? null;
}

/** Inserts the level-1 row; the id, or null when the source already has an open alert of this kind (the partial unique index; nothing is raised, nothing fails). */
export async function insertAlert(tx, a) {
  const rows = await tx.$queryRaw`
    INSERT INTO alert (kind, severity, source_kind, source_id, patient_id, unit_id, department_id, named_staff_id, title, raised_at, level, level_started_at, level_due_at, setting_version_id)
    VALUES (${a.kind}, ${a.severity}, ${a.sourceKind}, ${a.sourceId}::uuid, ${a.patientId}::uuid, ${a.unitId}::uuid, ${a.departmentId}::uuid, ${a.namedStaffId}::uuid, ${a.title},
            ${a.now}::timestamptz, 1, ${a.now}::timestamptz, ${a.levelDueAt}::timestamptz, ${a.settingVersionId}::uuid)
    ON CONFLICT (kind, source_id) WHERE status = 'OPEN' DO NOTHING
    RETURNING id::text AS id`;
  return rows[0]?.id ?? null;
}

/** An event of the timeline. `by` is the staff id, 'ACTOR' for the signed-in person's own staff record (null for the job), or null. */
export function insertEvent(tx, { alertId, kind, level = null, at, by = null, note = null }) {
  if (by === "ACTOR") {
    return tx.$executeRaw`
      INSERT INTO alert_event (alert_id, kind, level, at, by_staff_id, note)
      VALUES (${alertId}::uuid, ${kind}, ${level}::int, ${at}::timestamptz, public.his_user_staff_id(public.his_current_user_id()), ${note})`;
  }
  return tx.$executeRaw`
    INSERT INTO alert_event (alert_id, kind, level, at, by_staff_id, note) VALUES (${alertId}::uuid, ${kind}, ${level}::int, ${at}::timestamptz, ${by}::uuid, ${note})`;
}

export async function insertRecipients(tx, { alertId, level, staffIds, at }) {
  if (staffIds.length === 0) return 0;
  return tx.$executeRaw`
    INSERT INTO alert_recipient (alert_id, level, staff_id, added_at)
    SELECT ${alertId}::uuid, ${level}::int, s, ${at}::timestamptz FROM unnest(${staffIds}::uuid[]) AS s
    ON CONFLICT (alert_id, staff_id) DO NOTHING`;
}

/** Moves an OPEN alert to its next level (the guard wants level + 1). */
export function advanceLevel(tx, { alertId, level, startedAt, dueAt, settingVersionId }) {
  return tx.$executeRaw`
    UPDATE alert SET level = ${level}::int, level_started_at = ${startedAt}::timestamptz, level_due_at = ${dueAt}::timestamptz, setting_version_id = ${settingVersionId}::uuid, version = version + 1
     WHERE id = ${alertId}::uuid AND status = 'OPEN' AND level = ${level - 1}::int`;
}

/**
 * Who is told at a level, as staff ids (sorted): a member of staff who has not left (ACTIVE or NOTICE), with a live login, and
 *   NAMED             the named person;
 *   ROLE_HOLDERS      a live grant (not revoked, not expired) of one of `roles`, hospital-wide or for the alert's unit (a grant for another unit counts for nothing; with no unit on the alert only a hospital-wide one);
 *   DEPARTMENT_HEADS  the same, and the staff record is in the alert's department.
 * A grant of a role that needs a registration (a head of department) counts only while the person holds a current verified one (as at sign-in, HIS10).
 */
export async function resolveRecipients(tx, { type, roles, alert, now }) {
  if (type === "NAMED") {
    if (!alert.namedStaffId) return [];
    const rows = await tx.$queryRaw`
      SELECT s.id::text AS id FROM staff s
       WHERE s.id = ${alert.namedStaffId}::uuid AND s.status IN ('ACTIVE', 'NOTICE')
         AND EXISTS (SELECT 1 FROM app_user u WHERE u.staff_id = s.id AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > ${now}::timestamptz))`;
    return rows.map((r) => r.id);
  }
  if (type === "DEPARTMENT_HEADS" && !alert.departmentId) return [];
  const department = type === "DEPARTMENT_HEADS" ? Prisma.sql`AND s.department_id = ${alert.departmentId}::uuid` : Prisma.empty;
  const rows = await tx.$queryRaw`
    SELECT DISTINCT s.id::text AS id
      FROM user_role ur
      JOIN role r ON r.id = ur.role_id
      JOIN app_user u ON u.id = ur.user_id AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > ${now}::timestamptz)
      JOIN staff s ON s.id = u.staff_id AND s.status IN ('ACTIVE', 'NOTICE')
     WHERE r.code = ANY(${roles}::text[])
       AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > ${now}::timestamptz)
       AND (ur.unit_id IS NULL OR (${alert.unitId}::uuid IS NOT NULL AND ur.unit_id = ${alert.unitId}::uuid))
       AND (r.required_profession IS NULL OR public.his_staff_has_current_registration(s.id, r.required_profession))
       ${department}
     ORDER BY 1`;
  return rows.map((r) => r.id);
}

/** Open alerts whose level deadline has been reached (<=, the shared isLevelDue) and that have a level above (the shared nextLevel), oldest deadline first. */
export function escalationCandidates(db, now, limit) {
  const top = Prisma.join(ALERT_KIND_CODES.map((k) => Prisma.sql`WHEN ${k} THEN ${lastLevel(k)}::int`), " ");
  return db.$queryRaw`
    SELECT a.id::text AS id FROM alert a
     WHERE a.status = 'OPEN' AND a.level_due_at IS NOT NULL AND a.level_due_at <= ${now}::timestamptz
       AND a.level < CASE a.kind ${top} ELSE 0 END
     ORDER BY a.level_due_at, a.id LIMIT ${limit}::int`;
}

const LOCKED = Prisma.sql`
  a.id::text AS id, a.kind, a.status, a.level, a.level_started_at AS "levelStartedAt", a.level_due_at AS "levelDueAt", a.unit_id::text AS "unitId",
  a.department_id::text AS "departmentId", a.named_staff_id::text AS "namedStaffId", a.version`;

/** The alert locked for escalation, or null when another transaction holds it (the next run takes it) or it is gone. */
export async function lockForEscalation(tx, id) {
  const [a] = await tx.$queryRaw`SELECT ${LOCKED} FROM alert a WHERE a.id = ${id}::uuid FOR UPDATE SKIP LOCKED`;
  return a ?? null;
}

/** The alert locked FOR UPDATE (waits up to the lock timeout), or null. */
export async function lockAlert(tx, id) {
  const [a] = await tx.$queryRaw`SELECT ${LOCKED} FROM alert a WHERE a.id = ${id}::uuid FOR UPDATE`;
  return a ?? null;
}

/** The OPEN alert of a source, locked, or null. */
export async function lockOpenOf(tx, { kind, sourceId }) {
  const [a] = await tx.$queryRaw`SELECT ${LOCKED} FROM alert a WHERE a.kind = ${kind} AND a.source_id = ${sourceId}::uuid AND a.status = 'OPEN' FOR UPDATE`;
  return a ?? null;
}

export function settle(tx, { alertId, reason, at }) {
  return tx.$executeRaw`
    UPDATE alert SET status = 'SETTLED', settled_at = ${at}::timestamptz, settled_reason = ${reason}, version = version + 1 WHERE id = ${alertId}::uuid AND status = 'OPEN'`;
}

/** An OPEN alert cancelled (the source moved on: a complaint reassigned to another department); no settled reason, as the constraint allows. */
export function cancel(tx, { alertId, at }) {
  return tx.$executeRaw`
    UPDATE alert SET status = 'CANCELLED', settled_at = ${at}::timestamptz, version = version + 1 WHERE id = ${alertId}::uuid AND status = 'OPEN'`;
}

export function acknowledge(tx, { alertId, staffId, at, note }) {
  return tx.$executeRaw`
    UPDATE alert SET status = 'ACKNOWLEDGED', acknowledged_by_staff_id = ${staffId}::uuid, acknowledged_at = ${at}::timestamptz, ack_note = ${note}, version = version + 1
     WHERE id = ${alertId}::uuid AND status = 'OPEN'`;
}

/** Whether the staff member was told of the alert (at a level reached) and has not left. */
export async function isLiveRecipient(db, alertId, staffId) {
  const [r] = await db.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM alert_recipient r JOIN staff s ON s.id = r.staff_id
                    WHERE r.alert_id = ${alertId}::uuid AND r.staff_id = ${staffId}::uuid AND s.status IN ('ACTIVE', 'NOTICE')) AS yes`;
  return r.yes;
}
export async function isRecipient(db, alertId, staffId) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM alert_recipient r WHERE r.alert_id = ${alertId}::uuid AND r.staff_id = ${staffId}::uuid) AS yes`;
  return r.yes;
}

// ---- Reads
const COLUMNS = Prisma.sql`
  a.id::text AS id, a.kind, a.severity, a.source_kind AS "sourceKind", a.source_id::text AS "sourceId", a.patient_id::text AS "patientId", p.uhid, p.full_name AS "patientName",
  a.unit_id::text AS "unitId", un.name AS "unitName", a.department_id::text AS "departmentId", dp.name AS "departmentName", a.named_staff_id::text AS "namedId", ns.full_name AS "namedName",
  a.title, a.raised_at AS "raisedAt", a.raised_at::text AS "raisedKey", a.level, a.level_started_at AS "levelStartedAt", a.level_due_at AS "levelDueAt", a.status,
  a.acknowledged_by_staff_id::text AS "ackById", ab.full_name AS "ackByName", a.acknowledged_at AS "acknowledgedAt", a.ack_note AS "ackNote",
  a.settled_at AS "settledAt", a.settled_reason AS "settledReason",
  NOT EXISTS (SELECT 1 FROM alert_recipient r WHERE r.alert_id = a.id) AS "noRecipientsAtAll",
  -- The outpatient visit a critical entry was ordered in (the Open button of a doctor who may not open the critical list); null for any other kind of source or an emergency or inpatient encounter.
  (SELECT e.id::text FROM encounter e WHERE e.type = 'OPD' AND e.id = CASE a.source_kind
      WHEN 'lab_critical_entry' THEN (SELECT l.encounter_id FROM lab_critical_entry l WHERE l.id = a.source_id)
      WHEN 'rad_critical_entry' THEN (SELECT c.encounter_id FROM rad_critical_entry c WHERE c.id = a.source_id) END) AS "visitId"`;
const FROM = Prisma.sql`
  FROM alert a
  LEFT JOIN patient p ON p.id = a.patient_id
  LEFT JOIN unit un ON un.id = a.unit_id
  LEFT JOIN department dp ON dp.id = a.department_id
  LEFT JOIN staff ns ON ns.id = a.named_staff_id
  LEFT JOIN staff ab ON ab.id = a.acknowledged_by_staff_id`;
const isMine = (staffId) => Prisma.sql`EXISTS (SELECT 1 FROM alert_recipient mr WHERE mr.alert_id = a.id AND mr.staff_id = ${staffId}::uuid)`;

export async function alertRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE a.id = ${id}::uuid`;
  return r ?? null;
}

export async function recipientsOf(db, alertId) {
  return db.$queryRaw`
    SELECT r.staff_id::text AS "staffId", s.full_name AS "fullName", d.name AS designation, r.level, r.added_at AS "addedAt"
      FROM alert_recipient r JOIN staff s ON s.id = r.staff_id LEFT JOIN designation d ON d.id = s.designation_id
     WHERE r.alert_id = ${alertId}::uuid ORDER BY r.level, s.full_name, r.staff_id`;
}

export async function eventsOf(db, alertId) {
  return db.$queryRaw`
    SELECT e.kind, e.level, e.at, e.by_staff_id::text AS "byId", s.full_name AS "byName", e.note
      FROM alert_event e LEFT JOIN staff s ON s.id = e.by_staff_id WHERE e.alert_id = ${alertId}::uuid ORDER BY e.at, e.created_at, e.id`;
}

export async function countOpenFor(db, staffId) {
  const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM alert a WHERE a.status = 'OPEN' AND ${isMine(staffId)}`;
  return r.n;
}

const keyed = (cursor) => (cursor ? Prisma.sql`AND (a.raised_at, a.id) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)` : Prisma.empty);

/** My alerts by tab (OPEN, ACKNOWLEDGED_BY_ME, LAST_7_DAYS); newest first, `limit` rows after the cursor { t, id }. */
export function mineRows(db, { staffId, tab, now, cursor, limit }) {
  const where =
    tab === "OPEN"
      ? Prisma.sql`a.status = 'OPEN' AND ${isMine(staffId)}`
      : tab === "ACKNOWLEDGED_BY_ME"
        ? Prisma.sql`a.acknowledged_by_staff_id = ${staffId}::uuid`
        : Prisma.sql`${isMine(staffId)} AND a.raised_at >= ${now}::timestamptz - interval '7 days'`;
  return db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE ${where} ${keyed(cursor)} ORDER BY a.raised_at DESC, a.id DESC LIMIT ${limit}::int`;
}

/** The overdue test as SQL: OPEN and the level's deadline reached, or (no deadline) TOP_LEVEL_OVERDUE_MINUTES since the level started. */
export const overdueSql = (now) => Prisma.sql`
  (a.status = 'OPEN' AND ((a.level_due_at IS NOT NULL AND a.level_due_at <= ${now}::timestamptz)
                       OR (a.level_due_at IS NULL AND a.level_started_at + make_interval(mins => ${TOP_LEVEL_OVERDUE_MINUTES}::int) <= ${now}::timestamptz)))`;

/** Every alert, filtered; `from` and `to` are hospital dates of the raise. */
export function searchRows(db, { kind, status, level, overdue, from, to, now, cursor, limit }) {
  const parts = [Prisma.sql`hospital_date(a.raised_at) BETWEEN ${from}::date AND ${to}::date`];
  if (kind) parts.push(Prisma.sql`a.kind = ${kind}`);
  if (status) parts.push(Prisma.sql`a.status = ${status}`);
  if (level) parts.push(Prisma.sql`a.level = ${level}::int`);
  if (overdue === true) parts.push(overdueSql(now));
  if (overdue === false) parts.push(Prisma.sql`NOT ${overdueSql(now)}`);
  return db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE ${Prisma.join(parts, " AND ")} ${keyed(cursor)} ORDER BY a.raised_at DESC, a.id DESC LIMIT ${limit}::int`;
}

/** The alerts raised on hospital dates from..to, with the level each was acknowledged at: the rows of the acknowledgement-times report. */
export function reportRows(db, { from, to }) {
  return db.$queryRaw`
    SELECT a.kind, a.status, a.raised_at AS "raisedAt", a.acknowledged_at AS "acknowledgedAt",
           (SELECT e.level FROM alert_event e WHERE e.alert_id = a.id AND e.kind = 'ACKNOWLEDGED' ORDER BY e.at DESC LIMIT 1) AS "ackLevel"
      FROM alert a WHERE hospital_date(a.raised_at) BETWEEN ${from}::date AND ${to}::date`;
}
