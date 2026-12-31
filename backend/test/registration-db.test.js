// The database's own rules for professional registrations (migration
// professional_registration; docs/decisions/0005-professional-registration.md
// section 2), tried directly as the app role and as the owner: what is
// entered never changes; a registration is verified once, by whoever approved
// its hr.professional_registration request, never by the person who entered
// it or the registered person; revoked once, only when verified, never by the
// registered person; a clinical role is granted only with a current
// registration (HIS10), "current" ending at midnight hospital time after the
// last valid day, and only while the staff member's name is the one it was
// entered under (registered_name, set by the database and frozen); and only
// the owner changes which profession a role needs.
// The API refuses each of these first and explains it; these are the backstop.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { verifiedRegistrationsOf } from "#platform/auth/auth.repo.js";
import { currentProfessions } from "#platform/authz/registrations.js";
import { createPrisma } from "#platform/db/client.js";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createNonHumanLogin, createStaffRecord } from "./admin-fixtures.js";
import { createStaffUser, ensureFixtureRegistrar, ownerClient, testDb } from "./helpers.js";

const KIND = "hr.professional_registration";

let prisma;
let app;
let owner;
let roles;
let maker; // enters registrations (HR executive)
let checker; // approves and verifies them (HR manager)
let third; // anyone else

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 2 });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  owner = await ownerClient();
  await ensureFixtureRegistrar();
  roles = Object.fromEntries((await prisma.role.findMany({ select: { id: true, code: true } })).map((r) => [r.code, r.id]));
  [maker, checker, third] = await Promise.all([newLogin(), newLogin(), newLogin()]);
});

afterAll(async () => {
  await prisma.$disconnect();
  await app.end();
  await owner.end();
});

/** A login with a staff record and no roles: { id, staffId }. */
async function newLogin() {
  const { id } = await createStaffUser(prisma, { roles: [] });
  const { staffId } = await prisma.user.findUniqueOrThrow({ where: { id }, select: { staffId: true } });
  return { id, staffId };
}

/**
 * `fn({ q, as })` on `client` in one transaction, committed: `q(sql, params)`
 * runs a statement, `as(userId)` changes the acting user. Resolves to
 * { out, error: null } or { out: null, error: { code, constraint } }.
 */
async function inTx(client, fn) {
  await client.query("BEGIN");
  try {
    const out = await fn({
      q: async (sql, params = []) => (await client.query(sql, params)).rows,
      as: (userId) => client.query("SELECT set_config('app.user_id', $1, true)", [userId]),
    });
    await client.query("COMMIT");
    return { out, error: null };
  } catch (e) {
    await client.query("ROLLBACK");
    return { out: null, error: { code: e.code, constraint: e.constraint ?? null } };
  }
}
/** One statement as `userId` on `client`. */
const one = (client, userId, sql, params) =>
  inTx(client, async ({ q, as }) => {
    await as(userId);
    return q(sql, params);
  });
const asApp = (userId, sql, params) => one(app, userId, sql, params);
const asOwner = (userId, sql, params) => one(owner, userId, sql, params);
const errorOf = async (result) => (await result).error;
async function ok(result) {
  const { out, error } = await result;
  if (error) throw new Error(`expected success, got ${error.code} ${error.constraint ?? ""}`);
  return out;
}

const regNo = () => `T-${randomUUID().slice(0, 8).toUpperCase()}`;

/** A registration entered as `by` (the app): its id. */
async function enter(by, staffId, { profession = "MEDICAL", council = "Test Medical Council", registrationNo = regNo(), registeredOn = null, validUntil = null } = {}) {
  const [row] = await ok(
    asApp(
      by,
      `INSERT INTO professional_registration (staff_id, profession, council, registration_no, registered_on, valid_until)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::text AS id`,
      [staffId, profession, council, registrationNo, registeredOn, validUntil],
    ),
  );
  return row.id;
}
/** Its verification request, made as `by`, then (unless status is PENDING) decided as `decider`: the request's id. */
async function request(regId, { by = maker.id, status = "APPROVED", decider = checker.id, kind = KIND } = {}) {
  const [row] = await ok(
    asApp(by, "INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ($1, $2, 'Test registration', $3) RETURNING id::text AS id", [
      kind,
      regId,
      "a".repeat(64),
    ]),
  );
  if (status !== "PENDING") {
    const note = status === "REJECTED" ? "Rejected by a test" : null; // a rejection carries a note
    await ok(asApp(decider, "UPDATE approval_request SET status = $2, decision_note = $3 WHERE id = $1", [row.id, status, note]));
  }
  return row.id;
}
const verify = (by, regId, verifier = by, client = app) =>
  one(client, by, "UPDATE professional_registration SET verified_at = now(), verified_by_id = $2 WHERE id = $1", [regId, verifier]);
