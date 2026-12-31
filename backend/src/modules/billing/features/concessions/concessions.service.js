// Inpatient concessions (slice 28, E3, Billing 5): the billing executive proposes a concession on the bill (an amount and a reason); the billing head approves it within their limit
// and the medical superintendent above it (kind billing.ip_concession, limit scope CONCESSION, BL4: the limit counts every concession already approved on the admission).
// Refused when the admission is cancelled or ended and settled, a credit or a settlement is waiting, the insurance case has no final approval, or the amount is more than what the patient
// owes (the patient's part: the amount due less the payer's part), in the order of CONCESSION_REFUSALS; checked when it is proposed and again under the admission's lock at approval.
//
// Lock order (propose and decision): the Idempotency-Key, the admission FOR UPDATE, its encounter FOR UPDATE, then the concession row; the approvals engine takes the kind's lock and the
// request row before all of these.
import { CONCESSION_REFUSAL_TEXT, ABOVE_YOUR_LIMIT, concessionPosition, concessionRefusal, maxConcessionPaise } from "@his/shared/billing-control-rules";
import { formatPaise } from "@his/shared/money";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems, uniqueViolationFields } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockAdmission } from "../../internal/admission-account.js";
import { limitOf } from "../../internal/limits.js";
import { approvalIdOf } from "../../internal/proposal.js";
import { reasonProblem } from "../discounts/discounts.policy.js";
import * as repo from "./concessions.repo.js";

export const CONCESSION_KIND = repo.KIND;
export const CONCESSION_SCOPE = "billing.concession_propose";
export const CONCESSION_LOCK = "billing.ip_concession";
const LOCK_TIMEOUT = "3s";

/** The refusal problem (409 concession_not_allowed { reason, maxPaise }). */
export function refusalProblem(reason, facts) {
  const pos = concessionPosition(facts);
  return new HttpProblem(409, PROBLEM.CONCESSION_NOT_ALLOWED, CONCESSION_REFUSAL_TEXT[reason], { reason, maxPaise: maxConcessionPaise(pos) });
}

/** The first reason `amountPaise` is refused for the admission now, or null: { reason, facts }. */
export async function refusalOf(db, admissionId, amountPaise) {
  const facts = await repo.factsOf(db, admissionId);
  if (!facts) return null;
  return { reason: concessionRefusal({ ...facts, amountPaise }), facts };
}

/**
 * POST /billing/admissions/:admissionId/concessions -> { status: 201, replayed, concessionId, approvalRequestId }. 404 no admission; 409 concession_not_allowed { reason, maxPaise },
 * concession_pending { approvalRequestId }; 422 validation_failed (a reason that is not active, a note the reason needs).
 */
export async function proposeConcession({ prisma, ctx, idem, approvals, admissionId, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const adm = await lockAdmission(tx, admissionId);
      if (!adm) throw problems.notFound();
      const pending = await repo.pendingOf(tx, adm.id);
      if (pending) throw new HttpProblem(409, PROBLEM.CONCESSION_PENDING, "A concession for this admission already waits for approval", { approvalRequestId: pending.approvalRequestId });
      const reason = await repo.reasonByCode(tx, body.reasonCode);
      const bad = reasonProblem(reason, body.note);
      if (bad) throw bad;
      const { reason: refusal, facts } = await refusalOf(tx, adm.id, body.amountPaise);
      if (refusal) throw refusalProblem(refusal, facts);
      let id;
      try {
        id = await repo.insertConcession(tx, { admissionId: adm.id, encounterId: adm.encounterId, patientId: adm.patientId, amountPaise: body.amountPaise, reasonCode: body.reasonCode, note: body.note });
      } catch (e) {
        if (uniqueViolationFields(e)?.includes("admission_id")) throw new HttpProblem(409, PROBLEM.CONCESSION_PENDING, "A concession for this admission already waits for approval", { approvalRequestId: null });
        throw e;
      }
      await approvals.requestApproval(tx, {
        kind: CONCESSION_KIND,
        subjectId: id,
        summary: `Concession of \u20B9${formatPaise(body.amountPaise)} on the bill of ${adm.admissionNo} (${reason.name})`.slice(0, 200),
      });
      return { status: 201, resourceId: id };
    });
  });
  return { status: out.status, replayed: out.replayed, concessionId: out.resourceId, approvalRequestId: await approvalIdOf(prisma, CONCESSION_KIND, out.resourceId) };
}

