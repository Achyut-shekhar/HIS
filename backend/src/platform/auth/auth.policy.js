// Who may hold a session right now. Checked at login, on every request and on
// every refresh, so a status change takes effect without waiting for tokens to expire.

const STAFF_WITH_ACCESS = new Set(["ACTIVE", "NOTICE"]); // staff serving notice keep access

/** Why this user may not log in or keep a session at `now`, or null if they may. */
export function userAccessProblem(user, now) {
  if (!user) return "no_user";
  if (user.kind !== "HUMAN") return "not_a_staff_login"; // devices and machines have their own flows
  if (user.status !== "ACTIVE") return `user_${user.status.toLowerCase()}`;
  if (!user.passwordHash) return "no_password";
  if (!user.staff) return "no_staff_record";
  if (!STAFF_WITH_ACCESS.has(user.staff.status)) return `staff_${user.staff.status.toLowerCase()}`;
  if (user.accessEndsAt && user.accessEndsAt.getTime() <= now.getTime()) return "access_ended";
  return null;
}

/**
 * Why this session is no longer valid at `now`, or null if it is. The reason
 * reaches the client as the `reason` of a 401 session_ended problem. A revoked
 * session or a stale token version is usually the effect of the user's access
 * ending (every session is revoked then), so when the user themselves fail
 * userAccessProblem that more informative reason wins (access_ended,
 * staff_exited, user_disabled, ...); otherwise it stays "revoked" or
 * "token_version". Expired and idle keep their order. Login does not use this:
 * it answers its own generic account_unavailable refusal.
 *
 * Possible values: no_session, revoked, expired, idle, token_version, and
 * everything userAccessProblem returns (no_user, not_a_staff_login,
 * user_<status>, no_password, no_staff_record, staff_<status>, access_ended).
 */
export function sessionProblem(session, now) {
  if (!session) return "no_session";
  const userProblem = () => userAccessProblem(session.user, now);
  if (session.revokedAt) return userProblem() ?? "revoked";
  if (session.absoluteExpiresAt.getTime() <= now.getTime()) return "expired";
  if (session.lastSeenAt.getTime() + session.idleTimeoutSec * 1000 <= now.getTime()) return "idle";
  if (session.user && session.user.tokenVersion !== session.tokenVersion) return userProblem() ?? "token_version";
  return userProblem();
}
