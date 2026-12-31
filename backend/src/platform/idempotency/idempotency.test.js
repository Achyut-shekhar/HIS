// Idempotency keys: the fingerprint, the middleware, and idempotent() against
// the real test database, directly and through POST /probe/idempotent.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  asSystem,
  Browser,
  createTestContext,
  loginAs,
  ownerClient,
  PROBE_FAIL_HEADER,
  PROBE_IDEMPOTENCY_SCOPE,
} from "#test/helpers.js";
import { pgCode, withTx } from "../db/tx.js";
import { HttpProblem } from "../http/problem.js";
import { canonicalJson, fingerprint, idempotent, IDEMPOTENCY_LOCK_TIMEOUT, isIdempotencyScope, requireIdempotencyKey } from "./index.js";

const PROBE_URL = "/api/v1/probe/idempotent";
const HEX64 = /^[0-9a-f]{64}$/;
const uniqueName = (tag) => `Idem ${tag} ${randomUUID().slice(0, 8)}`;

describe("fingerprint", () => {
  const scope = "probe.department";

  it("is a SHA-256 of the canonical { scope, body }, pinned so stored hashes stay valid across releases", () => {
    const body = { name: "Ward \u00e9 7", tags: ["b", "a"], nested: { z: 1, a: null, u: undefined } };
    expect(canonicalJson({ scope, body })).toBe('{"body":{"name":"Ward \u00e9 7","nested":{"a":null,"z":1},"tags":["b","a"]},"scope":"probe.department"}');
    expect(fingerprint(scope, body)).toBe("2683cfc236aef28d99f528b7ba72f2250c82d1ea2fdc0eb02afb564d42c726ce");
  });

  it("does not depend on key order, at any depth", () => {
    const a = { name: "x", relative: { relation: "FATHER", name: "y" }, list: [{ p: 1, q: 2 }] };
    const b = { list: [{ q: 2, p: 1 }], relative: { name: "y", relation: "FATHER" }, name: "x" };
    expect(fingerprint(scope, a)).toBe(fingerprint(scope, b));
    expect(fingerprint(scope, a)).toMatch(HEX64);
  });

  it("differs by body, by scope and by array order", () => {
    const body = { name: "x", tags: [1, 2] };
    expect(fingerprint(scope, body)).not.toBe(fingerprint(scope, { ...body, name: "y" }));
    expect(fingerprint(scope, body)).not.toBe(fingerprint("probe.other", body));
    expect(fingerprint(scope, body)).not.toBe(fingerprint(scope, { ...body, tags: [2, 1] }));
    expect(fingerprint(scope, { n: 1 })).not.toBe(fingerprint(scope, { n: "1" }));
    expect(fingerprint(scope, { n: null })).not.toBe(fingerprint(scope, {}));
  });

  it("drops undefined properties, so an omitted optional field and an undefined one match", () => {
    expect(fingerprint(scope, { a: 1, b: undefined })).toBe(fingerprint(scope, { a: 1 }));
    expect(fingerprint(scope, { a: { b: undefined } })).toBe(fingerprint(scope, { a: {} }));
    expect(fingerprint(scope, undefined)).toBe(fingerprint(scope, undefined));
  });

  it("treats -0 as 0 and own __proto__ keys as ordinary keys", () => {
    expect(canonicalJson({ n: -0 })).toBe('{"n":0}');
    expect(canonicalJson(JSON.parse('{"__proto__":{"x":1},"a":2}'))).toBe('{"__proto__":{"x":1},"a":2}');
    expect(canonicalJson(Object.assign(Object.create(null), { b: 1, a: 2 }))).toBe('{"a":2,"b":1}');
  });

  it.each([
    ["a function", { f: () => 1 }],
    ["a symbol", { s: Symbol("x") }],
    ["a bigint", { n: 1n }],
    ["NaN", { n: NaN }],
    ["Infinity", { n: Infinity }],
    ["a Date", { d: new Date(0) }],
    ["a Map", { m: new Map() }],
    ["undefined in an array", { a: [1, undefined] }],
    ["a hole in an array", { a: [1, , 3] }], // eslint-disable-line no-sparse-arrays
    ["undefined at the top", undefined],
  ])("refuses %s rather than hashing something JSON would change", (_label, value) => {
    expect(() => canonicalJson(value)).toThrow(TypeError);
  });

  it("refuses cycles and runaway nesting", () => {
    const cyclic = { a: 1 };
    cyclic.self = cyclic;
    expect(() => canonicalJson(cyclic)).toThrow(TypeError);
    let deep = {};
    for (let i = 0; i < 100; i++) deep = { d: deep };
    expect(() => canonicalJson(deep)).toThrow(TypeError);
  });

  it("needs a dotted lower-case scope of at most 64 characters", () => {
    for (const ok of ["patients.register", "probe.department", "a.b", `a.${"b".repeat(62)}`]) expect(isIdempotencyScope(ok), ok).toBe(true);
    for (const bad of ["", "patients", "Patients.register", "patients.register ", "patients..register", ".a", "a.", "1a.b", `a.${"b".repeat(63)}`, null, 7]) {
      expect(isIdempotencyScope(bad), String(bad)).toBe(false);
      expect(() => fingerprint(bad, {}), String(bad)).toThrow(TypeError);
    }
  });
});

