// GET /hr/designations and GET /hr/departments (spec section 4, HR): every
// designation with the roles it suggests (D11), the active departments, and
// who may read them (hr.staff.read, hospital-wide); plus POST /hr/departments
// under hr.department.manage hospital-wide (IT administrators only).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SEED_DESIGNATION_ROLES } from "#platform/seed/platform-seed.js";
import { asSystem, Browser, createTestContext, createUnit, loginAs } from "#test/helpers.js";

const URL = "/api/v1/hr";

let ctx;
let hr;
beforeAll(async () => {
  ctx = await createTestContext();
  hr = await loginAs(ctx, { roles: ["hr_executive"] });
});
afterAll(async () => {
  await ctx.close();
});

describe("GET /hr/designations", () => {
  it("lists every designation with the roles the seed suggests for it", async () => {
    const res = await hr.browser.get(`${URL}/designations`);
    expect(res.status).toBe(200);
    const byCode = new Map(res.body.data.map((d) => [d.code, d]));
    for (const { designation, role } of SEED_DESIGNATION_ROLES) {
      expect(byCode.get(designation)?.suggestedRoles.map((r) => r.code), designation).toContain(role);
    }
    expect(byCode.get("IT_ADMIN")).toEqual({
      id: expect.any(String),
      code: "IT_ADMIN",
      name: "IT Administrator",
      active: true,
      suggestedRoles: [{ id: expect.any(String), code: "it_admin", name: "IT administrator" }],
    });
  });

  it("lists a retired designation too, marked, with no suggestion when none is mapped", async () => {
    const code = `RET_${randomUUID().slice(0, 6).toUpperCase()}`;
    await asSystem(ctx.prisma, (tx) => tx.designation.create({ data: { code, name: `Retired ${code}`, active: false } }));
    const res = await hr.browser.get(`${URL}/designations`);
    expect(res.body.data.find((d) => d.code === code)).toMatchObject({ active: false, suggestedRoles: [] });
  });
});

describe("GET /hr/departments", () => {
  it("lists active departments only, by name: { id, code, name }", async () => {
    const code = `RD${randomUUID().slice(0, 6).toUpperCase()}`;
    await asSystem(ctx.prisma, (tx) => tx.department.create({ data: { code, name: `Retired ${code}`, active: false } }));
    const res = await hr.browser.get(`${URL}/departments`);
    expect(res.status).toBe(200);
    expect(res.body.data.some((d) => d.code === code)).toBe(false);
    expect(res.body.data.find((d) => d.code === "HR")).toEqual({ id: expect.any(String), code: "HR", name: "Human Resources" });
    expect(Object.keys(res.body.data[0]).sort()).toEqual(["code", "id", "name"]);
  });
});

describe("who may read them", () => {
  it("HR and IT may; a cashier may not; a unit-scoped grant is not enough", async () => {
    const itAdmin = await loginAs(ctx, { roles: ["it_admin"] });
    expect((await itAdmin.browser.get(`${URL}/designations`)).status).toBe(200);
    expect((await itAdmin.browser.get(`${URL}/departments`)).status).toBe(200);
    const cashier = await loginAs(ctx, { roles: ["cashier"] });
    for (const path of ["/designations", "/departments", "/staff"]) {
      const res = await cashier.browser.get(`${URL}${path}`);
      expect(res.status, path).toBe(403);
      expect(res.body.code).toBe("forbidden");
    }
    const unit = await createUnit(ctx.prisma);
    const scoped = await loginAs(ctx, { roles: ["hr_executive"], unitId: unit.id });
    expect((await scoped.browser.get(`${URL}/designations`)).status).toBe(403);
  });

  it("needs a session", async () => {
    const res = await new Browser(ctx.app).get(`${URL}/designations`);
    expect(res.status).toBe(401);
  });
});

