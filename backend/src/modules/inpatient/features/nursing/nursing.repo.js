// Observations, doctors' reviews, intake and output and risk reassessments (tables ip_observation, ip_ews_review, ip_fluid_entry,
// ip_risk_assessment). Raw SQL for reads (batched: one query whatever the number of admissions), Prisma for the inserts. The database
// guards (HIS27) are the backstop for every rule the services check first.
import { Prisma } from "@prisma/client";
import { FLUID_SELECT, OBSERVATION_FROM, OBSERVATION_SELECT, insertFluid, insertObservation } from "../../internal/observation-store.js";

export { insertFluid, insertObservation };

// ---- Observations
export async function observationRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${OBSERVATION_SELECT} ${OBSERVATION_FROM} WHERE o.id = ${id}::uuid`;
  return r ?? null;
}

/** The admission's observations taken in [from, to], oldest first (entries in error included). */
export function observationsBetween(db, admissionId, from, to) {
  return db.$queryRaw`
    SELECT ${OBSERVATION_SELECT} ${OBSERVATION_FROM}
     WHERE o.admission_id = ${admissionId}::uuid AND o.observed_at >= ${from}::timestamptz AND o.observed_at <= ${to}::timestamptz
     ORDER BY o.observed_at, o.recorded_at, o.id`;
}

/** The admission an observation, a fluid entry or a risk assessment belongs to, or null. */
export async function admissionOfEntry(db, table, id) {
  const sql = {
    ip_observation: Prisma.sql`SELECT admission_id::text AS id FROM ip_observation WHERE id = ${id}::uuid AND NOT icu_entry`, // an ICU entry is entered in error through the ICU chart (its three rows together)
    
    ip_fluid_entry: Prisma.sql`SELECT admission_id::text AS id FROM ip_fluid_entry WHERE id = ${id}::uuid`,
    ip_risk_assessment: Prisma.sql`SELECT admission_id::text AS id FROM ip_risk_assessment WHERE id = ${id}::uuid`,
  }[table];
  const [r] = await db.$queryRaw(sql);
  return r?.id ?? null;
}

/** Enters a row of one of the three tables in error (the guard sets who and when). */
export async function markInError(tx, table, id, reason) {
  const sql = {
    ip_observation: Prisma.sql`UPDATE ip_observation SET status = 'ENTERED_IN_ERROR', error_reason = ${reason}, version = version + 1 WHERE id = ${id}::uuid AND status = 'ACTIVE'`,
    ip_fluid_entry: Prisma.sql`UPDATE ip_fluid_entry SET status = 'ENTERED_IN_ERROR', error_reason = ${reason}, version = version + 1 WHERE id = ${id}::uuid AND status = 'ACTIVE'`,
    ip_risk_assessment: Prisma.sql`UPDATE ip_risk_assessment SET status = 'ENTERED_IN_ERROR', error_reason = ${reason}, version = version + 1 WHERE id = ${id}::uuid AND status = 'ACTIVE'`,
  }[table];
  return tx.$executeRaw(sql);
}

export async function insertReview(tx, { observationId, admissionId, reviewedByStaffId, note }) {
  const row = await tx.ipEwsReview.create({ data: { observationId, admissionId, reviewedByStaffId, note }, select: { id: true } });
  return row.id;
}

/**
 * The facts the early-warning flags need, for these admissions as of `asOf` (null: as things stand now): per admission the scored, not-in-error
 * observations from the latest one scored BELOW medium (inclusive) to the latest, each { id, observedAt, band, total, reviewed }. That is
 * the current run plus the observation that ends it, whatever the stay's length. "As of" counts only what was known then: entered by
 * `asOf`, not yet in error at `asOf`, reviewed by `asOf` (null: no such limits). Map admission id -> rows oldest first.
 */
export async function runRows(db, admissionIds, asOf) {
  const out = new Map(admissionIds.map((id) => [id, []]));
  if (admissionIds.length === 0) return out;
  const rows = await db.$queryRaw`
    WITH scored AS (
      SELECT o.admission_id, o.id, o.observed_at, o.recorded_at, o.band, o.total_points, (r.id IS NOT NULL AND (${asOf}::timestamptz IS NULL OR r.reviewed_at <= ${asOf}::timestamptz)) AS reviewed
        FROM ip_observation o LEFT JOIN ip_ews_review r ON r.observation_id = o.id
       WHERE o.admission_id = ANY(${admissionIds}::uuid[]) AND o.band IS NOT NULL AND (${asOf}::timestamptz IS NULL OR o.recorded_at <= ${asOf}::timestamptz)
         AND (o.status = 'ACTIVE' OR (${asOf}::timestamptz IS NOT NULL AND o.error_at > ${asOf}::timestamptz))),
    cut AS (SELECT admission_id, max(observed_at) AS t FROM scored WHERE band IN ('ZERO', 'LOW', 'LOW_MEDIUM') GROUP BY admission_id)
    SELECT s.admission_id::text AS "admissionId", s.id::text AS id, s.observed_at AS "observedAt", s.recorded_at AS "recordedAt", s.band, s.total_points AS total, s.reviewed
      FROM scored s LEFT JOIN cut c ON c.admission_id = s.admission_id
     WHERE c.t IS NULL OR s.observed_at >= c.t
     ORDER BY s.admission_id, s.observed_at, s.recorded_at, s.id`;
  for (const r of rows) out.get(r.admissionId).push(r);
  return out;
}

// ---- Fluids
const FLUID_FROM = Prisma.sql`FROM ip_fluid_entry f JOIN staff rs ON rs.id = f.recorded_by_staff_id LEFT JOIN staff es ON es.id = f.error_by_staff_id`;

export async function fluidRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${FLUID_SELECT} ${FLUID_FROM} WHERE f.id = ${id}::uuid`;
  return r ?? null;
}

