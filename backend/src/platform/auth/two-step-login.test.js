// The login second step (D8, D10) through the real app: the challenge row and
// cookie, the code window, replay, attempts, expiry, one use, recovery codes,
// and failures counting toward the login lockout.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import {
  asSystem,
  Browser,
  createClock,
  createStaffUser,
  createTestContext,
  enrolThroughApi,
  resetLoginLimits,
} from "#test/helpers.js";
import { LOGIN_CHALLENGE_MAX_ATTEMPTS, LOGIN_CHALLENGE_TTL_SEC, notifyAuth } from "./auth.service.js";
import { resetTwoStepLogin } from "./index.js";
import * as mfaRepo from "./mfa.repo.js";
import { createMfaService } from "./mfa.service.js";
import { hashToken } from "./tokens.js";
import { totpCodeForStep, totpStep } from "./totp.js";

const SEC = 1000;
const START = "2026-12-14T04:30:10Z"; // 10 s into a 30-second step
const clock = createClock(START);
const CHALLENGE = "__Secure-his_2fa";
let ctx;

beforeAll(async () => {
  ctx = await createTestContext({ clock });
});
afterAll(() => ctx.close());
beforeEach(async () => {
  clock.set(START);
  await resetLoginLimits(ctx.prisma);
});

const VERIFY = "/api/v1/auth/login/verify";
const setCookies = (res) => [].concat(res.headers["set-cookie"] ?? []);
const setCookie = (res, name) => setCookies(res).find((c) => c.startsWith(`${name}=`));
const codeFor = (user, offset = 0) => totpCodeForStep(user.totpSecret, totpStep(clock.now()) + offset);
/** A 6-digit code that is none of the three the window accepts now. */
function wrongCodeFor(user) {
  const valid = new Set([-1, 0, 1].map((o) => codeFor(user, o)));
  for (let n = 0; ; n++) {
    const c = String(n).padStart(6, "0");
    if (!valid.has(c)) return c;
  }
}

/** An IT admin (enrolled by the fixture), stopped at the second step. */
async function atSecondStep(opts) {
  const user = await createStaffUser(ctx.prisma, opts);
  const browser = new Browser(ctx.app);
  const res = await browser.login(user.username, user.password, { secondStep: false });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: "second_step" });
  return { user, browser, res };
}

const challengesOf = (userId) => ctx.prisma.loginChallenge.findMany({ where: { userId } });
const sessionsOf = (userId) => ctx.prisma.session.findMany({ where: { userId } });
const eventsOf = async (userId, kinds) =>
  (await ctx.prisma.securityEvent.findMany({ where: { userId, ...(kinds ? { kind: { in: kinds } } : {}) }, orderBy: { occurredAt: "asc" } })).map(
    ({ kind, detail }) => ({ kind, detail }),
  );
const lastStepOf = async (userId) => (await ctx.prisma.userMfa.findUniqueOrThrow({ where: { userId } })).lastStep;

function expectProblem(res, status, code) {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body.code).toBe(code);
  expect(res.headers["content-type"]).toMatch(/^application\/problem\+json/);
}

describe("POST /auth/login", () => {
  it("is unchanged for a user without two-step login", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["front_office"] });
    expect(user.totpSecret).toBeNull();
    const browser = new Browser(ctx.app);
    const res = await browser.login(user.username, user.password);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["accessExpiresAt", "csrfToken", "user"]);
    expect(setCookie(res, CHALLENGE)).toBeUndefined();
    expect(await challengesOf(user.id)).toEqual([]);
  });

  it("with two-step login: { status: second_step }, an httpOnly Strict challenge cookie for 5 minutes, and no session", async () => {
    const { user, browser, res } = await atSecondStep();
    expect(res.headers["cache-control"]).toBe("no-store");
    const cookies = setCookies(res);
    expect(cookies).toHaveLength(1);
    const cookie = cookies[0];
    expect(cookie.startsWith(`${CHALLENGE}=`)).toBe(true);
    expect(cookie).toMatch(/; Max-Age=300;/);
    expect(cookie).toMatch(/; Path=\/api\/v1\/auth\/login;/);
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; Secure/);
    expect(cookie).toMatch(/; SameSite=Strict/);
    expect(cookie).not.toMatch(/Domain=/i);

    // The database keeps only the token's SHA-256; no session exists yet.
    const token = browser.cookie(CHALLENGE);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [row] = await challengesOf(user.id);
    expect(row).toMatchObject({ tokenHash: hashToken(token), attempts: 0, consumedAt: null });
    expect(row.tokenHash).not.toContain(token);
    expect(row.expiresAt).toEqual(new Date(Date.parse(START) + LOGIN_CHALLENGE_TTL_SEC * SEC));
    expect(await sessionsOf(user.id)).toEqual([]);
    expect(await eventsOf(user.id)).toEqual([{ kind: "login_second_step", detail: null }]);
    expectProblem(await browser.me(), 401, PROBLEM.AUTH_REQUIRED);
  });
});

