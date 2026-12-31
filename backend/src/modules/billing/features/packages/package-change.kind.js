// The billing.package_change approval kind (slice 27, E3). The proposal is a billing_package_change row; its apply is the only writer of the package master (the
// guards on the master's tables, HIS35, refuse any row an APPROVED change decided in the same transaction does not say). Stale at decision (409 conflict) when the
// package's row version moved after the proposer saw it. Written in this order: the change row APPROVED, then the package, version and inclusions, or the price (a
// new open-ended price ends the open one the day before; a window that would overlap a price is refused: 409 conflict), then the package's row version + 1.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { PACKAGE_CHANGE_KIND, PACKAGE_CHANGE_LOCK } from "./packages.service.js";
import * as repo from "./packages.repo.js";

const conflict = (message) => new HttpProblem(409, PROBLEM.CONFLICT, message);

async function loadChange(db, id) {
  const c = await repo.changeById(db, id);
  if (!c) throw new Error("billing.package_change: no such package change"); // never deleted: a bug
  return c;
}

/** What the approver signs: the immutable facts of the proposal. */
async function payload(db, id) {
  const c = await loadChange(db, id);
  return { op: c.op, packageId: c.packageId, code: c.code, packageVersion: c.packageVersion, body: c.body, reason: c.reason };
}

async function staleOf(db, c) {
  if (c.op === "PACKAGE_CREATE") return (await repo.codeInUse(db, c.code)) ? "PACKAGE_CODE_EXISTS" : null;
  const p = await repo.packageById(db, c.packageId, "9999-12-31");
  if (!p || p.version !== c.packageVersion) return "PACKAGE_CHANGED";
  if (p.status !== "ACTIVE") return "PACKAGE_NOT_ACTIVE";
  return null;
}