/** Entries whose hospital date is from..to (inclusive), oldest first (those in error included). */
export function fluidsBetweenDates(db, admissionId, from, to) {
  return db.$queryRaw`
    SELECT ${FLUID_SELECT} ${FLUID_FROM}
     WHERE f.admission_id = ${admissionId}::uuid AND hospital_date(f.observed_at) BETWEEN ${from}::date AND ${to}::date
     ORDER BY f.observed_at, f.recorded_at, f.id`;
}

/** Today's fluid balance (in minus out, active entries) per admission: Map admission id -> mL. */
export async function fluidBalances(db, admissionIds, date) {
  const out = new Map(admissionIds.map((id) => [id, 0]));
  if (admissionIds.length === 0) return out;
  const rows = await db.$queryRaw`
    SELECT f.admission_id::text AS "admissionId", sum(CASE WHEN f.direction = 'IN' THEN f.volume_ml ELSE -f.volume_ml END)::int AS balance
      FROM ip_fluid_entry f WHERE f.admission_id = ANY(${admissionIds}::uuid[]) AND f.status = 'ACTIVE' AND hospital_date(f.observed_at) = ${date}::date
     GROUP BY f.admission_id`;
  for (const r of rows) out.set(r.admissionId, r.balance);
  return out;
}

// ---- Risks
const RISK_SELECT = Prisma.sql`
  x.id::text AS id, x.version, x.admission_id::text AS "admissionId", x.kind, x.level, x.score, x.note, x.assessed_at AS "assessedAt",
  x.assessed_by_staff_id::text AS "assessedById", s.full_name AS "assessedByName", x.status, x.error_reason AS "errorReason", x.error_at AS "errorAt",
  x.error_by_staff_id::text AS "errorById", es.full_name AS "errorByName"`;
const RISK_FROM = Prisma.sql`FROM ip_risk_assessment x JOIN staff s ON s.id = x.assessed_by_staff_id LEFT JOIN staff es ON es.id = x.error_by_staff_id`;

export async function insertRisk(tx, { admissionId, encounterId, patientId, assessedByStaffId, body }) {
  const row = await tx.ipRiskAssessment.create({
    data: { admissionId, encounterId, patientId, assessedByStaffId, kind: body.kind, level: body.level, score: body.score ?? null, note: body.note ?? null },
    select: { id: true },
  });
  return row.id;
}

export async function riskRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${RISK_SELECT} ${RISK_FROM} WHERE x.id = ${id}::uuid`;
  return r ?? null;
}

export function riskHistory(db, admissionId) {
  return db.$queryRaw`SELECT ${RISK_SELECT} ${RISK_FROM} WHERE x.admission_id = ${admissionId}::uuid ORDER BY x.assessed_at DESC, x.id DESC LIMIT 200`;
}

/** The admission's own nursing assessment (slice 16, the latest version) as the first assessment of each kind: one row, or null. */
export async function admissionAssessment(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT n.id::text AS id, n.fall_risk AS "fallRisk", n.pressure_risk AS "pressureRisk", n.created_at AS "assessedAt",
           his_user_staff_id(n.created_by_id)::text AS "staffId", his_user_staff_name(n.created_by_id) AS "staffName"
      FROM nursing_assessment n WHERE n.admission_id = ${admissionId}::uuid ORDER BY n.version_no DESC LIMIT 1`;
  return r ?? null;
}

/**
 * When the latest active assessment of each kind was made, and when the ward received the patient (a transfer, null for the first stay), for
 * these admissions: Map admission id -> { FALL: Date | null, PRESSURE: Date | null, transferReceivedAt: Date | null }. Three queries for the lot.
 */
export async function riskFacts(db, admissionIds) {
  const out = new Map(admissionIds.map((id) => [id, { FALL: null, PRESSURE: null, transferReceivedAt: null }]));
  if (admissionIds.length === 0) return out;
  const later = (a, b) => (a === null || b > a ? b : a);
  const ward = await db.$queryRaw`
    SELECT admission_id::text AS "admissionId", kind, max(assessed_at) AS at FROM ip_risk_assessment
     WHERE admission_id = ANY(${admissionIds}::uuid[]) AND status = 'ACTIVE' GROUP BY admission_id, kind`;
  for (const r of ward) out.get(r.admissionId)[r.kind] = r.at;
  const first = await db.$queryRaw`
    SELECT DISTINCT ON (n.admission_id) n.admission_id::text AS "admissionId", n.created_at AS at FROM nursing_assessment n
     WHERE n.admission_id = ANY(${admissionIds}::uuid[]) ORDER BY n.admission_id, n.version_no DESC`;
  for (const r of first) {
    const f = out.get(r.admissionId);
    f.FALL = later(f.FALL, r.at);
    f.PRESSURE = later(f.PRESSURE, r.at);
  }
  const moved = await db.$queryRaw`
    SELECT st.admission_id::text AS "admissionId", st.started_at AS at FROM bed_stay st
     WHERE st.admission_id = ANY(${admissionIds}::uuid[]) AND st.ended_at IS NULL AND st.voided_at IS NULL AND st.transfer_id IS NOT NULL`;
  for (const r of moved) out.get(r.admissionId).transferReceivedAt = r.at;
  return out;
}
