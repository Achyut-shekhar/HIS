// Price reads (spec section 4.2): a service's prices in every list, classified
// on the app's today, with the changes waiting for approval; a list's prices
// in force on a date; and who may read them. Every row comes from a change
// proposed and approved through the real routes (approvedTariffs).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import {
  approvedTariffs,
  billingActors,
  Browser,
  cashPriceListId,
  createClock,
  createDoctor,
  createPriceList,
  createService,
  createTestContext,
  createUnit,
  loginAs,
} from "#test/helpers.js";

const URL = "/api/v1/billing";

let ctx;
let actors;
let reader;
let today;
let cashId;
beforeAll(async () => {
  ctx = await createTestContext();
  actors = await billingActors(ctx);
  reader = await loginAs(ctx, { roles: ["cashier"] });
  today = hospitalDate(ctx.clock.now());
  cashId = await cashPriceListId(ctx.prisma);
});
afterAll(() => ctx.close());

const DAY = 86_400_000;

describe("GET /billing/services/:id/tariffs", () => {
  it("shows every list, with current, future and past rows classified on the app's today, each naming its approval request", async () => {
    const doctor = await createDoctor(ctx.prisma);
    const panel = await createPriceList(ctx.prisma);
    const s = await createService(ctx.prisma, { doctorPricing: true });
    const d10 = addDays(today, 10);
    const d20 = addDays(today, 20);
    const first = await approvedTariffs(ctx, [
      { priceListCode: "CASH", serviceCode: s.code, amountPaise: 50_000 },
      { priceListCode: "CASH", serviceCode: s.code, doctorEmployeeNo: doctor.employeeNo, amountPaise: 90_000 },
    ]);
    const second = await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: s.code, amountPaise: 60_000 }], { effectiveFrom: d10 });
    // A price scheduled for d20, then replaced on its own date before it starts: the first is cancelled.
    const scheduled = await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: s.code, amountPaise: 70_000 }], { effectiveFrom: d20 });
    const replaced = await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: s.code, amountPaise: 75_000 }], { effectiveFrom: d20 });
    const pending = await actors.executive.browser.post(
      `${URL}/tariff-changes`,
      { effectiveFrom: addDays(today, 30), reason: "REVISION", lines: [{ priceListCode: panel.code, serviceCode: s.code, action: "SET", amountPaise: 40_000 }] },
      { "Idempotency-Key": randomUUID() },
    );
    expect(pending.status, JSON.stringify(pending.body)).toBe(201);

    try {
      const res = await reader.browser.get(`${URL}/services/${s.id}/tariffs`);
      expect(res.status).toBe(200);
      const body = res.body;
      expect(body.today).toBe(today);
      expect(body.service).toEqual({ id: s.id, code: s.code, name: s.name, doctorPricing: true });
      const listIds = body.lists.map((l) => l.priceList.id);
      expect(listIds[0]).toBe(cashId);
      expect(listIds).toContain(panel.id);
      expect(body.lists.find((l) => l.priceList.id === panel.id)).toEqual({
        priceList: { id: panel.id, code: panel.code, name: panel.name, payerType: "CORPORATE", fallbackToCash: false, active: true },
        current: [],
        future: [],
        past: [],
      });

      const cash = body.lists[0];
      const doc = { id: doctor.staffId, employeeNo: doctor.employeeNo, fullName: expect.any(String) };
      expect(cash.current).toEqual([
        { id: expect.any(String), doctor: null, amountPaise: 50_000, validFrom: today, validTo: d10, state: "CURRENT", approvalRequestId: first.approvalRequestId },
        { id: expect.any(String), doctor: doc, amountPaise: 90_000, validFrom: today, validTo: null, state: "CURRENT", approvalRequestId: first.approvalRequestId },
      ]);
      expect(cash.future).toEqual([
        { id: expect.any(String), doctor: null, amountPaise: 60_000, validFrom: d10, validTo: d20, state: "FUTURE", approvalRequestId: second.approvalRequestId },
        { id: expect.any(String), doctor: null, amountPaise: 75_000, validFrom: d20, validTo: null, state: "FUTURE", approvalRequestId: replaced.approvalRequestId },
      ]);
      expect(cash.past).toEqual([
        { id: expect.any(String), doctor: null, amountPaise: 70_000, validFrom: d20, validTo: d20, state: "CANCELLED", approvalRequestId: scheduled.approvalRequestId },
      ]);
      expect(body.pending).toEqual([
        {
          approvalRequestId: pending.body.approvalRequest.id,
          line: 1,
          priceListId: panel.id,
          doctor: null,
          action: "SET",
          amountPaise: 40_000,
          effectiveFrom: addDays(today, 30),
          blockedBy: null,
        },
      ]);

      // Eleven days on (an app whose clock is ahead; the database's stays real):
      // the first generic row has ended; the d10 row is current.
      const ahead = await createTestContext({ clock: createClock(Date.now() + 11 * DAY) });
      let later;
      try {
        const laterReader = await loginAs(ahead, { roles: ["cashier"] });
        const res11 = await laterReader.browser.get(`${URL}/services/${s.id}/tariffs`);
        expect(res11.body.today).toBe(addDays(today, 11));
        later = res11.body.lists[0];
      } finally {
        await ahead.close();
      }
      expect(later.current.map((r) => [r.amountPaise, r.state])).toEqual([
        [60_000, "CURRENT"],
        [90_000, "CURRENT"],
      ]);
      // Past: newest first (by start date): the cancelled d20 row, then the ended one.
      expect(later.past.map((r) => [r.amountPaise, r.state])).toEqual([
        [70_000, "CANCELLED"],
        [50_000, "ENDED"],
      ]);
    } finally {
      await actors.executive.browser.post(`/api/v1/approvals/${pending.body.approvalRequest.id}/withdraw`, {});
    }
  });

  it("a waiting change whose date has passed stays listed, marked effective_date_passed as the inbox marks it", async () => {
    const s = await createService(ctx.prisma);
    const tomorrow = addDays(today, 1);
    const pending = await actors.executive.browser.post(
      `${URL}/tariff-changes`,
      { effectiveFrom: tomorrow, reason: "REVISION", lines: [{ priceListCode: "CASH", serviceCode: s.code, action: "SET", amountPaise: 30_000 }] },
      { "Idempotency-Key": randomUUID() },
    );
    expect(pending.status, JSON.stringify(pending.body)).toBe(201);
    const id = pending.body.approvalRequest.id;
    const entry = { approvalRequestId: id, line: 1, priceListId: cashId, doctor: null, action: "SET", amountPaise: 30_000, effectiveFrom: tomorrow };
    try {
      // Today and on its own date it can still be approved.
      expect((await reader.browser.get(`${URL}/services/${s.id}/tariffs`)).body.pending).toEqual([{ ...entry, blockedBy: null }]);
      // Two days on (an app whose clock is ahead), its date has passed: still waiting, and marked, here and in the head's inbox.
      const ahead = await createTestContext({ clock: createClock(Date.now() + 2 * DAY) });
      try {
        const laterReader = await loginAs(ahead, { roles: ["cashier"] });
        const res = await laterReader.browser.get(`${URL}/services/${s.id}/tariffs`);
        expect(res.status).toBe(200);
        expect(res.body.today).toBe(addDays(today, 2));
        expect(res.body.pending).toEqual([{ ...entry, blockedBy: "effective_date_passed" }]);
        const laterHead = await loginAs(ahead, { roles: ["billing_head"] });
        const inbox = await laterHead.browser.get("/api/v1/approvals/inbox");
        expect(inbox.body.data.find((r) => r.id === id)).toMatchObject({ status: "PENDING", blockedBy: "effective_date_passed" });
      } finally {
        await ahead.close();
      }
    } finally {
      await actors.executive.browser.post(`/api/v1/approvals/${id}/withdraw`, {});
    }
  });

  it("404 for an unknown service; 422 for a malformed id", async () => {
    expect((await reader.browser.get(`${URL}/services/${randomUUID()}/tariffs`)).status).toBe(404);
    expect((await reader.browser.get(`${URL}/services/x/tariffs`)).status).toBe(422);
  });
});

