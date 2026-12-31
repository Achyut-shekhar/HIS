// The billing.approval_limit_change approval kind (slice 28, E2, BL6): the billing head proposes a new limit for one role and scope (a billing_limit_change row, PENDING), the medical
// superintendent approves it (a second person: the database refuses maker = checker; a re-authentication within 5 minutes). apply ends the role's current limit row the day before and
// starts the new one dated from today; stale when another limit row for the role and scope was written after the proposal (409; the approver rejects it).
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { LIMIT_CHANGE_KIND, LIMIT_CHANGE_LOCK } from "./limits.service.js";
import * as repo from "./limits.repo.js";

async function loadChange(db, id) {
  const c = await repo.changeById(db, id);
  if (!c) throw new Error("billing.approval_limit_change: no such change"); // never deleted: a bug
  return c;
}

async function isStale(db, c) {
  const cur = await repo.currentOf(db, c.roleCode, c.scope);
  return cur !== null && cur.createdAt.getTime() > c.createdAt.getTime();
}

async function payload(db, id) {
  const c = await loadChange(db, id);
  return { roleCode: c.roleCode, scope: c.scope, maxPaise: c.maxPaise, reason: c.reason };
}

async function describe(db, request) {
  const c = await loadChange(db, request.subjectId);
  const role = await repo.roleByCode(db, c.roleCode);
  const cur = await repo.currentOf(db, c.roleCode, c.scope);
  return {
    limitChange: {
      id: c.id,
      status: c.status,
      role: { code: c.roleCode, name: role?.name ?? c.roleCode },
      roleCode: c.roleCode, // flat as well: what the Review reads (BL-M2)
      roleName: role?.name ?? c.roleCode,
      scope: c.scope,
      currentExists: cur !== null,
      currentMaxPaise: cur?.maxPaise ?? null,
      proposedMaxPaise: c.maxPaise,
      reason: c.reason,
    },
    stale: request.status === "PENDING" && (await isStale(db, c)) ? "limit_changed" : null,
  };
}

async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) out.set(r.id, { blockedBy: r.status === "PENDING" && (await isStale(db, await loadChange(db, r.subjectId))) ? "limit_changed" : null });
  return out;
}

/** Applies the change: the change row APPROVED, the current limit row ended (the day before today), the new one started today. Returns { roleCode, scope, maxPaise }. */
async function apply(tx, request) {
  const c = await repo.lockChange(tx, request.subjectId);
  if (!c) throw new Error("billing.approval_limit_change: no such change");
  if (c.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This change has already been decided", { status: c.status });
  const row = await loadChange(tx, request.subjectId);
  const current = await repo.lockCurrent(tx, row.roleCode, row.scope);
  if (current !== null && current.createdAt.getTime() > row.createdAt.getTime()) {
    throw new HttpProblem(409, PROBLEM.CONFLICT, "This limit was changed after the proposal: reject it and propose again", { reason: "LIMIT_CHANGED" });
  }
  if ((await repo.setChangeStatus(tx, { id: row.id, status: "APPROVED" })) !== 1) throw new Error("billing.approval_limit_change: the locked change did not change");
  if (current !== null && (await repo.endLimit(tx, current.id)) !== 1) throw new Error("billing.approval_limit_change: the current limit did not end");
  await repo.startLimit(tx, { roleCode: row.roleCode, scope: row.scope, maxPaise: row.maxPaise, changeId: row.id });
  return { roleCode: row.roleCode, scope: row.scope, maxPaise: row.maxPaise };
}

async function onDecided(tx, request, { action }) {
  await repo.lockChange(tx, request.subjectId);
  if ((await repo.setChangeStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" })) !== 1) throw new Error("billing.approval_limit_change: the decided change was not pending");
}

export const limitChangeKind = Object.freeze({
  kind: LIMIT_CHANGE_KIND,
  title: "Approval limit change",
  approvePermission: "billing.approval_limit.change.approve",
  readPermission: "billing.approval_limit.read",
  lockName: LIMIT_CHANGE_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