const revoke = (by, regId, { reason = "ENTERED_IN_ERROR", note = null, revoker = by } = {}) =>
  asApp(by, "UPDATE professional_registration SET revoked_at = now(), revoked_by_id = $2, revoke_reason = $3, revoke_note = $4 WHERE id = $1", [
    regId,
    revoker,
    reason,
    note,
  ]);
/** A verified registration of `staffId`: entered by the maker, approved and verified by the checker. */
async function verified(staffId, opts) {
  const id = await enter(maker.id, staffId, opts);
  await request(id);
  await ok(verify(checker.id, id));
  return id;
}
const rowOf = async (id) => (await owner.query("SELECT * FROM professional_registration WHERE id = $1", [id])).rows[0];

describe("entering a registration", () => {
  it("is entered unverified and unrevoked: any verification or revocation column on INSERT is refused (HIS08)", async () => {
    const p = await newLogin();
    const cols = {
      verified_at: "now()",
      verified_by_id: `'${checker.id}'`,
      revoked_at: "now()",
      revoked_by_id: `'${checker.id}'`,
      revoke_reason: "'OTHER'",
      revoke_note: "'x'",
    };
    for (const [col, value] of Object.entries(cols)) {
      const sql = `INSERT INTO professional_registration (staff_id, profession, council, registration_no, ${col})
                   VALUES ($1, 'MEDICAL', 'Test Medical Council', $2, ${value})`;
      expect(await errorOf(asApp(maker.id, sql, [p.staffId, regNo()])), col).toMatchObject({ code: "HIS08" });
      expect(await errorOf(asOwner(maker.id, sql, [p.staffId, regNo()])), `${col} as owner`).toMatchObject({ code: "HIS08" });
    }
  });

  it("nobody enters their own registration (HIS08), as the app or the owner", async () => {
    const p = await newLogin();
    const sql = "INSERT INTO professional_registration (staff_id, profession, council, registration_no) VALUES ($1, 'MEDICAL', 'Test Council', $2)";
    expect(await errorOf(asApp(p.id, sql, [p.staffId, regNo()]))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asOwner(p.id, sql, [p.staffId, regNo()]))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asApp(maker.id, sql, [p.staffId, regNo()]))).toBeNull();
  });

  it("checks the council, the number and the dates (CHECKs)", async () => {
    const s = await createStaffRecord(prisma);
    const bad = [
      [{ council: "Ab" }, "professional_registration_council_clean"],
      [{ council: "Two  spaces Council" }, "professional_registration_council_clean"],
      [{ council: "Line\nbreak Council" }, "professional_registration_council_clean"],
      [{ registrationNo: "abc123" }, "professional_registration_number_shape"],
      [{ registrationNo: "/123" }, "professional_registration_number_shape"],
      [{ registrationNo: "12 34" }, "professional_registration_number_shape"],
      [{ registeredOn: "2026-01-10", validUntil: "2026-01-10" }, "professional_registration_dates"],
      [{ registeredOn: "2026-01-10", validUntil: "2026-01-09" }, "professional_registration_dates"],
    ];
    for (const [fields, constraint] of bad) {
      const f = { council: "Test Council", registrationNo: regNo(), registeredOn: null, validUntil: null, ...fields };
      const res = await asApp(
        maker.id,
        "INSERT INTO professional_registration (staff_id, profession, council, registration_no, registered_on, valid_until) VALUES ($1, 'MEDICAL', $2, $3, $4, $5)",
        [s.id, f.council, f.registrationNo, f.registeredOn, f.validUntil],
      );
      expect(res.error, JSON.stringify(fields)).toEqual({ code: "23514", constraint });
    }
    expect(await enter(maker.id, s.id, { registrationNo: "MH/2020/0.1-A", registeredOn: "2026-01-10", validUntil: "2026-01-11" })).toEqual(expect.any(String));
  });
});

