// The SQL of the nursing handover (slice 21): handovers, notes, addenda, who was in a unit's beds. Callers pass a client or a transaction.
// Lock order of every write: Idempotency-Key, the handover row, then the admissions (ascending id). Nothing here wraps a driver error.
import { Prisma } from "@prisma/client";

export const HANDOVER_SELECT = Prisma.sql`
  h.id::text AS id, h.unit_id::text AS "unitId", u.name AS "unitName", h.shift_date::text AS "shiftDate", h.shift, h.status, h.version,
  h.submitted_at AS "submittedAt", h.submitted_by_staff_id::text AS "submittedById", sub.full_name AS "submittedByName",
  h.accepted_at AS "acceptedAt", h.accepted_by_staff_id::text AS "acceptedById", acc.full_name AS "acceptedByName", h.accept_comment AS "acceptComment",
  h.closed_at AS "closedAt", h.closed_by_staff_id::text AS "closedById", clo.full_name AS "closedByName", h.close_reason AS "closeReason"`;
export const HANDOVER_FROM = Prisma.sql`
  FROM ip_handover h JOIN unit u ON u.id = h.unit_id
  LEFT JOIN staff sub ON sub.id = h.submitted_by_staff_id LEFT JOIN staff acc ON acc.id = h.accepted_by_staff_id LEFT JOIN staff clo ON clo.id = h.closed_by_staff_id`;

/** The unit (a ward or ICU) or null. */
export async function wardUnit(db, unitId) {
  const [u] = await db.$queryRaw`SELECT id::text AS id, name FROM unit WHERE id = ${unitId}::uuid AND kind IN ('WARD', 'ICU')`;
  return u ?? null;
}

/** Every active ward and ICU unit, by name. */
export function wardUnits(db) {
  return db.$queryRaw`SELECT id::text AS id, name FROM unit WHERE kind IN ('WARD', 'ICU') AND active ORDER BY name, id`;
}

/** The handover of a unit and shift, locked FOR UPDATE when `lock`, or null. */
export async function handoverOf(db, unitId, key, { lock = false } = {}) {
  const [h] = await db.$queryRaw(Prisma.sql`SELECT ${HANDOVER_SELECT} ${HANDOVER_FROM} WHERE h.unit_id = ${unitId}::uuid AND h.shift_date = ${key.date}::date AND h.shift = ${key.shift} ${lock ? Prisma.sql`FOR UPDATE OF h` : Prisma.empty}`);
  return h ?? null;
}

export async function handoverById(db, id, { lock = false } = {}) {
  const [h] = await db.$queryRaw(Prisma.sql`SELECT ${HANDOVER_SELECT} ${HANDOVER_FROM} WHERE h.id = ${id}::uuid ${lock ? Prisma.sql`FOR UPDATE OF h` : Prisma.empty}`);
  return h ?? null;
}

/** Handovers of these units whose shift date is `fromDate` or later. */
export function handoversSince(db, unitIds, fromDate) {
  return db.$queryRaw`SELECT ${HANDOVER_SELECT} ${HANDOVER_FROM} WHERE h.unit_id = ANY(${unitIds}::uuid[]) AND h.shift_date >= ${fromDate}::date ORDER BY h.shift_date DESC, h.id`;
}

/** Creates the DRAFT of a unit and shift unless it exists (a concurrent creator wins), then returns it locked. */
export async function ensureDraft(tx, unitId, key) {
  const existing = await handoverOf(tx, unitId, key, { lock: true });
  if (existing) return existing;
  await tx.$executeRaw`
    INSERT INTO ip_handover (unit_id, shift_date, shift) VALUES (${unitId}::uuid, ${key.date}::date, ${key.shift})
    ON CONFLICT (unit_id, shift_date, shift) DO NOTHING`;
  return handoverOf(tx, unitId, key, { lock: true });
}

/** Moves a locked handover by one step; the database stamps the time and the person and checks the move (HIS29). */
export async function moveHandover(tx, h, { status, acceptComment = null, closeReason = null }) {
  const changed = await tx.$executeRaw`
    UPDATE ip_handover SET status = ${status}, accept_comment = ${acceptComment}, close_reason = ${closeReason}, version = version + 1
     WHERE id = ${h.id}::uuid AND version = ${h.version}`;
  if (changed !== 1) throw new Error("handover: the locked handover did not change");
}

/** Creates a CLOSED handover for a shift that had none; false when someone created one meanwhile. */
export async function insertClosed(tx, unitId, key, reason) {
  const n = await tx.$executeRaw`
    INSERT INTO ip_handover (unit_id, shift_date, shift, status, close_reason) VALUES (${unitId}::uuid, ${key.date}::date, ${key.shift}, 'CLOSED', ${reason})
    ON CONFLICT (unit_id, shift_date, shift) DO NOTHING`;
  return n === 1;
}

