// Device episodes (slice 23, I3): ventilator, central line, urinary catheter. A nurse of the ward, the ICU doctor of the unit or a doctor of the
// admission's department records; the times follow the 48-hour windows of shared/icu-rules.js. Lock order: Idempotency-Key, admission
// FOR UPDATE, encounter FOR UPDATE. The guard (HIS31) and the partial unique index are the backstop for each rule checked here.
import { DEVICE_TIME_TEXT, SINGLE_ACTIVE_KINDS, deviceDay, deviceInsertionProblem, deviceLabel, deviceRemovalProblem, isLateDeviceRecord } from "@his/shared/icu-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout, person } from "../../internal/common.js";
import { CARE, careRow, careRowOr404, lockedCare } from "../../internal/ward-care.js";
import { requireStaff } from "../nursing/observations.service.js";
import { currentUnit } from "../../internal/icu-unit.js";
import * as repo from "./devices.repo.js";

export const DEVICE_SCOPE = "inpatient.device";
export const DEVICE_RECORD = "inpatient.device.record";

const timeInvalid = (reason) => new HttpProblem(422, PROBLEM.DEVICE_TIME_INVALID, DEVICE_TIME_TEXT[reason], { reason });

/** Device from a row. `mayRecord`: the caller holds inpatient.device.record for the admission and it is IN_WARD. */
export function toDevice(r, { now, mayRecord }) {
  return {
    id: r.id,
    version: r.version,
    admissionId: r.admissionId,
    kind: r.kind,
    detail: r.detail,
    side: r.side,
    label: deviceLabel(r),
    insertedAt: iso(r.insertedAt),
    insertedWhere: r.insertedWhere,
    insertedBy: person(r.insertedById, r.insertedByName),
    recordedBy: person(r.recordedById, r.recordedByName),
    recordedAt: iso(r.recordedAt),
    lateRecord: isLateDeviceRecord(r.insertedAt, r.recordedAt),
    note: r.note,
    status: r.status,
    removedAt: iso(r.removedAt),
    removalReason: r.removalReason,
    removalReasonNote: r.removalReasonNote,
    removedBy: person(r.removedById, r.removedByName),
    enteredInError: r.status === "ENTERED_IN_ERROR" ? { at: iso(r.errorAt), by: person(r.errorById, r.errorByName), reason: r.errorReason } : null,
    dayNow: r.status === "IN_PLACE" ? deviceDay(r.insertedAt, now) : null,
    youCan: { remove: mayRecord && r.status === "IN_PLACE", enteredInError: mayRecord && r.status !== "ENTERED_IN_ERROR" },
  };
}

/** The guard's own rule (HIS31): a unit grant for the current unit, or a doctor of the admission. The API refuses first (404) instead of a 500 from the guard. */
async function guardAllows(db, caller, id) {
  const [r] = await db.$queryRaw`
    SELECT (ipd_unit_nurse_may(a.id, ${caller.userId}::uuid, ${DEVICE_RECORD}) OR ipd_doctor_may(a.encounter_id, ${caller.userId}::uuid, ${DEVICE_RECORD})) AS ok
      FROM admission a WHERE a.id = ${id}::uuid`;
  return r?.ok === true;
}

async function mayRecordOn(db, caller, id, status) {
  return status === "IN_WARD" && (await careRow(db, id, caller, DEVICE_RECORD)) !== null && (await guardAllows(db, caller, id));
}

/** GET /admissions/:id/devices: { admissionId, devices, youCan: { record }, unit }. Logged as an access to the admission's chart. */
export async function listDevices({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await careRowOr404(tx, id, caller, CARE.CHART);
    await recordAccess(tx, "admission", id);
    const [rows, unit, may] = await Promise.all([repo.devicesOf(tx, id), currentUnit(tx, id), mayRecordOn(tx, caller, id, row.status)]);
    const inserters = may ? await repo.inserterCandidates(tx, id) : [];
    return {
      admissionId: id,
      devices: rows.map((r) => toDevice(r, { now, mayRecord: may })),
      youCan: { record: may },
      unit: unit ? { id: unit.unitId, name: unit.unitName } : null,
      inserters,
    };
  });
}

async function viewOf(tx, caller, id, now) {
  const r = await repo.deviceRow(tx, id);
  return toDevice(r, { now, mayRecord: await mayRecordOn(tx, caller, r.admissionId, "IN_WARD") });
}

