// Staff logins under /admin/users (spec section 4, Admin): the list and one
// login, creating a login for a staff member with a one-time password (D4),
// and the actions (reset the password, disable, enable, unlock, end the
// sessions, end one session, reset two-step login), with the rules around
// them: separation of duties (D1), nobody acting on their own login (D2),
// re-authentication for every sensitive action (D6) and only HUMAN logins
// (D13). The last IT administrator (D3) and the NOTIFY (D5) have their own
// files (last-admin.test.js, access-notify.test.js).
import { randomUUID } from "node:crypto";
import { verify } from "@node-rs/argon2";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createNonHumanLogin, createStaffRecord, createTestRole, eventsOf, reauth, SYSTEM_LOGIN_ID, tag } from "#test/admin-fixtures.js";
import { asSystem, Browser, createStaffUser, createTestContext, createUnit, loginAs, resetLoginLimits } from "#test/helpers.js";
import { isSecondLoginForStaff } from "./logins.service.js";

const URL = "/api/v1/admin/users";
const MIN = 60_000;
const key = () => ({ "Idempotency-Key": randomUUID() });

let ctx;
let admin; // an IT administrator (enrolled in two-step login by the fixture)
beforeAll(async () => {
  ctx = await createTestContext();
  admin = await loginAs(ctx, { roles: ["it_admin"] });
});
afterAll(async () => {
  await ctx.close();
});

/** A logged-in cashier (no two-step login): the usual target of an action. */
async function target(opts = {}) {
  return loginAs(ctx, { roles: ["cashier"], ...opts });
}
const act = (who, id, path, body = {}) => who.browser.post(`${URL}/${id}/${path}`, body);
const detail = async (id) => (await admin.browser.get(`${URL}/${id}`)).body.user;

