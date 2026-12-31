// Device episodes (table ip_device_episode): raw SQL for reads, Prisma for the insert. The guard (HIS31) and the partial unique index are the
// backstop for every rule the service checks first.
import { Prisma } from "@prisma/client";

const SELECT = Prisma.sql`
  d.id::text AS id, d.version, d.admission_id::text AS "admissionId", d.kind, d.detail, d.side, d.inserted_at AS "insertedAt", d.inserted_where AS "insertedWhere",
  d.inserted_by_staff_id::text AS "insertedById", ins.full_name AS "insertedByName", d.recorded_at AS "recordedAt", d.recorded_by_staff_id::text AS "recordedById",
  rec.full_name AS "recordedByName", d.note, d.status, d.removed_at AS "removedAt", d.removal_reason AS "removalReason", d.removal_reason_note AS "removalReasonNote",
  d.removed_by_staff_id::text AS "removedById", rem.full_name AS "removedByName", d.error_reason AS "errorReason", d.error_at AS "errorAt",
  d.error_by_staff_id::text AS "errorById", err.full_name AS "errorByName"`;
const FROM = Prisma.sql`
  FROM ip_device_episode d JOIN staff rec ON rec.id = d.recorded_by_staff_id LEFT JOIN staff ins ON ins.id = d.inserted_by_staff_id
  LEFT JOIN staff rem ON rem.id = d.removed_by_staff_id LEFT JOIN staff err ON err.id = d.error_by_staff_id`;

export async function deviceRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${SELECT} ${FROM} WHERE d.id = ${id}::uuid`;
  return r ?? null;
}

/** The admission's episodes, in place first (newest insertion first), then removed, then in error. */
export function devicesOf(db, admissionId) {
  return db.$queryRaw`
    SELECT ${SELECT} ${FROM} WHERE d.admission_id = ${admissionId}::uuid
     ORDER BY CASE d.status WHEN 'IN_PLACE' THEN 0 WHEN 'REMOVED' THEN 1 ELSE 2 END, d.inserted_at DESC, d.id`;
}

export async function admissionOfDevice(db, id) {
  const [r] = await db.$queryRaw`SELECT admission_id::text AS id FROM ip_device_episode WHERE id = ${id}::uuid`;
  return r?.id ?? null;
}

/** The admission's admission time (started_at). */
export async function admissionTime(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT started_at AS "startedAt" FROM admission WHERE id = ${admissionId}::uuid`;
  return r.startedAt;
}

/** Whether another episode of the kind (not in error) is in place or contained `insertedAt`: the new one would overlap it. An earlier, already ended one is no overlap. */
export async function overlappingOfKind(db, admissionId, kind, insertedAt) {
  const t = new Date(insertedAt);
  const [r] = await db.$queryRaw`SELECT 1 AS x FROM ip_device_episode WHERE admission_id = ${admissionId}::uuid AND kind = ${kind} AND status <> 'ENTERED_IN_ERROR'
    AND (status = 'IN_PLACE' OR (inserted_at <= ${t}::timestamptz AND removed_at > ${t}::timestamptz))`;
  return r !== undefined;
}

/** Whether a removal at `removedAt` would cover the start of a LATER episode of the same kind (not in error): that would overlap it. */
export async function laterEpisodeBefore(db, { id, admissionId, kind, insertedAt, removedAt }) {
  const [r] = await db.$queryRaw`SELECT 1 AS x FROM ip_device_episode WHERE admission_id = ${admissionId}::uuid AND kind = ${kind} AND status <> 'ENTERED_IN_ERROR'
    AND id <> ${id}::uuid AND inserted_at >= ${new Date(insertedAt)}::timestamptz AND inserted_at < ${new Date(removedAt)}::timestamptz`;
  return r !== undefined;
}

/** Who may be named as having put a device in: live holders of inpatient.device.record for the admission's current unit, and the doctors of its department holding it hospital-wide. */
export function inserterCandidates(db, admissionId) {
  return db.$queryRaw`
    SELECT DISTINCT s.id::text AS "staffId", s.full_name AS "fullName"
      FROM admission a
      JOIN encounter e ON e.id = a.encounter_id
      LEFT JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
      LEFT JOIN bed b ON b.id = st.bed_id
      JOIN user_role ur ON ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())
      JOIN role_permission rp ON rp.role_id = ur.role_id AND rp.permission = 'inpatient.device.record'
      JOIN app_user u ON u.id = ur.user_id AND u.status = 'ACTIVE'
      JOIN staff s ON s.id = u.staff_id AND s.status IN ('ACTIVE', 'NOTICE')
     WHERE a.id = ${admissionId}::uuid
       AND ((ur.unit_id IS NOT NULL AND ur.unit_id = b.unit_id) OR (ur.unit_id IS NULL AND s.department_id = e.department_id))
     ORDER BY s.full_name, s.id::text
     LIMIT 200`;
}

export async function staffExists(db, staffId) {
  const [r] = await db.$queryRaw`SELECT 1 AS x FROM staff WHERE id = ${staffId}::uuid`;
  return r !== undefined;
}

export async function insertDevice(tx, { admissionId, patientId, recordedByStaffId, body }) {
  const row = await tx.ipDeviceEpisode.create({
    data: {
      admissionId,
      patientId,
      kind: body.kind,
      detail: body.detail,
      side: body.side,
      insertedAt: new Date(body.insertedAt),
      insertedWhere: body.insertedWhere,
      insertedByStaffId: body.insertedByStaffId,
      recordedByStaffId,
      note: body.note,
    },
    select: { id: true },
  });
  return row.id;
}

export function removeDevice(tx, { id, version, removedAt, reason, reasonNote, removedByStaffId }) {
  return tx.$executeRaw`
    UPDATE ip_device_episode SET status = 'REMOVED', removed_at = ${removedAt}::timestamptz, removal_reason = ${reason}, removal_reason_note = ${reasonNote},
           removed_by_staff_id = ${removedByStaffId}::uuid, version = version + 1
     WHERE id = ${id}::uuid AND status = 'IN_PLACE' AND version = ${version}`;
}

export function markDeviceInError(tx, { id, version, reason }) {
  return tx.$executeRaw`
    UPDATE ip_device_episode SET status = 'ENTERED_IN_ERROR', error_reason = ${reason}, version = version + 1
     WHERE id = ${id}::uuid AND status IN ('IN_PLACE', 'REMOVED') AND version = ${version}`;
}
