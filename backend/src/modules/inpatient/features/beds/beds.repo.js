// Beds and the board (tables bed, bed_reservation, bed_stay). Reads only here; state changes go through internal/write.js (moveBed).
import { Prisma } from "@prisma/client";

/** Beds of the units (null = all) with their live hold, open stay and occupant, as rows. Class and unit filters apply here. */
export async function boardRows(db, { units, unitId, bedClass, bedId }) {
  const filters = [Prisma.sql`b.active`];
  if (bedId) filters.push(Prisma.sql`b.id = ${bedId}::uuid`);
  if (units) filters.push(Prisma.sql`b.unit_id = ANY(${units}::uuid[])`);
  if (unitId) filters.push(Prisma.sql`b.unit_id = ${unitId}::uuid`);
  if (bedClass) filters.push(Prisma.sql`c.code = ${bedClass}::inpatient_ward_type`);
  return db.$queryRaw`
    SELECT b.id::text AS id, b.code, b.unit_id::text AS "unitId", u.name AS "unitName", c.code::text AS "bedClass", c.name AS "className",
           b.state::text AS state, b.state_since AS "stateSince", b.version, b.blocked_reason AS "blockedReason",
           r.id::text AS "reservationId", r.admission_id::text AS "reservationAdmissionId", r.transfer_id::text AS "reservationTransferId", r.expires_at AS "expiresAt",
           a.id::text AS "admissionId", a.admission_no AS "admissionNo", st.started_at AS "stayStartedAt", p.full_name AS "patientName", p.uhid
      FROM bed b
      JOIN unit u ON u.id = b.unit_id
      JOIN bed_class c ON c.id = b.bed_class_id
      LEFT JOIN bed_reservation r ON r.bed_id = b.id AND r.released_at IS NULL
      LEFT JOIN bed_stay st ON st.bed_id = b.id AND st.ended_at IS NULL AND st.voided_at IS NULL
      LEFT JOIN admission a ON a.id = COALESCE(st.admission_id, r.admission_id)
      LEFT JOIN patient p ON p.id = a.patient_id
     WHERE ${Prisma.join(filters, " AND ")}
     ORDER BY u.name, b.code`;
}

/** One bed as a board row (any state), or null. */
export async function oneRow(db, id) {
  const [row] = await boardRows(db, { bedId: id });
  return row ?? null;
}

export async function toCleanRows(db, { units, unitId }) {
  const filters = [Prisma.sql`b.active`, Prisma.sql`b.state IN ('VACANT_DIRTY', 'CLEANING')`];
  if (units) filters.push(Prisma.sql`b.unit_id = ANY(${units}::uuid[])`);
  if (unitId) filters.push(Prisma.sql`b.unit_id = ${unitId}::uuid`);
  return db.$queryRaw`
    SELECT b.id::text AS "bedId", b.code AS "bedCode", b.unit_id::text AS "bedUnitId", u.name AS "bedUnitName", c.code::text AS "bedClass", c.name AS "bedClassName",
           b.state::text AS state, b.state_since AS "stateSince", b.version
      FROM bed b JOIN unit u ON u.id = b.unit_id JOIN bed_class c ON c.id = b.bed_class_id
     WHERE ${Prisma.join(filters, " AND ")} ORDER BY b.state_since, b.code`;
}

/** The unit of an admission or a transfer chosen for (to flag allottable), or null when the id is unknown. */
export async function admissionExists(db, id) {
  const [row] = await db.$queryRaw`SELECT 1 AS one FROM admission WHERE id = ${id}::uuid`;
  return row !== undefined;
}
