// Asking for a deposit waiver (slice 16, AD5): on a STARTED cash admission that is not an emergency and is short of the class minimum,
// the admission desk asks for the shortfall to be waived, with a reason. The billing head decides in Approvals (kind
// inpatient.deposit_waiver, deposit-waiver.kind.js). The amount is never typed: it is the shortfall now.
//
// Lock order as every admission write: the Idempotency-Key, the admission FOR UPDATE, then the approval request.
import { canAskForWaiver } from "@his/shared/inpatient-rules";
import { formatPaise } from "@his/shared/money";
import { PROBLEM } from "@his/shared/problems";
import { depositStateOf, planningRule } from "#modules/billing/index.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems, uniqueViolationFields } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockTimeout } from "../../internal/common.js";
import { loadAdmissionDetail, visibleRow } from "../../internal/views.js";
import { lockAdmission, sameVersion } from "../../internal/write.js";
import { DEPOSIT_WAIVER_KIND } from "./deposit-waiver.kind.js";
import * as repo from "./deposit-waivers.repo.js";

export const WAIVER_SCOPE = "inpatient.deposit_waiver_propose";
const PROPOSE = "inpatient.deposit_waiver.propose";

/**
 * POST /inpatient/admissions/:id/deposit-waivers: { status: 201, replayed, admission: AdmissionDetail, approvalId }. 404 outside the caller's
 * view; 409 conflict (stale version), admission_state_changed (not STARTED), waiver_not_allowed (not a short cash admission, or a waiver is
 * already waiting or approved).
 */
export async function proposeWaiver({ prisma, ctx, idem, approvals, id, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      if (!(await visibleRow(tx, id, caller, PROPOSE))) throw problems.notFound();
      const locked = await lockAdmission(tx, id);
      if (!locked) throw problems.notFound();
      sameVersion(locked, body.version);
      if (locked.status !== "STARTED") throw new HttpProblem(409, PROBLEM.ADMISSION_STATE_CHANGED, "The admission changed: reload it", { status: locked.status });
      const state = await depositStateOf(tx, locked);
      if (!state || !canAskForWaiver(state.status)) {
        throw new HttpProblem(409, PROBLEM.WAIVER_NOT_ALLOWED, "A waiver is asked for only on a cash admission that is short of its deposit and has none waiting", { status: state?.status ?? null });
      }
      const rule = await planningRule(tx, locked.id);
      let waiverId;
      try {
        waiverId = await repo.insertWaiver(tx, { admissionId: locked.id, bedClassId: rule.classId, minimumPaise: state.minimumPaise, amountPaise: state.shortByPaise, reason: body.reason });
      } catch (e) {
        if (uniqueViolationFields(e)?.includes("admission_id")) throw new HttpProblem(409, PROBLEM.WAIVER_NOT_ALLOWED, "This admission already has a waiver", { status: "WAIVER_PENDING" });
        throw e;
      }
      await approvals.requestApproval(tx, {
        kind: DEPOSIT_WAIVER_KIND,
        subjectId: waiverId,
        summary: `Waive a deposit shortfall of ₹${formatPaise(state.shortByPaise)} (${rule.className})`,
      });
      return { status: 201, resourceId: waiverId };
    });
    const admission = await loadAdmissionDetail(tx, id, { now, today, caller });
    return { status: out.status, replayed: out.replayed, admission, approvalId: await repo.approvalRequestIdOf(tx, out.resourceId) };
  });
}
