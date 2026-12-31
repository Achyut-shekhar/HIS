// The database's own guarantees for logins, role grants and two-step login
// (migration admin_logins_two_step), tried directly as the app role and as
// the owner: nobody grants themselves a role; one live grant per user, role
// and unit; a grant is revoked once, a recovery code used once, and a login
// challenge's attempts only count up, to at most 5. The API refuses each of
// these first and explains it; these rules are the backstop.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "#platform/db/client.js";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { SEED_ROLES } from "#platform/seed/platform-seed.js";
import { addVerifiedRegistration, createStaffUser, createUnit, ownerClient, setGrantExpiry, testDb } from "./helpers.js";

let prisma;
let app;
let owner;
let roles;

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 2 });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  owner = await ownerClient();
  const rows = await prisma.role.findMany({ select: { id: true, code: true } });
  roles = Object.fromEntries(rows.map((r) => [r.code, r.id]));
});

afterAll(async () => {
  await prisma.$disconnect();
  await app.end();
  await owner.end();
});

/**
 * `sql` on `client` in one transaction with app.user_id = userId, committed.
 * Resolves to { rows, error: null } or { rows: null, error: { code, constraint } }.
 */
async function inTx(client, userId, sql, params = []) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const { rows } = await client.query(sql, params);
    await client.query("COMMIT");
    return { rows, error: null };
  } catch (e) {
    await client.query("ROLLBACK");
    return { rows: null, error: { code: e.code, constraint: e.constraint ?? null } };
  }
}
/** As his_app (the API's role), acting as `userId`. */
const asApp = (userId, sql, params) => inTx(app, userId, sql, params);
/** As the owner (migrations, or someone with the owner's password), acting as `userId`. */
const asOwner = (userId, sql, params) => inTx(owner, userId, sql, params);
/** The error of a statement, or null. */
const errorOf = async (result) => (await result).error;
/** The rows of a statement that must succeed. */
async function ok(result) {
  const { rows, error } = await result;
  if (error) throw new Error(`expected success, got ${error.code} ${error.constraint ?? ""}`);
  return rows;
}

const newUser = async () => (await createStaffUser(prisma, { roles: [] })).id;
/** A login whose staff record holds current MEDICAL and PHARMACY registrations, so doctor and pharmacist may be granted (HIS10). */
async function newClinician() {
  const id = await newUser();
  const { staffId } = await prisma.user.findUniqueOrThrow({ where: { id }, select: { staffId: true } });
  for (const profession of ["MEDICAL", "PHARMACY"]) await addVerifiedRegistration(prisma, staffId, profession);
  return id;
}
const ARGON = () => `$argon2id$v=19$m=19456,t=2,p=1$${randomBytes(16).toString("base64")}$${randomBytes(32).toString("base64")}`;
const TOKEN = () => randomBytes(32).toString("hex");

/** A grant made by the system user; returns its id. */
async function grant(userId, roleCode, { unitId = null, expiresAt = null, by = SYSTEM_USER_ID } = {}) {
  const rows = await ok(
    asApp(by, "INSERT INTO user_role (user_id, role_id, unit_id, expires_at) VALUES ($1, $2, $3, $4) RETURNING id::text AS id", [
      userId,
      roles[roleCode],
      unitId,
      expiresAt,
    ]),
  );
  return rows[0].id;
}
const insertGrant = (by, userId, roleCode, unitId = null) =>
  asApp(by, "INSERT INTO user_role (user_id, role_id, unit_id) VALUES ($1, $2, $3)", [userId, roles[roleCode], unitId]);
const revoke = (id, by = SYSTEM_USER_ID) => asApp(by, "UPDATE user_role SET revoked_at = now() WHERE id = $1", [id]);

