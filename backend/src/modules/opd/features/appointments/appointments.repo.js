// Appointments (table opd_appointment). The partial unique indexes (a seat of a slot, a patient's one live
// appointment with a doctor per day), the CHECKs and the guard trigger (HIS26) are the backstop for every rule here.
// Times are read as "HH24:MI" text and dates as YYYY-MM-DD text. A patient is read through the merge: the record that
// stays (the survivor of a merged record), so screens never show a MERGED record.
import { Prisma } from "@prisma/client";

/** The SELECT list of an appointment row, with its people and links (FROM: APPOINTMENT_FROM). */
export const APPOINTMENT_COLUMNS = Prisma.sql`
  a.id::text AS id, a.appointment_no AS "appointmentNo", a.status::text AS status, a.version, a.date::text AS date,
  to_char(a.slot_start, 'HH24:MI') AS "slotStart", ses.slot_minutes::int AS "slotMinutes", a.slot_capacity::int AS "slotCapacity",
  a.seat::int AS seat, a.source::text AS source, a.session_id::text AS "sessionId",
  a.doctor_staff_id::text AS "doctorStaffId", dst.full_name AS "doctorName",
  a.department_id::text AS "departmentId", d.name AS "departmentName",
  a.patient_id::text AS "ownPatientId",
  p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate",
  p.birth_date_estimated AS "birthDateEstimated", p.mobile::text AS "patientPhone",
  a.contact_name AS "contactName", a.contact_phone AS "contactPhone",
  a.source_encounter_id::text AS "sourceEncounterId", src.visit_no AS "sourceVisitNo", a.referral_id::text AS "referralId",
  a.encounter_id::text AS "encounterId", e.visit_no AS "visitNo", e.token_no AS "tokenNo", e.token_issued_at AS "tokenIssuedAt",
  a.cancelled_at AS "cancelledAt", cu.display_name AS "cancelledByName", a.cancel_kind::text AS "cancelKind", a.cancel_reason AS "cancelReason",
  a.reminded_at AS "remindedAt", ru.display_name AS "remindedByName", a.reminder_outcome::text AS "reminderOutcome",
  a.rescheduled_from_id::text AS "rescheduledFromId", rf.appointment_no AS "rescheduledFromNo",
  rt.id::text AS "rescheduledToId", rt.appointment_no AS "rescheduledToNo",
  a.created_at AS "createdAt", cb.display_name AS "createdByName"`;

export const APPOINTMENT_FROM = Prisma.sql`
  FROM opd_appointment a
  JOIN staff dst ON dst.id = a.doctor_staff_id
  JOIN department d ON d.id = a.department_id
  JOIN opd_schedule_session ses ON ses.id = a.session_id
  LEFT JOIN patient p0 ON p0.id = a.patient_id
  LEFT JOIN patient p ON p.id = coalesce(p0.merged_into_id, p0.id)
  LEFT JOIN encounter src ON src.id = a.source_encounter_id
  LEFT JOIN encounter e ON e.id = a.encounter_id
  LEFT JOIN app_user cu ON cu.id = a.cancelled_by_id
  LEFT JOIN app_user ru ON ru.id = a.reminded_by_id
  LEFT JOIN app_user cb ON cb.id = a.created_by_id
  LEFT JOIN opd_appointment rf ON rf.id = a.rescheduled_from_id
  LEFT JOIN opd_appointment rt ON rt.rescheduled_from_id = a.id`;

const ids = (list) => list.map((id) => Prisma.sql`${id}::uuid`);

/** One appointment row (no lock), or null. */
export async function appointmentById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${APPOINTMENT_COLUMNS} ${APPOINTMENT_FROM} WHERE a.id = ${id}::uuid`;
  return row ?? null;
}

/**
 * The appointment locked FOR UPDATE until the transaction ends, or null:
 * { id, status, version, date, slotStart, doctorStaffId, departmentId, sessionId, ownPatientId, contactName, source, sourceEncounterId, referralId }.
 */
export async function lockAppointment(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, version, date::text AS date, to_char(slot_start, 'HH24:MI') AS "slotStart",
           doctor_staff_id::text AS "doctorStaffId", department_id::text AS "departmentId", session_id::text AS "sessionId",
           patient_id::text AS "ownPatientId", contact_name AS "contactName", contact_phone AS "contactPhone", source::text AS source,
           source_encounter_id::text AS "sourceEncounterId", referral_id::text AS "referralId"
      FROM opd_appointment WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** An appointment's own patient (no lock) and date: { ownPatientId, date, doctorStaffId } or null. */
export async function appointmentHead(db, id) {
  const [row] = await db.$queryRaw`
    SELECT patient_id::text AS "ownPatientId", date::text AS date, doctor_staff_id::text AS "doctorStaffId"
      FROM opd_appointment WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** Whether an appointment number is taken. */