describe("GET /billing/price-lists/:id/tariffs", () => {
  it("lists the rows in force on a date (today by default), by service code, generic before a doctor's", async () => {
    const doctor = await createDoctor(ctx.prisma);
    const panel = await createPriceList(ctx.prisma);
    const tag = `T-${randomUUID().slice(0, 4).toUpperCase()}`;
    const b = await createService(ctx.prisma, { code: `${tag}-B`, doctorPricing: true });
    const a = await createService(ctx.prisma, { code: `${tag}-A` });
    await approvedTariffs(ctx, [
      { priceListCode: panel.code, serviceCode: b.code, doctorEmployeeNo: doctor.employeeNo, amountPaise: 2_000 },
      { priceListCode: panel.code, serviceCode: b.code, amountPaise: 1_000 },
      { priceListCode: panel.code, serviceCode: a.code, amountPaise: 3_000 },
    ]);
    await approvedTariffs(ctx, [{ priceListCode: panel.code, serviceCode: a.code, amountPaise: 3_500 }], { effectiveFrom: addDays(today, 5) });

    const res = await reader.browser.get(`${URL}/price-lists/${panel.id}/tariffs`);
    expect(res.status).toBe(200);
    expect(res.body.on).toBe(today);
    expect(res.body.priceList).toMatchObject({ id: panel.id, code: panel.code });
    expect(res.body.data).toEqual([
      { service: { id: a.id, code: a.code, name: a.name }, doctor: null, amountPaise: 3_000, validFrom: today },
      { service: { id: b.id, code: b.code, name: b.name }, doctor: null, amountPaise: 1_000, validFrom: today },
      { service: { id: b.id, code: b.code, name: b.name }, doctor: { id: doctor.staffId, employeeNo: doctor.employeeNo, fullName: expect.any(String) }, amountPaise: 2_000, validFrom: today },
    ]);

    const ahead = await reader.browser.get(`${URL}/price-lists/${panel.id}/tariffs?on=${addDays(today, 5)}`);
    expect(ahead.body.on).toBe(addDays(today, 5));
    expect(ahead.body.data.find((r) => r.service.id === a.id)).toMatchObject({ amountPaise: 3_500, validFrom: addDays(today, 5) });
    expect((await reader.browser.get(`${URL}/price-lists/${panel.id}/tariffs?on=${addDays(today, -1)}`)).body.data).toEqual([]);
  });

  it("404 for an unknown list; 422 for a malformed id, a bad date or an unknown parameter", async () => {
    expect((await reader.browser.get(`${URL}/price-lists/${randomUUID()}/tariffs`)).status).toBe(404);
    for (const path of [`${URL}/price-lists/x/tariffs`, `${URL}/price-lists/${cashId}/tariffs?on=2027-02-30`, `${URL}/price-lists/${cashId}/tariffs?at=1`]) {
      expect((await reader.browser.get(path)).status, path).toBe(422);
    }
  });
});

describe("who may read prices", () => {
  it("billing roles and cashiers hospital-wide: 200; IT, front office and a unit-scoped grant: 403; no session: 401", async () => {
    const s = await createService(ctx.prisma);
    const unit = await createUnit(ctx.prisma);
    const routes = [`${URL}/services/${s.id}/tariffs`, `${URL}/price-lists/${cashId}/tariffs`];
    for (const who of [actors.executive, actors.head, reader]) {
      for (const route of routes) expect((await who.browser.get(route)).status, route).toBe(200);
    }
    for (const opts of [{ roles: ["it_admin"] }, { roles: ["front_office"] }, { roles: ["billing_head"], unitId: unit.id }]) {
      const who = await loginAs(ctx, opts);
      for (const route of routes) expect((await who.browser.get(route)).status, `${opts.roles[0]} ${route}`).toBe(403);
    }
    expect((await new Browser(ctx.app).get(routes[0])).status).toBe(401);
  });
});
