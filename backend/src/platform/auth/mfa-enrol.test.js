// Setting up two-step login (D7 to D9), the enrol gate, recovery-code
// regeneration (D6) and the /auth/me additions, through the real app.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import {
  addVerifiedRegistration,
  asSystem,
  Browser,
  createClock,
  createStaffUser,
  createTestContext,
  createUnit,
  enrolThroughApi,
  loginAs,
  nextTotpCode,
  resetLoginLimits,
  setGrantExpiry,
} from "#test/helpers.js";
import { createAuthenticate } from "./authenticate.js";
import { ENROL_PENDING_SEC } from "./mfa.service.js";
import { base32Decode, base32Encode, openTotpSecret, totpCodeForStep, totpStep } from "./totp.js";

const SEC = 1000;
const MIN = 60 * SEC;
const START = "2026-12-14T04:30:10Z";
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

const MFA = "/api/v1/auth/mfa";
const START_URL = `${MFA}/enrol/start`;
const CONFIRM_URL = `${MFA}/enrol/confirm`;
const CODES_URL = `${MFA}/recovery-codes`;

function expectProblem(res, status, code) {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body.code).toBe(code);
}

const mfaRow = (userId) => ctx.prisma.userMfa.findUnique({ where: { userId } });
const codesOf = (userId) => ctx.prisma.userRecoveryCode.findMany({ where: { userId } });
const kindsOf = async (userId) => (await ctx.prisma.securityEvent.findMany({ where: { userId }, select: { kind: true } })).map((e) => e.kind);
const codeAt = (secret, offset = 0) => totpCodeForStep(secret, totpStep(clock.now()) + offset);