/** One concession as the API shows it to `caller`: blockedBy is ABOVE_YOUR_LIMIT while it is PENDING and the caller can approve concessions but not this much. */
export async function viewOf(db, row, { userId, approvedBefore }) {
  let blockedBy = null;
  if (row.status === "PENDING" && userId) {
    const limit = await limitOf(db, userId, "CONCESSION");
    if (limit.canApprove && !limit.unlimited && row.amountPaise + approvedBefore > limit.maxPaise) blockedBy = ABOVE_YOUR_LIMIT;
  }
  const { proposedById, ...rest } = row; // eslint-disable-line no-unused-vars
  return { ...rest, blockedBy };
}

/** GET /billing/admissions/:admissionId/concessions -> ConcessionsAnswer. 404 no admission. */
export async function concessionsOf({ prisma, caller, admissionId }) {
  const facts = await repo.factsOf(prisma, admissionId);
  if (!facts) throw problems.notFound();
  const rows = await repo.listOf(prisma, admissionId);
  const position = concessionPosition(facts);
  const refusal = concessionRefusal({ ...facts, amountPaise: 1 });
  const userId = caller?.userId ?? null;
  const mayPropose = caller?.permissions?.get("billing.concession.propose")?.all === true;
  const concessions = [];
  for (const r of rows) concessions.push(await viewOf(prisma, r, { userId, approvedBefore: facts.approvedConcessionsPaise }));
  const hasPending = rows.some((r) => r.status === "PENDING");
  return {
    admissionId,
    concessions,
    position: {
      known: position.known,
      insured: facts.insurance !== null,
      netChargesPaise: facts.netChargesPaise,
      approvedConcessionsPaise: facts.approvedConcessionsPaise,
      duePaise: position.duePaise,
      payerPaysPaise: position.payerPaysPaise,
      patientPaysPaise: position.patientPaysPaise,
      maxConcessionPaise: maxConcessionPaise(position),
      refusal,
    },
    youCan: { propose: mayPropose && refusal === null && !hasPending, withdrawIds: mayPropose ? rows.filter((r) => r.status === "PENDING" && r.proposedById === userId).map((r) => r.id) : [] },
  };
}

/** POST /billing/concessions/:id/withdraw: the proposer takes back a PENDING concession (through the approvals engine). 404; 403 not the proposer; 409 conflict (stale version), approval_already_decided. */
export async function withdrawConcession({ prisma, approvals, auth, actor, id, body, now, ip, requestId }) {
  const row = await repo.findRow(prisma, id);
  if (!row) throw problems.notFound();
  if (row.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This concession has already been decided", { status: row.status });
  if (row.version !== body.version) throw problems.conflict();
  await approvals.decide({ prisma, auth, actor, id: row.approvalRequestId, action: "withdraw", note: null, expectedPayloadHash: null, now, ip, requestId });
  const after = await repo.findRow(prisma, id);
  return { concession: await viewOf(prisma, after, { userId: actor.userId, approvedBefore: 0 }) };
}

/** The admission's approved and pending concessions as the inpatient bill account shows them (newest first). */
export async function concessionsForAccount(db, admissionId, caller) {
  const rows = (await repo.listOf(db, admissionId)).filter((c) => c.status === "APPROVED" || c.status === "PENDING");
  const approved = await repo.approvedSum(db, admissionId);
  return Promise.all(rows.map((r) => viewOf(db, r, { userId: caller?.userId ?? null, approvedBefore: approved })));
}