// ---- Patients
/** The patients in a bed of the unit now (IN_WARD, the open stay in the unit), by bed code. startedBefore (ISO, optional): only stays that began before it (a late hand-over of an earlier shift). */
export function admissionIdsInBeds(db, unitId, startedBefore = null) {
  return db.$queryRaw`
    SELECT a.id::text AS id, sb.code AS "bedCode" FROM admission a
      JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
      JOIN bed sb ON sb.id = st.bed_id
     WHERE a.status = 'IN_WARD' AND sb.unit_id = ${unitId}::uuid
       AND (${startedBefore}::timestamptz IS NULL OR st.started_at < ${startedBefore}::timestamptz) ORDER BY sb.code, a.id`;
}

/** Locks the admissions FOR UPDATE in ascending id order. */
export async function lockAdmissions(tx, ids) {
  if (ids.length === 0) return;
  await tx.$queryRaw`SELECT id FROM admission WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
}

/**
 * For each [start, end) pair (ISO strings) the units that had a patient in a bed during it: a Set of `${index}|${unitId}`. A patient counts from
 * the time they reached the ward (an allotted bed with nobody in it is not a patient yet).
 */
export async function hadPatients(db, unitIds, bounds) {
  const out = new Set();
  if (unitIds.length === 0 || bounds.length === 0) return out;
  const starts = bounds.map((b) => b.start);
  const ends = bounds.map((b) => b.end);
  const rows = await db.$queryRaw`
    SELECT DISTINCT s.i::int AS i, b.unit_id::text AS "unitId"
      FROM unnest(${starts}::timestamptz[], ${ends}::timestamptz[]) WITH ORDINALITY AS s(st, en, i)
      JOIN bed_stay bs ON bs.started_at < s.en AND coalesce(bs.ended_at, 'infinity'::timestamptz) > s.st AND bs.voided_at IS NULL
      JOIN admission a ON a.id = bs.admission_id AND a.ward_arrived_at IS NOT NULL AND a.ward_arrived_at < s.en
      JOIN bed b ON b.id = bs.bed_id
     WHERE b.unit_id = ANY(${unitIds}::uuid[])`;
  for (const r of rows) out.add(`${r.i - 1}|${r.unitId}`);
  return out;
}

/** Orders placed since `since` per admission: medicine orders and ordered tests and studies not cancelled. Map admission id -> count. */
export async function newOrderCounts(db, admissionIds, since) {
  const out = new Map(admissionIds.map((id) => [id, 0]));
  if (admissionIds.length === 0) return out;
  const rows = await db.$queryRaw`
    SELECT a.id::text AS id,
           ((SELECT count(*) FROM ip_med_order o WHERE o.admission_id = a.id AND o.ordered_at >= ${since}::timestamptz)
          + (SELECT count(*) FROM clinical_order_item i WHERE i.encounter_id = a.encounter_id AND i.created_at >= ${since}::timestamptz AND i.cancelled_at IS NULL))::int AS n
      FROM admission a WHERE a.id = ANY(${admissionIds}::uuid[])`;
  for (const r of rows) out.set(r.id, r.n);
  return out;
}

// ---- Notes and addenda
const NOTE_SELECT = Prisma.sql`
  n.id::text AS id, n.handover_id::text AS "handoverId", n.admission_id::text AS "admissionId", n.version, n.situation, n.background, n.assessment,
  n.recommendation, n.written_by_staff_id::text AS "writtenById", ws.full_name AS "writtenByName", n.written_at AS "writtenAt",
  n.author_staff_ids::text[] AS "authorIds", n.ews_score AS "ewsScore", n.ews_band AS "ewsBand", n.missed_doses AS "missedDoses",
  n.diet_summary AS "dietSummary", n.in_ward_at_submit AS "inWardAtSubmit", a.admission_no AS "admissionNo",
  p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate",
  p.birth_date_estimated AS "birthDateEstimated", p.is_unknown AS "isUnknown",
  CASE WHEN a.status = 'IN_WARD' AND b.unit_id = h.unit_id THEN b.id::text END AS "bedId", CASE WHEN a.status = 'IN_WARD' AND b.unit_id = h.unit_id THEN b.code END AS "bedCode",
  h.shift_date::text AS "shiftDate", h.shift, h.status AS "handoverStatus", u.name AS "unitName"`;
const NOTE_FROM = Prisma.sql`
  FROM ip_handover_note n JOIN ip_handover h ON h.id = n.handover_id JOIN unit u ON u.id = h.unit_id
  JOIN admission a ON a.id = n.admission_id JOIN patient p ON p.id = n.patient_id JOIN staff ws ON ws.id = n.written_by_staff_id
  LEFT JOIN bed_stay st ON st.admission_id = n.admission_id AND st.ended_at IS NULL AND st.voided_at IS NULL LEFT JOIN bed b ON b.id = st.bed_id`;

export function notesOfHandovers(db, handoverIds) {
  if (handoverIds.length === 0) return [];
  return db.$queryRaw`SELECT ${NOTE_SELECT} ${NOTE_FROM} WHERE n.handover_id = ANY(${handoverIds}::uuid[]) ORDER BY "bedCode" NULLS LAST, n.id`;
}

export async function noteById(db, id) {
  const [n] = await db.$queryRaw`SELECT ${NOTE_SELECT} ${NOTE_FROM} WHERE n.id = ${id}::uuid`;
  return n ?? null;
}

/** The note of an admission in a handover, locked FOR UPDATE, with the fields a write checks, or null. */
export async function lockedNote(tx, handoverId, admissionId) {
  const [n] = await tx.$queryRaw`SELECT id::text AS id, version FROM ip_handover_note WHERE handover_id = ${handoverId}::uuid AND admission_id = ${admissionId}::uuid FOR UPDATE`;
  return n ?? null;
}

export async function noteIdsAndAuthors(db, handoverId) {
  return db.$queryRaw`SELECT id::text AS id, admission_id::text AS "admissionId", patient_id::text AS "patientId", author_staff_ids::text[] AS "authorIds" FROM ip_handover_note WHERE handover_id = ${handoverId}::uuid ORDER BY id`;
}

export async function insertNote(tx, { handoverId, admission, staffId, body }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO ip_handover_note (handover_id, admission_id, patient_id, situation, background, assessment, recommendation, written_by_staff_id, author_staff_ids)
    VALUES (${handoverId}::uuid, ${admission.id}::uuid, ${admission.patientId}::uuid, ${body.situation}, ${body.background ?? null}, ${body.assessment ?? null}, ${body.recommendation ?? null}, ${staffId}::uuid, ARRAY[${staffId}::uuid])
    RETURNING id::text AS id`;
  return row.id;
}

