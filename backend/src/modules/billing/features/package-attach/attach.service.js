// A package on an admission (slice 27, E3, BI7 and BI8): the billing executive proposes attaching a package, or removing the attached one; the billing head approves
// (kind billing.package_attach, one kind, operation ATTACH or REMOVE). At most one package per admission (pending or attached). The server picks the package's version in
// force on the admission date and the payer's price in force that day (no cash fallback, BI6); a request never carries a price. Refused after the gate pass and on an
// ended admission. Attaching or removing changes the admission's net charges, so a live final bill is not current until it is made again (ip_bill_is_current).
//
// Lock order (propose and apply): the Idempotency-Key, the admission FOR UPDATE, its encounter FOR UPDATE, the proposal row, the package row.
import { hospitalDate } from "@his/shared/dates";
import { INCLUSION_KIND_LABELS, PACKAGE_ATTACH_REFUSAL_TEXT, attachRefusal, limitUsage } from "@his/shared/package-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { approvalIdOf } from "../../internal/proposal.js";
import * as payerRepo from "../../internal/admission-account.js";
import * as repo from "./attach.repo.js";

export const PACKAGE_ATTACH_KIND = "billing.package_attach";
export const PACKAGE_ATTACH_SCOPE = "billing.package_attach_propose";
export const PACKAGE_REMOVE_SCOPE = "billing.package_remove_propose";
export const PACKAGE_ATTACH_LOCK = "billing.package_attach";
const LOCK_TIMEOUT = "3s";
const CATEGORY_WORDS = { CONSULTATION: "Consultations", INVESTIGATION: "Investigations", PROCEDURE: "Procedures", ACCOMMODATION: "Accommodation", OTHER: "Other services" };

export const refusalProblem = (reason) => new HttpProblem(409, PROBLEM.PACKAGE_NOT_ALLOWED, PACKAGE_ATTACH_REFUSAL_TEXT[reason], { reason });

/** The limits used so far of an active package: one LimitUsed per inclusion, from ip_package_coverage (never recomputed here), and the covered amount. */
export async function limitsOf(db, admissionId, active) {
  const [inclusions, coverage] = await Promise.all([repo.inclusionsOf(db, active.packageVersionId), repo.coverageOf(db, admissionId)]);
  const limits = inclusions.map((i) => {
    const used = coverage.filter((c) => c.inclusionId === i.id).reduce((s, c) => s + c.usedUnits, 0);
    const label = i.kind === "SERVICE" ? (i.serviceName ?? "Service") : i.kind === "CATEGORY" ? (CATEGORY_WORDS[i.category] ?? i.category) : INCLUSION_KIND_LABELS[i.kind];
    return { inclusionId: i.id, kind: i.kind, label, ...limitUsage(i.kind, used, i.limit) };
  });
  return { limits, coveredPaise: coverage.reduce((s, c) => s + c.coversPaise, 0) };
}

/** The AdmissionPackage view of the admission's active package with limits used, or null. */
export async function admissionPackageView(db, admissionId) {
  const active = await repo.activeOf(db, admissionId);
  if (!active) return null;
  const { limits, coveredPaise } = await limitsOf(db, admissionId, active);
  return {
    admissionPackageId: active.admissionPackageId,
    status: active.status,
    package: { id: active.packageId, code: active.packageCode, name: active.packageName },
    packageVersionId: active.packageVersionId,
    versionNo: active.versionNo,
    priceListId: active.priceListId,
    priceListName: active.priceListName,
    pricePaise: active.pricePaise,
    attachedAt: active.attachedAt,
    bedDays: active.bedDays,
    bedClass: active.bedClass,
    limits,
    coveredPaise,
    reason: active.reason,
  };
}

/** The pending proposal in the contract's shape (PendingPackageProposal), or null. */
export async function pendingProposalView(db, admissionId) {
  const p = await repo.pendingOf(db, admissionId);
  if (!p) return null;
  const { id, ...rest } = p; // eslint-disable-line no-unused-vars
  return rest;
}

/** GET /billing/admissions/:admissionId/package -> { package, pending }. 404 when there is no such admission. */
export async function getAdmissionPackage({ prisma, admissionId }) {
  if (!(await repo.stayFacts(prisma, admissionId))) throw problems.notFound();
  const [pkg, pending] = await Promise.all([admissionPackageView(prisma, admissionId), pendingProposalView(prisma, admissionId)]);
  return { package: pkg, pending };
}

