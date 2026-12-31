// Licences, statutory duties, alerts and the calendar's data (spec E4 to E6). Dates come back as YYYY-MM-DD text, instants as Dates. The flags, the next due dates, the alerts and the calendar
// are computed in JS with the shared rules (facilities-compliance-rules.js), never in SQL, so there is one reading of each rule; the only rules SQL states are the open-alert test below, which
// mirrors the shared hasLaterTerm, and the database guards of the migration (the backstop). Alert is open when:
//   a licence alert   the licence is ACTIVE, the alert's due date is the valid-until of one of its terms and no term starts after it   (shared hasLaterTerm)
//   a duty alert      the duty is active and its next due date is still the alert's due date
import { Prisma } from "@prisma/client";

const where = (parts) => (parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, " AND ")}` : Prisma.empty);

export async function hospitalToday(db) {
  const [row] = await db.$queryRaw`SELECT public.hospital_today()::text AS today`;
  return row.today;
}

// ---- Units, assets, staff
export async function unitIsActive(db, unitId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM unit WHERE id = ${unitId}::uuid AND active) AS yes`;
  return row.yes;
}
/** An asset that may be linked: it exists and is not retired. */
export async function assetIsLinkable(db, assetId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM fac_asset WHERE id = ${assetId}::uuid AND status <> 'RETIRED') AS yes`;
  return row.yes;
}
export const activeUnits = (db) => db.$queryRaw`SELECT id::text AS id, name FROM unit WHERE active ORDER BY name, id LIMIT 500`;
export function assetsByPrefix(db, q) {
  const like = `${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return db.$queryRaw`
    SELECT a.id::text AS id, a.code, a.name, a.kind::text AS kind, a.category::text AS category, a.status::text AS status
      FROM fac_asset a WHERE a.status <> 'RETIRED' AND (lower(a.name) LIKE ${like} OR lower(a.code) LIKE ${like}) ORDER BY a.name, a.id LIMIT 50`;
}

const OWNER_GRANT = Prisma.sql`
  EXISTS (SELECT 1 FROM app_user u JOIN user_role ur ON ur.user_id = u.id JOIN role_permission rp ON rp.role_id = ur.role_id AND rp.permission IN ('facilities.compliance.work', 'facilities.licence.manage')
           WHERE u.staff_id = s.id AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())
             AND ur.unit_id IS NULL AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now()))`;
/** One staff member as a possible owner: { active, mayOwn } or null when unknown. */
export async function ownerFacts(db, staffId) {
  const [row] = await db.$queryRaw`SELECT (s.status IN ('ACTIVE', 'NOTICE')) AS active, ${OWNER_GRANT} AS "mayOwn" FROM staff s WHERE s.id = ${staffId}::uuid`;
  return row ?? null;
}
/** Staff who may be named owner: active or serving notice, with a live login holding facilities.compliance.work or facilities.licence.manage hospital-wide. */
export const owners = (db) =>
  db.$queryRaw`
    SELECT s.id::text AS id, s.full_name AS "fullName", s.employee_no AS "employeeNo" FROM staff s
     WHERE s.status IN ('ACTIVE', 'NOTICE') AND ${OWNER_GRANT} ORDER BY s.full_name, s.id LIMIT 500`;
export async function staffByIds(db, ids) {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT s.id::text AS id, s.full_name AS "fullName", s.employee_no AS "employeeNo" FROM staff s WHERE s.id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r]));
}

// ---- Licences
const LICENCE = Prisma.sql`
  l.id::text AS id, l.kind::text AS kind, l.name, l.authority, l.unit_id::text AS "unitId", un.name AS "unitName",
  l.asset_id::text AS "assetId", a.code AS "assetCode", a.name AS "assetName", a.kind::text AS "assetKind", a.category::text AS "assetCategory", a.status::text AS "assetStatus",
  l.owner_id::text AS "ownerId", o.full_name AS "ownerName", o.employee_no AS "ownerNo", l.lead_days AS "leadDays", l.state::text AS state,
  l.surrendered_at AS "surrenderedAt", l.surrendered_by_id::text AS "surrenderedById", sb.full_name AS "surrenderedByName", sb.employee_no AS "surrenderedByNo",
  l.surrender_reason AS "surrenderReason", l.version`;
const LICENCE_FROM = Prisma.sql`
  FROM fac_licence l LEFT JOIN unit un ON un.id = l.unit_id LEFT JOIN fac_asset a ON a.id = l.asset_id LEFT JOIN staff o ON o.id = l.owner_id LEFT JOIN staff sb ON sb.id = l.surrendered_by_id`;
