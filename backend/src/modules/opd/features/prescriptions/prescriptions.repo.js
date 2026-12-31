import { Prisma } from "@prisma/client";

// Prescriptions (tables prescription, prescription_line) and what the
// prescription screens read around them. The trigger functions
// prescription_guard, prescription_line_guard and prescription_has_lines
// (HIS15) are the backstop for every rule the service checks first. Doses and
// limits are read as text.

/** The patient's birth date (YYYY-MM-DD) or null. */
export async function birthDateOf(db, patientId) {
  const [row] = await db.$queryRaw`SELECT birth_date::text AS "birthDate" FROM patient WHERE id = ${patientId}::uuid`;
  return row?.birthDate ?? null;
}

/** An unlocked read of the visit if it is this doctor's: { id, status, patientId }, or null. */
export async function ownVisit(db, visitId, doctorStaffId) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, status::text AS status, patient_id::text AS "patientId"
      FROM encounter WHERE id = ${visitId}::uuid AND doctor_staff_id = ${doctorStaffId}::uuid`;
  return row ?? null;
}

/** The generic ids (with names) already in the visit's SIGNED prescriptions: Map genericId -> name. */
export async function signedGenerics(db, encounterId) {
  const rows = await db.$queryRaw`
    SELECT DISTINCT g.id::text AS id, g.name
      FROM prescription_line l
      JOIN prescription p ON p.id = l.prescription_id
      JOIN drug_item i ON i.id = l.item_id
      JOIN drug_generic g ON g.id = i.generic_id
     WHERE l.encounter_id = ${encounterId}::uuid AND p.status = 'SIGNED'`;
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Writes a prescription of the visit; its id. */
export async function insertPrescription(tx, { encounterId, patientId, doctorStaffId, doseRuleSetId }) {
  const row = await tx.prescription.create({ data: { encounterId, patientId, doctorStaffId, doseRuleSetId }, select: { id: true } });
  return row.id;
}

/** Writes one line. `dose` is a number; Prisma stores it as the exact decimal it prints as. */
export function insertLine(tx, { prescriptionId, encounterId, patientId, position, line }) {
  return tx.prescriptionLine.create({
    data: {
      prescriptionId,
      encounterId,
      patientId,
      itemId: line.itemId,
      position,
      dose: String(line.dose),
      doseUnit: line.doseUnit,
      route: line.route,
      frequency: line.frequency,
      durationDays: line.durationDays,
      instructions: line.instructions,
      allergyCheck: line.allergyCheck,
      allergyOverrideReason: line.allergyOverrideReason,
      doseCheck: line.doseCheck,
      doseRuleId: line.doseRuleId,
      doseOverrideReason: line.doseOverrideReason,
    },
    select: { id: true },
  });
}

const PRESCRIPTION_SELECT = Prisma.sql`
    SELECT p.id::text AS id, p.encounter_id::text AS "visitId", p.version, p.status::text AS status, p.signed_at AS "signedAt",
           p.cancelled_at AS "cancelledAt", p.cancel_reason AS "cancelReason", st.full_name AS "doctorName"
      FROM prescription p JOIN staff st ON st.id = p.doctor_staff_id`;

/** The visit's prescriptions, newest first. */
export function prescriptionsOfVisit(db, encounterId) {
  return db.$queryRaw`${PRESCRIPTION_SELECT} WHERE p.encounter_id = ${encounterId}::uuid ORDER BY p.signed_at DESC, p.id DESC`;
}

/** One prescription row, or null. */
export async function prescriptionById(db, id) {
  const [row] = await db.$queryRaw`${PRESCRIPTION_SELECT} WHERE p.id = ${id}::uuid`;
  return row ?? null;
}

/** The lines of these prescriptions, in position order. */
export function linesOf(db, prescriptionIds) {
  return db.$queryRaw`
    SELECT l.prescription_id::text AS "prescriptionId", l.position, l.dose::text AS dose, l.dose_unit::text AS "doseUnit",
           l.route::text AS route, l.frequency::text AS frequency, l.duration_days AS "durationDays", l.instructions,
           l.allergy_check::text AS "allergyCheck", l.allergy_override_reason AS "allergyOverrideReason",
           l.dose_check::text AS "doseCheck", l.dose_override_reason AS "doseOverrideReason",
           i.code, g.name AS "genericName", i.strength, i.form::text AS form
      FROM prescription_line l
      JOIN drug_item i ON i.id = l.item_id
      JOIN drug_generic g ON g.id = i.generic_id
     WHERE l.prescription_id = ANY(${prescriptionIds}::uuid[])
     ORDER BY l.prescription_id, l.position`;
}

/** The newest prescription id of a visit, or null (the key of the access log). */
export async function latestPrescriptionId(db, encounterId) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id FROM prescription WHERE encounter_id = ${encounterId}::uuid ORDER BY signed_at DESC, id DESC LIMIT 1`;
  return row?.id ?? null;
}

/** A prescription of this doctor's own visit, unlocked: { id, encounterId }, or null. */
export async function ownPrescription(db, id, doctorStaffId) {
  const [row] = await db.$queryRaw`
    SELECT p.id::text AS id, p.encounter_id::text AS "encounterId"
      FROM prescription p JOIN encounter e ON e.id = p.encounter_id
     WHERE p.id = ${id}::uuid AND e.doctor_staff_id = ${doctorStaffId}::uuid`;
  return row ?? null;
}

/** The prescription locked FOR UPDATE: { id, status, version }, or null. */
export async function lockPrescription(tx, id) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id, status::text AS status, version FROM prescription WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** Cancels the locked prescription from `version`; the rows changed. */
export async function cancelPrescription(tx, { id, version, reason }) {
  const { count } = await tx.prescription.updateMany({ where: { id, version }, data: { status: "CANCELLED", cancelReason: reason, version: { increment: 1 } } });
  return count;
}

/** Today's SIGNED prescriptions (signed on the hospital date `today`), newest first, at most `limit`. */
export function signedOnDay(db, { today, limit }) {
  return db.$queryRaw`
    SELECT p.id::text AS id, p.encounter_id::text AS "visitId", p.signed_at AS "signedAt", st.full_name AS "doctorName",
           pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex,
           pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated",
           (SELECT count(*)::int FROM prescription_line l WHERE l.prescription_id = p.id) AS "lineCount"
      FROM prescription p
      JOIN staff st ON st.id = p.doctor_staff_id
      JOIN patient pt ON pt.id = p.patient_id
     WHERE p.status = 'SIGNED' AND (p.signed_at AT TIME ZONE 'Asia/Kolkata')::date = ${today}::date
     ORDER BY p.signed_at DESC, p.id DESC
     LIMIT ${limit}`;
}
