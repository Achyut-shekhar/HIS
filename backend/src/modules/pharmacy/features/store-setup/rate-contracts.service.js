// Rate contracts (slice 29, E3): the approved vendor's contracted rate for an item. The purchase officer proposes a new contract or the end of one; the materials manager or the
// medical superintendent approves (kind pharmacy.rate_contract). Purchase orders take their pack size and rate only from here (never from a request).
import { formatPaise } from "@his/shared/money";
import { PROBLEM } from "@his/shared/problems";
import { rateContractStatus } from "@his/shared/stores-rules";
import { hospitalDate } from "@his/shared/dates";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { LIST_LIMIT } from "./limits-constants.js";
import * as repo from "./rate-contracts.repo.js";
import * as stores from "./stores.repo.js";

export const RATE_CONTRACT_KIND = repo.KIND;
export const RATE_CONTRACT_SCOPE = "pharmacy.rate_contract_propose";
export const RATE_CONTRACT_LOCK = "pharmacy.rate_contract";
const LOCK_TIMEOUT = "3s";

const safe = (s) => s.slice(0, 200);
const rupees = (paise) => `\u20B9${formatPaise(paise)}`;

/** GET /pharmacy/rate-contracts?itemId=&vendorId=&status= -> RateContractsAnswer. */
export async function listRateContracts({ prisma, caller, query, now }) {
  const today = hospitalDate(now());
  const [rows, pending] = await Promise.all([repo.contracts(prisma, { itemId: query.itemId ?? null, vendorId: query.vendorId ?? null, limit: LIST_LIMIT }), repo.pendingChanges(prisma)]);
  const contracts = rows.map((c) => ({ ...c, status: rateContractStatus(c, today) })).filter((c) => query.status === undefined || c.status === query.status);
  return { contracts, pending, youCan: { propose: caller?.permissions?.get("pharmacy.rate_contract.propose")?.all === true } };
}

const pendingProblem = (pending) =>
  new HttpProblem(409, PROBLEM.CONFLICT, "A change for this contract already waits for approval", { approvalRequestId: pending.approvalRequestId });

async function ask({ tx, approvals, id, summary }) {
  await approvals.requestApproval(tx, { kind: RATE_CONTRACT_KIND, subjectId: id, summary: safe(summary) });
}

async function approvalIdOf(db, subjectId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM approval_request WHERE kind = ${RATE_CONTRACT_KIND} AND subject_id = ${subjectId}::uuid`;
  return r?.id ?? null;
}

/**
 * POST /pharmacy/rate-contracts: propose a new contract. 404 vendor or item; 422 vendor_inactive, item_inactive; 409 conflict (an overlapping contract, or a proposal for this
 * vendor and item already waits). Returns { status: 201, replayed, approvalRequestId }.
 */
export async function proposeContract({ prisma, ctx, idem, approvals, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      await lockByName(tx, RATE_CONTRACT_LOCK); // one proposal at a time: the pending and overlap checks below see each other's rows
      const [vendor, item] = await Promise.all([stores.vendorById(tx, body.vendorId), stores.itemById(tx, body.itemId)]);
      if (!vendor || !item) throw problems.notFound();
      if (!vendor.active) throw new HttpProblem(422, PROBLEM.VENDOR_INACTIVE, "This vendor is inactive: contracts are made with active vendors");
      if (!item.active) throw new HttpProblem(422, PROBLEM.ITEM_INACTIVE, "This item is inactive: contracts are made for active items");
      const pending = await repo.pendingFor(tx, { op: "CREATE", vendorId: vendor.id, itemId: item.id });
      if (pending) throw pendingProblem(pending);
      if (await repo.overlapping(tx, { vendorId: vendor.id, itemId: item.id, from: body.validFrom, to: body.validTo })) {
        throw new HttpProblem(409, PROBLEM.CONFLICT, "This vendor already has a contract for this item on some of these days: end it first");
      }
      const id = await repo.insertChange(tx, { op: "CREATE", vendorId: vendor.id, itemId: item.id, packSize: body.packSize, ratePackPaise: body.ratePackPaise, validFrom: body.validFrom, validTo: body.validTo, note: body.note });
      await ask({ tx, approvals, id, summary: `Contract: ${item.name}, ${vendor.name}, ${rupees(body.ratePackPaise)} for ${body.packSize}, from ${body.validFrom}` });
      return { status: 201, resourceId: id };
    });
  });
  return { status: out.status, replayed: out.replayed, approvalRequestId: await approvalIdOf(prisma, out.resourceId) };
}

/**
 * POST /pharmacy/rate-contracts/:id/end: propose that the contract's last valid day is `validTo`. 404 unknown contract; 409 conflict (a change for it waits; the day is not before the contract's
 * own end), 422 validation (before it starts).
 */
export async function proposeEnd({ prisma, ctx, idem, approvals, contractId, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      await lockByName(tx, RATE_CONTRACT_LOCK); // one proposal at a time: the pending and overlap checks below see each other's rows
      const contract = await repo.lockContract(tx, contractId);
      if (!contract) throw problems.notFound();
      if (body.validTo < contract.validFrom) throw problems.validation([{ field: "validTo", message: "The contract cannot end before it starts" }]);
      if (contract.validTo !== null && body.validTo >= contract.validTo) {
        throw new HttpProblem(409, PROBLEM.CONFLICT, "This contract already ends on or before that day");
      }
      const pending = await repo.pendingFor(tx, { op: "END", vendorId: contract.vendorId, itemId: contract.itemId, contractId: contract.id });
      if (pending) throw pendingProblem(pending);
      const full = await repo.contractById(tx, contract.id);
      const id = await repo.insertChange(tx, { op: "END", contractId: contract.id, vendorId: contract.vendorId, itemId: contract.itemId, validTo: body.validTo, note: body.note });
      await ask({ tx, approvals, id, summary: `End contract: ${full.item.name}, ${full.vendor.name}, last day ${body.validTo}` });
      return { status: 201, resourceId: id };
    });
  });
  return { status: out.status, replayed: out.replayed, approvalRequestId: await approvalIdOf(prisma, out.resourceId) };
}

