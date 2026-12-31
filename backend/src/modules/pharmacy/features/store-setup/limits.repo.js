// Approval limits for purchase orders and stock adjustments (tables pharmacy_approval_limit and pharmacy_limit_change, slice 29, E10). A limit is never edited in place: an
// approved change ends the open row the day before the new one starts (the guards pharmacy_approval_limit_guard and pharmacy_limit_change_guard, HIS38). Money is selected as text.
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

export const KIND = "pharmacy.approval_limit_change";

/** The limit rows in force today, every role and scope: [{ roleCode, roleName, scope, maxPaise | null, since, validTo }]. */
export async function currentLimits(db) {
  const rows = await db.$queryRaw`
    SELECT l.role_code AS "roleCode", coalesce(r.name, l.role_code) AS "roleName", l.scope, l.max_paise::text AS max, l.valid_from::text AS since, l.valid_to::text AS "validTo"
      FROM pharmacy_approval_limit l LEFT JOIN role r ON r.code = l.role_code
     WHERE l.valid_from <= hospital_today() AND (l.valid_to IS NULL OR l.valid_to >= hospital_today())
     ORDER BY l.role_code, l.scope`;
  return rows.map((r) => ({ roleCode: r.roleCode, roleName: r.roleName, scope: r.scope, maxPaise: r.max === null ? null : fromDbPaise(r.max), since: r.since, validTo: r.validTo }));
}

/** The open (not ended) limit row of one role and scope, locked FOR UPDATE: { id, maxPaise | null, validFrom, createdAt } or null. */
export async function lockOpen(tx, roleCode, scope) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, max_paise::text AS max, valid_from::text AS "validFrom", created_at AS "createdAt" FROM pharmacy_approval_limit
     WHERE role_code = ${roleCode} AND scope = ${scope} AND valid_to IS NULL FOR UPDATE`;
  return r ? { id: r.id, maxPaise: r.max === null ? null : fromDbPaise(r.max), validFrom: r.validFrom, createdAt: r.createdAt } : null;
}

/** The open limit row without the lock. */
export async function openOf(db, roleCode, scope) {
  const [r] = await db.$queryRaw`
    SELECT max_paise::text AS max, valid_from::text AS "validFrom", created_at AS "createdAt" FROM pharmacy_approval_limit WHERE role_code = ${roleCode} AND scope = ${scope} AND valid_to IS NULL`;
  return r ? { maxPaise: r.max === null ? null : fromDbPaise(r.max), validFrom: r.validFrom, createdAt: r.createdAt } : null;
}

export async function roleByCode(db, code) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, code, name FROM role WHERE code = ${code}`;
  return r ?? null;
}

export async function insertChange(tx, { roleCode, scope, maxPaise, validFrom, reason }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO pharmacy_limit_change (role_code, scope, max_paise, valid_from, reason)
    VALUES (${roleCode}, ${scope}, ${maxPaise === null ? null : toDbPaise(maxPaise)}, ${validFrom}::date, ${reason}) RETURNING id::text AS id`;
  return r.id;
}

export async function changeById(db, id) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id, role_code AS "roleCode", scope, max_paise::text AS max, valid_from::text AS "validFrom", reason, status, version, created_at AS "createdAt"
      FROM pharmacy_limit_change WHERE id = ${id}::uuid`;
  return r ? { id: r.id, roleCode: r.roleCode, scope: r.scope, maxPaise: r.max === null ? null : fromDbPaise(r.max), validFrom: r.validFrom, reason: r.reason, status: r.status, version: r.version, createdAt: r.createdAt } : null;
}

export async function lockChange(tx, id) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, status FROM pharmacy_limit_change WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

export function setChangeStatus(tx, { id, status }) {
  return tx.$executeRaw`UPDATE pharmacy_limit_change SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

/** The day the new limit starts: the later of the change's date and today. */
export async function startDay(db, validFrom) {
  const [r] = await db.$queryRaw`SELECT greatest(${validFrom}::date, hospital_today())::text AS day`;
  return r.day;
}

export function endLimit(tx, { id, day }) {
  return tx.$executeRaw`UPDATE pharmacy_approval_limit SET valid_to = ${day}::date - 1 WHERE id = ${id}::uuid AND valid_to IS NULL`;
}

export function startLimit(tx, { roleCode, scope, maxPaise, day, changeId }) {
  return tx.$executeRaw`
    INSERT INTO pharmacy_approval_limit (role_code, scope, max_paise, valid_from, change_id)
    VALUES (${roleCode}, ${scope}, ${maxPaise === null ? null : toDbPaise(maxPaise)}, ${day}::date, ${changeId}::uuid)`;
}

/** The pending changes with the approval request, the role, the limit now and the proposer. */
export async function pendingChanges(db) {
  const rows = await db.$queryRaw`
    SELECT c.id::text AS id, ar.id::text AS "approvalRequestId", c.role_code AS "roleCode", coalesce(r.name, c.role_code) AS "roleName", c.scope, c.max_paise::text AS proposed,
           c.valid_from::text AS "validFrom", c.reason, c.created_at AS "proposedAt", coalesce(his_user_staff_id(c.created_by_id)::text, c.created_by_id::text) AS "staffId",
           coalesce(his_user_staff_name(c.created_by_id), u.display_name) AS "fullName",
           (SELECT true FROM pharmacy_approval_limit l WHERE l.role_code = c.role_code AND l.scope = c.scope AND l.valid_to IS NULL) AS "currentExists",
           (SELECT l.max_paise::text FROM pharmacy_approval_limit l WHERE l.role_code = c.role_code AND l.scope = c.scope AND l.valid_to IS NULL) AS current
      FROM pharmacy_limit_change c JOIN app_user u ON u.id = c.created_by_id LEFT JOIN role r ON r.code = c.role_code
      JOIN approval_request ar ON ar.kind = ${KIND} AND ar.subject_id = c.id
     WHERE c.status = 'PENDING' ORDER BY c.created_at, c.id`;
  return rows.map((r) => ({
    approvalRequestId: r.approvalRequestId,
    roleCode: r.roleCode,
    roleName: r.roleName,
    scope: r.scope,
    currentExists: r.currentExists === true,
    currentMaxPaise: r.current === null ? null : fromDbPaise(r.current),
    proposedMaxPaise: r.proposed === null ? null : fromDbPaise(r.proposed),
    validFrom: r.validFrom,
    reason: r.reason,
    proposedBy: { staffId: r.staffId, fullName: r.fullName },
    proposedAt: r.proposedAt.toISOString(),
  }));
}

export async function pendingOf(db, roleCode, scope) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, ar.id::text AS "approvalRequestId" FROM pharmacy_limit_change c LEFT JOIN approval_request ar ON ar.kind = ${KIND} AND ar.subject_id = c.id
     WHERE c.role_code = ${roleCode} AND c.scope = ${scope} AND c.status = 'PENDING'`;
  return r ?? null;
}
