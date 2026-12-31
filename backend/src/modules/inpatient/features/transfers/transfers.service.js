// Transfers (spec AD9): a doctor of the admission's department asks, the admission desk holds a bed, the receiving ward receives and
// the old bed goes to cleaning. Lock order: admission, transfer, bed(s) in id order, reservation. Ward answers carry no money.
import { Prisma } from "@prisma/client";
import { PROBLEM } from "@his/shared/problems";
import { LIVE_TRANSFER_STATUSES } from "@his/shared/inpatient-rules";
import { inScope } from "#platform/authz/permissions.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { departmentOfStaff, loadTransfer, toTransferRow, visibleRow } from "../../internal/views.js";
import { holds, lockTimeout, scopeOf } from "../../internal/common.js";
import { expireIfDue, isExpired, lockAdmission, lockBed, lockLiveReservation, moveBed, releaseReservation, sameVersion } from "../../internal/write.js";
import * as repo from "./transfers.repo.js";

export const REQUEST_SCOPE = "inpatient.transfer_request";
export const PAGE = 30;
const conflict = (code, title, extra) => new HttpProblem(409, code, title, extra);

async function view(db, id, { now, today }) {
  const t = await loadTransfer(db, id, { now, today });
  if (!t) throw problems.notFound();
  return { transfer: t.view };
}

/** A doctor's (department) or the desk's access to an admission for a transfer: a 404 otherwise. */
async function requireDoctorOrDesk(tx, admissionId, caller) {
  const code = holds(caller, "inpatient.transfer.request") ? "inpatient.transfer.request" : "inpatient.admission.manage";
  if (!holds(caller, code)) throw problems.forbidden();
  if (!(await visibleRow(tx, admissionId, caller, code))) throw problems.notFound();
}

// ---- Request
export async function requestTransfer({ prisma, ctx, idem, admissionId, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      if (!(await visibleRow(tx, admissionId, caller, "inpatient.transfer.request"))) throw problems.notFound();
      const adm = await lockAdmission(tx, admissionId);
      if (adm.status !== "IN_WARD") throw conflict(PROBLEM.ADMISSION_STATE_CHANGED, "Only a patient in the ward is transferred", { status: adm.status });
      const [live] = await tx.$queryRaw`SELECT 1 AS one FROM transfer WHERE admission_id = ${adm.id}::uuid AND status IN ('REQUESTED', 'BED_HELD')`;
      if (live) throw conflict(PROBLEM.TRANSFER_LIVE_EXISTS, "A transfer is already waiting for this patient");
      if (body.unitId) {
        const [u] = await tx.$queryRaw`SELECT 1 AS one FROM unit WHERE id = ${body.unitId}::uuid AND kind IN ('WARD', 'ICU') AND active`;
        if (!u) throw problems.validation([{ field: "unitId", message: "Choose a ward or ICU that is in use" }]);
      }
      const id = await repo.insertTransfer(tx, { admissionId: adm.id, wardType: body.wardType, unitId: body.unitId, reason: body.reason, urgency: body.urgency });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, ...(await view(tx, out.resourceId, { now, today })) };
  });
}

// ---- Search
export async function searchTransfers({ prisma, caller, body, now, today }) {
  const offset = decodeOffset(body.cursor);
  if (body.cursor && offset === null) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  const visible = [];
  const manage = scopeOf(caller, "inpatient.admission.manage");
  const ward = scopeOf(caller, "inpatient.ward.care");
  const request = scopeOf(caller, "inpatient.transfer.request");
  if (manage?.all) visible.push(Prisma.sql`TRUE`);
  if (ward) {
    if (ward.all) visible.push(Prisma.sql`TRUE`);
    else visible.push(Prisma.sql`(fb.unit_id = ANY(${[...ward.units]}::uuid[]) OR tb.unit_id = ANY(${[...ward.units]}::uuid[]))`);
  }
  if (request?.all) {
    const dep = await departmentOfStaff(prisma, caller.staffId);
    if (dep) visible.push(Prisma.sql`a.department_id = ${dep}::uuid`);
  }
  if (visible.length === 0) return { entries: [], nextCursor: null };
  const rows = await repo.searchRows(prisma, { statuses: body.statuses, unitId: body.unitId, visible, offset, limit: PAGE + 1 });
  return {
    entries: rows.slice(0, PAGE).map((r) => toTransferRow(r, { now, today })),
    nextCursor: rows.length > PAGE ? Buffer.from(`o|${offset + PAGE}`).toString("base64url") : null,
  };
}
const decodeOffset = (c) => {
  if (!c) return 0;
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(c)) return null;
  const m = /^o\|(\d{1,6})$/.exec(Buffer.from(c, "base64url").toString("utf8"));
  return m ? Number(m[1]) : null;
};

/** Locks the admission then the transfer (the order everywhere), checking the status and version. */
async function lockPair(tx, transferId, { version, statuses }) {
  const admissionId = await repo.admissionOf(tx, transferId);
  if (!admissionId) throw problems.notFound();
  const adm = await lockAdmission(tx, admissionId);
  const t = await repo.lockTransfer(tx, transferId);
  if (!t) throw problems.notFound();
  sameVersion(t, version);
  if (!statuses.includes(t.status)) throw conflict(PROBLEM.TRANSFER_STATE_CHANGED, "This transfer changed: reload it", { status: t.status });
  return { adm, t };
}

