// Server-side role grant for bootstrapping initial administrators (spec
// section 10): runs only with database-owner credentials (MIGRATION_DATABASE_URL),
// refuses non-HUMAN logins, respects separation of duties and the
// registration a clinical role needs (R9), writes a
// privileged_grant_by_command security event and NOTIFYs active sessions.
import { withTx, SYSTEM_USER_ID } from "../db/tx.js";
import { notifyUserAccess } from "./access.js";
import { professionsHeldBy } from "./clinical.js";
import { SEPARATED_DUTIES } from "./grants.service.js";
import * as repo from "./logins.repo.js";

export const PRIVILEGED_GRANT_BY_COMMAND = "privileged_grant_by_command";

/**
 * A refusal the command explains (its message is safe to print: names and
 * rules, never a credential). Anything else is printed by its code only.
 */
export class AdminGrantRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "AdminGrantRefused";
  }
}

/** Refuses any database connection that does not own public.user_role (i.e. not MIGRATION_DATABASE_URL). */
export async function assertOwnerRole(db) {
  const [row] = await db.$queryRaw`
    SELECT pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = 'public.user_role'::regclass), 'USAGE') AS "isOwner"`;
  if (row?.isOwner !== true) {
    throw new AdminGrantRefused("admin:grant requires database owner credentials (MIGRATION_DATABASE_URL)");
  }
}

/**
 * Grants `roleCode` hospital-wide to `username` as SYSTEM_USER_ID, checking
 * owner privileges and HUMAN login kind. Idempotent when already held live.
 */
export async function grantRoleByCommand(prisma, { username, roleCode, now = () => new Date() }) {
  const cleanUser = typeof username === "string" ? username.trim().toLowerCase() : "";
  const cleanRole = typeof roleCode === "string" ? roleCode.trim() : "";
  if (!cleanUser) throw new AdminGrantRefused("--username is required");
  if (!cleanRole) throw new AdminGrantRefused("--role is required");

  await assertOwnerRole(prisma);

  const t = now();
  return withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    const user = await tx.user.findUnique({ where: { username: cleanUser }, select: { id: true, username: true, kind: true } });
    if (!user) throw new AdminGrantRefused(`No login found for username ${cleanUser}`);
    if (user.kind !== "HUMAN") throw new AdminGrantRefused(`Refusing ${cleanUser}: only HUMAN logins can be granted roles here`);

    const role = await tx.role.findUnique({ where: { code: cleanRole }, select: { id: true, code: true, name: true, requiredProfession: true } });
    if (!role) throw new AdminGrantRefused(`No role found for code ${cleanRole}`);

    const current = await repo.openGrantFor(tx, { userId: user.id, roleId: role.id, unitId: null });
    if (current && (current.expiresAt === null || current.expiresAt.getTime() > t.getTime())) {
      return { outcome: "already_held", userId: user.id, username: user.username, roleCode: role.code };
    }
    if (await repo.wouldCombineDuties(tx, { userId: user.id, roleId: role.id, at: t.toISOString(), ...SEPARATED_DUTIES })) {
      throw new AdminGrantRefused(`Refusing ${cleanUser}: granting ${cleanRole} would violate separation of duties`);
    }
    // R9, explained here before the database refuses it (HIS10, which binds the owner too).
    if (role.requiredProfession !== null && !(await professionsHeldBy(tx, user.id, t)).has(role.requiredProfession)) {
      throw new AdminGrantRefused(
        `Refusing ${cleanUser}: ${cleanRole} needs a current verified ${role.requiredProfession} registration; HR enters it on the staff record and a second person verifies it`,
      );
    }
    if (current) await repo.revokeGrant(tx, current.id, t);

    const grant = await repo.insertGrant(tx, { userId: user.id, roleId: role.id, unitId: null, expiresAt: null });
    await repo.recordSecurityEvent(tx, {
      kind: PRIVILEGED_GRANT_BY_COMMAND,
      userId: user.id,
      detail: { by: "admin:grant", grant: grant.id, role: role.id, roleCode: role.code },
    });
    await notifyUserAccess(tx, user.id);
    return { outcome: "granted", userId: user.id, username: user.username, roleCode: role.code, grantId: grant.id };
  });
}
