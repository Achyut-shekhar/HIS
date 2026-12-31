// The pharmacy.approval_limit_change approval kind (slice 29, E10): the materials manager proposes a new purchase or stock adjustment limit for one role from a date (a
// pharmacy_limit_change row, PENDING), the medical superintendent approves it (a second person: the database refuses maker = checker; a re-authentication within 5 minutes).
// apply ends the role's open limit row the day before the new one starts and starts the new one from the later of the change's date and today. Stale when another limit row
// for the role and scope was written after the proposal (409 conflict; the approver rejects it), or the open row starts after the new one would.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { LIMIT_CHANGE_KIND, LIMIT_CHANGE_LOCK } from "./limits.service.js";
import * as repo from "./limits.repo.js";

async function loadChange(db, id) {
  const c = await repo.changeById(db, id);
  if (!c) throw new Error("pharmacy.approval_limit_change: no such change"); // never deleted: a bug
  return c;
}

async function isStale(db, c) {
  const open = await repo.openOf(db, c.roleCode, c.scope);
  if (open === null) return false;
  return open.createdAt.getTime() > c.createdAt.getTime() || open.validFrom > (await repo.startDay(db, c.validFrom));
}

async function payload(db, id) {
  const c = await loadChange(db, id);
  return { roleCode: c.roleCode, scope: c.scope, maxPaise: c.maxPaise, validFrom: c.validFrom, reason: c.reason };
}

async function describe(db, request) {
  const c = await loadChange(db, request.subjectId);
  const role = await repo.roleByCode(db, c.roleCode);
  const open = await repo.openOf(db, c.roleCode, c.scope);
  return {
    limitChange: {
      id: c.id,
      status: c.status,
      role: { code: c.roleCode, name: role?.name ?? c.roleCode },
      roleCode: c.roleCode,
      roleName: role?.name ?? c.roleCode,
      scope: c.scope,
      currentExists: open !== null,
      currentMaxPaise: open?.maxPaise ?? null,
      proposedMaxPaise: c.maxPaise,
      validFrom: c.validFrom,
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

/** Approves: the change APPROVED, the open row ended, the new one started. Returns { roleCode, scope, maxPaise, from }. */
async function apply(tx, request) {
  const locked = await repo.lockChange(tx, request.subjectId);
  if (!locked) throw new Error("pharmacy.approval_limit_change: no such change");
  if (locked.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This change has already been decided", { status: locked.status });
  const row = await loadChange(tx, request.subjectId);
  const open = await repo.lockOpen(tx, row.roleCode, row.scope);
  const day = await repo.startDay(tx, row.validFrom);
  if (open !== null && (open.createdAt.getTime() > row.createdAt.getTime() || open.validFrom > day)) {
    throw new HttpProblem(409, PROBLEM.CONFLICT, "This limit was changed after the proposal: reject it and propose again", { reason: "LIMIT_CHANGED" });
  }
  if ((await repo.setChangeStatus(tx, { id: row.id, status: "APPROVED" })) !== 1) throw new Error("pharmacy.approval_limit_change: the locked change did not change");
  if (open !== null && (await repo.endLimit(tx, { id: open.id, day })) !== 1) throw new Error("pharmacy.approval_limit_change: the open limit did not end");
  await repo.startLimit(tx, { roleCode: row.roleCode, scope: row.scope, maxPaise: row.maxPaise, day, changeId: row.id });
  return { roleCode: row.roleCode, scope: row.scope, maxPaise: row.maxPaise, from: day };
}

async function onDecided(tx, request, { action }) {
  await repo.lockChange(tx, request.subjectId);
  if ((await repo.setChangeStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" })) !== 1) throw new Error("pharmacy.approval_limit_change: the decided change was not pending");
}

export const limitChangeKind = Object.freeze({
  kind: LIMIT_CHANGE_KIND,
  title: "Purchase approval limit change",
  approvePermission: "pharmacy.approval_limit.change.approve",
  readPermission: "pharmacy.approval_limit.read",
  lockName: LIMIT_CHANGE_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
