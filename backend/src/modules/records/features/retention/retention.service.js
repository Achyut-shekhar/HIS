// Retention (slice 26, E8): the rules in force and their history, and a proposed change (approval kind records.retention_change, decided by the medical superintendent). Past closures
// keep the dates they were closed with: a rule only decides closures made on or after its effective date (the chart stores its own retain_until).
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { RETENTION_CLASSES, ruleInForce } from "@his/shared/records-rules";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import * as repo from "./retention.repo.js";

export const RETENTION_SCOPE = "records.retention.proposal";

const iso = (d) => new Date(d).toISOString();
export const ruleView = (r) => ({
  id: r.id,
  class: r.class,
  years: r.years,
  minorUntilAge: r.minorUntilAge,
  hold: r.hold,
  effectiveFrom: r.effectiveFrom,
  approvedAt: iso(r.approvedAt),
  approvedBy: r.approvedById ? { staffId: r.approvedById, fullName: r.approvedByName } : null,
});

/** GET /records/retention-rules -> { rules (oldest effective date first), inForce (one per class: the rule in force today) }. */
export async function listRules({ prisma, now }) {
  const rows = await repo.rulesWithApprover(prisma);
  const today = hospitalDate(now);
  const inForce = RETENTION_CLASSES.map((c) => ruleInForce(rows, c, today)).filter(Boolean);
  const views = new Map(rows.map((r) => [r.id, ruleView(r)]));
  return { rules: rows.map((r) => views.get(r.id)), inForce: inForce.map((r) => views.get(r.id)) };
}

/**
 * POST /records/retention-rules/proposals (IK) -> { replayed, status: 201, approvalRequestId }. The rule starts today or later (422), is not a second rule of that class on that date
 * (409 retention_rule_exists) and no other change of the class waits (409 retention_proposal_pending).
 */
export async function proposeChange({ prisma, ctx, idem, caller, body, now, approvals }) {
  if (!caller.staffId) throw problems.forbidden();
  const today = hospitalDate(now);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      if (body.effectiveFrom < today) throw problems.validation([{ field: "effectiveFrom", message: "A rule starts today or later: closed records keep the dates they have" }]);
      if (await repo.ruleExists(tx, body)) throw new HttpProblem(409, PROBLEM.RETENTION_RULE_EXISTS, "That class already has a rule with that effective date: choose a later date");
      const pending = await repo.pendingProposalOf(tx, body.class);
      if (pending) throw new HttpProblem(409, PROBLEM.RETENTION_PROPOSAL_PENDING, "A change to this class already waits for the medical superintendent", { approvalRequestId: pending.approvalRequestId });
      const id = await repo.insertProposal(tx, { ...body, years: body.hold ? null : body.years, minorUntilAge: body.hold ? null : body.minorUntilAge, staffId: caller.staffId });
      const req = await approvals.requestApproval(tx, { kind: "records.retention_change", subjectId: id, summary: `Change the retention rule for class ${body.class} from ${body.effectiveFrom}` });
      return { status: 201, resourceId: req.id };
    });
    return { replayed: out.replayed, status: out.status, approvalRequestId: out.resourceId };
  });
}
