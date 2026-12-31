// Patient merge (slice 15): the preview, the two proposals, the history and one merge's detail. The approvals engine makes the decision
// (kinds in merge.kinds.js); the proposals only record what was asked, behind the one lock the kinds' decisions take too, so two
// proposals about the same record can never both pass the "already waiting" check.
// Lock order for proposals: the idempotency key, then the lock "patients.merge", then the patient rows (in id order).
// Not logged: names, reasons. Both records of a preview are logged as opened (they are read in full).
import {
  MERGE_KIND,
  UNMERGE_KIND,
  CLASH_CODES,
  WARNING_CLASH_CODES,
  unacknowledgedWarnings,
} from "@his/shared/contracts/patient-merge";
import { ageText } from "@his/shared/patient-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { mergedProblem } from "../../internal/merged.js";
import { blockingOf, findClashes, findReversalClashes, warningCodesOf } from "./merge.clashes.js";
import * as repo from "./merge.repo.js";

export const MERGE_SCOPE = "patients.merge_propose";
export const UNMERGE_SCOPE = "patients.unmerge_propose";
/** The one lock every proposal and every decision of a merge or reversal takes (a merge is rare: one at a time is the simple, safe choice). */
export const MERGE_LOCK = "patients.merge";
export const MERGE_LOCK_TIMEOUT = "3s";
export const MERGE_PAGE = 50;

const MERGE_SUMMARY = "Merge one patient record into another";
const UNMERGE_SUMMARY = "Reverse the merge of two patient records";

// ---- Shapes

/** One side of the preview (the contract's mergeSummary). */
export async function toMergeSummary(db, row, today) {
  const [identifiers, counts] = await Promise.all([repo.activeIdentifiers(db, row.id), repo.familyCounts(db, row.id)]);
  return {
    id: row.id,
    uhid: row.uhid,
    fullName: row.fullName,
    sex: row.sex,
    ageText: ageText(row.birthDate, today, { estimated: row.birthDateEstimated }) || null,
    mobile: row.mobile ?? null,
    isUnknown: row.isUnknown,
    status: row.status,
    version: row.version,
    registeredAt: row.registeredAt.toISOString(),
    identifiers: identifiers.map((i) => ({ kind: i.kind, value: i.value })),
    counts,
  };
}

/** The preview of merging `merged` into `survivor` (patient rows): { survivor, merged, clashes }. */
export async function buildPreview(db, { survivor, merged, today, exceptRequestId = null }) {
  const [clashes, survivorSummary, mergedSummary] = await Promise.all([
    findClashes(db, { survivor, merged, exceptRequestId }),
    toMergeSummary(db, survivor, today),
    toMergeSummary(db, merged, today),
  ]);
  return { survivor: survivorSummary, merged: mergedSummary, clashes };
}

const person = (staff, user, name) => ({ staffId: staff ?? user, fullName: name ?? "Unknown" });
const iso = (d) => (d ? d.toISOString() : null);

/** A merge row (contract mergeRow) from repo.mergeById / searchMerges. */
export function toMergeRow(r) {
  return {
    id: r.id,
    status: r.reversedAt ? "REVERSED" : "MERGED",
    mergedAt: iso(r.mergedAt),
    reversedAt: iso(r.reversedAt),
    survivor: { id: r.survivorId, uhid: r.survivorUhid, fullName: r.survivorName },
    merged: { id: r.mergedId, uhid: r.mergedUhid, fullName: r.mergedName },
    reason: r.reason,
    proposedBy: person(r.proposedByStaff, r.proposedByUser, r.proposedByName),
    approvedBy: person(r.approvedByStaff, r.approvedByUser, r.approvedByName),
    reversalPending: r.reversalPending,
  };
}