// ---- Hold a bed (the admission desk)
export async function holdBed({ prisma, ctx, id, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const admissionId = await repo.admissionOf(tx, id);
    if (!admissionId || !(await visibleRow(tx, admissionId, caller, "inpatient.admission.manage"))) throw problems.notFound();
    const { adm, t } = await lockPair(tx, id, { version: body.version, statuses: ["REQUESTED"] });
    const bed = await lockBed(tx, body.bedId);
    if (!bed || !bed.active) throw problems.notFound();
    await expireIfDue(tx, bed, await lockLiveReservation(tx, bed.id));
    if (bed.state !== "VACANT_CLEAN") throw conflict(PROBLEM.BED_NOT_AVAILABLE, "This bed is not vacant and clean", { state: bed.state });
    if (t.unitId && t.unitId !== bed.unitId) throw problems.validation([{ field: "bedId", message: "The transfer asked for another ward" }]);
    if (bed.classCode !== t.wardType && !body.classDifferenceReason) {
      throw new HttpProblem(422, PROBLEM.BED_CLASS_REASON_REQUIRED, "This bed is of another class than was asked for: say why");
    }
    await repo.insertHold(tx, { bedId: bed.id, transferId: t.id, classDifferenceReason: body.classDifferenceReason ?? null });
    await moveBed(tx, bed, "RESERVED", "RESERVE", { admissionId: adm.id, transferId: t.id });
    await repo.moveTransfer(tx, t, "BED_HELD");
    return view(tx, id, { now, today });
  });
}

/** Releases the live hold of a locked transfer and frees its bed. */
async function dropHold(tx, t, admissionId, reason) {
  const hold = await repo.holdOf(tx, t.id);
  if (!hold) throw new HttpProblem(409, PROBLEM.RESERVATION_NOT_LIVE, "This transfer holds no bed now: reload it");
  const bed = await lockBed(tx, hold.bedId);
  const live = await lockLiveReservation(tx, hold.bedId);
  if (!live) throw new HttpProblem(409, PROBLEM.RESERVATION_NOT_LIVE, "This transfer holds no bed now: reload it");
  await releaseReservation(tx, live, reason);
  await moveBed(tx, bed, "VACANT_CLEAN", "RELEASE", { admissionId, transferId: t.id });
}

export async function releaseHold({ prisma, ctx, id, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const admissionId = await repo.admissionOf(tx, id);
    if (!admissionId || !(await visibleRow(tx, admissionId, caller, "inpatient.admission.manage"))) throw problems.notFound();
    const { adm, t } = await lockPair(tx, id, { version: body.version, statuses: ["BED_HELD"] });
    await dropHold(tx, t, adm.id, "RELEASED");
    await repo.moveTransfer(tx, t, "REQUESTED");
    return view(tx, id, { now, today });
  });
}

// ---- Cancel (the doctor or the desk)
export async function cancelTransfer({ prisma, ctx, id, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const admissionId = await repo.admissionOf(tx, id);
    if (!admissionId) throw problems.notFound();
    await requireDoctorOrDesk(tx, admissionId, caller);
    const { adm, t } = await lockPair(tx, id, { version: body.version, statuses: LIVE_TRANSFER_STATUSES });
    if (t.status === "BED_HELD") await dropHold(tx, t, adm.id, "CANCELLED");
    await repo.moveTransfer(tx, t, "CANCELLED", { cancelReason: body.reason });
    return view(tx, id, { now, today });
  });
}

// ---- Receive (the ward of the held bed)
export async function receiveTransfer({ prisma, ctx, id, body, caller, now, today }) {
  if (body.wristbandChecked !== true) throw new HttpProblem(422, PROBLEM.WRISTBAND_CHECK_REQUIRED, "Check the wristband against the patient before receiving");
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const scope = scopeOf(caller, "inpatient.ward.care");
    if (!scope) throw problems.forbidden();
    const admissionId = await repo.admissionOf(tx, id);
    if (!admissionId) throw problems.notFound();
    const { adm, t } = await lockPair(tx, id, { version: body.version, statuses: ["BED_HELD"] });
    const hold = await repo.holdOf(tx, t.id);
    if (!hold || !inScope(scope, hold.unitId)) throw problems.notFound();
    const old = await repo.openStay(tx, adm.id);
    // The beds are locked in id order, so two transfers crossing never wait on each other.
    const [first, second] = [old.bedId, hold.bedId].sort();
    const locked = new Map();
    for (const bedId of [first, second]) locked.set(bedId, await lockBed(tx, bedId));
    const oldBed = locked.get(old.bedId);
    const newBed = locked.get(hold.bedId);
    const live = await lockLiveReservation(tx, hold.bedId);
    if (!live || live.transferId !== t.id || isExpired(live)) throw conflict(PROBLEM.RESERVATION_NOT_LIVE, "The held bed is no longer held for this transfer");
    await repo.endStay(tx, old.id);
    await repo.insertTransferStay(tx, { admissionId: adm.id, bedId: newBed.id, bedClassId: newBed.bedClassId, transferId: t.id, classDifferenceReason: hold.classDifferenceReason });
    await releaseReservation(tx, live, "ALLOTTED");
    await moveBed(tx, newBed, "OCCUPIED", "ALLOT", { admissionId: adm.id, transferId: t.id });
    await moveBed(tx, oldBed, "VACANT_DIRTY", "STAY_ENDED", { admissionId: adm.id, transferId: t.id });
    await repo.moveTransfer(tx, t, "DONE");
    return view(tx, id, { now, today });
  });
}

