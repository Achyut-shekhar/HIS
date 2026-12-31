// Referrals (table opd_referral). The trigger opd_referral_guard (HIS16) is the
// backstop for every rule the service checks first.
import { Prisma } from "@prisma/client";

/** Writes a new OPEN referral; its id. */
export async function insert(tx, r) {
  const row = await tx.opdReferral.create({
    data: {
      patientId: r.patientId,
      fromEncounterId: r.fromEncounterId,
      toDepartmentId: r.toDepartmentId,
      toDoctorStaffId: r.toDoctorStaffId,
      reason: r.reason,
    },
    select: { id: true },
  });
  return row.id;
}

/**
 * The referral locked FOR UPDATE until the transaction ends, or null:
 * { id, status, version, patientId, fromEncounterId, fromStatus, toDepartmentId, toDoctorStaffId, reason }.
 */
export async function lockById(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.status::text AS status, r.version, r.patient_id::text AS "patientId",
           r.from_encounter_id::text AS "fromEncounterId", fe.status::text AS "fromStatus",
           r.to_department_id::text AS "toDepartmentId", r.to_doctor_staff_id::text AS "toDoctorStaffId", r.reason
      FROM opd_referral r JOIN encounter fe ON fe.id = r.from_encounter_id
     WHERE r.id = ${id}::uuid
       FOR UPDATE OF r`;
  return row ?? null;
}

/** Moves a locked OPEN referral to VISITED (with the visit) or CANCELLED, from `version`; the rows changed. */
export async function move(tx, { id, version, status, visitedEncounterId = null }) {
  const { count } = await tx.opdReferral.updateMany({
    where: { id, version, status: "OPEN" },
    data: { status, visitedEncounterId, version: { increment: 1 } },
  });
  return count;
}

/** A referral for the outcome: { id, status, reason, departmentId, departmentName, doctorId, doctorName }, or null. */
export async function summaryById(db, id) {
  const [row] = await db.$queryRaw`
    SELECT r.id::text AS id, r.status::text AS status, r.reason, d.id::text AS "departmentId", d.name AS "departmentName",
           td.id::text AS "doctorId", td.full_name AS "doctorName"
      FROM opd_referral r JOIN department d ON d.id = r.to_department_id LEFT JOIN staff td ON td.id = r.to_doctor_staff_id
     WHERE r.id = ${id}::uuid`;
  return row ?? null;
}

/**
 * The referrals of a status, oldest first, at most `limit`. OPEN ones only
 * once their visit is finished (until then the doctor may still change the outcome).
 */
export async function listByStatus(db, status, limit) {
  const finished = status === "OPEN" ? Prisma.sql`AND fe.status = 'COMPLETED'` : Prisma.empty;
  return db.$queryRaw`
    SELECT r.id::text AS id, r.version, hospital_date(r.created_at)::text AS "referredOn",
           p.id::text AS "patientId", p.uhid, p.full_name AS "patientName",
           d.id::text AS "departmentId", d.name AS "departmentName",
           td.id::text AS "doctorId", td.full_name AS "doctorName", fd.full_name AS "fromDoctorName"
      FROM opd_referral r
      JOIN patient p ON p.id = r.patient_id
      JOIN department d ON d.id = r.to_department_id
      LEFT JOIN staff td ON td.id = r.to_doctor_staff_id
      JOIN encounter fe ON fe.id = r.from_encounter_id
      JOIN staff fd ON fd.id = fe.doctor_staff_id
     WHERE r.status = ${status}::opd_referral_status ${finished}
     ORDER BY r.created_at, r.id
     LIMIT ${limit}`;
}
