// One booking (which is the study) as rows, and the views the radiology answers share. The guards (rad_booking_guard and friends,
// HIS19) are the backstop for every rule the services check first.
import { Prisma } from "@prisma/client";
import { iso, patientBrief, person } from "./radiology-common.js";

/** Columns and joins of a booking with its machine, order item, study, patient and visit's doctor. */
export const BOOKING_COLUMNS = Prisma.sql`
  b.id::text AS id, b.version, b.accession, b.status::text AS status, b.order_item_id::text AS "orderItemId", b.encounter_id::text AS "encounterId",
  m.id::text AS "machineId", m.code AS "machineCode", m.name AS "machineName", m.modality::text AS modality,
  b.starts_at AS "startsAt", b.ends_at AS "endsAt", bs.name AS "studyName", v.uses_contrast AS "usesContrast", v.preparation, b.slot_minutes AS "slotMinutes",
  i.note AS "clinicalQuestion", i.priority::text AS priority, (i.status = 'CANCELLED') AS "orderCancelled", b.cancel_reason AS "cancelReason",
  b.id_checked_at AS "idConfirmedAt", his_user_staff_id(b.id_checked_by_id)::text AS "idConfirmedByStaffId", his_user_staff_name(b.id_checked_by_id) AS "idConfirmedByName",
  b.consent_at AS "consentAt", his_user_staff_id(b.consent_by_id)::text AS "consentByStaffId", his_user_staff_name(b.consent_by_id) AS "consentByName",
  b.started_at AS "startedAt", b.finished_at AS "finishedAt", b.created_at AS "createdAt",
  b.patient_id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated",
  dr.full_name AS "doctorName", dr.id::text AS "doctorStaffId"`;

export const BOOKING_FROM = Prisma.sql`
  FROM rad_booking b
  JOIN rad_machine m ON m.id = b.machine_id
  JOIN clinical_order_item i ON i.id = b.order_item_id
  JOIN billable_service bs ON bs.id = i.service_id
  JOIN rad_definition_version v ON v.id = b.definition_version_id
  JOIN patient pt ON pt.id = b.patient_id
  JOIN encounter e ON e.id = b.encounter_id
  JOIN staff dr ON dr.id = e.doctor_staff_id`;

/** One booking as a row for bookingView, or null. */
export async function bookingRowById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} WHERE b.id = ${id}::uuid`;
  return row ?? null;
}

/** The booking locked FOR UPDATE: { id, version, status, startsAt, endsAt, machineId, orderItemId, encounterId, patientId } or null. */
export async function lockBooking(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, version, status::text AS status, starts_at AS "startsAt", ends_at AS "endsAt", machine_id::text AS "machineId",
           order_item_id::text AS "orderItemId", encounter_id::text AS "encounterId", patient_id::text AS "patientId", slot_minutes AS "slotMinutes"
      FROM rad_booking WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** The booking (the answers' `booking`) from a row and today's hospital date. */
export function bookingView(r, today) {
  return {
    id: r.id,
    version: r.version,
    accession: r.accession,
    status: r.status,
    orderItemId: r.orderItemId,
    encounterId: r.encounterId,
    machine: { id: r.machineId, code: r.machineCode, name: r.machineName, modality: r.modality },
    startsAt: iso(r.startsAt),
    endsAt: iso(r.endsAt),
    studyName: r.studyName,
    modality: r.modality,
    usesContrast: r.usesContrast === true,
    slotMinutes: r.slotMinutes,
    clinicalQuestion: r.clinicalQuestion,
    cancelReason: r.cancelReason,
    orderCancelled: r.orderCancelled === true,
    idConfirmedAt: iso(r.idConfirmedAt),
    idConfirmedBy: person(r.idConfirmedByStaffId, r.idConfirmedByName),
    consentAt: iso(r.consentAt),
    consentBy: person(r.consentByStaffId, r.consentByName),
    startedAt: iso(r.startedAt),
    finishedAt: iso(r.finishedAt),
    patient: patientBrief(r, today),
    doctor: { fullName: r.doctorName },
  };
}

/** The appointment slip's data from a row (the slip prints the patient's name and UHID, never more). */
export function slipView(r, hospitalName, printedAt, today) {
  return {
    hospitalName,
    accession: r.accession,
    patient: { fullName: r.patientName, uhid: r.uhid, ageText: patientBrief(r, today).ageText, sex: r.sex },
    studyName: r.studyName,
    modality: r.modality,
    machineName: r.machineName,
    startsAt: iso(r.startsAt),
    endsAt: iso(r.endsAt),
    preparation: r.preparation ?? null,
    usesContrast: r.usesContrast === true,
    printedAt: iso(printedAt),
  };
}