describe("GET /admin/users and /admin/users/:id", () => {
  it("a login's summary and detail: staff, roles by grant, two-step login, sessions, grants and recent events", async () => {
    const unit = await createUnit(ctx.prisma);
    const who = await target();
    const role = await ctx.prisma.role.findUniqueOrThrow({ where: { code: "front_office" }, select: { id: true } });
    await asSystem(ctx.prisma, (tx) => tx.userRole.create({ data: { userId: who.user.id, roleId: role.id, unitId: unit.id } }));
    const row = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: who.user.id },
      select: { staff: { select: { id: true, employeeNo: true, fullName: true } } },
    });

    const list = await admin.browser.get(`${URL}?${new URLSearchParams({ q: who.user.username })}`);
    expect(list.status).toBe(200);
    expect(list.body.nextCursor).toBeNull();
    expect(list.body.data).toEqual([
      {
        id: who.user.id,
        username: who.user.username,
        displayName: `Test ${who.user.username}`,
        status: "ACTIVE",
        lockedOut: false,
        staff: {
          id: row.staff.id,
          employeeNo: row.staff.employeeNo,
          fullName: row.staff.fullName,
          status: "ACTIVE",
          designation: { id: expect.any(String), code: "IT_ADMIN", name: "IT Administrator" },
          department: null,
        },
        roles: [
          { code: "cashier", name: "Cashier", unit: null, notInEffect: null },
          { code: "front_office", name: "Front office (registration)", unit: { code: unit.code, name: `Test unit ${unit.code}` }, notInEffect: null },
        ],
        mfa: { enrolled: false, required: false },
        lastLoginAt: expect.any(String),
        activeSessions: 1,
      },
    ]);

    const one = await admin.browser.get(`${URL}/${who.user.id}`);
    expect(one.status).toBe(200);
    const u = one.body.user;
    expect(u).toMatchObject({ ...list.body.data[0], version: 0, mustChangePassword: false });
    expect(u.grants).toHaveLength(2);
    expect(u.grants[0]).toEqual({
      id: expect.any(String),
      role: { id: expect.any(String), code: "cashier", name: "Cashier", requiresTwoFactor: false, clinical: false, requiredProfession: null },
      unit: null,
      expiresAt: null,
      expired: false,
      notInEffect: null,
      revokedAt: null,
      grantedAt: expect.any(String),
      grantedBy: { id: SYSTEM_LOGIN_ID, username: expect.any(String), displayName: expect.any(String) },
    });
    expect(u.registrations).toEqual([]); // no current professional registration
    expect(u.sessions).toHaveLength(1);
    expect(Object.keys(u.sessions[0]).sort()).toEqual(["id", "ip", "lastSeenAt", "startedAt", "userAgent"]);
    expect(u.recentEvents.map((e) => e.kind)).toContain("login_success");
    expect(Object.keys(u.recentEvents[0]).sort()).toEqual(["kind", "occurredAt"]);
  });

  it("an IT administrator's two-step login: required and enrolled", async () => {
    const other = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    const u = await detail(other.id);
    expect(u.mfa).toEqual({ enrolled: true, required: true });
    expect(u.grants[0].role).toMatchObject({ code: "it_admin", requiresTwoFactor: true });
  });

  it("finds a username, a name or an employee number prefix; filters by status; pages by username", async () => {
    const t = tag().toLowerCase();
    const staff = await createStaffRecord(ctx.prisma, { fullName: `Kavya ${t} Nair`, employeeNo: `EMP${t.toUpperCase()}` });
    const made = await asSystem(ctx.prisma, async (tx) => {
      const out = [];
      for (let i = 1; i <= 52; i++) {
        const u = await tx.user.create({
          data: { username: `pg${t}_${String(i).padStart(3, "0")}`, displayName: `Paged ${t}`, status: i === 52 ? "DISABLED" : "ACTIVE", ...(i === 1 ? { staffId: staff.id } : {}) },
          select: { id: true, username: true },
        });
        out.push(u);
      }
      return out;
    });
    const get = (query) => admin.browser.get(`${URL}?${new URLSearchParams(query)}`);
    const first = await get({ q: `pg${t}` });
    expect(first.body.data.map((u) => u.username)).toEqual(made.slice(0, 50).map((u) => u.username));
    expect(first.body.nextCursor).toBe(made[49].username);
    const second = await get({ q: `pg${t}`, cursor: first.body.nextCursor });
    expect(second.body.data.map((u) => u.username)).toEqual(made.slice(50).map((u) => u.username));
    expect(second.body.nextCursor).toBeNull();
    expect((await get({ q: `PG${t.toUpperCase()}_05`, status: "DISABLED" })).body.data.map((u) => u.id)).toEqual([made[51].id]);
    expect((await get({ q: `kavya ${t}` })).body.data.map((u) => u.id)).toEqual([made[0].id]);
    expect((await get({ q: `emp${t}` })).body.data.map((u) => u.id)).toEqual([made[0].id]);
    expect((await get({ cursor: "Not A Cursor!" })).status).toBe(422);
    expect((await get({ status: "GONE" })).status).toBe(422);
  });

  it("404 for an unknown login; 422 for a malformed id", async () => {
    expect((await admin.browser.get(`${URL}/${randomUUID()}`)).status).toBe(404);
    expect((await admin.browser.get(`${URL}/nope`)).status).toBe(422);
  });

  it("GET /admin/roles: every role with its permissions in words, two-step login and the profession a clinical role needs (D12)", async () => {
    const res = await admin.browser.get("/api/v1/admin/roles");
    expect(res.status).toBe(200);
    const byCode = new Map(res.body.data.map((r) => [r.code, r]));
    expect(byCode.get("it_admin")).toMatchObject({ requiresTwoFactor: true, clinical: false, grantNeedsApproval: true });
    expect(byCode.get("it_admin").permissions).toContainEqual({ code: "platform.users.manage", words: "Create logins, reset passwords, end sessions" });
    expect(byCode.get("doctor")).toMatchObject({ requiresTwoFactor: false, clinical: true, requiredProfession: "MEDICAL", grantNeedsApproval: false });
    expect(byCode.get("pharmacist")).toMatchObject({ clinical: true, requiredProfession: "PHARMACY" });
    expect(byCode.get("opd_nurse")).toMatchObject({ clinical: true, requiredProfession: "NURSING" });
    expect(res.body.data.filter((r) => r.clinical).map((r) => r.code).sort()).toEqual(["anaesthetist", "doctor", "emergency_doctor", "emergency_nurse", "head_of_department", "icu_doctor", "nursing_superintendent", "opd_nurse", "ot_nurse", "pathologist", "pharmacist", "radiologist", "ward_nurse"]);
    for (const r of res.body.data) expect(r.clinical, r.code).toBe(r.requiredProfession !== null);
    expect(byCode.get("cashier")).toEqual({
      id: expect.any(String),
      code: "cashier",
      name: "Cashier",
      description: null,
      permissions: [
        { code: "billing.concession.read", words: "See an admission's concessions and the Concession line on its bill" }, // slice 28
        { code: "billing.deposit.collect", words: "Take a deposit receipt for an admission in your own open cashier session" },
        { code: "billing.deposit.read", words: "See the deposits list, an admission's deposits and the low-balance list" },
        { code: "billing.dues.read", words: "See the Dues page: ended admissions with an amount due or no final bill" },
        { code: "billing.insurance.read", words: "See insurance cases, policy details, the outstanding claims and the deductions report" }, // slice 27
        { code: "billing.ip_bill.read", words: "See an admission's bill account, its interim and final bills, and print them" }, // slice 24
        { code: "billing.package.read", words: "See the packages, their versions, inclusions and prices, and an admission's package with its limits used" },
        { code: "billing.payer.read", words: "See the active payers (price lists) to choose at admission" },
        { code: "billing.payment.collect", words: "Open and close a cashier session, take payments and print receipts" },
        { code: "billing.refund.read", words: "See refunds, the refunds waiting to be paid, and refund vouchers" },
        { code: "billing.settlement.collect", words: "Take the settlement of a final bill in your own open cashier session" },
        { code: "billing.tariff.read", words: "See services, price lists and prices" },
        { code: "inpatient.admission.read", words: "See the admissions list and an admission (the deposit status, never a price or balance)" },
        { code: "inpatient.discharge.read", words: "See the Discharge tab of an admission and the Discharges board (the summary is read as the chart is, and logged)" },
        { code: "inpatient.gate_pass.issue", words: "Issue and print the gate pass of a discharging patient" },
        { code: "inpatient.stay_end.read", words: "See the Stay ends page: every LAMA, death, referral and absconding with its open steps" },
        { code: "opd.visit.read", words: "See OPD visits, their status and token" },
        { code: "patients.patient.read", words: "Find patients and see their registration details" },
      ],
      requiresTwoFactor: false,
      clinical: false,
      requiredProfession: null,
      grantNeedsApproval: false,
    });
  });

  it("GET /admin/units: active units only, with their kind and department", async () => {
    const live = await createUnit(ctx.prisma, { kind: "WARD" });
    const gone = await createUnit(ctx.prisma);
    await asSystem(ctx.prisma, (tx) => tx.unit.update({ where: { id: gone.id }, data: { active: false } }));
    const res = await admin.browser.get("/api/v1/admin/units");
    expect(res.status).toBe(200);
    expect(res.body.data.find((u) => u.id === live.id)).toEqual({ id: live.id, code: live.code, name: `Test unit ${live.code}`, kind: "WARD", department: null });
    expect(res.body.data.some((u) => u.id === gone.id)).toBe(false);
  });
});

