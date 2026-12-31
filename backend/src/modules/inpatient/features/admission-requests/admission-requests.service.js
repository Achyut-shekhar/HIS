// Admission requests (spec slice 7, V5, V6). A request is raised by an OPD
// doctor's outcome (createAdmissionRequest, in the doctor's transaction) and is
// handled once by the admission desk on the current process: Admitted (with the
// old system's IP number, if any) or Cancelled with a reason. Either stops the
// waiting clock. Lock order: the request FOR UPDATE (the desk), or the visit and
// then the request (the doctor's outcome): a request is never locked before its
// visit by the doctor, and the desk locks only the request.
import { PROBLEM } from "@his/shared/problems";
import { assertNotDeceased } from "#modules/patients/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { toOutcomeSummary, toRequestDetail, toRequestView } from "./admission-requests.policy.js";
import * as repo from "./admission-requests.repo.js";

/** The most requests one list returns. */
export const MAX_REQUESTS = 500;
const LOCK_TIMEOUT = "3s";
/** The reason stored when the doctor replaces an outcome that had a waiting request. */
export const OUTCOME_CHANGED_REASON = "The doctor changed the visit's outcome";

const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

/** GET /inpatient/admission-requests?status=: { requests }. */
export async function listRequests(prisma, { status, now, today }) {
  const rows = await repo.listByStatus(prisma, status, MAX_REQUESTS);
  return { requests: rows.map((r) => toRequestView(r, { now, today })) };
}

/** GET /inpatient/admission-requests/:id: { request }, logged as opened. */
export async function getRequest({ prisma, ctx, id, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await repo.findById(tx, id);
    if (!row) throw problems.notFound();
    await recordAccess(tx, "admission_request", row.id);
    return { request: { ...toRequestDetail(row, { now, today }), liveAdmissionId: await repo.liveAdmissionIdOf(tx, row.id) } };
  });
}

/** The desk's step: REQUESTED -> `status`. 409 invalid_state { status } when it was handled already; 409 conflict on a stale version. */
async function handle({ prisma, ctx, id, body, now, today, status, externalIpNumber, cancelReason }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const locked = await repo.lockById(tx, id);
    if (!locked) throw problems.notFound();
    if (locked.status !== "REQUESTED") {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This request was already handled", { status: locked.status });
    }
    if (locked.version !== body.version) throw problems.conflict();
    const liveId = await repo.liveAdmissionIdOf(tx, id);
    if (liveId) throw new HttpProblem(409, PROBLEM.ADMISSION_LIVE_EXISTS, "An admission is in progress for this request: cancel it first", { admissionId: liveId });
    const changed = await repo.move(tx, { id, version: locked.version, status, externalIpNumber, cancelReason });
    if (changed !== 1) throw new Error("admission request: the locked request did not change");
    return { request: toRequestDetail(await repo.findById(tx, id), { now, today }) };
  });
}

/** POST /inpatient/admission-requests/:id/admitted */
export const markAdmitted = (args) => handle({ ...args, status: "ADMITTED_EXTERNALLY", externalIpNumber: args.body.externalIpNumber, cancelReason: null });

/** POST /inpatient/admission-requests/:id/cancel */
export const cancelRequest = (args) => handle({ ...args, status: "CANCELLED", externalIpNumber: null, cancelReason: args.body.reason });

// ---- For opd's visit outcome (inside the doctor's transaction, the visit already locked)

/** Raises a request for the visit; its id. The database checks the doctor, the visit's state and the consultant. */
export async function createAdmissionRequest(tx, request) {
  await assertNotDeceased(tx, request.patientId); // slice 25 (E10): a deceased patient has no new admission request
  return repo.insert(tx, request);
}

/** The request locked, as { id, status, version, departmentId, consultantId, wardType, urgency, diagnosisCode, diagnosisText, note }, or null. */
export const loadRequestForOutcome = (tx, id) => repo.lockById(tx, id);

/**
 * Cancels a request the doctor's changed outcome no longer wants. Already
 * cancelled by the desk: nothing to do. Admitted outside the portal: 409
 * invalid_state, the outcome cannot take it back.
 */
export async function cancelForOutcomeChange(tx, locked) {
  if (locked.status === "CANCELLED") return;
  if (locked.status !== "REQUESTED") {
    throw new HttpProblem(409, PROBLEM.INVALID_STATE, "The admission desk already recorded this patient as admitted: the outcome cannot be changed", { status: locked.status });
  }
  const liveId = await repo.liveAdmissionIdOf(tx, locked.id);
  if (liveId) throw new HttpProblem(409, PROBLEM.ADMISSION_LIVE_EXISTS, "The admission desk has started an admission for this request: it must cancel it first", { admissionId: liveId });
  const changed = await repo.move(tx, { id: locked.id, version: locked.version, status: "CANCELLED", cancelReason: OUTCOME_CHANGED_REASON });
  if (changed !== 1) throw new Error("admission request: the locked request did not change");
}

/** Requests as the outcome shows them: Map id -> summary (diagnosis and note only when `clinical`). */
export async function summariesOfRequests(db, ids, { clinical }) {
  const rows = await repo.findByIds(db, ids);
  return new Map(rows.map((r) => [r.id, toOutcomeSummary(r, { clinical })]));
}
