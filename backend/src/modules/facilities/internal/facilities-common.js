// What the facilities features share: the caller (permissions plus the live hospital-wide roles, which decide the KIND of asset a person may act on), dates and the lock timeout.
import { hospitalDate } from "@his/shared/dates";
import { HttpProblem } from "#platform/http/problem.js";
import { PROBLEM } from "@his/shared/problems";

export const LOCK_TIMEOUT = "5s";
export const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

export const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
/** The hospital date (YYYY-MM-DD) of the app clock. */
export const todayOf = (now) => hospitalDate(now());

// ---- Roles and the kinds they act on (E1). The permission codes are shared by the facilities manager and the biomedical engineer; the KIND of asset (and of request) each may act on
// follows the role, checked by the server on every route and shown to the screens as youCan. Only hospital-wide, unexpired, unrevoked grants count: a unit grant of these roles
// gives nothing here (the most robust reading).
export const MANAGER_ROLE = "facilities_manager";
export const ENGINEER_ROLE = "biomedical_engineer";
export const SUPERINTENDENT_ROLE = "medical_superintendent";
/** The asset kinds a role acts on. */
export const KIND_OF_ROLE = Object.freeze({ [MANAGER_ROLE]: "FACILITY", [ENGINEER_ROLE]: "BIOMEDICAL" });
/** Roles that read every asset; anyone else holding facilities.asset.read (the radiology desk) reads only the assets that are a radiology machine. */
export const READS_ALL_ASSETS = Object.freeze([MANAGER_ROLE, ENGINEER_ROLE, SUPERINTENDENT_ROLE]);

/** The role codes the user holds hospital-wide now. */
export async function liveRoleCodes(db, userId) {
  const rows = await db.$queryRaw`
    SELECT DISTINCT r.code FROM user_role ur JOIN role r ON r.id = ur.role_id
     WHERE ur.user_id = ${userId}::uuid AND ur.unit_id IS NULL AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())`;
  return new Set(rows.map((r) => r.code));
}

/**
 * The caller as the services take them: { userId, staffId, perms (Map code -> { all, units }), roles (Set), kinds (Set of asset kinds they may act on), readsAllAssets }.
 */
export async function loadCaller(db, req) {
  const roles = await liveRoleCodes(db, req.auth.userId);
  const kinds = new Set([...roles].map((r) => KIND_OF_ROLE[r]).filter(Boolean));
  return { userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions, roles, kinds, readsAllAssets: READS_ALL_ASSETS.some((r) => roles.has(r)) };
}

/** Whether the caller holds the permission (any scope) AND may act on the kind (for asset.manage and maintenance.record). */
export const mayActOnKind = (caller, permission, kind) => caller.perms.has(permission) && caller.kinds.has(kind);

/** The staff id of the session; 403 no_staff_record when the login has none (self-service routes take it from here, never from the request). */
export function ownStaffId(caller) {
  if (!caller.staffId) throw new HttpProblem(403, PROBLEM.NO_STAFF_RECORD, "This login is not linked to a staff record");
  return caller.staffId;
}
