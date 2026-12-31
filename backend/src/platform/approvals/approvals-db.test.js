// The database's own guarantees for approval_request (migration
// platform_approvals), tried directly as the app role and as the owner: a
// request is decided once, never by its requester, and only through status
// and the note.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ownerClient, testDb } from "#test/helpers.js";
import { createPrisma } from "../db/client.js";
import { pgCode, withTx } from "../db/tx.js";

let prisma;
let owner;

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 3 });
  owner = await ownerClient();
});

afterAll(async () => {
  await prisma.$disconnect();
  await owner.end();
});

const HASH = "ab".repeat(32);
const KIND = "test.db_guard";

/** Inserts a request as `userId` (his_app, in withTx); returns its id. */
async function insertRequest(userId, { kind = KIND, summary = "Test request", payloadHash = HASH, extra = {} } = {}) {
  const cols = { kind, subject_id: randomUUID(), summary, payload_hash: payloadHash, ...extra };
  const names = Object.keys(cols);
  const sql = `INSERT INTO approval_request (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text AS id`;
  const rows = await withTx(prisma, { userId }, (tx) => tx.$queryRawUnsafe(sql, ...Object.values(cols)));
  return rows[0].id;
}

/** Runs `sql` as `userId` through the app role (his_app, in withTx). Resolves to null, or the SQLSTATE it failed with. */
function asApp(userId, sql, ...params) {
  return withTx(prisma, { userId }, (tx) => tx.$executeRawUnsafe(sql, ...params)).then(
    () => null,
    (e) => pgCode(e),
  );
}

/** Runs `sql` as the owner with app.user_id = userId. Resolves to null, or { code, constraint, message }. */
async function asOwner(userId, sql, params = []) {
  await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await owner.query(sql, params);
    await owner.query("COMMIT");
    return null;
  } catch (e) {
    await owner.query("ROLLBACK");
    return { code: e.code, constraint: e.constraint, message: e.message };
  }
}

const rowOf = async (id) =>
  (
    await owner.query(
      `SELECT status::text AS status, created_by_id::text AS created_by, decided_by_id::text AS decided_by, decided_at, decision_note
         FROM approval_request WHERE id = $1`,
      [id],
    )
  ).rows[0];

describe("a new request", () => {
  it("is always PENDING and undecided, whatever the INSERT says, and its requester is the acting user", async () => {
    const requester = randomUUID();
    const id = await insertRequest(requester, {
      extra: { status: "APPROVED", decided_by_id: randomUUID(), decided_at: new Date(), decision_note: "Already approved", created_by_id: randomUUID() },
    });
    expect(await rowOf(id)).toEqual({ status: "PENDING", created_by: requester, decided_by: null, decided_at: null, decision_note: null });
  });

  it("refuses a malformed kind, hash or summary (23514)", async () => {
    const user = randomUUID();
    const code = (opts) => insertRequest(user, opts).then(() => null, (e) => pgCode(e));
    expect(await code({ kind: "Test.Upper" })).toBe("23514");
    expect(await code({ kind: "nodot" })).toBe("23514");
    expect(await code({ payloadHash: "AB".repeat(32) })).toBe("23514");
    expect(await code({ payloadHash: "zz".repeat(32) })).toBe("23514");
    expect(await code({ summary: "Mobile 9876543210" })).toBe("23514");
    expect(await code({ summary: " Leading space" })).toBe("23514");
    expect(await code({ summary: "Line\nbreak" })).toBe("23514");
    expect(await code({ summary: "Nine digits 987654321 are fine" })).toBeNull();
  });

  it("one request per (kind, subject): a second is 23505", async () => {
    const user = randomUUID();
    const subject = randomUUID();
    await insertRequest(user, { extra: { subject_id: subject } });
    const again = await insertRequest(user, { extra: { subject_id: subject } }).then(() => null, (e) => pgCode(e));
    expect(again).toBe("23505");
  });
});

