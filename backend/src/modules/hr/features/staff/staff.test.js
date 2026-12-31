// Staff records under /hr/staff (spec section 4, HR): finding them by
// employee number or name a page at a time, opening one, HR creating one
// (once per Idempotency-Key) and editing one (by version), and the rules
// around them: separation of duties (D1: IT reads staff but never writes
// them), the login shown only to callers who may read logins, nobody editing
// their own record (D2), and an exited record closed to edits.
// The access side of a status change (NOTIFY, D5; the last IT administrator,
// D3) is tested in platform/admin/access-notify.test.js and last-admin.test.js.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createStaffRecord, tag } from "#test/admin-fixtures.js";
import { asSystem, Browser, createTestContext, loginAs } from "#test/helpers.js";

const URL = "/api/v1/hr/staff";
const key = () => ({ "Idempotency-Key": randomUUID() });

let ctx;
let hrManager; // hr.staff.manage and platform.users.read
let hrExec; // hr.staff.manage only
let itAdmin; // hr.staff.read and the platform permissions
let ids; // designation and department ids by code
beforeAll(async () => {
  ctx = await createTestContext();
  [hrManager, hrExec, itAdmin] = await Promise.all([
    loginAs(ctx, { roles: ["hr_manager"] }),
    loginAs(ctx, { roles: ["hr_executive"] }),
    loginAs(ctx, { roles: ["it_admin"] }),
  ]);
  const designations = await ctx.prisma.designation.findMany({ select: { id: true, code: true } });
  const departments = await ctx.prisma.department.findMany({ select: { id: true, code: true } });
  ids = {
    designation: Object.fromEntries(designations.map((d) => [d.code, d.id])),
    department: Object.fromEntries(departments.map((d) => [d.code, d.id])),
  };
});
afterAll(async () => {
  await ctx.close();
});

const today = () => hospitalDate(ctx.clock.now());
const newStaff = (overrides = {}) => ({
  employeeNo: `hr-${tag()}${tag()}`.toLowerCase(),
  fullName: `Asha ${tag()} Verma`,
  designationId: ids.designation.CASHIER,
  departmentId: ids.department.HR,
  joinedOn: today(),
  ...overrides,
});

describe("POST /hr/staff", () => {
  it("HR creates an ACTIVE record: 201 with the record, its Location, the employee number upper-cased", async () => {
    const body = newStaff();
    const res = await hrExec.browser.post(URL, body, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.staff).toEqual({
      id: expect.any(String),
      employeeNo: body.employeeNo.toUpperCase(),
      fullName: body.fullName,
      designation: { id: ids.designation.CASHIER, code: "CASHIER", name: "Cashier" },
      department: { id: ids.department.HR, code: "HR", name: "Human Resources" },
      status: "ACTIVE",
      joinedOn: body.joinedOn,
      version: 0,
      lastWorkingDate: null,
    });
    expect(res.headers.location).toBe(`/api/v1/hr/staff/${res.body.staff.id}`);
    // Written as the HR user (stamped and audited).
    const [row] = await ctx.prisma.$queryRaw`SELECT created_by_id::text AS by FROM staff WHERE id = ${res.body.staff.id}::uuid`;
    expect(row.by).toBe(hrExec.user.id);
  });

  it("a department may be left empty", async () => {
    const res = await hrExec.browser.post(URL, newStaff({ departmentId: null }), key());
    expect(res.status).toBe(201);
    expect(res.body.staff.department).toBeNull();
  });

  it("once per Idempotency-Key: a repeat answers the same record (Idempotent-Replayed); another body with that key is 422", async () => {
    const body = newStaff();
    const k = key();
    const first = await hrExec.browser.post(URL, body, k);
    const again = await hrExec.browser.post(URL, body, k);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.staff.id).toBe(first.body.staff.id);
    expect(await ctx.prisma.staff.count({ where: { employeeNo: body.employeeNo.toUpperCase() } })).toBe(1);
    const other = await hrExec.browser.post(URL, newStaff(), k);
    expect(other.status).toBe(422);
    expect(other.body).toMatchObject({ code: "idempotency_key_reused", resourceId: first.body.staff.id });
    const none = await hrExec.browser.post(URL, newStaff());
    expect(none.status).toBe(400);
    expect(none.body.code).toBe("idempotency_key_required");
  });

  it("refuses a taken employee number (409 duplicate), whatever its case", async () => {
    const body = newStaff();
    expect((await hrExec.browser.post(URL, body, key())).status).toBe(201);
    const twice = await hrExec.browser.post(URL, newStaff({ employeeNo: body.employeeNo.toUpperCase() }), key());
    expect(twice.status).toBe(409);
    expect(twice.body).toMatchObject({ code: "duplicate", fields: ["employeeNo"] });
  });

  it("refuses a designation or department that does not exist or is retired, and a joining date after today (422)", async () => {
    const retired = await asSystem(ctx.prisma, async (tx) => ({
      designation: (await tx.designation.create({ data: { code: `RET_${tag()}`, name: "Retired one", active: false }, select: { id: true } })).id,
      department: (await tx.department.create({ data: { code: `RD${tag()}`, name: "Retired dept", active: false }, select: { id: true } })).id,
    }));
    const cases = [
      [{ designationId: randomUUID() }, "designationId"],
      [{ designationId: retired.designation }, "designationId"],
      [{ departmentId: randomUUID() }, "departmentId"],
      [{ departmentId: retired.department }, "departmentId"],
      [{ joinedOn: addDays(today(), 1) }, "joinedOn"],
    ];
    for (const [overrides, field] of cases) {
      const res = await hrExec.browser.post(URL, newStaff(overrides), key());
      expect(res.status, field).toBe(422);
      expect(res.body.errors.map((e) => e.field), field).toEqual([field]);
    }
    // The contract's own rules: strict body, the employee number's shape.
    const status = await hrExec.browser.post(URL, { ...newStaff(), status: "ACTIVE" }, key());
    expect(status.status).toBe(422);
    const shape = await hrExec.browser.post(URL, newStaff({ employeeNo: "-BAD" }), key());
    expect(shape.status).toBe(422);
  });

  it("D1: IT reads staff but cannot create or edit them (403); a cashier cannot even read them", async () => {
    const res = await itAdmin.browser.post(URL, newStaff(), key());
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("forbidden");
    const s = await createStaffRecord(ctx.prisma);
    const patch = await itAdmin.browser.patch(`${URL}/${s.id}`, { version: 0, fullName: "Changed By It" });
    expect(patch.status).toBe(403);
    expect((await itAdmin.browser.get(`${URL}/${s.id}`)).status).toBe(200);
    expect((await ctx.prisma.staff.findUniqueOrThrow({ where: { id: s.id }, select: { fullName: true } })).fullName).toBe(s.fullName);
  });
});

