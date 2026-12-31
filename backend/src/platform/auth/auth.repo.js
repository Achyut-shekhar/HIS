// Prisma queries for login and sessions. Only the auth feature uses these.
import { hospitalDate } from "@his/shared/dates";
import { grantsInEffect, needsRegistrations } from "../authz/registrations.js";
import { fromDbDate } from "../db/dates.js";

const userSelect = {
  id: true,
  username: true,
  displayName: true,
  kind: true,
  status: true,
  passwordHash: true,
  passwordChangedAt: true,
  tokenVersion: true,
  accessEndsAt: true,
  mustChangePassword: true,
  staffId: true,
  staff: { select: { status: true } },
  // Two-step login: enrolled when enabledAt is set (null: not set up, or only started).
  mfa: { select: { enabledAt: true } },
};

const sessionSelect = {
  id: true,
  userId: true,
  tokenVersion: true,
  lastSeenAt: true,
  idleTimeoutSec: true,
  absoluteExpiresAt: true,
  revokedAt: true,
  compromisedAt: true,
  reauthAt: true,
};

export function findUserByUsername(db, username) {
  return db.user.findUnique({ where: { username }, select: userSelect });
}

export function findUserById(db, id) {
  return db.user.findUnique({ where: { id }, select: userSelect });
}

/** The session, its user and the user's live role grants, in one snapshot. */
export async function loadSessionWithUser(db, sessionId) {
  return db.session.findUnique({ where: { id: sessionId }, select: { ...sessionSelect, user: { select: userSelect } } });
}

/** The user's live grants (not revoked, not expired at `now`), each with its role's permissions and flags. */
export function loadGrants(db, userId, now) {
  return db.userRole.findMany({
    where: { userId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: {
      unitId: true,
      unit: { select: { kind: true } },
      role: { select: { code: true, requiresTwoFactor: true, requiredProfession: true, permissions: { select: { permission: true } } } },
    },
  });
}

/**
 * The verified, unrevoked registrations of staff member `staffId`, whatever
 * their last valid day: [{ profession, verifiedAt, revokedAt, validUntil
 * (YYYY-MM-DD or null), registeredName (the name it was entered under),
 * staffName (the staff record's name now, read in the same statement) }].
 * Nothing else of a registration (council, number).
 */
export async function verifiedRegistrationsOf(db, staffId) {
  const rows = await db.professionalRegistration.findMany({
    where: { staffId, verifiedAt: { not: null }, revokedAt: null },
    select: { profession: true, verifiedAt: true, revokedAt: true, validUntil: true, registeredName: true, staff: { select: { fullName: true } } },
  });
  return rows.map(({ staff, ...r }) => ({ ...r, validUntil: fromDbDate(r.validUntil), staffName: staff.fullName }));
}

/**
 * Of the user's live `grants` (from loadGrants or alike, each with
 * role.requiredProfession), those that count on the hospital date of `now`
 * (R10, platform/authz/registrations.js): a clinical role's grant only while
 * the staff record `staffId` (null for none) holds a current registration of
 * its profession. The registrations are read only when some grant needs one.
 */
export async function grantsCountingNow(db, staffId, grants, now) {
  if (!needsRegistrations(grants)) return grants;
  const registrations = staffId ? await verifiedRegistrationsOf(db, staffId) : [];
  return grantsInEffect(grants, registrations, hospitalDate(now));
}

/** loadGrants, less the grants that do not count now (grantsCountingNow). */
export async function loadGrantsInEffect(db, { userId, staffId }, now) {
  return grantsCountingNow(db, staffId, await loadGrants(db, userId, now), now);
}

/** When session `sessionId` last proved who it is (D6), ended or not: a Date, or null (never, or no such session). */
export async function sessionReauthAt(db, sessionId) {
  const s = await db.session.findUnique({ where: { id: sessionId }, select: { reauthAt: true } });
  return s?.reauthAt ?? null;
}

export function createSession(tx, data) {
  return tx.session.create({ data, select: sessionSelect });
}

export function insertRefreshToken(tx, sessionId, tokenHash) {
  return tx.refreshToken.create({ data: { sessionId, tokenHash }, select: { id: true } });
}

export function findRefreshToken(db, tokenHash) {
  return db.refreshToken.findUnique({
    where: { tokenHash },
    select: { id: true, sessionId: true, usedAt: true, revokedAt: true, revokedReason: true, session: { select: { userId: true } } },
  });
}

/** Serialises every refresh, logout and revoke of one session. */
export async function lockSession(tx, sessionId) {
  await tx.$queryRaw`SELECT id FROM session WHERE id = ${sessionId}::uuid FOR UPDATE`;
}

export function countTokensUsedAfter(tx, sessionId, at) {
  return tx.refreshToken.count({ where: { sessionId, usedAt: { gt: at } } });
}

export function markTokenUsed(tx, id, at) {
  return tx.refreshToken.update({ where: { id }, data: { usedAt: at }, select: { id: true } });
}

export function supersedeActiveTokens(tx, sessionId, at) {
  return tx.refreshToken.updateMany({
    where: { sessionId, usedAt: null, revokedAt: null },
    data: { revokedAt: at, revokedReason: "superseded" },
  });
}

export async function revokeSession(tx, sessionId, at, reason, { compromised = false } = {}) {
  await tx.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: at, revokedReason: reason, ...(compromised ? { compromisedAt: at } : {}) },
  });
  await tx.refreshToken.updateMany({
    where: { sessionId, revokedAt: null, usedAt: null },
    data: { revokedAt: at, revokedReason: reason },
  });
}

export async function revokeAllSessionsOfUser(tx, userId, at, reason) {
  await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: at, revokedReason: reason } });
  await tx.refreshToken.updateMany({
    where: { session: { userId }, revokedAt: null, usedAt: null },
    data: { revokedAt: at, revokedReason: reason },
  });
}

export function touchSession(tx, sessionId, at) {
  return tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { lastSeenAt: at } });
}

export function bumpTokenVersion(tx, userId, data = {}) {
  return tx.user.update({
    where: { id: userId },
    data: { tokenVersion: { increment: 1 }, version: { increment: 1 }, ...data },
    select: { tokenVersion: true },
  });
}

export function recordSecurityEvent(db, { kind, userId, sessionId, ip, detail }) {
  return db.securityEvent.create({
    data: { kind, userId: userId ?? null, sessionId: sessionId ?? null, ip: ip ?? null, detail: detail ?? undefined },
    select: { id: true },
  });
}
