// The two approval kinds of patient merge (slice 15, PM7), registered by the patients module on the app's one approvals engine.
//   patients.merge    the subject is a patient_merge_proposal (survivor, merged, both versions, reason, the warnings the proposer ticked);
//   patients.unmerge  the subject is a patient_unmerge_proposal (the merge, the reason).
// Both are decided by a medical records officer (patients.merge.approve) who is not the proposer, with a fresh login (requiresRecentAuth),
// under the kind lock "patients.merge" (decide() takes it first, as the proposals do). `apply` runs in the approver's transaction:
//   1. it takes the locks the record's writers take (visit, emergency case, allergies) for BOTH records, then both patient rows, in id order;
//   2. it checks everything again: the versions the proposer saw (409 merge_stale), the clashes (409 merge_blocked) and that every
//      warning now shown was ticked (422 merge_warnings_not_acknowledged); a refusal rolls the decision back with it;
//   3. it moves rows, each with its moved-row log row, and the database (HIS22) refuses any change without that row.
// Merge order: records merged into the merged one point at the survivor (flattening, no chains); identifiers and allergies move; the
// survivor's allergy state is recomputed (an UNKNOWN state never becomes NONE_KNOWN: mergedAllergyState); the merged record becomes MERGED.
// Reversal order (the log undone, in the one order the database's rules allow): the merged record is ACTIVE again, flattened records point
// at it again, identifiers and allergies go back (a row moved on since stays where it is), then the allergy states are recomputed. Rows
// added to the survivor after the merge stay there.
import { MERGE_KIND, UNMERGE_KIND, WARNING_CLASH_CODES, mergedAllergyState, unacknowledgedWarnings } from "@his/shared/contracts/patient-merge";
import { PROBLEM } from "@his/shared/problems";
import { hospitalDate } from "@his/shared/dates";
import { recordAccess } from "#platform/audit/access-log.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { blockingOf, findClashes, findReversalClashes, warningCodesOf } from "./merge.clashes.js";
import * as repo from "./merge.repo.js";
import { MERGE_LOCK, blocked, buildPreview, stale, toMergeDetail } from "./merge.service.js";

/**
 * What the merge apply asks of opd (slice 25, SE-C7): the future appointments of a kept record that has just carried a deceased mark are cancelled. Set once by
 * createPatientsModule (opd already depends on this module, so modules/index.js hands the function in); null in a script that registers the kinds alone.
 */
let cancelFuture = null;
export function useMergeHooks({ cancelFutureAppointmentsOf = null } = {}) {
  cancelFuture = cancelFutureAppointmentsOf;
}

/** The locks the writers of a patient take, by patient id (see visits, emergency cases and allergies). */
const WRITER_LOCKS = ["opd.visit", "ed.case", "patients.allergies"];

async function lockBoth(tx, ids) {
  const sorted = [...ids].sort();
  for (const id of sorted) for (const name of WRITER_LOCKS) await lockByName(tx, `${name}:${id}`);
  return repo.lockPatientRows(tx, sorted);
}

async function loadMergeProposal(db, id) {
  const p = await repo.mergeProposal(db, id);
  if (!p) throw new Error("patients.merge: no such proposal"); // rows are never deleted: a bug
  return p;
}

const mergePayload = async (db, subjectId) => {
  const p = await loadMergeProposal(db, subjectId);
  const order = (a, b) => WARNING_CLASH_CODES.indexOf(a) - WARNING_CLASH_CODES.indexOf(b);
  return {
    survivorId: p.survivorId,
    mergedId: p.mergedId,
    survivorVersion: p.survivorVersion,
    mergedVersion: p.mergedVersion,
    reason: p.reason,
    acknowledgedWarnings: [...p.acknowledgedWarnings].sort(order),
  };
};

/**
 * Runs `fn(db)` for a reader of a request's detail, logging that this user opened both records (the Review screen reads them side by side).
 * The reader may hold patients.merge.read without patients.patient.read, so the detail never carries a full mobile number (see maskMobile).
 */