describe("POST /admin/users (D4)", () => {
  it("creates a login for a staff member: 201 { user, oneTimePassword }, no-store; the password works once and must be changed", async () => {
    const staff = await createStaffRecord(ctx.prisma, { status: "NOTICE" });
    const username = `new.${tag().toLowerCase()}`;
    const res = await admin.browser.post(URL, { staffId: staff.id, username: username.toUpperCase() }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    const { user, oneTimePassword } = res.body;
    expect(oneTimePassword).toMatch(/^[A-Za-z0-9_-]{20}$/);
    expect(user).toMatchObject({
      username,
      displayName: staff.fullName,
      status: "ACTIVE",
      staff: { id: staff.id, employeeNo: staff.employeeNo, status: "NOTICE" },
      roles: [],
      mfa: { enrolled: false, required: false },
      lastLoginAt: null,
      activeSessions: 0,
      mustChangePassword: true,
      grants: [],
    });
    expect(res.headers.location).toBe(`${URL}/${user.id}`);
    // Stored only as an argon2id hash, attributed to the administrator.
    const [row] = await ctx.prisma.$queryRaw`SELECT password_hash AS hash, created_by_id::text AS by FROM app_user WHERE id = ${user.id}::uuid`;
    expect(row.hash.startsWith("$argon2id$")).toBe(true);
    expect(row.hash).not.toContain(oneTimePassword);
    expect(await verify(row.hash, oneTimePassword)).toBe(true);
    expect(row.by).toBe(admin.user.id);
    expect((await eventsOf(ctx.prisma, user.id, new Date(0))).map((e) => [e.kind, e.detail])).toEqual([["login_created", { by: admin.user.id, staffId: staff.id }]]);
    // The new person logs in with it, and must change it before anything else.
    const person = new Browser(ctx.app);
    expect((await person.login(username, oneTimePassword)).status).toBe(200);
    const blocked = await person.get("/api/v1/auth/me");
    expect(blocked.body.user.mustChangePassword).toBe(true);
    expect((await person.get("/api/v1/hr/designations")).body.code).toBe("password_change_required");
  });

  it("once per Idempotency-Key: a repeat answers the login with oneTimePassword null (it was shown once); no second login", async () => {
    const staff = await createStaffRecord(ctx.prisma);
    const body = { staffId: staff.id, username: `idem.${tag().toLowerCase()}` };
    const k = key();
    const first = await admin.browser.post(URL, body, k);
    const again = await admin.browser.post(URL, body, k);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.user.id).toBe(first.body.user.id);
    expect(again.body.oneTimePassword).toBeNull();
    expect(JSON.stringify(again.body)).not.toContain(first.body.oneTimePassword);
    expect(await ctx.prisma.user.count({ where: { staffId: staff.id } })).toBe(1);
    expect((await admin.browser.post(URL, body)).body.code).toBe("idempotency_key_required");
  });

  it.each([
    ["the same username", (base) => Array(6).fill(base)],
    ["different usernames", (base) => [base, base, `${base}.b`, `${base}.c`, base, `${base}.d`]],
  ])("several creates for one staff member at once (%s): one 201, every other staff_has_login, never a username clash", async (_, names) => {
    const staff = await createStaffRecord(ctx.prisma);
    const usernames = names(`race.${tag().toLowerCase()}`);
    const results = await Promise.all(usernames.map((username) => admin.browser.post(URL, { staffId: staff.id, username }, key())));
    const outcomes = results.map((r) => (r.status === 201 ? 201 : `${r.status} ${r.body.code}`));
    expect(outcomes.filter((o) => o === 201), JSON.stringify(outcomes)).toHaveLength(1);
    expect(outcomes.filter((o) => o !== 201)).toEqual(Array(5).fill("409 staff_has_login"));
    expect(await ctx.prisma.user.count({ where: { staffId: staff.id } })).toBe(1);
  });

  it("the database's one-login-per-staff index, if ever what refuses, reads as staff_has_login; a taken username does not", async () => {
    const withLogin = await target();
    const [{ staffId }] = await ctx.prisma.$queryRaw`SELECT staff_id::text AS "staffId" FROM app_user WHERE id = ${withLogin.user.id}::uuid`;
    const insert = (data) => asSystem(ctx.prisma, (tx) => tx.user.create({ data: { displayName: "Second login", ...data }, select: { id: true } })).catch((e) => e);
    const second = await insert({ username: `dup.${tag().toLowerCase()}`, staffId });
    expect(second).toBeInstanceOf(Error);
    expect(isSecondLoginForStaff(second)).toBe(true);
    const taken = await insert({ username: withLogin.user.username, staffId: (await createStaffRecord(ctx.prisma)).id });
    expect(taken).toBeInstanceOf(Error);
    expect(isSecondLoginForStaff(taken)).toBe(false);
    expect(isSecondLoginForStaff(new Error("anything else"))).toBe(false);
  });

  it("refuses a staff member with a login, one not ACTIVE or NOTICE, an unknown one, and a taken or reserved username", async () => {
    const withLogin = await target();
    const [{ staffId }] = await ctx.prisma.$queryRaw`SELECT staff_id::text AS "staffId" FROM app_user WHERE id = ${withLogin.user.id}::uuid`;
    const has = await admin.browser.post(URL, { staffId, username: `x.${tag().toLowerCase()}` }, key());
    expect(has.status).toBe(409);
    expect(has.body.code).toBe("staff_has_login");
    for (const status of ["SUSPENDED", "EXITED"]) {
      const staff = await createStaffRecord(ctx.prisma, { status });
      const res = await admin.browser.post(URL, { staffId: staff.id, username: `x.${tag().toLowerCase()}` }, key());
      expect(res.status, status).toBe(409);
      expect(res.body.code, status).toBe("staff_not_active");
    }
    const unknown = await admin.browser.post(URL, { staffId: randomUUID(), username: `x.${tag().toLowerCase()}` }, key());
    expect(unknown.status).toBe(422);
    expect(unknown.body.errors.map((e) => e.field)).toEqual(["staffId"]);
    const fresh = await createStaffRecord(ctx.prisma);
    const taken = await admin.browser.post(URL, { staffId: fresh.id, username: withLogin.user.username }, key());
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ code: "duplicate", fields: ["username"] });
    const reserved = await admin.browser.post(URL, { staffId: fresh.id, username: "admin" }, key());
    expect(reserved.status).toBe(422);
    const chosen = await admin.browser.post(URL, { staffId: fresh.id, username: `x.${tag().toLowerCase()}`, password: "MyOwnPassword123" }, key());
    expect(chosen.status).toBe(422); // nobody chooses the password
    expect(await ctx.prisma.user.count({ where: { staffId: fresh.id } })).toBe(0);
  });
});