describe("setting up two-step login", () => {
  it("start gives a secret and its otpauth URI; confirm with a code enrols and shows 10 recovery codes once", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    expect((await browser.get(MFA)).body).toEqual({ enrolled: false, required: false, recoveryCodesLeft: 0 });

    const start = await browser.post(START_URL, {});
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect(start.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(start.body).sort()).toEqual(["otpauthUri", "secret"]);
    const { secret } = start.body;
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(start.body.otpauthUri).toBe(
      `otpauth://totp/GEIMS%20HIS:${user.username}?secret=${secret}&issuer=GEIMS%20HIS&algorithm=SHA1&digits=6&period=30`,
    );
    // Stored sealed for this user only, unconfirmed, for 10 minutes.
    const bytes = base32Decode(secret);
    const pending = await mfaRow(user.id);
    expect(pending).toMatchObject({ enabledAt: null, lastStep: null, pendingUntil: new Date(Date.parse(START) + ENROL_PENDING_SEC * SEC) });
    expect(Buffer.from(pending.secretEnc).includes(bytes)).toBe(false);
    expect(openTotpSecret(ctx.config.TOTP_ENC_KEY, user.id, Buffer.from(pending.secretEnc)).equals(bytes)).toBe(true);

    clock.advance(4 * MIN);
    const confirm = await browser.post(CONFIRM_URL, { code: codeAt(bytes) });
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    expect(Object.keys(confirm.body)).toEqual(["recoveryCodes"]);
    const { recoveryCodes } = confirm.body;
    expect(recoveryCodes).toHaveLength(10);
    expect(new Set(recoveryCodes).size).toBe(10);
    for (const c of recoveryCodes) expect(c).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);

    const now = clock.now();
    expect(await mfaRow(user.id)).toMatchObject({ enabledAt: now, lastStep: BigInt(totpStep(now)), pendingUntil: null });
    const stored = await codesOf(user.id);
    expect(stored).toHaveLength(10);
    for (const s of stored) {
      expect(s.usedAt).toBeNull();
      expect(s.codeHash.startsWith("$argon2id$")).toBe(true);
      for (const c of recoveryCodes) expect(s.codeHash).not.toContain(c.replace("-", ""));
    }
    // Enrolling adds a second factor without re-checking the password (D6): reauthAt stays as it was.
    const [session] = await ctx.prisma.session.findMany({ where: { userId: user.id } });
    expect(session.reauthAt).toEqual(new Date(Date.parse(START)));
    expect(await kindsOf(user.id)).toContain("mfa_enrolled");
    expect((await browser.get(MFA)).body).toEqual({ enrolled: true, required: false, recoveryCodesLeft: 10 });
    expect((await browser.me()).body.mfa).toEqual({ enrolled: true, required: false });

    // The next login asks for the code.
    const next = await new Browser(ctx.app).login(user.username, user.password, { secondStep: false });
    expect(next.body).toEqual({ status: "second_step" });
  });

  it("starting again replaces an unconfirmed secret: the first one's code no longer confirms", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    const first = base32Decode((await browser.post(START_URL, {})).body.secret);
    const second = base32Decode((await browser.post(START_URL, {})).body.secret);
    expect(first.equals(second)).toBe(false);
    const firstCode = codeAt(first);
    if (![-1, 0, 1].map((o) => codeAt(second, o)).includes(firstCode)) {
      expectProblem(await browser.post(CONFIRM_URL, { code: firstCode }), 401, PROBLEM.MFA_CODE_INVALID);
    }
    expect((await mfaRow(user.id)).enabledAt).toBeNull();
    expect((await browser.post(CONFIRM_URL, { code: codeAt(second) })).status).toBe(200);
  });

  it("two starts at once leave one pending secret, which confirms", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    const [a, b] = await Promise.all([browser.post(START_URL, {}), browser.post(START_URL, {})]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const row = await mfaRow(user.id);
    const live = openTotpSecret(ctx.config.TOTP_ENC_KEY, user.id, Buffer.from(row.secretEnc));
    expect([a.body.secret, b.body.secret]).toContain(base32Encode(live));
    expect((await browser.post(CONFIRM_URL, { code: codeAt(live) })).status).toBe(200);
  });

  it("409 to start or confirm once enrolled; the secret is never shown again", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    const { secret } = await enrolThroughApi(browser, user.username);
    const before = await mfaRow(user.id);
    expectProblem(await browser.post(START_URL, {}), 409, PROBLEM.CONFLICT);
    clock.advance(30 * SEC);
    expectProblem(await browser.post(CONFIRM_URL, { code: codeAt(secret) }), 409, PROBLEM.CONFLICT);
    expect(await mfaRow(user.id)).toEqual(before);
    expect(await codesOf(user.id)).toHaveLength(10);
  });

  it("confirm without a start, after the 10 minutes, or with a wrong code changes nothing", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    expectProblem(await browser.post(CONFIRM_URL, { code: "123456" }), 409, PROBLEM.CONFLICT);

    const secret = base32Decode((await browser.post(START_URL, {})).body.secret);
    const wrong = ["000000", "111111"].find((c) => ![-1, 0, 1].map((o) => codeAt(secret, o)).includes(c));
    expectProblem(await browser.post(CONFIRM_URL, { code: wrong }), 401, PROBLEM.MFA_CODE_INVALID);
    expect(await kindsOf(user.id)).toContain("mfa_failed");
    expect((await mfaRow(user.id)).enabledAt).toBeNull();

    clock.advance(ENROL_PENDING_SEC * SEC);
    // Ten minutes have passed, past the 5-minute recent-auth window for non-gated enrolment.
    expect((await browser.post("/api/v1/auth/reauth", { password: user.password })).status).toBe(204);
    expectProblem(await browser.post(CONFIRM_URL, { code: codeAt(secret) }), 409, PROBLEM.CONFLICT);
    expect((await mfaRow(user.id)).enabledAt).toBeNull();
    expect(await codesOf(user.id)).toEqual([]);
    // Starting again works.
    const again = base32Decode((await browser.post(START_URL, {})).body.secret);
    expect((await browser.post(CONFIRM_URL, { code: codeAt(again) })).status).toBe(200);
  });

  it("voluntary set-up needs a recent re-authentication, to start and to confirm (D6); confirming does not renew it", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    clock.advance(5 * MIN + SEC);
    expectProblem(await browser.post(START_URL, {}), 403, PROBLEM.REAUTH_REQUIRED);
    expect(await mfaRow(user.id)).toBeNull();

    expect((await browser.post("/api/v1/auth/reauth", { password: user.password })).status).toBe(204);
    const secret = base32Decode((await browser.post(START_URL, {})).body.secret);
    clock.advance(5 * MIN + SEC); // the secret waits 10 minutes; the proof lasts 5
    expectProblem(await browser.post(CONFIRM_URL, { code: codeAt(secret) }), 403, PROBLEM.REAUTH_REQUIRED);
    expect((await mfaRow(user.id)).enabledAt).toBeNull();

    expect((await browser.refresh()).status).toBe(200); // the access token lasts 10 minutes
    expect((await browser.post("/api/v1/auth/reauth", { password: user.password })).status).toBe(204);
    const provedAt = new Date(clock.now());
    clock.advance(MIN);
    const confirmed = await browser.post(CONFIRM_URL, { code: codeAt(secret) });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    const [session] = await ctx.prisma.session.findMany({ where: { userId: user.id, revokedAt: null } });
    expect(session.reauthAt).toEqual(provedAt);
  });

  it("refuses a body with anything in it, and a malformed code, with 422", async () => {
    const { browser } = await loginAs(ctx, { roles: ["front_office"] });
    expectProblem(await browser.post(START_URL, { secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" }), 422, PROBLEM.VALIDATION_FAILED);
    await browser.post(START_URL, {});
    for (const body of [{}, { code: "12345a" }, { code: "1234567" }, { code: "123456", recoveryCode: "x" }]) {
      expectProblem(await browser.post(CONFIRM_URL, body), 422, PROBLEM.VALIDATION_FAILED);
    }
  });
});

describe("the enrol gate", () => {
  it("an IT admin without two-step login gets a session that can only enrol; enrolling opens every session at once", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["it_admin"], mfa: false });
    const browser = new Browser(ctx.app);
    const login = await browser.login(user.username, user.password);
    expect(Object.keys(login.body).sort()).toEqual(["accessExpiresAt", "csrfToken", "user"]); // no second step to take
    const other = new Browser(ctx.app);
    expect((await other.login(user.username, user.password)).status).toBe(200);

    for (const b of [browser, other]) {
      expectProblem(await b.get("/api/v1/probe"), 403, PROBLEM.MFA_ENROLMENT_REQUIRED);
      expectProblem(await b.get("/api/v1/probe/audit"), 403, PROBLEM.MFA_ENROLMENT_REQUIRED);
    }
    expectProblem(await browser.post("/api/v1/auth/reauth", { password: user.password }), 403, PROBLEM.MFA_ENROLMENT_REQUIRED);
    const me = await browser.me();
    expect(me.status).toBe(200);
    expect(me.body.mfa).toEqual({ enrolled: false, required: true });
    expect((await browser.get(MFA)).body).toEqual({ enrolled: false, required: true, recoveryCodesLeft: 0 });
    // Regeneration is an /auth/mfa route, so the gate lets it through to its own refusal.
    expectProblem(await browser.post(CODES_URL, {}), 409, PROBLEM.CONFLICT);

    await enrolThroughApi(browser, user.username);
    for (const b of [browser, other]) {
      expect((await b.get("/api/v1/probe")).status).toBe(200);
      expect((await b.me()).body.mfa).toEqual({ enrolled: true, required: true });
    }
  });

  it("at the gate, set-up needs no re-authentication (there is no code to give yet), and is not one itself", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["it_admin"], mfa: false });
    const browser = new Browser(ctx.app);
    expect((await browser.login(user.username, user.password)).status).toBe(200);
    const loggedInAt = new Date(clock.now());
    clock.advance(5 * MIN + SEC);
    const start = await browser.post(START_URL, {});
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    const confirm = await browser.post(CONFIRM_URL, { code: codeAt(base32Decode(start.body.secret)) });
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    const [session] = await ctx.prisma.session.findMany({ where: { userId: user.id, revokedAt: null } });
    expect(session.reauthAt).toEqual(loggedInAt);

    // An admin write still asks for the proof, now the password and a code.
    const target = await createStaffUser(ctx.prisma, { roles: ["front_office"] });
    const endSessions = () => browser.post(`/api/v1/admin/users/${target.id}/end-sessions`, {});
    expectProblem(await endSessions(), 403, PROBLEM.REAUTH_REQUIRED);
    const secret = base32Decode(start.body.secret);
    expect((await browser.post("/api/v1/auth/reauth", { password: user.password, code: codeAt(secret, 1) })).status).toBe(204);
    expect((await endSessions()).status).toBe(200);
  });

  it("logging out everywhere works while enrolment is pending", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["it_admin"], mfa: false });
    const browser = new Browser(ctx.app);
    await browser.login(user.username, user.password);
    expect((await browser.post("/api/v1/auth/logout-all")).status).toBe(204);
    expect(await ctx.prisma.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
  });

  it("follows live grants: granted it_admin closes the gate, revoked or expired opens it", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    expect((await browser.get("/api/v1/probe")).status).toBe(200);
    const role = await ctx.prisma.role.findUniqueOrThrow({ where: { code: "it_admin" }, select: { id: true } });
    const grant = await asSystem(ctx.prisma, (tx) => tx.userRole.create({ data: { userId: user.id, roleId: role.id }, select: { id: true } }));
    ctx.auth.cache.invalidateUser(user.id); // what the admin API's NOTIFY does
    expectProblem(await browser.get("/api/v1/probe"), 403, PROBLEM.MFA_ENROLMENT_REQUIRED);
    expect((await browser.me()).body.mfa).toEqual({ enrolled: false, required: true });

    await asSystem(ctx.prisma, (tx) => tx.userRole.update({ where: { id: grant.id }, data: { revokedAt: clock.now() } }));
    ctx.auth.cache.invalidateUser(user.id);
    expect((await browser.get("/api/v1/probe")).status).toBe(200);

    const timed = await asSystem(ctx.prisma, (tx) => tx.userRole.create({ data: { userId: user.id, roleId: role.id }, select: { id: true } }));
    await setGrantExpiry(timed.id, new Date(clock.now().getTime() + 5 * MIN));
    ctx.auth.cache.invalidateUser(user.id);
    expectProblem(await browser.get("/api/v1/probe"), 403, PROBLEM.MFA_ENROLMENT_REQUIRED);
    expect((await browser.get(MFA)).body.required).toBe(true);
    clock.advance(5 * MIN + SEC);
    ctx.auth.cache.invalidateUser(user.id);
    expect((await browser.get("/api/v1/probe")).status).toBe(200);
    expect((await browser.get(MFA)).body.required).toBe(false);
  });

  it("the forced password change comes first, then enrolment", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["it_admin"], mfa: false, mustChangePassword: true });
    const browser = new Browser(ctx.app);
    expect((await browser.login(user.username, user.password)).status).toBe(200);
    expectProblem(await browser.get("/api/v1/probe"), 403, PROBLEM.PASSWORD_CHANGE_REQUIRED);
    expectProblem(await browser.get(MFA), 403, PROBLEM.PASSWORD_CHANGE_REQUIRED);
    expectProblem(await browser.post(START_URL, {}), 403, PROBLEM.PASSWORD_CHANGE_REQUIRED);
    expect((await browser.me()).body).toMatchObject({ user: { mustChangePassword: true }, mfa: { enrolled: false, required: true } });

    const changed = await browser.post("/api/v1/auth/password", { currentPassword: user.password, newPassword: "a brand new passphrase 9" });
    expect(changed.status).toBe(200);
    expectProblem(await browser.get("/api/v1/probe"), 403, PROBLEM.MFA_ENROLMENT_REQUIRED);
    expect((await browser.post(START_URL, {})).status).toBe(200);
  });

  it("authenticate() refuses a misspelt or non-boolean option when the routes are built", () => {
    expect(() => ctx.auth.authenticate({ allowPendingMfaEnrollment: true })).toThrow(TypeError);
    expect(() => ctx.auth.authenticate({ allowPendingMfaEnrolment: "yes" })).toThrow(TypeError);
    expect(() => ctx.auth.authenticate(null)).toThrow(TypeError);
    expect(() => ctx.auth.authenticate({ allowPendingPasswordChange: true, allowPendingMfaEnrolment: false })).not.toThrow();
  });

  it("fails closed: a principal that does not say it is enrolled is refused when two-step login is required, or unknown", async () => {
    const run = async (principal) => {
      const authenticate = createAuthenticate({ service: { authenticate: async () => principal }, csrf: { bindingFor: () => "b" } });
      const req = { method: "GET", headers: { cookie: "__Host-his_at=t" }, get: () => undefined };
      const res = { locals: {} };
      let passed = false;
      try {
        await authenticate()(req, res, () => (passed = true));
      } catch (err) {
        return err.code;
      }
      return passed ? "passed" : "stopped";
    };
    const base = { sessionId: "s", mustChangePassword: false };
    expect(await run({ ...base, mfaRequired: false, mfaEnrolled: false })).toBe("passed");
    expect(await run({ ...base, mfaRequired: true, mfaEnrolled: true })).toBe("passed");
    expect(await run({ ...base, mfaRequired: true, mfaEnrolled: false })).toBe(PROBLEM.MFA_ENROLMENT_REQUIRED);
    expect(await run({ ...base, mfaEnrolled: false })).toBe(PROBLEM.MFA_ENROLMENT_REQUIRED);
    expect(await run({ ...base, mfaRequired: true })).toBe(PROBLEM.MFA_ENROLMENT_REQUIRED);
  });
});

