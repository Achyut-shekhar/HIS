// The unit of an admission's current bed (the ICU chart and the devices panel both need it).
import { Prisma } from "@prisma/client";

// Arrival in the current unit (ICU-2): the start of the unbroken run of the admission's non-voided stays in the unit of the stay `st` / bed `b`, walking back
// from the current stay through same-unit stays that ended where the next began (a move to another bed of the unit is not an arrival; a stay in another unit
// breaks the run). Used with `st` and `b` in scope.
const ARRIVAL = Prisma.sql`(
  WITH RECURSIVE run(id, started_at) AS (
    SELECT st.id, st.started_at
    UNION
    SELECT p.id, p.started_at FROM run r
      JOIN bed_stay p ON p.admission_id = st.admission_id AND p.voided_at IS NULL AND p.id <> r.id AND p.started_at <= r.started_at
                     AND p.ended_at BETWEEN r.started_at - interval '1 minute' AND r.started_at + interval '1 minute'
      JOIN bed pb ON pb.id = p.bed_id AND pb.unit_id = b.unit_id)
  SELECT min(started_at) FROM run)`;

/** The unit of the admission's current bed with when the patient reached it: { unitId, unitName, kind, arrivedAt, bedId } or null. */
export async function currentUnit(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT un.id::text AS "unitId", un.name AS "unitName", un.kind::text AS kind, ${ARRIVAL} AS "arrivedAt", b.id::text AS "bedId"
      FROM bed_stay st JOIN bed b ON b.id = st.bed_id JOIN unit un ON un.id = b.unit_id
     WHERE st.admission_id = ${admissionId}::uuid AND st.ended_at IS NULL AND st.voided_at IS NULL`;
  return r ?? null;
}

/**
 * When each admission's patient reached the unit of the CURRENT bed: the start of the unbroken run of stays in that unit (a move to another bed of
 * the same unit is not an arrival). Map admission id -> Date, for the admissions in a bed.
 */
export async function unitArrivals(db, admissionIds) {
  if (admissionIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT st.admission_id::text AS "admissionId", ${ARRIVAL} AS "arrivedAt"
      FROM bed_stay st JOIN bed b ON b.id = st.bed_id
     WHERE st.admission_id = ANY(${admissionIds}::uuid[]) AND st.ended_at IS NULL AND st.voided_at IS NULL`;
  return new Map(rows.map((r) => [r.admissionId, r.arrivedAt]));
}

