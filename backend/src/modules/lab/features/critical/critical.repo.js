// Critical value entries (spec L7). The guard lab_critical_entry_guard (HIS18) is the backstop: closed once, only with a named recipient.
import { Prisma } from "@prisma/client";

const ENTRY = Prisma.sql`
  c.id::text AS id, c.opened_at AS "openedAt", c.closed_at AS "closedAt", c.closed_how::text AS "closedHow", c.parameter_code AS "parameterCode",
  c.flag::text AS flag, c.value_text AS "valueText", c.ordering_doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName",
  his_user_staff_id(c.verified_by_id)::text AS "verifiedByStaffId", his_user_staff_name(c.verified_by_id) AS "verifiedByName",
  bs.name AS "testName", p.name AS "parameterName", ipd_location(c.encounter_id) AS inpatient, c.to_name AS "toName", c.to_role AS "toRole", c.how::text AS how, c.told_at AS "toldAt", c.read_back AS "readBack",
  pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated"`;

const ENTRY_FROM = Prisma.sql`
  FROM lab_critical_entry c
  JOIN lab_result r ON r.id = c.result_id
  JOIN clinical_order_item i ON i.id = r.order_item_id
  JOIN billable_service bs ON bs.id = i.service_id
  JOIN lab_test_definition d ON d.service_id = i.service_id
  JOIN lab_test_parameter p ON p.definition_id = d.id AND p.code = c.parameter_code
  JOIN patient pt ON pt.id = c.patient_id
  JOIN staff st ON st.id = c.ordering_doctor_staff_id`;

/** One entry as rows for the entry view, or null. */
export async function entryById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${ENTRY} ${ENTRY_FROM} WHERE c.id = ${id}::uuid`;
  return row ?? null;
}

/** The entry locked FOR UPDATE: { id, openedAt, closedAt, doctorStaffId } or null. */
export async function lockEntry(tx, id, staffId = null) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, opened_at AS "openedAt", closed_at AS "closedAt", ordering_doctor_staff_id::text AS "doctorStaffId",
           ipd_may_acknowledge((SELECT x.order_item_id FROM lab_result x WHERE x.id = lab_critical_entry.result_id), ${staffId}::uuid) AS "ipdMay",
           (SELECT e.doctor_staff_id::text FROM encounter e WHERE e.id = lab_critical_entry.encounter_id AND e.type = 'EMERGENCY') AS "emergencyDoctorStaffId"
      FROM lab_critical_entry WHERE id = ${id}::uuid FOR UPDATE OF lab_critical_entry`;
  return row ?? null;
}

/** What the alert of an entry needs (slice 34, E4): the ordering doctor, their department, the unit of the encounter when it has one, the test and flag. No patient name. */
export async function alertFacts(db, id) {
  const [row] = await db.$queryRaw`
    SELECT c.ordering_doctor_staff_id::text AS "doctorStaffId", st.department_id::text AS "departmentId", c.patient_id::text AS "patientId", bs.name AS "testName", c.flag::text AS flag,
           COALESCE((SELECT ec.unit_id FROM ed_case ec WHERE ec.encounter_id = c.encounter_id),
                    (SELECT b.unit_id FROM admission a JOIN bed_stay s ON s.admission_id = a.id AND s.ended_at IS NULL AND s.voided_at IS NULL JOIN bed b ON b.id = s.bed_id WHERE a.encounter_id = c.encounter_id))::text AS "unitId"
      ${ENTRY_FROM} WHERE c.id = ${id}::uuid`;
  return row ?? null;
}

/** Closes the entry by communication (the database stamps the closer and the time; an empty toldAt is now()); the rows changed. */
export function closeByCommunication(tx, { id, toName, toRole, how, toldAt }) {
  return tx.$executeRaw`
    UPDATE lab_critical_entry SET closed_how = 'COMMUNICATION', to_name = ${toName}, to_role = ${toRole}, how = ${how}::lab_communication_how,
           told_at = ${toldAt}::timestamptz, read_back = true
     WHERE id = ${id}::uuid AND closed_at IS NULL`;
}

/** Closes the entry by the ordering doctor's acknowledgement; the rows changed. */
export function closeByAcknowledgement(tx, id) {
  return tx.$executeRaw`UPDATE lab_critical_entry SET closed_how = 'ACKNOWLEDGED' WHERE id = ${id}::uuid AND closed_at IS NULL`;
}

/**
 * One page of entries by status as rows for the entry view: open (not closed, oldest first), overdue (open since `cutoff` or earlier),
 * closed (newest closed first).
 */
export function entryPage(db, { status, cutoff, offset, limit }) {
  const where = status === "closed" ? Prisma.sql`c.closed_at IS NOT NULL` : status === "overdue" ? Prisma.sql`c.closed_at IS NULL AND c.opened_at <= ${cutoff}::timestamptz` : Prisma.sql`c.closed_at IS NULL`;
  const order = status === "closed" ? Prisma.sql`c.closed_at DESC, c.id` : Prisma.sql`c.opened_at, c.id`;
  return db.$queryRaw`SELECT ${ENTRY} ${ENTRY_FROM} WHERE ${where} ORDER BY ${order} OFFSET ${offset} LIMIT ${limit}`;
}

/** How many entries are open since `cutoff` or earlier (the menu badge). */
export async function overdueCount(db, cutoff) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM lab_critical_entry WHERE closed_at IS NULL AND opened_at <= ${cutoff}::timestamptz`;
  return row.n;
}
