// Named advisory locks, against the real test database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ownerClient, testDb } from "#test/helpers.js";
import { classifyError } from "../http/problem.js";
import { createPrisma } from "./client.js";
import { isLockName, lockByName } from "./locks.js";
import { pgCode, SYSTEM_USER_ID, withTx } from "./tx.js";

let prisma;
let owner;

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 4 });
  owner = await ownerClient();
});

afterAll(async () => {
  await prisma.$disconnect();
  await owner.end();
});

const ctx = { userId: SYSTEM_USER_ID };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lockName = (tag) => `test.lock.${tag}.${Math.random().toString(36).slice(2, 10)}`;

/** Holds the lock in its own transaction until release() is called. */
async function holdInTx(name) {
  let release;
  const released = new Promise((r) => (release = r));
  let locked;
  const isLocked = new Promise((r) => (locked = r));
  const done = withTx(prisma, ctx, async (tx) => {
    await lockByName(tx, name);
    locked();
    await released;
  });
  await isLocked;
  return { release, done };
}

describe("lockByName", () => {
  it("makes a second transaction wait until the first one ends", async () => {
    const name = lockName("serial");
    const holder = await holdInTx(name);
    const events = [];
    const waiter = withTx(prisma, ctx, async (tx) => {
      await lockByName(tx, name);
      events.push("waiter got the lock");
    });
    await sleep(300);
    expect(events).toEqual([]); // still waiting
    events.push("holder commits");
    holder.release();
    await holder.done;
    await waiter;
    expect(events).toEqual(["holder commits", "waiter got the lock"]);
  });

  it("is released when the transaction rolls back", async () => {
    const name = lockName("rollback");
    await expect(
      withTx(prisma, ctx, async (tx) => {
        await lockByName(tx, name);
        throw new Error("roll back");
      }),
    ).rejects.toThrow("roll back");
    const { rows } = await owner.query("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS got", [name]);
    expect(rows[0].got).toBe(true);
    await owner.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [name]);
  });

  it("does not block a different name", async () => {
    const holder = await holdInTx(lockName("a"));
    try {
      await withTx(prisma, ctx, (tx) => lockByName(tx, lockName("b")), { timeoutMs: 2000 });
    } finally {
      holder.release();
      await holder.done;
    }
  });

  it("is the same lock SQL takes with hashtextextended(name, 0); lock_timeout gives 55P03, answered as 503 try_again", async () => {
    const name = lockName("sql");
    await owner.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [name]);
    try {
      const err = await withTx(prisma, ctx, async (tx) => {
        await tx.$executeRaw`SELECT set_config('lock_timeout', '150ms', true)`;
        await lockByName(tx, name);
      }).catch((e) => e);
      expect(pgCode(err)).toBe("55P03");
      expect(classifyError(err)).toMatchObject({ status: 503, code: "try_again", headers: { "Retry-After": "1" }, level: "warn" });
    } finally {
      await owner.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [name]);
    }
  });

  it("refuses to run outside withTx, where the lock would end with the statement", async () => {
    const name = lockName("outside");
    await expect(lockByName(prisma, name)).rejects.toThrow(/inside withTx/);
    // A plain transaction without a user is refused too.
    await expect(prisma.$transaction((tx) => lockByName(tx, name))).rejects.toThrow(/inside withTx/);
    // And it took nothing: the owner can still take the lock at once.
    const { rows } = await owner.query("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS got", [name]);
    expect(rows[0].got).toBe(true);
    await owner.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [name]);
  });

  it.each([[""], ["Patients.Register"], ["patients register"], ["x".repeat(129)], [42], [null], ["na\u00efve"]])(
    "refuses the name %j before touching the database",
    async (name) => {
      const tx = { $executeRaw: () => Promise.reject(new Error("must not be called")) };
      await expect(lockByName(tx, name)).rejects.toThrow(TypeError);
    },
  );

  it("isLockName agrees with lockByName, so a registry can check a name before any lock is taken", () => {
    for (const name of ["patients.register", "billing.tariff", "probe.approvals", "a", "x".repeat(128)]) expect(isLockName(name), name).toBe(true);
    for (const name of ["", "Billing.Tariff", "billing tariff", "x".repeat(129), 42, null, undefined]) expect(isLockName(name), String(name)).toBe(false);
  });
});
