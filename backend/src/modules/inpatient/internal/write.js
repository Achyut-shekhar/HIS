// The writes the admission, bed and transfer features share, inside the caller's transaction. The database guards (HIS23) are the
// backstop for every rule checked first here; each helper locks what it changes. Lock order, everywhere: admission request, admission,
// transfer, bed(s), reservation; the admission number's counter last.
import { problems, HttpProblem } from "#platform/http/problem.js";
import { PROBLEM } from "@his/shared/problems";

const conflict = (code, title, extra) => new HttpProblem(409, code, title, extra);

/** The admission locked FOR UPDATE: the fields every write checks, or null. */
export async function lockAdmission(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, version, patient_id::text AS "patientId", encounter_id::text AS "encounterId",
           admission_request_id::text AS "admissionRequestId", department_id::text AS "departmentId", payer_kind::text AS "payerKind",
           is_emergency AS "isEmergency", requested_ward_type::text AS "requestedWardType"
      FROM admission WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** The bed locked FOR UPDATE, or null. */
export async function lockBed(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT b.id::text AS id, b.code, b.unit_id::text AS "unitId", b.bed_class_id::text AS "bedClassId", c.code::text AS "classCode",
           b.state::text AS state, b.state_since AS "stateSince", b.version, b.active
      FROM bed b JOIN bed_class c ON c.id = b.bed_class_id WHERE b.id = ${id}::uuid FOR UPDATE OF b`;
  return row ?? null;
}

/** The live reservation of a bed (released_at null) locked FOR UPDATE, or null. */
export async function lockLiveReservation(tx, bedId) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, admission_id::text AS "admissionId", transfer_id::text AS "transferId", expires_at AS "expiresAt", version,
           (expires_at IS NOT NULL AND expires_at <= now()) AS expired
      FROM bed_reservation WHERE bed_id = ${bedId}::uuid AND released_at IS NULL FOR UPDATE`;
  return row ?? null;
}

/** Moves a locked bed to `to` by `via` (the database checks the move against the state machine and writes the event). */
export async function moveBed(tx, bed, to, via, { reason = null, admissionId = null, transferId = null } = {}) {
  const changed = await tx.$executeRaw`
    UPDATE bed SET state = ${to}::bed_state, change_via = ${via}, change_reason = ${reason},
           change_admission_id = ${admissionId}::uuid, change_transfer_id = ${transferId}::uuid, version = version + 1
     WHERE id = ${bed.id}::uuid AND version = ${bed.version}`;
  if (changed !== 1) throw new Error("bed: the locked bed did not change");
  bed.version += 1;
  bed.state = to;
}

/** Releases a locked live reservation with a reason (RELEASED, EXPIRED, ALLOTTED, CANCELLED); `bed` goes back to vacant when `freeBed`. */
export async function releaseReservation(tx, reservation, reason) {
  const changed = await tx.$executeRaw`
    UPDATE bed_reservation SET release_reason = ${reason}, version = version + 1 WHERE id = ${reservation.id}::uuid AND released_at IS NULL`;
  if (changed !== 1) throw new Error("reservation: the locked reservation did not change");
}

/**
 * Whether a locked reservation's time has passed (a transfer hold, which has no expiry, never does). The database's clock decides,
 * because its guard refuses an EXPIRED release before expires_at; the board reads the same rule at the app's clock (shared reservationState).
 */
export const isExpired = (reservation) => reservation.expired === true;

/**
 * Frees a reserved bed whose hold has expired (the next allotment, release or hold finds it): the hold is released as EXPIRED and the
 * bed is vacant and clean again. Returns true when it did.
 */
export async function expireIfDue(tx, bed, reservation) {
  if (bed.state !== "RESERVED" || !reservation || !isExpired(reservation)) return false;
  await releaseReservation(tx, reservation, "EXPIRED");
  await moveBed(tx, bed, "VACANT_CLEAN", "EXPIRE");
  return true;
}

/** Moves a locked admission to `status` from `version`; the database stamps the times and checks the move. */
export async function moveAdmission(tx, admission, status, { cancelReason = null } = {}) {
  const changed = await tx.$executeRaw`
    UPDATE admission SET status = ${status}::admission_status, cancel_reason = ${cancelReason}, version = version + 1
     WHERE id = ${admission.id}::uuid AND version = ${admission.version}`;
  if (changed !== 1) throw new Error("admission: the locked admission did not change");
  admission.version += 1;
  admission.status = status;
}

/** Moves the encounter of an admission (IPD): WAITING -> IN_CONSULTATION (the ward received the patient) or CANCELLED. */
export async function moveEncounter(tx, encounterId, status, { cancelReason = null } = {}) {
  const changed = await tx.$executeRaw`
    UPDATE encounter SET status = ${status}::opd_visit_status, cancel_reason = ${cancelReason}, version = version + 1 WHERE id = ${encounterId}::uuid`;
  if (changed !== 1) throw new Error("encounter: the inpatient encounter did not change");
}

/** Moves the admission request: ADMITTED when a bed is allotted, back to REQUESTED when the admission has none. */
export async function moveRequest(tx, requestId, status) {
  const changed = await tx.$executeRaw`
    UPDATE admission_request SET status = ${status}::inpatient_admission_status, version = version + 1 WHERE id = ${requestId}::uuid`;
  if (changed !== 1) throw new Error("admission request: the request did not change");
}

/** 409 conflict unless the version sent is the record's. */
export function sameVersion(locked, version) {
  if (locked.version !== version) throw problems.conflict();
}

export { conflict, PROBLEM };
