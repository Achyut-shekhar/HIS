// Renewals: what expires, the alerts, and their acknowledgement (slice 31, Hospital HR 7, spec E3). Every value is bound as a parameter. Dates come back as YYYY-MM-DD text.
// `today` is always passed in (the run date of the job, or the hospital date of the app clock), never read from the database, so a test can move it. The "renewed" rules below are
// the one definition for the list, the job's raising and the job's resolving.
//   - a registration is renewed by ANOTHER verified, unrevoked registration of the same profession, entered under the person's present name, that is current today and lasts longer
//     (valid_until null or later), the same sense as "current" in R10 (platform/authz/registrations.js);
//   - a certificate is renewed by a LATER unvoided completion of the same course; a voided completion no longer stands, so it needs no renewal.
import { Prisma } from "@prisma/client";
import { staffInScopeSql } from "../training/scope.js";

const ALIVE = Prisma.sql`('ACTIVE', 'NOTICE')`;

/** SQL: registration alias `r` (with staff alias `st`) is renewed on `today`. */
export const registrationRenewedSql = (today) => Prisma.sql`EXISTS (
  SELECT 1 FROM professional_registration n
   WHERE n.staff_id = r.staff_id AND n.profession = r.profession AND n.id <> r.id AND n.verified_at IS NOT NULL AND n.revoked_at IS NULL AND n.registered_name = st.full_name
     AND (n.valid_until IS NULL OR (n.valid_until >= ${today}::date AND n.valid_until > r.valid_until)))`;
/** SQL: completion alias `k` has a later unvoided completion of the same course. */
export const certificateRenewedSql = Prisma.sql`EXISTS (
  SELECT 1 FROM hr_training_completion n
   WHERE n.staff_id = k.staff_id AND n.course_id = k.course_id AND n.id <> k.id AND n.voided_at IS NULL AND (n.completed_on, n.created_at) > (k.completed_on, k.created_at))`;
/** SQL: the course of completion alias `k` is mandatory for the person `st` (an active requirement for everyone or the designation, an active course). */
const mandatorySql = Prisma.sql`EXISTS (
  SELECT 1 FROM hr_training_requirement q JOIN hr_training_course c ON c.id = q.course_id AND c.active
   WHERE q.course_id = k.course_id AND q.active AND (q.designation_id IS NULL OR q.designation_id = st.designation_id))`;

// ---- The job
/** Registrations and certificates that reach a threshold on `today`, with the thresholds already raised and the latest raise date. */
export async function candidates(tx, today) {
  const regs = await tx.$queryRaw`
    SELECT r.id::text AS "subjectId", r.staff_id::text AS "staffId", r.valid_until::text AS "validUntil",
           coalesce((SELECT array_agg(a.threshold::text) FROM hr_renewal_alert a WHERE a.kind = 'REGISTRATION' AND a.subject_id = r.id), ARRAY[]::text[]) AS raised,
           (SELECT max(a.raised_on)::text FROM hr_renewal_alert a WHERE a.kind = 'REGISTRATION' AND a.subject_id = r.id) AS "previousRunDate"
      FROM professional_registration r JOIN staff st ON st.id = r.staff_id
     WHERE r.verified_at IS NOT NULL AND r.revoked_at IS NULL AND r.valid_until IS NOT NULL AND st.status IN ${ALIVE}
       AND r.valid_until <= (${today}::date + 60) AND NOT ${registrationRenewedSql(today)}
     ORDER BY r.id`;
  const certs = await tx.$queryRaw`
    SELECT k.id::text AS "subjectId", k.staff_id::text AS "staffId", k.valid_until::text AS "validUntil",
           coalesce((SELECT array_agg(a.threshold::text) FROM hr_renewal_alert a WHERE a.kind = 'CERTIFICATE' AND a.subject_id = k.id), ARRAY[]::text[]) AS raised,
           (SELECT max(a.raised_on)::text FROM hr_renewal_alert a WHERE a.kind = 'CERTIFICATE' AND a.subject_id = k.id) AS "previousRunDate"
      FROM hr_training_completion k JOIN staff st ON st.id = k.staff_id
     WHERE k.voided_at IS NULL AND k.valid_until IS NOT NULL AND st.status IN ${ALIVE} AND k.valid_until <= (${today}::date + 30)
       AND ${mandatorySql} AND NOT ${certificateRenewedSql}
     ORDER BY k.id`;
  return [
    ...regs.map((r) => ({ ...r, kind: "REGISTRATION" })),
    ...certs.map((r) => ({ ...r, kind: "CERTIFICATE" })),
  ];
}
/** Raises one threshold; 1 when it was new, 0 when it was already raised (a second run, or a racing one). */
export function raise(tx, { kind, subjectId, staffId, threshold, validUntil, today }) {
  return tx.$executeRaw`
    INSERT INTO hr_renewal_alert (kind, subject_id, staff_id, threshold, valid_until, raised_on)
    VALUES (${kind}::hr_renewal_kind, ${subjectId}::uuid, ${staffId}::uuid, ${threshold}::hr_renewal_threshold, ${validUntil}::date, ${today}::date)
    ON CONFLICT (kind, subject_id, threshold) DO NOTHING`;
}
/** Resolves the open alerts of renewed subjects (and of certificates that were voided). Returns how many. */
export function resolveRenewed(tx, today) {
  return tx.$executeRaw`
    UPDATE hr_renewal_alert a SET resolved_on = ${today}::date
     WHERE a.resolved_on IS NULL AND (
       (a.kind = 'REGISTRATION' AND EXISTS (SELECT 1 FROM professional_registration r JOIN staff st ON st.id = r.staff_id WHERE r.id = a.subject_id AND ${registrationRenewedSql(today)}))
       OR (a.kind = 'CERTIFICATE' AND EXISTS (SELECT 1 FROM hr_training_completion k WHERE k.id = a.subject_id AND (k.voided_at IS NOT NULL OR ${certificateRenewedSql}))))`;
}

