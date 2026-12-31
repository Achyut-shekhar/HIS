// Expiring lapsed bed holds (slice 17, spec W7): inpatient.expire_holds, every 5 minutes. A hold of a bed for an admission has an expiry
// (four hours); until now the next allotment or release of that bed recorded it as EXPIRED. This job does it by the database's clock, with
// the same helper the desk's actions use (internal/write.js expireIfDue), so the bed board shows the truth without waiting for a desk.
// Each hold is its own short transaction in the usual lock order (admission, bed, reservation); a hold another desk released, took over
// or whose bed moved in between is skipped, never an error.
// Transfer holds have no expiry (slice 16: expires_at is null and the database refuses one), so they are never selected here and
// transfer_hold_consistent stays true: an expired transfer hold cannot exist.
import { JOB_NAMES } from "@his/shared/census-rules";
import { expireIfDue, lockAdmission, lockBed, lockLiveReservation } from "../../internal/write.js";

/** The live admission holds past their expiry, by the database clock: [{ reservationId, bedId, admissionId }]. */
async function lapsedHolds(db) {
  return db.$queryRaw`
    SELECT r.id::text AS "reservationId", r.bed_id::text AS "bedId", r.admission_id::text AS "admissionId"
      FROM bed_reservation r
     WHERE r.released_at IS NULL AND r.transfer_id IS NULL AND r.admission_id IS NOT NULL AND r.expires_at IS NOT NULL AND r.expires_at <= now()
     ORDER BY r.expires_at, r.id`;
}

/** Releases one lapsed hold in the caller's transaction; true when it did, false when it was no longer there to release. */
export async function expireOneHold(tx, { reservationId, bedId, admissionId }) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', '3s', true)`;
  if (!(await lockAdmission(tx, admissionId))) return false;
  const bed = await lockBed(tx, bedId);
  if (!bed) return false;
  const hold = await lockLiveReservation(tx, bedId);
  if (!hold || hold.id !== reservationId || hold.transferId !== null) return false;
  return expireIfDue(tx, bed, hold);
}

export function expireHoldsJob() {
  return {
    name: JOB_NAMES.EXPIRE_HOLDS,
    async handler(run) {
      let expired = 0;
      let skipped = 0;
      for (const hold of await lapsedHolds(run.prisma)) {
        if (await run.withTx((tx) => expireOneHold(tx, hold))) expired += 1;
        else skipped += 1;
      }
      return { expired, skipped };
    },
  };
}
