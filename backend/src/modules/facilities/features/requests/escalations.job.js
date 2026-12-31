// The escalation job (slice 32, spec E2b): facilities.escalations, every 15 minutes (a TICK job). It writes at most one fac_request_escalation per request and kind, and its ESCALATED event:
//   NOT_ASSIGNED  the request is still NEW more than its Assign within limit after it was raised
//   NOT_DONE      the request is not DONE, CLOSED or CANCELLED more than its Done within limit after it was raised
// Both limits are the ones in force when the request was raised (requests.repo.js). The candidates are found with the SQL mirror of the shared rule; each one is then locked FOR UPDATE SKIP LOCKED in
// its own short transaction and judged again by the shared rule (escalationsToWrite), so a request another writer holds, or assigned, closed or cancelled in between, is skipped (the next run
// takes it), and two racing runs write each escalation once (the unique index and ON CONFLICT DO NOTHING). It returns counts only: no request number, place or name reaches the log.
import { JOB_NAMES } from "@his/shared/census-rules";
import { escalationsToWrite } from "@his/shared/facilities-rules";
import { iso, lockTimeout } from "../../internal/facilities-common.js";
import * as repo from "./requests.repo.js";

export const ESCALATION_BATCH = 500;

/** Escalates one request in the caller's transaction at the instant `now`; the kinds written ({ written, skipped }). */
export async function escalateOne(tx, id, now) {
  await lockTimeout(tx);
  const row = await repo.lockForEscalation(tx, id);
  if (!row) return { written: [], skipped: true }; // held by another writer (or gone): the next run takes it
  const limits = { assignWithinMinutes: row.assignWithinMinutes, doneWithinMinutes: row.doneWithinMinutes };
  if (limits.assignWithinMinutes === null || limits.assignWithinMinutes === undefined) return { written: [], skipped: false };
  const already = await repo.escalatedKinds(tx, id);
  const written = [];
  for (const kind of escalationsToWrite({ state: row.state, raisedAt: iso(row.raisedAt), ...limits }, now, already)) {
    if ((await repo.insertEscalation(tx, { id, kind })) === 1) {
      await repo.insertEvent(tx, { requestId: id, kind: "ESCALATED", byId: null, fromState: row.state, toState: row.state, note: kind === "NOT_ASSIGNED" ? "Not assigned in time" : "Not done in time" });
      written.push(kind);
    }
  }
  return { written, skipped: false };
}

export function escalationsJob() {
  return {
    name: JOB_NAMES.FACILITIES_ESCALATIONS,
    async handler(run) {
      const now = run.now();
      let escalated = 0;
      let skipped = 0;
      let examined = 0;
      for (const { id } of await repo.escalationCandidates(run.prisma, now, ESCALATION_BATCH)) {
        examined += 1;
        const out = await run.withTx((tx) => escalateOne(tx, id, now));
        escalated += out.written.length;
        if (out.skipped) skipped += 1;
        await run.checkpoint?.();
      }
      const counts = { examined, escalated, skipped };
      run.logger.info({ counts }, "maintenance escalations written");
      return counts;
    },
  };
}