/** The merge as the detail page and the reversal's Review screen show it (contract mergeDetail). */
export async function toMergeDetail(db, r, { canPropose }) {
  const [moved, reversal, warnings] = await Promise.all([repo.movedCounts(db, r.id, r.mergedId), repo.reversalOf(db, r.id), repo.acknowledgedOf(db, r.mergeRequestId)]);
  const row = toMergeRow(r);
  return {
    ...row,
    mergeRequestId: r.mergeRequestId,
    reversal: reversal
      ? {
          requestId: reversal.requestId,
          reason: reversal.reason,
          proposedBy: person(reversal.proposedByStaff, reversal.proposedByUser, reversal.proposedByName),
          approvedBy: person(reversal.approvedByStaff, reversal.approvedByUser, reversal.approvedByName),
          reversedAt: iso(reversal.reversedAt),
        }
      : null,
    moved: { identifiers: moved.identifiers, allergies: moved.allergies, flattened: moved.flattened, allergyStateChanged: moved.allergyStateChanged },
    warningsAcknowledged: [...warnings].sort((a, b) => WARNING_CLASH_CODES.indexOf(a) - WARNING_CLASH_CODES.indexOf(b)),
    canReverse: row.status === "MERGED" && !row.reversalPending && canPropose === true,
  };
}

// ---- Problems

export const blocked = (clashes) => new HttpProblem(409, PROBLEM.MERGE_BLOCKED, "These records cannot be merged yet: resolve what is listed first", { clashes: blockingOf(clashes) });
export const stale = () => new HttpProblem(409, PROBLEM.MERGE_STALE, "One of the records changed since you looked at it: look at both again");

async function rowsOrThrow(db, survivorId, mergedId) {
  const rows = await repo.patientRows(db, [survivorId, mergedId]);
  const survivor = rows.get(survivorId);
  const merged = rows.get(mergedId);
  if (!survivor || !merged) throw problems.notFound();
  return { survivor, merged };
}

/** The 409 for what a blocking clash list means for a proposal (the specific codes of the contract, else merge_blocked). */
function refuseFor(clashes) {
  const codes = clashes.filter((c) => c.blocking).map((c) => c.code);
  if (codes.length === 0) return null;
  if (codes.includes(CLASH_CODES.SAME_RECORD)) return new HttpProblem(409, PROBLEM.MERGE_SAME_RECORD, "A record cannot be merged into itself");
  if (codes.includes(CLASH_CODES.SURVIVOR_UNKNOWN)) return new HttpProblem(409, PROBLEM.MERGE_SURVIVOR_UNKNOWN, "The record that stays cannot be an unknown patient");
  if (codes.includes(CLASH_CODES.MERGE_PENDING)) return new HttpProblem(409, PROBLEM.MERGE_PENDING_EXISTS, "A merge or reversal involving one of these records is already waiting for approval");
  return blocked(clashes);
}

// ---- Preview and proposals

/** POST /patients/merge-preview: { preview }. Logs both records as opened. */
export async function previewMerge({ prisma, ctx, body, today }) {
  if (body.survivorId === body.mergedId) throw new HttpProblem(409, PROBLEM.MERGE_SAME_RECORD, "A record cannot be merged into itself");
  return withTx(prisma, ctx, async (tx) => {
    const { survivor, merged } = await rowsOrThrow(tx, body.survivorId, body.mergedId);
    await recordAccess(tx, "patient", survivor.id);
    await recordAccess(tx, "patient", merged.id);
    return { preview: await buildPreview(tx, { survivor, merged, today }) };
  });
}

async function replyOf(tx, result) {
  // A replay answers with what the request is now: it may have been decided since.
  const [row] = await tx.$queryRaw`SELECT status::text AS status FROM approval_request WHERE id = ${result.resourceId}::uuid`;
  return { status: result.status, requestId: result.resourceId, requestStatus: row?.status ?? "PENDING", replayed: result.replayed };
}