export async function licenceById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${LICENCE} ${LICENCE_FROM} WHERE l.id = ${id}::uuid`;
  return row ?? null;
}
/** The licence locked FOR UPDATE (a renewal, a term, an edit and a surrender queue behind each other), read after the wait. */
export async function lockLicence(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${LICENCE} ${LICENCE_FROM} WHERE l.id = ${id}::uuid FOR UPDATE OF l`;
  return row ?? null;
}
export function licenceRows(db, { q, kind, ownerId, state, ids }) {
  const parts = [];
  if (ids) parts.push(Prisma.sql`l.id = ANY(${ids}::uuid[])`);
  if (q) parts.push(Prisma.sql`strpos(lower(l.name), lower(${q})) > 0`);
  if (kind) parts.push(Prisma.sql`l.kind = ${kind}::fac_licence_kind`);
  if (ownerId) parts.push(Prisma.sql`l.owner_id = ${ownerId}::uuid`);
  if (state) parts.push(Prisma.sql`l.state = ${state}::fac_licence_state`);
  return db.$queryRaw`SELECT ${LICENCE} ${LICENCE_FROM} ${where(parts)} ORDER BY lower(l.name), l.id LIMIT 5000`;
}
/** The terms of these licences (all of them), with who recorded each. */
export function termsOf(db, licenceIds) {
  return db.$queryRaw`
    SELECT t.id::text AS id, t.licence_id::text AS "licenceId", t.licence_number AS "licenceNumber", t.valid_from::text AS "validFrom", t.valid_until::text AS "validUntil",
           t.no_expiry_reason AS "noExpiryReason", t.filed_at AS "filedAt", t.recorded_at AS "recordedAt", t.recorded_at::text AS "recordedAtKey",
           t.recorded_by_id::text AS "recordedById", s.full_name AS "recordedByName", s.employee_no AS "recordedByNo"
      FROM fac_licence_term t JOIN staff s ON s.id = t.recorded_by_id WHERE t.licence_id = ANY(${licenceIds}::uuid[]) ORDER BY t.valid_from DESC, t.id`;
}
export function renewalsOf(db, licenceIds) {
  return db.$queryRaw`
    SELECT r.id::text AS id, r.licence_id::text AS "licenceId", r.status::text AS status, r.applied_on::text AS "appliedOn", r.application_ref AS "applicationRef", r.note,
           r.started_at AS "startedAt", r.started_by_id::text AS "startedById", ss.full_name AS "startedByName", ss.employee_no AS "startedByNo",
           r.closed_at AS "closedAt", r.abandon_reason AS "abandonReason", r.term_id::text AS "termId"
      FROM fac_licence_renewal r JOIN staff ss ON ss.id = r.started_by_id WHERE r.licence_id = ANY(${licenceIds}::uuid[]) ORDER BY r.started_at DESC, r.id`;
}
export async function renewalById(db, id) {
  const [row] = await db.$queryRaw`SELECT r.id::text AS id, r.licence_id::text AS "licenceId", r.status::text AS status FROM fac_licence_renewal r WHERE r.id = ${id}::uuid`;
  return row ?? null;
}
export async function insertLicence(tx, l) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_licence (kind, name, authority, unit_id, asset_id, owner_id, lead_days)
    VALUES (${l.kind}::fac_licence_kind, ${l.name}, ${l.authority}, ${l.unitId}::uuid, ${l.assetId}::uuid, ${l.ownerId}::uuid, ${l.leadDays}::int) RETURNING id::text AS id`;
  return row.id;
}
export const updateLicence = (tx, l) =>
  tx.$executeRaw`
    UPDATE fac_licence SET kind = ${l.kind}::fac_licence_kind, name = ${l.name}, authority = ${l.authority}, unit_id = ${l.unitId}::uuid, asset_id = ${l.assetId}::uuid,
           lead_days = ${l.leadDays}::int, version = version + 1 WHERE id = ${l.id}::uuid AND version = ${l.version}::int`;
export const setLicenceOwner = (tx, { id, ownerId }) => tx.$executeRaw`UPDATE fac_licence SET owner_id = ${ownerId}::uuid, version = version + 1 WHERE id = ${id}::uuid`;
export const surrenderLicence = (tx, { id, staffId, reason }) =>
  tx.$executeRaw`
    UPDATE fac_licence SET state = 'SURRENDERED', surrendered_at = now(), surrendered_by_id = ${staffId}::uuid, surrender_reason = ${reason}, version = version + 1
     WHERE id = ${id}::uuid AND state = 'ACTIVE'`;
export async function insertTerm(tx, { licenceId, staffId, term }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_licence_term (licence_id, licence_number, valid_from, valid_until, no_expiry_reason, filed_at, recorded_by_id)
    VALUES (${licenceId}::uuid, ${term.licenceNumber}, ${term.validFrom}::date, ${term.validUntil}::date, ${term.noExpiryReason}, ${term.filedAt}, ${staffId}::uuid) RETURNING id::text AS id`;
  return row.id;
}
export async function insertRenewal(tx, { licenceId, staffId, appliedOn, applicationRef, note }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_licence_renewal (licence_id, applied_on, application_ref, note, started_by_id)
    VALUES (${licenceId}::uuid, ${appliedOn}::date, ${applicationRef}, ${note}, ${staffId}::uuid) RETURNING id::text AS id`;
  return row.id;
}
export const closeRenewalRenewed = (tx, { id, staffId, termId }) =>
  tx.$executeRaw`UPDATE fac_licence_renewal SET status = 'RENEWED', closed_at = now(), closed_by_id = ${staffId}::uuid, term_id = ${termId}::uuid WHERE id = ${id}::uuid AND status = 'OPEN'`;
export const closeRenewalAbandoned = (tx, { id, staffId, reason }) =>
  tx.$executeRaw`UPDATE fac_licence_renewal SET status = 'ABANDONED', closed_at = now(), closed_by_id = ${staffId}::uuid, abandon_reason = ${reason} WHERE id = ${id}::uuid AND status = 'OPEN'`;

// ---- Duties
const DUTY = Prisma.sql`
  d.id::text AS id, d.name, d.kind::text AS kind, d.unit_id::text AS "unitId", un.name AS "unitName",
  d.asset_id::text AS "assetId", a.code AS "assetCode", a.name AS "assetName", a.kind::text AS "assetKind", a.category::text AS "assetCategory", a.status::text AS "assetStatus",
  d.owner_id::text AS "ownerId", o.full_name AS "ownerName", o.employee_no AS "ownerNo", d.lead_days AS "leadDays", d.frequency_months AS "frequencyMonths", d.mode::text AS mode,
  d.first_due_on::text AS "firstDueOn", d.due_on::text AS "dueOn", d.active, d.deactivated_reason AS "deactivatedReason", d.version,
  (SELECT max(x.done_on)::text FROM fac_statutory_done x WHERE x.duty_id = d.id) AS "lastDoneOn"`;
const DUTY_FROM = Prisma.sql`FROM fac_statutory_duty d LEFT JOIN unit un ON un.id = d.unit_id LEFT JOIN fac_asset a ON a.id = d.asset_id LEFT JOIN staff o ON o.id = d.owner_id`;
export async function dutyById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${DUTY} ${DUTY_FROM} WHERE d.id = ${id}::uuid`;
  return row ?? null;
}
export async function lockDuty(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${DUTY} ${DUTY_FROM} WHERE d.id = ${id}::uuid FOR UPDATE OF d`;
  return row ?? null;
}
export function dutyRows(db, { q, kind, ownerId, unitId, active, ids }) {
  const parts = [];
  if (ids) parts.push(Prisma.sql`d.id = ANY(${ids}::uuid[])`);
  if (q) parts.push(Prisma.sql`strpos(lower(d.name), lower(${q})) > 0`);
  if (kind) parts.push(Prisma.sql`d.kind = ${kind}::fac_duty_kind`);
  if (ownerId) parts.push(Prisma.sql`d.owner_id = ${ownerId}::uuid`);
  if (unitId) parts.push(Prisma.sql`d.unit_id = ${unitId}::uuid`);
  if (active === "ACTIVE") parts.push(Prisma.sql`d.active`);
  if (active === "INACTIVE") parts.push(Prisma.sql`NOT d.active`);
  return db.$queryRaw`SELECT ${DUTY} ${DUTY_FROM} ${where(parts)} ORDER BY lower(d.name), d.id LIMIT 5000`;
}
export function doneOf(db, dutyId) {
  return db.$queryRaw`
    SELECT x.id::text AS id, x.done_on::text AS "doneOn", x.reference, x.note, x.filed_at AS "filedAt", x.recorded_at AS "recordedAt",
           x.recorded_by_id::text AS "recordedById", s.full_name AS "recordedByName", s.employee_no AS "recordedByNo", x.due_on_before::text AS "dueOnBefore", x.due_on_after::text AS "dueOnAfter"
      FROM fac_statutory_done x JOIN staff s ON s.id = x.recorded_by_id WHERE x.duty_id = ${dutyId}::uuid ORDER BY x.done_on DESC, x.recorded_at DESC, x.id`;
}
export async function insertDuty(tx, d) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_statutory_duty (name, kind, unit_id, asset_id, owner_id, lead_days, frequency_months, mode, first_due_on, due_on)
    VALUES (${d.name}, ${d.kind}::fac_duty_kind, ${d.unitId}::uuid, ${d.assetId}::uuid, ${d.ownerId}::uuid, ${d.leadDays}::int, ${d.frequencyMonths}::int, ${d.mode}::fac_duty_mode,
            ${d.firstDueOn}::date, ${d.firstDueOn}::date) RETURNING id::text AS id`;
  return row.id;
}
export const updateDuty = (tx, d) =>
  tx.$executeRaw`
    UPDATE fac_statutory_duty SET name = ${d.name}, kind = ${d.kind}::fac_duty_kind, unit_id = ${d.unitId}::uuid, asset_id = ${d.assetId}::uuid, lead_days = ${d.leadDays}::int,
           frequency_months = ${d.frequencyMonths}::int, mode = ${d.mode}::fac_duty_mode, first_due_on = ${d.firstDueOn}::date, due_on = ${d.dueOn}::date, version = version + 1
     WHERE id = ${d.id}::uuid AND version = ${d.version}::int`;