describe("maker != checker", () => {
  it("as the owner, approving with the requester as the acting user is 23514 approval_request_maker_checker", async () => {
    const requester = randomUUID();
    const id = await insertRequest(requester);
    const err = await asOwner(requester, "UPDATE approval_request SET status = 'APPROVED' WHERE id = $1", [id]);
    expect(err).toMatchObject({ code: "23514", constraint: "approval_request_maker_checker" });
    const rejected = await asOwner(requester, "UPDATE approval_request SET status = 'REJECTED', decision_note = 'Not mine' WHERE id = $1", [id]);
    expect(rejected).toMatchObject({ code: "23514", constraint: "approval_request_maker_checker" });
    expect((await rowOf(id)).status).toBe("PENDING");
  });

  it("as his_app in a withTx run as the requester, approving or rejecting is 23514", async () => {
    const requester = randomUUID();
    const id = await insertRequest(requester);
    expect(await asApp(requester, "UPDATE approval_request SET status = 'APPROVED' WHERE id = $1::uuid", id)).toBe("23514");
    expect(await asApp(requester, "UPDATE approval_request SET status = 'REJECTED', decision_note = 'Not mine' WHERE id = $1::uuid", id)).toBe("23514");
    expect((await rowOf(id)).status).toBe("PENDING");
  });

  it("another user may approve; the database records who and when, not the code", async () => {
    const requester = randomUUID();
    const approver = randomUUID();
    const id = await insertRequest(requester);
    expect(await asApp(approver, "UPDATE approval_request SET status = 'APPROVED', decision_note = 'Looks right' WHERE id = $1::uuid", id)).toBeNull();
    const row = await rowOf(id);
    expect(row).toMatchObject({ status: "APPROVED", created_by: requester, decided_by: approver, decision_note: "Looks right" });
    expect(row.decided_at).toBeInstanceOf(Date);
  });
});

describe("decided once (approval_request_guard, HIS04)", () => {
  it("a second decision is HIS04", async () => {
    const id = await insertRequest(randomUUID());
    expect(await asApp(randomUUID(), "UPDATE approval_request SET status = 'APPROVED' WHERE id = $1::uuid", id)).toBeNull();
    expect(await asApp(randomUUID(), "UPDATE approval_request SET status = 'REJECTED', decision_note = 'Changed my mind' WHERE id = $1::uuid", id)).toBe("HIS04");
    expect(await asApp(randomUUID(), "UPDATE approval_request SET decision_note = 'Edited later' WHERE id = $1::uuid", id)).toBe("HIS04");
    expect((await rowOf(id)).status).toBe("APPROVED");
  });

  it("PENDING to PENDING is HIS04: a decision approves, rejects or withdraws", async () => {
    const id = await insertRequest(randomUUID());
    expect(await asApp(randomUUID(), "UPDATE approval_request SET status = 'PENDING' WHERE id = $1::uuid", id)).toBe("HIS04");
    expect(await asApp(randomUUID(), "UPDATE approval_request SET decision_note = 'Just a note' WHERE id = $1::uuid", id)).toBe("HIS04");
  });

  it("the content never changes, even for the owner (HIS04)", async () => {
    const id = await insertRequest(randomUUID());
    const err = await asOwner(randomUUID(), "UPDATE approval_request SET summary = 'Something else', status = 'APPROVED' WHERE id = $1", [id]);
    expect(err).toMatchObject({ code: "HIS04", message: "a request's content never changes" });
    for (const set of ["payload_hash = $2", "kind = 'test.other_guard'", "subject_id = gen_random_uuid()"]) {
      const params = set.includes("$2") ? [id, "cd".repeat(32)] : [id];
      expect(await asOwner(randomUUID(), `UPDATE approval_request SET ${set}, status = 'APPROVED' WHERE id = $1`, params), set).toMatchObject({ code: "HIS04" });
    }
    expect((await rowOf(id)).status).toBe("PENDING");
  });

  it("the owner cannot forge the decider: the trigger takes it from the transaction", async () => {
    const requester = randomUUID();
    const actual = randomUUID();
    const id = await insertRequest(requester);
    expect(await asOwner(actual, "UPDATE approval_request SET status = 'APPROVED', decided_by_id = $2, decided_at = now() - interval '1 year' WHERE id = $1", [id, randomUUID()])).toBeNull();
    const row = await rowOf(id);
    expect(row.decided_by).toBe(actual);
    expect(Date.now() - row.decided_at.getTime()).toBeLessThan(60_000);
  });
});

