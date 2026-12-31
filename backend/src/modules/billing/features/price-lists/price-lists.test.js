// GET /billing/price-lists (spec section 4.1): every list, CASH first, then by
// code, deactivated panels marked; and who may read it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approvedCatalogueFixture, asSystem, Browser, cashPriceListId, createPriceList, createTestContext, createUnit, loginAs, ownerClient } from "#test/helpers.js";

const URL = "/api/v1/billing/price-lists";

let ctx;
let owner;
beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
});
afterAll(async () => {
  await owner.end();
  await ctx.close();
});

describe("GET /billing/price-lists", () => {
  it("lists every price list as PriceListSummary: CASH first, then by code, a deactivated panel marked", async () => {
    const reader = await loginAs(ctx, { roles: ["cashier"] });
    const a = await createPriceList(ctx.prisma, { payerType: "TPA", fallbackToCash: true });
    const b = await createPriceList(ctx.prisma);
    await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_DEACTIVATE", code: b.code, priceListId: b.id, basisVersion: 0 }]);
    await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE price_list SET active = false, version = version + 1 WHERE id = ${b.id}::uuid`);

    const res = await reader.browser.get(URL);
    expect(res.status).toBe(200);
    const { data } = res.body;
    expect(data[0]).toEqual({ id: await cashPriceListId(ctx.prisma), code: "CASH", name: "Cash (self-pay)", payerType: "CASH", fallbackToCash: false, active: true });
    const rest = data.slice(1).map((p) => p.code);
    expect(rest).toEqual([...rest].sort());
    expect(data.find((p) => p.id === a.id)).toEqual({ id: a.id, code: a.code, name: a.name, payerType: "TPA", fallbackToCash: true, active: true });
    expect(data.find((p) => p.id === b.id)).toMatchObject({ code: b.code, active: false });
  });
});

describe("who may read prices", () => {
  it("billing roles and cashiers, hospital-wide only; never IT, front office or a unit-scoped grant; 401 without a session", async () => {
    const unit = await createUnit(ctx.prisma);
    for (const roles of [["cashier"], ["billing_executive"], ["billing_head"]]) {
      const who = await loginAs(ctx, { roles });
      expect((await who.browser.get(URL)).status, roles[0]).toBe(200);
    }
    for (const roles of [["it_admin"], ["front_office"]]) {
      const who = await loginAs(ctx, { roles });
      const res = await who.browser.get(URL);
      expect(res.status, roles[0]).toBe(403);
      expect(res.body.code).toBe("forbidden");
    }
    const unitCashier = await loginAs(ctx, { roles: ["cashier"], unitId: unit.id });
    const res = await unitCashier.browser.get(URL);
    expect(res.status).toBe(403);
    expect(res.body.title).toBe("You hold this permission only for some units; this needs it hospital-wide");
    expect((await new Browser(ctx.app).get(URL)).status).toBe(401);
  });
});