describe("POST /auth/mfa/recovery-codes", () => {
  it("needs a re-authentication within 5 minutes, then replaces the whole set", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    const { recoveryCodes: old } = await enrolThroughApi(browser, user.username);
    clock.advance(5 * MIN + 1);
    expectProblem(await browser.post(CODES_URL, {}), 403, PROBLEM.REAUTH_REQUIRED);
    clock.advance(30 * SEC);
    expect((await browser.post("/api/v1/auth/reauth", { password: user.password, code: nextTotpCode(user.username, clock) })).status).toBe(204);

    const res = await browser.post(CODES_URL, {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const fresh = res.body.recoveryCodes;
    expect(fresh).toHaveLength(10);
    expect(fresh.filter((c) => old.includes(c))).toEqual([]);
    const rows = await codesOf(user.id);
    expect(rows).toHaveLength(20);
    expect(rows.filter((r) => r.usedAt === null)).toHaveLength(10);
    expect(rows.filter((r) => r.usedAt !== null).every((r) => r.usedAt.getTime() === clock.now().getTime())).toBe(true);
    const event = await ctx.prisma.securityEvent.findFirstOrThrow({ where: { userId: user.id, kind: "recovery_codes_regenerated" } });
    expect(event.detail).toEqual({ retired: 10, issued: 10 });
    expect((await browser.get(MFA)).body.recoveryCodesLeft).toBe(10);

    // An old code no longer logs in; a new one does.
    const login = new Browser(ctx.app);
    await login.login(user.username, user.password, { secondStep: false });
    expectProblem(await login.post("/api/v1/auth/login/verify", { recoveryCode: old[0] }), 401, PROBLEM.MFA_CODE_INVALID);
    expect((await login.post("/api/v1/auth/login/verify", { recoveryCode: fresh[0] })).status).toBe(200);
  });

  it("409 without two-step login; 422 with a body", async () => {
    const { browser } = await loginAs(ctx, { roles: ["front_office"] });
    expectProblem(await browser.post(CODES_URL, {}), 409, PROBLEM.CONFLICT);
    expectProblem(await browser.post(CODES_URL, { count: 20 }), 422, PROBLEM.VALIDATION_FAILED);
  });
});

describe("GET /auth/me", () => {
  it("adds the live roles with their units, by name, and the two-step status", async () => {
    const unit = await createUnit(ctx.prisma);
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    const ids = Object.fromEntries(
      (await ctx.prisma.role.findMany({ where: { code: { in: ["billing_executive", "cashier", "pharmacist"] } }, select: { id: true, code: true } })).map((r) => [r.code, r.id]),
    );
    await asSystem(ctx.prisma, async (tx) => {
      await tx.userRole.create({ data: { userId: user.id, roleId: ids.billing_executive, unitId: unit.id } });
      const revoked = await tx.userRole.create({ data: { userId: user.id, roleId: ids.cashier }, select: { id: true } });
      await tx.userRole.update({ where: { id: revoked.id }, data: { revokedAt: clock.now() } });
    });
    // A clinical role is granted only with a current registration (HIS10); this grant then expires.
    const { staffId } = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { staffId: true } });
    await addVerifiedRegistration(ctx.prisma, staffId, "PHARMACY");
    const expired = await asSystem(ctx.prisma, (tx) => tx.userRole.create({ data: { userId: user.id, roleId: ids.pharmacist }, select: { id: true } }));
    await setGrantExpiry(expired.id, new Date(clock.now().getTime() - MIN));
    ctx.auth.cache.invalidateUser(user.id);

    const me = await browser.me();
    expect(me.status).toBe(200);
    expect(Object.keys(me.body).sort()).toEqual(["mfa", "permissions", "roles", "user"]);
    const names = Object.fromEntries((await ctx.prisma.role.findMany({ select: { code: true, name: true } })).map((r) => [r.code, r.name]));
    const unitRow = await ctx.prisma.unit.findUniqueOrThrow({ where: { id: unit.id }, select: { code: true, name: true } });
    const expected = [
      { code: "billing_executive", name: names.billing_executive, unit: unitRow },
      { code: "front_office", name: names.front_office, unit: null },
    ].sort((a, b) => a.name.localeCompare(b.name));
    expect(me.body.roles).toEqual(expected);
    expect(me.body.mfa).toEqual({ enrolled: false, required: false });
  });

  it("names the user's own staff record (staffId), so a screen can hide what the server refuses on it (D2)", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    const [{ staffId }] = await ctx.prisma.$queryRaw`SELECT staff_id::text AS "staffId" FROM app_user WHERE id = ${user.id}::uuid`;
    const me = await browser.me();
    expect(me.body.user).toEqual({ id: user.id, username: user.username, displayName: expect.any(String), mustChangePassword: false, staffId });
  });
});
