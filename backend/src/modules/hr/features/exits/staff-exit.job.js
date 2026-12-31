// The nightly end of access (slice 31, Hospital HR 8, spec E4 and E7): hr.staff_exit at 00:01 hospital time, one run per hospital date. For every OPEN exit whose last working date is before
// the run's date, in one transaction per person (so a failure for one person never holds the others back):
//   the exit becomes COMPLETED (first: the database lets a staff record become EXITED only when this transaction completed the exit), the staff record becomes EXITED, the login's token
//   version moves and every session and refresh token is revoked, every unrevoked role grant is revoked (so the person stops counting as a decider, keeper or administrator anywhere), NOTIFY.
// Access has already stopped at access_ends_at whatever this job does; the job makes it final. A run is idempotent per date (a completed exit is not OPEN any more), the person's row locks
// are taken in the lock order (platform.admins, the staff row, the exit row) and the exit is re-read under them, so a change of date or a withdrawal that won the race is respected.
// If the person was the last IT administrator (another administrator left in between), access still ends: a security event is written and the run ends NEEDS_REVIEW.
// It returns counts only (exited, grants_revoked, sessions_revoked); nothing about a person reaches the log or the job screen.
import { JOB_NAMES } from "@his/shared/census-rules";
import { exitDueForJob } from "@his/shared/exit-rules";
import { ADMIN_ROLE, adminCounts, endAllSessionsOf, lockAdmins, notifyUserAccess } from "#platform/admin/index.js";
import { JobSkip, needsReview } from "#platform/jobs/index.js";
import * as repo from "./exits.repo.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const STAFF_EXIT_REASON = "staff_exited";
export const LAST_ADMIN_LEFT_EVENT = "last_admin_left";

/**
 * Ends access of one leaver inside `tx` (a system-user transaction). Returns { exited, grantsRevoked, sessionsRevoked, lastAdmin }; exited is 0 when the exit was no longer due (withdrawn,
 * moved or completed by another run).
 */
export async function completeExit(tx, exitId, today, at) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', '10s', true)`;
  const staffId = await repo.staffIdOfExit(tx, exitId);
  const none = { exited: 0, grantsRevoked: 0, sessionsRevoked: 0, lastAdmin: false };
  if (!staffId) return none;
  await lockAdmins(tx);
  const staff = await repo.lockStaff(tx, staffId);
  const exit = await repo.lockExit(tx, exitId);
  if (!staff || !exit || exit.status !== "OPEN" || !exitDueForJob(exit.lastWorkingDate, today) || staff.status === "EXITED") return none;
  let sessionsRevoked = 0;
  let grantsRevoked = 0;
  let lastAdmin = false;
  if (staff.loginId) {
    // D3 as the job sees it: the person holds a live hospital-wide administrator grant and no other permanent administrator qualifies now.
    const [{ holds }] = await tx.$queryRaw`
      SELECT EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id
                      WHERE ur.user_id = ${staff.loginId}::uuid AND r.code = ${ADMIN_ROLE} AND ur.unit_id IS NULL AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > ${at.toISOString()}::timestamptz)) AS holds`;
    if (holds) lastAdmin = (await adminCounts(tx, staff.loginId, at)).others === 0;
  }
  await repo.completeExit(tx, exit.id);
  await repo.markExited(tx, staff.id);
  if (staff.loginId) {
    [{ n: sessionsRevoked }] = await tx.$queryRaw`SELECT count(*)::int AS n FROM session WHERE user_id = ${staff.loginId}::uuid AND revoked_at IS NULL`;
    await endAllSessionsOf(tx, staff.loginId, at, STAFF_EXIT_REASON); // token_version + 1, every session and unused refresh token revoked
    grantsRevoked = await repo.revokeAllGrants(tx, staff.loginId, at);
    await notifyUserAccess(tx, staff.loginId); // D5
    if (lastAdmin) await tx.securityEvent.create({ data: { kind: LAST_ADMIN_LEFT_EVENT, userId: staff.loginId, detail: { exitId: exit.id } }, select: { id: true } });
  }
  return { exited: 1, grantsRevoked, sessionsRevoked, lastAdmin };
}

export function staffExitJob() {
  return {
    name: JOB_NAMES.HR_STAFF_EXIT,
    async handler(run) {
      if (!run.date || !DATE.test(run.date)) throw new JobSkip("STAFF_EXIT_BAD_DATE");
      const due = await run.withTx((tx) => repo.dueExitIds(tx, run.date));
      const counts = { exited: 0, grants_revoked: 0, sessions_revoked: 0 };
      let review = false;
      for (const id of due) {
        await run.checkpoint();
        const r = await run.withTx((tx) => completeExit(tx, id, run.date, run.now()));
        counts.exited += r.exited;
        counts.grants_revoked += r.grantsRevoked;
        counts.sessions_revoked += r.sessionsRevoked;
        review ||= r.lastAdmin;
      }
      run.logger.info({ counts }, "access of leavers ended");
      return review ? needsReview(counts) : counts;
    },
  };
}