describe("the name a registration was entered under (registered_name)", () => {
  const renameAs = (client, staffId, name) => one(client, SYSTEM_USER_ID, "UPDATE staff SET full_name = $2 WHERE id = $1", [staffId, name]);

  it("is the staff record's name at entry, whatever the writer sends, as the app or the owner", async () => {
    const s = await createStaffRecord(prisma);
    const { full_name: name } = (await owner.query("SELECT full_name FROM staff WHERE id = $1", [s.id])).rows[0];
    const insert = (client) =>
      one(
        client,
        maker.id,
        `INSERT INTO professional_registration (staff_id, profession, council, registration_no, registered_name)
         VALUES ($1, 'MEDICAL', 'Test Council', $2, 'Someone Else') RETURNING id::text AS id`,
        [s.id, regNo()],
      );
    for (const client of [app, owner]) {
      const [row] = await ok(insert(client));
      expect((await rowOf(row.id)).registered_name).toBe(name);
    }
    const [plain] = await ok(
      asApp(maker.id, "INSERT INTO professional_registration (staff_id, profession, council, registration_no) VALUES ($1, 'NURSING', 'Test Council', $2) RETURNING id::text AS id", [
        s.id,
        regNo(),
      ]),
    );
    expect((await rowOf(plain.id)).registered_name).toBe(name);
  });

  it("never changes: the app may not write it (42501); the owner is refused (HIS08), before and after verification; a rename leaves it as it was", async () => {
    const p = await newLogin();
    const entered = await enter(maker.id, p.staffId);
    const done = await verified(p.staffId);
    for (const id of [entered, done]) {
      const before = await rowOf(id);
      expect(await errorOf(asApp(checker.id, "UPDATE professional_registration SET registered_name = 'Someone Else' WHERE id = $1", [id]))).toMatchObject({ code: "42501" });
      expect(await errorOf(asOwner(checker.id, "UPDATE professional_registration SET registered_name = 'Someone Else' WHERE id = $1", [id]))).toMatchObject({ code: "HIS08" });
      expect(await rowOf(id)).toEqual(before);
    }
    const before = (await rowOf(done)).registered_name;
    await ok(renameAs(app, p.staffId, "Renamed Person"));
    expect((await rowOf(done)).registered_name).toBe(before);
  });

  it("is clean text (CHECK professional_registration_registered_name_clean)", async () => {
    const s = await createStaffRecord(prisma);
    await ok(renameAs(owner, s.id, " Padded Name")); // the API never stores this; the owner can
    const res = await asApp(maker.id, "INSERT INTO professional_registration (staff_id, profession, council, registration_no) VALUES ($1, 'MEDICAL', 'Test Council', $2)", [
      s.id,
      regNo(),
    ]);
    expect(res.error).toEqual({ code: "23514", constraint: "professional_registration_registered_name_clean" });
  });

  it("a rename makes a verified registration stop counting (HIS10 refuses the grant); renamed back, it counts again", async () => {
    const p = await newLogin();
    await verified(p.staffId);
    const { full_name: name } = (await owner.query("SELECT full_name FROM staff WHERE id = $1", [p.staffId])).rows[0];
    const current = async () => (await prisma.$queryRaw`SELECT public.his_staff_has_current_registration(${p.staffId}::uuid, 'MEDICAL') AS c`)[0].c;
    expect(await current()).toBe(true);
    await ok(renameAs(app, p.staffId, `${name} Kumar`));
    expect(await current()).toBe(false);
    const grant = () => one(app, SYSTEM_USER_ID, "INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [p.id, roles.doctor]);
    expect(await errorOf(grant())).toMatchObject({ code: "HIS10" });
    await ok(renameAs(app, p.staffId, name));
    expect(await current()).toBe(true);
    expect(await errorOf(grant())).toBeNull();
  });
});

describe("verifying a registration", () => {
  it("the checker who approved its request verifies it; the time is the database's", async () => {
    const p = await newLogin();
    const id = await enter(maker.id, p.staffId);
    await request(id);
    expect(
      await errorOf(one(app, checker.id, "UPDATE professional_registration SET verified_at = '2001-01-01', verified_by_id = $2 WHERE id = $1", [id, checker.id])),
    ).toBeNull();
    const row = await rowOf(id);
    expect(row.verified_by_id).toBe(checker.id);
    expect(Math.abs(row.verified_at.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("only as the acting user (HIS08)", async () => {
    const p = await newLogin();
    const id = await enter(maker.id, p.staffId);
    await request(id);
    expect(await errorOf(verify(third.id, id, checker.id))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(verify(third.id, id, checker.id, owner))).toMatchObject({ code: "HIS08" });
    expect((await rowOf(id)).verified_at).toBeNull();
  });

  it("only with an APPROVED hr.professional_registration request for this row, decided by the verifier (HIS08)", async () => {
    const p = await newLogin();
    const pending = await enter(maker.id, p.staffId);
    await request(pending, { status: "PENDING" });
    expect(await errorOf(verify(checker.id, pending))).toMatchObject({ code: "HIS08" });

    const rejected = await enter(maker.id, p.staffId);
    await request(rejected, { status: "REJECTED" });
    expect(await errorOf(verify(checker.id, rejected))).toMatchObject({ code: "HIS08" });

    const none = await enter(maker.id, p.staffId);
    expect(await errorOf(verify(checker.id, none))).toMatchObject({ code: "HIS08" });

    const otherKind = await enter(maker.id, p.staffId);
    await request(otherKind, { kind: "probe.something_else" });
    expect(await errorOf(verify(checker.id, otherKind))).toMatchObject({ code: "HIS08" });

    const otherRow = await enter(maker.id, p.staffId);
    await request(await enter(maker.id, p.staffId)); // approved, but for another registration
    expect(await errorOf(verify(checker.id, otherRow))).toMatchObject({ code: "HIS08" });

    const otherDecider = await enter(maker.id, p.staffId);
    await request(otherDecider); // approved by the checker
    expect(await errorOf(verify(third.id, otherDecider))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(verify(third.id, otherDecider, third.id, owner))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(verify(checker.id, otherDecider))).toBeNull(); // the control
  });

  it("never by the person who entered it (CHECK professional_registration_maker_checker)", async () => {
    const p = await newLogin();
    const id = await enter(maker.id, p.staffId);
    // A request someone else made, approved by the maker: the engine never does this, the CHECK still holds.
    await request(id, { by: third.id, decider: maker.id });
    expect(await errorOf(verify(maker.id, id))).toEqual({ code: "23514", constraint: "professional_registration_maker_checker" });
  });

  it("never by the registered person (HIS08)", async () => {
    const p = await newLogin();
    const id = await enter(maker.id, p.staffId);
    await request(id, { decider: p.id });
    expect(await errorOf(verify(p.id, id))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(verify(p.id, id, p.id, owner))).toMatchObject({ code: "HIS08" });
  });

  it("once: it is never verified again, changed or cleared (HIS08)", async () => {
    const p = await newLogin();
    const id = await verified(p.staffId);
    const before = await rowOf(id);
    expect(await errorOf(verify(checker.id, id))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asApp(checker.id, "UPDATE professional_registration SET verified_by_id = $2 WHERE id = $1", [id, third.id]))).toMatchObject({
      code: "HIS08",
    });
    expect(await errorOf(asApp(checker.id, "UPDATE professional_registration SET verified_at = NULL, verified_by_id = NULL WHERE id = $1", [id]))).toMatchObject({
      code: "HIS08",
    });
    expect(await errorOf(asOwner(checker.id, "UPDATE professional_registration SET verified_at = verified_at - interval '1 day' WHERE id = $1", [id]))).toMatchObject({
      code: "HIS08",
    });
    expect(await rowOf(id)).toEqual(before);
  });

  it("a verifier and no time, or a time and no verifier, is refused", async () => {
    const p = await newLogin();
    const id = await enter(maker.id, p.staffId);
    await request(id);
    expect(await errorOf(asApp(checker.id, "UPDATE professional_registration SET verified_by_id = $2 WHERE id = $1", [id, checker.id]))).toEqual({
      code: "23514",
      constraint: "professional_registration_verified_pair",
    });
    expect(await errorOf(asApp(checker.id, "UPDATE professional_registration SET verified_at = now() WHERE id = $1", [id]))).toMatchObject({ code: "HIS08" });
  });
});

describe("what was entered never changes", () => {
  it("the app may not write those columns at all (42501); the owner is refused by the guard (HIS08)", async () => {
    const p = await newLogin();
    const other = await createStaffRecord(prisma);
    const id = await verified(p.staffId, { registeredOn: "2020-01-01", validUntil: "2030-01-01" });
    const changes = {
      id: `'${randomUUID()}'`,
      staff_id: `'${other.id}'`,
      profession: "'NURSING'",
      council: "'Another Council'",
      registration_no: `'${regNo()}'`,
      registered_on: "'2020-01-02'",
      valid_until: "'2031-01-01'",
    };
    const before = await rowOf(id);
    for (const [col, value] of Object.entries(changes)) {
      expect(await errorOf(asApp(checker.id, `UPDATE professional_registration SET ${col} = ${value} WHERE id = $1`, [id])), col).toMatchObject({ code: "42501" });
      expect(await errorOf(asOwner(checker.id, `UPDATE professional_registration SET ${col} = ${value} WHERE id = $1`, [id])), col).toMatchObject({ code: "HIS08" });
    }
    // The same holds before verification.
    const fresh = await enter(maker.id, p.staffId);
    expect(await errorOf(asOwner(checker.id, "UPDATE professional_registration SET valid_until = '2040-01-01' WHERE id = $1", [fresh]))).toMatchObject({ code: "HIS08" });
    expect(await rowOf(id)).toEqual(before);
  });
});

describe("revoking a registration", () => {
  it("a verified one, by the acting user: the time is the database's; then nothing ever changes (HIS08)", async () => {
    const p = await newLogin();
    const id = await verified(p.staffId);
    // A time written by the app is replaced by the database's.
    const revokedLongAgo = "UPDATE professional_registration SET revoked_at = '2001-01-01', revoked_by_id = $2, revoke_reason = 'SUSPENDED_BY_COUNCIL' WHERE id = $1";
    expect(await errorOf(asApp(third.id, revokedLongAgo, [id, third.id]))).toBeNull();
    const row = await rowOf(id);
    expect(row).toMatchObject({ revoked_by_id: third.id, revoke_reason: "SUSPENDED_BY_COUNCIL", revoke_note: null });
    expect(Math.abs(row.revoked_at.getTime() - Date.now())).toBeLessThan(60_000);
    expect(await errorOf(revoke(checker.id, id))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asApp(third.id, "UPDATE professional_registration SET revoke_note = 'later' WHERE id = $1", [id]))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asOwner(third.id, "UPDATE professional_registration SET revoked_at = NULL, revoked_by_id = NULL, revoke_reason = NULL WHERE id = $1", [id]))).toMatchObject({
      code: "HIS08",
    });
    expect(await rowOf(id)).toEqual(row);
  });

  it("only once verified (HIS08); verifying and revoking in one UPDATE is refused", async () => {
    const p = await newLogin();
    const pending = await enter(maker.id, p.staffId);
    expect(await errorOf(revoke(third.id, pending))).toMatchObject({ code: "HIS08" });
    const approved = await enter(maker.id, p.staffId);
    await request(approved);
    const both = await asApp(
      checker.id,
      "UPDATE professional_registration SET verified_at = now(), verified_by_id = $2, revoked_at = now(), revoked_by_id = $2, revoke_reason = 'OTHER', revoke_note = 'x' WHERE id = $1",
      [approved, checker.id],
    );
    expect(both.error).toMatchObject({ code: "HIS08" });
    expect(await rowOf(approved)).toMatchObject({ verified_at: null, revoked_at: null });
  });

  it("only as the acting user, and never by the registered person (HIS08)", async () => {
    const p = await newLogin();
    const id = await verified(p.staffId);
    expect(await errorOf(revoke(third.id, id, { revoker: checker.id }))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(revoke(p.id, id))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(one(owner, p.id, "UPDATE professional_registration SET revoked_at = now(), revoked_by_id = $2, revoke_reason = 'OTHER', revoke_note = 'x' WHERE id = $1", [id, p.id]))).toMatchObject({
      code: "HIS08",
    });
    expect((await rowOf(id)).revoked_at).toBeNull();
  });

  it("with a reason, a time and a revoker together; OTHER needs a note; a note only with a revocation (CHECKs)", async () => {
    const p = await newLogin();
    const id = await verified(p.staffId);
    expect(await errorOf(asApp(third.id, "UPDATE professional_registration SET revoked_by_id = $2, revoke_reason = 'ENTERED_IN_ERROR' WHERE id = $1", [id, third.id]))).toEqual({
      code: "23514",
      constraint: "professional_registration_revoked_shape",
    });
    // A time and a revoker but no reason.
    expect(await errorOf(asApp(third.id, "UPDATE professional_registration SET revoked_at = now(), revoked_by_id = $2 WHERE id = $1", [id, third.id]))).toEqual({
      code: "23514",
      constraint: "professional_registration_revoked_shape",
    });
    expect(await errorOf(revoke(third.id, id, { reason: "OTHER" }))).toEqual({ code: "23514", constraint: "professional_registration_revoke_note" });
    expect(await errorOf(revoke(third.id, id, { reason: "OTHER", note: "Bad\u0007note" }))).toEqual({ code: "23514", constraint: "professional_registration_revoke_note" });
    expect(await errorOf(revoke(third.id, id, { reason: "OTHER", note: "Council letter of 2 March" }))).toBeNull();
  });
});

describe("a clinical role needs a current registration (HIS10)", () => {
  const insertGrant = (client, userId, roleCode, by = SYSTEM_USER_ID) =>
    one(client, by, "INSERT INTO user_role (user_id, role_id) VALUES ($1, $2) RETURNING id::text AS id", [userId, roles[roleCode]]);
  const mayHold = async (userId, roleCode) =>
    (await prisma.$queryRaw`SELECT public.his_user_may_hold_role(${userId}::uuid, ${roles[roleCode] ?? randomUUID()}::uuid) AS may`)[0].may;

  it("doctor and pharmacist are refused without one, as the app and the owner; other roles are not", async () => {
    const p = await newLogin();
    for (const code of ["doctor", "pharmacist"]) {
      expect(await errorOf(insertGrant(app, p.id, code)), code).toMatchObject({ code: "HIS10" });
      expect(await errorOf(insertGrant(owner, p.id, code)), code).toMatchObject({ code: "HIS10" });
      expect(await mayHold(p.id, code)).toBe(false);
    }
    expect(await errorOf(insertGrant(app, p.id, "cashier"))).toBeNull();
    expect(await mayHold(p.id, "cashier")).toBe(true);
  });

  it("a verified registration of the role's profession lets it be granted; another profession's does not", async () => {
    const p = await newLogin();
    await verified(p.staffId, { profession: "NURSING" });
    expect(await errorOf(insertGrant(app, p.id, "doctor"))).toMatchObject({ code: "HIS10" });
    await verified(p.staffId, { profession: "MEDICAL" });
    expect(await errorOf(insertGrant(app, p.id, "doctor"))).toBeNull();
    expect(await errorOf(insertGrant(app, p.id, "pharmacist"))).toMatchObject({ code: "HIS10" });
  });

  it("a waiting, rejected or revoked registration does not count", async () => {
    const p = await newLogin();
    await request(await enter(maker.id, p.staffId), { status: "PENDING" });
    await request(await enter(maker.id, p.staffId), { status: "REJECTED" });
    const gone = await verified(p.staffId);
    await ok(revoke(third.id, gone));
    expect(await errorOf(insertGrant(app, p.id, "doctor"))).toMatchObject({ code: "HIS10" });
  });

  it("valid on its last valid day (hospital time), not the day after", async () => {
    const [{ today }] = await prisma.$queryRaw`SELECT hospital_today()::text AS today`;
    const lastDay = await newLogin();
    await verified(lastDay.staffId, { validUntil: today });
    expect(await errorOf(insertGrant(app, lastDay.id, "doctor"))).toBeNull();
    const lapsed = await newLogin();
    await verified(lapsed.staffId, { validUntil: addDays(today, -1) });
    expect(await errorOf(insertGrant(app, lapsed.id, "doctor"))).toMatchObject({ code: "HIS10" });
  });

  it("at the boundary: valid at 18:29:59 UTC on its last valid day (23:59:59 IST), not at 18:30:00", async () => {
    const p = await newLogin();
    await verified(p.staffId, { validUntil: "2030-06-30" });
    // hospital_today() reads the clock (now()); in this rolled-back transaction it reads a setting instead.
    await owner.query("BEGIN");
    try {
      await owner.query(
        "CREATE OR REPLACE FUNCTION public.hospital_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT public.hospital_date(current_setting('his_test.now')::timestamptz) $$",
      );
      await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      const at = async (instant) => {
        await owner.query("SELECT set_config('his_test.now', $1, true)", [instant]);
        const { rows } = await owner.query("SELECT public.his_staff_has_current_registration($1, 'MEDICAL') AS current", [p.staffId]);
        return rows[0].current;
      };
      expect(await at("2030-06-30T18:29:59Z")).toBe(true);
      expect(await at("2030-06-30T18:30:00Z")).toBe(false);
      await owner.query("SAVEPOINT before_grant");
      await expect(owner.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [p.id, roles.doctor])).rejects.toMatchObject({ code: "HIS10" });
      await owner.query("ROLLBACK TO SAVEPOINT before_grant");
      await at("2030-06-30T18:29:59Z");
      await owner.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [p.id, roles.doctor]);
    } finally {
      await owner.query("ROLLBACK");
    }
    expect(await prisma.userRole.count({ where: { userId: p.id } })).toBe(0);
  });

  it("a login without a staff record never holds one; an unknown role is NULL (the foreign key reports it)", async () => {
    const service = await createNonHumanLogin("SERVICE");
    expect(await mayHold(service.id, "doctor")).toBe(false);
    expect(await mayHold(service.id, "cashier")).toBe(true);
    expect(await mayHold(maker.id, "no_such_role")).toBeNull();
  });

  it("grants made while it was current are not checked again: they stay, and the permission loader stops counting them", async () => {
    const p = await newLogin();
    const reg = await verified(p.staffId);
    const [{ id }] = await ok(insertGrant(app, p.id, "doctor"));
    await ok(revoke(third.id, reg));
    expect(await prisma.userRole.findUniqueOrThrow({ where: { id }, select: { revokedAt: true } })).toEqual({ revokedAt: null });
    expect(await mayHold(p.id, "doctor")).toBe(false);
  });
});