export const setDutyOwner = (tx, { id, ownerId }) => tx.$executeRaw`UPDATE fac_statutory_duty SET owner_id = ${ownerId}::uuid, version = version + 1 WHERE id = ${id}::uuid`;
export const deactivateDuty = (tx, { id, staffId, reason }) =>
  tx.$executeRaw`
    UPDATE fac_statutory_duty SET active = false, deactivated_at = now(), deactivated_by_id = ${staffId}::uuid, deactivated_reason = ${reason}, version = version + 1
     WHERE id = ${id}::uuid AND active`;
export const insertDone = (tx, { dutyId, staffId, doneOn, reference, note, filedAt, dueOnBefore, dueOnAfter }) =>
  tx.$executeRaw`
    INSERT INTO fac_statutory_done (duty_id, done_on, reference, note, filed_at, recorded_by_id, due_on_before, due_on_after)
    VALUES (${dutyId}::uuid, ${doneOn}::date, ${reference}, ${note}, ${filedAt}, ${staffId}::uuid, ${dueOnBefore}::date, ${dueOnAfter}::date)`;
export const moveDutyDue = (tx, { id, dueOn }) => tx.$executeRaw`UPDATE fac_statutory_duty SET due_on = ${dueOn}::date, version = version + 1 WHERE id = ${id}::uuid`;

