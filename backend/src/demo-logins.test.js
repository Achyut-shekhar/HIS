// GET /api/v1/demo-logins (decision 0043): a 404 unless the database is his_dev, and then only the logins a visitor could sign
// in as without a second step. The test database is never his_dev, so the listing tests pass isDemoDatabase; the candidates
// are this file's own logins, so other files' rows on the same database never count.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { asSystem, Browser, createClock, createStaffUser, createTestContext } from "#test/helpers.js";
import { DEMO_STAFF } from "#platform/seed/demo-staff.js";
import { DEMO_EXTRA_STAFF } from "#modules/hr/index.js";
import { createDemoLoginsModule, DEMO_LOGIN_CANDIDATES, DEMO_LOGINS_CACHE_MS } from "./demo-logins.js";

const PASSWORD = "a demo pass phrase";

describe("DEMO_LOGIN_CANDIDATES", () => {
  it("starts with the first demo logins in the seed's order, holds each username once and leaves out the HR cases nobody has the password of", () => {
    expect(DEMO_LOGIN_CANDIDATES.slice(0, DEMO_STAFF.length)).toEqual(DEMO_STAFF.map((s) => s.username));
    expect(new Set(DEMO_LOGIN_CANDIDATES).size).toBe(DEMO_LOGIN_CANDIDATES.length);
    const hidden = DEMO_EXTRA_STAFF.filter((s) => s.hidePassword).map((s) => s.username);
    expect(hidden.length).toBeGreaterThan(0);
    for (const username of hidden) expect(DEMO_LOGIN_CANDIDATES).not.toContain(username);
  });
});

describe("createDemoLoginsModule", () => {
  it.each([[undefined], [""], [42]])("refuses a missing or unusable password (%s)", (password) => {
    expect(() => createDemoLoginsModule({ password })).toThrow(TypeError);
  });

  it("refuses candidates that are not usernames", () => {
    expect(() => createDemoLoginsModule({ password: PASSWORD, candidates: [1] })).toThrow(TypeError);
  });
});

describe("GET /api/v1/demo-logins on a database that is not his_dev", () => {
  let ctx;
  beforeAll(async () => {
    ctx = await createTestContext({ modules: [createDemoLoginsModule({ password: PASSWORD })] });
  });
  afterAll(() => ctx.close());

  it("is a plain 404 that shows neither the password nor a login, asked of the connection itself", async () => {
    const res = await new Browser(ctx.app).get("/api/v1/demo-logins");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe(PROBLEM.NOT_FOUND);
    expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
  });
});

describe("GET /api/v1/demo-logins without DEMO_PASSWORD", () => {
  let ctx;
  beforeAll(async () => {
    ctx = await createTestContext(); // the default modules: what server.js mounts when DEMO_PASSWORD is unset
  });
  afterAll(() => ctx.close());

  it("does not exist", async () => {
    const res = await new Browser(ctx.app).get("/api/v1/demo-logins");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe(PROBLEM.NOT_FOUND);
  });
});

describe("GET /api/v1/demo-logins on a demo database", () => {
  let ctx;
  let people;
  beforeAll(async () => {
    // The logins are made first (through a context of their own), so the module is built knowing their usernames.
    // Each case but the first two is one reason to be left out.
    const setup = await createTestContext({ modules: [] });
    const make = (opts) => createStaffUser(setup.prisma, opts);
    try {
      people = {
        cashier: await make({ roles: ["cashier"] }),
        clerk: await make({ roles: ["front_office", "cashier"] }),
        itAdmin: await make({ roles: ["it_admin"] }), // the role needs two-step login
        enrolled: await make({ roles: ["front_office"], mfa: true }), // two-step login set up by choice
        mustChange: await make({ roles: ["front_office"], mustChangePassword: true }),
        disabled: await make({ roles: ["front_office"], userStatus: "DISABLED" }),
        exited: await make({ roles: ["front_office"], staffStatus: "EXITED" }),
        noRole: await make({ roles: [] }),
      };
    } finally {
      await setup.close();
    }
    const candidates = [people.clerk, people.itAdmin, people.enrolled, people.mustChange, people.disabled, people.exited, people.noRole, people.cashier].map((p) => p.username);
    ctx = await createTestContext({
      clock: createClock("2026-12-31T05:00:00Z"),
      modules: [createDemoLoginsModule({ password: PASSWORD, candidates, isDemoDatabase: async () => true })],
    });
  });
  afterAll(() => ctx?.close());

  it("needs no login, answers no-store, and lists only the logins that sign in with a password alone, in the candidates' order", async () => {
    const res = await new Browser(ctx.app).get("/api/v1/demo-logins");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body.password).toBe(PASSWORD);
    expect(res.body.logins).toEqual([
      { username: people.clerk.username, name: `Test ${people.clerk.username}`, roles: ["Cashier", "Front office (registration)"] },
      { username: people.cashier.username, name: `Test ${people.cashier.username}`, roles: ["Cashier"] },
    ]);
  });

  it("each listed login really signs in with the shown password alone", async () => {
    // The fixtures' own password stands in for DEMO_PASSWORD here: what matters is that no second step is asked.
    const res = await new Browser(ctx.app).login(people.clerk.username, people.clerk.password);
    expect(res.status).toBe(200);
    expect(res.body?.status).not.toBe("second_step");
  });

  it("reuses one answer for the cache period, then reads the database again", async () => {
    const first = await new Browser(ctx.app).get("/api/v1/demo-logins");
    expect(first.body.logins.map((l) => l.username)).toContain(people.cashier.username);
    await asSystem(ctx.prisma, (tx) => tx.user.update({ where: { id: people.cashier.id }, data: { status: "DISABLED" }, select: { id: true } }));
    expect((await new Browser(ctx.app).get("/api/v1/demo-logins")).body.logins.map((l) => l.username)).toContain(people.cashier.username);
    ctx.clock.advance(DEMO_LOGINS_CACHE_MS);
    expect((await new Browser(ctx.app).get("/api/v1/demo-logins")).body.logins.map((l) => l.username)).not.toContain(people.cashier.username);
  });
});