// ---- The Renewals list
/** Everything that expires within `withinDays` or has expired and is not renewed, for people who work here, inside the scope. */
const EXPIRING = ({ today, withinDays }) => Prisma.sql`
  SELECT 'REGISTRATION'::text AS kind, r.id AS subject_id, r.staff_id, r.valid_until,
         CASE r.profession::text WHEN 'MEDICAL' THEN 'Medical' WHEN 'NURSING' THEN 'Nursing' ELSE 'Pharmacy' END AS label
    FROM professional_registration r JOIN staff st ON st.id = r.staff_id
   WHERE r.verified_at IS NOT NULL AND r.revoked_at IS NULL AND r.valid_until IS NOT NULL AND st.status IN ${ALIVE}
     AND r.valid_until <= (${today}::date + ${withinDays}::int) AND NOT ${registrationRenewedSql(today)}
  UNION ALL
  SELECT 'CERTIFICATE'::text, k.id, k.staff_id, k.valid_until, c.name
    FROM hr_training_completion k JOIN staff st ON st.id = k.staff_id JOIN hr_training_course c ON c.id = k.course_id
   WHERE k.voided_at IS NULL AND k.valid_until IS NOT NULL AND st.status IN ${ALIVE} AND k.valid_until <= (${today}::date + ${withinDays}::int)
     AND ${mandatorySql} AND NOT ${certificateRenewedSql}`;

/** A page by days left (fewest first), then name, then subject. `after` = { validUntil, name, id }. */
export function renewalRows(db, { scope, today, kind, departmentId, designationId, withinDays, state, after, limit }) {
  return db.$queryRaw`
    SELECT x.kind, x.subject_id::text AS "subjectId", x.label, x.valid_until::text AS "validUntil", (x.valid_until - ${today}::date) AS "daysLeft",
           st.id::text AS "staffId", st.full_name AS "fullName", st.employee_no AS "employeeNo", d.name AS designation, dp.name AS department,
           (SELECT a.id::text FROM hr_renewal_alert a WHERE a.kind::text = x.kind AND a.subject_id = x.subject_id ORDER BY a.threshold DESC LIMIT 1) AS "alertId"
      FROM (${EXPIRING({ today, withinDays })}) x
      JOIN staff st ON st.id = x.staff_id JOIN designation d ON d.id = st.designation_id LEFT JOIN department dp ON dp.id = st.department_id
     WHERE ${staffInScopeSql(scope)}
       AND (${kind}::text IS NULL OR x.kind = ${kind}::text)
       AND (${departmentId}::uuid IS NULL OR st.department_id = ${departmentId}::uuid)
       AND (${designationId}::uuid IS NULL OR st.designation_id = ${designationId}::uuid)
       AND (${state}::text = 'ALL' OR (${state}::text = 'EXPIRED' AND x.valid_until < ${today}::date) OR (${state}::text = 'EXPIRING' AND x.valid_until >= ${today}::date))
       AND (${after?.id ?? null}::uuid IS NULL OR (x.valid_until, st.full_name, x.subject_id) > (${after?.validUntil ?? null}::date, ${after?.name ?? null}::text, ${after?.id ?? null}::uuid))
     ORDER BY x.valid_until, st.full_name, x.subject_id
     LIMIT ${limit}::int`;
}

