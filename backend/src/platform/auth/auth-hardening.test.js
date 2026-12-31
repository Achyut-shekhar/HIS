// The cases from the Phase 0 security review: each one either reproduces a
// defect that was fixed or covers a path the first tests did not reach.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "#config";
import { asSystem, Browser, createClock, createStaffUser, createTestContext, resetLoginLimits, setGrantExpiry } from "#test/helpers.js";

const SEC = 1000;
const MIN = 60 * SEC;
const START = "2026-12-14T04:30:00Z"; // 10:00 IST
const clock = createClock(START);
let ctx;

beforeAll(async () => {
  ctx = await createTestContext({ clock });
});
afterAll(() => ctx.close());
beforeEach(async () => {
  clock.set(START);
  await resetLoginLimits(ctx.prisma);
});

async function loggedIn(opts, app = ctx.app) {
  const user = await createStaffUser(ctx.prisma, opts);
  const browser = new Browser(app);
  const res = await browser.login(user.username, user.password);
  expect(res.status).toBe(200);
  return { user, browser };
}

const sessionOf = (userId) =>
  ctx.prisma.session.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: "desc" } });

/** Polls until fn() is truthy, for effects that cross processes (NOTIFY). */
async function eventually(fn, { timeoutMs = 3000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("login lockout", () => {
  it("lets at most five guesses through even when they arrive at once", async () => {
    const user = await createStaffUser(ctx.prisma);
    const attempts = await Promise.all(
      Array.from({ length: 12 }, () => new Browser(ctx.app).login(user.username, "wrong guess")),
    );
    const statuses = attempts.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(7);
    expect((await new Browser(ctx.app).login(user.username, user.password)).status).toBe(429);
  });

  it("forgets a user's failures after a successful login", async () => {
    const user = await createStaffUser(ctx.prisma);
    for (let i = 0; i < 4; i++) expect((await new Browser(ctx.app).login(user.username, "nope")).status).toBe(401);
    expect((await new Browser(ctx.app).login(user.username, user.password)).status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await new Browser(ctx.app).login(user.username, "nope")).status).toBe(401);
    expect((await new Browser(ctx.app).login(user.username, user.password)).status).toBe(429);
  });

  it("limits failures per address across many usernames", async () => {
    const local = await createTestContext({ clock, config: { LOGIN_FAILS_PER_IP: "3" } });
    try {
      const from = { "X-Forwarded-For": "203.0.113.7" }; // the trusted local proxy reports the client
      const attempt = async (username, password) => {
        const b = new Browser(local.app);
        await b.get("/api/v1/auth/csrf");
        return b.post("/api/v1/auth/login", { username, password }, from);
      };
      for (let i = 0; i < 3; i++) expect((await attempt(`nobody_${i}`, "x")).status).toBe(401);
      const user = await createStaffUser(local.prisma);
      const blocked = await attempt(user.username, user.password);
      expect(blocked.status).toBe(429);
      // Another address is unaffected.
      const b = new Browser(local.app);
      expect((await b.login(user.username, user.password)).status).toBe(200);
    } finally {
      await local.close();
    }
  });

  it("guards the current-password check on password change the same way", async () => {
    const { browser } = await loggedIn();
    for (let i = 0; i < 5; i++) {
      const res = await browser.post("/api/v1/auth/password", { currentPassword: "wrong one", newPassword: "a brand new passphrase" });
      expect(res.status).toBe(422);
    }
    const res = await browser.post("/api/v1/auth/password", { currentPassword: "correct horse battery", newPassword: "a brand new passphrase" });
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("login_locked");
  });

  it("refuses to start with TRUST_PROXY=true, which would let clients fake their address", () => {
    const env = { ...process.env, NODE_ENV: "test", TRUST_PROXY: "true" };
    expect(() => loadConfig(env)).toThrow(/TRUST_PROXY/);
  });
});

describe("idle timeout", () => {
  it("is not held open by background refreshes or passive polling", async () => {
    const { browser } = await loggedIn();
    const passive = { "x-his-passive": "1" };
    for (const minute of [10.5, 21]) {
      clock.set(new Date(Date.parse(START) + minute * MIN));
      expect((await browser.refresh()).status).toBe(200);
      expect((await browser.get("/api/v1/auth/me", passive)).status).toBe(200);
    }
    clock.set(new Date(Date.parse(START) + 30.5 * MIN)); // no real request since login
    const res = await browser.refresh();
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: "session_ended", reason: "idle" });
  });

  it("is reset by real requests", async () => {
    const { browser } = await loggedIn();
    clock.advance(9 * MIN);
    expect((await browser.me()).status).toBe(200); // a real request at 9 minutes
    clock.advance(9 * MIN);
    expect((await browser.refresh()).status).toBe(200);
    expect((await browser.me()).status).toBe(200); // and at 18
    clock.advance(25 * MIN); // 43 minutes after login, 25 after the last request
    expect((await browser.refresh()).status).toBe(200);
  });

  it("is not enforced from another API process's stale cache", async () => {
    const other = await createTestContext({ clock }); // a second API process
    try {
      const { user, browser } = await loggedIn();
      const viaOther = new Browser(other.app, browser.cookies); // same browser, other process
      clock.advance(21 * MIN);
      expect((await browser.refresh()).status).toBe(200);
      clock.set(new Date(Date.parse(START) + 29 * MIN + 40 * SEC));
      // This process caches the session (last seen at login) without touching it.
      expect((await browser.get("/api/v1/auth/me", { "x-his-passive": "1" })).status).toBe(200);
      clock.advance(5 * SEC);
      expect((await viaOther.me()).status).toBe(200); // the user clicks; the other process records it
      clock.set(new Date(Date.parse(START) + 30 * MIN + 5 * SEC));
      // The cached copy says idle; the database says active 20 seconds ago.
      expect((await browser.me()).status).toBe(200);
      expect((await sessionOf(user.id)).revokedAt).toBeNull();
    } finally {
      await other.close();
    }
  });
});