describe("a role grant (user_role)", () => {
  describe("never to yourself (HIS07)", () => {
    it("the app cannot grant the acting user a role, hospital-wide or for a unit", async () => {
      const user = await newUser();
      const unit = await createUnit(prisma);
      expect(await errorOf(insertGrant(user, user, "cashier"))).toMatchObject({ code: "HIS07" });
      expect(await errorOf(insertGrant(user, user, "cashier", unit.id))).toMatchObject({ code: "HIS07" });
      expect(await prisma.userRole.count({ where: { userId: user } })).toBe(0);
    });

    it("nor can the owner: the rule is a trigger, not a privilege", async () => {
      const user = await newUser();
      expect(await errorOf(asOwner(user, "INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [user, roles.it_admin]))).toMatchObject({
        code: "HIS07",
      });
    });

    it("another user may grant it (the control)", async () => {
      const user = await newUser();
      const admin = await newUser();
      expect(await errorOf(insertGrant(admin, user, "cashier"))).toBeNull();
    });
  });

  describe("one live grant per user, role and unit", () => {
    it("a second hospital-wide grant of the same role is refused; after a revoke it may be granted again", async () => {
      const user = await newUser();
      const first = await grant(user, "cashier");
      expect(await errorOf(insertGrant(SYSTEM_USER_ID, user, "cashier"))).toEqual({ code: "23505", constraint: "user_role_one_live_hospital_wide" });
      expect(await errorOf(revoke(first))).toBeNull();
      expect(await errorOf(insertGrant(SYSTEM_USER_ID, user, "cashier"))).toBeNull();
      expect(await prisma.userRole.count({ where: { userId: user, revokedAt: null } })).toBe(1);
    });

    it("a second grant of the same role for the same unit is refused; another unit, or hospital-wide, is not", async () => {
      const user = await newClinician();
      const [a, b] = [await createUnit(prisma), await createUnit(prisma)];
      const first = await grant(user, "doctor", { unitId: a.id });
      expect(await errorOf(insertGrant(SYSTEM_USER_ID, user, "doctor", a.id))).toEqual({ code: "23505", constraint: "user_role_one_live_per_unit" });
      expect(await errorOf(insertGrant(SYSTEM_USER_ID, user, "doctor", b.id))).toBeNull();
      expect(await errorOf(insertGrant(SYSTEM_USER_ID, user, "doctor"))).toBeNull();
      expect(await errorOf(revoke(first))).toBeNull();
      expect(await errorOf(insertGrant(SYSTEM_USER_ID, user, "doctor", a.id))).toBeNull();
    });

    it("an expired grant that was never revoked still counts: revoke it first", async () => {
      const user = await newClinician();
      const id = await grant(user, "pharmacist");
      await setGrantExpiry(id, new Date(Date.now() - 60_000));
      expect(await errorOf(insertGrant(SYSTEM_USER_ID, user, "pharmacist"))).toMatchObject({ code: "23505" });
      expect(await errorOf(revoke(id))).toBeNull();
      expect(await errorOf(insertGrant(SYSTEM_USER_ID, user, "pharmacist"))).toBeNull();
    });

    it("two different roles are two grants", async () => {
      const user = await newUser();
      await grant(user, "cashier");
      expect(await errorOf(insertGrant(SYSTEM_USER_ID, user, "front_office"))).toBeNull();
    });
  });

  describe("revoked once (HIS08)", () => {
    it("a revoked grant cannot be revoked again at another time, nor restored", async () => {
      const user = await newUser();
      const id = await grant(user, "cashier");
      expect(await errorOf(revoke(id))).toBeNull();
      expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE user_role SET revoked_at = revoked_at + interval '1 hour' WHERE id = $1", [id]))).toMatchObject({
        code: "HIS08",
      });
      expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE user_role SET revoked_at = NULL WHERE id = $1", [id]))).toMatchObject({ code: "HIS08" });
      expect(await errorOf(asOwner(SYSTEM_USER_ID, "UPDATE user_role SET revoked_at = NULL WHERE id = $1", [id]))).toMatchObject({ code: "HIS08" });
      // Writing the same value back is no change (the API's lock-and-check may do that).
      expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE user_role SET revoked_at = revoked_at WHERE id = $1", [id]))).toBeNull();
    });

    it("a new grant is never already revoked", async () => {
      const user = await newUser();
      expect(
        await errorOf(asApp(SYSTEM_USER_ID, "INSERT INTO user_role (user_id, role_id, revoked_at) VALUES ($1, $2, now())", [user, roles.cashier])),
      ).toMatchObject({ code: "HIS08" });
    });

    it("a grant keeps its user, role and unit, even for the owner", async () => {
      const user = await newUser();
      const other = await newUser();
      const unit = await createUnit(prisma);
      const id = await grant(user, "cashier");
      for (const [sql, params] of [
        ["UPDATE user_role SET user_id = $2 WHERE id = $1", [id, other]],
        ["UPDATE user_role SET role_id = $2 WHERE id = $1", [id, roles.doctor]],
        ["UPDATE user_role SET unit_id = $2 WHERE id = $1", [id, unit.id]],
        ["UPDATE user_role SET id = gen_random_uuid() WHERE id = $1", [id]],
      ]) {
        expect(await errorOf(asOwner(SYSTEM_USER_ID, sql, params)), sql).toMatchObject({ code: "HIS08" });
        expect(await errorOf(asApp(SYSTEM_USER_ID, sql, params)), sql).toMatchObject({ code: "42501" });
      }
    });
  });

  describe("an expiry after the grant", () => {
    it("refuses an expiry at or before the time of the grant (database time)", async () => {
      const user = await newUser();
      const insert = (expires) => asApp(SYSTEM_USER_ID, `INSERT INTO user_role (user_id, role_id, expires_at) VALUES ($1, $2, ${expires})`, [user, roles.cashier]);
      const refused = { code: "23514", constraint: "user_role_expiry_after_grant" };
      expect(await errorOf(insert("now() - interval '1 second'"))).toEqual(refused);
      expect(await errorOf(insert("now()"))).toEqual(refused); // now() is the grant's own created_at
      expect(await errorOf(insert("now() + interval '1 millisecond'"))).toBeNull();
    });

    it("an expiry cannot be moved before the grant either (the owner; the app may not edit an expiry at all)", async () => {
      const user = await newUser();
      const id = await grant(user, "cashier");
      expect(await errorOf(asOwner(SYSTEM_USER_ID, "UPDATE user_role SET expires_at = created_at WHERE id = $1", [id]))).toEqual({
        code: "23514",
        constraint: "user_role_expiry_after_grant",
      });
      expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE user_role SET expires_at = NULL WHERE id = $1", [id]))).toMatchObject({ code: "42501" });
    });
  });

  it("is audited in full, attributed to the user who acted", async () => {
    const user = await newUser();
    const admin = await newUser();
    const id = await grant(user, "cashier", { by: admin });
    await ok(revoke(id, admin));
    const { rows } = await owner.query("SELECT action, user_id::text AS by, changed_fields FROM audit_event WHERE row_id = $1 ORDER BY occurred_at, action", [id]);
    expect(rows.map((r) => [r.action, r.by])).toEqual([
      ["INSERT", admin],
      ["UPDATE", admin],
    ]);
    expect(rows[1].changed_fields).toEqual(expect.arrayContaining(["revoked_at"]));
  });
});

