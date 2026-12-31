// Booking reads and writes: the to-book list, the machine calendar, and the booking rows. The guards (rad_booking_guard,
// rad_machine_block_guard, HIS19) and the exclusion constraint rad_block_no_overlap are the backstop for every rule the service
// checks first.

/**
 * One page of imaging items still to book (ORDERED, with a definition, no live booking, on a visit not cancelled), urgent first
 * and then by order time: [{ orderItemId, encounterId, visitNo, serviceDate, serviceName, modality, slotMinutes, usesContrast,
 * clinicalQuestion, priority, bookable, patientId, uhid, patientName, sex, birthDate, birthDateEstimated, doctorName, cancelledAt, cancelReason, noShowAt }].
 */
export function toBookPage(db, { offset, limit }) {
  return db.$queryRaw`
    SELECT i.id::text AS "orderItemId", e.id::text AS "encounterId", e.visit_no AS "visitNo", e.service_date::text AS "serviceDate", bs.name AS "serviceName",
           d.modality::text AS modality, v.slot_minutes AS "slotMinutes", v.uses_contrast AS "usesContrast", i.note AS "clinicalQuestion", i.priority::text AS priority,
           rad_item_bookable(i.id) AS bookable, (e.type = 'EMERGENCY') AS emergency, ipd_location(e.id) AS inpatient, ed_item_pay_later(i.id) AS "payLater", pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex,
           pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated", dr.full_name AS "doctorName",
           cb.cancelled_at AS "cancelledAt", cb.cancel_reason AS "cancelReason", nb.no_show_at AS "noShowAt"
      FROM clinical_order_item i
      JOIN rad_study_definition d ON d.service_id = i.service_id
      JOIN rad_definition_version v ON v.definition_id = d.id AND v.version = (SELECT max(x.version) FROM rad_definition_version x WHERE x.definition_id = d.id)
      JOIN billable_service bs ON bs.id = i.service_id
      JOIN encounter e ON e.id = i.encounter_id
      JOIN patient pt ON pt.id = i.patient_id
      LEFT JOIN staff dr ON dr.id = e.doctor_staff_id
      JOIN clinical_order o ON o.id = i.order_id
      LEFT JOIN LATERAL (
        SELECT b.cancelled_at, b.cancel_reason FROM rad_booking b WHERE b.order_item_id = i.id AND b.status = 'CANCELLED' ORDER BY b.cancelled_at DESC, b.id DESC LIMIT 1) cb ON true
      LEFT JOIN LATERAL (
        SELECT b.no_show_at FROM rad_booking b WHERE b.order_item_id = i.id AND b.status = 'NO_SHOW' ORDER BY b.no_show_at DESC, b.id DESC LIMIT 1) nb ON true
     WHERE i.status = 'ORDERED' AND e.status NOT IN ('CANCELLED', 'NOT_SEEN')
       AND NOT EXISTS (SELECT 1 FROM rad_booking b WHERE b.order_item_id = i.id AND b.status IN ('BOOKED', 'CHECKED_IN', 'STARTED', 'FINISHED'))
     ORDER BY (i.priority = 'URGENT') DESC, o.ordered_at, i.id
     OFFSET ${offset} LIMIT ${limit}`;
}

/** The machines the calendar shows: the given ids (inactive included), or every active machine; by modality then code. */
export function calendarMachines(db, machineIds) {
  return machineIds
    ? db.$queryRaw`SELECT m.id::text AS id, m.version, m.code, m.name, m.modality::text AS modality, m.active, m.out_of_service_since AS "outOfServiceSince" FROM rad_machine m WHERE m.id = ANY(${machineIds}::uuid[]) ORDER BY m.modality, m.code`
    : db.$queryRaw`SELECT m.id::text AS id, m.version, m.code, m.name, m.modality::text AS modality, m.active, m.out_of_service_since AS "outOfServiceSince" FROM rad_machine m WHERE m.active ORDER BY m.modality, m.code`;
}

/** The live bookings of these machines that overlap [from, to), with the cell's facts. */
export function calendarBookings(db, { machineIds, from, to }) {
  return db.$queryRaw`
    SELECT b.id::text AS id, b.machine_id::text AS "machineId", b.version, b.accession, b.status::text AS status, b.starts_at AS "startsAt", b.ends_at AS "endsAt",
           bs.name AS "studyName", d.modality::text AS modality, (i.status = 'CANCELLED') AS "orderCancelled", ipd_location(b.encounter_id) AS inpatient,
           pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated"
      FROM rad_booking b
      JOIN clinical_order_item i ON i.id = b.order_item_id
      JOIN billable_service bs ON bs.id = i.service_id
      JOIN rad_study_definition d ON d.service_id = i.service_id
      JOIN patient pt ON pt.id = b.patient_id
     WHERE b.machine_id = ANY(${machineIds}::uuid[]) AND b.status IN ('BOOKED', 'CHECKED_IN', 'STARTED', 'FINISHED')
       AND b.starts_at < ${to}::timestamptz AND b.ends_at > ${from}::timestamptz
     ORDER BY b.starts_at, b.id`;
}

/** The downtime of these machines that is in force at some time in [from, to) (an ended one only up to its ending). */
export function calendarDowntime(db, { machineIds, from, to }) {
  return db.$queryRaw`
    SELECT d.id::text AS id, d.version, d.machine_id::text AS "machineId", d.starts_at AS "startsAt", d.ends_at AS "endsAt", d.reason, d.ended_at AS "endedAt",
           k.ends_at AS "effectiveEnd", his_user_staff_id(d.created_by_id)::text AS "createdByStaffId", his_user_staff_name(d.created_by_id) AS "createdByName"
      FROM rad_machine_downtime d JOIN rad_machine_block k ON k.downtime_id = d.id
     WHERE d.machine_id = ANY(${machineIds}::uuid[]) AND k.active AND k.starts_at < ${to}::timestamptz AND k.ends_at > ${from}::timestamptz
     ORDER BY d.starts_at, d.id`;
}

