// What every change to someone's access shares (spec decisions D3 and D5):
//
// - D3, the last IT administrator. The hospital keeps at least one login
//   that can administer logins: a HUMAN login, ACTIVE, with a password, whose
//   staff record is ACTIVE or NOTICE and whose access has not ended, holding a
//   live hospital-wide it_admin grant. Disabling such a login, revoking that
//   grant, resetting its two-step login or suspending its staff record is
//   refused (409 last_admin) when no other login qualifies with a permanent
//   grant (one with an end date lapses by itself, so it is never the one
//   that remains; it may still be granted, and its holder is protected like
//   any administrator). The count and the change run under one named lock
//   (platform.admins), so two of these changes never count at once: of two
//   administrators disabling each other at the same moment, exactly one
//   succeeds.
// - D5, changes apply at once. Every write that changes what a user may do
//   sends NOTIFY his_auth 'u:<user id>' in its own transaction (so it is sent
//   only if the change commits), and every API process drops its cached
//   permissions for that user (session-cache.js). The process that made the
//   change also clears its own cache after the commit (invalidateUser).
//
// Lock order: platform.admins first (when the change can reduce the
// administrators), then the row of the login or staff record changed.
import { PROBLEM } from "@his/shared/problems";
import { AUTH_CHANNEL, notifyPayload } from "../auth/index.js";
import { lockByName } from "../db/locks.js";
import { HttpProblem } from "../http/problem.js";
import * as repo from "./logins.repo.js";

/** The named lock every change that can remove an IT administrator takes before counting. */
export const ADMINS_LOCK = "platform.admins";
/** The role whose hospital-wide holders administer logins (D3). */
export const ADMIN_ROLE = "it_admin";
/** How long an access change waits for a row or the lock another change holds, before 503 try_again. */
export const ACCESS_LOCK_TIMEOUT = "3s";

const isDate = (v) => v instanceof Date && Number.isFinite(v.getTime());

/** Takes the platform.admins lock (inside withTx; held until the transaction ends). */
export async function lockAdmins(tx) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${ACCESS_LOCK_TIMEOUT}, true) WHERE current_setting('lock_timeout') = '0'`;
  await lockByName(tx, ADMINS_LOCK);
}

/**
 * { target, others }: whether login `userId` can administer at `now` (with a
 * permanent or a time-limited grant), and how many other logins can with a
 * permanent grant (expires_at null). A time-limited administrator lapses on
 * its own, so it never counts as the one that remains: otherwise an
 * administrator whose grant ends tomorrow could disable the permanent one
 * and leave the hospital without any once that grant ends. Read under the
 * platform.admins lock (assertNotLastAdmin).
 */
export async function adminCounts(tx, userId, now) {
  if (!isDate(now)) throw new TypeError("adminCounts: now is the app clock's Date");
  const at = now.toISOString();
  const [row] = await tx.$queryRaw`
    SELECT coalesce(bool_or(u.id = ${userId}::uuid), false) AS target,
           (count(DISTINCT u.id) FILTER (WHERE u.id <> ${userId}::uuid AND ur.expires_at IS NULL AND u.access_ends_at IS NULL))::int AS others
      FROM app_user u
      JOIN staff s ON s.id = u.staff_id
      JOIN user_role ur ON ur.user_id = u.id
      JOIN role r ON r.id = ur.role_id
     WHERE r.code = ${ADMIN_ROLE}
       AND ur.unit_id IS NULL AND ur.revoked_at IS NULL
       AND (ur.expires_at IS NULL OR ur.expires_at > ${at}::timestamptz)
       AND u.kind = 'HUMAN' AND u.status = 'ACTIVE' AND u.password_hash IS NOT NULL
       AND (u.access_ends_at IS NULL OR u.access_ends_at > ${at}::timestamptz)
       AND s.status IN ('ACTIVE', 'NOTICE')`;
  return { target: row.target === true, others: row.others };
}

export function lastAdmin() {
  return new HttpProblem(409, PROBLEM.LAST_ADMIN, "This would leave the hospital without an active IT administrator");
}

/**
 * Throws 409 last_admin when login `userId` is the only one that can
 * administer at `now`, so the change about to remove it must not happen.
 * Takes the platform.admins lock itself (it is re-entrant), but callers take
 * it first, before locking any row, to keep one lock order.
 */
export async function assertNotLastAdmin(tx, userId, now) {
  await lockAdmins(tx);
  const { target, others } = await adminCounts(tx, userId, now);
  if (target && others === 0) throw lastAdmin();
}

/**
 * Ends every session login `userId` holds, as of `at`: a new token version
 * (so no access token of an old session is accepted) and every session and
 * unused refresh token revoked, with `reason`. Inside the caller's
 * transaction, which also sends notifyUserAccess (D5).
 */
export async function endAllSessionsOf(tx, userId, at, reason) {
  await repo.updateLogin(tx, userId, { endSessions: true });
  await repo.revokeSessionsOfUser(tx, userId, at, reason);
}

/** NOTIFY his_auth 'u:<userId>' in this transaction: every API process forgets the user's cached permissions once it commits. */
export async function notifyUserAccess(tx, userId) {
  await tx.$executeRaw`SELECT pg_notify(${AUTH_CHANNEL}, ${notifyPayload.user(userId)})`;
}

/** NOTIFY his_auth 's:<sessionId>' in this transaction: one session ended. */
export async function notifySessionEnded(tx, sessionId) {
  await tx.$executeRaw`SELECT pg_notify(${AUTH_CHANNEL}, ${notifyPayload.session(sessionId)})`;
}
