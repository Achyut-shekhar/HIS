// Login and sessions, against a real Postgres. The cases follow the Phase 0
// "done when" list in the implementation plan.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, startOfHospitalDay } from "@his/shared/dates";
import { Browser, createClock, createStaffUser, createTestContext } from "#test/helpers.js";
import { hashToken } from "./tokens.js";

const MIN = 60_000;
const clock = createClock("2026-12-14T04:30:00Z"); // 10:00 IST
let ctx;

beforeAll(async () => {
  ctx = await createTestContext({ clock });
});
afterAll(() => ctx.close());
beforeEach(() => clock.set("2026-12-14T04:30:00Z"));

async function loggedIn(opts) {
  const user = await createStaffUser(ctx.prisma, opts);
  const browser = new Browser(ctx.app);
  const res = await browser.login(user.username, user.password);
  expect(res.status).toBe(200);
  return { user, browser };
}

const setCookie = (res, name) => [].concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith(`${name}=`));

describe("login", () => {
  it("needs a CSRF token", async () => {
    const user = await createStaffUser(ctx.prisma);
    const res = await new Browser(ctx.app).post("/api/v1/auth/login", { username: user.username, password: user.password });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("csrf_failed");
  });

  it("answers a wrong password and an unknown user identically", async () => {
    const user = await createStaffUser(ctx.prisma);
    const wrong = await new Browser(ctx.app).login(user.username, "wrong password");
    const unknown = await new Browser(ctx.app).login("nobody_here", "wrong password");
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body.code).toBe("invalid_credentials");
    expect(unknown.body.code).toBe(wrong.body.code);
    expect(unknown.body.title).toBe(wrong.body.title);
  });

  it("sets httpOnly, Secure, SameSite=Strict cookies and returns no tokens in the body", async () => {
    const user = await createStaffUser(ctx.prisma);
    const browser = new Browser(ctx.app);
    const res = await browser.login(user.username, user.password);
    expect(res.status).toBe(200);

    const at = setCookie(res, "__Host-his_at");
    expect(at).not.toMatch(/Max-Age|Expires/); // dies with the browser session (shared ward PCs)
    expect(at).toMatch(/; Path=\/;/);
    expect(at).toMatch(/HttpOnly/);
    expect(at).toMatch(/Secure/);
    expect(at).toMatch(/SameSite=Strict/);

    const rt = setCookie(res, "__Secure-his_rt");
    expect(rt).toMatch(/Path=\/api\/v1\/auth/);
    expect(rt).toMatch(/HttpOnly/);
    expect(rt).not.toMatch(/Max-Age|Expires/); // dies with the browser session

    const csrf = setCookie(res, "__Host-his_csrf");
    expect(csrf).not.toMatch(/HttpOnly/); // the app must read it
    expect(csrf).toMatch(/SameSite=Strict/);

    expect(Object.keys(res.body).sort()).toEqual(["accessExpiresAt", "csrfToken", "user"]);
    expect(res.headers["cache-control"]).toBe("no-store");

    const me = await browser.me();
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe(user.username);
    expect(me.body.permissions.map((p) => p.code)).toContain("platform.audit.read");
  });

  it("locks a username after five wrong passwords", async () => {
    const user = await createStaffUser(ctx.prisma);
    for (let i = 0; i < 5; i++) expect((await new Browser(ctx.app).login(user.username, "nope")).status).toBe(401);
    const res = await new Browser(ctx.app).login(user.username, user.password);
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("login_locked");
  });

  it("refuses staff who have exited", async () => {
    const user = await createStaffUser(ctx.prisma, { staffStatus: "EXITED" });
    const res = await new Browser(ctx.app).login(user.username, user.password);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("account_unavailable");
  });

  it("lets staff serving notice work until midnight of their last day, and not a second longer", async () => {
    const lastWorkingDay = "2026-12-20";
    const accessEndsAt = startOfHospitalDay(addDays(lastWorkingDay, 1)); // 00:00 IST on the 21st
    const user = await createStaffUser(ctx.prisma, { staffStatus: "NOTICE", accessEndsAt, roles: ["front_office"] });

    clock.set("2026-12-20T18:29:59Z"); // 23:59:59 IST
    const browser = new Browser(ctx.app);
    expect((await browser.login(user.username, user.password)).status).toBe(200);

    clock.set("2026-12-20T18:30:01Z"); // 00:00:01 IST
    const late = await new Browser(ctx.app).login(user.username, user.password);
    expect(late.status).toBe(403);
    const me = await browser.me();
    expect(me.status).toBe(401);
    expect(me.body).toMatchObject({ code: "session_ended", reason: "access_ended" });
  });
});