describe("the login actions", () => {
  it("reset-password: a new one-time password (no-store), the old one stops working, every session ends, it must be changed", async () => {
    const who = await target();
    const res = await act(admin, who.user.id, "reset-password");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(res.body)).toEqual(["oneTimePassword"]);
    const { oneTimePassword } = res.body;
    expect(oneTimePassword).toMatch(/^[A-Za-z0-9_-]{20}$/);
    expect((await who.browser.get("/api/v1/auth/me")).status).toBe(401);
    expect((await new Browser(ctx.app).login(who.user.username, who.user.password)).status).toBe(401);
    const again = new Browser(ctx.app);
    expect((await again.login(who.user.username, oneTimePassword)).status).toBe(200);
    expect((await again.get("/api/v1/auth/me")).body.user.mustChangePassword).toBe(true);
    const events = await eventsOf(ctx.prisma, who.user.id, new Date(0));
    expect(events.find((e) => e.kind === "password_reset_by_admin")).toMatchObject({ detail: { by: admin.user.id }, sessionId: expect.any(String) });
  });

  it("disable { reason }: the login stops at once and cannot log in; a repeat changes nothing; enable brings it back", async () => {
    const who = await target();
    const res = await act(admin, who.user.id, "disable", { reason: "LONG_LEAVE" });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: who.user.id, status: "DISABLED", activeSessions: 0 });
    expect((await who.browser.get("/api/v1/auth/me")).status).toBe(401);
    expect((await new Browser(ctx.app).login(who.user.username, who.user.password)).body.code).toBe("account_unavailable");
    expect((await act(admin, who.user.id, "disable", { reason: "OTHER" })).status).toBe(200);
    expect((await act(admin, who.user.id, "unlock")).status).toBe(409); // disabled, not locked
    const enabled = await act(admin, who.user.id, "enable");
    expect(enabled.body.user.status).toBe("ACTIVE");
    expect((await act(admin, who.user.id, "enable")).status).toBe(200); // already active: nothing changes
    expect((await new Browser(ctx.app).login(who.user.username, who.user.password)).status).toBe(200);
    const kinds = (await eventsOf(ctx.prisma, who.user.id, new Date(0))).filter((e) => e.kind.startsWith("user_"));
    expect(kinds).toEqual([
      { kind: "user_disabled", detail: { by: admin.user.id, reason: "LONG_LEAVE" }, sessionId: expect.any(String) },
      { kind: "user_enabled", detail: { by: admin.user.id }, sessionId: expect.any(String) },
    ]);
    expect((await act(admin, who.user.id, "disable", { reason: "Because I said so" })).status).toBe(422); // a code, never free text
  });

  it("unlock: a login refused after failed attempts shows LOCKED, and can log in at once after an unlock", async () => {
    await resetLoginLimits(ctx.prisma);
    const who = await createStaffUser(ctx.prisma, { roles: ["cashier"] });
    const guesser = new Browser(ctx.app);
    for (let i = 0; i < ctx.config.LOGIN_FAILS_PER_USER; i++) await guesser.login(who.username, "wrong password, again");
    expect((await guesser.login(who.username, who.password)).body.code).toBe("login_locked");
    expect((await detail(who.id)).status).toBe("LOCKED");
    expect((await detail(who.id)).lockedOut).toBe(true);
    const locked = await admin.browser.get(`${URL}?${new URLSearchParams({ status: "LOCKED", q: who.username })}`);
    expect(locked.body.data.map((u) => u.id)).toEqual([who.id]);
    expect((await admin.browser.get(`${URL}?${new URLSearchParams({ status: "ACTIVE", q: who.username })}`)).body.data).toEqual([]);
    const res = await act(admin, who.id, "unlock");
    expect(res.body.user).toMatchObject({ status: "ACTIVE", lockedOut: false });
    expect((await new Browser(ctx.app).login(who.username, who.password)).status).toBe(200);
    // A login LOCKED in the database becomes ACTIVE.
    const stored = await createStaffUser(ctx.prisma, { roles: ["cashier"], userStatus: "LOCKED" });
    expect((await act(admin, stored.id, "unlock")).body.user.status).toBe("ACTIVE");
    expect((await act(admin, stored.id, "enable")).status).toBe(200);
    await resetLoginLimits(ctx.prisma);
  });

  it("end-sessions ends every session; sessions/:id/end ends only that one (another login's session is 404)", async () => {
    const who = await target();
    const second = new Browser(ctx.app);
    expect((await second.login(who.user.username, who.user.password)).status).toBe(200);
    const sessions = (await detail(who.user.id)).sessions;
    expect(sessions).toHaveLength(2);
    const [{ sessionId: secondSession }] = await ctx.prisma.$queryRaw`SELECT id::text AS "sessionId" FROM session WHERE user_id = ${who.user.id}::uuid ORDER BY created_at DESC LIMIT 1`;
    const other = await target();
    const [{ id: otherSession }] = await ctx.prisma.$queryRaw`SELECT id::text AS id FROM session WHERE user_id = ${other.user.id}::uuid`;
    expect((await act(admin, who.user.id, `sessions/${otherSession}/end`)).status).toBe(404);
    const one = await act(admin, who.user.id, `sessions/${secondSession}/end`);
    expect(one.status).toBe(200);
    expect(one.body.user.activeSessions).toBe(1);
    expect((await second.get("/api/v1/auth/me")).status).toBe(401);
    expect((await who.browser.get("/api/v1/auth/me")).status).toBe(200);
    expect((await act(admin, who.user.id, `sessions/${secondSession}/end`)).status).toBe(200); // already ended: nothing changes
    const all = await act(admin, who.user.id, "end-sessions");
    expect(all.body.user.activeSessions).toBe(0);
    expect((await who.browser.get("/api/v1/auth/me")).status).toBe(401);
    expect((await other.browser.get("/api/v1/auth/me")).status).toBe(200);
    const ended = (await eventsOf(ctx.prisma, who.user.id, new Date(0))).filter((e) => e.kind === "sessions_ended_by_admin");
    expect(ended.map((e) => e.detail)).toEqual([{ by: admin.user.id, session: secondSession }, { by: admin.user.id }]);
  });

  it("reset-mfa: for a non-privileged login, the two-step login is taken away at once (nothing deleted), every session ends, and the login must set it up again", async () => {
    const twoStep = await createTestRole(ctx.prisma, ["patients.patient.read"], { requiresTwoFactor: true });
    const other = await loginAs(ctx, { roles: [twoStep.code] });
    const before = await ctx.prisma.userMfa.findUniqueOrThrow({ where: { userId: other.user.id }, select: { enabledAt: true } });
    expect(before.enabledAt).not.toBeNull();
    const res = await act(admin, other.user.id, "reset-mfa");
    expect(res.status).toBe(200);
    expect(res.body.user.mfa).toEqual({ enrolled: false, required: true });
    const after = await ctx.prisma.userMfa.findUniqueOrThrow({ where: { userId: other.user.id }, select: { enabledAt: true, lastStep: true } });
    expect(after).toEqual({ enabledAt: null, lastStep: null });
    expect((await other.browser.get("/api/v1/auth/me")).status).toBe(401);
    // A password login now reaches only the enrol gate.
    const again = new Browser(ctx.app);
    const login = await again.login(other.user.username, other.user.password, { secondStep: false });
    expect(login.status).toBe(200);
    expect(login.body.status).not.toBe("second_step");
    expect((await again.get("/api/v1/hr/designations")).body.code).toBe("mfa_enrolment_required");
    expect((await eventsOf(ctx.prisma, other.user.id, new Date(0))).find((e) => e.kind === "mfa_reset_by_admin")?.detail).toEqual({
      by: admin.user.id,
      hadTwoStep: true,
    });
  });
});