describe("requireIdempotencyKey", () => {
  const middleware = requireIdempotencyKey("probe.department");
  const run = (headers, body = { name: "x" }) => {
    const req = { body, get: (name) => headers[name.toLowerCase()] };
    const res = { locals: {} };
    let nextCalled = false;
    middleware(req, res, () => (nextCalled = true));
    return { res, nextCalled };
  };
  const problemOf = (fn) => {
    try {
      fn();
    } catch (err) {
      return err;
    }
    throw new Error("expected a problem");
  };

  it("refuses an invalid scope when the router is built", () => {
    for (const bad of [undefined, "", "Probe.Department", "probe"]) expect(() => requireIdempotencyKey(bad)).toThrow(TypeError);
  });

  it.each([
    ["no header", {}],
    ["an empty header", { "idempotency-key": "" }],
    ["abc", { "idempotency-key": "abc" }],
    ["a v1 UUID", { "idempotency-key": "6fa459ea-ee8a-11ca-8a5c-00aa00a1b2c3" }],
    ["a UUID with spaces inside", { "idempotency-key": "8f14e45f-ceea-467f-a0e6- 1234567890ab" }],
    ["two keys joined", { "idempotency-key": `${randomUUID()}, ${randomUUID()}` }],
  ])("%s is 400 idempotency_key_required", (_label, headers) => {
    const err = problemOf(() => run(headers));
    expect(err).toBeInstanceOf(HttpProblem);
    expect(err).toMatchObject({ status: 400, code: "idempotency_key_required" });
  });

  it("keeps the key lower-cased with the scope and the parsed body's hash, frozen", () => {
    const key = randomUUID();
    const { res, nextCalled } = run({ "idempotency-key": key.toUpperCase() }, { name: "Ward 1" });
    expect(nextCalled).toBe(true);
    expect(res.locals.idempotency).toEqual({ key, scope: "probe.department", requestHash: fingerprint("probe.department", { name: "Ward 1" }) });
    expect(Object.isFrozen(res.locals.idempotency)).toBe(true);
  });
});