// ---- Alerts
const ALERT_OPEN = Prisma.sql`
  CASE WHEN a.subject_kind = 'LICENCE'
       THEN (l.state = 'ACTIVE' AND EXISTS (SELECT 1 FROM fac_licence_term t WHERE t.licence_id = l.id AND t.valid_until = a.due_on)
             AND NOT EXISTS (SELECT 1 FROM fac_licence_term t2 WHERE t2.licence_id = l.id AND t2.valid_from > a.due_on))
       ELSE (d.active AND d.due_on = a.due_on) END`;
const ALERT = Prisma.sql`
  a.id::text AS id, a.subject_kind::text AS "subjectKind", coalesce(a.licence_id, a.duty_id)::text AS "subjectId", coalesce(l.name, d.name) AS "subjectName",
  coalesce(l.kind::text, d.kind::text) AS "subjectType", a.threshold::text AS threshold, a.due_on::text AS "dueOn", a.raised_on::text AS "raisedOn", ${ALERT_OPEN} AS open,
  o.id::text AS "ownerId", o.full_name AS "ownerName", o.employee_no AS "ownerNo"`;
const ALERT_FROM = Prisma.sql`
  FROM fac_compliance_alert a LEFT JOIN fac_licence l ON l.id = a.licence_id LEFT JOIN fac_statutory_duty d ON d.id = a.duty_id LEFT JOIN staff o ON o.id = coalesce(l.owner_id, d.owner_id)`;
