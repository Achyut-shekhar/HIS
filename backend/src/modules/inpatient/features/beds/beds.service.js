// The bed board, blocking and the housekeeping turnaround (spec AD10, AD11). Reads are scoped by inpatient.bed.read (a ward nurse or
// housekeeping sees the units they are granted); block and unblock need inpatient.ward.care for the bed's unit (housekeeping cannot),
// cleaning needs inpatient.housekeeping.work. A bed outside the caller's scope is a 404. Board answers never carry money.
import { BED_BOARD_REFRESH_SECONDS, BLOCKABLE_BED_STATES, canAllotBed, dayOfStay, isBedAvailable, reservationState } from "@his/shared/inpatient-rules";
import { PROBLEM } from "@his/shared/problems";
import { inScope } from "#platform/authz/permissions.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { canSeePatientOnBoard, initialsOf, iso, lockTimeout, minutesSince, scopeOf } from "../../internal/common.js";
import { lockBed, moveBed, sameVersion } from "../../internal/write.js";
import * as repo from "./beds.repo.js";

const conflict = (code, title, extra) => new HttpProblem(409, code, title, extra);

/** The units a read covers: null for a hospital-wide grant, else the granted ones. */
const unitsOf = (scope) => (scope.all ? null : [...scope.units]);

/** BedTile of a board row at `now` (chooseFor: { kind, id } or null). */
export function toTile(r, { now, chooseFor, caller }) {
  const reservation = r.reservationId
    ? { id: r.reservationId, admissionId: r.reservationAdmissionId, transferId: r.reservationTransferId, expiresAt: iso(r.expiresAt), state: reservationState({ expiresAt: r.expiresAt, releasedAt: null }, now) }
    : null;
  const state = { state: r.state, reservation: reservation ? { expiresAt: r.expiresAt, releasedAt: null, admissionId: r.reservationAdmissionId, transferId: r.reservationTransferId } : null };
  const full = canSeePatientOnBoard(caller);
  const occupant = r.admissionId
    ? {
        admissionId: r.admissionId,
        admissionNo: r.admissionNo,
        dayOfStay: r.stayStartedAt ? dayOfStay(r.stayStartedAt, now) : null,
        patient: { fullName: full ? r.patientName : initialsOf(r.patientName), uhid: full ? r.uhid : null },
      }
    : null;
  let allottable = null;
  if (chooseFor) {
    allottable = chooseFor.kind === "admission" ? canAllotBed(state, chooseFor.id, now) : isBedAvailable(state, now) || (r.state === "RESERVED" && r.reservationTransferId === chooseFor.id);
  }
  return {
    id: r.id,
    code: r.code,
    bedClass: r.bedClass,
    className: r.className,
    state: r.state,
    stateSince: iso(r.stateSince),
    version: r.version,
    available: isBedAvailable(state, now),
    reservation,
    occupant,
    blockedReason: r.blockedReason,
    allottable,
  };
}

/** Every active bed as a board row (for the operations board). */
export const allBedRows = (db) => repo.boardRows(db, {});

export async function board({ prisma, caller, query, now }) {
  const scope = scopeOf(caller, "inpatient.bed.read");
  if (!scope) throw problems.forbidden();
  const rows = await repo.boardRows(prisma, { units: unitsOf(scope), unitId: query.unitId, bedClass: query.bedClass });
  const [kind, id] = query.chooseFor ? query.chooseFor.split(":") : [null, null];
  const chooseFor = kind ? { kind, id } : null;
  const byUnit = new Map();
  for (const r of rows) {
    if (!byUnit.has(r.unitId)) byUnit.set(r.unitId, { unitId: r.unitId, name: r.unitName, rows: [] });
    byUnit.get(r.unitId).rows.push(r);
  }
  const wards = [...byUnit.values()].map((w) => {
    const tiles = w.rows.map((r) => toTile(r, { now, chooseFor, caller }));
    const count = (f) => tiles.filter(f).length;
    return {
      unitId: w.unitId,
      name: w.name,
      summary: {
        total: tiles.length,
        occupied: count((t) => t.state === "OCCUPIED"),
        available: count((t) => t.available),
        toClean: count((t) => t.state === "VACANT_DIRTY"),
        cleaning: count((t) => t.state === "CLEANING"),
        blocked: count((t) => t.state === "BLOCKED"),
        reserved: count((t) => t.state === "RESERVED" && !t.available),
      },
      beds: query.state ? tiles.filter((t) => t.state === query.state) : tiles,
    };
  });
  return { now: iso(now), refreshSeconds: BED_BOARD_REFRESH_SECONDS, wards };
}

/** The bed locked, after the scope check under `code` (a 404 outside it). */
async function lockedBed(tx, id, caller, code) {
  const scope = scopeOf(caller, code);
  if (!scope) throw problems.forbidden();
  const bed = await lockBed(tx, id);
  if (!bed || !inScope(scope, bed.unitId)) throw problems.notFound();
  return bed;
}

async function change({ prisma, ctx, id, body, caller, now, code, from, to, via, reason = null }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const bed = await lockedBed(tx, id, caller, code);
    sameVersion(bed, body.version);
    if (!from.includes(bed.state)) throw conflict(PROBLEM.BED_TRANSITION_REFUSED, "This bed cannot be moved that way now", { state: bed.state });
    await moveBed(tx, bed, to, via, { reason });
    const row = await repo.oneRow(tx, id);
    return { bed: toTile(row, { now, chooseFor: null, caller }) };
  });
}

export const blockBed = (a) => change({ ...a, code: "inpatient.ward.care", from: BLOCKABLE_BED_STATES, to: "BLOCKED", via: "BLOCK", reason: a.body.reason });
export const unblockBed = (a) => change({ ...a, code: "inpatient.ward.care", from: ["BLOCKED"], to: "VACANT_DIRTY", via: "UNBLOCK" });
export const startCleaning = (a) => change({ ...a, code: "inpatient.housekeeping.work", from: ["VACANT_DIRTY"], to: "CLEANING", via: "START_CLEANING" });
export const cleaningDone = (a) => change({ ...a, code: "inpatient.housekeeping.work", from: ["CLEANING"], to: "VACANT_CLEAN", via: "MARK_READY" });

export async function toClean({ prisma, caller, query, now }) {
  const scope = scopeOf(caller, "inpatient.bed.read");
  if (!scope) throw problems.forbidden();
  const rows = await repo.toCleanRows(prisma, { units: unitsOf(scope), unitId: query.unitId });
  return {
    now: iso(now),
    beds: rows.map((r) => ({
      bed: { id: r.bedId, code: r.bedCode, unitId: r.bedUnitId, unitName: r.bedUnitName, bedClass: r.bedClass, className: r.bedClassName },
      state: r.state,
      stateSince: iso(r.stateSince),
      waitingMinutes: minutesSince(r.stateSince, now),
      version: r.version,
    })),
  };
}

