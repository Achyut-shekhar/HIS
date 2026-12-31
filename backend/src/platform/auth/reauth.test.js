// POST /auth/reauth (D6): the password again, and the code (or a recovery
// code) when the user has two-step login. Failures count toward the login
// lockout; success makes sensitive actions possible for 5 more minutes.
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import {
  Browser,
  createClock,
  createStaffUser,
  createTestContext,
  defaultModules,
  enrolThroughApi,
  loginAs,
  nextTotpCode,
  probeModule,
  resetLoginLimits,
} from "#test/helpers.js";
import { requireRecentAuth } from "./index.js";

const SEC = 1000;
const MIN = 60 * SEC;
const START = "2026-12-14T04:30:10Z";
const clock = createClock(START);
const REAUTH = "/api/v1/auth/reauth";
let ctx;

const sensitiveModule = {
  path: "/sensitive",
  router: ({ auth }) => express.Router().post("/", auth.authenticate(), requireRecentAuth(), (req, res) => res.status(204).end()),
};

beforeAll(async () => {
  ctx = await createTestContext({ clock, modules: [...defaultModules(), probeModule, sensitiveModule] });
});
afterAll(() => ctx.close());
beforeEach(async () => {
  clock.set(START);
  await resetLoginLimits(ctx.prisma);
});

function expectProblem(res, status, code) {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body.code).toBe(code);
}

const sessionOf = (userId) => ctx.prisma.session.findFirstOrThrow({ where: { userId, revokedAt: null }, orderBy: { createdAt: "desc" } });
const eventsOf = async (userId, kinds) =>
  (await ctx.prisma.securityEvent.findMany({ where: { userId, kind: { in: kinds } }, orderBy: { occurredAt: "asc" } })).map(({ kind, detail }) => ({ kind, detail }));
const lastStepOf = async (userId) => (await ctx.prisma.userMfa.findUniqueOrThrow({ where: { userId } })).lastStep;
const sensitive = (browser) => browser.post("/api/v1/sensitive");

/** A user with two-step login set up through the API, logged in, its re-authentication run out. */
async function enrolledAndStale() {
  const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
  const { recoveryCodes } = await enrolThroughApi(browser, user.username);
  clock.advance(5 * MIN + SEC);
  expectProblem(await sensitive(browser), 403, PROBLEM.REAUTH_REQUIRED);
  return { user, browser, recoveryCodes };
}

describe("without two-step login", () => {
  it("the password renews the proof: reauthAt now, at once in this process", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    clock.advance(5 * MIN + SEC);
    expectProblem(await sensitive(browser), 403, PROBLEM.REAUTH_REQUIRED);

    expectProblem(await browser.post(REAUTH, { password: "not the password" }), 401, PROBLEM.INVALID_CREDENTIALS);
    expect((await sessionOf(user.id)).reauthAt).toEqual(new Date(START));
    expectProblem(await sensitive(browser), 403, PROBLEM.REAUTH_REQUIRED);

    const ok = await browser.post(REAUTH, { password: user.password });
    expect(ok.status).toBe(204);
    expect((await sessionOf(user.id)).reauthAt).toEqual(clock.now());
    expect((await sensitive(browser)).status).toBe(204);
    expect(await eventsOf(user.id, ["reauth_ok", "reauth_failed"])).toEqual([
      { kind: "reauth_failed", detail: { factor: "password" } },
      { kind: "reauth_ok", detail: null },
    ]);
    clock.advance(5 * MIN + 1);
    expectProblem(await sensitive(browser), 403, PROBLEM.REAUTH_REQUIRED);
  });

  it("a code sent by a user without two-step login is not needed and not checked", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    expect((await browser.post(REAUTH, { password: user.password, code: "123456" })).status).toBe(204);
  });

  it("refuses a body without a password, with both a code and a recovery code, or with other fields", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    for (const body of [{}, { password: "" }, { password: user.password, code: "123456", recoveryCode: "ABCDEFGHIJ" }, { password: user.password, userId: user.id }]) {
      expectProblem(await browser.post(REAUTH, body), 422, PROBLEM.VALIDATION_FAILED);
    }
  });

  it("failures count toward the login lockout: the sixth try is refused, and so is the next login", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    for (let i = 0; i < 5; i++) expectProblem(await browser.post(REAUTH, { password: `wrong ${i}` }), 401, PROBLEM.INVALID_CREDENTIALS);
    expectProblem(await browser.post(REAUTH, { password: user.password }), 429, PROBLEM.LOGIN_LOCKED);
    expectProblem(await new Browser(ctx.app).login(user.username, user.password), 429, PROBLEM.LOGIN_LOCKED);
    expect((await eventsOf(user.id, ["reauth_failed"])).map((e) => e.detail.factor)).toEqual(["password", "password", "password", "password", "password", "locked"]);
  });

  it("a success forgets the failures", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    for (let i = 0; i < 4; i++) expectProblem(await browser.post(REAUTH, { password: `wrong ${i}` }), 401, PROBLEM.INVALID_CREDENTIALS);
    expect((await browser.post(REAUTH, { password: user.password })).status).toBe(204);
    for (let i = 0; i < 4; i++) expectProblem(await new Browser(ctx.app).login(user.username, "wrong"), 401, PROBLEM.INVALID_CREDENTIALS);
    expect((await new Browser(ctx.app).login(user.username, user.password)).status).toBe(200);
  });
});