describe("D1: separation of duties", () => {
  it("HR may read logins but not create them or act on them; an HR executive may not even read them", async () => {
    const hr = await loginAs(ctx, { roles: ["hr_manager"] });
    const who = await target();
    expect((await hr.browser.get(URL)).status).toBe(200);
    expect((await hr.browser.get(`${URL}/${who.user.id}`)).status).toBe(200);
    const staff = await createStaffRecord(ctx.prisma);
    const create = await hr.browser.post(URL, { staffId: staff.id, username: `hr.${tag().toLowerCase()}` }, key());
    expect(create.status).toBe(403);
    expect(create.body.code).toBe("forbidden");
    for (const [path, body] of [
      ["reset-password", {}],
      ["disable", { reason: "OTHER" }],
      ["enable", {}],
      ["unlock", {}],
      ["end-sessions", {}],
      ["reset-mfa", {}],
    ]) {
      expect((await act(hr, who.user.id, path, body)).status, path).toBe(403);
    }
    expect(await ctx.prisma.user.count({ where: { staffId: staff.id } })).toBe(0);
    const exec = await loginAs(ctx, { roles: ["hr_executive"] });
    expect((await exec.browser.get(URL)).status).toBe(403);
    expect((await exec.browser.get("/api/v1/admin/roles")).status).toBe(403);
  });
});