async function readLogged(db, actor, ids, fn) {
  if (!actor?.userId || typeof db.$transaction !== "function") return fn(db);
  return withTx(db, { userId: actor.userId }, async (tx) => {
    for (const id of ids) await recordAccess(tx, "patient", id);
    return fn(tx);
  });
}

/** "xxxxxx4321": the last four digits only. */
const maskMobile = (mobile) => (mobile ? `${"x".repeat(Math.max(mobile.length - 4, 0))}${mobile.slice(-4)}` : null);

async function describeMerge(db, request, { today, actor }) {
  const payload = await mergePayload(db, request.subjectId);
  return readLogged(db, actor, [payload.survivorId, payload.mergedId], async (reader) => {
    const rows = await repo.patientRows(reader, [payload.survivorId, payload.mergedId]);
    const preview = await buildPreview(reader, { survivor: rows.get(payload.survivorId), merged: rows.get(payload.mergedId), today, exceptRequestId: request.id });
    return { ...payload, preview: { ...preview, survivor: { ...preview.survivor, mobile: maskMobile(preview.survivor.mobile) }, merged: { ...preview.merged, mobile: maskMobile(preview.merged.mobile) } } };
  });
}

async function annotateMerge(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const p = await loadMergeProposal(db, r.subjectId);
    const rows = await repo.patientRows(db, [p.survivorId, p.mergedId]);
    const survivor = rows.get(p.survivorId);
    const merged = rows.get(p.mergedId);
    const clashes = await findClashes(db, { survivor, merged, exceptRequestId: r.id });
    let blockedBy = null;
    if (clashes.some((c) => c.blocking)) blockedBy = PROBLEM.MERGE_BLOCKED;
    else if (survivor.version !== p.survivorVersion || merged.version !== p.mergedVersion) blockedBy = PROBLEM.MERGE_STALE;
    else if (unacknowledgedWarnings(warningCodesOf(clashes), p.acknowledgedWarnings).length > 0) blockedBy = PROBLEM.MERGE_WARNINGS_NOT_ACKNOWLEDGED;
    out.set(r.id, { blockedBy });
  }
  return out;
}