/** Machine hours of the day: minutes from start to finish of the studies that started in [from, to) (an unfinished one up to `now`), per machine. */
export function machineMinutes(db, { machineIds, from, to, now }) {
  return db.$queryRaw`
    SELECT b.machine_id::text AS "machineId",
           coalesce(sum(extract(epoch FROM (least(coalesce(b.finished_at, ${now}::timestamptz), ${now}::timestamptz) - b.started_at)) / 60), 0)::float8 AS minutes
      FROM rad_booking b
     WHERE b.machine_id = ANY(${machineIds}::uuid[]) AND b.status IN ('STARTED', 'FINISHED') AND b.started_at >= ${from}::timestamptz AND b.started_at < ${to}::timestamptz
     GROUP BY b.machine_id`;
}

/** The machine locked FOR SHARE (bookings of one machine do not queue behind each other; downtime takes it FOR UPDATE): its facts or null. */
export async function shareMachine(tx, id) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id, name, modality::text AS modality, active, out_of_service_since AS "outOfServiceSince" FROM rad_machine WHERE id = ${id}::uuid FOR SHARE`;
  return row ?? null;
}

/**
 * The order item as booking sees it, its row locked FOR SHARE (a cancel or refund waits for the booking):
 * { id, encounterId, patientId, status, serviceName, modality, definitionVersionId, slotMinutes, usesContrast, bookable, hasLive } or null (not an imaging item).
 */
export async function lockItemForBooking(tx, itemId) {
  const [row] = await tx.$queryRaw`
    SELECT i.id::text AS id, i.encounter_id::text AS "encounterId", i.patient_id::text AS "patientId", i.status::text AS status, bs.name AS "serviceName",
           d.modality::text AS modality, v.id::text AS "definitionVersionId", v.slot_minutes AS "slotMinutes", v.uses_contrast AS "usesContrast",
           rad_item_bookable(i.id) AS bookable,
           EXISTS (SELECT 1 FROM rad_booking b WHERE b.order_item_id = i.id AND b.status IN ('BOOKED', 'CHECKED_IN', 'STARTED', 'FINISHED')) AS "hasLive"
      FROM clinical_order_item i
      JOIN rad_study_definition d ON d.service_id = i.service_id
      JOIN rad_definition_version v ON v.definition_id = d.id AND v.version = (SELECT max(x.version) FROM rad_definition_version x WHERE x.definition_id = d.id)
      JOIN billable_service bs ON bs.id = i.service_id
     WHERE i.id = ${itemId}::uuid
       FOR SHARE OF i`;
  return row ?? null;
}

/** Active blocks of the machine overlapping [from, to), except the one of `exceptBookingId`: [{ kind, bookingId }]. */
export function blocksIn(db, { machineId, from, to, exceptBookingId = null }) {
  return db.$queryRaw`
    SELECT k.kind::text AS kind, k.booking_id::text AS "bookingId"
      FROM rad_machine_block k
     WHERE k.machine_id = ${machineId}::uuid AND k.active AND tstzrange(k.starts_at, k.ends_at, '[)') && tstzrange(${from}::timestamptz, ${to}::timestamptz, '[)')
       AND (${exceptBookingId}::uuid IS NULL OR k.booking_id IS DISTINCT FROM ${exceptBookingId}::uuid)
     ORDER BY k.starts_at, k.id`;
}

/** Writes a BOOKED booking; its id. */
export async function insertBooking(tx, { accession, itemId, encounterId, patientId, machineId, definitionVersionId, slotMinutes, startsAt, endsAt }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO rad_booking (accession, order_item_id, encounter_id, patient_id, machine_id, definition_version_id, slot_minutes, starts_at, ends_at)
    VALUES (${accession}, ${itemId}::uuid, ${encounterId}::uuid, ${patientId}::uuid, ${machineId}::uuid, ${definitionVersionId}::uuid, ${slotMinutes}::int,
            ${startsAt}::timestamptz, ${endsAt}::timestamptz)
    RETURNING id::text AS id`;
  return row.id;
}

/** Moves a booking; the rows changed. */
export function moveBooking(tx, { id, version, machineId, startsAt, endsAt }) {
  return tx.$executeRaw`
    UPDATE rad_booking SET machine_id = ${machineId}::uuid, starts_at = ${startsAt}::timestamptz, ends_at = ${endsAt}::timestamptz, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int`;
}

/** Cancels a booking (the database stamps who and when); the rows changed. */
export function cancelBooking(tx, { id, version, reason }) {
  return tx.$executeRaw`UPDATE rad_booking SET status = 'CANCELLED', cancel_reason = ${reason}, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int`;
}

/** Marks a booking as not come (the database stamps who and when); the rows changed. */
export function markNoShow(tx, { id, version }) {
  return tx.$executeRaw`UPDATE rad_booking SET status = 'NO_SHOW', version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int`;
}

/**
 * Cancels the BOOKED booking of an order item with a reason, locked FOR UPDATE first (the stay of an inpatient ended before the study was done, slice 25).
 * The rows changed: 1, or 0 when the item has no booking that is still BOOKED. A booking already checked in is left alone.
 */
export async function cancelBookedOfItem(tx, { orderItemId, reason }) {
  const [b] = await tx.$queryRaw`
    SELECT id::text AS id, version FROM rad_booking WHERE order_item_id = ${orderItemId}::uuid AND status = 'BOOKED' ORDER BY id FOR UPDATE`;
  if (!b) return 0;
  return cancelBooking(tx, { id: b.id, version: b.version, reason });
}
