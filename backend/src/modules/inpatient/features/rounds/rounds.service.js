// Round notes and the allergy review of the chart (slice 19, W2). A note is written and signed in one step; an amendment is a new
// version by the author, with a reason. A note counts as the patient being seen on the hospital date of its first signing.
// Lock order: Idempotency-Key, admission FOR UPDATE, encounter FOR UPDATE.
import { ROUNDS_PAGE } from "@his/shared/contracts/ward-care";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout, person } from "../../internal/common.js";
import { decodeCursor, encodeCursor } from "../../internal/cursor.js";
import { CARE, careRowOr404, lockedCare } from "../../internal/ward-care.js";
import * as repo from "./rounds.repo.js";

export const ROUND_SCOPE = "inpatient.round_note";
export const ALLERGY_REVIEW_SCOPE = "inpatient.allergy_review";

/** RoundNote (shared/contracts/ward-care.js) from a notePage row. */
export function toNoteView(n, { caller, inWard }) {
  const versions = n.versions.map((v) => ({
    versionNo: v.versionNo,
    findings: v.findings,
    assessment: v.assessment,
    plan: v.plan,
    signedAt: iso(v.signedAt),
    signedBy: person(v.signedByStaffId, v.signedByName),
    amendmentReason: v.amendmentReason,
  }));
  return {
    id: n.id,
    admissionId: n.admissionId,
    author: person(n.authorStaffId, n.authorName),
    firstSignedAt: iso(n.firstSignedAt),
    latestSignedAt: versions[0].signedAt,
    currentVersionNo: versions[0].versionNo,
    versions,
    youCanAmend: inWard && caller.staffId !== null && n.authorStaffId === caller.staffId && caller.perms?.has(CARE.ROUND) === true,
  };
}

const requireStaff = (caller) => {
  if (!caller.staffId) throw problems.forbidden();
};

async function noteOf(db, admissionId, noteId, { caller, inWard }) {
  const [n] = await repo.notePage(db, { admissionId, ids: [noteId], limit: 1 });
  if (!n) throw new Error("round note: the note just written is gone");
  return toNoteView(n, { caller, inWard });
}

/** GET /admissions/:id/rounds: { notes, nextCursor }. Logged as an access to the admission's chart. */
export async function listRounds({ prisma, ctx, caller, id, cursor }) {
  const after = cursor ? decodeCursor(cursor) : null;
  if (cursor && !after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  return withTx(prisma, ctx, async (tx) => {
    const row = await careRowOr404(tx, id, caller, CARE.CHART);
    await recordAccess(tx, "admission", id);
    const rows = await repo.notePage(tx, { admissionId: id, cursor: after, limit: ROUNDS_PAGE + 1 });
    const page = rows.slice(0, ROUNDS_PAGE);
    const last = page.at(-1);
    return {
      notes: page.map((n) => toNoteView(n, { caller, inWard: row.status === "IN_WARD" })),
      nextCursor: rows.length > ROUNDS_PAGE && last ? encodeCursor(last.cursorAt, last.id) : null,
    };
  });
}

/**
 * POST /admissions/:id/rounds: { replayed, status, note }. 404 outside the caller's department; 409 admission_not_in_ward; the first note
 * of an admission needs the allergy list reviewed on its encounter (409 allergies_not_reviewed, allergies_changed).
 */
export async function writeRound({ prisma, ctx, idem, caller, id, body, opd }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { locked } = await lockedCare(tx, id, { caller, code: CARE.ROUND, allowDeceased: true });
      if (!(await repo.hasNote(tx, id))) await opd.assertAllergiesReviewed(tx, { id: locked.encounterId, patientId: locked.patientId });
      const noteId = await repo.insertNote(tx, { admissionId: id, encounterId: locked.encounterId, patientId: locked.patientId, authorStaffId: caller.staffId });
      await repo.insertVersion(tx, { noteId, versionNo: 1, findings: body.findings ?? null, assessment: body.assessment, plan: body.plan, signedByStaffId: caller.staffId, amendmentReason: null });
      return { status: 201, resourceId: noteId, admissionId: id };
    });
    const note = await noteOf(tx, out.admissionId ?? (await admissionOfNote(tx, out.resourceId)), out.resourceId, { caller, inWard: true });
    if (out.replayed) await recordAccess(tx, "admission", note.admissionId);
    return { replayed: out.replayed, status: out.status, note };
  });
}

async function admissionOfNote(tx, noteId) {
  const head = await repo.noteHead(tx, noteId);
  if (!head) throw new Error("round note: a replayed note is gone");
  return head.admissionId;
}

/**
 * POST /round-notes/:id/amend: { note }. 404 when the note is not in the caller's department; 403 not_your_note (another doctor's);
 * 409 note_version_changed (amended since the caller opened it) and admission_not_in_ward.
 */
export async function amendRound({ prisma, ctx, caller, noteId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const head = await repo.noteHead(tx, noteId);
    if (!head) throw problems.notFound();
    await lockedCare(tx, head.admissionId, { caller, code: CARE.ROUND, allowDeceased: true });
    const current = await repo.noteHead(tx, noteId); // read again under the admission lock: another amendment may have just committed
    if (current.authorStaffId !== caller.staffId) throw new HttpProblem(403, PROBLEM.NOT_YOUR_NOTE, "Only the doctor who wrote a round note amends it");
    if (current.currentVersionNo !== body.version) {
      throw new HttpProblem(409, PROBLEM.NOTE_VERSION_CHANGED, "This note was amended since you opened it: read it again", { currentVersionNo: current.currentVersionNo });
    }
    await repo.insertVersion(tx, {
      noteId,
      versionNo: current.currentVersionNo + 1,
      findings: body.findings ?? null,
      assessment: body.assessment,
      plan: body.plan,
      signedByStaffId: caller.staffId,
      amendmentReason: body.reason,
    });
    return { note: await noteOf(tx, head.admissionId, noteId, { caller, inWard: true }) };
  });
}

/**
 * POST /admissions/:id/allergy-review { listDigest } (IK): the OPD allergy review on the admission's encounter (opd.reviewAllergiesIn),
 * by any doctor of the department who may write a round note or place orders. 409 allergies_not_recorded, allergies_changed.
 * Answers { replayed, status, review: { id, admissionId, reviewedAt, reviewedBy: { displayName } | null, listDigest } }.
 */
export async function reviewAllergies({ prisma, ctx, idem, caller, id, body, opd }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const code = caller.perms?.has(CARE.ROUND) ? CARE.ROUND : CARE.ORDER;
      const { locked } = await lockedCare(tx, id, { caller, code, allowDeceased: true });
      const row = await opd.reviewAllergiesIn(tx, { id: locked.encounterId, patientId: locked.patientId }, body);
      return { status: 201, resourceId: row.id, row };
    });
    const r =
      out.row ??
      (
        await tx.$queryRaw`
          SELECT r.id::text AS id, r.encounter_id::text AS "visitId", r.reviewed_at AS "reviewedAt", r.list_digest AS "listDigest", u.display_name AS "reviewedByName"
            FROM allergy_review r LEFT JOIN app_user u ON u.id = r.created_by_id WHERE r.id = ${out.resourceId}::uuid`
      )[0];
    return {
      replayed: out.replayed,
      status: out.status,
      review: { id: r.id, admissionId: id, reviewedAt: r.reviewedAt.toISOString(), reviewedBy: r.reviewedByName ? { displayName: r.reviewedByName } : null, listDigest: r.listDigest },
    };
  });
}