describe("absolute session limit", () => {
  it("ends even a busy session at SESSION_MAX_SEC", async () => {
    const local = await createTestContext({ clock, config: { SESSION_MAX_SEC: "3600" } });
    try {
      const { browser } = await loggedIn(undefined, local.app);
      for (let i = 0; i < 6; i++) {
        clock.advance(9 * MIN);
        expect((await browser.refresh()).status).toBe(200);
        expect((await browser.me()).status).toBe(200);
      }
      clock.advance(7 * MIN); // 61 minutes after login
      const res = await browser.refresh();
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({ code: "session_ended", reason: "expired" });
    } finally {
      await local.close();
    }
  });
});

describe("account changes during a session", () => {
  it.each([
    ["user_disabled", (u) => asSystem(ctx.prisma, (tx) => tx.user.update({ where: { id: u.id }, data: { status: "DISABLED" } }))],
    ["user_locked", (u) => asSystem(ctx.prisma, (tx) => tx.user.update({ where: { id: u.id }, data: { status: "LOCKED" } }))],
    [
      "staff_suspended",
      (u) =>
        asSystem(ctx.prisma, async (tx) => {
          const { staffId } = await tx.user.findUniqueOrThrow({ where: { id: u.id }, select: { staffId: true } });
          await tx.staff.update({ where: { id: staffId }, data: { status: "SUSPENDED" } });
        }),
    ],
    [
      "token_version",
      (u) => asSystem(ctx.prisma, (tx) => tx.user.update({ where: { id: u.id }, data: { tokenVersion: { increment: 1 } } })),
    ],
  ])("end the session (%s)", async (reason, change) => {
    const { user, browser } = await loggedIn();
    expect((await browser.me()).status).toBe(200);
    await change(user);
    ctx.auth.cache.clear(); // stands in for the 30-second cache expiring
    const res = await browser.me();
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: "session_ended", reason });
    const session = await sessionOf(user.id);
    expect(session.revokedReason).toBe(reason);
    expect((await browser.refresh()).status).toBe(401);
  });

  it.each([["DISABLED"], ["LOCKED"]])("refuse login for a %s user", async (userStatus) => {
    const user = await createStaffUser(ctx.prisma, { userStatus });
    const res = await new Browser(ctx.app).login(user.username, user.password);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("account_unavailable");
  });

  it("refuse login for suspended staff", async () => {
    const user = await createStaffUser(ctx.prisma, { staffStatus: "SUSPENDED" });
    expect((await new Browser(ctx.app).login(user.username, user.password)).status).toBe(403);
  });
});

describe("permissions", () => {
  async function auditGrant(userId) {
    const role = await ctx.prisma.role.findUniqueOrThrow({ where: { code: "it_admin" } });
    return ctx.prisma.userRole.findFirstOrThrow({ where: { userId, roleId: role.id } });
  }

  it("a revoked role stops working", async () => {
    const { user, browser } = await loggedIn({ roles: ["it_admin"] });
    expect((await browser.get("/api/v1/probe/audit")).status).toBe(200);
    const grant = await auditGrant(user.id);
    await asSystem(ctx.prisma, (tx) => tx.userRole.update({ where: { id: grant.id }, data: { revokedAt: clock.now() } }));
    ctx.auth.cache.clear();
    expect((await browser.get("/api/v1/probe/audit")).status).toBe(403);
  });

  it("an expired role stops working at its end time", async () => {
    const { user, browser } = await loggedIn({ roles: ["it_admin"] });
    const grant = await auditGrant(user.id);
    // As the owner: the app never edits an expiry, and this test's clock is behind the database's.
    await setGrantExpiry(grant.id, new Date(clock.now().getTime() + 5 * MIN));
    ctx.auth.cache.clear();
    expect((await browser.get("/api/v1/probe/audit")).status).toBe(200);
    clock.advance(5 * MIN + SEC);
    ctx.auth.cache.clear();
    expect((await browser.get("/api/v1/probe/audit")).status).toBe(403);
  });
});