describe("POST /hr/departments", () => {
  const uniq = () => randomUUID().slice(0, 8).toUpperCase();
  const post = (user, body, key = randomUUID()) =>
    user.browser.post(`${URL}/departments`, body, key ? { "Idempotency-Key": key } : {});

  it("IT admin creates an active department, normalizes code and spaces, and replays idempotently", async () => {
    const itAdmin = await loginAs(ctx, { roles: ["it_admin"] });
    const suffix = uniq();
    const key = randomUUID();
    const body = { code: `dept_${suffix.toLowerCase()}`, name: `  Test   Dept ${suffix}  ` };

    const res = await post(itAdmin, body, key);
    expect(res.status).toBe(201);
    expect(res.headers["idempotent-replayed"]).toBeUndefined();
    expect(res.body.department).toEqual({
      id: expect.any(String),
      code: `DEPT_${suffix}`,
      name: `Test Dept ${suffix}`,
    });

    const replay = await post(itAdmin, body, key);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.department).toEqual(res.body.department);

    const list = await itAdmin.browser.get(`${URL}/departments`);
    expect(list.status).toBe(200);
    expect(list.body.data).toContainEqual(res.body.department);
  });

  it("rejects duplicate code (active or retired) and duplicate active name (case-insensitive) with 409; allows reusing a retired name", async () => {
    const itAdmin = await loginAs(ctx, { roles: ["it_admin"] });
    const activeCode = `ACT_${uniq()}`;
    const retiredCode = `RET_${uniq()}`;
    const activeName = `Cardiology ${uniq()}`;
    const retiredName = `Old Wing ${uniq()}`;

    expect((await post(itAdmin, { code: activeCode, name: activeName })).status).toBe(201);
    await asSystem(ctx.prisma, (tx) => tx.department.create({ data: { code: retiredCode, name: retiredName, active: false } }));

    const dupActiveCode = await post(itAdmin, { code: activeCode.toLowerCase(), name: `Other ${uniq()}` });
    expect(dupActiveCode.status).toBe(409);
    expect(dupActiveCode.body.code).toBe("duplicate");
    expect(dupActiveCode.body.fields).toEqual(["code"]);

    const dupRetiredCode = await post(itAdmin, { code: retiredCode, name: `Other ${uniq()}` });
    expect(dupRetiredCode.status).toBe(409);
    expect(dupRetiredCode.body.code).toBe("duplicate");
    expect(dupRetiredCode.body.fields).toEqual(["code"]);

    const dupActiveName = await post(itAdmin, { code: `NEW_${uniq()}`, name: activeName.toUpperCase() });
    expect(dupActiveName.status).toBe(409);
    expect(dupActiveName.body.code).toBe("duplicate");
    expect(dupActiveName.body.fields).toEqual(["name"]);

    const reuseRetiredName = await post(itAdmin, { code: `NEW_${uniq()}`, name: retiredName });
    expect(reuseRetiredName.status).toBe(201);
  });

  it("validates input and requires Idempotency-Key", async () => {
    const itAdmin = await loginAs(ctx, { roles: ["it_admin"] });
    expect((await itAdmin.browser.post(`${URL}/departments`, { code: `V_${uniq()}`, name: "Valid Name" })).status).toBe(400);

    const badCode = await post(itAdmin, { code: "-bad", name: "Valid Name" });
    expect(badCode.status).toBe(422);
    expect(badCode.body.code).toBe("validation_failed");

    const badName = await post(itAdmin, { code: `V_${uniq()}`, name: "A" });
    expect(badName.status).toBe(422);
    expect(badName.body.code).toBe("validation_failed");
  });

  it("refuses HR, cashier, unit-scoped grants, and unauthenticated callers", async () => {
    const body = { code: `SEC_${uniq()}`, name: `Security ${uniq()}` };
    for (const role of ["hr_manager", "hr_executive", "cashier"]) {
      const user = await loginAs(ctx, { roles: [role] });
      const res = await post(user, body);
      expect(res.status, role).toBe(403);
      expect(res.body.code).toBe("forbidden");
    }

    const unit = await createUnit(ctx.prisma);
    const scoped = await loginAs(ctx, { permissions: ["hr.department.manage"], unitId: unit.id });
    expect((await post(scoped, body)).status).toBe(403);

    const anonBrowser = new Browser(ctx.app);
    await anonBrowser.get("/api/v1/auth/csrf");
    const anon = await anonBrowser.post(`${URL}/departments`, body, { "Idempotency-Key": randomUUID() });
    expect(anon.status).toBe(401);
  });
});