export async function updateNote(tx, { id, version, staffId, body }) {
  const changed = await tx.$executeRaw`
    UPDATE ip_handover_note SET situation = ${body.situation}, background = ${body.background ?? null}, assessment = ${body.assessment ?? null},
           recommendation = ${body.recommendation ?? null}, written_by_staff_id = ${staffId}::uuid, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}`;
  return changed === 1;
}

export async function freezeFacts(tx, id, f) {
  const changed = await tx.$executeRaw`
    UPDATE ip_handover_note SET ews_score = ${f.ewsScore}, ews_band = ${f.ewsBand}, missed_doses = ${f.missedDoses}, diet_summary = ${f.dietSummary},
           in_ward_at_submit = ${f.inWardAtSubmit}, version = version + 1 WHERE id = ${id}::uuid`;
  if (changed !== 1) throw new Error("handover note: the facts were not frozen");
}

export function addendaOf(db, noteIds) {
  if (noteIds.length === 0) return [];
  return db.$queryRaw`
    SELECT d.id::text AS id, d.note_id::text AS "noteId", d.text, d.written_by_staff_id::text AS "writtenById", s.full_name AS "writtenByName", d.written_at AS "writtenAt"
      FROM ip_handover_addendum d JOIN staff s ON s.id = d.written_by_staff_id WHERE d.note_id = ANY(${noteIds}::uuid[]) ORDER BY d.written_at, d.id`;
}

export async function insertAddendum(tx, { noteId, staffId, text }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO ip_handover_addendum (note_id, text, written_by_staff_id) VALUES (${noteId}::uuid, ${text}, ${staffId}::uuid) RETURNING id::text AS id`;
  return row.id;
}

/** The notes of an admission in handovers submitted since `fromDate`, newest shift first (the chart section). */
export function notesOfAdmission(db, admissionId, fromDate) {
  return db.$queryRaw`
    SELECT ${NOTE_SELECT} ${NOTE_FROM}
     WHERE n.admission_id = ${admissionId}::uuid AND h.shift_date >= ${fromDate}::date AND h.submitted_at IS NOT NULL
     ORDER BY h.shift_date DESC, CASE h.shift WHEN 'NIGHT' THEN 3 WHEN 'EVENING' THEN 2 ELSE 1 END DESC, n.id`;
}

export async function noteCounts(db, handoverIds) {
  const out = new Map();
  if (handoverIds.length === 0) return out;
  for (const r of await db.$queryRaw`SELECT handover_id::text AS id, count(*)::int AS n FROM ip_handover_note WHERE handover_id = ANY(${handoverIds}::uuid[]) GROUP BY handover_id`) out.set(r.id, r.n);
  return out;
}