const alertOwnerPart = (ownerId) => Prisma.sql`coalesce(l.owner_id, d.owner_id) = ${ownerId}::uuid`;
export function alertsOfSubject(db, kind, id) {
  const col = kind === "LICENCE" ? Prisma.sql`a.licence_id` : Prisma.sql`a.duty_id`;
  return db.$queryRaw`SELECT ${ALERT} ${ALERT_FROM} WHERE ${col} = ${id}::uuid ORDER BY a.raised_on DESC, a.id DESC`;
}
export function searchAlerts(db, { subjectKind, threshold, ownerId, onlyOwnerId, openOnly, cursor, limit }) {
  const parts = [];
  if (subjectKind) parts.push(Prisma.sql`a.subject_kind = ${subjectKind}::fac_alert_subject`);
  if (threshold) parts.push(Prisma.sql`a.threshold = ${threshold}::fac_alert_threshold`);
  if (ownerId) parts.push(alertOwnerPart(ownerId));
  if (onlyOwnerId) parts.push(alertOwnerPart(onlyOwnerId));
  if (openOnly) parts.push(ALERT_OPEN);
  if (cursor) parts.push(Prisma.sql`(a.raised_on, a.id) < (${cursor.d}::date, ${cursor.id}::uuid)`);
  return db.$queryRaw`SELECT ${ALERT} ${ALERT_FROM} ${where(parts)} ORDER BY a.raised_on DESC, a.id DESC LIMIT ${limit}::int`;
}
export async function openAlertCount(db, { onlyOwnerId }) {
  const parts = [ALERT_OPEN];
  if (onlyOwnerId) parts.push(alertOwnerPart(onlyOwnerId));
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n ${ALERT_FROM} ${where(parts)}`;
  return row.n;
}

// ---- What the job reads and writes
/** Every ACTIVE licence with its lead time: the job and the digest judge them with the shared rules. */
export const activeLicences = (db) =>
  db.$queryRaw`SELECT l.id::text AS id, l.name, l.kind::text AS kind, l.owner_id::text AS "ownerId", l.unit_id::text AS "unitId", l.lead_days AS "leadDays", l.state::text AS state
                 FROM fac_licence l WHERE l.state = 'ACTIVE' ORDER BY l.id`;
export const activeDuties = (db) =>
  db.$queryRaw`SELECT d.id::text AS id, d.name, d.kind::text AS kind, d.owner_id::text AS "ownerId", d.unit_id::text AS "unitId", d.lead_days AS "leadDays", d.due_on::text AS "dueOn",
                      d.due_set_at AS "dueSetAt", d.active
                 FROM fac_statutory_duty d WHERE d.active AND d.due_on IS NOT NULL ORDER BY d.id`;
export const termsOfActiveLicences = (db) =>
  db.$queryRaw`SELECT t.licence_id::text AS "licenceId", t.valid_from::text AS "validFrom", t.valid_until::text AS "validUntil", t.recorded_at AS "recordedAt"
                 FROM fac_licence_term t JOIN fac_licence l ON l.id = t.licence_id WHERE l.state = 'ACTIVE' ORDER BY t.licence_id, t.valid_from`;
/** The alerts already written, as `${kind}:${subjectId}:${dueOn}` -> [thresholds]. */
export async function writtenAlerts(db) {
  const rows = await db.$queryRaw`SELECT a.subject_kind::text AS kind, coalesce(a.licence_id, a.duty_id)::text AS id, a.due_on::text AS "dueOn", a.threshold::text AS threshold FROM fac_compliance_alert a`;
  const map = new Map();
  for (const r of rows) {
    const k = `${r.kind}:${r.id}:${r.dueOn}`;
    map.set(k, [...(map.get(k) ?? []), r.threshold]);
  }
  return map;
}
/** Writes one alert; 1 when new, 0 when it was there already (a repeated or racing run). */
export function insertAlert(tx, { kind, subjectId, dueOn, threshold, raisedOn }) {
  const licenceId = kind === "LICENCE" ? subjectId : null;
  const dutyId = kind === "DUTY" ? subjectId : null;
  return tx.$executeRaw`
    INSERT INTO fac_compliance_alert (subject_kind, licence_id, duty_id, due_on, threshold, raised_on)
    VALUES (${kind}::fac_alert_subject, ${licenceId}::uuid, ${dutyId}::uuid, ${dueOn}::date, ${threshold}::fac_alert_threshold, ${raisedOn}::date) ON CONFLICT DO NOTHING`;
}