describe("idempotent() in a transaction", () => {
  let ctx;
  let owner;
  beforeAll(async () => {
    ctx = await createTestContext();
    owner = await ownerClient();
  });
  afterAll(async () => {
    await owner.end();
    await ctx.close();
  });

  const idemFor = (scope, body, key = randomUUID()) => ({ key, scope, requestHash: fingerprint(scope, body) });
  const keyRows = async (key) => (await owner.query("SELECT * FROM idempotency_key WHERE key = $1", [key])).rows;
  const createDept = (tx, name) => tx.department.create({ data: { code: `K${randomUUID().slice(0, 8)}`, name }, select: { id: true } });

  it("refuses to run without res.locals.idempotency or a function", async () => {
    const userId = randomUUID();
    const good = idemFor("test.alpha", {});
    for (const bad of [undefined, {}, { ...good, key: good.key.toUpperCase() }, { ...good, key: "abc" }, { ...good, scope: "Bad" }, { ...good, requestHash: "x" }]) {
      await expect(withTx(ctx.prisma, { userId }, (tx) => idempotent(tx, bad, async () => ({})))).rejects.toThrow(TypeError);
    }
    await expect(withTx(ctx.prisma, { userId }, (tx) => idempotent(tx, good, null))).rejects.toThrow(TypeError);
    expect(await keyRows(good.key)).toEqual([]);
  });

  it("runs fn once; a repeat replays the stored outcome without calling fn", async () => {
    const userId = randomUUID();
    const idem = idemFor("test.alpha", { n: 1 });
    let calls = 0;
    const run = () =>
      withTx(ctx.prisma, { userId }, (tx) =>
        idempotent(tx, idem, async () => {
          calls++;
          const d = await createDept(tx, "Idem direct");
          return { status: 201, resourceId: d.id.toUpperCase(), extra: "first run only" };
        }),
      );
    const first = await run();
    const second = await run();
    expect(calls).toBe(1);
    expect(first).toEqual({ replayed: false, status: 201, resourceId: first.resourceId, extra: "first run only" });
    expect(first.resourceId).toBe(first.resourceId.toLowerCase());
    expect(second).toEqual({ replayed: true, status: 201, resourceId: first.resourceId });
    const rows = await keyRows(idem.key);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ scope: "test.alpha", request_hash: idem.requestHash, response_status: 201, resource_id: first.resourceId, created_by_id: userId });
  });

  it("the same key for another kind of request is 422 without the other record's id", async () => {
    const userId = randomUUID();
    const key = randomUUID();
    await withTx(ctx.prisma, { userId }, (tx) =>
      idempotent(tx, idemFor("test.alpha", { n: 1 }, key), async () => ({ status: 201, resourceId: (await createDept(tx, "Idem alpha")).id })),
    );
    const err = await withTx(ctx.prisma, { userId }, (tx) => idempotent(tx, idemFor("test.beta", { n: 1 }, key), async () => ({ status: 201, resourceId: randomUUID() }))).catch((e) => e);
    expect(err).toBeInstanceOf(HttpProblem);
    expect(err).toMatchObject({ status: 422, code: "idempotency_key_reused", extra: {} });
  });

  it("compares the scope on its own, not only through the hash", async () => {
    const userId = randomUUID();
    const first = idemFor("test.alpha", { n: 1 });
    await withTx(ctx.prisma, { userId }, (tx) => idempotent(tx, first, async () => ({ status: 201, resourceId: (await createDept(tx, "Idem scope")).id })));
    const sameHashOtherScope = { ...first, scope: "test.beta" };
    const err = await withTx(ctx.prisma, { userId }, (tx) => idempotent(tx, sameHashOtherScope, async () => ({ status: 201, resourceId: randomUUID() }))).catch((e) => e);
    expect(err).toMatchObject({ status: 422, code: "idempotency_key_reused", extra: {} });
  });

  it.each([
    ["nothing", undefined],
    ["a 3xx status", { status: 302, resourceId: randomUUID() }],
    ["a status as text", { status: "201", resourceId: randomUUID() }],
    ["no resource id", { status: 201 }],
    ["a resource id that is not a UUID", { status: 201, resourceId: "12345" }],
  ])("fn returning %s is a bug: it throws and the claim is rolled back", async (_label, outcome) => {
    const idem = idemFor("test.alpha", { n: 2 });
    await expect(withTx(ctx.prisma, { userId: randomUUID() }, (tx) => idempotent(tx, idem, async () => outcome))).rejects.toThrow(TypeError);
    expect(await keyRows(idem.key)).toEqual([]);
  });

  it("bounds the wait for a twin at 3 s, unless the transaction already set lock_timeout", async () => {
    const seen = async (setFirst) =>
      withTx(ctx.prisma, { userId: randomUUID() }, async (tx) => {
        if (setFirst) await tx.$executeRaw`SELECT set_config('lock_timeout', ${setFirst}, true)`;
        let inside;
        await idempotent(tx, idemFor("test.alpha", { n: 3 }), async () => {
          [{ inside }] = await tx.$queryRaw`SELECT current_setting('lock_timeout') AS inside`;
          return { status: 201, resourceId: randomUUID() };
        });
        return inside;
      });
    expect(IDEMPOTENCY_LOCK_TIMEOUT).toBe("3s");
    expect(await seen(null)).toBe("3s");
    expect(await seen("200ms")).toBe("200ms");
    expect(await seen("10s")).toBe("10s");
    // and nothing leaks past the transaction
    const [{ after }] = await ctx.prisma.$queryRaw`SELECT current_setting('lock_timeout') AS after`;
    expect(after).toBe("0");
  });
});

