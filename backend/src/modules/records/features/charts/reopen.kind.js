// The records.chart_reopen approval kind (slice 26, E7): the medical records officer proposes reopening a CLOSED record with a reason; the medical superintendent approves with a
// recent re-authentication (the database refuses maker = checker). The subject of the request is the proposal row. On approval the record is REOPENED in the approver's transaction
// (the lock lifts, the coding stays as a draft, a REOPENED event is written). Lock order: the admission, then the chart (as a close). A stale proposal (the record is no longer
// closed at that closing) is refused at decision time.
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import * as repo from "./charts.repo.js";

export const REOPEN_KIND = "records.chart_reopen";
export const REOPEN_LOCK = "records.chart_reopen";

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());

async function load(db, id) {
  const p = await repo.reopenProposalById(db, id);
  if (!p) throw new Error("records.chart_reopen: no such proposal"); // proposals are never deleted: a bug
  return p;
}
const staleOf = (p) => (p.chartStatus !== "CLOSED" || p.chartClosureNo !== p.closureNo ? "record_changed" : null);

/** What the approver signs: the immutable facts of the proposal (names are left out). */
async function payload(db, subjectId) {
  const p = await load(db, subjectId);
  return { proposalId: p.id, chartId: p.chartId, admissionId: p.admissionId, patientId: p.patientId, closureNo: p.closureNo, proposedById: p.proposedById, reason: p.reason };
}

/** The detail GET /approvals/:id shows: { chartId, admissionId, ipNo, patient: { id, uhid, fullName }, endKind, closureNo, closedAt, closedBy, proposedBy, proposedAt, reason, stale }. */
async function describe(db, request, { actor } = {}) {
  // Opening the detail is opening the record: an ACCESS row for the reader (as the merge kinds do).
  if (actor?.userId && typeof db.$transaction === "function") {
    return withTx(db, { userId: actor.userId }, async (tx) => {
      const p = await load(tx, request.subjectId);
      await recordAccess(tx, "admission", p.admissionId);
      return detailOf(p, request);
    });
  }
  return detailOf(await load(db, request.subjectId), request);
}
function detailOf(p, request) {
  return {
    chartId: p.chartId,
    admissionId: p.admissionId,
    ipNo: p.ipNo,
    patient: { id: p.patientId, uhid: p.uhid, fullName: p.patientName },
    endKind: p.endKind,
    closureNo: p.closureNo,
    closedAt: iso(p.closedAt),
    closedBy: p.closedByName ? { fullName: p.closedByName } : null,
    proposedBy: { staffId: p.proposedById, fullName: p.proposedByName },
    proposedAt: iso(p.proposedAt),
    reason: p.reason,
    stale: request.status === "PENDING" ? staleOf(p) : null,
  };
}

/** For lists: blockedBy "record_changed" when the record is no longer closed at that closing. */
async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) out.set(r.id, { blockedBy: staleOf(await load(db, r.subjectId)) });
  return out;
}

/** Reopens the record under the admission's lock: re-checks it is still CLOSED at the closing the proposal was made against. Returns { admissionId }. */
async function apply(tx, request, { actor }) {
  const p = await load(tx, request.subjectId);
  await repo.lockAdmission(tx, p.admissionId); // before the chart, as every record write
  const chart = await repo.lockChart(tx, p.admissionId);
  if (!chart || chart.status !== "CLOSED" || chart.closureNo !== p.closureNo) {
    throw new HttpProblem(409, PROBLEM.RECORD_NOT_CLOSED, "The record is no longer closed at the closing this proposal was made for: propose again if it is still needed");
  }
  const staffId = await repo.staffOfUser(tx, actor.userId);
  if (!staffId) throw new Error("records.chart_reopen: the approver has no staff record"); // an approver is staff: a bug
  if ((await repo.reopenChart(tx, { id: chart.id, version: chart.version })) !== 1) throw new Error("records.chart_reopen: the locked record did not change");
  await repo.insertEvent(tx, { chartId: chart.id, kind: "REOPENED", closureNo: chart.closureNo, staffId, reason: p.reason, approvalRequestId: request.id });
  return { admissionId: p.admissionId };
}

export const reopenKind = Object.freeze({
  kind: REOPEN_KIND,
  title: "Reopen a medical record",
  approvePermission: "records.chart.reopen.approve",
  readPermission: "records.chart.reopen.approve",
  lockName: REOPEN_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
});
