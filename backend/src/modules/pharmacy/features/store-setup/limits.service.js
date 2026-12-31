// Purchase and stock adjustment approval limits by role (slice 29, E10, ST2, ST3). The materials manager proposes a change, the medical superintendent approves it (kind
// pharmacy.approval_limit_change); nothing is edited in place: the approval ends the open row the day before the new one starts. The limits themselves are applied by
// internal/limits.js (the services of purchase orders and stock adjustments) and by the database (HIS37).
import { formatPaise } from "@his/shared/money";
import { PROBLEM } from "@his/shared/problems";
import { LIMIT_CHANGE_PROBLEM_TEXT } from "@his/shared/billing-control-rules";
import { PURCHASE_LIMIT_SCOPE_LABELS, limitChangeProblem, limitText } from "@his/shared/stores-rules";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import * as repo from "./limits.repo.js";

export const LIMIT_CHANGE_KIND = repo.KIND;
export const LIMIT_CHANGE_SCOPE = "pharmacy.approval_limit_change_propose";
export const LIMIT_CHANGE_LOCK = "pharmacy.approval_limit";
const LOCK_TIMEOUT = "3s";

/** GET /pharmacy/approval-limits -> PurchaseLimitsAnswer. */
export async function approvalLimits({ prisma, caller }) {
  const [limits, pendingChanges] = await Promise.all([repo.currentLimits(prisma), repo.pendingChanges(prisma)]);
  return { limits, pendingChanges, youCan: { propose: caller?.permissions?.get("pharmacy.approval_limit.change.propose")?.all === true } };
}

export const changeSummary = ({ roleName, scope, maxPaise }) =>
  `Limit of ${roleName} for ${PURCHASE_LIMIT_SCOPE_LABELS[scope].toLowerCase()}: ${limitText(maxPaise, (n) => `\u20B9${formatPaise(n)}`).toLowerCase()}`.slice(0, 200);

/**
 * POST /pharmacy/approval-limit-changes -> { status: 201, replayed, changeId, approvalRequestId }. 404 unknown role; 409 approval_limit_change_pending { approvalRequestId },
 * approval_limit_unchanged; 422 validation (a date before today).
 */
export async function proposeLimitChange({ prisma, ctx, idem, approvals, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      await lockByName(tx, LIMIT_CHANGE_LOCK);
      if (body.validFrom < today) throw problems.validation([{ field: "validFrom", message: "A limit starts today or later" }]);
      const role = await repo.roleByCode(tx, body.roleCode);
      if (!role) throw problems.notFound();
      const pending = await repo.pendingOf(tx, body.roleCode, body.scope);
      if (pending) throw new HttpProblem(409, PROBLEM.APPROVAL_LIMIT_CHANGE_PENDING, "A change to this limit already waits for the medical superintendent", { approvalRequestId: pending.approvalRequestId });
      const open = await repo.openOf(tx, body.roleCode, body.scope);
      const same = limitChangeProblem(open === null ? undefined : open.maxPaise, body.maxPaise);
      if (same) throw new HttpProblem(409, PROBLEM.APPROVAL_LIMIT_UNCHANGED, LIMIT_CHANGE_PROBLEM_TEXT[same]);
      const id = await repo.insertChange(tx, body);
      await approvals.requestApproval(tx, { kind: LIMIT_CHANGE_KIND, subjectId: id, summary: changeSummary({ roleName: role.name, scope: body.scope, maxPaise: body.maxPaise }) });
      return { status: 201, resourceId: id };
    });
  });
  const [r] = await prisma.$queryRaw`SELECT id::text AS id FROM approval_request WHERE kind = ${LIMIT_CHANGE_KIND} AND subject_id = ${out.resourceId}::uuid`;
  return { status: out.status, replayed: out.replayed, changeId: out.resourceId, approvalRequestId: r?.id ?? null };
}
