// Queries for the admin API: staff logins (HUMAN app_user rows only), their
// sessions, grants and security events. Every value is bound as a parameter
// by the tagged templates; there is no unsafe raw SQL here. The password hash
// is never selected (only tested IS NOT NULL elsewhere), nor any token hash,
// encrypted secret or recovery code.
import { Prisma } from "@prisma/client";

/** LIKE's special characters (%, _ and the escape character \) escaped, so typed text matches only itself. */
export function escapeLike(text) {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** A grant that gives its role now: not revoked and not expired at `at` (ISO text). */
const liveGrant = (at) => Prisma.sql`ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > ${at}::timestamptz)`;

/** A session that still works at `at`: not revoked, from the login's current token version, neither expired nor idle. */
const liveSession = (at) => Prisma.sql`se.revoked_at IS NULL AND se.token_version = u.token_version
  AND se.absolute_expires_at > ${at}::timestamptz
  AND se.last_seen_at + make_interval(secs => se.idle_timeout_sec) > ${at}::timestamptz`;

/**
 * Whether the login limiter refuses the username's next attempt: its
 * counter is at or over `failsPerUser` (LOGIN_FAILS_PER_USER) and not yet
 * expired, on the limiter's own clock (real time, in ms).
 */
const lockedOut = (failsPerUser) => Prisma.sql`EXISTS (SELECT 1 FROM rate_limit rl
  WHERE rl.key = 'login_user:' || u.username AND rl.points >= ${failsPerUser}::int
    AND (rl.expire IS NULL OR rl.expire > (extract(epoch FROM clock_timestamp()) * 1000)::bigint))`;

/**
 * The columns of a LoginSummary row at `at`. `status` is the login's
 * status as a person sees it: an ACTIVE login the limiter is refusing after
 * failed attempts shows LOCKED (`lockedOut` says why; Unlock clears it).
 */
const LOGIN_COLUMNS = (at, failsPerUser) => Prisma.sql`
  u.id::text AS id, u.username, u.display_name AS "displayName", u.status::text AS "storedStatus", u.version,
  u.must_change_password AS "mustChangePassword", u.password_changed_at AS "passwordChangedAt",
  s.id::text AS "staffId", s.employee_no AS "employeeNo", s.full_name AS "fullName", s.status::text AS "staffStatus",
  d.id::text AS "designationId", d.code AS "designationCode", d.name AS "designationName",
  dep.id::text AS "departmentId", dep.code AS "departmentCode", dep.name AS "departmentName",
  (SELECT max(se.created_at) FROM session se WHERE se.user_id = u.id) AS "lastLoginAt",
  (SELECT count(*)::int FROM session se WHERE se.user_id = u.id AND ${liveSession(at)}) AS "activeSessions",
  EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = u.id AND m.enabled_at IS NOT NULL) AS "mfaEnrolled",
  EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id
           WHERE ur.user_id = u.id AND ${liveGrant(at)} AND r.requires_two_factor) AS "mfaRequired",
  EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id
           WHERE ur.user_id = u.id AND ${liveGrant(at)} AND r.grant_needs_approval) AS privileged,
  coalesce((SELECT json_agg(json_build_object('code', r.code, 'name', r.name, 'requiredProfession', r.required_profession,
                    'unit', CASE WHEN un.id IS NULL THEN NULL ELSE json_build_object('code', un.code, 'name', un.name) END)
                    ORDER BY r.name, r.code, un.code NULLS FIRST)
              FROM user_role ur JOIN role r ON r.id = ur.role_id LEFT JOIN unit un ON un.id = ur.unit_id
             WHERE ur.user_id = u.id AND ${liveGrant(at)}), '[]'::json) AS roles,
  ${lockedOut(failsPerUser)} AS "lockedOut"`;

const LOGIN_FROM = Prisma.sql`
  FROM app_user u
  LEFT JOIN staff s ON s.id = u.staff_id
  LEFT JOIN designation d ON d.id = s.designation_id
  LEFT JOIN department dep ON dep.id = s.department_id`;

/** The status filter, on the status as shown (LOCKED includes an ACTIVE login the limiter is refusing). */
function statusFilter(status, failsPerUser) {
  if (status === null) return Prisma.empty;
  if (status === "LOCKED") return Prisma.sql`AND (u.status = 'LOCKED' OR (u.status = 'ACTIVE' AND ${lockedOut(failsPerUser)}))`;
  if (status === "ACTIVE") return Prisma.sql`AND u.status = 'ACTIVE' AND NOT ${lockedOut(failsPerUser)}`;
  return Prisma.sql`AND u.status = ${status}::platform_user_status`;
}

/**
 * One page of HUMAN logins by username (byte order, the same for the
 * cursor), after `afterUsername` when given, at most `limit` rows: matching
 * `q` (part of the username, the display name or the staff member's name, or
 * an employee number prefix; case ignored) and `status` (as shown) when given.
 */
export function searchLogins(db, { q = null, status = null, afterUsername = null, at, failsPerUser, limit }) {
  const like = q === null ? null : escapeLike(q);
  const text =
    like === null
      ? Prisma.empty
      : Prisma.sql`AND (u.username ILIKE '%' || ${like} || '%' ESCAPE '\\' OR u.display_name ILIKE '%' || ${like} || '%' ESCAPE '\\'
                     OR s.full_name ILIKE '%' || ${like} || '%' ESCAPE '\\' OR s.employee_no LIKE upper(${like}) || '%' ESCAPE '\\')`;
  const after = afterUsername === null ? Prisma.empty : Prisma.sql`AND u.username COLLATE "C" > ${afterUsername}`;
  return db.$queryRaw`
    SELECT ${LOGIN_COLUMNS(at, failsPerUser)} ${LOGIN_FROM}
     WHERE u.kind = 'HUMAN' ${text} ${statusFilter(status, failsPerUser)} ${after}
     ORDER BY u.username COLLATE "C"
     LIMIT ${limit}::int`;
}

/** One login's summary row (any kind: the caller refuses the others), or null. */
export async function findLogin(db, id, { at, failsPerUser }) {
  const [row] = await db.$queryRaw`
    SELECT ${LOGIN_COLUMNS(at, failsPerUser)}, u.kind::text AS kind ${LOGIN_FROM}
     WHERE u.id = ${id}::uuid`;
  return row ?? null;
}

/** The login's grants that are not revoked (expired ones included), oldest first, each with who granted it. */
export function openGrants(db, userId) {
  return db.$queryRaw`
    SELECT ur.id::text AS id, ur.expires_at AS "expiresAt", ur.revoked_at AS "revokedAt", ur.created_at AS "grantedAt",
           r.id::text AS "roleId", r.code AS "roleCode", r.name AS "roleName", r.requires_two_factor AS "requiresTwoFactor",
           r.required_profession::text AS "requiredProfession",
           un.id::text AS "unitId", un.code AS "unitCode", un.name AS "unitName",
           g.id::text AS "grantedById", g.username AS "grantedByUsername", g.display_name AS "grantedByName"
      FROM user_role ur
      JOIN role r ON r.id = ur.role_id
      LEFT JOIN unit un ON un.id = ur.unit_id
      LEFT JOIN app_user g ON g.id = ur.created_by_id
     WHERE ur.user_id = ${userId}::uuid AND ur.revoked_at IS NULL
     ORDER BY ur.created_at, ur.id`;
}

/** One grant (revoked or not) with its role, unit and granter, or null. */
export async function findGrant(db, grantId) {
  const [row] = await db.$queryRaw`
    SELECT ur.id::text AS id, ur.user_id::text AS "userId", ur.expires_at AS "expiresAt", ur.revoked_at AS "revokedAt", ur.created_at AS "grantedAt",
           r.id::text AS "roleId", r.code AS "roleCode", r.name AS "roleName", r.requires_two_factor AS "requiresTwoFactor",
           r.required_profession::text AS "requiredProfession",
           un.id::text AS "unitId", un.code AS "unitCode", un.name AS "unitName",
           g.id::text AS "grantedById", g.username AS "grantedByUsername", g.display_name AS "grantedByName"
      FROM user_role ur
      JOIN role r ON r.id = ur.role_id
      LEFT JOIN unit un ON un.id = ur.unit_id
      LEFT JOIN app_user g ON g.id = ur.created_by_id
     WHERE ur.id = ${grantId}::uuid`;
  return row ?? null;
}

/** The login's sessions that still work at `at`, newest first. */
export function liveSessions(db, userId, at) {
  return db.$queryRaw`
    SELECT se.id::text AS id, se.created_at AS "startedAt", se.last_seen_at AS "lastSeenAt", se.ip, se.user_agent AS "userAgent"
      FROM session se JOIN app_user u ON u.id = se.user_id
     WHERE se.user_id = ${userId}::uuid AND ${liveSession(at)}
     ORDER BY se.created_at DESC, se.id`;
}

/** The last `limit` security events about the login: kind and time only. */
export function recentEvents(db, userId, limit) {
  return db.securityEvent.findMany({
    where: { userId },
    orderBy: [{ occurredAt: "desc" }, { id: "asc" }],
    take: limit,
    select: { kind: true, occurredAt: true },
  });
}

// ---- Writes (inside withTx)

/** Locks the login's row for this transaction: { id, kind, status, username }, or null. */
export async function lockUser(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, kind::text AS kind, status::text AS status, username FROM app_user WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/**
 * Locks the staff record's row: { id, fullName, status, loginId }, or null.
 * The login is read by a second statement, after the lock is held: a
 * statement that waited for the lock still reads with the snapshot it began
 * with, so a subquery in the locking statement would miss a login that the
 * transaction holding the lock had just made (two creates at once).
 */
export async function lockStaff(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT s.id::text AS id, s.full_name AS "fullName", s.status::text AS status
      FROM staff s WHERE s.id = ${id}::uuid FOR UPDATE`;
  if (!row) return null;
  const [login] = await tx.$queryRaw`SELECT u.id::text AS id FROM app_user u WHERE u.staff_id = ${id}::uuid`;
  return { ...row, loginId: login?.id ?? null };
}

export async function usernameTaken(tx, username) {
  return (await tx.user.count({ where: { username } })) > 0;
}

export function insertLogin(tx, data) {
  return tx.user.create({ data, select: { id: true } });
}

/**
 * Changes the login's status and/or password, bumping its row version; with
 * `endSessions`, also its token version, so no session it holds works again.
 */
export function updateLogin(tx, id, { endSessions = false, ...data }) {
  return tx.user.update({
    where: { id },
    data: { ...data, version: { increment: 1 }, ...(endSessions ? { tokenVersion: { increment: 1 } } : {}) },
    select: { id: true },
  });
}

/** Ends every session the login holds (and their refresh tokens), as of `at`. */
export async function revokeSessionsOfUser(tx, userId, at, reason) {
  await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: at, revokedReason: reason } });
  await tx.refreshToken.updateMany({ where: { session: { userId }, revokedAt: null, usedAt: null }, data: { revokedAt: at, revokedReason: reason } });
}

/** Locks one session's row: { id, userId, revokedAt }, or null. */
export async function lockSession(tx, sessionId) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, user_id::text AS "userId", revoked_at AS "revokedAt" FROM session WHERE id = ${sessionId}::uuid FOR UPDATE`;
  return row ?? null;
}

/** Ends one session (and its refresh tokens), as of `at`. */
export async function revokeSession(tx, sessionId, at, reason) {
  await tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: at, revokedReason: reason } });
  await tx.refreshToken.updateMany({ where: { sessionId, revokedAt: null, usedAt: null }, data: { revokedAt: at, revokedReason: reason } });
}