describe("his_staff_has_current_registration (SQL) agrees with currentProfessions (platform/authz/registrations.js)", () => {
  it("on the same rows: none, waiting, rejected, verified with no end, ending today, ended yesterday, ending tomorrow, revoked, a renewal, and renames", async () => {
    const [{ today }] = await prisma.$queryRaw`SELECT hospital_today()::text AS today`;
    const cases = {
      none: async () => {},
      waiting: async (s) => request(await enter(maker.id, s), { status: "PENDING" }),
      rejected: async (s) => request(await enter(maker.id, s), { status: "REJECTED" }),
      noEnd: async (s) => verified(s),
      endsToday: async (s) => verified(s, { validUntil: today }),
      endedYesterday: async (s) => verified(s, { validUntil: addDays(today, -1) }),
      endsTomorrow: async (s) => verified(s, { validUntil: addDays(today, 1) }),
      revoked: async (s) => ok(revoke(third.id, await verified(s))),
      renewal: async (s) => {
        await verified(s, { validUntil: addDays(today, -10) });
        await verified(s, { validUntil: addDays(today, 365) });
      },
      renamed: async (s) => {
        await verified(s);
        await ok(asApp(SYSTEM_USER_ID, "UPDATE staff SET full_name = full_name || ' Kumar' WHERE id = $1", [s]));
      },
      renamedCase: async (s) => {
        await verified(s);
        await ok(asApp(SYSTEM_USER_ID, "UPDATE staff SET full_name = upper(full_name) WHERE id = $1", [s]));
      },
      renamedThenReentered: async (s) => {
        await verified(s);
        await ok(asApp(SYSTEM_USER_ID, "UPDATE staff SET full_name = full_name || ' Kumar' WHERE id = $1", [s]));
        await verified(s);
      },
      renamedBack: async (s) => {
        await verified(s);
        await ok(asApp(SYSTEM_USER_ID, "UPDATE staff SET full_name = full_name || ' Kumar' WHERE id = $1", [s]));
        await ok(asApp(SYSTEM_USER_ID, "UPDATE staff SET full_name = left(full_name, -6) WHERE id = $1", [s]));
      },
    };
    const results = {};
    for (const [name, make] of Object.entries(cases)) {
      const s = await createStaffRecord(prisma);
      await make(s.id);
      const [{ sql }] = await prisma.$queryRaw`SELECT public.his_staff_has_current_registration(${s.id}::uuid, 'MEDICAL') AS sql`;
      const rows = await prisma.professionalRegistration.findMany({
        where: { staffId: s.id },
        select: { profession: true, verifiedAt: true, revokedAt: true, validUntil: true, registeredName: true, staff: { select: { fullName: true } } },
      });
      const js = currentProfessions(
        rows.map(({ staff, ...r }) => ({ ...r, staffName: staff.fullName, validUntil: r.validUntil ? r.validUntil.toISOString().slice(0, 10) : null })),
        today,
      ).has("MEDICAL");
      // And as the permission loader reads them (auth.repo).
      expect(currentProfessions(await verifiedRegistrationsOf(prisma, s.id), today).has("MEDICAL"), `${name} (verifiedRegistrationsOf)`).toBe(sql);
      expect(js, name).toBe(sql);
      results[name] = sql;
    }
    expect(results).toEqual({
      none: false,
      waiting: false,
      rejected: false,
      noEnd: true,
      endsToday: true,
      endedYesterday: false,
      endsTomorrow: true,
      revoked: false,
      renewal: true,
      renamed: false,
      renamedCase: false,
      renamedThenReentered: true,
      renamedBack: true,
    });
  });
});

