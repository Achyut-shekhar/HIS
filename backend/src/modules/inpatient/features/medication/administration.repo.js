// Charted doses of medicine orders (slice 20, M7): the order row locked for charting, the records of a window, the SOS facts, and the writes.
// Timestamps as Dates. The database stamps recorded_at, the matched flags, the line and the dose in thousandths (ip_med_administration_guard).
import { Prisma } from "@prisma/client";

const RECORD_COLUMNS = Prisma.sql`
  a.id::text AS id, a.version, a.order_id::text AS "orderId", a.admission_id::text AS "admissionId", a.patient_id::text AS "patientId",
  a.scheduled_for AS "scheduledFor", a.outcome::text AS outcome, a.administered_at AS "administeredAt", a.recorded_at AS "recordedAt",
  a.recorded_by_staff_id::text AS "recordedById", rb.full_name AS "recordedByName", a.line_id::text AS "lineId", l.label_code AS "lineLabelCode",
  a.wristband_code AS "wristbandCode", a.label_code AS "labelCode", a.wristband_matched AS "wristbandMatched", a.label_matched AS "labelMatched",
  a.scan_override_reason AS "scanOverrideReason", a.scan_override_note AS "scanOverrideNote", a.timing_reason AS "timingReason", a.timing_note AS "timingNote",
  a.held_reason AS "heldReason", a.note, a.status, a.error_reason AS "errorReason", a.error_at AS "errorAt", a.error_by_staff_id::text AS "errorById", eb.full_name AS "errorByName"`;
const RECORD_FROM = Prisma.sql`
  FROM ip_med_administration a JOIN staff rb ON rb.id = a.recorded_by_staff_id
  LEFT JOIN staff eb ON eb.id = a.error_by_staff_id LEFT JOIN ip_dispense_line l ON l.id = a.line_id`;

/** The order, locked FOR UPDATE (so charting an order is serialised), with what the charting checks read; null when there is none. */
export async function lockOrderForCharting(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT o.id::text AS id, o.admission_id::text AS "admissionId", o.encounter_id::text AS "encounterId", o.patient_id::text AS "patientId", o.status::text AS status,
           o.frequency::text AS frequency, o.start_at AS "startAt", o.stop_at AS "stopAt", o.stopped_at AS "stoppedAt", o.first_dose_now AS "firstDoseNow",
           o.dose::text AS dose, o.dose_unit::text AS "doseUnit", o.min_interval_hours AS "minIntervalHours", p.uhid,
           o.verified_at AS "verifiedAt", o.high_alert AS "highAlert", o.second_checked_at AS "secondCheckedAt"
      FROM ip_med_order o JOIN patient p ON p.id = o.patient_id WHERE o.id = ${id}::uuid FOR UPDATE OF o`;
  return row ?? null;
}

/** The active record of a slot (not entered in error), or null. */
export async function activeRecordOfSlot(tx, orderId, scheduledFor) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id FROM ip_med_administration WHERE order_id = ${orderId}::uuid AND scheduled_for = ${scheduledFor}::timestamptz AND status = 'ACTIVE'`;
  return row ?? null;
}

/** The last dose of an order charted GIVEN (not entered in error): its administered time, or null. */
export async function lastGivenAt(db, orderId) {
  const [row] = await db.$queryRaw`
    SELECT max(administered_at) AS at FROM ip_med_administration WHERE order_id = ${orderId}::uuid AND outcome = 'GIVEN' AND status = 'ACTIVE'`;
  return row?.at ?? null;
}

export async function insertRecord(tx, r) {
  const [row] = await tx.$queryRaw`
    INSERT INTO ip_med_administration (order_id, admission_id, encounter_id, patient_id, scheduled_for, outcome, administered_at, recorded_by_staff_id,
                                       wristband_code, label_code, scan_override_reason, scan_override_note, timing_reason, timing_note, held_reason, note)
    VALUES (${r.orderId}::uuid, ${r.admissionId}::uuid, ${r.encounterId}::uuid, ${r.patientId}::uuid, ${r.scheduledFor}::timestamptz, ${r.outcome}::ip_med_outcome,
            ${r.administeredAt}::timestamptz, ${r.recordedByStaffId}::uuid, ${r.wristbandCode}, ${r.labelCode}, ${r.scanOverrideReason}, ${r.scanOverrideNote},
            ${r.timingReason}, ${r.timingNote}, ${r.heldReason}, ${r.note})
    RETURNING id::text AS id`;
  return row.id;
}

export async function recordRow(db, id) {
  const [row] = await db.$queryRaw`SELECT ${RECORD_COLUMNS} ${RECORD_FROM} WHERE a.id = ${id}::uuid`;
  return row ?? null;
}

/** The admission and order of a record by its own id, or null. */
export async function admissionOfRecord(db, id) {
  const [row] = await db.$queryRaw`SELECT admission_id::text AS "admissionId", order_id::text AS "orderId" FROM ip_med_administration WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** UPDATE to ENTERED_IN_ERROR (the guard sets who and when). Returns the rows changed (1). */
export function markInError(tx, { id, reason, version }) {
  return tx.$executeRaw`
    UPDATE ip_med_administration SET status = 'ENTERED_IN_ERROR', error_reason = ${reason}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'ACTIVE'`;
}

/** The records of these orders with a dose time in [from, to) (ISO), active and entered in error (the tab strikes the latter through): rows, oldest first. */
export function recordsInWindow(db, orderIds, { from, to }) {
  if (orderIds.length === 0) return [];
  return db.$queryRaw`
    SELECT ${RECORD_COLUMNS} ${RECORD_FROM}
     WHERE a.order_id = ANY(${orderIds}::uuid[]) AND a.scheduled_for >= ${from}::timestamptz AND a.scheduled_for < ${to}::timestamptz
     ORDER BY a.scheduled_for, a.recorded_at, a.id`;
}

/** The last GIVEN dose of each order, and for SOS orders every GIVEN dose's time is not needed: Map order id -> last administered_at. */
export async function lastGivenOfOrders(db, orderIds) {
  const out = new Map();
  if (orderIds.length === 0) return out;
  const rows = await db.$queryRaw`
    SELECT order_id::text AS "orderId", max(administered_at) AS at FROM ip_med_administration
     WHERE order_id = ANY(${orderIds}::uuid[]) AND outcome = 'GIVEN' AND status = 'ACTIVE' GROUP BY order_id`;
  for (const r of rows) out.set(r.orderId, r.at);
  return out;
}

/** The SOS doses of an order (GIVEN, not in error) newest first, for its dose list: SOS has no slots, so its records are listed. */
export function sosRecords(db, orderIds, { from, to }) {
  if (orderIds.length === 0) return [];
  return db.$queryRaw`
    SELECT ${RECORD_COLUMNS} ${RECORD_FROM}
     WHERE a.order_id = ANY(${orderIds}::uuid[]) AND a.scheduled_for IS NULL AND a.status = 'ACTIVE' AND a.administered_at >= ${from}::timestamptz AND a.administered_at < ${to}::timestamptz
     ORDER BY a.administered_at DESC, a.id`;
}