async function guardedAdmission(tx, admissionId, operation) {
  const adm = await payerRepo.lockAdmission(tx, admissionId);
  if (!adm) throw problems.notFound();
  const pending = await repo.pendingOf(tx, adm.id);
  if (pending) throw new HttpProblem(409, PROBLEM.PACKAGE_PENDING, "A package change for this admission already waits for the billing head", { approvalRequestId: pending.approvalRequestId });
  const facts = await repo.stayFacts(tx, adm.id);
  const live = await repo.liveRowOf(tx, adm.id);
  return { adm, facts, live, operation };
}

/**
 * POST .../package and .../package/remove -> { status: 201, replayed, changeId, approvalRequestId }. 404 no such admission or package; 409 package_pending { approvalRequestId },
 * package_not_allowed { reason }, package_not_priced.
 */
export async function proposeAttach({ prisma, ctx, idem, approvals, admissionId, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const { adm, facts, live } = await guardedAdmission(tx, admissionId, "ATTACH");
      const pkg = await repo.packageHead(tx, body.packageId);
      if (!pkg) throw problems.notFound();
      const stayEnded = facts.status === "ENDED" || facts.status === "CANCELLED";
      const priced = await repo.versionAndPrice(tx, { packageId: pkg.id, priceListId: adm.priceListId, on: facts.admittedOn });
      const refusal = attachRefusal({ operation: "ATTACH", stayEnded, gatePassIssued: facts.gatePass === true, hasPendingOrActive: live !== null, packageActive: pkg.status === "ACTIVE", versionInForce: priced.versionId !== null });
      if (refusal) throw refusalProblem(refusal);
      if (priced.pricePaise === null) throw new HttpProblem(409, PROBLEM.PACKAGE_NOT_PRICED, "This payer has no price for that package on the admission date: ask for a package price first");
      const rowId = await repo.insertAdmissionPackage(tx, {
        admissionId: adm.id,
        patientId: adm.patientId,
        packageId: pkg.id,
        packageVersionId: priced.versionId,
        priceListId: adm.priceListId,
        pricePaise: priced.pricePaise,
        reason: body.reason,
      });
      const id = await repo.insertChange(tx, { admissionId: adm.id, patientId: adm.patientId, operation: "ATTACH", admissionPackageId: rowId, reason: body.reason });
      await approvals.requestApproval(tx, { kind: PACKAGE_ATTACH_KIND, subjectId: id, summary: `Attach package ${pkg.code} to ${adm.admissionNo}`.slice(0, 200) });
      return { status: 201, resourceId: id };
    });
  });
  return { status: out.status, replayed: out.replayed, changeId: out.resourceId, approvalRequestId: await approvalIdOf(prisma, PACKAGE_ATTACH_KIND, out.resourceId) };
}

export async function proposeRemove({ prisma, ctx, idem, approvals, admissionId, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const { adm, facts, live } = await guardedAdmission(tx, admissionId, "REMOVE");
      const stayEnded = facts.status === "ENDED" || facts.status === "CANCELLED";
      const refusal = attachRefusal({ operation: "REMOVE", stayEnded, gatePassIssued: facts.gatePass === true, hasPendingOrActive: live !== null && live.status === "ACTIVE" });
      if (refusal) throw refusalProblem(refusal);
      const pkg = await repo.packageHead(tx, live.packageId);
      const id = await repo.insertChange(tx, { admissionId: adm.id, patientId: adm.patientId, operation: "REMOVE", admissionPackageId: live.id, reason: body.reason });
      await approvals.requestApproval(tx, { kind: PACKAGE_ATTACH_KIND, subjectId: id, summary: `Remove package ${pkg.code} from ${adm.admissionNo}`.slice(0, 200) });
      return { status: 201, resourceId: id };
    });
  });
  return { status: out.status, replayed: out.replayed, changeId: out.resourceId, approvalRequestId: await approvalIdOf(prisma, PACKAGE_ATTACH_KIND, out.resourceId) };
}

export { hospitalDate };
export { activeOf, coverageOf, liveRowOf } from "./attach.repo.js";
