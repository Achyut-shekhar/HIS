// The seam between the payer of an admission and the insurance case (slice 27, E2 and E4). The payer change (billing.payer_change) calls this inside its approving
// transaction, after the admission's and its encounter's price list were changed, with the admission and its encounter still locked FOR UPDATE.
//
// A case with any step recorded (the eligibility is a step) is never moved or cancelled by a payer change: the change is refused first (`payerChangeBlockers`,
// INSURANCE_CASE_STARTED). Cost: a wrong payer found after the eligibility check cannot be corrected by a payer change; the stay carries on with its payer.
import { opensInsuranceCase } from "@his/shared/insurance-rules";
import { insuranceBlock } from "../features/insurance/case-view.js";
import * as repo from "../features/insurance/insurance.repo.js";

/**
 * Called by the payer change's apply. `change` = { admissionId, patientId, encounterId, fromPriceListId, fromPayerType, toPriceListId, toPayerType }.
 * Runs in the approver's transaction: throw to refuse (the decision rolls back).
 */
export async function onPayerChanged(tx, change) {
  const live = await repo.liveCaseOfAdmission(tx, change.admissionId);
  if (live && (await repo.hasEvents(tx, live.id))) throw new Error("billing.payer_change: a case with steps must have blocked the change"); // the blockers ran first: a bug
  if (opensInsuranceCase(change.toPayerType)) {
    if (live) await repo.setCasePayer(tx, { id: live.id, priceListId: change.toPriceListId });
    else await repo.insertCase(tx, { admissionId: change.admissionId, patientId: change.patientId, priceListId: change.toPriceListId });
  } else if (live) {
    await repo.insertEvent(tx, { caseId: live.id, kind: "CANCELLED", occurredAt: new Date().toISOString() });
  }
}

/** Extra reasons the payer change must be refused: a case that has recorded a step. Called at proposal and at decision, with the admission locked. */
export async function payerChangeBlockers(db, { admissionId }) {
  const live = await repo.liveCaseOfAdmission(db, admissionId);
  return live && (await repo.hasEvents(db, live.id)) ? ["INSURANCE_CASE_STARTED"] : [];
}

/** The insurance case block of an admission's bill account (account.insurance), or null when the admission has no case. Read-only. */
export function insuranceBlockOf(db, { admissionId }) {
  return insuranceBlock(db, { admissionId, now: new Date() });
}