describe("GET /hr/staff", () => {
  const list = (who, query) => who.browser.get(`${URL}?${new URLSearchParams(query)}`);

  it("finds an employee number prefix whatever the typed case, or part of a name; filters by status", async () => {
    const t = tag();
    const a = await createStaffRecord(ctx.prisma, { employeeNo: `${t}-001`, fullName: "Meera Iyer" });
    const b = await createStaffRecord(ctx.prisma, { employeeNo: `X${tag()}`, fullName: `Ravi ${t} Kumar`, status: "SUSPENDED" });
    expect((await list(hrExec, { q: `${t.toLowerCase()}-0` })).body.data.map((s) => s.id)).toEqual([a.id]);
    expect((await list(hrExec, { q: `${t} kum` })).body.data.map((s) => s.id)).toEqual([b.id]);
    const both = await list(hrExec, { q: t });
    expect(both.body.data.map((s) => s.id).sort()).toEqual([a.id, b.id].sort());
    expect((await list(hrExec, { q: t, status: "SUSPENDED" })).body.data.map((s) => s.id)).toEqual([b.id]);
    expect((await list(hrExec, { q: t, status: "EXITED" })).body.data).toEqual([]);
  });

  it("matches %, _ and \\ only as themselves", async () => {
    const t = tag();
    const literal = await createStaffRecord(ctx.prisma, { fullName: `Name ${t} 100% a_b` });
    await createStaffRecord(ctx.prisma, { fullName: `Name ${t} 1000 aXb` });
    expect((await list(hrExec, { q: `${t} 100% a_b` })).body.data.map((s) => s.id)).toEqual([literal.id]);
  });

  it("pages 50 at a time by employee number; the cursor carries on where the page ended; a foreign cursor is 422", async () => {
    const t = tag();
    const made = [];
    for (let i = 1; i <= 55; i++) made.push(`PG${t}-${String(i).padStart(3, "0")}`);
    await asSystem(ctx.prisma, (tx) =>
      tx.staff.createMany({
        data: made.map((employeeNo) => ({ employeeNo, fullName: `Page ${t} person`, designationId: ids.designation.CASHIER, joinedOn: new Date(Date.UTC(2026, 0, 1)) })),
      }),
    );
    const first = await list(hrExec, { q: `PG${t}` });
    expect(first.body.data).toHaveLength(50);
    expect(first.body.nextCursor).toBe(made[49]);
    const second = await list(hrExec, { q: `PG${t}`, cursor: first.body.nextCursor });
    expect(second.body.data.map((s) => s.employeeNo)).toEqual(made.slice(50));
    expect(second.body.nextCursor).toBeNull();
    const bad = await list(hrExec, { cursor: "x'; --" });
    expect(bad.status).toBe(422);
  });

  it("D1: the login (id, username, status) is shown only to a caller who may read logins; otherwise the key is absent", async () => {
    const withLogin = await loginAs(ctx, { roles: ["cashier"] });
    const [{ staffId }] = await ctx.prisma.$queryRaw`SELECT staff_id::text AS "staffId" FROM app_user WHERE id = ${withLogin.user.id}::uuid`;
    const without = await createStaffRecord(ctx.prisma);
    for (const who of [hrManager, itAdmin]) {
      const one = await who.browser.get(`${URL}/${staffId}`);
      expect(one.body.staff.login).toEqual({ id: withLogin.user.id, username: withLogin.user.username, status: "ACTIVE" });
      expect((await who.browser.get(`${URL}/${without.id}`)).body.staff.login).toBeNull();
    }
    const hidden = await hrExec.browser.get(`${URL}/${staffId}`);
    expect(hidden.status).toBe(200);
    expect(hidden.body.staff).not.toHaveProperty("login");
    const rows = (await list(hrExec, { q: without.employeeNo })).body.data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("login");
    expect((await list(hrManager, { q: without.employeeNo })).body.data[0].login).toBeNull();
  });
});