export async function appointmentNoTaken(db, no) {
  const [row] = await db.$queryRaw`SELECT 1 AS taken FROM opd_appointment WHERE appointment_no = ${no}::bpchar`;
  return Boolean(row);
}

/** Seats taken (not cancelled) in a doctor's slot: [seat numbers]. */
export async function takenSeats(tx, { doctorStaffId, date, slotStart }) {
  const rows = await tx.$queryRaw`
    SELECT seat::int AS seat FROM opd_appointment
     WHERE doctor_staff_id = ${doctorStaffId}::uuid AND date = ${date}::date AND slot_start = ${slotStart}::time AND status <> 'CANCELLED'`;
  return rows.map((r) => r.seat);
}

/** The live (not cancelled) appointment of the patient's family with the doctor on the date: its id, or null. */
export async function liveOfPatientWithDoctor(tx, { patientId, doctorStaffId, date }) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id FROM opd_appointment
     WHERE patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND doctor_staff_id = ${doctorStaffId}::uuid
       AND date = ${date}::date AND status <> 'CANCELLED'`;
  return row?.id ?? null;
}

/** The BOOKED appointment of the patient's family with the doctor on the date: its id, or null. */
export async function bookedOfPatientWithDoctor(tx, { patientId, doctorStaffId, date }) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id FROM opd_appointment
     WHERE patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND doctor_staff_id = ${doctorStaffId}::uuid
       AND date = ${date}::date AND status = 'BOOKED'`;
  return row?.id ?? null;
}

