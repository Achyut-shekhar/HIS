// Non-formulary use (slice 29, E2, ST4): a doctor of the patient's current encounter asks to use an active medicine that is in the item master but not in the formulary; the
// medical superintendent approves (kind pharmacy.non_formulary_use, a re-authentication at the decision). Approved, the medicine can be prescribed (OPD) and ordered (inpatient) for that
// patient until the encounter ends or 30 days pass; every other check still runs. The checks themselves are prescribableItems (pharmacy/index.js) and the database's guards.
import { PROBLEM } from "@his/shared/problems";
import { nonFormularyValidThrough } from "@his/shared/stores-rules";
import { summaryText } from "#platform/approvals/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { PAGE_SIZE } from "./limits-constants.js";
import { decodeCursor, encodeCursor } from "./cursor.js";
import * as repo from "./non-formulary.repo.js";
import * as stores from "./stores.repo.js";

export const NON_FORMULARY_KIND = repo.KIND;
export const NON_FORMULARY_SCOPE = "pharmacy.non_formulary_request";
export const NON_FORMULARY_LOCK = "pharmacy.non_formulary";
const LOCK_TIMEOUT = "3s";
const CURRENT_VISIT = ["REGISTERED", "WAITING", "IN_CONSULTATION"];
const CURRENT_ADMISSION = ["STARTED", "ALLOTTED", "IN_WARD"];

/** NonFormularyUse (shared schema) from a repo row. The encounter id is the visit's or the admission's (never the patient's). */
export function useView(r) {
  const approved = r.status === "APPROVED";
  const decided = r.status !== "PENDING";
  return {
    id: r.id,
    status: r.status,
    version: r.version,
    item: { id: r.itemId, code: r.itemCode, name: r.itemName },
    reason: r.reason,
    encounter: { kind: r.kind, id: r.kind === "ADMISSION" ? r.admissionId : r.encounterId },
    patient: { uhid: r.uhid, fullName: r.patientName },
    requestedBy: { staffId: r.staffId, fullName: r.staffName },
    requestedAt: r.createdAt.toISOString(),
    decidedBy: decided && r.status !== "WITHDRAWN" && r.deciderStaffId ? { staffId: r.deciderStaffId, fullName: r.deciderName } : null,
    decidedAt: decided && r.decidedAt ? r.decidedAt.toISOString() : null,
    validThrough: approved && r.decidedAt ? nonFormularyValidThrough({ approvedAt: r.decidedAt, endedAt: r.endedAt }) : null,
    approvalRequestId: r.approvalRequestId,
  };
}

/** Why a PENDING request can no longer be approved, or null: "encounter_ended" (the visit or admission is over) or "item_changed" (the medicine is now in the formulary or inactive). */
export async function staleOf(db, row) {
  const current =
    row.kind === "VISIT"
      ? (await db.$queryRaw`SELECT status::text AS status FROM encounter WHERE id = ${row.encounterId}::uuid`)[0]?.status
      : (await db.$queryRaw`SELECT status::text AS status FROM admission WHERE encounter_id = ${row.encounterId}::uuid`)[0]?.status;
  if (!current || !(row.kind === "VISIT" ? CURRENT_VISIT : CURRENT_ADMISSION).includes(current)) return "encounter_ended";
  const item = await stores.itemById(db, row.itemId);
  return !item || !item.active || item.inFormulary ? "item_changed" : null;
}

/** The encounter a request names, for the caller: { encounterId, patientId } or a 404. */
async function encounterOr404(tx, { caller, encounter }) {
  if (encounter.kind === "VISIT") {
    if (!caller.staffId) throw problems.notFound();
    const v = await repo.visitOf(tx, { visitId: encounter.id, staffId: caller.staffId });
    if (!v || !["OPD", "EMERGENCY"].includes(v.type) || !CURRENT_VISIT.includes(v.status)) throw problems.notFound();
    return { encounterId: v.id, patientId: v.patientId };
  }
  const a = await repo.admissionOf(tx, encounter.id);
  if (!a || !CURRENT_ADMISSION.includes(a.status) || !(await repo.mayOrderFor(tx, { encounterId: a.encounterId, userId: caller.userId }))) throw problems.notFound();
  return { encounterId: a.encounterId, patientId: a.patientId };
}

/**
 * POST /pharmacy/non-formulary -> { status: 201, replayed, useId, approvalRequestId }. 404 the encounter is not the caller's or not current, or the item is unknown; 422 item_inactive,
 * item_not_a_drug; 409 non_formulary_not_needed (the item is in the formulary, or already approved for this encounter), non_formulary_pending { approvalRequestId }.
 */