describe("POST /probe/idempotent (a creating route)", () => {
  let ctx;
  let owner;
  let alice;
  let bob;
  beforeAll(async () => {
    ctx = await createTestContext();
    owner = await ownerClient();
    alice = await loginAs(ctx, { roles: ["it_admin"] });
    bob = await loginAs(ctx, { roles: ["it_admin"] });
  });
  afterAll(async () => {
    await owner.end();
    await ctx.close();
  });

  const post = (who, body, key, headers = {}) => who.browser.post(PROBE_URL, body, key === undefined ? headers : { "Idempotency-Key": key, ...headers });
  const keyRows = async (key) => (await owner.query("SELECT *, row_to_json(k)::text AS raw FROM idempotency_key k WHERE key = $1", [key])).rows;
  const deptsNamed = async (name) => (await owner.query("SELECT id FROM department WHERE name = $1", [name])).rows;

  function expectProblem(res, status, code) {
    expect(res.status).toBe(status);
    expect(res.headers["content-type"]).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ status, code });
  }

  it("needs a login and the CSRF token before anything else", async () => {
    const anonymous = new Browser(ctx.app);
    await anonymous.get("/api/v1/auth/csrf"); // the CSRF guard runs first, for every POST
    expectProblem(await anonymous.post(PROBE_URL, { name: "x" }, { "Idempotency-Key": randomUUID() }), 401, "auth_required");
    const noCsrf = alice.browser.clone();
    for (const [k, c] of noCsrf.cookies) if (c.name === "__Host-his_csrf") noCsrf.cookies.delete(k);
    expectProblem(await noCsrf.post(PROBE_URL, { name: "x" }, { "Idempotency-Key": randomUUID() }), 403, "csrf_failed");
  });

  it("no key, or 'abc', is 400 idempotency_key_required and creates nothing", async () => {
    const name = uniqueName("nokey");
    expectProblem(await post(alice, { name }), 400, "idempotency_key_required");
    expectProblem(await post(alice, { name }, "abc"), 400, "idempotency_key_required");
    expect(await deptsNamed(name)).toEqual([]);
  });

  it("a bad body is 422 before the key is looked at", async () => {
    expectProblem(await post(alice, { name: "x", extra: 1 }), 422, "validation_failed");
  });

  it("the same key and body twice: the second is a replay of the same record, with one key row", async () => {
    const name = uniqueName("twice");
    const key = randomUUID();
    const first = await post(alice, { name }, key);
    expect(first.status).toBe(201);
    expect(first.headers["idempotent-replayed"]).toBeUndefined();
    const second = await post(alice, { name }, key);
    expect(second.status).toBe(201);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect(second.body.department.id).toBe(first.body.department.id);
    expect(second.headers.location).toBe(first.headers.location);
    expect(await deptsNamed(name)).toHaveLength(1);
    expect(await keyRows(key)).toHaveLength(1);
  });

  it("a key sent in upper case is the same key", async () => {
    const name = uniqueName("case");
    const key = randomUUID();
    const first = await post(alice, { name }, key.toUpperCase());
    const second = await post(alice, { name }, key);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect(second.body.department.id).toBe(first.body.department.id);
    expect((await keyRows(key))[0].key).toBe(key);
  });

  it("a replay shows the record as it is now", async () => {
    const name = uniqueName("now");
    const key = randomUUID();
    const first = await post(alice, { name }, key);
    await asSystem(ctx.prisma, (tx) => tx.department.update({ where: { id: first.body.department.id }, data: { name: `${name} renamed` } }));
    const replay = await post(alice, { name }, key);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.department.name).toBe(`${name} renamed`);
  });

  it("5 parallel requests with one key create one record, and all answer with it", async () => {
    const name = uniqueName("parallel");
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 5 }, () => post(alice, { name }, key)));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(results.map((r) => r.body.department.id)).size).toBe(1);
    expect(results.filter((r) => r.headers["idempotent-replayed"] !== "true")).toHaveLength(1);
    expect(await deptsNamed(name)).toHaveLength(1);
    expect(await keyRows(key)).toHaveLength(1);
  });

  it("the same key with a changed body is 422 idempotency_key_reused, naming the first record", async () => {
    const name = uniqueName("changed");
    const key = randomUUID();
    const first = await post(alice, { name }, key);
    const res = await post(alice, { name: `${name} 2` }, key);
    expectProblem(res, 422, "idempotency_key_reused");
    expect(res.body.resourceId).toBe(first.body.department.id);
    expect(await deptsNamed(`${name} 2`)).toEqual([]);
  });

  it("another user's identical key and body is their own request", async () => {
    const name = uniqueName("users");
    const key = randomUUID();
    const a = await post(alice, { name }, key);
    const b = await post(bob, { name }, key);
    expect(b.status).toBe(201);
    expect(b.headers["idempotent-replayed"]).toBeUndefined();
    expect(b.body.department.id).not.toBe(a.body.department.id);
    const rows = await keyRows(key);
    expect(rows.map((r) => r.created_by_id).sort()).toEqual([alice.user.id, bob.user.id].sort());
  });

  it("an error inside fn leaves no key row and no record, and the same request then runs", async () => {
    const name = uniqueName("fails");
    const key = randomUUID();
    const failed = await post(alice, { name }, key, { [PROBE_FAIL_HEADER]: "1" });
    expectProblem(failed, 500, "internal");
    expect(await keyRows(key)).toEqual([]);
    expect(await deptsNamed(name)).toEqual([]);
    const retry = await post(alice, { name }, key);
    expect(retry.status).toBe(201);
    expect(retry.headers["idempotent-replayed"]).toBeUndefined();
    expect(await deptsNamed(name)).toHaveLength(1);
  });

  it("a twin still holding the key makes the request wait at most 3 s, then 503 try_again", async () => {
    const name = uniqueName("twin");
    const key = randomUUID();
    const holder = await ownerClient();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT set_config('app.user_id', $1, true)", [alice.user.id]);
      await holder.query("INSERT INTO idempotency_key (key, scope, request_hash) VALUES ($1, $2, $3)", [
        key,
        PROBE_IDEMPOTENCY_SCOPE,
        fingerprint(PROBE_IDEMPOTENCY_SCOPE, { name }),
      ]);
      const started = Date.now();
      const res = await post(alice, { name }, key);
      const waited = Date.now() - started;
      expectProblem(res, 503, "try_again");
      expect(res.headers["retry-after"]).toBe("1");
      expect(waited).toBeGreaterThanOrEqual(2_900);
      expect(waited).toBeLessThan(4_900); // before withTx's own 5 s timeout
      await holder.query("ROLLBACK");
    } finally {
      await holder.end();
    }
    const retry = await post(alice, { name }, key);
    expect(retry.status).toBe(201);
    expect(retry.headers["idempotent-replayed"]).toBeUndefined();
  });

  it("the key row holds the scope, the hash and the outcome, never body values", async () => {
    const name = uniqueName("Ramesh Kumar 9876543210");
    const key = randomUUID();
    const res = await post(alice, { name }, key);
    const [row] = await keyRows(key);
    expect(row).toMatchObject({ scope: PROBE_IDEMPOTENCY_SCOPE, response_status: 201, resource_id: res.body.department.id, created_by_id: alice.user.id });
    expect(row.request_hash).toMatch(HEX64);
    expect(row.raw).not.toContain("Ramesh");
    expect(row.raw).not.toContain("9876543210");
  });

  it("every committed key row has both a status and a resource id", async () => {
    // Only this route's rows: test/db-guarantees.test.js commits bare claims on
    // purpose (scope test.scope), and test files run in no fixed order.
    const { rows } = await owner.query(
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE response_status IS NULL OR resource_id IS NULL)::int AS open FROM idempotency_key WHERE scope = $1",
      [PROBE_IDEMPOTENCY_SCOPE],
    );
    expect(rows[0].total).toBeGreaterThan(0);
    expect(rows[0].open).toBe(0);
  });

  it("the database refuses a second claim of a committed key outright (the backstop under ON CONFLICT)", async () => {
    const name = uniqueName("backstop");
    const key = randomUUID();
    await post(alice, { name }, key);
    const err = await withTx(ctx.prisma, { userId: alice.user.id }, (tx) =>
      tx.$executeRaw`INSERT INTO idempotency_key (key, scope, request_hash) VALUES (${key}::uuid, ${PROBE_IDEMPOTENCY_SCOPE}, ${"0".repeat(64)})`,
    ).catch((e) => e);
    expect(pgCode(err)).toBe("23505");
  });
});
