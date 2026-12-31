// Admission requests (table admission_request). The trigger admission_request_guard
// (HIS16) is the backstop for every rule the service checks first.
import { Prisma } from "@prisma/client";

const COLUMNS = Prisma.sql`
  a.id::text AS id, a.version, a.status::text AS status, a.ward_type::text AS "wardType", a.urgency::text AS urgency,
  a.diagnosis_code AS "diagnosisCode", a.diagnosis_text AS "diagnosisText", ic.title AS "diagnosisTitle", a.note,
  a.requested_at AS "requestedAt", a.handled_at AS "handledAt", a.external_ip_number AS "externalIpNumber",
  a.cancel_reason AS "cancelReason", hu.display_name AS "handledByName",
  a.source_encounter_id::text AS "encounterId", se.type::text AS "sourceType",
  p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate",
  p.birth_date_estimated AS "birthDateEstimated",
  d.id::text AS "departmentId", d.name AS "departmentName",
  c.id::text AS "consultantId", c.full_name AS "consultantName"`;

const FROM = Prisma.sql`
  FROM admission_request a
  JOIN patient p ON p.id = a.patient_id
  JOIN encounter se ON se.id = a.source_encounter_id
  JOIN department d ON d.id = a.department_id
  JOIN staff c ON c.id = a.consultant_staff_id
  LEFT JOIN icd10_code ic ON ic.code = a.diagnosis_code
  LEFT JOIN app_user hu ON hu.id = a.handled_by_id`;

/** Requests of a status, as rows of COLUMNS: REQUESTED urgent first then oldest; handled ones newest first. */
export async function listByStatus(db, status, limit) {
  const order =
    status === "REQUESTED"
      ? Prisma.sql`(a.urgency = 'URGENT') DESC, a.requested_at, a.id`
      : Prisma.sql`a.handled_at DESC, a.id`;
  return db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE a.status = ${status}::inpatient_admission_status ORDER BY ${order} LIMIT ${limit}`;
}

/** One request as a row of COLUMNS, or null. */
export async function findById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE a.id = ${id}::uuid`;
  return row ?? null;
}

/** Requests by id, as rows of COLUMNS. */
export async function findByIds(db, ids) {
  if (ids.length === 0) return [];
  return db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE a.id = ANY(${ids}::uuid[])`;
}

/** The request locked FOR UPDATE until the transaction ends: { id, status, version, ...what it is }, or null. */
export async function lockById(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, version, department_id::text AS "departmentId", consultant_staff_id::text AS "consultantId",
           ward_type::text AS "wardType", urgency::text AS urgency, diagnosis_code AS "diagnosisCode", diagnosis_text AS "diagnosisText", note
      FROM admission_request WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** Writes a new request; its id. The database sets the version and the time. */
export async function insert(tx, r) {
  const row = await tx.admissionRequest.create({
    data: {
      patientId: r.patientId,
      sourceEncounterId: r.encounterId,
      departmentId: r.departmentId,
      consultantStaffId: r.consultantStaffId,
      wardType: r.wardType,
      urgency: r.urgency,
      diagnosisCode: r.diagnosisCode,
      diagnosisText: r.diagnosisText,
      note: r.note,
    },
    select: { id: true },
  });
  return row.id;
}

/** Moves a locked REQUESTED request, from `version`; the rows changed. */
export async function move(tx, { id, version, status, externalIpNumber = null, cancelReason = null }) {
  const { count } = await tx.admissionRequest.updateMany({
    where: { id, version, status: "REQUESTED" },
    data: { status, externalIpNumber, cancelReason, version: { increment: 1 } },
  });
  return count;
}

/** The id of the request's admission in progress (not cancelled), or null. */
export async function liveAdmissionIdOf(db, requestId) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM admission WHERE admission_request_id = ${requestId}::uuid AND status <> 'CANCELLED' LIMIT 1`;
  return row?.id ?? null;
}

/** Whether the request has an admission in progress (not cancelled): the desk may not hand it on outside the portal meanwhile. */
export async function hasLiveAdmission(db, requestId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM admission WHERE admission_request_id = ${requestId}::uuid AND status <> 'CANCELLED') AS yes`;
  return row.yes === true;
}