/** Forgets the username's failed-login counter (the login limiter's row; the per-address counter is left alone). */
export function clearLoginCounter(tx, username) {
  return tx.$executeRaw`DELETE FROM rate_limit WHERE key = ${`login_user:${username}`}`;
}

export function recordSecurityEvent(tx, { kind, userId, sessionId, ip, detail }) {
  return tx.securityEvent.create({
    data: { kind, userId: userId ?? null, sessionId: sessionId ?? null, ip: ip ?? null, detail: detail ?? undefined },
    select: { id: true },
  });
}

// ---- Grants

/** The role, or null: { id, code, name, grantNeedsApproval }. */
export function findRole(db, id) {
  return db.role.findUnique({ where: { id }, select: { id: true, code: true, name: true, grantNeedsApproval: true, requiredProfession: true } });
}

/**
 * The verified, unrevoked registrations of the staff records of logins
 * `userIds` (none for a login without one), whatever their last valid day:
 * [{ userId, profession, verifiedAt, revokedAt, validUntil (YYYY-MM-DD or
 * null), registeredName, staffName (the staff record's name now) }], by
 * login, profession, then the latest last valid day first (none recorded
 * first). Never the council or the number (R11): IT needs only what the
 * grant decision needs; the names only decide whether one is current.
 */
