// The SQL fragments and inserts for observations and intake and output lines that the nursing feature and the ICU chart share (one vitals
// store: an ICU entry is an ordinary observation with its ICU row). Raw SQL for reads, Prisma for the inserts.
import { Prisma } from "@prisma/client";

export const OBSERVATION_SELECT = Prisma.sql`
  o.id::text AS id, o.version, o.admission_id::text AS "admissionId", o.observed_at AS "observedAt", o.recorded_at AS "recordedAt",
  o.recorded_by_staff_id::text AS "recordedById", rs.full_name AS "recordedByName", o.status, o.error_reason AS "errorReason", o.error_at AS "errorAt",
  o.error_by_staff_id::text AS "errorById", es.full_name AS "errorByName",
  o.respiratory_rate AS "respiratoryRate", o.spo2, o.on_oxygen AS "onOxygen", o.systolic_bp AS "systolicBp", o.diastolic_bp AS "diastolicBp", o.pulse,
  o.temperature_tenths AS "temperatureTenths", o.consciousness, o.pain_score AS "painScore", o.note, o.icu_entry AS "icuEntry",
  o.score_calculated AS calculated, o.points, o.total_points AS total, o.highest_single_points AS "highestSingle", o.band,
  sv.version AS "scaleVersion", sv.status AS "scaleStatus",
  r.id::text AS "reviewId", r.reviewed_at AS "reviewedAt", r.reviewed_by_staff_id::text AS "reviewedById", rv.full_name AS "reviewedByName", r.note AS "reviewNote"`;
export const OBSERVATION_FROM = Prisma.sql`
  FROM ip_observation o
  JOIN staff rs ON rs.id = o.recorded_by_staff_id
  LEFT JOIN staff es ON es.id = o.error_by_staff_id
  JOIN ews_scale_version sv ON sv.id = o.scale_version_id
  LEFT JOIN ip_ews_review r ON r.observation_id = o.id
  LEFT JOIN staff rv ON rv.id = r.reviewed_by_staff_id`;

export async function insertObservation(tx, { admissionId, encounterId, patientId, observedAt, recordedByStaffId, body, scaleVersionId, score, icuEntry = false }) {
  const row = await tx.ipObservation.create({
    data: {
      admissionId,
      encounterId,
      patientId,
      observedAt: new Date(observedAt),
      recordedByStaffId,
      respiratoryRate: body.respiratoryRate ?? null,
      spo2: body.spo2 ?? null,
      onOxygen: body.onOxygen ?? null,
      systolicBp: body.systolicBp ?? null,
      diastolicBp: body.diastolicBp ?? null,
      pulse: body.pulse ?? null,
      temperatureTenths: body.temperatureTenths ?? null,
      consciousness: body.consciousness ?? null,
      painScore: body.painScore ?? null,
      note: body.note ?? null,
      scaleVersionId,
      scoreCalculated: score.calculated,
      points: score.calculated ? score.points : Prisma.DbNull,
      totalPoints: score.total,
      highestSingle: score.highestSingle,
      band: score.band,
      icuEntry,
    },
    select: { id: true },
  });
  return row.id;
}

export const FLUID_SELECT = Prisma.sql`
  f.id::text AS id, f.version, f.admission_id::text AS "admissionId", f.observed_at AS "observedAt", f.recorded_at AS "recordedAt",
  f.recorded_by_staff_id::text AS "recordedById", rs.full_name AS "recordedByName", f.direction, f.route, f.volume_ml AS "volumeMl", f.note, f.status,
  f.error_reason AS "errorReason", f.error_at AS "errorAt", f.error_by_staff_id::text AS "errorById", es.full_name AS "errorByName"`;
export async function insertFluid(tx, { admissionId, encounterId, patientId, observedAt, recordedByStaffId, body }) {
  const row = await tx.ipFluidEntry.create({
    data: { admissionId, encounterId, patientId, observedAt: new Date(observedAt), recordedByStaffId, direction: body.direction, route: body.route, volumeMl: body.volumeMl, note: body.note ?? null },
    select: { id: true },
  });
  return row.id;
}

