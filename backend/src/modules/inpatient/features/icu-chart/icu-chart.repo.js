// The hourly ICU chart (tables ip_icu_observation with its ip_observation and ip_fluid_entry rows). Raw SQL for reads, Prisma for the
// inserts. The observation and the fluid lines go through the nursing repo's code (one vitals store); the guards (HIS27, HIS31) are the backstop.
import { Prisma } from "@prisma/client";
import { FLUID_SELECT, OBSERVATION_FROM, OBSERVATION_SELECT, insertFluid, insertObservation } from "../../internal/observation-store.js";

export { currentUnit } from "../../internal/icu-unit.js";
export { insertFluid, insertObservation };

const ICU_SELECT = Prisma.sql`
  i.mean_arterial_pressure AS "meanArterialPressure", i.cvp_cmh2o AS "cvpCmH2o", i.gcs_eye AS "gcsEye", i.gcs_verbal AS "gcsVerbal", i.gcs_verbal_t AS "gcsVerbalT",
  i.gcs_motor AS "gcsMotor", i.gcs_total AS "gcsTotal", i.pupil_left_mm AS "pupilLeftMm", i.pupil_left_reaction AS "pupilLeftReaction",
  i.pupil_right_mm AS "pupilRightMm", i.pupil_right_reaction AS "pupilRightReaction", i.rass, i.vent_mode AS "ventMode", i.fio2, i.peep,
  i.set_rate AS "setRate", i.tidal_volume_ml AS "tidalVolumeMl", i.peak_pressure AS "peakPressure", i.glucose_mg_dl AS "glucoseMgDl", i.infusions`;

/** Whether a ventilator episode of the admission was in place at `at` (inserted_at <= at < removed_at, not entered in error). */
export async function ventilatorInPlace(db, admissionId, at) {
  const [r] = await db.$queryRaw`SELECT 1 AS x FROM ip_device_episode WHERE admission_id = ${admissionId}::uuid AND kind = 'VENTILATOR' AND status <> 'ENTERED_IN_ERROR'
    AND inserted_at <= ${new Date(at)}::timestamptz AND (removed_at IS NULL OR removed_at > ${new Date(at)}::timestamptz)`;
  return r !== undefined;
}

export async function insertIcuRow(tx, { id, admissionId, patientId, observedAt, row }) {
  await tx.ipIcuObservation.create({
    data: {
      id,
      admissionId,
      patientId,
      observedAt: new Date(observedAt),
      meanArterialPressure: row.meanArterialPressure,
      cvpCmH2o: row.cvpCmH2o,
      gcsEye: row.gcsEye,
      gcsVerbal: row.gcsVerbal,
      gcsVerbalT: row.gcsVerbalT,
      gcsMotor: row.gcsMotor,
      gcsTotal: row.gcsTotal,
      pupilLeftMm: row.pupilLeftMm,
      pupilLeftReaction: row.pupilLeftReaction,
      pupilRightMm: row.pupilRightMm,
      pupilRightReaction: row.pupilRightReaction,
      rass: row.rass,
      ventMode: row.ventMode,
      fio2: row.fio2,
      peep: row.peep,
      setRate: row.setRate,
      tidalVolumeMl: row.tidalVolumeMl,
      peakPressure: row.peakPressure,
      glucoseMgDl: row.glucoseMgDl,
      infusions: row.infusions,
    },
    select: { id: true },
  });
}

/** One ICU entry (the observation row with its ICU row) by observation id, or null (an ordinary observation is not one). */
export async function entryRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${OBSERVATION_SELECT}, ${ICU_SELECT} ${OBSERVATION_FROM} JOIN ip_icu_observation i ON i.id = o.id WHERE o.id = ${id}::uuid AND o.icu_entry`;
  return r ?? null;
}

/** The admission's ICU entries observed in [from, to], oldest first (entries in error included). */
export function entriesBetween(db, admissionId, from, to) {
  return db.$queryRaw`
    SELECT ${OBSERVATION_SELECT}, ${ICU_SELECT} ${OBSERVATION_FROM} JOIN ip_icu_observation i ON i.id = o.id
     WHERE o.admission_id = ${admissionId}::uuid AND o.icu_entry AND o.observed_at >= ${from}::timestamptz AND o.observed_at <= ${to}::timestamptz
     ORDER BY o.observed_at, o.recorded_at, o.id`;
}

/** The intake and output lines of these entries (same admission, time, person and transaction as the entry): rows with entryId. */
export async function fluidsOfEntries(db, ids) {
  if (ids.length === 0) return [];
  return db.$queryRaw`
    SELECT o.id::text AS "entryId", ${FLUID_SELECT}
      FROM ip_observation o
      JOIN ip_fluid_entry f ON f.admission_id = o.admission_id AND f.observed_at = o.observed_at AND f.recorded_at = o.recorded_at AND f.recorded_by_staff_id = o.recorded_by_staff_id
      JOIN staff rs ON rs.id = f.recorded_by_staff_id LEFT JOIN staff es ON es.id = f.error_by_staff_id
     WHERE o.id = ANY(${ids}::uuid[]) AND o.icu_entry
     ORDER BY f.direction, f.route, f.volume_ml, f.id`;
}

/** { total, earlier, last } of the admission's ICU entries: any at all, any before `from`, and the latest not in error (observed_at). */
export async function entryFacts(db, admissionId, from) {
  const [r] = await db.$queryRaw`
    SELECT count(*)::int AS total, count(*) FILTER (WHERE observed_at < ${from}::timestamptz)::int AS earlier,
           max(observed_at) FILTER (WHERE status = 'ACTIVE') AS last
      FROM ip_observation WHERE admission_id = ${admissionId}::uuid AND icu_entry`;
  return r;
}

/** Enters the entry's observation in error (the guard sets who and when). Returns the rows changed. */
export function markObservationInError(tx, id, reason) {
  return tx.$executeRaw`UPDATE ip_observation SET status = 'ENTERED_IN_ERROR', error_reason = ${reason}, version = version + 1 WHERE id = ${id}::uuid AND status = 'ACTIVE' AND icu_entry`;
}

/** The ICU row and the entry's fluid lines enter error with the observation (in this order: the observation first, as the guards expect). */
export async function markRowAndFluidsInError(tx, id, reason) {
  await tx.$executeRaw`UPDATE ip_icu_observation SET status = 'ENTERED_IN_ERROR', version = version + 1 WHERE id = ${id}::uuid AND status = 'ACTIVE'`;
  await tx.$executeRaw`
    UPDATE ip_fluid_entry f SET status = 'ENTERED_IN_ERROR', error_reason = ${reason}, version = f.version + 1
      FROM ip_observation o
     WHERE o.id = ${id}::uuid AND f.admission_id = o.admission_id AND f.observed_at = o.observed_at AND f.recorded_at = o.recorded_at
       AND f.recorded_by_staff_id = o.recorded_by_staff_id AND f.status = 'ACTIVE'`;
}

/** The admission an ICU entry belongs to, or null. */
export async function admissionOfEntry(db, id) {
  const [r] = await db.$queryRaw`SELECT admission_id::text AS id FROM ip_observation WHERE id = ${id}::uuid AND icu_entry`;
  return r?.id ?? null;
}