export function registrationsOfLogins(db, userIds) {
  if (userIds.length === 0) return [];
  return db.$queryRaw`
    SELECT u.id::text AS "userId", pr.profession::text AS profession, pr.verified_at AS "verifiedAt", pr.revoked_at AS "revokedAt",
           pr.valid_until::text AS "validUntil", pr.registered_name AS "registeredName", s.full_name AS "staffName"
      FROM app_user u
      JOIN staff s ON s.id = u.staff_id
      JOIN professional_registration pr ON pr.staff_id = s.id
     WHERE u.id = ANY(${userIds}::uuid[]) AND pr.verified_at IS NOT NULL AND pr.revoked_at IS NULL
     ORDER BY u.id, pr.profession, pr.valid_until DESC NULLS FIRST, pr.id`;
}

/** registrationsOfLogins for one login. */
export function registrationsOfLogin(db, userId) {
  return registrationsOfLogins(db, [userId]);
}

/** The unit, or null: { id, code, name, active }. */
export function findUnit(db, id) {
  return db.unit.findUnique({ where: { id }, select: { id: true, code: true, name: true, active: true, kind: true } });
}

/** The login's unrevoked grant of `roleId` for `unitId` (null: hospital-wide), or null: { id, expiresAt }. */
export function openGrantFor(tx, { userId, roleId, unitId }) {
  return tx.userRole.findFirst({ where: { userId, roleId, unitId, revokedAt: null }, select: { id: true, expiresAt: true } });
}

