// Changing the payer of an admission (slice 27, E2, BI2 and BI3): a billing executive proposes, the billing head approves (kind billing.payer_change). Allowed only
// while the admission is not ended and nothing was charged: no charge, no charge exception and no bill for its encounter, checked when it is proposed and again at the
// decision (and by the database, HIS35, with the encounter locked FOR UPDATE so a charge posted at the same moment is either seen or waits). Prices already posted are
// never repriced; an estimate made before the change stays on the old list (the desk makes a new one).
//
// Lock order (propose and apply): the Idempotency-Key, the admission FOR UPDATE, its encounter FOR UPDATE, then the proposal row.
import { PAYER_CHANGE_REFUSAL_TEXT, payerChangeRefusal } from "@his/shared/package-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { payerChangeBlockers } from "../../internal/insurance-hooks.js";
import { approvalIdOf } from "../../internal/proposal.js";
import * as repo from "./payer-change.repo.js";

export const PAYER_CHANGE_KIND = "billing.payer_change";
export const PAYER_CHANGE_SCOPE = "billing.payer_change_propose";
export const PAYER_CHANGE_LOCK = "billing.payer_change";
const LOCK_TIMEOUT = "3s";

/** The refusal code (one of PAYER_CHANGE_REFUSALS) for the locked admission and the payer asked for, or null. */
export async function refusalFor(tx, adm, target) {
  const facts = await repo.accountFacts(tx, { encounterId: adm.encounterId, admissionId: adm.id });
  // The database allows a started, allotted or in-ward admission; the shared rule names them one status.
  const status = ["STARTED", "ALLOTTED", "IN_WARD"].includes(adm.status) ? "IN_WARD" : adm.status;
  const own = payerChangeRefusal({ status, ...facts, samePayer: target !== null && target.id === adm.priceListId, payerActive: target !== null && target.active === true });
  if (own) return own;
  const extra = await payerChangeBlockers(tx, { admissionId: adm.id });
  return extra[0] ?? null;
}

export const refusalProblem = (reason) => new HttpProblem(409, PROBLEM.PAYER_CHANGE_NOT_ALLOWED, PAYER_CHANGE_REFUSAL_TEXT[reason], { reason });

/** What the new payer means for the admission row: the kind, and the panel reference (kept from a panel, else the panel's code; none for cash). */
export function newPayerOf(adm, target) {
  if (target.payerType === "CASH") return { payerKind: "CASH", panelReference: null };
  return { payerKind: "PANEL", panelReference: adm.panelReference ?? target.code };
}

const summaryOf = (adm, target) => `Change the payer of ${adm.admissionNo} from ${adm.priceListName} to ${target.name}`.slice(0, 200);

/**
 * POST /billing/admissions/:admissionId/payer-change -> { status: 201, replayed, changeId, approvalRequestId }. 404 no such admission (or payer);
 * 409 payer_change_not_allowed { reason }, 409 payer_change_pending { approvalRequestId }.
 */
export async function proposePayerChange({ prisma, ctx, idem, approvals, admissionId, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const adm = await repo.lockAdmission(tx, admissionId);
      if (!adm) throw problems.notFound();
      const pending = await repo.pendingChange(tx, adm.id);
      if (pending) throw new HttpProblem(409, PROBLEM.PAYER_CHANGE_PENDING, "A payer change for this admission already waits for the billing head", { approvalRequestId: pending.approvalRequestId });
      const target = await repo.priceList(tx, body.priceListId);
      if (!target) throw problems.validation([{ field: "priceListId", message: "Choose the payer" }]);
      const refusal = await refusalFor(tx, adm, target);
      if (refusal) throw refusalProblem(refusal);
      const id = await repo.insertChange(tx, { admissionId: adm.id, patientId: adm.patientId, fromPriceListId: adm.priceListId, toPriceListId: target.id, reason: body.reason });
      await approvals.requestApproval(tx, { kind: PAYER_CHANGE_KIND, subjectId: id, summary: summaryOf(adm, target) });
      return { status: 201, resourceId: id };
    });
  });
  return { status: out.status, replayed: out.replayed, changeId: out.resourceId, approvalRequestId: await approvalIdOf(prisma, PAYER_CHANGE_KIND, out.resourceId) };
}

export { problems };
export const pendingPayerChange = (db, admissionId) => repo.pendingChange(db, admissionId);
