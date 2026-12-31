// The records.retention_change approval kind (slice 26, E8): the officer proposes a retention rule for a class from a date; the medical superintendent approves with a recent
// re-authentication. The subject is the proposal row. Approving enters the rule (insert-only; the database accepts a rule only as the approved content of its proposal). Past
// closures keep their dates.
import { PROBLEM } from "@his/shared/problems";
import { ruleInForce } from "@his/shared/records-rules";
import { HttpProblem } from "#platform/http/problem.js";
import * as repo from "./retention.repo.js";

export const RETENTION_KIND = "records.retention_change";
export const RETENTION_LOCK = "records.retention";

async function load(db, id) {
  const p = await repo.proposalById(db, id);
  if (!p) throw new Error("records.retention_change: no such proposal"); // proposals are never deleted: a bug
  return p;
}
const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());

async function staleOf(db, p, today) {
  if (await repo.ruleExists(db, p)) return "rule_exists";
  if (p.effectiveFrom < today) return "effective_date_passed";
  return null;
}

async function payload(db, subjectId) {
  const p = await load(db, subjectId);
  return { proposalId: p.id, class: p.class, hold: p.hold, years: p.years, minorUntilAge: p.minorUntilAge, effectiveFrom: p.effectiveFrom, proposedById: p.proposedById, reason: p.reason };
}

/** The detail GET /approvals/:id shows: { class, hold, years, minorUntilAge, effectiveFrom, reason, proposedBy, proposedAt, current: { years, minorUntilAge, hold, effectiveFrom } | null, stale }. */
async function describe(db, request, { today }) {
  const p = await load(db, request.subjectId);
  const rules = await repo.rulesWithApprover(db);
  const cur = ruleInForce(rules, p.class, p.effectiveFrom);
  return {
    class: p.class,
    hold: p.hold,
    years: p.years,
    minorUntilAge: p.minorUntilAge,
    effectiveFrom: p.effectiveFrom,
    reason: p.reason,
    proposedBy: { staffId: p.proposedById, fullName: p.proposedByName },
    proposedAt: iso(p.proposedAt),
    current: cur ? { years: cur.years, minorUntilAge: cur.minorUntilAge, hold: cur.hold, effectiveFrom: cur.effectiveFrom } : null,
    stale: request.status === "PENDING" ? await staleOf(db, p, today) : null,
  };
}

async function annotate(db, requests, { today }) {
  const out = new Map();
  for (const r of requests) out.set(r.id, { blockedBy: await staleOf(db, await load(db, r.subjectId), today) });
  return out;
}

async function apply(tx, request, { actor, today }) {
  const p = await load(tx, request.subjectId);
  if (await repo.ruleExists(tx, p)) throw new HttpProblem(409, PROBLEM.RETENTION_RULE_EXISTS, "That class already has a rule with that effective date");
  if (p.effectiveFrom < today) throw new HttpProblem(409, PROBLEM.CONFLICT, "The effective date has passed: propose the change again with a date from today");
  const staffId = await repo.staffOfUser(tx, actor.userId);
  if (!staffId) throw new Error("records.retention_change: the approver has no staff record"); // an approver is staff: a bug
  await repo.insertRule(tx, { class: p.class, hold: p.hold, years: p.years, minorUntilAge: p.minorUntilAge, effectiveFrom: p.effectiveFrom, approvalRequestId: request.id, staffId });
  return { class: p.class, effectiveFrom: p.effectiveFrom };
}

export const retentionKind = Object.freeze({
  kind: RETENTION_KIND,
  title: "Change a retention rule",
  approvePermission: "records.retention.approve",
  readPermission: "records.retention.approve",
  lockName: RETENTION_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
});
