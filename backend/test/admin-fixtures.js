// Fixtures for the staff, logins and roles tests (Phase 0 slice A, step 2a):
// staff records without a login, test-only roles, a real LISTEN on the auth
// channel, re-authentication, and a hospital with exactly the IT
// administrators a test names. Built on helpers.js.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { AUTH_CHANNEL } from "#platform/auth/index.js";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { asSystem, nextTotpCode, ownerExec, testDb } from "./helpers.js";

/** A random tag of 6 upper-case letters, so a test's records match only its own searches. */
export function tag() {
  return Array.from(randomUUID().replaceAll("-", "").slice(0, 6), (c) => String.fromCharCode(65 + (parseInt(c, 16) % 26))).join("");
}

/** A staff record without a login (designation code, department code or null, status, employee number and name). */
export async function createStaffRecord(
  prisma,
  { designation = "CASHIER", department = "HR", status = "ACTIVE", employeeNo = `S-${tag()}${tag()}`, fullName = `Staff ${tag()} Person` } = {},
) {
  return asSystem(prisma, async (tx) => {
    const d = await tx.designation.findUniqueOrThrow({ where: { code: designation }, select: { id: true } });
    const dep = department === null ? null : await tx.department.findUniqueOrThrow({ where: { code: department }, select: { id: true } });
    return tx.staff.create({
      data: { employeeNo, fullName, designationId: d.id, departmentId: dep?.id ?? null, status, joinedOn: new Date(Date.UTC(2026, 0, 1)) },
      select: { id: true, employeeNo: true, fullName: true },
    });
  });
}

/**
 * A role made for one test, holding `permissions` (registered codes), not
 * requiring two-step login unless asked: for actors that hold an admin
 * permission without being an IT administrator. Returns { id, code }.
 */
export function createTestRole(prisma, permissions, { requiresTwoFactor = false } = {}) {
  // Digits map to distinct letters: mapping them all to "x" made "t_xxxxxxxx" about 1 in 40
  // and the codes collided now and then across a worker database.
  const code = `t_${randomUUID().slice(0, 8).replaceAll(/[0-9]/g, (d) => "ghijklmnop"[d])}`;
  return asSystem(prisma, async (tx) => {
    const role = await tx.role.create({ data: { code, name: `Test role ${code}`, requiresTwoFactor }, select: { id: true, code: true } });
    for (const permission of permissions) await tx.rolePermission.create({ data: { roleId: role.id, permission } });
    return role;
  });
}

/** Grants role `roleId` hospital-wide to `userId`, as the system user: the grant's id. */
export async function grantAsSystem(prisma, userId, roleId, { unitId = null } = {}) {
  const g = await asSystem(prisma, (tx) => tx.userRole.create({ data: { userId, roleId, unitId }, select: { id: true } }));
  return g.id;
}

/**
 * Leaves `userIds` as the only logins holding a live hospital-wide it_admin
 * grant: every other one is revoked (as the system user; nothing is
 * deleted). The last-administrator rule (D3) counts the whole hospital, and
 * other tests leave administrators behind.
 */
export async function keepOnlyAdmins(userIds) {
  await ownerExec(
    `UPDATE user_role ur SET revoked_at = now()
       FROM role r
      WHERE r.id = ur.role_id AND r.code = 'it_admin' AND ur.unit_id IS NULL AND ur.revoked_at IS NULL
        AND NOT (ur.user_id = ANY($1::uuid[]))`,
    [userIds],
  );
}

/** The kinds of the security events about `userId` written after `since`, oldest first, with their detail. */
export async function eventsOf(prisma, userId, since) {
  return prisma.securityEvent.findMany({
    where: { userId, occurredAt: { gte: since } },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    select: { kind: true, detail: true, sessionId: true },
  });
}

/**
 * A real LISTEN on the auth channel, on its own connection to the test
 * database: { payloads, waitFor(payload, ms), close() }. Every
 * notification's payload is kept, in order.
 */
export async function listenAuth() {
  const client = new pg.Client({ connectionString: testDb().appUrl });
  await client.connect();
  const payloads = [];
  client.on("notification", (msg) => {
    if (msg.channel === AUTH_CHANNEL) payloads.push(msg.payload);
  });
  await client.query(`LISTEN ${AUTH_CHANNEL}`);
  return {
    payloads,
    /** Resolves once `payload` has arrived (true), or after `ms` without it (false). */
    async waitFor(payload, ms = 2000) {
      const deadline = Date.now() + ms;
      while (!payloads.includes(payload)) {
        if (Date.now() > deadline) return false;
        await new Promise((r) => setTimeout(r, 10));
      }
      return true;
    },
    /** Round trip on the listening connection: every notification committed before this call has been delivered after it. */
    async flush() {
      await client.query("SELECT 1");
      await new Promise((r) => setTimeout(r, 50));
    },
    close: () => client.end(),
  };
}

/** POST /auth/reauth for a fixture user logged in on `browser`: the password and, when enrolled, the next code. */
export function reauth(ctx, browser, user, { code = user.totpSecret ? nextTotpCode(user.username, ctx.clock) : undefined } = {}) {
  return browser.post("/api/v1/auth/reauth", { password: user.password, ...(code === undefined ? {} : { code }) });
}

/** The system user's id (a SYSTEM login: never managed by the admin API). */
export const SYSTEM_LOGIN_ID = SYSTEM_USER_ID;

/** A login of `kind` (SERVICE or DEVICE) made as the owner: the admin API must refuse it. Returns { id, username }. */
export async function createNonHumanLogin(kind) {
  const username = `${kind.toLowerCase()}_${randomUUID().slice(0, 8)}`;
  const { rows } = await ownerExec(
    "INSERT INTO app_user (username, display_name, kind, status, must_change_password) VALUES ($1, $2, $3::platform_user_kind, 'ACTIVE', false) RETURNING id::text AS id",
    [username, `Test ${kind}`, kind],
  );
  return { id: rows[0].id, username };
}