/**
 * POST /admissions/:id/devices (IK): { replayed, status, device }. 404 outside the caller's scope; 409 admission_not_in_ward / device_already_active;
 * 422 device_time_invalid { reason } / device_late_note_required.
 */
export async function insertDevice({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { locked } = await lockedCare(tx, id, { caller, code: DEVICE_RECORD });
      if (!(await guardAllows(tx, caller, id))) throw problems.notFound();
      const reason = deviceInsertionProblem({ insertedAt: body.insertedAt, recordedAt: now, admittedAt: await repo.admissionTime(tx, id), insertedWhere: body.insertedWhere });
      if (reason) throw timeInvalid(reason);
      if (isLateDeviceRecord(body.insertedAt, now) && body.note === null) {
        throw new HttpProblem(422, PROBLEM.DEVICE_LATE_NOTE_REQUIRED, "This is recorded more than 48 hours after it was put in: add a note saying why", {});
      }
      if (body.insertedByStaffId !== null && !(await repo.staffExists(tx, body.insertedByStaffId))) {
        throw problems.validation([{ field: "insertedByStaffId", message: "Choose who put it in" }]);
      }
      if (SINGLE_ACTIVE_KINDS.includes(body.kind) && (await repo.overlappingOfKind(tx, id, body.kind, body.insertedAt))) {
        throw new HttpProblem(409, PROBLEM.DEVICE_ALREADY_ACTIVE, "This patient already has this device in place, or had it at that time: record its removal first or check the time");
      }
      const deviceId = await repo.insertDevice(tx, { admissionId: id, patientId: locked.patientId, recordedByStaffId: caller.staffId, body });
      return { status: 201, resourceId: deviceId };
    });
    if (out.replayed) await recordAccess(tx, "admission", id);
    return { replayed: out.replayed, status: out.status, device: await viewOf(tx, caller, out.resourceId, now) };
  });
}

/** The device and its admission locked: 404 when the device or its admission is outside the caller's scope. */
async function lockedDevice(tx, caller, id) {
  const admissionId = await repo.admissionOfDevice(tx, id);
  if (!admissionId) throw problems.notFound();
  await lockedCare(tx, admissionId, { caller, code: DEVICE_RECORD });
  if (!(await guardAllows(tx, caller, admissionId))) throw problems.notFound();
  return repo.deviceRow(tx, id); // read again under the admission lock
}

/** POST /devices/:id/remove { version, removedAt, reason, reasonNote }: { device }. 409 device_frozen; 422 device_time_invalid. */
export async function removeDevice({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const d = await lockedDevice(tx, caller, id);
    if (d.status !== "IN_PLACE") throw new HttpProblem(409, PROBLEM.DEVICE_FROZEN, "This device is already removed or was entered in error: it can no longer be changed");
    if (d.version !== body.version) throw problems.conflict();
    const reason = deviceRemovalProblem({ removedAt: body.removedAt, insertedAt: d.insertedAt, recordedAt: now });
    if (reason) throw timeInvalid(reason);
    if (SINGLE_ACTIVE_KINDS.includes(d.kind) && (await repo.laterEpisodeBefore(tx, { id, admissionId: d.admissionId, kind: d.kind, insertedAt: d.insertedAt, removedAt: body.removedAt }))) {
      throw new HttpProblem(409, PROBLEM.DEVICE_ALREADY_ACTIVE, "A later episode of this device began before this removal time: check the time");
    }
    const changed = await repo.removeDevice(tx, { id, version: body.version, removedAt: body.removedAt, reason: body.reason, reasonNote: body.reasonNote, removedByStaffId: caller.staffId });
    if (changed !== 1) throw problems.conflict();
    return { device: await viewOf(tx, caller, id, now) };
  });
}

/** POST /devices/:id/entered-in-error { version, reason }: { device }. Also after removal; 409 entry_in_error when it already is. */
export async function enterDeviceInError({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const d = await lockedDevice(tx, caller, id);
    if (d.status === "ENTERED_IN_ERROR") throw new HttpProblem(409, PROBLEM.ENTRY_IN_ERROR, "This device was already marked as entered in error");
    if (d.version !== body.version) throw problems.conflict();
    if ((await repo.markDeviceInError(tx, { id, version: body.version, reason: body.reason })) !== 1) throw problems.conflict();
    return { device: await viewOf(tx, caller, id, now) };
  });
}
