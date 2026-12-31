// The billing.package_attach approval kind (slice 27, E3). The proposal is an ip_package_change row (ATTACH of a PENDING ip_admission_package, REMOVE of an ACTIVE one).
// apply runs in the approving transaction after the request is APPROVED: it locks the admission and its encounter FOR UPDATE, then the proposal and the package row, and
// re-checks that the admission has not ended and has no gate pass, and (attach) that the package is still active and priced for the payer on the admission date: 409
// package_not_allowed / package_not_priced, and the decision rolls back (the request stays PENDING: the approver rejects it). Then the proposal is APPROVED and the row
// goes PENDING to ACTIVE (attach) or ACTIVE to REMOVED (remove); their guards demand exactly this decision (HIS35). A rejection or a withdrawal marks the proposal, and an
// attach row REJECTED. The net charges move with the package, so a live final bill is no longer current (ip_bill_is_current).
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import * as payerRepo from "../../internal/admission-account.js";
import * as repo from "./attach.repo.js";
import { PACKAGE_ATTACH_KIND, PACKAGE_ATTACH_LOCK, refusalProblem } from "./attach.service.js";
import { attachRefusal } from "@his/shared/package-rules";

async function loadChange(db, id) {
  const c = await repo.changeById(db, id);
  if (!c) throw new Error("billing.package_attach: no such package proposal"); // never deleted: a bug
  return c;
}

/** What the approver signs: the immutable facts of the proposal. */
async function payload(db, id) {
  const c = await loadChange(db, id);
  return { admissionId: c.admissionId, operation: c.operation, admissionPackageId: c.admissionPackageId, packageId: c.packageId, packageVersionId: c.packageVersionId, priceListId: c.priceListId, pricePaise: c.pricePaise, reason: c.reason };
}

/** Why the proposal cannot be approved now (a PACKAGE_ATTACH_REFUSALS code, or PACKAGE_NOT_PRICED, PAYER_CHANGED), or null. */
async function staleOf(db, c) {
  const facts = await repo.stayFacts(db, c.admissionId);
  const stayEnded = facts.status === "ENDED" || facts.status === "CANCELLED";
  const live = await repo.liveRowOf(db, c.admissionId);
  if (c.operation === "REMOVE") return attachRefusal({ operation: "REMOVE", stayEnded, gatePassIssued: facts.gatePass === true, hasPendingOrActive: live !== null && live.status === "ACTIVE" });
  const pkg = await repo.packageHead(db, c.packageId);
  const head = await payerRepo.admissionHead(db, c.admissionId);
  if (head.priceListId !== c.priceListId) return "PAYER_CHANGED";
  const priced = await repo.versionAndPrice(db, { packageId: c.packageId, priceListId: c.priceListId, on: facts.admittedOn });
  if (priced.pricePaise === null || priced.versionId !== c.packageVersionId || priced.pricePaise !== c.pricePaise) return "PACKAGE_NOT_PRICED";
  return attachRefusal({ operation: "ATTACH", stayEnded, gatePassIssued: facts.gatePass === true, hasPendingOrActive: false, packageActive: pkg.status === "ACTIVE", versionInForce: true });
}

/** The detail GET /approvals/:id shows. `stale` is the reason apply would refuse now, or null. */
async function describe(db, request) {
  const c = await loadChange(db, request.subjectId);
  const adm = await payerRepo.admissionHead(db, c.admissionId);
  const v = await repo.versionContent(db, c.packageVersionId);
  return {
    packageProposal: {
      id: c.id,
      operation: c.operation,
      status: c.status,
      reason: c.reason,
      admission: { id: adm.id, ipNo: adm.admissionNo, status: adm.status, patient: adm.patient, payer: { id: adm.priceListId, name: adm.priceListName, payerType: adm.payerType } },
      package: { id: c.packageId, code: c.packageCode, name: c.packageName },
      versionNo: c.versionNo,
      version: v,
      priceList: { id: c.priceListId, name: c.priceListName },
      pricePaise: c.pricePaise,
    },
    stale: request.status === "PENDING" ? await staleOf(db, c) : null,
  };
}

async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const c = r.status === "PENDING" ? await repo.changeById(db, r.subjectId) : null;
    out.set(r.id, { blockedBy: c && (await staleOf(db, c)) ? "package_changed" : null });
  }
  return out;
}

async function apply(tx, request) {
  const admissionId = await repo.admissionOfChange(tx, request.subjectId);
  if (!admissionId) throw new Error("billing.package_attach: no such package proposal");
  const adm = await payerRepo.lockAdmission(tx, admissionId); // the admission, then its encounter, before the rows
  const locked = await repo.lockChange(tx, request.subjectId);
  if (!adm || !locked) throw new Error("billing.package_attach: no such package proposal");
  const { change, row } = locked;
  if (change.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This package proposal has already been decided", { status: change.status });
  const c = await loadChange(tx, request.subjectId);
  const stale = await staleOf(tx, c);
  if (stale === "PACKAGE_NOT_PRICED" || stale === "PAYER_CHANGED") throw new HttpProblem(409, PROBLEM.PACKAGE_NOT_PRICED, "The package, its version or its price changed for this payer: reject this proposal and propose it again");
  if (stale) throw refusalProblem(stale);
  if ((await repo.setChangeStatus(tx, { id: change.id, status: "APPROVED" })) !== 1) throw new Error("billing.package_attach: the locked proposal did not change");
  const moved = change.operation === "ATTACH" ? await repo.setRowStatus(tx, { id: row.id, from: "PENDING", to: "ACTIVE" }) : await repo.setRowStatus(tx, { id: row.id, from: "ACTIVE", to: "REMOVED" });
  if (moved !== 1) throw new Error("billing.package_attach: the locked package row did not change");
  return { admissionId: adm.id, operation: change.operation, admissionPackageId: row.id };
}

/** A rejection or a withdrawal: the proposal follows the request, and an attach row is REJECTED (the guards check they agree). */
async function onDecided(tx, request, { action }) {
  const admissionId = await repo.admissionOfChange(tx, request.subjectId);
  await payerRepo.lockAdmission(tx, admissionId);
  const locked = await repo.lockChange(tx, request.subjectId);
  const changed = await repo.setChangeStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" });
  if (changed !== 1) throw new Error("billing.package_attach: the decided proposal was not pending");
  if (locked.change.operation === "ATTACH" && (await repo.setRowStatus(tx, { id: locked.row.id, from: "PENDING", to: "REJECTED" })) !== 1) throw new Error("billing.package_attach: the pending package row did not change");
}

/** The kind createBillingModule registers. */
export const packageAttachKind = Object.freeze({
  kind: PACKAGE_ATTACH_KIND,
  title: "Package on an admission",
  approvePermission: "billing.package.attach.approve",
  readPermission: "billing.package.read",
  lockName: PACKAGE_ATTACH_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