describe("with two-step login", () => {
  it("the password alone is not enough: 422 asking for the code, and nothing counted", async () => {
    const { user, browser } = await enrolledAndStale();
    const res = await browser.post(REAUTH, { password: user.password });
    expectProblem(res, 422, PROBLEM.VALIDATION_FAILED);
    expect(res.body.errors.map((e) => e.field)).toEqual(["code"]);
    expectProblem(await sensitive(browser), 403, PROBLEM.REAUTH_REQUIRED);
    expect(await eventsOf(user.id, ["reauth_failed", "reauth_ok"])).toEqual([]);
  });

  it("a wrong code is refused (mfa_code_invalid); the password and the right code renew the proof", async () => {
    const { user, browser } = await enrolledAndStale();
    const code = nextTotpCode(user.username, clock);
    const wrong = code === "000000" ? "000001" : "000000";
    expectProblem(await browser.post(REAUTH, { password: user.password, code: wrong }), 401, PROBLEM.MFA_CODE_INVALID);
    expectProblem(await sensitive(browser), 403, PROBLEM.REAUTH_REQUIRED);
    expect((await browser.post(REAUTH, { password: user.password, code })).status).toBe(204);
    expect((await sensitive(browser)).status).toBe(204);
    expect(await eventsOf(user.id, ["reauth_failed", "reauth_ok"])).toEqual([
      { kind: "reauth_failed", detail: { factor: "totp" } },
      { kind: "reauth_ok", detail: { secondStep: "totp" } },
    ]);
  });

  it("a wrong password does not spend the code; a used code cannot be used again", async () => {
    const { user, browser } = await enrolledAndStale();
    const before = await lastStepOf(user.id);
    const code = nextTotpCode(user.username, clock);
    expectProblem(await browser.post(REAUTH, { password: "not the password", code }), 401, PROBLEM.INVALID_CREDENTIALS);
    expect(await lastStepOf(user.id)).toBe(before);
    expect((await browser.post(REAUTH, { password: user.password, code })).status).toBe(204);
    expect(await lastStepOf(user.id)).toBeGreaterThan(before);
    expectProblem(await browser.post(REAUTH, { password: user.password, code }), 401, PROBLEM.MFA_CODE_INVALID);
  });

  it("a recovery code works once", async () => {
    const { user, browser, recoveryCodes } = await enrolledAndStale();
    expect((await browser.post(REAUTH, { password: user.password, recoveryCode: recoveryCodes[0] })).status).toBe(204);
    expect((await sensitive(browser)).status).toBe(204);
    expect(await ctx.prisma.userRecoveryCode.count({ where: { userId: user.id, usedAt: null } })).toBe(9);
    expectProblem(await browser.post(REAUTH, { password: user.password, recoveryCode: recoveryCodes[0] }), 401, PROBLEM.MFA_CODE_INVALID);
    const events = await eventsOf(user.id, ["reauth_ok", "recovery_code_used", "reauth_failed"]);
    expect(events).toHaveLength(3);
    expect(events).toEqual(
      expect.arrayContaining([
        { kind: "recovery_code_used", detail: { remaining: 9 } },
        { kind: "reauth_ok", detail: { secondStep: "recovery_code" } },
        { kind: "reauth_failed", detail: { factor: "recovery_code" } },
      ]),
    );
  });

  it("code failures count toward the lockout too", async () => {
    const { user, browser } = await enrolledAndStale();
    const code = nextTotpCode(user.username, clock);
    const wrong = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++) expectProblem(await browser.post(REAUTH, { password: user.password, code: wrong }), 401, PROBLEM.MFA_CODE_INVALID);
    expectProblem(await browser.post(REAUTH, { password: user.password, code }), 429, PROBLEM.LOGIN_LOCKED);
  });

  it("changing the password is not a proof (it asks no code): the new session keeps the old proof time", async () => {
    const { user, browser } = await enrolledAndStale();
    const before = (await sessionOf(user.id)).reauthAt;
    const changed = await browser.post("/api/v1/auth/password", { currentPassword: user.password, newPassword: "a brand new passphrase 7" });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const after = await sessionOf(user.id);
    expect(after.reauthAt).toEqual(before);
    expectProblem(await sensitive(browser), 403, PROBLEM.REAUTH_REQUIRED);
    // The new password and a code make the proof.
    expect((await browser.post(REAUTH, { password: "a brand new passphrase 7", code: nextTotpCode(user.username, clock) })).status).toBe(204);
    expect((await sensitive(browser)).status).toBe(204);
  });
});

describe("the fixture-enrolled IT admin", () => {
  it("a password change (password only) does not open admin writes: 403 reauth_required until the password and a code", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["it_admin"] });
    const target = await createStaffUser(ctx.prisma, { roles: ["front_office"] });
    const endSessions = () => browser.post(`/api/v1/admin/users/${target.id}/end-sessions`, {});
    clock.advance(6 * MIN);
    expectProblem(await endSessions(), 403, PROBLEM.REAUTH_REQUIRED);
    const changed = await browser.post("/api/v1/auth/password", { currentPassword: user.password, newPassword: "another new passphrase 8" });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expectProblem(await endSessions(), 403, PROBLEM.REAUTH_REQUIRED);
    expect((await browser.post(REAUTH, { password: "another new passphrase 8", code: nextTotpCode(user.username, clock) })).status).toBe(204);
    expect((await endSessions()).status).toBe(200);
  });

  it("re-authenticates with nextTotpCode, as the admin tests do", async () => {
    const user = await createStaffUser(ctx.prisma);
    const browser = new Browser(ctx.app);
    expect((await browser.login(user.username, user.password)).status).toBe(200);
    clock.advance(5 * MIN + SEC);
    expectProblem(await sensitive(browser), 403, PROBLEM.REAUTH_REQUIRED);
    expect((await browser.post(REAUTH, { password: user.password, code: nextTotpCode(user.username, clock) })).status).toBe(204);
    expect((await sensitive(browser)).status).toBe(204);
  });
});
