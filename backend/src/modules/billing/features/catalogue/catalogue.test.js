// The catalogue's read routes (spec section 4.1): searching services by code
// or name, a page at a time, with today's generic cash price; one service;
// active departments; and who may read them.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import {
  approvedCatalogueFixture,
  approvedTariffs,
  asSystem,
  Browser,
  createDepartment,
  createDoctor,
  createService,
  createTestContext,
  createUnit,
  loginAs,
  ownerClient,
} from "#test/helpers.js";
import { escapeLike } from "./catalogue.repo.js";

const URL = "/api/v1/billing";
const UNITS_ONLY = "You hold this permission only for some units; this needs it hospital-wide";

let ctx;
let owner;
let reader;
let today;
beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  reader = await loginAs(ctx, { roles: ["cashier"] });
  today = hospitalDate(ctx.clock.now());
});
afterAll(async () => {
  await owner.end();
  await ctx.close();
});

const search = (query) => reader.browser.get(`${URL}/services?${new URLSearchParams(query)}`);
/** A random tag of 6 upper-case letters, so a test's services match only its own searches. */
const tag = () =>
  Array.from(randomUUID().replaceAll("-", "").slice(0, 6), (c) => String.fromCharCode(65 + (parseInt(c, 16) % 26))).join("");

/** `n` services coded `${prefix}-001`.., named `${name} 001`.., behind one approved catalogue change (two round trips). */
async function bulkServices(prefix, n, { name = "Bulk", category = "PROCEDURE" } = {}) {
  const rows = Array.from({ length: n }, (_, i) => ({
    code: `${prefix}-${String(i + 1).padStart(3, "0")}`,
    name: `${name} ${String(i + 1).padStart(3, "0")}`,
    category,
    departmentId: null,
    doctorPricing: false,
  }));
  await approvedCatalogueFixture(owner, rows.map((r) => ({ op: "SERVICE_CREATE", ...r })));
  await asSystem(ctx.prisma, (tx) => tx.billableService.createMany({ data: rows }));
  return rows;
}

describe("GET /billing/services", () => {
  it("matches a code prefix whatever the typed case, or a name containing the text; each with its ServiceSummary", async () => {
    const t = tag();
    const dept = await createDepartment(ctx.prisma);
    const byCode = await createService(ctx.prisma, { code: `${t}-CBC`, name: "Complete blood count", departmentId: dept.id, doctorPricing: true });
    const byName = await createService(ctx.prisma, { name: `Ultrasound ${t} abdomen`, category: "PROCEDURE" });

    const code = await search({ q: `${t.toLowerCase()}-c` });
    expect(code.status).toBe(200);
    expect(code.body).toEqual({
      data: [
        {
          id: byCode.id,
          code: `${t}-CBC`,
          name: "Complete blood count",
          category: "INVESTIGATION",
          department: { id: dept.id, code: dept.code, name: `Retire ${dept.code}` },
          doctorPricing: true,
          active: true,
          cashTodayPaise: null,
        },
      ],
      nextCursor: null,
    });
    const name = await search({ q: `${t.toLowerCase()} ABD` });
    expect(name.body.data.map((s) => s.id)).toEqual([byName.id]);
    expect(name.body.data[0]).toMatchObject({ category: "PROCEDURE", department: null, doctorPricing: false });
    // Both match the bare tag: by code, then by name, ordered by code.
    const both = await search({ q: t });
    expect(both.body.data.map((s) => s.id).sort()).toEqual([byCode.id, byName.id].sort());
    const codes = both.body.data.map((s) => s.code);
    expect(codes).toEqual([...codes].sort());
  });

  it("matches %, _ and \\ only as themselves, never as wildcards", async () => {
    const t = tag();
    const literal = await createService(ctx.prisma, { name: `Pack ${t} 100% off_peak a\\b` });
    const other = await createService(ctx.prisma, { name: `Pack ${t} 1000 offXpeak ab` });
    // Each would also match the other name if %, _ or \ were special.
    for (const q of [`${t} 100%`, "100% off_peak", "off_peak a\\b"]) {
      const res = await search({ q });
      expect(res.status, q).toBe(200);
      expect(res.body.data.map((s) => s.id), q).toEqual([literal.id]);
    }
    expect((await search({ q: `${t} 1000` })).body.data.map((s) => s.id)).toEqual([other.id]);
    expect(escapeLike("a%b_c\\d")).toBe("a\\%b\\_c\\\\d");
  });

  it("filters by category; lists deactivated services too, marked", async () => {
    const t = tag();
    const lab = await createService(ctx.prisma, { name: `Filter ${t} one`, category: "INVESTIGATION" });
    const room = await createService(ctx.prisma, { name: `Filter ${t} two`, category: "ACCOMMODATION" });
    await approvedCatalogueFixture(owner, [{ op: "SERVICE_DEACTIVATE", code: room.code, serviceId: room.id, basisVersion: 0 }]);
    await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE billable_service SET active = false, version = version + 1 WHERE id = ${room.id}::uuid`);

    expect((await search({ q: `Filter ${t}`, category: "INVESTIGATION" })).body.data.map((s) => s.id)).toEqual([lab.id]);
    const rooms = await search({ q: `Filter ${t}`, category: "ACCOMMODATION" });
    expect(rooms.body.data).toEqual([expect.objectContaining({ id: room.id, active: false })]);
  });

  it("pages 50 at a time by code; the cursor carries on exactly where the page ended", async () => {
    const t = tag();
    const rows = await bulkServices(t, 53);
    const first = await search({ q: t });
    expect(first.status).toBe(200);
    expect(first.body.data).toHaveLength(50);
    expect(first.body.data.map((s) => s.code)).toEqual(rows.slice(0, 50).map((r) => r.code));
    expect(first.body.nextCursor).toBe(rows[49].code);
    const second = await search({ q: t, cursor: first.body.nextCursor });
    expect(second.body.data.map((s) => s.code)).toEqual(rows.slice(50).map((r) => r.code));
    expect(second.body.nextCursor).toBeNull();
  });

  it("cashTodayPaise is the generic CASH price in force today: not a doctor's price, not a future one", async () => {
    const t = tag();
    const doctor = await createDoctor(ctx.prisma);
    const priced = await createService(ctx.prisma, { code: `${t}-A`, doctorPricing: true });
    const future = await createService(ctx.prisma, { code: `${t}-B` });
    const doctorOnly = await createService(ctx.prisma, { code: `${t}-C`, doctorPricing: true });
    await approvedTariffs(ctx, [
      { priceListCode: "CASH", serviceCode: priced.code, amountPaise: 125_050 },
      { priceListCode: "CASH", serviceCode: priced.code, doctorEmployeeNo: doctor.employeeNo, amountPaise: 300_000 },
      { priceListCode: "CASH", serviceCode: doctorOnly.code, doctorEmployeeNo: doctor.employeeNo, amountPaise: 300_000 },
    ]);
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: future.code, amountPaise: 9_900 }], { effectiveFrom: addDays(today, 3) });

    const res = await search({ q: t });
    expect(res.body.data.map((s) => [s.code, s.cashTodayPaise])).toEqual([
      [priced.code, 125_050],
      [future.code, null],
      [doctorOnly.code, null],
    ]);
  });

  it("refuses a 1-character search, hidden characters, an unknown category, a cursor it did not make, and unknown parameters: 422", async () => {
    for (const query of [{ q: "a" }, { q: `ab${String.fromCharCode(0x202e)}` }, { category: "FOOD" }, { cursor: "not a code" }, { cursor: "lower-case" }, { page: "2" }]) {
      const res = await search(query);
      expect(res.status, JSON.stringify(query)).toBe(422);
      expect(res.body.code).toBe("validation_failed");
    }
  });
});

describe("GET /billing/services/:id", () => {
  it("returns the ServiceSummary (no price); 404 for an unknown id; 422 for a malformed one", async () => {
    const s = await createService(ctx.prisma, { category: "CONSULTATION", doctorPricing: true });
    const res = await reader.browser.get(`${URL}/services/${s.id.toUpperCase()}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ service: { id: s.id, code: s.code, name: s.name, category: "CONSULTATION", department: null, doctorPricing: true, active: true } });
    expect((await reader.browser.get(`${URL}/services/${randomUUID()}`)).status).toBe(404);
    expect((await reader.browser.get(`${URL}/services/not-a-uuid`)).status).toBe(422);
  });
});