/** Locks one grant's row: { id, userId, roleId, roleCode, unitId, expiresAt, revokedAt }, or null. */
export async function lockGrant(tx, grantId) {
  const [row] = await tx.$queryRaw`
    SELECT ur.id::text AS id, ur.user_id::text AS "userId", ur.role_id::text AS "roleId", r.code AS "roleCode",
           ur.unit_id::text AS "unitId", ur.expires_at AS "expiresAt", ur.revoked_at AS "revokedAt"
      FROM user_role ur JOIN role r ON r.id = ur.role_id
     WHERE ur.id = ${grantId}::uuid
       FOR UPDATE OF ur`;
  return row ?? null;
}

/**
 * Whether login `userId`, given role `roleId` on top of its live grants at
 * `at` (ISO text; any unit), would hold a permission of `staffRecords` and
 * one of `access` (D1).
 */
export async function wouldCombineDuties(tx, { userId, roleId, at, staffRecords, access }) {
  const [row] = await tx.$queryRaw`
    SELECT coalesce(bool_or(rp.permission = ANY(${[...staffRecords]}::text[])), false) AS "staffRecords",
           coalesce(bool_or(rp.permission = ANY(${[...access]}::text[])), false) AS access
      FROM role_permission rp
     WHERE rp.role_id = ${roleId}::uuid
        OR rp.role_id IN (SELECT ur.role_id FROM user_role ur WHERE ur.user_id = ${userId}::uuid AND ${liveGrant(at)})`;
  return row.staffRecords === true && row.access === true;
}

export function insertGrant(tx, { userId, roleId, unitId, expiresAt }) {
  return tx.userRole.create({ data: { userId, roleId, unitId, expiresAt }, select: { id: true } });
}

export function revokeGrant(tx, grantId, at) {
  return tx.userRole.update({ where: { id: grantId }, data: { revokedAt: at }, select: { id: true } });
}

// ---- Reference lists

