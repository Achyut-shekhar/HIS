// Transfers between beds (tables transfer, bed_reservation, bed_stay). The HIS23 guards are the backstop for every rule the service checks.
import { Prisma } from "@prisma/client";
import { TRANSFER_COLUMNS_SQL, TRANSFER_FROM_SQL } from "../../internal/transfer-sql.js";

export async function insertTransfer(tx, t) {
  const [row] = await tx.$queryRaw`
    INSERT INTO transfer (admission_id, requested_ward_type, unit_id, reason, urgency)
    VALUES (${t.admissionId}::uuid, ${t.wardType}::inpatient_ward_type, ${t.unitId}::uuid, ${t.reason}, ${t.urgency}::inpatient_urgency)
    RETURNING id::text AS id`;
  return row.id;
}

/** The transfer locked FOR UPDATE: { id, admissionId, status, version, wardType, unitId }, or null. */
export async function lockTransfer(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, admission_id::text AS "admissionId", status::text AS status, version, requested_ward_type::text AS "wardType", unit_id::text AS "unitId"
      FROM transfer WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** Which admission a transfer is of, without locking (to lock in the order: admission, then transfer). */
export async function admissionOf(db, transferId) {
  const [row] = await db.$queryRaw`SELECT admission_id::text AS id FROM transfer WHERE id = ${transferId}::uuid`;
  return row?.id ?? null;
}

export async function moveTransfer(tx, transfer, status, { cancelReason = null } = {}) {
  const changed = await tx.$executeRaw`
    UPDATE transfer SET status = ${status}::transfer_status, cancel_reason = ${cancelReason}, version = version + 1 WHERE id = ${transfer.id}::uuid AND version = ${transfer.version}`;
  if (changed !== 1) throw new Error("transfer: the locked transfer did not change");
  transfer.version += 1;
  transfer.status = status;
}

export async function insertHold(tx, { bedId, transferId, classDifferenceReason }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO bed_reservation (bed_id, transfer_id, class_difference_reason) VALUES (${bedId}::uuid, ${transferId}::uuid, ${classDifferenceReason}) RETURNING id::text AS id`;
  return row.id;
}

export async function holdOf(tx, transferId) {
  const [row] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.bed_id::text AS "bedId", r.class_difference_reason AS "classDifferenceReason", b.unit_id::text AS "unitId"
      FROM bed_reservation r JOIN bed b ON b.id = r.bed_id WHERE r.transfer_id = ${transferId}::uuid AND r.released_at IS NULL`;
  return row ?? null;
}

export async function openStay(tx, admissionId) {
  const [row] = await tx.$queryRaw`
    SELECT s.id::text AS id, s.bed_id::text AS "bedId" FROM bed_stay s WHERE s.admission_id = ${admissionId}::uuid AND s.ended_at IS NULL AND s.voided_at IS NULL`;
  return row ?? null;
}

export async function endStay(tx, stayId) {
  const changed = await tx.$executeRaw`UPDATE bed_stay SET ended_at = now() WHERE id = ${stayId}::uuid AND ended_at IS NULL AND voided_at IS NULL`;
  if (changed !== 1) throw new Error("stay: the open stay did not change");
}

export async function insertTransferStay(tx, { admissionId, bedId, bedClassId, transferId, classDifferenceReason }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO bed_stay (admission_id, bed_id, bed_class_id, transfer_id, class_difference_reason)
    VALUES (${admissionId}::uuid, ${bedId}::uuid, ${bedClassId}::uuid, ${transferId}::uuid, ${classDifferenceReason}) RETURNING id::text AS id`;
  return row.id;
}

/** Transfers (rows of TRANSFER_COLUMNS) newest-urgent-first, for the search; `visible` is a list of SQL conditions OR'd together. */
export async function searchRows(db, { statuses, unitId, visible, offset, limit }) {
  const filters = [Prisma.sql`t.status = ANY(${statuses}::transfer_status[])`, Prisma.sql`(${Prisma.join(visible, " OR ")})`];
  if (unitId) filters.push(Prisma.sql`(fb.unit_id = ${unitId}::uuid OR tb.unit_id = ${unitId}::uuid)`);
  return db.$queryRaw`
    SELECT ${TRANSFER_COLUMNS_SQL} ${TRANSFER_FROM_SQL} WHERE ${Prisma.join(filters, " AND ")}
     ORDER BY (t.urgency = 'URGENT') DESC, t.requested_at, t.id OFFSET ${offset} LIMIT ${limit}`;
}