describe("revocation across API processes", () => {
  it("a logout on one process ends the session on another within seconds, cache or not", async () => {
    const a = await createTestContext({ clock });
    const b = await createTestContext({ clock });
    try {
      await Promise.all([a.auth.startListener().ready, b.auth.startListener().ready]);
      const { browser } = await loggedIn(undefined, a.app);
      const onB = new Browser(b.app, new Map([...browser.cookies].map(([k, v]) => [k, { ...v }])));
      expect((await onB.me()).status).toBe(200); // B now has the session cached
      expect((await browser.post("/api/v1/auth/logout")).status).toBe(204); // ended through A
      const res = await eventually(async () => {
        const r = await onB.me();
        return r.status === 401 ? r : null;
      });
      expect(res.body.code).toBe("session_ended");
    } finally {
      await a.close();
      await b.close();
    }
  });
});

describe("refresh token reuse", () => {
  it("ends the session when an old token returns after a newer one was used, even inside the grace window", async () => {
    const { user, browser } = await loggedIn();
    const stolen = browser.clone(); // holds refresh token 1
    expect((await browser.refresh()).status).toBe(200); // 1 -> 2
    clock.advance(SEC);
    expect((await browser.refresh()).status).toBe(200); // 2 -> 3: a later use
    clock.advance(SEC);
    const replay = await stolen.refresh(); // token 1, 2 seconds old
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe("session_compromised");
    const session = await sessionOf(user.id);
    expect(session.compromisedAt).not.toBeNull();
    expect(session.revokedReason).toBe("refresh_reuse");
    expect((await browser.me()).body.code).toBe("session_ended");
  });
});

describe("CSRF tokens are bound to their session", () => {
  const CSRF_KEY = "__Host-his_csrf|/";

  it("refresh refuses another session's token", async () => {
    const { browser } = await loggedIn();
    const { browser: other } = await loggedIn();
    browser.cookies.get(CSRF_KEY).value = other.cookie("__Host-his_csrf");
    const res = await browser.refresh();
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("csrf_failed");
  });

  it("GET /csrf repairs a stale token left by an old login", async () => {
    const { browser } = await loggedIn();
    const stranger = new Browser(ctx.app);
    await stranger.get("/api/v1/auth/csrf");
    browser.cookies.get(CSRF_KEY).value = stranger.cookie("__Host-his_csrf"); // a pre-login token
    expect((await browser.refresh()).status).toBe(403);
    const fixed = await browser.get("/api/v1/auth/csrf");
    expect(fixed.body.csrfToken).toBe(browser.cookie("__Host-his_csrf"));
    expect(fixed.body.csrfToken).not.toBe(stranger.cookie("__Host-his_csrf"));
    expect((await browser.refresh()).status).toBe(200);
  });

  it("GET /csrf keeps a token that already matches the session", async () => {
    const { browser } = await loggedIn();
    const before = browser.cookie("__Host-his_csrf");
    const res = await browser.get("/api/v1/auth/csrf");
    expect(res.body.csrfToken).toBe(before);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("logout with a mismatched token still clears this browser, but cannot end the session", async () => {
    const { browser } = await loggedIn();
    const { browser: other } = await loggedIn();
    const copy = browser.clone();
    browser.cookies.get(CSRF_KEY).value = other.cookie("__Host-his_csrf");
    const res = await browser.post("/api/v1/auth/logout");
    expect(res.status).toBe(403);
    expect(res.headers["clear-site-data"]).toBe('"cache", "storage"');
    expect(browser.cookie("__Host-his_at")).toBeUndefined();
    expect(browser.cookie("__Secure-his_rt")).toBeUndefined();
    expect((await copy.me()).status).toBe(200); // the other site's token could not end it
  });
});

describe("cross-site requests", () => {
  it("refuse a sibling subdomain (Sec-Fetch-Site: same-site)", async () => {
    const { browser } = await loggedIn();
    const res = await browser.post("/api/v1/auth/logout-all", undefined, { "Sec-Fetch-Site": "same-site" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("origin_rejected");
  });

  it("refuse an opaque origin (Origin: null, e.g. a sandboxed iframe)", async () => {
    const { browser } = await loggedIn();
    const res = await browser.post("/api/v1/auth/logout-all", undefined, { Origin: "null" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("origin_rejected");
  });

  it("accept same-origin requests", async () => {
    const { browser } = await loggedIn();
    const res = await browser.post("/api/v1/auth/logout-all", undefined, { "Sec-Fetch-Site": "same-origin" });
    expect(res.status).toBe(204);
  });
});