describe("D2: nobody acts on their own login", () => {
  it("every action on your own login is 403 self_change_forbidden, and nothing changes", async () => {
    const me = await loginAs(ctx, { roles: ["it_admin"] });
    const [{ id: mySession }] = await ctx.prisma.$queryRaw`SELECT id::text AS id FROM session WHERE user_id = ${me.user.id}::uuid`;
    const since = new Date();
    const before = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id }, select: { version: true, tokenVersion: true, status: true, passwordHash: true } });
    for (const [path, body] of [
      ["reset-password", {}],
      ["disable", { reason: "OTHER" }],
      ["enable", {}],
      ["unlock", {}],
      ["end-sessions", {}],
      [`sessions/${mySession}/end`, {}],
      ["reset-mfa", {}],
    ]) {
      const res = await act(me, me.user.id, path, body);
      expect(res.status, path).toBe(403);
      expect(res.body.code, path).toBe("self_change_forbidden");
    }
    const after = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id }, select: { version: true, tokenVersion: true, status: true, passwordHash: true } });
    expect(after).toEqual(before);
    expect(await eventsOf(ctx.prisma, me.user.id, since)).toEqual([]);
    expect((await me.browser.get("/api/v1/auth/me")).status).toBe(200);
  });
});

describe("D6: a fresh re-authentication for every sensitive action", () => {
  it("5 minutes after the last proof every sensitive route is 403 reauth_required and changes nothing; after /auth/reauth each works", async () => {
    const who = await target();
    const staff = await createStaffRecord(ctx.prisma);
    const role = await ctx.prisma.role.findUniqueOrThrow({ where: { code: "front_office" }, select: { id: true } });
    const actor = await loginAs(ctx, { roles: ["it_admin"] });
    const [grant] = await ctx.prisma.userRole.findMany({ where: { userId: who.user.id }, select: { id: true } });
    const [{ id: session }] = await ctx.prisma.$queryRaw`SELECT id::text AS id FROM session WHERE user_id = ${who.user.id}::uuid`;
    const createBody = { staffId: staff.id, username: `fresh.${tag().toLowerCase()}` };
    const createKey = key();
    const grantKey = key();
    const sensitive = [
      ["create login", () => actor.browser.post(URL, createBody, createKey)],
      ["grant", () => actor.browser.post(`${URL}/${who.user.id}/grants`, { roleId: role.id }, grantKey)],
      ["end one session", () => act(actor, who.user.id, `sessions/${session}/end`)],
      ["unlock", () => act(actor, who.user.id, "unlock")],
      ["reset-password", () => act(actor, who.user.id, "reset-password")],
      ["revoke", () => act(actor, who.user.id, `grants/${grant.id}/revoke`)],
      ["end-sessions", () => act(actor, who.user.id, "end-sessions")],
      ["reset-mfa", () => act(actor, who.user.id, "reset-mfa")],
      ["disable", () => act(actor, who.user.id, "disable", { reason: "OTHER" })],
      ["enable", () => act(actor, who.user.id, "enable")],
    ];

    ctx.clock.advance(5 * MIN + 1000);
    try {
      for (const [name, send] of sensitive) {
        const res = await send();
        expect(res.status, name).toBe(403);
        expect(res.body.code, name).toBe("reauth_required");
      }
      expect(await ctx.prisma.user.count({ where: { staffId: staff.id } })).toBe(0);
      const byActor = async () => (await eventsOf(ctx.prisma, who.user.id, new Date(0))).filter((e) => e.detail?.by === actor.user.id);
      expect(await byActor()).toEqual([]);
      // Reads never ask.
      expect((await actor.browser.get(`${URL}/${who.user.id}`)).status).toBe(200);

      expect((await reauth(ctx, actor.browser, actor.user)).status).toBe(204);
      for (const [name, send] of sensitive) {
        const res = await send();
        expect(res.status, name).toBeLessThan(300);
      }
      expect((await byActor()).length).toBe(sensitive.length - 1); // every action but creating the other login is about this one
    } finally {
      ctx.clock.advance(-(5 * MIN + 1000));
    }
  });
});

