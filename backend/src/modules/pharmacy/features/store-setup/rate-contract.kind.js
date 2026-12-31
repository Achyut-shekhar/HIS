// The pharmacy.rate_contract approval kind (slice 29, E3): the purchase officer proposes a new contract or the end of one, the materials manager or the medical superintendent
// approves it (a second person: the database refuses maker = checker). Stale (refused at the decision): the vendor or the item was deactivated, or an overlapping contract was approved
// meanwhile (409 rate_contract_changed: the approver rejects it and the officer proposes again).
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { RATE_CONTRACT_KIND, RATE_CONTRACT_LOCK } from "./rate-contracts.service.js";
import * as repo from "./rate-contracts.repo.js";
import * as stores from "./stores.repo.js";

async function loadChange(db, id) {
  const c = await repo.changeById(db, id);
  if (!c) throw new Error("pharmacy.rate_contract: no such change"); // never deleted: a bug
  return c;
}

/** Why the change cannot be applied now, or null: "rate_contract_changed". */
async function staleOf(db, c) {
  const act = await repo.activeOf(db, { vendorId: c.vendorId, itemId: c.itemId });
  if (!act.vendorActive || !act.itemActive) return PROBLEM.RATE_CONTRACT_CHANGED;
  if (c.op === "CREATE") {
    return (await repo.overlapping(db, { vendorId: c.vendorId, itemId: c.itemId, from: c.validFrom, to: c.validTo })) ? PROBLEM.RATE_CONTRACT_CHANGED : null;
  }
  const cur = await repo.contractById(db, c.contractId);
  if (!cur || c.validTo < cur.validFrom || (cur.validTo !== null && c.validTo >= cur.validTo)) return PROBLEM.RATE_CONTRACT_CHANGED;
  return null;
}

async function payload(db, id) {
  const c = await loadChange(db, id);
  return c.op === "CREATE"
    ? { op: c.op, vendorId: c.vendorId, itemId: c.itemId, packSize: c.packSize, ratePackPaise: c.ratePackPaise, validFrom: c.validFrom, validTo: c.validTo, note: c.note }
    : { op: c.op, contractId: c.contractId, validTo: c.validTo, note: c.note };
}

async function describe(db, request) {
  const c = await loadChange(db, request.subjectId);
  const pending = request.status === "PENDING";
  if (c.op === "CREATE") {
    const [vendor, item] = await Promise.all([stores.vendorById(db, c.vendorId), stores.itemById(db, c.itemId)]);
    const others = await repo.othersOn(db, { itemId: c.itemId, exceptVendorId: c.vendorId });
    return {
      contractChange: {
        id: c.id,
        status: c.status,
        op: c.op,
        vendor: { id: vendor.id, name: vendor.name },
        item: { id: item.id, code: item.code, name: item.name, essential: item.essential },
        packSize: c.packSize,
        ratePackPaise: c.ratePackPaise,
        validFrom: c.validFrom,
        validTo: c.validTo,
        endsOn: null,
        note: c.note,
        otherContracts: others,
      },
      stale: pending ? await staleOf(db, c) : null,
    };
  }
  const cur = await repo.contractById(db, c.contractId);
  return {
    contractChange: {
      id: c.id,
      status: c.status,
      op: c.op,
      vendor: cur.vendor,
      item: cur.item,
      packSize: cur.packSize,
      ratePackPaise: cur.ratePackPaise,
      validFrom: cur.validFrom,
      validTo: cur.validTo,
      endsOn: c.validTo,
      note: c.note,
      otherContracts: [],
    },
    stale: pending ? await staleOf(db, c) : null,
  };
}

async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) out.set(r.id, { blockedBy: r.status === "PENDING" ? await staleOf(db, await loadChange(db, r.subjectId)) : null });
  return out;
}

/** Approves: the change APPROVED, then the contract written or ended (the guard checks both belong together). Returns { op, contractId }. */
async function apply(tx, request) {
  const locked = await repo.lockChange(tx, request.subjectId);
  if (!locked) throw new Error("pharmacy.rate_contract: no such change");
  if (locked.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This change has already been decided", { status: locked.status });
  const c = await loadChange(tx, request.subjectId);
  if (c.op === "END") await repo.lockContract(tx, c.contractId);
  if (await staleOf(tx, c)) {
    throw new HttpProblem(409, PROBLEM.RATE_CONTRACT_CHANGED, "The vendor or item was deactivated, or the contracts changed, since this was proposed: reject it and propose again");
  }
  if ((await repo.setChangeStatus(tx, { id: c.id, status: "APPROVED" })) !== 1) throw new Error("pharmacy.rate_contract: the locked change did not change");
  if (c.op === "CREATE") {
    const contractId = await repo.insertContract(tx, { ...c, changeId: c.id });
    return { op: c.op, contractId };
  }
  await repo.endContract(tx, { id: c.contractId, validTo: c.validTo });
  return { op: c.op, contractId: c.contractId };
}

async function onDecided(tx, request, { action }) {
  await repo.lockChange(tx, request.subjectId);
  if ((await repo.setChangeStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" })) !== 1) throw new Error("pharmacy.rate_contract: the decided change was not pending");
}

export const rateContractKind = Object.freeze({
  kind: RATE_CONTRACT_KIND,
  title: "Rate contract",
  approvePermission: "pharmacy.rate_contract.approve",
  readPermission: "pharmacy.rate_contract.read",
  lockName: RATE_CONTRACT_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
