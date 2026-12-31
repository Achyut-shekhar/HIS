// The inpatient.death_void approval kind (slice 25, E6, SE13): a doctor of the patient or the head of department proposes that a death was recorded in error; the medical
// superintendent approves with a recent re-authentication (the database refuses maker = checker). Only before the body leaves the ward. On approval the end record is VOIDED, the
// deceased mark is cleared and the death review case is voided, in the approver's transaction. The subject of the request is the proposal row (the engine allows one request per
// subject), whose reason the guard of ip_end_record compares with the record's void reason.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { clearPatientDeceased } from "#modules/patients/index.js";
import { voidReviewCase } from "#modules/quality/index.js";
import { iso } from "../../internal/common.js";
import { lockAdmission } from "../../internal/write.js";
import * as repo from "./stay-end.repo.js";
import * as death from "./death.repo.js";

export const DEATH_VOID_KIND = "inpatient.death_void";
export const DEATH_VOID_LOCK = "inpatient.death_void";

async function loadProposal(db, id) {
  const p = await death.proposalById(db, id);
  if (!p) throw new Error("inpatient.death_void: no such proposal"); // proposals are never deleted: a bug
  return p;
}

/** What the approver signs: the immutable facts (plain JSON; names are left out, a patient can be renamed). */
async function payload(db, subjectId) {
  const p = await loadProposal(db, subjectId);
  const f = await death.voidFacts(db, p.endRecordId);
  return { proposalId: p.id, endRecordId: f.id, admissionId: f.admissionId, admissionNo: f.admissionNo, patientId: f.patientId, uhid: f.uhid, timeOfDeath: iso(f.eventAt), recordedById: f.recordedById, proposedById: p.proposedById, reason: p.reason };
}

const staleOf = (f) => (f.status !== "RECORDED" || f.bodyLeftAt ? "body_left" : null);

/** The detail GET /approvals/:id shows: { endRecordId, admissionId, admissionNo, ipNo (the same), recordedAt, patient: { id, uhid, fullName }, timeOfDeath, recordedBy, proposedBy, reason, stale }. */
async function describe(db, request) {
  const p = await loadProposal(db, request.subjectId);
  const f = await death.voidFacts(db, p.endRecordId);
  return {
    endRecordId: f.id,
    admissionId: f.admissionId,
    admissionNo: f.admissionNo,
    ipNo: f.admissionNo,
    recordedAt: iso(f.recordedAt),
    patient: { id: f.patientId, uhid: f.uhid, fullName: f.patientName },
    timeOfDeath: iso(f.eventAt),
    recordedBy: { id: f.recordedById, name: f.recordedByName, staffId: f.recordedById, fullName: f.recordedByName },
    proposedBy: { id: p.proposedById, name: p.proposedByName, staffId: p.proposedById, fullName: p.proposedByName },
    reason: p.reason,
    stale: request.status === "PENDING" ? staleOf(f) : null,
  };
}

/** For lists: blockedBy "body_left" when the death can no longer be voided. */
async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const p = await death.proposalById(db, r.subjectId);
    const f = p ? await death.voidFacts(db, p.endRecordId) : null;
    out.set(r.id, { blockedBy: f ? staleOf(f) : null });
  }
  return out;
}

/** Voids the record under the admission's lock: re-checks it is still RECORDED with the body on the ward. Returns { endRecordId }. */
async function apply(tx, request, { actor }) {
  const p = await loadProposal(tx, request.subjectId);
  const facts = await death.voidFacts(tx, p.endRecordId);
  await lockAdmission(tx, facts.admissionId); // before the record, as every end write
  const record = await repo.lockRecord(tx, p.endRecordId);
  const fresh = await death.voidFacts(tx, p.endRecordId);
  if (!record || record.status !== "RECORDED" || fresh.bodyLeftAt) throw new HttpProblem(409, PROBLEM.DEATH_VOID_TOO_LATE, "The body has left the ward: this death can no longer be voided");
  const staffId = await death.staffOfUser(tx, actor.userId);
  if (!staffId) throw new Error("inpatient.death_void: the approver has no staff record"); // an approver is staff: a bug
  const changed = await death.voidRecord(tx, { id: record.id, version: record.version, staffId, reason: p.reason, approvalRequestId: request.id });
  if (changed !== 1) throw new Error("inpatient.death_void: the locked record did not change");
  await clearPatientDeceased(tx, { patientId: facts.patientId, sourceId: record.id });
  await voidReviewCase(tx, { endRecordId: record.id });
  return { endRecordId: record.id };
}

export const deathVoidKind = Object.freeze({
  kind: DEATH_VOID_KIND,
  title: "Death recorded in error",
  approvePermission: "inpatient.death.void.approve",
  readPermission: "inpatient.death.void.approve",
  lockName: DEATH_VOID_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
});