describe("which profession a role needs (role.required_profession)", () => {
  it("doctor, pathologist and radiologist need MEDICAL, opd_nurse NURSING, and pharmacist PHARMACY; no other seeded role needs one", async () => {
    const { rows } = await owner.query("SELECT code, required_profession::text AS p FROM role WHERE required_profession IS NOT NULL AND is_system ORDER BY code");
    expect(rows).toEqual([
      { code: "anaesthetist", p: "MEDICAL" },
      { code: "doctor", p: "MEDICAL" },
      { code: "emergency_doctor", p: "MEDICAL" },
      { code: "emergency_nurse", p: "NURSING" },
      { code: "head_of_department", p: "MEDICAL" },
      { code: "icu_doctor", p: "MEDICAL" }, // slice 23
      { code: "nursing_superintendent", p: "NURSING" },
      { code: "opd_nurse", p: "NURSING" },
      { code: "ot_nurse", p: "NURSING" },
      { code: "pathologist", p: "MEDICAL" },
      { code: "pharmacist", p: "PHARMACY" },
      { code: "radiologist", p: "MEDICAL" },
      { code: "ward_nurse", p: "NURSING" },
    ]);
  });

  it("the app may set it where none is set, never clear or change it (HIS08); the owner may", async () => {
    for (const value of ["NULL", "'NURSING'"]) {
      expect(await errorOf(asApp(SYSTEM_USER_ID, `UPDATE role SET required_profession = ${value} WHERE code = 'doctor'`)), value).toMatchObject({ code: "HIS08" });
    }
    expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE role SET required_profession = 'MEDICAL' WHERE code = 'doctor'"))).toBeNull(); // unchanged
    const code = `rp_${randomUUID().slice(0, 8).replaceAll(/[0-9]/g, (d) => "ghijklmnop"[d])}`;
    await ok(asApp(SYSTEM_USER_ID, "INSERT INTO role (code, name) VALUES ($1, 'Profession test role')", [code]));
    expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE role SET required_profession = 'NURSING' WHERE code = $1", [code]))).toBeNull();
    expect(await errorOf(asApp(SYSTEM_USER_ID, "UPDATE role SET required_profession = NULL WHERE code = $1", [code]))).toMatchObject({ code: "HIS08" });
    expect(await errorOf(asOwner(SYSTEM_USER_ID, "UPDATE role SET required_profession = NULL WHERE code = $1", [code]))).toBeNull();
    expect((await owner.query("SELECT required_profession FROM role WHERE code = 'doctor'")).rows[0].required_profession).toBe("MEDICAL");
  });
});
