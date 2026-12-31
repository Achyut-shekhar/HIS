// Approval limits by role (slice 28, E2, Billing 5's control): who may approve how much of each scope. The billing head proposes a change, the medical superintendent approves it
// (kind billing.approval_limit_change; BL6); nothing is edited in place: the approval ends the current row and starts a new one dated from the approval day.
import { LIMIT_CHANGE_PROBLEM_TEXT, LIMIT_SCOPE_LABELS, limitChangeProblem, limitText } from "@his/shared/billing-control-rules";
import { formatPaise } from "@his/shared/money";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { approvalIdOf } from "../../internal/proposal.js";
import * as repo from "./limits.repo.js";

export const LIMIT_CHANGE_KIND = repo.KIND;
export const LIMIT_CHANGE_SCOPE = "billing.approval_limit_change_propose";
export const LIMIT_CHANGE_LOCK = "billing.approval_limit";
const LOCK_TIMEOUT = "3s";

/** GET /billing/approval-limits -> ApprovalLimitsAnswer. */
export async function approvalLimits({ prisma, caller }) {
  const [limits, pendingChanges] = await Promise.all([repo.currentLimits(prisma), repo.pendingChanges(prisma)]);
  const mayPropose = caller?.permissions?.get("billing.approval_limit.change.propose")?.all === true;
  return { limits, pendingChanges, youCan: { propose: mayPropose, changeSettings: mayPropose } };
}

export const changeSummary = ({ roleName, scope, maxPaise }) =>
  `Limit of ${roleName} for ${LIMIT_SCOPE_LABELS[scope].toLowerCase()}: ${limitText(maxPaise, (n) => `\u20B9${formatPaise(n)}`).toLowerCase()}`.slice(0, 200);

/**
 * POST /billing/approval-limit-changes -> { status: 201, replayed, changeId, approvalRequestId }. 404 unknown role; 409 approval_limit_change_pending { approvalRequestId },
 * approval_limit_unchanged.
 */
export async function proposeLimitChange({ prisma, ctx, idem, approvals, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const role = await repo.roleByCode(tx, body.roleCode);
      if (!role) throw problems.notFound();
      const pending = await repo.pendingOf(tx, body.roleCode, body.scope);
      if (pending) throw new HttpProblem(409, PROBLEM.APPROVAL_LIMIT_CHANGE_PENDING, "A change to this limit already waits for the medical superintendent", { approvalRequestId: pending.approvalRequestId });
      const current = await repo.currentOf(tx, body.roleCode, body.scope);
      const same = limitChangeProblem(current === null ? undefined : current.maxPaise, body.maxPaise);
      if (same) throw new HttpProblem(409, PROBLEM.APPROVAL_LIMIT_UNCHANGED, LIMIT_CHANGE_PROBLEM_TEXT[same]);
      const id = await repo.insertChange(tx, body);
      await approvals.requestApproval(tx, { kind: LIMIT_CHANGE_KIND, subjectId: id, summary: changeSummary({ roleName: role.name, scope: body.scope, maxPaise: body.maxPaise }) });
      return { status: 201, resourceId: id };
    });
  });
  return { status: out.status, replayed: out.replayed, changeId: out.resourceId, approvalRequestId: await approvalIdOf(prisma, LIMIT_CHANGE_KIND, out.resourceId) };
}
