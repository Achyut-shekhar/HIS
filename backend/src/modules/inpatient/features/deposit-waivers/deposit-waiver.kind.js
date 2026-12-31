// The inpatient.deposit_waiver approval kind (slice 16, AD5). The admission desk asks for a waiver of the shortfall of a cash admission
// (a deposit_waiver row, PENDING); the billing head approves or rejects it in Approvals (a second person: the database refuses maker =
// checker, and approving needs a re-authentication within 5 minutes). An approved waiver lets a bed be allotted without the minimum
// deposit (inpatient_deposit_ok, the allotment guard).
//
// apply runs in the approving transaction (the engine has already set the request APPROVED, which deposit_waiver_guard reads), after the
// admission is locked FOR UPDATE (as every write on it does), and re-checks it: still STARTED and still short. A rejection or a
// withdrawal has no apply: onDecided moves the waiver's status.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { lockAdmission } from "../../internal/write.js";
import * as repo from "./deposit-waivers.repo.js";

export const DEPOSIT_WAIVER_KIND = repo.KIND;
export const DEPOSIT_WAIVER_LOCK = "inpatient.deposit_waiver";

async function loadRow(db, id) {
  const row = await repo.findWaiver(db, id);
  if (!row) throw new Error("inpatient.deposit_waiver: no such waiver"); // waivers are never deleted: a bug
  return row;
}

/** What the approver signs: the immutable facts of the proposal (plain JSON; names are left out, a patient can be renamed). */
async function payload(db, id) {
  const r = await loadRow(db, id);
  return {
    admissionId: r.admissionId,
    admissionNo: r.admissionNo,
    patientId: r.patientId,
    uhid: r.uhid,
    bedClass: r.classCode,
    minimumPaise: r.minimumPaise,
    depositedPaise: r.minimumPaise - r.amountPaise,
    shortByPaise: r.amountPaise,
    reason: r.reason,
  };
}

const STALE_WORDS = { admission_changed: "The admission is no longer waiting for a bed: reject this request", deposit_met: "The deposit now meets the minimum: reject this request" };

/** The detail GET /approvals/:id shows: depositWaiverPayload (shared/src/contracts/inpatient.js) and why it cannot be applied now (while PENDING). */
async function describe(db, request) {
  const r = await loadRow(db, request.subjectId);
  const stale = request.status === "PENDING" ? ((await repo.staleOf(db, [r.id])).get(r.id) ?? null) : null;
  return {
    admissionId: r.admissionId,
    admissionNo: r.admissionNo,
    patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
    bedClass: r.classCode,
    className: r.className,
    minimumPaise: r.minimumPaise,
    depositedPaise: r.minimumPaise - r.amountPaise,
    shortByPaise: r.amountPaise,
    reason: r.reason,
    stale,
  };
}

/** For lists: blockedBy "admission_changed" or "deposit_met" when the waiver can no longer be approved. */
async function annotate(db, requests) {
  const stale = await repo.staleOf(db, requests.map((r) => r.subjectId));
  return new Map(requests.map((r) => [r.id, { blockedBy: stale.get(r.subjectId) ?? null }]));
}

/** Approves the waiver: re-checks the admission under its lock, then PENDING -> APPROVED. Returns { waiverId, shortByPaise }. */
async function apply(tx, request) {
  const w = await repo.findWaiver(tx, request.subjectId);
  if (!w) throw new Error("inpatient.deposit_waiver: no such waiver"); // a bug
  await lockAdmission(tx, w.admissionId); // before the waiver row, as every admission write
  const locked = await repo.lockWaiver(tx, request.subjectId);
  if (locked.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This waiver has already been decided", { status: locked.status });
  const stale = (await repo.staleOf(tx, [locked.id])).get(locked.id);
  if (stale) throw new HttpProblem(409, PROBLEM.INVALID_STATE, STALE_WORDS[stale], { reason: stale });
  if ((await repo.setStatus(tx, { id: locked.id, status: "APPROVED" })) !== 1) throw new Error("inpatient.deposit_waiver: the locked waiver did not change");
  return { waiverId: locked.id, shortByPaise: w.amountPaise };
}

/** A rejection or a withdrawal: the waiver follows the request (the guard checks they agree). */
async function onDecided(tx, request, { action }) {
  const changed = await repo.setStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" });
  if (changed !== 1) throw new Error("inpatient.deposit_waiver: the decided waiver was not pending"); // the request was pending: a bug
}

/** The kind createInpatientModule registers. */
export const depositWaiverKind = Object.freeze({
  kind: DEPOSIT_WAIVER_KIND,
  title: "Deposit waiver",
  approvePermission: "inpatient.deposit_waiver.approve",
  readPermission: "inpatient.deposit_waiver.propose",
  lockName: DEPOSIT_WAIVER_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