// ---- The alerts
const ALERT = Prisma.sql`
  a.id::text AS id, a.kind::text AS kind, a.subject_id::text AS "subjectId", a.threshold::text AS threshold, a.valid_until::text AS "validUntil", a.raised_on::text AS "raisedOn",
  a.resolved_on::text AS "resolvedOn", a.acknowledged_at AS "acknowledgedAt", a.ack_note AS "ackNote", his_user_staff_name(a.acknowledged_by_id) AS "acknowledgedByName",
  st.id::text AS "staffId", st.full_name AS "fullName", st.employee_no AS "employeeNo", d.name AS designation, dp.name AS department,
  CASE a.kind::text WHEN 'REGISTRATION' THEN (SELECT CASE r.profession::text WHEN 'MEDICAL' THEN 'Medical' WHEN 'NURSING' THEN 'Nursing' ELSE 'Pharmacy' END FROM professional_registration r WHERE r.id = a.subject_id)
                    ELSE (SELECT c.name FROM hr_training_completion k JOIN hr_training_course c ON c.id = k.course_id WHERE k.id = a.subject_id) END AS label`;
const ALERT_FROM = Prisma.sql`hr_renewal_alert a JOIN staff st ON st.id = a.staff_id JOIN designation d ON d.id = st.designation_id LEFT JOIN department dp ON dp.id = st.department_id`;

/** A page of alerts, newest first. `after` = { raisedOn, id }. */
export function alertRows(db, { scope, kind, threshold, acknowledgement, openOnly, after, limit }) {
  return db.$queryRaw`
    SELECT ${ALERT} FROM ${ALERT_FROM}
     WHERE ${staffInScopeSql(scope)}
       AND (${kind}::text IS NULL OR a.kind::text = ${kind}::text)
       AND (${threshold}::text IS NULL OR a.threshold::text = ${threshold}::text)
       AND (${openOnly}::boolean IS FALSE OR a.resolved_on IS NULL)
       AND (${acknowledgement}::text = 'ALL'
            OR (${acknowledgement}::text = 'WAITING' AND a.kind = 'REGISTRATION' AND a.threshold = 'EXPIRED' AND a.acknowledged_at IS NULL)
            OR (${acknowledgement}::text = 'ACKNOWLEDGED' AND a.acknowledged_at IS NOT NULL))
       AND (${after?.id ?? null}::uuid IS NULL OR (a.raised_on, a.id) < (${after?.raisedOn ?? null}::date, ${after?.id ?? null}::uuid))
     ORDER BY a.raised_on DESC, a.id DESC
     LIMIT ${limit}::int`;
}
/** Expired registration reports not yet acknowledged (resolved or not: renewing does not acknowledge the report), inside the scope. */
export async function waitingCount(db, scope) {
  const [row] = await db.$queryRaw`
    SELECT count(*)::int AS n FROM ${ALERT_FROM}
     WHERE a.kind = 'REGISTRATION' AND a.threshold = 'EXPIRED' AND a.acknowledged_at IS NULL AND ${staffInScopeSql(scope)}`;
  return row.n;
}
export async function findAlert(db, scope, id) {
  const [row] = await db.$queryRaw`SELECT ${ALERT} FROM ${ALERT_FROM} WHERE a.id = ${id}::uuid AND ${staffInScopeSql(scope)}`;
  return row ?? null;
}
/** Locks the alert row first so two acknowledgements are counted one after the other. */
export async function lockAlert(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT a.id::text AS id, a.staff_id::text AS "staffId", a.kind::text AS kind, a.threshold::text AS threshold, a.acknowledged_at AS "acknowledgedAt"
      FROM hr_renewal_alert a WHERE a.id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}
export function acknowledge(tx, id, note) {
  return tx.$executeRaw`
    UPDATE hr_renewal_alert SET acknowledged_by_id = his_current_user_id(), acknowledged_at = now(), ack_note = ${note} WHERE id = ${id}::uuid AND acknowledged_at IS NULL`;
}