export async function requestNonFormulary({ prisma, ctx, idem, approvals, caller, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      await lockByName(tx, NON_FORMULARY_LOCK); // one request at a time: the pending check below sees the other's row
      const target = await encounterOr404(tx, { caller, encounter: body.encounter });
      const item = await stores.itemById(tx, body.itemId);
      if (!item) throw problems.notFound();
      if (item.kind !== "DRUG") throw new HttpProblem(422, PROBLEM.ITEM_NOT_A_DRUG, "Only medicines are prescribed or ordered: this item is a consumable or an implant");
      if (!item.active) throw new HttpProblem(422, PROBLEM.ITEM_INACTIVE, "This medicine is inactive");
      if (item.inFormulary) throw new HttpProblem(409, PROBLEM.NON_FORMULARY_NOT_NEEDED, "This medicine is in the formulary: no approval is needed");
      if (await repo.validUse(tx, { patientId: target.patientId, itemId: item.id, encounterId: target.encounterId })) {
        throw new HttpProblem(409, PROBLEM.NON_FORMULARY_NOT_NEEDED, "This medicine is already approved for this patient");
      }
      const pending = await repo.pendingFor(tx, { encounterId: target.encounterId, itemId: item.id });
      if (pending) throw new HttpProblem(409, PROBLEM.NON_FORMULARY_PENDING, "A request for this medicine and patient already waits for the medical superintendent", { approvalRequestId: pending.approvalRequestId });
      const id = await repo.insertUse(tx, { patientId: target.patientId, encounterId: target.encounterId, kind: body.encounter.kind, itemId: item.id, reason: body.reason });
      await approvals.requestApproval(tx, { kind: NON_FORMULARY_KIND, subjectId: id, summary: `Non-formulary medicine: ${summaryText(item.name)} (${summaryText(item.code)})`.slice(0, 200) });
      return { status: 201, resourceId: id };
    });
  });
  const [ar] = await prisma.$queryRaw`SELECT id::text AS id FROM approval_request WHERE kind = ${NON_FORMULARY_KIND} AND subject_id = ${out.resourceId}::uuid`;
  return { status: out.status, replayed: out.replayed, useId: out.resourceId, approvalRequestId: ar?.id ?? null };
}

/** One request as the screen shows it (a read, logged as an access to the patient). */
export async function getUse({ prisma, ctx, id }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await repo.useById(tx, id);
    if (!row) throw problems.notFound();
    await recordAccess(tx, "patient", row.patientId);
    return useView(row);
  });
}

/**
 * GET /pharmacy/non-formulary?status=&cursor= -> NonFormularyAnswer: the caller's own requests, or every request for someone who holds pharmacy.non_formulary.approve (hospital-wide).
 * The rows name the patient, so the read is logged as an access to each patient shown.
 */
export async function listUses({ prisma, ctx, caller, query }) {
  const sees = caller.permissions.get("pharmacy.non_formulary.approve")?.all === true;
  let after = null;
  if (query.cursor !== undefined) {
    after = decodeCursor(query.cursor);
    if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  return withTx(prisma, ctx, async (tx) => {
    const rows = await repo.listUses(tx, { status: query.status ?? null, own: sees ? null : caller.userId, after, limit: PAGE_SIZE + 1 });
    const shown = rows.slice(0, PAGE_SIZE);
    for (const patientId of new Set(shown.map((r) => r.patientId))) await recordAccess(tx, "patient", patientId);
    return { uses: shown.map(useView), nextCursor: rows.length > PAGE_SIZE ? encodeCursor(shown.at(-1).createdText, shown.at(-1).id) : null };
  });
}

/** POST /pharmacy/non-formulary/:id/withdraw -> { use }. The doctor who asked takes back a PENDING request through the approvals engine. 404 not theirs; 409 approval_already_decided, conflict (stale version). */
export async function withdrawUse({ prisma, ctx, approvals, auth, actor, id, body, now, ip, requestId }) {
  const row = await repo.useById(prisma, id);
  if (!row || row.createdById !== actor.userId) throw problems.notFound();
  if (row.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This request has already been decided", { status: row.status });
  if (row.version !== body.version) throw problems.conflict();
  await approvals.decide({ prisma, auth, actor, id: row.approvalRequestId, action: "withdraw", note: null, expectedPayloadHash: null, now, ip, requestId });
  return { use: await getUse({ prisma, ctx, id }) };
}


/**
 * The encounter a drug search names (visitId or admissionId), for the doctor who may prescribe or order there: { patientId, encounterId }. 404 for anything else, so another patient's approvals
 * are never revealed.
 */
export async function searchTargetOf(db, query, caller) {
  const target = await repo.encounterOfVisitOrAdmission(db, { visitId: query.visitId ?? null, admissionId: query.admissionId ?? null });
  if (!target) throw problems.notFound();
  const allowed =
    target.kind === "VISIT"
      ? caller?.staffId !== null && caller?.staffId !== undefined && target.doctorStaffId === caller.staffId
      : await repo.mayOrderFor(db, { encounterId: target.encounterId, userId: caller?.userId ?? null });
  if (!allowed) throw problems.notFound();
  return target;
}
