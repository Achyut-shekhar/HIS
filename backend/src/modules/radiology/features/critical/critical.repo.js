// Radiology critical finding entries (spec R7). The guard rad_critical_entry_guard (HIS19) is the backstop: closed once, only with a named recipient.
import { Prisma } from "@prisma/client";

const ENTRY = Prisma.sql`
  c.id::text AS id, c.booking_id::text AS "bookingId", c.opened_at AS "openedAt", c.closed_at AS "closedAt", c.closed_how::text AS "closedHow",
  c.ordering_doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName",
  his_user_staff_id(c.released_by_id)::text AS "releasedByStaffId", his_user_staff_name(c.released_by_id) AS "releasedByName",
  bs.name AS "studyName", ipd_location(c.encounter_id) AS inpatient, c.to_name AS "toName", c.to_role AS "toRole", c.how::text AS how, c.told_at AS "toldAt", c.read_back AS "readBack",
  pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated"`;

const ENTRY_FROM = Prisma.sql`
  FROM rad_critical_entry c
  JOIN rad_booking b ON b.id = c.booking_id
  JOIN clinical_order_item i ON i.id = b.order_item_id
  JOIN billable_service bs ON bs.id = i.service_id
  JOIN patient pt ON pt.id = c.patient_id
  JOIN staff st ON st.id = c.ordering_doctor_staff_id`;

/** One entry as a row for the entry view, or null. */
export async function entryById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${ENTRY} ${ENTRY_FROM} WHERE c.id = ${id}::uuid`;
  return row ?? null;
}

/** The entry locked FOR UPDATE: { id, openedAt, closedAt, doctorStaffId } or null. */
export async function lockEntry(tx, id, staffId = null) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, opened_at AS "openedAt", closed_at AS "closedAt", ordering_doctor_staff_id::text AS "doctorStaffId",
           ipd_may_acknowledge((SELECT x.order_item_id FROM rad_booking x WHERE x.id = rad_critical_entry.booking_id), ${staffId}::uuid) AS "ipdMay",
           (SELECT e.doctor_staff_id::text FROM encounter e WHERE e.id = rad_critical_entry.encounter_id AND e.type = 'EMERGENCY') AS "emergencyDoctorStaffId"
      FROM rad_critical_entry WHERE id = ${id}::uuid FOR UPDATE OF rad_critical_entry`;
  return row ?? null;
}

/** What the alert of an entry needs (slice 34, E4): the ordering doctor, their department, the unit of the encounter when it has one, the study. No patient name. */
export async function alertFacts(db, id) {
  const [row] = await db.$queryRaw`
    SELECT c.ordering_doctor_staff_id::text AS "doctorStaffId", st.department_id::text AS "departmentId", c.patient_id::text AS "patientId", bs.name AS "studyName",
           COALESCE((SELECT ec.unit_id FROM ed_case ec WHERE ec.encounter_id = c.encounter_id),
                    (SELECT b.unit_id FROM admission a JOIN bed_stay s ON s.admission_id = a.id AND s.ended_at IS NULL AND s.voided_at IS NULL JOIN bed b ON b.id = s.bed_id WHERE a.encounter_id = c.encounter_id))::text AS "unitId"
      ${ENTRY_FROM} WHERE c.id = ${id}::uuid`;
  return row ?? null;
}

/** Closes the entry by communication (the database stamps the closer and the time; an empty toldAt is now()); the rows changed. */
export function closeByCommunication(tx, { id, toName, toRole, how, toldAt }) {
  return tx.$executeRaw`
    UPDATE rad_critical_entry SET closed_how = 'COMMUNICATION', to_name = ${toName}, to_role = ${toRole}, how = ${how}::lab_communication_how,
           told_at = ${toldAt}::timestamptz, read_back = true
     WHERE id = ${id}::uuid AND closed_at IS NULL`;
}

/** Closes the entry by the ordering doctor's acknowledgement; the rows changed. */
export function closeByAcknowledgement(tx, id) {
  return tx.$executeRaw`UPDATE rad_critical_entry SET closed_how = 'ACKNOWLEDGED' WHERE id = ${id}::uuid AND closed_at IS NULL`;
}

/** One page of entries by status: open (not closed, oldest first), overdue (open since `cutoff` or earlier), closed (newest closed first). */
export function entryPage(db, { status, cutoff, offset, limit }) {
  const where = status === "closed" ? Prisma.sql`c.closed_at IS NOT NULL` : status === "overdue" ? Prisma.sql`c.closed_at IS NULL AND c.opened_at <= ${cutoff}::timestamptz` : Prisma.sql`c.closed_at IS NULL`;
  const order = status === "closed" ? Prisma.sql`c.closed_at DESC, c.id` : Prisma.sql`c.opened_at, c.id`;
  return db.$queryRaw`SELECT ${ENTRY} ${ENTRY_FROM} WHERE ${where} ORDER BY ${order} OFFSET ${offset} LIMIT ${limit}`;
}

/** How many entries are open since `cutoff` or earlier. */
export async function overdueCount(db, cutoff) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM rad_critical_entry WHERE closed_at IS NULL AND opened_at <= ${cutoff}::timestamptz`;
  return row.n;
}