/** The detail GET /approvals/:id shows: the change in words and data, and `stale` (PACKAGE_CHANGED, PACKAGE_NOT_ACTIVE, PACKAGE_CODE_EXISTS) while it cannot be approved. */
async function describe(db, request) {
  const c = await loadChange(db, request.subjectId);
  const pkg = c.packageId ? await repo.packageById(db, c.packageId, "9999-12-31") : null;
  let list = null;
  let oldPricePaise = null;
  if (c.op === "PRICE_SET") {
    list = await repo.priceListById(db, c.body.priceListId);
    oldPricePaise = c.packageId ? await repo.priceInForce(db, { packageId: c.packageId, priceListId: c.body.priceListId, on: c.status === "APPROVED" ? new Date(Date.parse(`${c.body.validFrom}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) : c.body.validFrom }) : null;
  }
  let version = null;
  if (c.body.version) {
    const codes = c.body.version.inclusions.filter((i) => i.kind === "SERVICE").map((i) => i.serviceCode);
    const names = new Map((codes.length ? await repo.servicesByCode(db, codes) : []).map((s) => [s.code, s.name]));
    version = { ...c.body.version, inclusions: c.body.version.inclusions.map((i) => (i.kind === "SERVICE" ? { ...i, serviceName: names.get(i.serviceCode) ?? null } : i)) };
  }
  return {
    packageChange: {
      id: c.id,
      op: c.op,
      status: c.status,
      reason: c.reason,
      package: pkg ? { id: pkg.id, code: pkg.code, name: pkg.name, status: pkg.status } : null,
      code: c.code,
      name: c.body.name ?? null,
      description: c.body.description ?? null,
      version,
      price: c.op === "PRICE_SET" ? { priceListId: c.body.priceListId, priceListName: list?.name ?? null, pricePaise: c.body.pricePaise, oldPricePaise, validFrom: c.body.validFrom, validTo: c.body.validTo } : null,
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

async function checkedServices(tx, version) {
  const codes = [...new Set(version.inclusions.filter((i) => i.kind === "SERVICE").map((i) => i.serviceCode))];
  const found = codes.length ? await repo.servicesByCode(tx, codes) : [];
  const byCode = new Map(found.map((s) => [s.code, s]));
  if (codes.some((c) => !byCode.get(c)?.active)) throw conflict("A service of this package is no longer an active service: reject this change so it is proposed again");
  return new Map(found.map((s) => [s.code, s.id]));
}

/** Writes the approved change. Returns { packageId, versionNo? }. */
async function apply(tx, request) {
  const change = await repo.lockChange(tx, request.subjectId);
  if (!change) throw new Error("billing.package_change: no such package change");
  if (change.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This package change has already been decided", { status: change.status });
  let pkg = null;
  if (change.op === "PACKAGE_CREATE") {
    if (await repo.codeInUse(tx, change.code)) throw new HttpProblem(409, PROBLEM.PACKAGE_CODE_EXISTS, "That package code is in use now: reject this change");
  } else {
    pkg = await repo.lockPackage(tx, change.packageId);
    if (!pkg || pkg.version !== change.packageVersion) throw conflict("The package changed after this was proposed: reject it so it is proposed again");
    if (pkg.status !== "ACTIVE") throw new HttpProblem(409, PROBLEM.PACKAGE_NOT_ALLOWED, "That package is not active", { reason: "PACKAGE_NOT_ACTIVE" });
  }
  if ((await repo.setChangeStatus(tx, { id: change.id, status: "APPROVED" })) !== 1) throw new Error("billing.package_change: the locked change did not change");
  const body = change.body;
  if (change.op === "PACKAGE_CREATE") {
    const serviceIds = await checkedServices(tx, body.version);
    const packageId = await repo.insertPackage(tx, { code: change.code, name: body.name, description: body.description ?? null });
    const v = await repo.insertVersion(tx, { packageId, ...body.version, exclusionsNote: body.version.exclusionsNote ?? null, serviceIds });
    return { packageId, versionNo: v.versionNo };
  }
  if (change.op === "VERSION_ADD") {
    const serviceIds = await checkedServices(tx, body.version);
    const [latest] = await tx.$queryRaw`SELECT max(valid_from)::text AS d FROM billing_package_version WHERE package_id = ${pkg.id}::uuid`;
    if (latest.d !== null && body.version.validFrom < latest.d) throw conflict("A version already starts after this one: reject this change so it is proposed again");
    const v = await repo.insertVersion(tx, { packageId: pkg.id, ...body.version, exclusionsNote: body.version.exclusionsNote ?? null, serviceIds });
    await repo.bumpPackage(tx, { id: pkg.id });
    return { packageId: pkg.id, versionNo: v.versionNo };
  }
  if (change.op === "PRICE_SET") {
    const list = await repo.priceListById(tx, body.priceListId);
    if (!list || !list.active) throw conflict("That payer is no longer active: reject this change");
    const clash = await repo.overlappingPrices(tx, { packageId: pkg.id, priceListId: list.id, validFrom: body.validFrom, validTo: body.validTo });
    if (clash.length > 1) throw conflict("Other prices of this package for that payer cover these dates: reject this change so it is proposed again");
    if (clash.length === 1) {
      const [old] = clash;
      // Only an open-ended price that starts before the new one can be ended the day before it, and only for an open-ended new price (no gap left behind).
      if (old.validTo !== null || old.validFrom >= body.validFrom || body.validTo !== null) throw conflict("Another price of this package for that payer covers these dates: reject this change so it is proposed again");
      const d = new Date(`${body.validFrom}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 1);
      if ((await repo.endPrice(tx, { id: old.id, validTo: d.toISOString().slice(0, 10) })) !== 1) throw new Error("billing.package_change: the locked price did not end");
    }
    await repo.insertPrice(tx, { packageId: pkg.id, priceListId: list.id, pricePaise: body.pricePaise, validFrom: body.validFrom, validTo: body.validTo });
    await repo.bumpPackage(tx, { id: pkg.id });
    return { packageId: pkg.id };
  }
  await repo.bumpPackage(tx, { id: pkg.id, deactivate: true });
  return { packageId: pkg.id };
}

async function onDecided(tx, request, { action }) {
  const changed = await repo.setChangeStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" });
  if (changed !== 1) throw new Error("billing.package_change: the decided change was not pending");
}

/** The kind createBillingModule registers. */
export const packageChangeKind = Object.freeze({
  kind: PACKAGE_CHANGE_KIND,
  title: "Package change",
  approvePermission: "billing.package.change.approve",
  readPermission: "billing.package.read",
  lockName: PACKAGE_CHANGE_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