async function applyMerge(tx, request) {
  const p = await loadMergeProposal(tx, request.subjectId);
  const rows = await lockBoth(tx, [p.survivorId, p.mergedId]);
  const survivor = rows.get(p.survivorId);
  const merged = rows.get(p.mergedId);
  if (!survivor || !merged) throw new Error("patients.merge: a patient cannot be read"); // never deleted: a bug
  if (survivor.version !== p.survivorVersion || merged.version !== p.mergedVersion) throw stale();
  const clashes = await findClashes(tx, { survivor, merged, exceptRequestId: request.id });
  if (blockingOf(clashes).length > 0) throw blocked(clashes);
  const missing = unacknowledgedWarnings(warningCodesOf(clashes), p.acknowledgedWarnings);
  if (missing.length > 0) throw new HttpProblem(422, PROBLEM.MERGE_WARNINGS_NOT_ACKNOWLEDGED, "A warning appeared since this was proposed: reject it and propose again", { warnings: missing });

  const { id: mergeId } = await repo.insertMerge(tx, { survivorId: survivor.id, mergedId: merged.id, reason: p.reason, requestId: request.id });

  // Records merged into the merged one point at the survivor, so there is never a chain.
  for (const child of await repo.childrenOf(tx, merged.id)) {
    await repo.logMove(tx, { mergeId, tableName: "patient", rowId: child, columnName: "merged_into_id", fromValue: merged.id, toValue: survivor.id });
    await repo.repointChild(tx, { id: child, from: merged.id, to: survivor.id });
  }
  const identifiers = await repo.moveIdentifiers(tx, { mergeId, from: merged.id, to: survivor.id });
  const allergies = await repo.moveAllergies(tx, { mergeId, from: merged.id, to: survivor.id });
  // slice 25: a deceased record's mark goes to the kept record, and the kept record's future appointments are cancelled as for a death
  // (also when the kept record was the deceased one: the absorbed record's future appointments are now the family's)
  const carried = await repo.carryDeceased(tx, { from: merged.id, to: survivor.id });
  const cancelAfterMerge = cancelFuture && (carried === 1 || (await repo.isDeceased(tx, survivor.id))); // runs once the merged record is in the family, below

  // The survivor's allergy state: HAS_ALLERGIES when it now holds an active allergy, else its own (an unknown one stays unknown).
  const before = await repo.allergyState(tx, survivor.id);
  const mergedState = await repo.allergyState(tx, merged.id);
  const next = mergedAllergyState({
    survivorState: before?.state ?? "UNKNOWN",
    mergedState: mergedState?.state ?? "UNKNOWN",
    activeAllergyCount: await repo.activeAllergyCount(tx, survivor.id),
  });
  const changedState = before ? next !== before.state : next !== "UNKNOWN";
  if (changedState) {
    await repo.logMove(tx, { mergeId, tableName: "patient_allergy_state", rowId: survivor.id, columnName: "state", fromValue: before?.state ?? null, toValue: next });
    await repo.setAllergyState(tx, { id: survivor.id, state: next, existing: before !== null });
  }

  await repo.logMove(tx, { mergeId, tableName: "patient", rowId: merged.id, columnName: "status", fromValue: "ACTIVE", toValue: "MERGED" });
  await repo.logMove(tx, { mergeId, tableName: "patient", rowId: merged.id, columnName: "merged_into_id", fromValue: null, toValue: survivor.id });
  if ((await repo.setMerged(tx, { id: merged.id, survivorId: survivor.id })) !== 1) throw new Error("patients.merge: the merged record did not change");
  if (cancelAfterMerge) await cancelFuture(tx, { patientId: survivor.id, today: hospitalDate(new Date()) });
  return { mergeId, survivorId: survivor.id, mergedId: merged.id, moved: { identifiers, allergies, allergyStateChanged: changedState } };
}

// ---- The reversal

async function loadUnmergeProposal(db, id) {
  const p = await repo.unmergeProposal(db, id);
  if (!p) throw new Error("patients.unmerge: no such proposal"); // rows are never deleted: a bug
  return p;
}

const unmergePayload = async (db, subjectId) => {
  const p = await loadUnmergeProposal(db, subjectId);
  return { mergeId: p.mergeId, reason: p.reason };
};

async function unmergeFacts(db, mergeId, exceptRequestId) {
  const merge = await repo.mergeById(db, mergeId);
  const rows = await repo.patientRows(db, [merge.survivorId, merge.mergedId]);
  const clashes = merge.reversedAt ? [] : await findReversalClashes(db, { merge, survivor: rows.get(merge.survivorId), merged: rows.get(merge.mergedId), exceptRequestId });
  return { merge, clashes };
}

async function describeUnmerge(db, request, { actor } = {}) {
  const payload = await unmergePayload(db, request.subjectId);
  const header = await repo.mergeById(db, payload.mergeId);
  return readLogged(db, actor, [header.survivorId, header.mergedId], async (reader) => {
    const { merge, clashes } = await unmergeFacts(reader, payload.mergeId, request.id);
    return { ...payload, merge: await toMergeDetail(reader, merge, { canPropose: false }), clashes };
  });
}

async function annotateUnmerge(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const { merge, clashes } = await unmergeFacts(db, (await unmergePayload(db, r.subjectId)).mergeId, r.id);
    out.set(r.id, { blockedBy: merge.reversedAt ? PROBLEM.MERGE_ALREADY_REVERSED : clashes.length > 0 ? PROBLEM.MERGE_BLOCKED : null });
  }
  return out;
}