describe("POST /auth/login/verify", () => {
  it("the code completes the login: a session as login makes it, reauthAt now, the challenge used, its cookie cleared", async () => {
    const { user, browser } = await atSecondStep();
    clock.advance(20 * SEC); // a later step: the session's times are the verify's
    const res = await browser.post(VERIFY, { code: codeFor(user) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["accessExpiresAt", "csrfToken", "user"]);
    expect(res.body.user).toEqual({ id: user.id, username: user.username, displayName: `Test ${user.username}`, mustChangePassword: false });
    for (const name of ["__Host-his_at", "__Secure-his_rt", "__Host-his_csrf"]) expect(setCookie(res, name), name).toBeDefined();
    expect(setCookie(res, CHALLENGE)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(browser.cookie(CHALLENGE)).toBeUndefined();

    const now = clock.now();
    const [session] = await sessionsOf(user.id);
    expect(session).toMatchObject({ reauthAt: now, lastSeenAt: now, revokedAt: null });
    const [challenge] = await challengesOf(user.id);
    expect(challenge).toMatchObject({ attempts: 1, consumedAt: now });
    expect(await lastStepOf(user.id)).toBe(BigInt(totpStep(now)));
    expect(await eventsOf(user.id)).toEqual([
      { kind: "login_second_step", detail: null },
      { kind: "login_success", detail: { secondStep: "totp" } },
    ]);
    const me = await browser.me();
    expect(me.status).toBe(200);
    expect(me.body.mfa).toEqual({ enrolled: true, required: true });
  });

  it("accepts a code one step either side of now, never two", async () => {
    const { user, browser } = await atSecondStep();
    expectProblem(await browser.post(VERIFY, { code: codeFor(user, -2) }), 401, PROBLEM.MFA_CODE_INVALID);
    expectProblem(await browser.post(VERIFY, { code: codeFor(user, 2) }), 401, PROBLEM.MFA_CODE_INVALID);
    expect((await browser.post(VERIFY, { code: codeFor(user, -1) })).status).toBe(200);

    const again = new Browser(ctx.app);
    await again.login(user.username, user.password, { secondStep: false });
    expect((await again.post(VERIFY, { code: codeFor(user, 1) })).status).toBe(200);
    expect(await lastStepOf(user.id)).toBe(BigInt(totpStep(clock.now()) + 1));
  });

  it("refuses a code already used, and any earlier one, until the next step", async () => {
    const { user, browser } = await atSecondStep();
    const code = codeFor(user);
    expect((await browser.post(VERIFY, { code })).status).toBe(200);

    const again = new Browser(ctx.app);
    await again.login(user.username, user.password, { secondStep: false });
    expectProblem(await again.post(VERIFY, { code }), 401, PROBLEM.MFA_CODE_INVALID);
    expectProblem(await again.post(VERIFY, { code: codeFor(user, -1) }), 401, PROBLEM.MFA_CODE_INVALID);
    expect(await sessionsOf(user.id)).toHaveLength(1);
    clock.advance(30 * SEC);
    expect((await again.post(VERIFY, { code: codeFor(user) })).status).toBe(200);
    expect(await eventsOf(user.id, ["mfa_failed"])).toEqual([
      { kind: "mfa_failed", detail: { during: "login", method: "totp", attempt: 1 } },
      { kind: "mfa_failed", detail: { during: "login", method: "totp", attempt: 2 } },
    ]);
  });

  it("one code sent on two challenges at once makes one session", async () => {
    const { user, browser } = await atSecondStep();
    const other = new Browser(ctx.app);
    await other.login(user.username, user.password, { secondStep: false });
    const code = codeFor(user);
    const results = await Promise.all([browser.post(VERIFY, { code }), other.post(VERIFY, { code })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(results.find((r) => r.status === 401).body.code).toBe(PROBLEM.MFA_CODE_INVALID);
    expect(await sessionsOf(user.id)).toHaveLength(1);
  });

  it("five wrong codes end the challenge: the fifth answers login_challenge_expired, and the right code is then refused", async () => {
    const { user, browser } = await atSecondStep();
    const kept = browser.clone(); // still holds the cookie the server clears
    const wrong = wrongCodeFor(user);
    for (let i = 1; i < LOGIN_CHALLENGE_MAX_ATTEMPTS; i++) {
      expectProblem(await browser.post(VERIFY, { code: wrong }), 401, PROBLEM.MFA_CODE_INVALID);
    }
    const fifth = await browser.post(VERIFY, { code: wrong });
    expectProblem(fifth, 401, PROBLEM.LOGIN_CHALLENGE_EXPIRED);
    expect(setCookie(fifth, CHALLENGE)).toMatch(/Expires=Thu, 01 Jan 1970/);
    const [row] = await challengesOf(user.id);
    expect(row).toMatchObject({ attempts: 5, consumedAt: clock.now() });

    expectProblem(await kept.post(VERIFY, { code: codeFor(user) }), 401, PROBLEM.LOGIN_CHALLENGE_EXPIRED);
    expect((await challengesOf(user.id))[0].attempts).toBe(5);
    expect(await sessionsOf(user.id)).toEqual([]);
    expect((await eventsOf(user.id, ["mfa_failed"])).map((e) => e.detail.attempt)).toEqual([1, 2, 3, 4, 5]);
    // The failures count toward the login lockout: the next login is refused.
    expectProblem(await new Browser(ctx.app).login(user.username, user.password, { secondStep: false }), 429, PROBLEM.LOGIN_LOCKED);
  });

  it("earlier password failures stand through the second step: a correct password does not clear them", async () => {
    const user = await createStaffUser(ctx.prisma);
    for (let i = 0; i < 3; i++) expect((await new Browser(ctx.app).login(user.username, "wrong password")).status).toBe(401);
    const browser = new Browser(ctx.app);
    expect((await browser.login(user.username, user.password, { secondStep: false })).body).toEqual({ status: "second_step" });
    const wrong = wrongCodeFor(user);
    expectProblem(await browser.post(VERIFY, { code: wrong }), 401, PROBLEM.MFA_CODE_INVALID);
    expectProblem(await browser.post(VERIFY, { code: wrong }), 401, PROBLEM.MFA_CODE_INVALID);
    // Five failures in the window: even the right code is not checked now.
    expectProblem(await browser.post(VERIFY, { code: codeFor(user) }), 429, PROBLEM.LOGIN_LOCKED);
    expect(await sessionsOf(user.id)).toEqual([]);
    expect(await eventsOf(user.id, ["login_blocked"])).toEqual([{ kind: "login_blocked", detail: { during: "second_step" } }]);
  });

  it("a success forgets the failures, as a password-only login does", async () => {
    const { user, browser } = await atSecondStep();
    const wrong = wrongCodeFor(user);
    for (let i = 0; i < 4; i++) expectProblem(await browser.post(VERIFY, { code: wrong }), 401, PROBLEM.MFA_CODE_INVALID);
    expect((await browser.post(VERIFY, { code: codeFor(user) })).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await new Browser(ctx.app).login(user.username, "wrong password")).status).toBe(401);
    clock.advance(30 * SEC);
    const again = new Browser(ctx.app);
    await again.login(user.username, user.password, { secondStep: false });
    expect((await again.post(VERIFY, { code: codeFor(user) })).status).toBe(200);
  });

  it("the challenge lives 5 minutes: a code 1 ms before the end works, at the end it is refused", async () => {
    const early = await atSecondStep();
    clock.advance(LOGIN_CHALLENGE_TTL_SEC * SEC - 1);
    expect((await early.browser.post(VERIFY, { code: codeFor(early.user) })).status).toBe(200);

    clock.set(START);
    const late = await atSecondStep();
    clock.advance(LOGIN_CHALLENGE_TTL_SEC * SEC);
    const res = await late.browser.post(VERIFY, { code: codeFor(late.user) });
    expectProblem(res, 401, PROBLEM.LOGIN_CHALLENGE_EXPIRED);
    expect(late.browser.cookie(CHALLENGE)).toBeUndefined();
    expect((await challengesOf(late.user.id))[0].attempts).toBe(0); // refused before any attempt was taken
    expect(await sessionsOf(late.user.id)).toEqual([]);
  });

  it("the attempt claim itself refuses an expired, used or spent challenge (the database write, not only the check before it)", async () => {
    const { user } = await atSecondStep();
    const [row] = await challengesOf(user.id);
    const claim = (at, maxAttempts = LOGIN_CHALLENGE_MAX_ATTEMPTS) =>
      withTx(ctx.prisma, { userId: user.id }, (tx) => mfaRepo.claimChallengeAttempt(tx, { id: row.id, at, maxAttempts }));
    // (resolves: the claim must refuse by itself, not leave it to the database trigger to throw.)
    await expect(claim(row.expiresAt)).resolves.toBeNull();
    await expect(claim(new Date(row.expiresAt.getTime() + 1))).resolves.toBeNull();
    await expect(claim(new Date(row.expiresAt.getTime() - 1))).resolves.toBe(1);
    await expect(claim(clock.now(), 1)).resolves.toBeNull(); // spent
    await withTx(ctx.prisma, { userId: user.id }, (tx) => mfaRepo.endChallenge(tx, { id: row.id, at: clock.now() }));
    await expect(claim(clock.now())).resolves.toBeNull(); // used
  });

  it("a challenge is used once: the same cookie after a success is refused", async () => {
    const { user, browser } = await atSecondStep();
    const kept = browser.clone();
    expect((await browser.post(VERIFY, { code: codeFor(user) })).status).toBe(200);
    clock.advance(30 * SEC);
    expectProblem(await kept.post(VERIFY, { code: codeFor(user) }), 401, PROBLEM.LOGIN_CHALLENGE_EXPIRED);
    expect(await sessionsOf(user.id)).toHaveLength(1);
  });

  it("no challenge cookie, an unknown one, or two of them: login_challenge_expired, and nothing is counted", async () => {
    const { user, browser } = await atSecondStep();
    const code = codeFor(user);
    const bare = new Browser(ctx.app);
    await bare.get("/api/v1/auth/csrf");
    expectProblem(await bare.post(VERIFY, { code }), 401, PROBLEM.LOGIN_CHALLENGE_EXPIRED);

    const forged = browser.clone();
    for (const [k, c] of forged.cookies) if (c.name === CHALLENGE) forged.cookies.set(k, { ...c, value: "A".repeat(43) });
    expectProblem(await forged.post(VERIFY, { code }), 401, PROBLEM.LOGIN_CHALLENGE_EXPIRED);

    // A second copy (as a sibling subdomain could plant one) is refused, not guessed between.
    const doubled = browser.clone();
    doubled.cookies.set(`${CHALLENGE}|/api/v1/auth/login/verify`, { name: CHALLENGE, value: browser.cookie(CHALLENGE), path: "/api/v1/auth/login/verify" });
    expectProblem(await doubled.post(VERIFY, { code }), 401, PROBLEM.LOGIN_CHALLENGE_EXPIRED);

    expect((await challengesOf(user.id))[0]).toMatchObject({ attempts: 0, consumedAt: null });
    expect((await browser.post(VERIFY, { code })).status).toBe(200);
  });

  it("refuses a body that is not exactly one code or recovery code, without taking an attempt", async () => {
    const { user, browser } = await atSecondStep();
    for (const body of [{}, { code: "12345" }, { code: codeFor(user), recoveryCode: "ABCDE-FGHIJ" }, { code: codeFor(user), userId: user.id }]) {
      expectProblem(await browser.post(VERIFY, body), 422, PROBLEM.VALIDATION_FAILED);
    }
    expect((await challengesOf(user.id))[0].attempts).toBe(0);
    // Spaces in a typed code are fine.
    const code = codeFor(user);
    expect((await browser.post(VERIFY, { code: `${code.slice(0, 3)} ${code.slice(3)}` })).status).toBe(200);
  });

  it("a recovery code completes the login once (any case, with or without the dash)", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["front_office"], mfa: false });
    const first = new Browser(ctx.app);
    expect((await first.login(user.username, user.password)).status).toBe(200);
    const { recoveryCodes } = await enrolThroughApi(first, user.username);
    expect(recoveryCodes).toHaveLength(10);

    const browser = new Browser(ctx.app);
    expect((await browser.login(user.username, user.password, { secondStep: false })).body).toEqual({ status: "second_step" });
    const typed = recoveryCodes[3].toLowerCase().replace("-", " ");
    const res = await browser.post(VERIFY, { recoveryCode: typed });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // (The last two are written in one transaction, so they share a time: order them by kind.)
    const events = await eventsOf(user.id, ["recovery_code_used", "login_success"]);
    expect(events).toHaveLength(3);
    expect(events).toEqual(
      expect.arrayContaining([
        { kind: "login_success", detail: null },
        { kind: "recovery_code_used", detail: { remaining: 9 } },
        { kind: "login_success", detail: { secondStep: "recovery_code" } },
      ]),
    );
    expect((await browser.get("/api/v1/auth/mfa")).body.recoveryCodesLeft).toBe(9);

    const again = new Browser(ctx.app);
    await again.login(user.username, user.password, { secondStep: false });
    expectProblem(await again.post(VERIFY, { recoveryCode: recoveryCodes[3] }), 401, PROBLEM.MFA_CODE_INVALID);
    expect(await eventsOf(user.id, ["mfa_failed"])).toEqual([{ kind: "mfa_failed", detail: { during: "login", method: "recovery_code", attempt: 1 } }]);
    expect((await again.post(VERIFY, { recoveryCode: recoveryCodes[4] })).status).toBe(200);
  });

  it("one recovery code sent on two challenges at once makes one session", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["front_office"], mfa: false });
    const first = new Browser(ctx.app);
    await first.login(user.username, user.password);
    const { recoveryCodes } = await enrolThroughApi(first, user.username);
    const [a, b] = [new Browser(ctx.app), new Browser(ctx.app)];
    await a.login(user.username, user.password, { secondStep: false });
    await b.login(user.username, user.password, { secondStep: false });
    const results = await Promise.all([a.post(VERIFY, { recoveryCode: recoveryCodes[0] }), b.post(VERIFY, { recoveryCode: recoveryCodes[0] })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(await ctx.prisma.userRecoveryCode.count({ where: { userId: user.id, usedAt: { not: null } } })).toBe(1);
  });

  // Two requests can both check a factor against the same stored state
  // before either records its use; the compare-and-set write decides. These
  // race the writes directly, so they do not depend on request timing.
  describe("recording a factor's use is a compare-and-set", () => {
    const service = () => createMfaService({ prisma: ctx.prisma, config: ctx.config, cache: ctx.auth.cache, now: clock.now, notify: notifyAuth });
    const commit = (userId, proof) => withTx(ctx.prisma, { userId }, (tx) => proof.commit(tx));

    it("a TOTP step: the first record wins, a second of the same step or an earlier one loses", async () => {
      const user = await createStaffUser(ctx.prisma);
      const snapshot = await mfaRepo.findMfa(ctx.prisma, user.id);
      const check = (code) => service().checkSecondFactor(user.id, snapshot, { code }, clock.now());
      const [a, b, earlier] = [await check(codeFor(user)), await check(codeFor(user)), await check(codeFor(user, -1))];
      expect([a?.method, b?.method, earlier?.method]).toEqual(["totp", "totp", "totp"]); // all pass against the old snapshot
      expect(await commit(user.id, a)).toBe(true);
      expect(await commit(user.id, b)).toBe(false);
      expect(await commit(user.id, earlier)).toBe(false);
      expect(await lastStepOf(user.id)).toBe(BigInt(totpStep(clock.now())));
      expect(await commit(user.id, await check(codeFor(user, 1)))).toBe(true);
    });

    it("a recovery code: the first record wins, the second loses", async () => {
      const user = await createStaffUser(ctx.prisma, { roles: ["front_office"], mfa: false });
      const first = new Browser(ctx.app);
      await first.login(user.username, user.password);
      const { recoveryCodes } = await enrolThroughApi(first, user.username);
      const snapshot = await mfaRepo.findMfa(ctx.prisma, user.id);
      const typed = recoveryCodes[0].replace("-", "");
      const check = () => service().checkSecondFactor(user.id, snapshot, { recoveryCode: typed }, clock.now());
      const [a, b] = [await check(), await check()];
      expect([a?.method, b?.method]).toEqual(["recovery_code", "recovery_code"]);
      expect(await commit(user.id, a)).toBe(true);
      expect(await commit(user.id, b)).toBe(false);
      expect(await check()).toBeNull(); // and a fresh check no longer finds it
    });
  });

  it("a login disabled during the second step: 403 account_unavailable, and the challenge ends", async () => {
    const { user, browser } = await atSecondStep();
    await asSystem(ctx.prisma, (tx) => tx.user.update({ where: { id: user.id }, data: { status: "DISABLED" } }));
    const res = await browser.post(VERIFY, { code: codeFor(user) });
    expectProblem(res, 403, PROBLEM.ACCOUNT_UNAVAILABLE);
    expect(browser.cookie(CHALLENGE)).toBeUndefined();
    expect((await challengesOf(user.id))[0].consumedAt).toEqual(clock.now());
    expect(await eventsOf(user.id, ["login_refused"])).toEqual([{ kind: "login_refused", detail: { reason: "user_disabled" } }]);
    expect(await sessionsOf(user.id)).toEqual([]);
  });

  it("a password changed during the second step ends it", async () => {
    const { user, browser } = await atSecondStep();
    clock.advance(SEC);
    await asSystem(ctx.prisma, (tx) => tx.user.update({ where: { id: user.id }, data: { passwordChangedAt: clock.now() } }));
    expectProblem(await browser.post(VERIFY, { code: codeFor(user) }), 401, PROBLEM.LOGIN_CHALLENGE_EXPIRED);
    expect(await sessionsOf(user.id)).toEqual([]);
  });

  it("resetTwoStepLogin (the admin reset) ends live challenges, retires recovery codes, and the next login has no second step", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["it_admin"], mfa: false });
    const first = new Browser(ctx.app);
    await first.login(user.username, user.password);
    const { secret } = await enrolThroughApi(first, user.username);
    const pending = new Browser(ctx.app);
    expect((await pending.login(user.username, user.password, { secondStep: false })).body).toEqual({ status: "second_step" });

    const out = await asSystem(ctx.prisma, (tx) => resetTwoStepLogin(tx, { userId: user.id, at: clock.now() }));
    expect(out).toEqual({ hadTwoStep: true, retiredCodes: 10, endedChallenges: 1 });
    const mfa = await ctx.prisma.userMfa.findUniqueOrThrow({ where: { userId: user.id } });
    expect(mfa).toMatchObject({ enabledAt: null, lastStep: null, pendingUntil: null });
    expect(await ctx.prisma.userRecoveryCode.count({ where: { userId: user.id, usedAt: null } })).toBe(0);
    clock.advance(30 * SEC);
    expectProblem(await pending.post(VERIFY, { code: totpCodeForStep(secret, totpStep(clock.now())) }), 401, PROBLEM.LOGIN_CHALLENGE_EXPIRED);

    // No second step now; as an IT admin the user meets the enrol gate instead.
    const next = new Browser(ctx.app);
    const res = await next.login(user.username, user.password, { secondStep: false });
    expect(Object.keys(res.body).sort()).toEqual(["accessExpiresAt", "csrfToken", "user"]);
    expectProblem(await next.get("/api/v1/probe"), 403, PROBLEM.MFA_ENROLMENT_REQUIRED);
    expect(await asSystem(ctx.prisma, (tx) => resetTwoStepLogin(tx, { userId: user.id, at: clock.now() }))).toEqual({
      hadTwoStep: false,
      retiredCodes: 0,
      endedChallenges: 0,
    });
  });
});