describe("decision shapes", () => {
  it("a rejection needs a note (23514 approval_request_reject_note)", async () => {
    const id = await insertRequest(randomUUID());
    const err = await asOwner(randomUUID(), "UPDATE approval_request SET status = 'REJECTED' WHERE id = $1", [id]);
    expect(err).toMatchObject({ code: "23514", constraint: "approval_request_reject_note" });
  });

  it("only the requester withdraws (23514 approval_request_withdrawn_by_requester)", async () => {
    const requester = randomUUID();
    const id = await insertRequest(requester);
    const err = await asOwner(randomUUID(), "UPDATE approval_request SET status = 'WITHDRAWN' WHERE id = $1", [id]);
    expect(err).toMatchObject({ code: "23514", constraint: "approval_request_withdrawn_by_requester" });
    expect(await asApp(requester, "UPDATE approval_request SET status = 'WITHDRAWN' WHERE id = $1::uuid", id)).toBeNull();
    expect(await rowOf(id)).toMatchObject({ status: "WITHDRAWN", decided_by: requester });
  });

  it("a decision note is clean text (23514 approval_request_note_clean)", async () => {
    const id = await insertRequest(randomUUID());
    const err = await asOwner(randomUUID(), "UPDATE approval_request SET status = 'APPROVED', decision_note = $2 WHERE id = $1", [id, `Fine ${String.fromCharCode(0x202e)}enif`]);
    expect(err).toMatchObject({ code: "23514", constraint: "approval_request_note_clean" });
  });
});

describe("privileges", () => {
  const colPriv = async (role, column, privilege) =>
    (await owner.query("SELECT has_column_privilege($1, 'public.approval_request', $2, $3) AS ok", [role, column, privilege])).rows[0].ok;

  it.each(["kind", "subject_id", "summary", "payload_hash", "decided_by_id", "decided_at", "created_by_id", "created_at", "id"])(
    "as his_app, UPDATE approval_request SET %s is 42501",
    async (column) => {
      expect(await asApp(randomUUID(), `UPDATE approval_request SET ${column} = ${column} WHERE false`)).toBe("42501");
    },
  );

  it("as his_app, UPDATE approval_request SET status, decision_note is allowed (the control for the 42501s above); DELETE is not", async () => {
    expect(await asApp(randomUUID(), "UPDATE approval_request SET status = status, decision_note = decision_note WHERE false")).toBeNull();
    expect(await asApp(randomUUID(), "DELETE FROM approval_request WHERE false")).toBe("42501");
  });

  it("his_report reads the status and the times, not the summary, the note or the hash", async () => {
    for (const c of ["id", "kind", "status", "created_at", "decided_at", "decided_by_id"]) expect(await colPriv("his_report", c, "SELECT"), c).toBe(true);
    for (const c of ["summary", "decision_note", "payload_hash"]) expect(await colPriv("his_report", c, "SELECT"), c).toBe(false);
  });
});

describe("approval_request_guard", () => {
  it("pins its search_path, and neither PUBLIC nor a runtime role may execute it", async () => {
    const { rows } = await owner.query(
      `SELECT p.proconfig, p.prosecdef, p.proacl IS NOT NULL AS has_acl,
              EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0) AS public_grant
         FROM pg_proc p WHERE p.proname = 'approval_request_guard'`,
    );
    expect(rows).toEqual([{ proconfig: ["search_path=pg_catalog"], prosecdef: false, has_acl: true, public_grant: false }]);
    for (const role of ["his_app", "his_report"]) {
      const r = await owner.query("SELECT has_function_privilege($1, 'approval_request_guard()', 'EXECUTE') AS ok", [role]);
      expect(r.rows[0].ok, role).toBe(false);
    }
  });
});