/** The survivor's state after a reversal: HAS_ALLERGIES while it holds an active allergy, else the logged old state (UNKNOWN when there was none). */
async function settleState(tx, { id, fallback }) {
  const count = await repo.activeAllergyCount(tx, id);
  const current = await repo.allergyState(tx, id);
  const target = count > 0 ? "HAS_ALLERGIES" : fallback ?? (current?.state === "HAS_ALLERGIES" ? "UNKNOWN" : (current?.state ?? "UNKNOWN"));
  if (current ? current.state !== target : target !== "UNKNOWN") {
    await repo.setAllergyState(tx, { id, state: target, existing: current !== null });
  }
}

async function applyUnmerge(tx, request) {
  const u = await loadUnmergeProposal(tx, request.subjectId);
  const header = await repo.lockMerge(tx, u.mergeId);
  if (!header) throw new Error("patients.unmerge: no such merge"); // never deleted: a bug
  if (header.reversedAt) throw new HttpProblem(409, PROBLEM.MERGE_ALREADY_REVERSED, "This merge was already reversed");
  const rows = await lockBoth(tx, [header.survivorId, header.mergedId]);
  const merge = await repo.mergeById(tx, u.mergeId);
  const clashes = await findReversalClashes(tx, { merge, survivor: rows.get(merge.survivorId), merged: rows.get(merge.mergedId), exceptRequestId: request.id });
  if (clashes.length > 0) throw blocked(clashes);

  if ((await repo.markReversed(tx, { mergeId: merge.id, requestId: request.id, reason: u.reason })) !== 1) throw new Error("patients.unmerge: the merge did not change");
  const log = await repo.movedRowsNewestFirst(tx, merge.id);

  if ((await repo.setActive(tx, { id: merge.mergedId })) !== 1) throw new Error("patients.unmerge: the merged record did not change");
  let flattened = 0;
  for (const m of log.filter((x) => x.tableName === "patient" && x.columnName === "merged_into_id" && x.rowId !== merge.mergedId)) {
    flattened += await repo.repointChild(tx, { id: m.rowId, from: m.toValue, to: m.fromValue });
  }
  let identifiers = 0;
  let allergies = 0;
  for (const m of log.filter((x) => x.tableName === "patient_identifier")) identifiers += await repo.moveRowBack(tx, { table: m.tableName, rowId: m.rowId, from: m.fromValue, to: m.toValue });
  for (const m of log.filter((x) => x.tableName === "patient_allergy")) allergies += await repo.moveRowBack(tx, { table: m.tableName, rowId: m.rowId, from: m.fromValue, to: m.toValue });

  const stateLog = log.find((x) => x.tableName === "patient_allergy_state");
  await repo.uncarryDeceased(tx, { from: merge.mergedId, to: merge.survivorId }); // slice 25: the mark that was carried goes back with the record
  await repo.clearVoidedDeathMark(tx, { id: merge.mergedId }); // the reactivated record keeps no mark of a death that was voided meanwhile
  await settleState(tx, { id: merge.survivorId, fallback: stateLog ? (stateLog.fromValue ?? "UNKNOWN") : null });
  await settleState(tx, { id: merge.mergedId, fallback: null });
  return { mergeId: merge.id, moved: { identifiers, allergies, flattened } };
}

/** The kinds createPatientsModule registers. */
export const mergeKind = Object.freeze({
  kind: MERGE_KIND,
  title: "Patient merge",
  approvePermission: "patients.merge.approve",
  readPermission: "patients.merge.read",
  lockName: MERGE_LOCK,
  requiresRecentAuth: true,
  payload: mergePayload,
  describe: describeMerge,
  annotate: annotateMerge,
  apply: applyMerge,
});

export const unmergeKind = Object.freeze({
  kind: UNMERGE_KIND,
  title: "Reversal of a patient merge",
  approvePermission: "patients.merge.approve",
  readPermission: "patients.merge.read",
  lockName: MERGE_LOCK,
  requiresRecentAuth: true,
  payload: unmergePayload,
  describe: describeUnmerge,
  annotate: annotateUnmerge,
  apply: applyUnmerge,
});
