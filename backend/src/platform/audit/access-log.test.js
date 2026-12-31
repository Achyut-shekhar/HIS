// Access and lookup logging, against the real test database. The database
// function itself (his_record_access) is tested in test/db-guarantees.test.js.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asSystem, ownerClient, testDb } from "#test/helpers.js";
import { createPrisma } from "../db/client.js";
import { pgCode, withTx } from "../db/tx.js";
import { LOOKUP_MODES, MAX_LOOKUP_IDS, RECORD_LOOKUP, recordAccess, recordLookup } from "./access-log.js";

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

const newDepartment = () =>
  asSystem(prisma, (tx) => tx.department.create({ data: { code: `A${randomUUID().slice(0, 8)}`, name: "Access log" }, select: { id: true } }));
const accessRows = async (rowId) =>
  (await owner.query("SELECT user_id, request_id, changed_fields, row_digest FROM audit_event WHERE row_id = $1 AND action = 'ACCESS' ORDER BY occurred_at", [rowId])).rows;

describe("recordAccess", () => {
  it("writes one ACCESS row per user and row, then none again within 15 minutes", async () => {
    const { id } = await newDepartment();
    const userId = randomUUID();
    const requestId = randomUUID();
    expect(await withTx(prisma, { userId, requestId }, (tx) => recordAccess(tx, "department", id))).toBe(true);
    expect(await withTx(prisma, { userId }, (tx) => recordAccess(tx, "department", id))).toBe(false);
    expect(await accessRows(id)).toEqual([{ user_id: userId, request_id: requestId, changed_fields: null, row_digest: null }]);
  });

  it("an upper-case id is the same row", async () => {
    const { id } = await newDepartment();
    const userId = randomUUID();
    expect(await withTx(prisma, { userId }, (tx) => recordAccess(tx, "department", id.toUpperCase()))).toBe(true);
    expect(await withTx(prisma, { userId }, (tx) => recordAccess(tx, "department", id))).toBe(false);
    expect(await accessRows(id)).toHaveLength(1);
  });

  it.each([
    ["no table", undefined, "ok"],
    ["a table name with SQL in it", "department; DROP TABLE x", "ok"],
    ["an upper-case table name", "Department", "ok"],
    ["no row id", "department", undefined],
    ["a phone number as the row id", "department", "9876543210"],
    ["a name as the row id", "department", "Ramesh Kumar"],
  ])("refuses %s before reaching the database", async (_label, table, rowId) => {
    const { id } = await newDepartment();
    const err = await withTx(prisma, { userId: randomUUID() }, (tx) => recordAccess(tx, table, rowId === "ok" ? id : rowId)).catch((e) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect(err.message).not.toMatch(/9876543210|Ramesh/);
  });

  it("fails (and so fails the read) outside withTx, for an unaudited table and for a row that does not exist", async () => {
    const { id } = await newDepartment();
    expect(pgCode(await recordAccess(prisma, "department", id).catch((e) => e))).toBe("HIS01");
    const inTx = (table, rowId) => withTx(prisma, { userId: randomUUID() }, (tx) => recordAccess(tx, table, rowId)).catch((e) => e);
    const event = await prisma.securityEvent.create({ data: { kind: "test_access_target" }, select: { id: true } });
    expect(pgCode(await inTx("security_event", event.id))).toBe("HIS02"); // exists, but not an audited table
    expect(pgCode(await inTx("department", randomUUID()))).toBe("HIS02");
    expect(await accessRows(id)).toEqual([]);
  });
});

describe("recordLookup", () => {
  const lookups = async (userId) =>
    (await owner.query("SELECT kind, user_id, session_id, detail, detail::text AS raw FROM security_event WHERE user_id = $1 ORDER BY occurred_at", [userId])).rows;

  it("writes one record_lookup row with the mode and the ids found, never the typed value", async () => {
    const userId = randomUUID();
    const sessionId = randomUUID();
    const ids = [randomUUID(), randomUUID().toUpperCase()];
    await recordLookup(prisma, { userId, sessionId, requestId: randomUUID() }, { subject: "patient", mode: "mobile", ids });
    const rows = await lookups(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: RECORD_LOOKUP,
      user_id: userId,
      session_id: sessionId,
      detail: { subject: "patient", mode: "mobile", results: 2, ids: ids.map((i) => i.toLowerCase()) },
    });
    expect(Object.keys(rows[0].detail).sort()).toEqual(["ids", "mode", "results", "subject"]);
  });

  it("logs misses too, and works inside a transaction", async () => {
    const userId = randomUUID();
    await withTx(prisma, { userId }, (tx) => recordLookup(tx, { userId, sessionId: null }, { subject: "patient", mode: "uhid", ids: [] }));
    const rows = await lookups(userId);
    expect(rows.map((r) => r.detail)).toEqual([{ subject: "patient", mode: "uhid", results: 0, ids: [] }]);
    expect(rows[0].session_id).toBeNull();
  });

  it("accepts every lookup mode", async () => {
    const userId = randomUUID();
    for (const mode of LOOKUP_MODES) await recordLookup(prisma, { userId }, { subject: "patient", mode, ids: [] });
    expect((await lookups(userId)).map((r) => r.detail.mode)).toEqual([...LOOKUP_MODES]);
    expect(LOOKUP_MODES).toEqual(["uhid", "mobile", "legacy_mrn", "name", "duplicate_check", "mlc_register", "appointment_no"]);
  });

  const asUser = (userId) => ({ userId });
  it.each([
    ["no ctx", () => undefined, { subject: "patient", mode: "name", ids: [] }],
    ["a ctx without a user", () => ({ sessionId: null }), { subject: "patient", mode: "name", ids: [] }],
    ["a malformed session id", (userId) => ({ userId, sessionId: "s1" }), { subject: "patient", mode: "name", ids: [] }],
    ["an unknown mode", asUser, { subject: "patient", mode: "dob", ids: [] }],
    ["no subject", asUser, { mode: "name", ids: [] }],
    ["a subject with spaces", asUser, { subject: "patient name", mode: "name", ids: [] }],
    ["ids that are not an array", asUser, { subject: "patient", mode: "name", ids: "x" }],
    ["a typed name in ids", asUser, { subject: "patient", mode: "name", ids: ["Ramesh Kumar"] }],
    ["a typed mobile in ids", asUser, { subject: "patient", mode: "mobile", ids: ["9876543210"] }],
    ["too many ids", asUser, { subject: "patient", mode: "name", ids: Array.from({ length: MAX_LOOKUP_IDS + 1 }, () => randomUUID()) }],
  ])("refuses %s and writes nothing", async (_label, makeCtx, entry) => {
    const userId = randomUUID();
    const err = await recordLookup(prisma, makeCtx(userId), entry).catch((e) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect(err.message).not.toMatch(/Ramesh|9876543210/);
    expect(await lookups(userId)).toEqual([]);
  });

  it(`takes up to ${MAX_LOOKUP_IDS} ids`, async () => {
    const userId = randomUUID();
    const ids = Array.from({ length: MAX_LOOKUP_IDS }, () => randomUUID());
    await recordLookup(prisma, { userId }, { subject: "patient", mode: "duplicate_check", ids });
    expect((await lookups(userId))[0].detail.results).toBe(MAX_LOOKUP_IDS);
  });
});
