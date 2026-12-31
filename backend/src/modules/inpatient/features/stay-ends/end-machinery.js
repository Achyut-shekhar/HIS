// What every way of ending a stay shares (slice 25, E2): the common end machinery, reusing slice 24's departure writes (departure-writes.js) instead of copying them.
// Lock order, as everywhere: Idempotency-Key, admission FOR UPDATE, its encounter, then the end record, the orders, the diet order and the bed; a counter last.
import { END_STOP_REASON, stayEndedReason } from "@his/shared/stay-end-rules";
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { cancelBookedStudyOfItemIn } from "#modules/radiology/index.js";
import { lockAdmission, lockBed, moveAdmission, moveBed, moveEncounter } from "../../internal/write.js";
import { notInWard } from "../../internal/ward-care.js";
import * as writes from "../../internal/departure-writes.js";
import * as discharge from "../../internal/stay-end-reads.js";
import * as otBookings from "../../internal/stay-end-reads.js";
import * as repo from "./stay-end.repo.js";

export const conflict = (code, title, extra = {}) => new HttpProblem(409, code, title, extra);

/** The admission locked FOR UPDATE with its encounter, IN_WARD (409 admission_not_in_ward). Returns the locked admission. */
export async function lockInWard(tx, id) {
  const locked = await lockAdmission(tx, id);
  if (!locked) throw problems.notFound();
  if (locked.status !== "IN_WARD") throw notInWard(locked.status);
  await tx.$queryRaw`SELECT 1 FROM encounter WHERE id = ${locked.encounterId}::uuid FOR UPDATE`;
  return locked;
}

/** 409 end_record_exists when the admission already has a live end record (RECORDED or ENDED). */
export async function refuseIfRecorded(tx, admissionId) {
  const existing = await repo.liveRecordId(tx, admissionId);
  if (existing) throw conflict(PROBLEM.END_RECORD_EXISTS, "This admission already has a record of how the stay ended", { endRecordId: existing });
}

/**
 * Recording any end closes the live discharge advice with the reason "Stay ended: <kind>" and voids a valid gate pass, in the same transaction (E2). The pass is voided
 * first (the advice cannot be withdrawn while a valid pass stands); nothing is restored when the record is withdrawn.
 */
export async function closeAdviceAndPass(tx, { admissionId, kind, staffId }) {
  await repo.voidValidPass(tx, admissionId);
  const advice = await repo.liveAdviceLocked(tx, admissionId);
  if (advice && (await discharge.withdrawAdvice(tx, { id: advice.id, version: advice.version, staffId, reason: stayEndedReason(kind) })) !== 1) {
    throw conflict(PROBLEM.CONFLICT, "The discharge advice changed: try again");
  }
}

/** Every active medicine order stops with the reason in words (LAMA, Referred out, Died, Absconded). The orders are locked FOR UPDATE first. */
export async function stopMedicineOrders(tx, { admissionId, kind }) {
  for (const o of await discharge.activeMedOrdersLocked(tx, admissionId)) {
    if ((await writes.stopOrder(tx, { id: o.id, reason: END_STOP_REASON[kind], version: o.version })) !== 1) throw conflict(PROBLEM.CONFLICT, "A medicine order changed: try again");
  }
}

/**
 * Orders that have not started are cancelled through each module's own cancel path (SE5): lab items with no sample collected and imaging items with no booking or a
 * booking still BOOKED (that booking too) through opd's `cancelItemIn`, which reverses a charge already posted; OT bookings with no case. In progress finishes normally.
 * Returns { items, bookings }, the counts cancelled.
 */
export async function cancelPendingOrders(tx, { admissionId, encounterId, kind, opd }) {
  const reason = stayEndedReason(kind);
  let items = 0;
  for (const it of await repo.pendingItemsLocked(tx, encounterId)) {
    await cancelBookedStudyOfItemIn(tx, { orderItemId: it.id, reason });
    await opd.cancelItemIn(tx, { id: it.id, version: it.version }, reason);
    items += 1;
  }
  let bookings = 0;
  for (const b of await repo.pendingOtBookingsLocked(tx, admissionId)) {
    await otBookings.cancelOtBooking(tx, { id: b.id, version: b.version, reason });
    bookings += 1;
  }
  return { items, bookings };
}

/** The diet order ends (superseded by nothing), as the departure does. */
export async function endDietOrder(tx, admissionId) {
  const active = await writes.lockedActive(tx, admissionId);
  if (active) await writes.supersede(tx, active);
}

/**
 * The stay ends: the open bed stay, the bed to vacant-to-clean (a housekeeping task follows from the bed's state), the admission_end row of this kind pointing to its end
 * record, the admission ENDED, the inpatient encounter COMPLETED and the end record ENDED. The caller has stopped the orders and ended the diet. `record` is the locked end
 * record { id, version, kind }; `locked` the locked admission. Returns { bed } (the bed after the move).
 */
export async function endTheStay(tx, { locked, record, staffId }) {
  const stay = await writes.openStay(tx, locked.id);
  if (!stay) throw notInWard(locked.status);
  const bed = await lockBed(tx, stay.bedId);
  await writes.endStay(tx, stay.id);
  await moveBed(tx, bed, "VACANT_DIRTY", "STAY_ENDED", { admissionId: locked.id });
  await repo.insertAdmissionEnd(tx, { admissionId: locked.id, patientId: locked.patientId, kind: record.kind, endRecordId: record.id, staffId });
  await moveAdmission(tx, locked, "ENDED");
  await moveEncounter(tx, locked.encounterId, "COMPLETED");
  if ((await repo.markEnded(tx, { id: record.id, version: record.version })) !== 1) throw conflict(PROBLEM.END_RECORD_STATE_CHANGED, "Someone changed this record: reload and try again");
  return { bed: { id: bed.id, code: bed.code, state: "VACANT_DIRTY" } };
}

/** 409 end_record_state_changed unless the locked record is RECORDED (or `status`) of `kinds` at the version sent. */
export function requireRecordState(record, { kinds, version, status = "RECORDED" }) {
  if (!record || !kinds.includes(record.kind)) throw problems.notFound();
  if (record.status !== status || (version !== undefined && record.version !== version)) {
    throw conflict(PROBLEM.END_RECORD_STATE_CHANGED, "Someone changed this record since you opened it: reload and try again");
  }
}
