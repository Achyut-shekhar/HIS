// The admin API's response shapes, built from repository rows. Times are ISO
// 8601 UTC strings. Nothing secret is ever in a row, so nothing secret can be
// in a view: no password or token hash, no two-step secret, no recovery code.
import { PERMISSIONS } from "@his/shared/permissions";
import { notInEffect } from "../authz/registrations.js";

// A role is clinical (D12) when it names the profession whose current,
// verified registration a holder needs (role.required_profession, set by a
// migration or the platform seed): docs/decisions/0005-professional-registration.md.
const professionOf = (code) => code ?? null;

const iso = (d) => (d instanceof Date ? d.toISOString() : null);

/**
 * The status a person sees: the stored one, except that an ACTIVE login the
 * login limiter is refusing after failed attempts is LOCKED (lockedOut).
 */
export function shownStatus(storedStatus, lockedOut) {
  return storedStatus === "ACTIVE" && lockedOut === true ? "LOCKED" : storedStatus;
}

/**
 * LoginSummary: { id, username, displayName, status (ACTIVE, LOCKED or
 * DISABLED, as shownStatus), lockedOut, staff: null | { id, employeeNo,
 * fullName, status, designation: { id, code, name }, department: null |
 * { id, code, name } }, roles: [{ code, name, unit: null | { code, name },
 * notInEffect }] (one per live grant), mfa: { enrolled, required },
 * lastLoginAt, activeSessions }. A role's `notInEffect` is the Grant's
 * (toGrant): "registration" when it needs a profession of which
 * `professionsHeld` (the Set of professions the login's staff record holds a
 * current registration of) has none, else null.
 */
export function toLoginSummary(row, professionsHeld) {
  if (!(professionsHeld instanceof Set)) throw new TypeError("toLoginSummary needs the Set of professions the login holds a current registration of");
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    status: shownStatus(row.storedStatus, row.lockedOut),
    lockedOut: row.lockedOut === true,
    staff:
      row.staffId === null
        ? null
        : {
            id: row.staffId,
            employeeNo: row.employeeNo,
            fullName: row.fullName,
            status: row.staffStatus,
            designation: { id: row.designationId, code: row.designationCode, name: row.designationName },
            department: row.departmentId === null ? null : { id: row.departmentId, code: row.departmentCode, name: row.departmentName },
          },
    roles: Array.isArray(row.roles)
      ? row.roles.map((r) => ({
          code: r.code,
          name: r.name,
          unit: r.unit ? { code: r.unit.code, name: r.unit.name } : null,
          notInEffect: notInEffect(professionOf(r.requiredProfession), professionsHeld),
        }))
      : [],
    mfa: { enrolled: row.mfaEnrolled === true, required: row.mfaRequired === true },
    lastLoginAt: iso(row.lastLoginAt),
    activeSessions: row.activeSessions,
  };
}

/**
 * Grant: { id, role: { id, code, name, requiresTwoFactor, clinical,
 * requiredProfession }, unit: null (hospital-wide) | { id, code, name },
 * expiresAt, expired, notInEffect, revokedAt, grantedAt, grantedBy: null |
 * { id, username, displayName } }. `expired` at `now`: an expired grant that
 * was never revoked gives nothing, but blocks a new grant of the same role
 * and unit until it is revoked. `notInEffect`: "registration" when the role
 * needs a profession of which `professionsHeld` (the Set of professions the
 * login's staff record holds a current registration of today) has none, so
 * the grant gives nothing (R10); else null.
 */
export function toGrant(row, now, professionsHeld) {
  if (!(professionsHeld instanceof Set)) throw new TypeError("toGrant needs the Set of professions the login holds a current registration of");
  const requiredProfession = professionOf(row.requiredProfession);
  return {
    id: row.id,
    role: {
      id: row.roleId,
      code: row.roleCode,
      name: row.roleName,
      requiresTwoFactor: row.requiresTwoFactor === true,
      clinical: requiredProfession !== null,
      requiredProfession,
    },
    unit: row.unitId === null ? null : { id: row.unitId, code: row.unitCode, name: row.unitName },
    expiresAt: iso(row.expiresAt),
    expired: row.expiresAt instanceof Date && row.expiresAt.getTime() <= now.getTime(),
    notInEffect: notInEffect(requiredProfession, professionsHeld),
    revokedAt: iso(row.revokedAt),
    grantedAt: iso(row.grantedAt),
    grantedBy: row.grantedById === null ? null : { id: row.grantedById, username: row.grantedByUsername, displayName: row.grantedByName },
  };
}

/** LiveSession: { id, startedAt, lastSeenAt, ip, userAgent }. */
export function toSession(row) {
  return { id: row.id, startedAt: iso(row.startedAt), lastSeenAt: iso(row.lastSeenAt), ip: row.ip ?? null, userAgent: row.userAgent ?? null };
}

/**
 * LoginDetail: LoginSummary and { version, mustChangePassword,
 * passwordChangedAt, privileged, pendingRequests, grants: Grant[] (not
 * revoked; expired and not-in-effect ones marked), registrations:
 * [{ profession, validUntil }] (the staff record's current registrations
 * only, R11: never the council or the number), sessions: LiveSession[],
 * recentEvents: [{ kind, occurredAt }] (the last 20 security events about
 * the login, newest first: kind and time only) }.
 */
export function toLoginDetail(row, { grants, sessions, events, pendingRequests = [], registrations = [] }, now) {
  const professionsHeld = new Set(registrations.map((r) => r.profession));
  return {
    ...toLoginSummary(row, professionsHeld),
    version: row.version,
    mustChangePassword: row.mustChangePassword === true,
    passwordChangedAt: iso(row.passwordChangedAt),
    privileged: row.privileged === true,
    pendingRequests: pendingRequests.map((r) => ({
      id: r.id,
      action: r.action,
      createdAt: iso(r.createdAt),
      requestedBy: r.requestedById
        ? { id: r.requestedById, username: r.requestedByUsername, displayName: r.requestedByName }
        : null,
    })),
    grants: grants.map((g) => toGrant(g, now, professionsHeld)),
    registrations: registrations.map((r) => ({ profession: r.profession, validUntil: r.validUntil ?? null })),
    sessions: sessions.map(toSession),
    recentEvents: events.map((e) => ({ kind: e.kind, occurredAt: iso(e.occurredAt) })),
  };
}

/**
 * RoleInfo: { id, code, name, description, permissions: [{ code, words }],
 * requiresTwoFactor, clinical, requiredProfession, grantNeedsApproval }.
 * clinical: requiredProfession is set.
 */
export function toRole(role) {
  return {
    id: role.id,
    code: role.code,
    name: role.name,
    description: role.description ?? null,
    // A code no longer in the registry grants nothing (buildPermissions), so it is not shown either.
    permissions: role.permissions.map((p) => p.permission).filter((code) => Object.hasOwn(PERMISSIONS, code)).map((code) => ({ code, words: PERMISSIONS[code] })),
    requiresTwoFactor: role.requiresTwoFactor === true,
    clinical: professionOf(role.requiredProfession) !== null,
    requiredProfession: professionOf(role.requiredProfession),
    grantNeedsApproval: role.grantNeedsApproval === true,
  };
}

/** UnitInfo: { id, code, name, kind, department: null | { id, code, name } }. */
export function toUnit(unit) {
  return { id: unit.id, code: unit.code, name: unit.name, kind: unit.kind, department: unit.department ?? null };
}