describe("requests", () => {
  it("need the access cookie", async () => {
    const res = await new Browser(ctx.app).me();
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("auth_required");
  });

  it("refuse a POST without the CSRF header", async () => {
    const { browser } = await loggedIn();
    const res = await browser.post("/api/v1/auth/logout-all", undefined, { "X-CSRF-Token": "" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("csrf_failed");
  });

  it("refuse a pre-login CSRF token on an authenticated POST", async () => {
    const { browser } = await loggedIn();
    const anon = (await new Browser(ctx.app).get("/api/v1/auth/csrf")).body.csrfToken;
    for (const [k, c] of browser.cookies) if (c.name === "__Host-his_csrf") browser.cookies.set(k, { ...c, value: anon });
    const res = await browser.post("/api/v1/auth/logout-all");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("csrf_failed");
  });

  it("refuse cross-site requests", async () => {
    const { browser } = await loggedIn();
    const evil = await browser.post("/api/v1/auth/logout-all", undefined, { Origin: "https://evil.example" });
    expect(evil.body.code).toBe("origin_rejected");
    const crossSite = await browser.post("/api/v1/auth/logout-all", undefined, { "Sec-Fetch-Site": "cross-site" });
    expect(crossSite.body.code).toBe("origin_rejected");
  });

  it("reject a tampered or unsigned access token", async () => {
    const { browser } = await loggedIn();
    const key = [...browser.cookies.keys()].find((k) => k.startsWith("__Host-his_at"));
    const [h, p, s] = browser.cookies.get(key).value.split(".");
    const payload = JSON.parse(Buffer.from(p, "base64url").toString());
    const forged = Buffer.from(JSON.stringify({ ...payload, tv: payload.tv + 1 })).toString("base64url");
    browser.cookies.get(key).value = `${h}.${forged}.${s}`;
    expect((await browser.me()).body.code).toBe("invalid_token");

    const none = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    browser.cookies.get(key).value = `${none}.${p}.`;
    expect((await browser.me()).body.code).toBe("invalid_token");
  });

  it("enforce permissions on the server", async () => {
    const { browser: hr } = await loggedIn({ roles: ["hr_executive"] });
    expect((await hr.get("/api/v1/probe/audit")).status).toBe(403);
    const { browser: it } = await loggedIn({ roles: ["it_admin"] });
    expect((await it.get("/api/v1/probe/audit")).status).toBe(200);
  });
});

describe("refresh", () => {
  it("renews an expired access token", async () => {
    const { browser } = await loggedIn();
    clock.advance(11 * MIN);
    expect((await browser.me()).body.code).toBe("token_expired");
    expect((await browser.refresh()).status).toBe(200);
    expect((await browser.me()).status).toBe(200);
  });

  it("ends the session and records it when a used refresh token is replayed", async () => {
    const { user, browser } = await loggedIn();
    const thief = browser.clone(); // a copy of the refresh cookie
    expect((await browser.refresh()).status).toBe(200);
    clock.advance(11_000); // past the 10-second grace window
    const replay = await thief.refresh();
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe("session_compromised");
    expect((await browser.me()).body.code).toBe("session_ended");
    expect((await browser.refresh()).status).toBe(401);
    const events = await ctx.prisma.securityEvent.findMany({ where: { userId: user.id, kind: "refresh_reuse" } });
    expect(events).toHaveLength(1);
  });

  it("keeps the user logged in when a refresh response is lost", async () => {
    const { browser } = await loggedIn();
    const beforeRefresh = browser.clone();
    expect((await browser.refresh()).status).toBe(200); // response never reaches the browser
    clock.advance(3000);
    const retry = await beforeRefresh.refresh(); // the browser retries with the old token
    expect(retry.status).toBe(200);
    expect((await beforeRefresh.me()).status).toBe(200);
    clock.advance(11 * MIN);
    expect((await beforeRefresh.refresh()).status).toBe(200);
  });

  it("keeps the user logged in when two tabs refresh at once", async () => {
    const { browser } = await loggedIn();
    const tab2 = browser.clone();
    const [a, b] = await Promise.all([browser.refresh(), tab2.refresh()]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const { user } = await ctx.prisma.session.findFirstOrThrow({
      where: { refreshTokens: { some: { tokenHash: hashToken(browser.cookie("__Secure-his_rt")) } } },
      select: { user: { select: { id: true } } },
    });
    const active = await ctx.prisma.refreshToken.findMany({
      where: { session: { userId: user.id }, usedAt: null, revokedAt: null },
      select: { tokenHash: true },
    });
    expect(active).toHaveLength(1);
    // In a real browser both tabs share one cookie jar, and the response applied
    // last wins. The tab whose response carried the live token keeps working.
    const live = [browser, tab2].filter((t) => hashToken(t.cookie("__Secure-his_rt")) === active[0].tokenHash);
    expect(live).toHaveLength(1);
    expect((await live[0].me()).status).toBe(200);
    clock.advance(11 * MIN);
    expect((await live[0].refresh()).status).toBe(200);
  });

  it("refuses a request carrying two refresh cookies", async () => {
    const { browser } = await loggedIn();
    const rt = browser.cookie("__Secure-his_rt");
    const res = await browser.post("/api/v1/auth/refresh", undefined, {
      Cookie: `${browser.cookieHeader("/api/v1/auth/refresh")}; __Secure-his_rt=${rt}x`,
    });
    expect(res.status).toBe(401);
    expect(res.body.reason).toBe("duplicate_cookie");
  });

  it("ends an idle session", async () => {
    const { browser } = await loggedIn();
    clock.advance(31 * MIN);
    const res = await browser.refresh();
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: "session_ended", reason: "idle" });
  });
});

describe("logout", () => {
  it("ends the session at once and clears the browser", async () => {
    const { browser } = await loggedIn();
    const copy = browser.clone();
    const res = await browser.post("/api/v1/auth/logout");
    expect(res.status).toBe(204);
    expect(res.headers["clear-site-data"]).toBe('"cache", "storage"');
    expect(browser.cookie("__Host-his_at")).toBeUndefined();
    expect((await copy.me()).body.code).toBe("session_ended");
    expect((await copy.refresh()).status).toBe(401);
  });

  it("log out everywhere ends every session of the user", async () => {
    const { user, browser: pc1 } = await loggedIn();
    const pc2 = new Browser(ctx.app);
    await pc2.login(user.username, user.password);
    expect((await pc1.post("/api/v1/auth/logout-all")).status).toBe(204);
    expect((await pc2.me()).body.code).toBe("session_ended");
    expect((await pc2.refresh()).status).toBe(401);
  });
});

describe("forced password change", () => {
  it("blocks other routes until the password is changed, then ends old sessions", async () => {
    const { user, browser } = await loggedIn({ mustChangePassword: true });
    const old = browser.clone();
    expect((await browser.get("/api/v1/probe")).body.code).toBe("password_change_required");
    expect((await browser.me()).body.user.mustChangePassword).toBe(true);

    const weak = await browser.post("/api/v1/auth/password", { currentPassword: user.password, newPassword: "short" });
    expect(weak.status).toBe(422);
    const wrong = await browser.post("/api/v1/auth/password", { currentPassword: "not it", newPassword: "a much longer passphrase" });
    expect(wrong.body.errors[0].field).toBe("currentPassword");

    const ok = await browser.post("/api/v1/auth/password", { currentPassword: user.password, newPassword: "a much longer passphrase" });
    expect(ok.status).toBe(200);
    expect((await browser.get("/api/v1/probe")).status).toBe(200);
    expect((await old.me()).body.code).toBe("session_ended");
    expect((await new Browser(ctx.app).login(user.username, "a much longer passphrase")).status).toBe(200);
  });
});
