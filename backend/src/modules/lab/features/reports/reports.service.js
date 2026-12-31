// What the doctor sees of a visit's lab tests (spec L6, L8): each ordered test in the lab's words, the released report
// with its values, a critical value the lab verified but has not released (marked as such), and the critical entry's state
// with whether this doctor may acknowledge it. A clinician never sees an unverified value except that critical value. The OPD
// nurse (lab.status.read only) sees the words and nothing else.
import { LAB_STATUS_TEXT, isCriticalOverdue } from "@his/shared/lab-rules";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { problems } from "#platform/http/problem.js";
import { statusWord } from "../results/results.policy.js";
import { reportView } from "../results/results.service.js";
import * as repo from "./reports.repo.js";

/** The state of a critical entry at `now`: "open", "overdue" or "closed". */
export const criticalState = (openedAt, closedAt, now) => (closedAt ? "closed" : isCriticalOverdue(openedAt, now) ? "overdue" : "open");

/**
 * GET /lab/visits/:encounterId/results: { visitId, tests }. `full`: the caller may read values (lab.report.read);
 * `staffId`: the caller's staff record (whoever may acknowledge). 404 when there is no visit. Logs an access to the visit.
 */
export async function getVisitResults({ prisma, ctx, encounterId, staffId, full, today, now }) {
  return withTx(prisma, ctx, async (tx) => {
    if (!(await repo.visitExists(tx, encounterId))) throw problems.notFound();
    const rows = await repo.cardRows(tx, encounterId, staffId);
    const pending = full ? await repo.pendingCriticals(tx, rows.filter((r) => r.resultStatus === "VERIFIED").map((r) => r.resultId)) : new Map();
    const tests = [];
    for (const r of rows) {
      const word = statusWord(
        { status: r.status, ready: r.ready === true },
        r.sampleStatus ? { status: r.sampleStatus } : null,
        r.resultId ? { status: r.resultStatus, reportVersion: r.reportVersion } : null,
      );
      const released = full && r.resultStatus === "RELEASED" ? (await reportView(tx, r.orderItemId, undefined, today)) : null;
      if (released) await recordAccess(tx, "lab_report_version", released.reportId);
      const state = r.criticalId ? criticalState(r.criticalOpenedAt, r.criticalClosedAt, now) : null;
      tests.push({
        orderItemId: r.orderItemId,
        name: r.name,
        status: word,
        statusText: LAB_STATUS_TEXT[word],
        payLater: r.payLater === true,
        sampleRejectedReason: word === "SAMPLE_REJECTED" ? r.rejectReason : null,
        released: released ? released.report : null,
        criticalPending: full && r.resultStatus === "VERIFIED" ? (pending.get(r.resultId) ?? null) : null,
        critical: full && r.criticalId ? { id: r.criticalId, status: state, acknowledgeable: state !== "closed" && staffId !== null && (staffId === (r.emergencyDoctorStaffId ?? r.orderingDoctorStaffId) || r.ipdMay === true) } : null,
      });
    }
    await recordAccess(tx, "encounter", encounterId);
    return { visitId: encounterId, tests };
  });
}
