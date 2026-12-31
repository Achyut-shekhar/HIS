// The SQL of the red-flag rules (slice 36, E4): versions (append-only), the owners they name, who holds a role. No patient anywhere.
import { Prisma } from "@prisma/client";

const VERSION = Prisma.sql`
  v.id::text AS id, v.code, v.version, v.threshold, v.severity, v.owner_kind AS "ownerKind", v.owner_role_code AS "ownerRoleCode", v.owner_staff_id::text AS "ownerStaffId",
  v.enabled, v.valid_from AS "validFrom", v.reason, v.set_by_staff_id::text AS "setById"`;

/** Every version of every signal, newest first within a code (for the Red-flag rules screen). */
export function allVersions(db) {
  return db.$queryRaw`SELECT ${VERSION}, s.full_name AS "setByName" FROM mis_red_flag_rule_version v LEFT JOIN staff s ON s.id = v.set_by_staff_id ORDER BY v.code, v.version DESC`;
}

/** The version of each signal in force at `at`: the latest one valid from then or before (one row per signal that has one). */
export function versionsInForce(db, at) {
  return db.$queryRaw`
    SELECT DISTINCT ON (v.code) ${VERSION} FROM mis_red_flag_rule_version v WHERE v.valid_from <= ${at}::timestamptz ORDER BY v.code, v.version DESC`;
}

/** One version by id (the answer of a new version). */
export async function versionById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${VERSION}, s.full_name AS "setByName" FROM mis_red_flag_rule_version v LEFT JOIN staff s ON s.id = v.set_by_staff_id WHERE v.id = ${id}::uuid`;
  return row ?? null;
}

/** The newest version of a signal (any validity), or null. */
export async function latestVersion(db, code) {
  const [row] = await db.$queryRaw`SELECT ${VERSION} FROM mis_red_flag_rule_version v WHERE v.code = ${code} ORDER BY v.version DESC LIMIT 1`;
  return row ?? null;
}

/** Two changes of one signal at once queue here: the second then sees the first one's version (and is stale). Released when the transaction ends. */
export function lockSignal(tx, code) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mis.rule:${code}`}, 0))`;
}

export async function insertVersion(tx, { code, version, threshold, severity, owner, enabled, validFrom, reason, setById }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mis_red_flag_rule_version (code, version, threshold, severity, owner_kind, owner_role_code, owner_staff_id, enabled, valid_from, reason, set_by_staff_id)
    VALUES (${code}, ${version}::int, ${threshold}::int, ${severity}, ${owner.kind}, ${owner.kind === "ROLE" ? owner.roleCode : null}, ${owner.kind === "STAFF" ? owner.staffId : null}::uuid,
            ${enabled}::boolean, ${validFrom}::timestamptz, ${reason}, ${setById}::uuid)
    RETURNING id::text AS id`;
  return row.id;
}

// ---- Owners
/** The roles' names by code: Map code -> name (only the codes asked for). */
export async function roleNames(db, codes) {
  if (codes.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT code, name FROM role WHERE code = ANY(${codes}::text[])`;
  return new Map(rows.map((r) => [r.code, r.name]));
}

/** Staff names by id: Map id -> full name; and whether each has not left (ACTIVE or NOTICE). */
export async function staffNames(db, ids) {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT id::text AS id, full_name AS "fullName", status::text AS status FROM staff WHERE id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Up to `limit` current holders of a role, by name: staff who have not left, with a live login and a live grant of the role (hospital-wide or for a unit), and, for a role that needs a registration, a
 * current verified one (as at sign-in). Ordered by name then id, so the same people come first every time.
 */
export function roleHolders(db, roleCode, at, limit) {
  return db.$queryRaw`
    SELECT s.id::text AS "staffId", s.full_name AS "fullName"
      FROM staff s
     WHERE s.status IN ('ACTIVE', 'NOTICE')
       AND EXISTS (
         SELECT 1 FROM user_role ur
           JOIN role r ON r.id = ur.role_id
           JOIN app_user u ON u.id = ur.user_id AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > ${at}::timestamptz)
          WHERE u.staff_id = s.id AND r.code = ${roleCode}
            AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > ${at}::timestamptz)
            AND (r.required_profession IS NULL OR public.his_staff_has_current_registration(s.id, r.required_profession)))
     ORDER BY s.full_name, s.id LIMIT ${limit}::int`;
}

/** Whether the role exists, and whether a member of staff who has not left has this id (for a new version's owner). */
export async function roleExists(db, code) {
  const [row] = await db.$queryRaw`SELECT 1 AS ok FROM role WHERE code = ${code}`;
  return Boolean(row);
}
export async function staffIsCurrent(db, id) {
  const [row] = await db.$queryRaw`SELECT 1 AS ok FROM staff WHERE id = ${id}::uuid AND status IN ('ACTIVE', 'NOTICE')`;
  return Boolean(row);
}

/** Every role, by name (the owner picker). */
export const allRoles = (db) => db.$queryRaw`SELECT code, name FROM role ORDER BY name, code`;
/** Staff who may own a flag: active, or serving notice; by name (no contact detail). */
export const ownerStaff = (db) => db.$queryRaw`
  SELECT s.id::text AS id, s.full_name AS name, s.employee_no AS "staffNumber", d.name AS designation
    FROM staff s JOIN designation d ON d.id = s.designation_id WHERE s.status IN ('ACTIVE', 'NOTICE') ORDER BY s.full_name, s.id`;