/** POST /patients/merges: once per Idempotency-Key. Checks everything the approval will check, so a request that waits can be approved. */
export async function proposeMerge({ prisma, ctx, idem, approvals, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${MERGE_LOCK_TIMEOUT}, true)`;
    const result = await idempotent(tx, idem, async () => {
      await lockByName(tx, MERGE_LOCK);
      const rows = await repo.lockPatientRows(tx, [body.survivorId, body.mergedId]);
      const survivor = rows.get(body.survivorId);
      const merged = rows.get(body.mergedId);
      if (!survivor || !merged) throw problems.notFound();
      if (survivor.status === "MERGED") throw await mergedProblem(tx, survivor.id);
      if (merged.status === "MERGED") throw await mergedProblem(tx, merged.id);
      if (survivor.version !== body.survivorVersion || merged.version !== body.mergedVersion) throw stale();
      const clashes = await findClashes(tx, { survivor, merged });
      const refusal = refuseFor(clashes);
      if (refusal) throw refusal;
      const missing = unacknowledgedWarnings(warningCodesOf(clashes), body.acknowledgedWarnings);
      if (missing.length > 0) {
        throw new HttpProblem(422, PROBLEM.MERGE_WARNINGS_NOT_ACKNOWLEDGED, "Tick each warning to say you checked it", { warnings: missing });
      }
      const acknowledged = [...new Set(body.acknowledgedWarnings)].sort((a, b) => WARNING_CLASH_CODES.indexOf(a) - WARNING_CLASH_CODES.indexOf(b));
      const proposal = await repo.insertMergeProposal(tx, { ...body, acknowledgedWarnings: acknowledged });
      const { id } = await approvals.requestApproval(tx, { kind: MERGE_KIND, subjectId: proposal.id, summary: MERGE_SUMMARY });
      return { status: 201, resourceId: id };
    });
    return replyOf(tx, result);
  });
}

/** POST /patients/merges/:id/reversal: once per Idempotency-Key. */
export async function proposeReversal({ prisma, ctx, idem, approvals, mergeId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${MERGE_LOCK_TIMEOUT}, true)`;
    const result = await idempotent(tx, idem, async () => {
      await lockByName(tx, MERGE_LOCK);
      const merge = await repo.mergeById(tx, mergeId);
      if (!merge) throw problems.notFound();
      if (merge.reversedAt) throw new HttpProblem(409, PROBLEM.MERGE_ALREADY_REVERSED, "This merge was already reversed");
      const rows = await repo.lockPatientRows(tx, [merge.survivorId, merge.mergedId]);
      const clashes = await findReversalClashes(tx, { merge, survivor: rows.get(merge.survivorId), merged: rows.get(merge.mergedId) });
      if (clashes.some((c) => c.code === CLASH_CODES.MERGE_PENDING)) {
        throw new HttpProblem(409, PROBLEM.MERGE_PENDING_EXISTS, "A merge or reversal involving one of these records is already waiting for approval");
      }
      if (clashes.length > 0) throw blocked(clashes);
      const proposal = await repo.insertUnmergeProposal(tx, { mergeId, reason: body.reason });
      const { id } = await approvals.requestApproval(tx, { kind: UNMERGE_KIND, subjectId: proposal.id, summary: UNMERGE_SUMMARY });
      return { status: 201, resourceId: id };
    });
    return replyOf(tx, result);
  });
}

// ---- History

const cursorOf = (r) => `${r.mergedAtExact}_${r.id}`;
const CURSOR = /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** POST /patients/merges/search: { merges, nextCursor }, newest first. */
export async function searchMerges({ prisma, body }) {
  let after = null;
  if (body.cursor !== undefined) {
    const m = CURSOR.exec(body.cursor);
    if (!m) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
    after = { at: m[1], id: m[2] };
  }
  const rows = await repo.searchMerges(prisma, { status: body.status ?? null, after, limit: MERGE_PAGE + 1 });
  const page = rows.slice(0, MERGE_PAGE);
  return { merges: page.map(toMergeRow), nextCursor: rows.length > MERGE_PAGE ? cursorOf(page.at(-1)) : null };
}

/** GET /patients/merges/:id: { merge }; 404 for a guessed id. */
export async function getMerge({ prisma, id, canPropose }) {
  const r = await repo.mergeById(prisma, id);
  if (!r) throw problems.notFound();
  return { merge: await toMergeDetail(prisma, r, { canPropose }) };
}
