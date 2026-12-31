// The billing.payer_change approval kind (slice 27, E2). The proposal is an ip_payer_change row (PENDING); the billing head approves or rejects it in Approvals
// (a second person: the database refuses maker = checker, and approving needs a re-authentication within 5 minutes).
//
// apply runs in the approving transaction after the request is APPROVED: it locks the admission and its encounter FOR UPDATE, re-checks that no charge, charge
// exception or bill exists and that the payer is still active (409 payer_change_not_allowed { reason: CHARGES_POSTED, ... }: the decision rolls back and the request
// stays PENDING, so the approver rejects it), marks the change APPROVED, writes the new payer on the admission and on its encounter in this one transaction (their
// guards demand exactly this approved change, HIS35), and tells the insurance case through internal/insurance-hooks.js. A rejection or a withdrawal moves the row only.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { onPayerChanged } from "../../internal/insurance-hooks.js";
import * as repo from "./payer-change.repo.js";
import { PAYER_CHANGE_KIND, PAYER_CHANGE_LOCK, newPayerOf, refusalFor, refusalProblem } from "./payer-change.service.js";

async function loadChange(db, id) {
  const c = await repo.changeById(db, id);
  if (!c) throw new Error("billing.payer_change: no such payer change"); // never deleted: a bug
  return c;
}

/** What the approver signs: the immutable facts of the proposal. */
async function payload(db, id) {
  const c = await loadChange(db, id);
  return { admissionId: c.admissionId, fromPriceListId: c.fromPriceListId, toPriceListId: c.toPriceListId, reason: c.reason };
}

/** The detail GET /approvals/:id shows. `stale` is the refusal code (PAYER_CHANGE_REFUSALS) apply would raise now, or null. */
async function describe(db, request) {
  const c = await loadChange(db, request.subjectId);
  const adm = await repo.admissionHead(db, c.admissionId);
  let stale = null;
  if (request.status === "PENDING") {
    const target = await repo.priceList(db, c.toPriceListId);
    const current = { ...adm, id: adm.id, encounterId: adm.encounterId };
    stale = adm.priceListId !== c.fromPriceListId ? "SAME_PAYER" : await refusalFor(db, current, target);
  }
  return {
    payerChange: {
      id: c.id,
      status: c.status,
      reason: c.reason,
      admission: { id: adm.id, ipNo: adm.admissionNo, status: adm.status, patient: adm.patient },
      from: { id: c.fromPriceListId, name: c.fromName, payerType: c.fromType },
      to: { id: c.toPriceListId, name: c.toName, payerType: c.toType },
    },
    stale,
  };
}

/** For lists: blockedBy "payer_change_stale" once a charge or a bill exists. */
async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const c = await repo.changeById(db, r.subjectId);
    const adm = c ? await repo.admissionHead(db, c.admissionId) : null;
    const target = c ? await repo.priceList(db, c.toPriceListId) : null;
    out.set(r.id, { blockedBy: r.status === "PENDING" && adm && (adm.priceListId !== c.fromPriceListId || (await refusalFor(db, adm, target))) ? "payer_change_stale" : null });
  }
  return out;
}

/** Applies the change. Returns { admissionId, priceListId }. */
async function apply(tx, request) {
  const row = await repo.changeById(tx, request.subjectId);
  if (!row) throw new Error("billing.payer_change: no such payer change");
  const adm = await repo.lockAdmission(tx, row.admissionId); // the admission, then its encounter, before the proposal row
  if (!adm) throw new Error("billing.payer_change: the admission is missing");
  const change = await repo.lockChange(tx, request.subjectId);
  if (change.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This payer change has already been decided", { status: change.status });
  const target = await repo.priceList(tx, change.toPriceListId);
  if (adm.priceListId !== change.fromPriceListId) throw refusalProblem("SAME_PAYER");
  const refusal = await refusalFor(tx, adm, target);
  if (refusal) throw refusalProblem(refusal);
  if ((await repo.setChangeStatus(tx, { id: change.id, status: "APPROVED" })) !== 1) throw new Error("billing.payer_change: the locked change did not change");
  const next = newPayerOf(adm, target);
  await repo.writePayer(tx, { admissionId: adm.id, encounterId: adm.encounterId, priceListId: target.id, ...next });
  await onPayerChanged(tx, {
    admissionId: adm.id,
    patientId: adm.patientId,
    encounterId: adm.encounterId,
    fromPriceListId: adm.priceListId,
    fromPayerType: adm.payerType,
    toPriceListId: target.id,
    toPayerType: target.payerType,
  });
  return { admissionId: adm.id, priceListId: target.id };
}

/** A rejection or a withdrawal: the change follows the request (the guard checks they agree). */
async function onDecided(tx, request, { action }) {
  const changed = await repo.setChangeStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" });
  if (changed !== 1) throw new Error("billing.payer_change: the decided change was not pending");
}

/** The kind createBillingModule registers. */
export const payerChangeKind = Object.freeze({
  kind: PAYER_CHANGE_KIND,
  title: "Change of payer",
  approvePermission: "billing.payer.change.approve",
  readPermission: "billing.payer.read",
  lockName: PAYER_CHANGE_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