/** The live appointment made from a follow-up visit or a referral: its id, or null. */
export async function liveOfSource(tx, { sourceEncounterId = null, referralId = null }) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id FROM opd_appointment
     WHERE status <> 'CANCELLED'
       AND ((${sourceEncounterId}::uuid IS NOT NULL AND source_encounter_id = ${sourceEncounterId}::uuid)
         OR (${referralId}::uuid IS NOT NULL AND referral_id = ${referralId}::uuid))
     LIMIT 1`;
  return row?.id ?? null;
}

/** A completed OPD visit of the patient's family whose outcome is a follow-up: { id, departmentId } or null. */
export async function followUpSource(tx, { encounterId, patientId }) {
  const [row] = await tx.$queryRaw`
    SELECT e.id::text AS id, e.department_id::text AS "departmentId"
      FROM encounter e JOIN visit_outcome o ON o.encounter_id = e.id
     WHERE e.id = ${encounterId}::uuid AND e.type = 'OPD' AND e.status = 'COMPLETED' AND o.kind = 'FOLLOW_UP'
       AND e.patient_id = ANY(patient_family_ids(${patientId}::uuid))`;
  return row ?? null;
}

/** Inserts a BOOKED appointment; its id. The unique indexes and the guard (HIS26) are the backstop. */
export async function insertAppointment(tx, a) {
  const [row] = await tx.$queryRaw`
    INSERT INTO opd_appointment (appointment_no, doctor_staff_id, department_id, session_id, date, slot_start, slot_capacity, seat,
                                 patient_id, contact_name, contact_phone, source, source_encounter_id, referral_id, rescheduled_from_id)
    VALUES (${a.appointmentNo}::bpchar, ${a.doctorStaffId}::uuid, ${a.departmentId}::uuid, ${a.sessionId}::uuid, ${a.date}::date,
            ${a.slotStart}::time, ${a.slotCapacity}::smallint, ${a.seat}::smallint,
            ${a.patientId}::uuid, ${a.contactName}, ${a.contactPhone}, ${a.source}::opd_appointment_source,
            ${a.sourceEncounterId}::uuid, ${a.referralId}::uuid, ${a.rescheduledFromId}::uuid)
    RETURNING id::text AS id`;
  return row.id;
}

/** BOOKED -> CANCELLED, from `version`; the rows changed. The database stamps the time and the user. */
export async function cancelAppointment(tx, { id, version, kind, reason }) {
  return tx.$executeRaw`
    UPDATE opd_appointment SET status = 'CANCELLED', cancel_kind = ${kind}::opd_appointment_cancel_kind, cancel_reason = ${reason}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'BOOKED'`;
}

/** A reminder call on a BOOKED appointment, from `version`; the rows changed. The database stamps the time and the user. */
export async function recordReminder(tx, { id, version, outcome }) {
  return tx.$executeRaw`
    UPDATE opd_appointment SET reminder_outcome = ${outcome}::opd_appointment_reminder_outcome, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'BOOKED'`;
}

/** BOOKED -> CHECKED_IN with the visit, from `version`; the rows changed. */
export async function checkInAppointment(tx, { id, version, patientId, encounterId }) {
  return tx.$executeRaw`
    UPDATE opd_appointment SET status = 'CHECKED_IN', patient_id = ${patientId}::uuid, encounter_id = ${encounterId}::uuid, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'BOOKED'`;
}

/** ACTIVE patients whose mobile is this number, by name (at most 10): [{ id, uhid, fullName }]. */
export async function patientsByMobile(db, mobile) {
  return db.$queryRaw`
    SELECT p.id::text AS id, p.uhid, p.full_name AS "fullName" FROM patient p
     WHERE p.status = 'ACTIVE' AND p.mobile = ${mobile}::bpchar ORDER BY p.full_name, p.id LIMIT 10`;
}

/** The patient's id and status, or null. */
export async function patientStatus(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, status::text AS status FROM patient WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** Non-cancelled appointments of some doctors on a date (the day grid). */
export async function ofDoctorsOnDate(db, { doctorStaffIds, date }) {
  if (doctorStaffIds.length === 0) return [];
  return db.$queryRaw`
    SELECT ${APPOINTMENT_COLUMNS} ${APPOINTMENT_FROM}
     WHERE a.doctor_staff_id IN (${Prisma.join(ids(doctorStaffIds))}) AND a.date = ${date}::date AND a.status <> 'CANCELLED'
     ORDER BY a.slot_start, a.seat`;
}

/** Non-cancelled appointments of a department on a date, for the doctors not named yet: the doctors that have any. */
export async function doctorsWithAppointments(db, { departmentId, date }) {
  return db.$queryRaw`
    SELECT DISTINCT a.doctor_staff_id::text AS "doctorStaffId" FROM opd_appointment a
     WHERE a.department_id = ${departmentId}::uuid AND a.date = ${date}::date AND a.status <> 'CANCELLED'`;
}

/** Appointments matching a search, newest rule: by number, by UHID, or by phone, in [from, to], after the cursor. */
export async function search(db, { by, value, from, to, after, limit }) {
  const match =
    by === "NUMBER" ? Prisma.sql`a.appointment_no = ${value}::bpchar`
    : by === "UHID" ? Prisma.sql`p.uhid = ${value}`
    : Prisma.sql`(a.contact_phone = ${value} OR p.mobile = ${value}::bpchar)`;
  const cursor = after === null ? Prisma.empty : Prisma.sql`AND (a.date, a.slot_start, a.id) > (${after.date}::date, ${after.slot}::time, ${after.id}::uuid)`;
  return db.$queryRaw`
    SELECT ${APPOINTMENT_COLUMNS} ${APPOINTMENT_FROM}
     WHERE ${match} AND a.date BETWEEN ${from}::date AND ${to}::date ${cursor}
     ORDER BY a.date, a.slot_start, a.id LIMIT ${limit}`;
}

/** BOOKED appointments of a date for the reminder calls, by slot time. */
export async function bookedOnDate(db, { date }) {
  return db.$queryRaw`
    SELECT ${APPOINTMENT_COLUMNS} ${APPOINTMENT_FROM}
     WHERE a.status = 'BOOKED' AND a.date = ${date}::date ORDER BY a.slot_start, dst.full_name, a.id`;
}

/** BOOKED appointments dated today or later whose own session has ended before the day or an unavailability covers it (a superset of the to-rebook ones; the rule in JS decides), oldest first. */
export async function bookedFrom(db, { from, limit }) {
  return db.$queryRaw`
    SELECT ${APPOINTMENT_COLUMNS} ${APPOINTMENT_FROM}
     WHERE a.status = 'BOOKED' AND a.date >= ${from}::date
       AND (ses.valid_to IS NOT NULL AND ses.valid_to < a.date
            OR EXISTS (SELECT 1 FROM opd_doctor_unavailable u WHERE u.doctor_staff_id = a.doctor_staff_id AND u.date = a.date AND u.withdrawn_at IS NULL))
     ORDER BY a.date, a.slot_start, a.id LIMIT ${limit}`;
}

/** BOOKED rows of the doctors' families of this patient (the patient card): upcoming and the last days. */
export async function ofPatientFamily(db, { patientId, from, limit }) {
  return db.$queryRaw`
    SELECT ${APPOINTMENT_COLUMNS} ${APPOINTMENT_FROM}
     WHERE a.patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND a.date >= ${from}::date
     ORDER BY a.date DESC, a.slot_start DESC, a.id LIMIT ${limit}`;
}

/** A doctor's own appointments in [from, to] that are not cancelled. */
export async function ofDoctor(db, { doctorStaffId, from, to }) {
  return db.$queryRaw`
    SELECT ${APPOINTMENT_COLUMNS} ${APPOINTMENT_FROM}
     WHERE a.doctor_staff_id = ${doctorStaffId}::uuid AND a.date BETWEEN ${from}::date AND ${to}::date AND a.status <> 'CANCELLED'
     ORDER BY a.date, a.slot_start, a.seat`;
}

/** Per doctor on a date: BOOKED and CHECKED_IN counts, for the OPD queues summary. */
export async function countsOnDate(db, date) {
  return db.$queryRaw`
    SELECT a.doctor_staff_id::text AS "doctorStaffId",
           count(*) FILTER (WHERE a.status = 'BOOKED')::int AS booked,
           count(*) FILTER (WHERE a.status = 'CHECKED_IN')::int AS "checkedIn"
      FROM opd_appointment a WHERE a.date = ${date}::date AND a.status <> 'CANCELLED' GROUP BY a.doctor_staff_id`;
}

/** The live appointment of a patient's family with a doctor on or after a date, soonest: { id, date, slotStart } or null. */
export async function liveOfPatientFrom(db, { patientId, doctorStaffId, from }) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, date::text AS date, to_char(slot_start, 'HH24:MI') AS "slotStart" FROM opd_appointment
     WHERE patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND doctor_staff_id = ${doctorStaffId}::uuid
       AND date >= ${from}::date AND status <> 'CANCELLED' ORDER BY date, slot_start LIMIT 1`;
  return row ?? null;
}