/** Every role by name, with its permission codes. */
export function rolesWithPermissions(db) {
  return db.role.findMany({
    orderBy: [{ name: "asc" }, { code: "asc" }],
    select: {
      id: true,
      code: true,
      name: true,
      description: true,
      requiresTwoFactor: true,
      grantNeedsApproval: true,
      requiredProfession: true,
      permissions: { select: { permission: true }, orderBy: { permission: "asc" } },
    },
  });
}

// ---- Privileged access requests (spec section 10)

/** Whether `userId` holds at least one live grant of a role whose grantNeedsApproval is true at `at` (ISO text). */
export async function isPrivileged(db, userId, at) {
  const [row] = await db.$queryRaw`
    SELECT EXISTS (
      SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id
       WHERE ur.user_id = ${userId}::uuid AND ${liveGrant(at)} AND r.grant_needs_approval
    ) AS privileged`;
  return row?.privileged === true;
}

/** A PENDING privileged_access approval request for (targetUserId, action), or null: { id }. */
export async function findPendingPrivilegedRequest(tx, { targetUserId, action }) {
  const [row] = await tx.$queryRaw`
    SELECT ar.id::text AS id
      FROM approval_request ar
      JOIN privileged_access_request par ON par.id = ar.subject_id
     WHERE ar.kind = 'platform.privileged_access'
       AND ar.status = 'PENDING'
       AND par.target_user_id = ${targetUserId}::uuid
       AND par.action = ${action}::platform_privileged_action
     LIMIT 1`;
  return row ?? null;
}

/** Waiting privileged_access requests about `userId`, oldest first. */
export function pendingPrivilegedRequests(db, userId) {
  return db.$queryRaw`
    SELECT ar.id::text AS id, par.action::text AS action, ar.created_at AS "createdAt",
           rq.id::text AS "requestedById", rq.username AS "requestedByUsername", rq.display_name AS "requestedByName"
      FROM approval_request ar
      JOIN privileged_access_request par ON par.id = ar.subject_id
      LEFT JOIN app_user rq ON rq.id = ar.created_by_id
     WHERE ar.kind = 'platform.privileged_access'
       AND ar.status = 'PENDING'
       AND par.target_user_id = ${userId}::uuid
     ORDER BY ar.created_at ASC, ar.id ASC`;
}

export function insertPrivilegedRequest(tx, { action, targetUserId, roleId = null, unitId = null, expiresAt = null }) {
  return tx.privilegedAccessRequest.create({
    data: { action, targetUserId, roleId, unitId, expiresAt },
    select: { id: true },
  });
}

export function findPrivilegedRequest(db, id) {
  return db.privilegedAccessRequest.findUnique({
    where: { id },
    select: {
      id: true,
      action: true,
      targetUserId: true,
      roleId: true,
      unitId: true,
      expiresAt: true,
      createdById: true,
      role: { select: { id: true, code: true, name: true, requiresTwoFactor: true, grantNeedsApproval: true, requiredProfession: true } },
      unit: { select: { id: true, code: true, name: true, active: true } },
      targetUser: {
        select: {
          id: true,
          username: true,
          displayName: true,
          status: true,
          kind: true,
          staff: {
            select: {
              id: true,
              employeeNo: true,
              fullName: true,
              status: true,
              designation: { select: { id: true, code: true, name: true } },
              department: { select: { id: true, code: true, name: true } },
            },
          },
        },
      },
    },
  });
}

export function findPrivilegedRequests(db, ids) {
  if (ids.length === 0) return [];
  return db.privilegedAccessRequest.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      action: true,
      targetUserId: true,
      roleId: true,
      unitId: true,
      expiresAt: true,
      role: { select: { id: true, requiredProfession: true } },
      unit: { select: { id: true, active: true } },
      targetUser: { select: { id: true, kind: true, status: true } },
    },
  });
}

export function findUserSummaryById(db, id) {
  return db.user.findUnique({ where: { id }, select: { id: true, username: true, displayName: true } });
}

export async function findApprovalStatus(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, status::text AS status FROM approval_request WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** Active units by name: [{ id, code, name, kind, department }]. */
export function activeUnits(db) {
  return db.unit.findMany({
    where: { active: true },
    orderBy: [{ name: "asc" }, { code: "asc" }],
    select: { id: true, code: true, name: true, kind: true, department: { select: { id: true, code: true, name: true } } },
  });
}
