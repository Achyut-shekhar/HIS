// requirePermission, including the hospital-wide option patient routes use.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, createUnit, loginAs } from "#test/helpers.js";
import { HttpProblem } from "../http/problem.js";
import { buildPermissions, requirePermission } from "./permissions.js";

const UNIT = "0b7e1c2d-3f4a-4b5c-8d6e-7f8091a2b3c4";
const grant = (unitId, permissions) => ({ unitId, role: { permissions: permissions.map((permission) => ({ permission })) } });

/** Runs a guard against a principal; resolves to the scope it left, or rejects with its problem. */
function run(guard, grants) {
  const req = { auth: { permissions: buildPermissions(grants) } };
  const res = { locals: {} };
  return new Promise((resolve, reject) => {
    try {
      guard(req, res, () => resolve(res.locals.scope));
    } catch (err) {
      reject(err);
    }
  });
}

describe("requirePermission", () => {
  it("lets a unit-scoped grant through by default, leaving its scope", async () => {
    const scope = await run(requirePermission("platform.audit.read"), [grant(UNIT, ["platform.audit.read"])]);
    expect(scope).toEqual({ all: false, units: new Set([UNIT]) });
  });

  it("with hospitalWide refuses a grant held only for some units", async () => {
    const err = await run(requirePermission("platform.audit.read", { hospitalWide: true }), [grant(UNIT, ["platform.audit.read"])]).catch((e) => e);
    expect(err).toBeInstanceOf(HttpProblem);
    expect(err).toMatchObject({ status: 403, code: "forbidden" });
  });

  it("with hospitalWide accepts a hospital-wide grant, alone or next to unit grants", async () => {
    const guard = requirePermission("platform.audit.read", { hospitalWide: true });
    expect(await run(guard, [grant(null, ["platform.audit.read"])])).toMatchObject({ all: true });
    expect(await run(guard, [grant(UNIT, ["platform.audit.read"]), grant(null, ["platform.audit.read"])])).toMatchObject({ all: true });
  });

  it("refuses without the permission, and without a principal", async () => {
    await expect(run(requirePermission("platform.audit.read", { hospitalWide: true }), [grant(null, ["hr.staff.read"])])).rejects.toMatchObject({ status: 403 });
    const guard = requirePermission("platform.audit.read");
    expect(() => guard({}, { locals: {} }, () => {})).toThrow(HttpProblem);
    expect(() => guard({ auth: {} }, { locals: {} }, () => {})).toThrow(HttpProblem);
  });

  it.each([
    ["a misspelt option", { hospitalwide: true }],
    ["a string for true", { hospitalWide: "true" }],
    ["1 for true", { hospitalWide: 1 }],
    ["null options", null],
    ["an array", [true]],
  ])("throws when the router is built with %s", (_, options) => {
    expect(() => requirePermission("platform.audit.read", options)).toThrow(TypeError);
  });

  it("still throws on an unknown permission code", () => {
    expect(() => requirePermission("platform.audit.reed", { hospitalWide: true })).toThrow(/Unknown permission code/);
  });
});

describe("hospital-wide routes over HTTP", () => {
  let ctx;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(() => ctx.close());

  it("a grant for one unit gets 403 on a hospital-wide route but 200 on a unit-scoped one", async () => {
    const unit = await createUnit(ctx.prisma);
    const { browser } = await loginAs(ctx, { roles: ["it_admin"], unitId: unit.id });
    const res = await browser.get("/api/v1/probe/hospital-wide");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("forbidden");
    expect((await browser.get("/api/v1/probe/audit")).status).toBe(200);
  });

  it("a hospital-wide grant gets 200", async () => {
    const { browser } = await loginAs(ctx, { roles: ["it_admin"] });
    const res = await browser.get("/api/v1/probe/hospital-wide");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, all: true });
  });

  it("no grant at all gets 403", async () => {
    const { browser } = await loginAs(ctx, { roles: ["hr_executive"] });
    expect((await browser.get("/api/v1/probe/hospital-wide")).status).toBe(403);
  });
});

describe("buildPermissions: unit-kind restricted permissions (F5 of slice 23)", () => {
  const withKind = (unitId, kind, permissions) => ({ ...grant(unitId, permissions), unit: kind === undefined ? undefined : { kind } });
  const BOARD = "inpatient.icu.board.read";
  const OTHER = "inpatient.device.record";

  it("drops the ICU board on a ward unit, keeps it on an ICU unit", () => {
    expect(buildPermissions([withKind(UNIT, "WARD", [BOARD])]).has(BOARD)).toBe(false);
    expect(buildPermissions([withKind(UNIT, "ICU", [BOARD])]).get(BOARD)).toEqual({ all: false, units: new Set([UNIT]) });
  });
  it("drops it when the unit kind is unknown (a grant built by hand)", () => {
    expect(buildPermissions([grant(UNIT, [BOARD])]).has(BOARD)).toBe(false);
    expect(buildPermissions([withKind(UNIT, null, [BOARD])]).has(BOARD)).toBe(false);
  });
  it("keeps a hospital-wide grant whatever the kind information", () => {
    expect(buildPermissions([grant(null, [BOARD])]).get(BOARD)).toEqual({ all: true, units: new Set() });
  });
  it("keeps other permissions on a ward, and only the ICU unit of a mixed ward and ICU nurse", () => {
    expect(buildPermissions([withKind(UNIT, "WARD", [OTHER, BOARD])]).get(OTHER)).toEqual({ all: false, units: new Set([UNIT]) });
    const ICU = "5a1f2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b";
    const map = buildPermissions([withKind(UNIT, "WARD", [OTHER, BOARD]), withKind(ICU, "ICU", [OTHER, BOARD])]);
    expect(map.get(BOARD)).toEqual({ all: false, units: new Set([ICU]) });
    expect(map.get(OTHER)).toEqual({ all: false, units: new Set([UNIT, ICU]) });
  });
});