/**
 * liveOfPatientFrom for many follow-ups in one query: `wanted` is [{ patientId, doctorStaffId }]; an array of the same length with
 * { id, date, slotStart } or null at each position.
 */
export async function liveOfPatientsFrom(db, { wanted, from }) {
  if (wanted.length === 0) return [];
  const pairs = wanted.map((w, i) => Prisma.sql`(${i}::int, ${w.patientId}::uuid, ${w.doctorStaffId}::uuid)`);
  const rows = await db.$queryRaw`
    SELECT DISTINCT ON (q.i) q.i, a.id::text AS id, a.date::text AS date, to_char(a.slot_start, 'HH24:MI') AS "slotStart"
      FROM (VALUES ${Prisma.join(pairs)}) AS q(i, patient_id, doctor_id)
      JOIN opd_appointment a ON a.patient_id = ANY(patient_family_ids(q.patient_id)) AND a.doctor_staff_id = q.doctor_id
       AND a.date >= ${from}::date AND a.status <> 'CANCELLED'
     ORDER BY q.i, a.date, a.slot_start`;
  const byIndex = new Map(rows.map((r) => [Number(r.i), { id: r.id, date: r.date, slotStart: r.slotStart }]));
  return wanted.map((_, i) => byIndex.get(i) ?? null);
}

/** liveOfReferral for many referrals in one query: a Map referral id -> { id, date, slotStart } (referrals without one are absent). */
export async function liveOfReferrals(db, referralIds) {
  if (referralIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT DISTINCT ON (referral_id) referral_id::text AS "referralId", id::text AS id, date::text AS date, to_char(slot_start, 'HH24:MI') AS "slotStart"
      FROM opd_appointment WHERE referral_id IN (${Prisma.join(ids(referralIds))}) AND status <> 'CANCELLED' ORDER BY referral_id, date, slot_start`;
  return new Map(rows.map((r) => [r.referralId, { id: r.id, date: r.date, slotStart: r.slotStart }]));
}

/** The live appointment made from a referral: { id, date, slotStart } or null. */
export async function liveOfReferral(db, referralId) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, date::text AS date, to_char(slot_start, 'HH24:MI') AS "slotStart" FROM opd_appointment
     WHERE referral_id = ${referralId}::uuid AND status <> 'CANCELLED' LIMIT 1`;
  return row ?? null;
}

/** Staff names by id: Map id -> full name. */
export async function staffNames(db, staffIds) {
  if (staffIds.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT id::text AS id, full_name AS "fullName" FROM staff WHERE id IN (${Prisma.join(ids(staffIds))})`;
  return new Map(rows.map((r) => [r.id, r.fullName]));
}

/** Slice 25 (E10): the BOOKED appointments of the patient's family from `from` (a hospital date) on, locked FOR UPDATE: [{ id, version }]. */
export async function bookedFromLocked(tx, { patientId, from }) {
  return tx.$queryRaw`
    SELECT id::text AS id, version FROM opd_appointment
     WHERE patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND status = 'BOOKED' AND date >= ${from}::date
     ORDER BY date, slot_start, id FOR UPDATE`;
}
