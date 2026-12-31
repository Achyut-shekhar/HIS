// The records.release approval kind (slice 26, E9, MR14): another medical records officer or the medical superintendent approves a request for copies; the medical superintendent
// alone when any stay is medico-legal or the basis is a police requisition or a court order (checkDecider, canDecideFor, and a database trigger as the backstop), always with a recent
// re-authentication; the engine refuses the maker. The subject of the request is the release row itself. A refusal sets the request REFUSED and a withdrawal (the cancel) CANCELLED,
// both in onDecided, in the decision's transaction.
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import * as repo from "./releases.repo.js";
import { MS_ONLY_PERMISSION, releaseView } from "./releases.service.js";

export const RELEASE_KIND = "records.release";
export const RELEASE_LOCK = "records.release";

const msActor = (actor) => actor.mayApprove({ approvePermission: MS_ONLY_PERMISSION }) === true;

async function load(db, id) {
  const r = await repo.releaseRow(db, id);
  if (!r) throw new Error("records.release: no such release"); // releases are never deleted: a bug
  return r;
}
/** Whether only the medical superintendent may decide: the stored flag, or a stay that has become medico-legal since. */
async function needsMsNow(db, row) {
  return row.needsMs === true || (await repo.anyMedicoLegalNow(db, row.id));
}

/** What the approver signs: the immutable facts of the request (plain JSON; names are left out). */
async function payload(db, subjectId) {
  const r = await load(db, subjectId);
  const items = await repo.itemsOf(db, [r.id]);
  return {
    releaseId: r.id,
    number: r.number,
    patientId: r.patientId,
    requesterKind: r.requesterKind,
    requesterName: r.requesterName,
    relation: r.relation,
    idProof: r.idProofType ? { type: r.idProofType, last4: r.idProofLast4 } : null,
    purpose: r.purpose,
    legalBasis: r.legalBasis,
    evidence: { reference: r.evidenceReference, date: r.evidenceDate, authority: r.evidenceAuthority, officer: r.evidenceOfficer },
    needsMs: r.needsMs,
    requestedById: r.requestedById,
    items: items.map((i) => ({ admissionId: i.admissionId, documents: [...i.documents].sort() })),
  };
}

/** The detail GET /approvals/:id shows: { release: ReleaseView (no action allowed), needsMs, stale: null | "patient_changed" }. Opening it is opening the record: an ACCESS row for the reader. */
async function describe(db, request, { now, actor } = {}) {
  const read = async (reader) => {
    const r = await load(reader, request.subjectId);
    if (actor?.userId) await recordAccess(reader, "record_release", r.id);
    const inFamily = await repo.allItemsInFamily(reader, r.id);
    return {
      release: await releaseView(reader, r.id, { caller: null, now }),
      needsMs: await needsMsNow(reader, r),
      stale: request.status === "PENDING" && !inFamily ? "patient_changed" : null,
    };
  };
  return actor?.userId && typeof db.$transaction === "function" ? withTx(db, { userId: actor.userId }, read) : read(db);
}

/** Only the medical superintendent decides a request that needs one (approve or reject). */
async function checkDecider(tx, request, actor) {
  const r = await load(tx, request.subjectId);
  if ((await needsMsNow(tx, r)) && !msActor(actor)) throw new HttpProblem(403, PROBLEM.RELEASE_NEEDS_MS, "Only the medical superintendent decides a medico-legal release, a police requisition or a court order");
}

/** Map<requestId, boolean>: false for a request that needs the medical superintendent when the actor is not. */
async function canDecideFor(db, requests, actor) {
  const out = new Map();
  for (const q of requests) out.set(q.id, msActor(actor) || !(await needsMsNow(db, await load(db, q.subjectId))));
  return out;
}

async function apply(tx, request, { actor }) {
  const locked = await repo.lockRelease(tx, request.subjectId);
  if (!locked || locked.status !== "REQUESTED") throw new HttpProblem(409, PROBLEM.RELEASE_STATE_CHANGED, "This request is not waiting for a decision any more");
  // A merge reversed since the request can make a stay another person's: nothing is approved for it (the database checks again).
  await repo.lockItemPatients(tx, locked.id);
  if (!(await repo.allItemsInFamily(tx, locked.id))) throw new HttpProblem(409, PROBLEM.RELEASE_STATE_CHANGED, "A stay of this request no longer belongs to the patient: refuse it and make a new request");
  const staffId = await repo.staffOfUser(tx, actor.userId);
  if (!staffId) throw new Error("records.release: the approver has no staff record"); // an approver is staff: a bug
  if (!(await repo.setApproved(tx, { id: locked.id, staffId, note: request.decisionNote }))) throw new Error("records.release: the locked request did not change");
  return { releaseId: locked.id };
}

/** A refusal (reject) or the maker's withdrawal moves the request to REFUSED or CANCELLED. */
async function onDecided(tx, request, { action, actor }) {
  const locked = await repo.lockRelease(tx, request.subjectId);
  if (!locked || locked.status !== "REQUESTED") throw new Error("records.release: the decided request was not waiting"); // a pending approval means REQUESTED: a bug
  const staffId = await repo.staffOfUser(tx, actor.userId);
  if (!staffId) throw new Error("records.release: the decider has no staff record");
  const done =
    action === "reject"
      ? await repo.setRefused(tx, { id: locked.id, staffId, note: request.decisionNote })
      : await repo.setCancelled(tx, { id: locked.id, staffId, reason: request.decisionNote && request.decisionNote.trim().length >= 5 ? request.decisionNote : "Withdrawn by the officer who asked" });
  if (!done) throw new Error("records.release: the decided request did not change");
}

export const releaseKind = Object.freeze({
  kind: RELEASE_KIND,
  title: "Release of copies",
  approvePermission: "records.release.approve",
  readPermission: "records.release.read",
  lockName: RELEASE_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  checkDecider,
  canDecideFor,
  apply,
  onDecided,
});