describe("D13: only HUMAN logins", () => {
  it("SYSTEM, SERVICE and DEVICE users are listed nowhere and every admin route refuses them (403 not_a_staff_login)", async () => {
    const device = await createNonHumanLogin("DEVICE");
    const service = await createNonHumanLogin("SERVICE");
    const role = await ctx.prisma.role.findUniqueOrThrow({ where: { code: "cashier" }, select: { id: true } });
    for (const u of [device, service, { id: SYSTEM_LOGIN_ID, username: "system" }]) {
      const before = await ctx.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { version: true, status: true, tokenVersion: true } });
      if (u.username !== "system") {
        expect((await admin.browser.get(`${URL}?${new URLSearchParams({ q: u.username })}`)).body.data).toEqual([]);
      }
      const get = await admin.browser.get(`${URL}/${u.id}`);
      expect(get.status, u.username).toBe(403);
      expect(get.body.code).toBe("not_a_staff_login");
      for (const [path, body] of [
        ["reset-password", {}],
        ["disable", { reason: "OTHER" }],
        ["enable", {}],
        ["unlock", {}],
        ["end-sessions", {}],
        [`sessions/${randomUUID()}/end`, {}],
        ["reset-mfa", {}],
        [`grants/${randomUUID()}/revoke`, {}],
      ]) {
        const res = await act(admin, u.id, path, body);
        expect(res.status, `${u.username} ${path}`).toBe(403);
        expect(res.body.code).toBe("not_a_staff_login");
      }
      const grant = await admin.browser.post(`${URL}/${u.id}/grants`, { roleId: role.id }, key());
      expect(grant.status).toBe(403);
      expect(grant.body.code).toBe("not_a_staff_login");
      expect(await ctx.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { version: true, status: true, tokenVersion: true } })).toEqual(before);
      expect(await ctx.prisma.userRole.count({ where: { userId: u.id, revokedAt: null } })).toBe(0);
    }
    const all = await admin.browser.get(`${URL}?${new URLSearchParams({ q: "system" })}`);
    expect(all.body.data.some((u) => u.id === SYSTEM_LOGIN_ID)).toBe(false);
  });

  it("an unknown login is 404 for every action", async () => {
    for (const path of ["reset-password", "enable", "unlock", "end-sessions", "reset-mfa"]) {
      expect((await act(admin, randomUUID(), path)).status, path).toBe(404);
    }
  });
});