describe("a recovery code (user_recovery_code)", () => {
  async function newCode(userId) {
    const rows = await ok(asApp(userId, "INSERT INTO user_recovery_code (user_id, code_hash) VALUES ($1, $2) RETURNING id::text AS id", [userId, ARGON()]));
    return rows[0].id;
  }
  const use = (id, at = "now()") => asApp(SYSTEM_USER_ID, `UPDATE user_recovery_code SET used_at = ${at} WHERE id = $1`, [id]);

  it("stores only an argon2id hash, never a code as typed", async () => {
    const user = await newUser();
    for (const hash of ["ABCDE-FGHIJ", "ABCDEFGHIJ", "$argon2i$v=19$m=1,t=1,p=1$x$y", "$2b$10$abcdefghijklmnopqrstuv", "", " $argon2id$x"]) {
      expect(
        await errorOf(asApp(user, "INSERT INTO user_recovery_code (user_id, code_hash) VALUES ($1, $2)", [user, hash])),
        JSON.stringify(hash),
      ).toEqual({ code: "23514", constraint: "user_recovery_code_hash_argon2id" });
    }
    expect(await newCode(user)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("is used once and stays used (HIS08), for the app and the owner alike", async () => {
    const user = await newUser();
    const id = await newCode(user);
    expect(await errorOf(use(id))).toBeNull();
    expect(await errorOf(use(id, "now() + interval '1 minute'"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(use(id, "NULL"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asOwner(SYSTEM_USER_ID, "UPDATE user_recovery_code SET used_at = NULL WHERE id = $1", [id]))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(use(id, "used_at"))).toBeNull(); // the same value back is no change
  });

  it("is created unused, and keeps its user and hash", async () => {
    const user = await newUser();
    expect(
      await errorOf(asApp(user, "INSERT INTO user_recovery_code (user_id, code_hash, used_at) VALUES ($1, $2, now())", [user, ARGON()])),
    ).toMatchObject({ code: "HIS08" });
    const id = await newCode(user);
    const other = await newUser();
    for (const [sql, params] of [
      ["UPDATE user_recovery_code SET code_hash = $2 WHERE id = $1", [id, ARGON()]],
      ["UPDATE user_recovery_code SET user_id = $2 WHERE id = $1", [id, other]],
    ]) {
      expect(await errorOf(asOwner(SYSTEM_USER_ID, sql, params)), sql).toMatchObject({ code: "HIS08" });
      expect(await errorOf(asApp(SYSTEM_USER_ID, sql, params)), sql).toMatchObject({ code: "42501" });
    }
  });

  it("its audit rows name the fields, never the hash", async () => {
    const user = await newUser();
    const hash = ARGON();
    const rows = await ok(asApp(user, "INSERT INTO user_recovery_code (user_id, code_hash) VALUES ($1, $2) RETURNING id::text AS id", [user, hash]));
    await ok(use(rows[0].id));
    const audit = await owner.query("SELECT action, changed_fields, row_to_json(a)::text AS raw FROM audit_event a WHERE row_id = $1 ORDER BY occurred_at, action", [rows[0].id]);
    expect(audit.rows.map((r) => r.action)).toEqual(["INSERT", "UPDATE"]);
    expect(audit.rows[1].changed_fields).toEqual(expect.arrayContaining(["used_at"]));
    for (const r of audit.rows) expect(r.raw).not.toContain(hash.split("$").at(-1));
  });
});

describe("two-step login enrolment (user_mfa)", () => {
  const insert = (userId, secret, lastStep = null) =>
    asApp(userId, "INSERT INTO user_mfa (user_id, secret_enc, last_step) VALUES ($1, $2, $3)", [userId, secret, lastStep]);

  it("one row per user; last_step is never negative", async () => {
    const user = await newUser();
    expect(await errorOf(insert(user, randomBytes(60), -1))).toEqual({ code: "23514", constraint: "user_mfa_last_step_nonneg" });
    expect(await errorOf(insert(user, randomBytes(60), null))).toBeNull();
    expect(await errorOf(insert(user, randomBytes(60)))).toMatchObject({ code: "23505" });
    expect(await errorOf(asApp(user, "UPDATE user_mfa SET last_step = -5 WHERE user_id = $1", [user]))).toEqual({
      code: "23514",
      constraint: "user_mfa_last_step_nonneg",
    });
    expect(await errorOf(asApp(user, "UPDATE user_mfa SET last_step = 0 WHERE user_id = $1", [user]))).toBeNull();
    expect(await errorOf(asApp(user, "UPDATE user_mfa SET last_step = -1 WHERE user_id = $1", [user]))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asApp(user, "UPDATE user_mfa SET last_step = 60000000, enabled_at = now() WHERE user_id = $1", [user]))).toBeNull();
  });

  it("belongs to one existing login, and never moves to another", async () => {
    expect(await errorOf(insert(randomUUID(), randomBytes(60)))).toMatchObject({ code: "23503" });
    const user = await newUser();
    await ok(insert(user, randomBytes(60)));
    expect(await errorOf(asApp(user, "UPDATE user_mfa SET user_id = $2 WHERE user_id = $1", [user, await newUser()]))).toMatchObject({
      code: "42501",
    });
  });

  it("its audit rows never hold the encrypted secret", async () => {
    const user = await newUser();
    const secret = randomBytes(60);
    await ok(insert(user, secret));
    const next = randomBytes(60);
    await ok(asApp(user, "UPDATE user_mfa SET secret_enc = $2 WHERE user_id = $1", [user, next]));
    const audit = await owner.query("SELECT action, changed_fields, row_to_json(a)::text AS raw FROM audit_event a WHERE table_name = 'user_mfa' AND row_id = $1", [user]);
    expect(audit.rows.map((r) => r.action).sort()).toEqual(["INSERT", "UPDATE"]);
    for (const r of audit.rows) {
      for (const bytes of [secret, next]) {
        expect(r.raw).not.toContain(bytes.toString("hex"));
        expect(r.raw).not.toContain(bytes.toString("base64").slice(0, 40));
      }
    }
  });
});

describe("a login challenge (login_challenge)", () => {
  async function newChallenge(userId, { token = TOKEN() } = {}) {
    const rows = await ok(
      asApp(
        SYSTEM_USER_ID,
        "INSERT INTO login_challenge (token_hash, user_id, ip, expires_at) VALUES ($1, $2, '192.0.2.10', now() + interval '5 minutes') RETURNING id::text AS id",
        [token, userId],
      ),
    );
    return rows[0].id;
  }
  const set = (id, assignments) => asApp(SYSTEM_USER_ID, `UPDATE login_challenge SET ${assignments} WHERE id = $1`, [id]);

  it("allows at most 5 attempts", async () => {
    const id = await newChallenge(await newUser());
    for (let n = 1; n <= 5; n++) expect(await errorOf(set(id, "attempts = attempts + 1")), `attempt ${n}`).toBeNull();
    expect(await errorOf(set(id, "attempts = attempts + 1"))).toEqual({ code: "23514", constraint: "login_challenge_attempts_range" });
    expect((await owner.query("SELECT attempts FROM login_challenge WHERE id = $1", [id])).rows[0].attempts).toBe(5);
  });

  it("a jump past 5 is refused too", async () => {
    const id = await newChallenge(await newUser());
    expect(await errorOf(set(id, "attempts = 6"))).toEqual({ code: "23514", constraint: "login_challenge_attempts_range" });
    expect(await errorOf(set(id, "attempts = 2147483647"))).toEqual({ code: "23514", constraint: "login_challenge_attempts_range" });
  });

  it("attempts only count up (HIS08)", async () => {
    const id = await newChallenge(await newUser());
    await ok(set(id, "attempts = 3"));
    expect(await errorOf(set(id, "attempts = 2"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(set(id, "attempts = 0"))).toMatchObject({ code: "HIS08" });
  });

  it("is created with no attempts and unused", async () => {
    const user = await newUser();
    for (const extra of ["attempts = 1", "consumed_at = now()", "attempts = -1"]) {
      const [col, val] = extra.split(" = ");
      expect(
        await errorOf(
          asApp(
            SYSTEM_USER_ID,
            `INSERT INTO login_challenge (token_hash, user_id, expires_at, ${col}) VALUES ($1, $2, now() + interval '5 minutes', ${val})`,
            [TOKEN(), user],
          ),
        ),
        extra,
      ).toMatchObject({ code: "HIS08" });
    }
  });

  it("once used, it never changes again (HIS08)", async () => {
    const id = await newChallenge(await newUser());
    await ok(set(id, "attempts = 1, consumed_at = now()"));
    expect(await errorOf(set(id, "attempts = attempts + 1"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(set(id, "consumed_at = NULL"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(set(id, "consumed_at = consumed_at + interval '1 second'"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(set(id, "consumed_at = consumed_at, attempts = attempts"))).toBeNull();
  });

  it("keeps its token, user, address and expiry, even for the owner", async () => {
    const id = await newChallenge(await newUser());
    const other = await newUser();
    for (const [sql, params] of [
      ["UPDATE login_challenge SET token_hash = $2 WHERE id = $1", [id, TOKEN()]],
      ["UPDATE login_challenge SET user_id = $2 WHERE id = $1", [id, other]],
      ["UPDATE login_challenge SET ip = '198.51.100.1' WHERE id = $1", [id]],
      ["UPDATE login_challenge SET expires_at = expires_at + interval '1 hour' WHERE id = $1", [id]],
    ]) {
      expect(await errorOf(asOwner(SYSTEM_USER_ID, sql, params)), sql).toMatchObject({ code: "HIS08" });
      expect(await errorOf(asApp(SYSTEM_USER_ID, sql, params)), sql).toMatchObject({ code: "42501" });
    }
  });

  it("stores only a SHA-256 in lower-case hex, and each token once", async () => {
    const user = await newUser();
    const insert = (token) =>
      asApp(SYSTEM_USER_ID, "INSERT INTO login_challenge (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '5 minutes')", [token, user]);
    for (const token of [TOKEN().toUpperCase(), `${TOKEN().slice(0, 63)}g`, randomBytes(32).toString("base64").padEnd(64, "=")]) {
      expect(await errorOf(insert(token)), token).toEqual({ code: "23514", constraint: "login_challenge_hash_hex" });
    }
    const token = TOKEN();
    expect(await errorOf(insert(token))).toBeNull();
    expect(await errorOf(insert(token))).toEqual({ code: "23505", constraint: "login_challenge_token_hash_key" });
  });

  it("is stamped but not audited (short-lived login state, like a session)", async () => {
    const id = await newChallenge(await newUser());
    await ok(set(id, "attempts = 1"));
    expect((await owner.query("SELECT count(*)::int AS n FROM audit_event WHERE row_id = $1", [id])).rows[0].n).toBe(0);
    const { rows } = await owner.query("SELECT created_by_id::text AS by, updated_by_id::text AS upd FROM login_challenge WHERE id = $1", [id]);
    expect(rows[0]).toEqual({ by: SYSTEM_USER_ID, upd: SYSTEM_USER_ID });
  });
});

describe("the designation-role map (designation_role)", () => {
  it("the app may add a pair but never change or remove one", async () => {
    const [designation] = (await owner.query("SELECT id::text AS id FROM designation WHERE code = 'HR_EXEC'")).rows;
    const pair = [designation.id, roles.cashier];
    try {
      expect(await errorOf(asApp(SYSTEM_USER_ID, "INSERT INTO designation_role (designation_id, role_id) VALUES ($1, $2)", pair))).toBeNull();
      expect(await errorOf(asApp(SYSTEM_USER_ID, "INSERT INTO designation_role (designation_id, role_id) VALUES ($1, $2)", pair))).toMatchObject({
        code: "23505",
      });
      expect(
        await errorOf(asApp(SYSTEM_USER_ID, "UPDATE designation_role SET role_id = $3 WHERE designation_id = $1 AND role_id = $2", [...pair, roles.doctor])),
      ).toMatchObject({ code: "42501" });
      expect(await errorOf(asApp(SYSTEM_USER_ID, "DELETE FROM designation_role WHERE designation_id = $1 AND role_id = $2", pair))).toMatchObject({
        code: "42501",
      });
    } finally {
      await owner.query("DELETE FROM designation_role WHERE designation_id = $1 AND role_id = $2", pair);
    }
  });
});

describe("roles that require two-step login", () => {
  it("it_admin requires it; a new role does not unless it says so", async () => {
    const { rows } = await owner.query("SELECT code, requires_two_factor FROM role WHERE code = 'it_admin'");
    expect(rows).toEqual([{ code: "it_admin", requires_two_factor: true }]);
    const code = `t_${randomUUID().slice(0, 8)}`;
    const [created] = await ok(asApp(SYSTEM_USER_ID, "INSERT INTO role (code, name) VALUES ($1, 'Test role') RETURNING requires_two_factor", [code]));
    expect(created.requires_two_factor).toBe(false);
  });
});

describe("a session's re-authentication time (session.reauth_at)", () => {
  it("is a nullable timestamptz (older sessions have none) that his_report cannot read", async () => {
    const { rows } = await owner.query(
      "SELECT is_nullable, data_type FROM information_schema.columns WHERE table_name = 'session' AND column_name = 'reauth_at'",
    );
    expect(rows).toEqual([{ is_nullable: "YES", data_type: "timestamp with time zone" }]);
    const priv = await owner.query("SELECT has_column_privilege('his_report', 'public.session', 'reauth_at', 'SELECT') AS ok");
    expect(priv.rows[0].ok).toBe(false);
  });
});

// Migration staff_update_columns: HR edits a staff record's name,
// designation, department and status (PATCH /hr/staff/:id); the employee
// number and the joining date never change, and the last working date is
// the staff exit's (a later slice).
describe("staff updates", () => {
  async function staffRow() {
    const user = await createStaffUser(prisma, { roles: [] });
    return (await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { staffId: true } })).staffId;
  }

  it("the app may change the name, designation, department, status and version, and lock the row", async () => {
    const id = await staffRow();
    const [designation] = (await owner.query("SELECT id::text AS id FROM designation WHERE code = 'HR_EXEC'")).rows;
    const [department] = (await owner.query("SELECT id::text AS id FROM department WHERE code = 'HR'")).rows;
    for (const [sql, params] of [
      ["UPDATE staff SET full_name = 'Renamed Person' WHERE id = $1", [id]],
      ["UPDATE staff SET designation_id = $2 WHERE id = $1", [id, designation.id]],
      ["UPDATE staff SET department_id = $2 WHERE id = $1", [id, department.id]],
      ["UPDATE staff SET status = 'NOTICE', version = version + 1 WHERE id = $1", [id]],
      ["SELECT id FROM staff WHERE id = $1 FOR UPDATE", [id]],
    ]) {
      expect(await errorOf(asApp(SYSTEM_USER_ID, sql, params)), sql).toBeNull();
    }
    const { rows } = await owner.query("SELECT full_name, status::text AS status, version, updated_by_id::text AS by FROM staff WHERE id = $1", [id]);
    expect(rows).toEqual([{ full_name: "Renamed Person", status: "NOTICE", version: 1, by: SYSTEM_USER_ID }]);
  });

  it("the app may not change the employee number, the joining date or the stamps (the last working date is the exit's: HIS40 without one)", async () => {
    const id = await staffRow();
    const before = (await owner.query("SELECT employee_no, joined_on::text AS joined_on FROM staff WHERE id = $1", [id])).rows[0];
    for (const [sql, params] of [
      ["UPDATE staff SET employee_no = $2 WHERE id = $1", [id, `X-${randomUUID().slice(0, 8)}`.toUpperCase()]],
      ["UPDATE staff SET joined_on = '2020-01-01' WHERE id = $1", [id]],
      ["UPDATE staff SET created_by_id = $2 WHERE id = $1", [id, SYSTEM_USER_ID]],
      ["UPDATE staff SET full_name = 'Both At Once', employee_no = 'BOTH-1' WHERE id = $1", [id]],
    ]) {
      expect(await errorOf(asApp(SYSTEM_USER_ID, sql, params)), sql).toMatchObject({ code: "42501" });
    }
    const after = (await owner.query("SELECT employee_no, joined_on::text AS joined_on, full_name FROM staff WHERE id = $1", [id])).rows[0];
    expect(after).toMatchObject(before);
    expect(after.full_name).not.toBe("Both At Once");
    // The last working date follows an open exit only (slice 31): alone it is refused by the guard.
    expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE staff SET last_working_date = '2026-12-31' WHERE id = $1", [id]))).toMatchObject({ code: "HIS40" });
    // Nor delete it (never granted).
    expect(await errorOf(asApp(SYSTEM_USER_ID, "DELETE FROM staff WHERE id = $1", [id]))).toMatchObject({ code: "42501" });
  });
});

describe("privileged roles and privileged access requests", () => {
  it("it_admin, hr_manager, hr_executive and billing_head require approval; his_app cannot turn it off (HIS08)", async () => {
    // Only the seeded roles: other test files on this worker may have made test roles that need approval.
    const seeded = SEED_ROLES.map((r) => r.code);
    const { rows } = await owner.query("SELECT code FROM role WHERE grant_needs_approval AND code = ANY($1) ORDER BY code", [seeded]);
    expect(rows.map((r) => r.code)).toEqual(["billing_head", "hr_executive", "hr_manager", "it_admin"]);
    const code = `p_${randomUUID().slice(0, 8)}`;
    const [created] = await ok(asApp(SYSTEM_USER_ID, "INSERT INTO role (code, name) VALUES ($1, 'Plain role') RETURNING grant_needs_approval", [code]));
    expect(created.grant_needs_approval).toBe(false);
    expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE role SET grant_needs_approval = false WHERE code = 'it_admin'"))).toMatchObject({ code: "HIS08" });
    expect((await owner.query("SELECT grant_needs_approval FROM role WHERE code = 'it_admin'")).rows[0].grant_needs_approval).toBe(true);
  });

  it("privileged_access_request enforces shape and expiry CHECKs, is frozen (HIS08), and his_report cannot read it", async () => {
    const target = await newUser();
    const unit = await createUnit(prisma);
    // GRANT_ROLE needs role_id; resets reject role_id, unit_id or expires_at.
    expect(
      await errorOf(asApp(SYSTEM_USER_ID, "INSERT INTO privileged_access_request (action, target_user_id) VALUES ('GRANT_ROLE', $1)", [target])),
    ).toMatchObject({ code: "23514", constraint: "privileged_access_request_shape" });
    expect(
      await errorOf(
        asApp(SYSTEM_USER_ID, "INSERT INTO privileged_access_request (action, target_user_id, role_id) VALUES ('RESET_PASSWORD', $1, $2)", [
          target,
          roles.it_admin,
        ]),
      ),
    ).toMatchObject({ code: "23514", constraint: "privileged_access_request_shape" });
    expect(
      await errorOf(
        asApp(SYSTEM_USER_ID, "INSERT INTO privileged_access_request (action, target_user_id, unit_id) VALUES ('RESET_TWO_STEP', $1, $2)", [target, unit.id]),
      ),
    ).toMatchObject({ code: "23514", constraint: "privileged_access_request_shape" });
    expect(
      await errorOf(
        asApp(
          SYSTEM_USER_ID,
          "INSERT INTO privileged_access_request (action, target_user_id, role_id, expires_at) VALUES ('GRANT_ROLE', $1, $2, now() - interval '1 second')",
          [target, roles.it_admin],
        ),
      ),
    ).toMatchObject({ code: "23514", constraint: "privileged_access_request_expiry" });

    const [created] = await ok(
      asApp(SYSTEM_USER_ID, "INSERT INTO privileged_access_request (action, target_user_id, role_id) VALUES ('GRANT_ROLE', $1, $2) RETURNING id::text AS id", [
        target,
        roles.it_admin,
      ]),
    );
    expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE privileged_access_request SET action = 'RESET_PASSWORD' WHERE id = $1", [created.id]))).toMatchObject({
      code: "42501",
    });
    expect(await errorOf(asOwner(SYSTEM_USER_ID, "UPDATE privileged_access_request SET role_id = NULL WHERE id = $1", [created.id]))).toMatchObject({
      code: "HIS08",
    });
    expect(await errorOf(asApp(SYSTEM_USER_ID, "DELETE FROM privileged_access_request WHERE id = $1", [created.id]))).toMatchObject({ code: "42501" });
    const priv = await owner.query("SELECT has_table_privilege('his_report', 'public.privileged_access_request', 'SELECT') AS ok");
    expect(priv.rows[0].ok).toBe(false);
  });
});

// Migration harden_two_step (slice A review, L1): rules that hold however
// his_app is used. The self rules compare with app.user_id, which his_app
// sets itself: they stop application bugs, not a thief with its password.
describe("two-step login that stays required (role.requires_two_factor)", () => {
  it("his_app may turn it on, never off (HIS08); the owner (a migration) may", async () => {
    const code = `r_${randomUUID().slice(0, 8)}`;
    const [role] = await ok(asApp(SYSTEM_USER_ID, "INSERT INTO role (code, name) VALUES ($1, 'Test role') RETURNING id::text AS id", [code]));
    expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE role SET requires_two_factor = true WHERE id = $1", [role.id]))).toBeNull();
    expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE role SET name = 'Renamed role' WHERE id = $1", [role.id]))).toBeNull();
    expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE role SET requires_two_factor = false WHERE id = $1", [role.id]))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE role SET requires_two_factor = false WHERE code = 'it_admin'"))).toMatchObject({ code: "HIS08" });
    expect((await owner.query("SELECT requires_two_factor FROM role WHERE id = $1", [role.id])).rows[0].requires_two_factor).toBe(true);
    expect(await errorOf(asOwner(SYSTEM_USER_ID, "UPDATE role SET requires_two_factor = false WHERE id = $1", [role.id]))).toBeNull();
  });
});

describe("only the user sets up their own two-step login (user_mfa_guard)", () => {
  const insertAs = (actor, userId) => asApp(actor, "INSERT INTO user_mfa (user_id, secret_enc) VALUES ($1, $2)", [userId, randomBytes(60)]);
  const setAs = (actor, userId, assignments, params = []) => asApp(actor, `UPDATE user_mfa SET ${assignments} WHERE user_id = $1`, [userId, ...params]);

  it("a row is made by its user only, for the app and the owner alike", async () => {
    const user = await newUser();
    expect(await errorOf(insertAs(SYSTEM_USER_ID, user))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(insertAs(await newUser(), user))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asOwner(SYSTEM_USER_ID, "INSERT INTO user_mfa (user_id, secret_enc) VALUES ($1, $2)", [user, randomBytes(60)]))).toMatchObject({
      code: "HIS08",
    });
    expect(await errorOf(insertAs(user, user))).toBeNull();
  });

  it("only the user replaces an unconfirmed secret or confirms it; a confirmed secret and its time never change", async () => {
    const user = await newUser();
    await ok(insertAs(user, user));
    expect(await errorOf(setAs(SYSTEM_USER_ID, user, "secret_enc = $2", [randomBytes(60)]))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(setAs(user, user, "secret_enc = $2", [randomBytes(60)]))).toBeNull();
    expect(await errorOf(setAs(SYSTEM_USER_ID, user, "enabled_at = now(), last_step = 100"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(setAs(user, user, "enabled_at = now(), last_step = 100"))).toBeNull();
    // Confirmed: the secret stays, even for the user; so does the time it was confirmed.
    expect(await errorOf(setAs(user, user, "secret_enc = $2", [randomBytes(60)]))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(setAs(user, user, "enabled_at = enabled_at - interval '1 day'"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asOwner(user, "UPDATE user_mfa SET secret_enc = $2 WHERE user_id = $1", [user, randomBytes(60)]))).toMatchObject({ code: "HIS08" });
  });

  it("the last accepted step only moves forward, and is cleared only with the enrolment (IT's reset), after which the user starts again", async () => {
    const user = await newUser();
    await ok(insertAs(user, user));
    await ok(setAs(user, user, "enabled_at = now(), last_step = 100"));
    expect(await errorOf(setAs(SYSTEM_USER_ID, user, "last_step = 101"))).toBeNull();
    expect(await errorOf(setAs(SYSTEM_USER_ID, user, "last_step = 100"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(setAs(user, user, "last_step = 0"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(setAs(SYSTEM_USER_ID, user, "last_step = NULL"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asOwner(SYSTEM_USER_ID, "UPDATE user_mfa SET last_step = 5 WHERE user_id = $1", [user]))).toMatchObject({ code: "HIS08" });
    // The reset: enrolment, step and pending time cleared together, by IT.
    expect(await errorOf(setAs(SYSTEM_USER_ID, user, "enabled_at = NULL, last_step = NULL, pending_until = NULL"))).toBeNull();
    // IT cannot then put a secret of its own in, or confirm one; the user can.
    expect(await errorOf(setAs(SYSTEM_USER_ID, user, "secret_enc = $2", [randomBytes(60)]))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(setAs(SYSTEM_USER_ID, user, "enabled_at = now()"))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(setAs(user, user, "secret_enc = $2", [randomBytes(60)]))).toBeNull();
    expect(await errorOf(setAs(user, user, "enabled_at = now(), last_step = 7"))).toBeNull();
  });

  it("a recovery code is made by its user only (user_recovery_code_guard)", async () => {
    const user = await newUser();
    const insert = (actor, client = app) =>
      inTx(client, actor, "INSERT INTO user_recovery_code (user_id, code_hash) VALUES ($1, $2)", [user, ARGON()]);
    expect(await errorOf(insert(SYSTEM_USER_ID))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(insert(await newUser()))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(insert(SYSTEM_USER_ID, owner))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(insert(user))).toBeNull();
  });
});

describe("a login challenge lives 5 minutes (login_challenge_short_lived)", () => {
  it("an expiry more than 5 minutes (and a minute's clock slack) after it was made is refused, for the owner too", async () => {
    const user = await newUser();
    const insert = (expiry, client = app) =>
      inTx(client, SYSTEM_USER_ID, `INSERT INTO login_challenge (token_hash, user_id, expires_at) VALUES ($1, $2, ${expiry})`, [TOKEN(), user]);
    expect(await errorOf(insert("now() + interval '6 minutes 1 second'"))).toEqual({ code: "23514", constraint: "login_challenge_short_lived" });
    expect(await errorOf(insert("now() + interval '1 day'", owner))).toEqual({ code: "23514", constraint: "login_challenge_short_lived" });
    expect(await errorOf(insert("now() + interval '6 minutes'"))).toBeNull();
    expect(await errorOf(insert("now() + interval '5 minutes'"))).toBeNull();
  });
});

// Migration harden_two_step (M2a, D1): no login both keeps staff records and
// gives out access, however the grants are combined.
describe("separation of duties (HIS09)", () => {
  /** A role holding `permissions`, made by the system user: its id. */
  async function roleWith(permissions) {
    const [role] = await ok(
      asApp(SYSTEM_USER_ID, "INSERT INTO role (code, name) VALUES ($1, 'Duty test role') RETURNING id::text AS id", [`d_${randomUUID().slice(0, 8)}`]),
    );
    for (const p of permissions) await ok(asApp(SYSTEM_USER_ID, "INSERT INTO role_permission (role_id, permission) VALUES ($1, $2)", [role.id, p]));
    return role.id;
  }
  const insertRole = (userId, roleId, { unitId = null, client = app } = {}) =>
    inTx(client, SYSTEM_USER_ID, "INSERT INTO user_role (user_id, role_id, unit_id) VALUES ($1, $2, $3)", [userId, roleId, unitId]);

  it("a grant that would combine them is refused, either way round, for any unit, for the app and the owner", async () => {
    const hr = await newUser();
    await grant(hr, "hr_executive");
    expect(await errorOf(insertGrant(SYSTEM_USER_ID, hr, "it_admin"))).toMatchObject({ code: "HIS09" });
    expect(await errorOf(insertRole(hr, roles.it_admin, { client: owner }))).toMatchObject({ code: "HIS09" });
    expect(await errorOf(insertRole(hr, await roleWith(["platform.roles.manage"])))).toMatchObject({ code: "HIS09" });

    const admin = await newUser();
    await grant(admin, "it_admin");
    const unit = await createUnit(prisma);
    expect(await errorOf(insertGrant(SYSTEM_USER_ID, admin, "hr_manager"))).toMatchObject({ code: "HIS09" });
    expect(await errorOf(insertRole(admin, await roleWith(["hr.staff.manage"]), { unitId: unit.id }))).toMatchObject({ code: "HIS09" });
    expect(await prisma.userRole.count({ where: { userId: { in: [hr, admin] } } })).toBe(2);
    // Other roles are not affected.
    expect(await errorOf(insertGrant(SYSTEM_USER_ID, admin, "cashier"))).toBeNull();
    expect(await errorOf(insertGrant(SYSTEM_USER_ID, hr, "cashier"))).toBeNull();
  });

  it("a revoked or expired grant does not count", async () => {
    const revoked = await newUser();
    await ok(revoke(await grant(revoked, "hr_executive")));
    expect(await errorOf(insertGrant(SYSTEM_USER_ID, revoked, "it_admin"))).toBeNull();

    const expired = await newUser();
    await setGrantExpiry(await grant(expired, "hr_executive"), new Date(Date.now() - 60_000));
    expect(await errorOf(insertGrant(SYSTEM_USER_ID, expired, "it_admin"))).toBeNull();
  });

  it("a role cannot gain the other duty while a live holder has the first", async () => {
    const user = await newUser();
    await grant(user, "hr_executive");
    const plain = await roleWith(["patients.patient.read"]);
    await ok(insertRole(user, plain));
    expect(await errorOf(asApp(SYSTEM_USER_ID, "INSERT INTO role_permission (role_id, permission) VALUES ($1, 'platform.users.manage')", [plain]))).toMatchObject({
      code: "HIS09",
    });
    expect(
      await errorOf(asOwner(SYSTEM_USER_ID, "UPDATE role_permission SET permission = 'platform.roles.manage' WHERE role_id = $1", [plain])),
    ).toMatchObject({ code: "HIS09" });
    // A role nobody holds with the other duty may gain it.
    const unheld = await roleWith(["patients.patient.read"]);
    expect(await errorOf(asApp(SYSTEM_USER_ID, "INSERT INTO role_permission (role_id, permission) VALUES ($1, 'platform.users.manage')", [unheld]))).toBeNull();
  });
});