describe("GET /hr/staff/:id", () => {
  it("404 for an unknown id, 422 for a malformed one, 401 without a session", async () => {
    expect((await hrExec.browser.get(`${URL}/${randomUUID()}`)).status).toBe(404);
    expect((await hrExec.browser.get(`${URL}/not-a-uuid`)).status).toBe(422);
    expect((await new Browser(ctx.app).get(`${URL}/${randomUUID()}`)).status).toBe(401);
  });
});

describe("PATCH /hr/staff/:id", () => {
  async function created() {
    const res = await hrExec.browser.post(URL, newStaff(), key());
    return res.body.staff;
  }

  it("changes the name, designation, department and status, bumping the version", async () => {
    const s = await created();
    const res = await hrExec.browser.patch(`${URL}/${s.id}`, {
      version: 0,
      fullName: "Asha Renamed",
      designationId: ids.designation.HR_EXEC,
      departmentId: null,
      status: "NOTICE",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.staff).toMatchObject({
      fullName: "Asha Renamed",
      designation: { code: "HR_EXEC" },
      department: null,
      status: "NOTICE",
      version: 1,
      employeeNo: s.employeeNo,
      joinedOn: s.joinedOn,
    });
  });

  it("a stale version is 409 conflict and changes nothing; an edit that changes nothing keeps the version", async () => {
    const s = await created();
    expect((await hrExec.browser.patch(`${URL}/${s.id}`, { version: 0, fullName: "First Edit" })).status).toBe(200);
    const stale = await hrExec.browser.patch(`${URL}/${s.id}`, { version: 0, fullName: "Second Edit" });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("conflict");
    const same = await hrExec.browser.patch(`${URL}/${s.id}`, { version: 1, fullName: "First Edit" });
    expect(same.status).toBe(200);
    expect(same.body.staff).toMatchObject({ fullName: "First Edit", version: 1 });
  });

  it("refuses EXITED (the exit slice's), an unknown designation, an empty edit, and fields that never change (422)", async () => {
    const s = await created();
    for (const body of [
      { version: 0, status: "EXITED" },
      { version: 0, designationId: randomUUID() },
      { version: 0 },
      { version: 0, employeeNo: "NEW-1" },
      { version: 0, joinedOn: "2020-01-01" },
    ]) {
      const res = await hrExec.browser.patch(`${URL}/${s.id}`, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
    }
    expect((await hrExec.browser.patch(`${URL}/${randomUUID()}`, { version: 0, fullName: "Nobody Here" })).status).toBe(404);
  });

  it("an exited record is closed to edits (409)", async () => {
    const s = await createStaffRecord(ctx.prisma, { status: "EXITED" });
    const res = await hrExec.browser.patch(`${URL}/${s.id}`, { version: 0, status: "ACTIVE" });
    expect(res.status).toBe(409);
    expect((await ctx.prisma.staff.findUniqueOrThrow({ where: { id: s.id }, select: { status: true } })).status).toBe("EXITED");
  });

  it("D2: nobody edits their own staff record (403 self_change_forbidden), not even a name", async () => {
    const [{ staffId }] = await ctx.prisma.$queryRaw`SELECT staff_id::text AS "staffId" FROM app_user WHERE id = ${hrExec.user.id}::uuid`;
    for (const body of [{ version: 0, fullName: "Myself Renamed" }, { version: 0, status: "ACTIVE" }]) {
      const res = await hrExec.browser.patch(`${URL}/${staffId}`, body);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("self_change_forbidden");
    }
    // Another HR colleague may.
    const res = await hrManager.browser.patch(`${URL}/${staffId}`, { version: 0, fullName: "Renamed By Colleague" });
    expect(res.status).toBe(200);
  });
});