describe("GET /billing/departments", () => {
  it("lists active departments by name, never a retired one", async () => {
    const t = tag();
    const named = (name) => asSystem(ctx.prisma, (tx) => tx.department.create({ data: { code: `D${randomUUID().slice(0, 8)}`, name }, select: { id: true, code: true } }));
    const beta = await named(`Beta ${t}`);
    const alpha = await named(`Alpha ${t}`);
    const retired = await createDepartment(ctx.prisma);
    await asSystem(ctx.prisma, (tx) => tx.department.update({ where: { id: retired.id }, data: { active: false } }));
    const res = await reader.browser.get(`${URL}/departments`);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((d) => d.id);
    expect(res.body.data).toContainEqual({ id: alpha.id, code: alpha.code, name: `Alpha ${t}` });
    expect(ids.indexOf(alpha.id)).toBeLessThan(ids.indexOf(beta.id));
    expect(ids).not.toContain(retired.id);
  });
});

describe("who may read the catalogue", () => {
  it("billing roles and cashiers hospital-wide: 200; IT, front office and a unit-scoped grant: 403", async () => {
    const s = await createService(ctx.prisma);
    const unit = await createUnit(ctx.prisma);
    const routes = [`${URL}/services?q=ab`, `${URL}/services/${s.id}`, `${URL}/departments`];
    for (const roles of [["billing_executive"], ["billing_head"]]) {
      const who = await loginAs(ctx, { roles });
      for (const route of routes) expect((await who.browser.get(route)).status, `${roles[0]} ${route}`).toBe(200);
    }
    for (const [label, opts] of [
      ["it_admin", { roles: ["it_admin"] }],
      ["front_office", { roles: ["front_office"] }],
      ["unit cashier", { roles: ["cashier"], unitId: unit.id }],
    ]) {
      const who = await loginAs(ctx, opts);
      for (const route of routes) {
        const res = await who.browser.get(route);
        expect(res.status, `${label} ${route}`).toBe(403);
        if (label === "unit cashier") expect(res.body.title).toBe(UNITS_ONLY);
      }
    }
    expect((await new Browser(ctx.app).get(routes[0])).status).toBe(401);
  });
});
