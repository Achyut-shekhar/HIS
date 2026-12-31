// Price resolution against the database (spec sections 3.5 and 8): rows in
// force on the asked date only (from valid_from, not on valid_to, never a
// cancelled row), several items in one call in order, CASH when no list is
// given, the panel fallback only when the panel says so, a doctor's own price
// before the generic one, NO_TARIFF (never an error) when nothing prices a
// service, and the caller's bugs thrown. Every price comes from a change
// proposed and approved through the real routes.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { resolvePrice, resolvePrices } from "#modules/billing/index.js";
import { approvedTariffs, asSystem, cashPriceListId, createDoctor, createPriceList, createService, createTestContext } from "#test/helpers.js";
import { MAX_PRICE_ITEMS } from "./pricing.service.js";

let ctx;
let today;
let cashId;

beforeAll(async () => {
  ctx = await createTestContext();
  today = hospitalDate(ctx.clock.now());
  cashId = await cashPriceListId(ctx.prisma);
});

afterAll(async () => {
  await ctx.close();
});

const set = (priceListCode, serviceCode, amountPaise, doctorEmployeeNo = null) => ({ priceListCode, serviceCode, doctorEmployeeNo, action: "SET", amountPaise });
const end = (priceListCode, serviceCode, doctorEmployeeNo = null) => ({ priceListCode, serviceCode, doctorEmployeeNo, action: "END" });
const tariffId = async (serviceId, priceListId, validFrom) => {
  const row = await ctx.prisma.tariff.findFirstOrThrow({ where: { serviceId, priceListId, validFrom: new Date(`${validFrom}T00:00:00Z`) }, select: { id: true } });
  return row.id;
};
const priced = (serviceId, doctorId, amountPaise, tariff, priceListId, basis) => ({ serviceId, doctorId, status: "PRICED", amountPaise, tariffId: tariff, priceListId, basis });
const noTariff = (serviceId, doctorId, reason) => ({ serviceId, doctorId, status: "NO_TARIFF", reason });

describe("which rows are in force", () => {
  it("a row is in force from valid_from and not on valid_to; a cancelled row never is", async () => {
    const s = await createService(ctx.prisma);
    const ends = addDays(today, 3);
    await approvedTariffs(ctx, [set("CASH", s.code, 10_000)]);
    await approvedTariffs(ctx, [end("CASH", s.code)], { effectiveFrom: ends });
    const id = await tariffId(s.id, cashId, today);
    const on = (day) => resolvePrice(ctx.prisma, { priceListId: null, on: day, serviceId: s.id });
    expect(await on(addDays(today, -1))).toEqual(noTariff(s.id, null, "NOT_IN_LIST"));
    expect(await on(today)).toEqual(priced(s.id, null, 10_000, id, cashId, "LIST"));
    expect(await on(addDays(ends, -1))).toEqual(priced(s.id, null, 10_000, id, cashId, "LIST"));
    expect(await on(ends)).toEqual(noTariff(s.id, null, "NOT_IN_LIST"));

    // Scheduled for d, then cancelled on its own date: [d, d) covers no day.
    const c = await createService(ctx.prisma);
    const d = addDays(today, 5);
    await approvedTariffs(ctx, [set("CASH", c.code, 20_000)], { effectiveFrom: d });
    expect((await resolvePrice(ctx.prisma, { priceListId: null, on: d, serviceId: c.id })).status).toBe("PRICED");
    await approvedTariffs(ctx, [end("CASH", c.code)], { effectiveFrom: d });
    for (const day of [addDays(d, -1), d, addDays(d, 1)]) {
      expect(await resolvePrice(ctx.prisma, { priceListId: null, on: day, serviceId: c.id })).toEqual(noTariff(c.id, null, "NOT_IN_LIST"));
    }
  });

  it("only the row in force on the asked date: a revision from d is used from d, the old price before it", async () => {
    const s = await createService(ctx.prisma);
    const d = addDays(today, 4);
    await approvedTariffs(ctx, [set("CASH", s.code, 10_000)]);
    await approvedTariffs(ctx, [set("CASH", s.code, 12_000)], { effectiveFrom: d });
    const [old, revised] = [await tariffId(s.id, cashId, today), await tariffId(s.id, cashId, d)];
    const [before] = await resolvePrices(ctx.prisma, { priceListId: cashId, on: addDays(d, -1), items: [{ serviceId: s.id }] });
    const [from, again] = await resolvePrices(ctx.prisma, { priceListId: cashId, on: d, items: [{ serviceId: s.id }, { serviceId: s.id }] });
    expect(before).toEqual(priced(s.id, null, 10_000, old, cashId, "LIST"));
    expect(from).toEqual(priced(s.id, null, 12_000, revised, cashId, "LIST"));
    expect(again).toEqual(from); // the same service twice is priced twice
  });
});

describe("several items, lists and doctors", () => {
  it("3 items resolve in one call, in their order; priceListId null is the CASH list", async () => {
    const [a, b, c] = await Promise.all([createService(ctx.prisma), createService(ctx.prisma), createService(ctx.prisma)]);
    await approvedTariffs(ctx, [set("CASH", a.code, 1_000), set("CASH", c.code, 0)]);
    const items = [{ serviceId: c.id }, { serviceId: b.id, doctorId: null }, { serviceId: a.id }];
    // b has no price: an answer for it, never an error that would block care.
    await expect(resolvePrices(ctx.prisma, { priceListId: null, on: today, items })).resolves.toHaveLength(3);
    const out = await resolvePrices(ctx.prisma, { priceListId: null, on: today, items });
    expect(out).toEqual([
      priced(c.id, null, 0, await tariffId(c.id, cashId, today), cashId, "LIST"), // zero is a price
      noTariff(b.id, null, "NOT_IN_LIST"),
      priced(a.id, null, 1_000, await tariffId(a.id, cashId, today), cashId, "LIST"),
    ]);
    expect(await resolvePrices(ctx.prisma, { priceListId: cashId, on: today, items })).toEqual(out);
  });

  it("a doctor's own price before the generic one; never for another doctor or for no doctor", async () => {
    const [doctor, other] = await Promise.all([createDoctor(ctx.prisma), createDoctor(ctx.prisma)]);
    const s = await createService(ctx.prisma, { doctorPricing: true });
    await approvedTariffs(ctx, [set("CASH", s.code, 50_000), set("CASH", s.code, 80_000, doctor.employeeNo)]);
    const rows = await ctx.prisma.tariff.findMany({ where: { serviceId: s.id }, select: { id: true, doctorId: true } });
    const generic = rows.find((r) => r.doctorId === null).id;
    const own = rows.find((r) => r.doctorId === doctor.staffId).id;
    const out = await resolvePrices(ctx.prisma, {
      priceListId: null,
      on: today,
      items: [{ serviceId: s.id, doctorId: doctor.staffId }, { serviceId: s.id, doctorId: other.staffId }, { serviceId: s.id }],
    });
    expect(out).toEqual([
      priced(s.id, doctor.staffId, 80_000, own, cashId, "LIST_DOCTOR"),
      priced(s.id, other.staffId, 50_000, generic, cashId, "LIST"),
      priced(s.id, null, 50_000, generic, cashId, "LIST"),
    ]);
  });

  it("a panel with fallback_to_cash gets cash prices where it has none; without it, NO_TARIFF; its own price always wins", async () => {
    const doctor = await createDoctor(ctx.prisma);
    const falling = await createPriceList(ctx.prisma, { payerType: "TPA", fallbackToCash: true });
    const strict = await createPriceList(ctx.prisma, { fallbackToCash: false });
    const [own, cashOnly, cashDoctor, none] = await Promise.all([
      createService(ctx.prisma),
      createService(ctx.prisma),
      createService(ctx.prisma, { doctorPricing: true }),
      createService(ctx.prisma),
    ]);
    await approvedTariffs(ctx, [
      set("CASH", own.code, 10_000),
      set(falling.code, own.code, 9_000),
      set(strict.code, own.code, 8_000),
      set("CASH", cashOnly.code, 7_000),
      set("CASH", cashDoctor.code, 6_000),
      set("CASH", cashDoctor.code, 6_500, doctor.employeeNo),
    ]);
    const ids = new Map((await ctx.prisma.tariff.findMany({ where: { serviceId: { in: [own.id, cashOnly.id, cashDoctor.id] } } })).map((t) => [`${t.serviceId}|${t.priceListId}|${t.doctorId}`, t.id]));
    const id = (s, list, doc = null) => ids.get(`${s.id}|${list}|${doc}`);
    const items = [{ serviceId: own.id }, { serviceId: cashOnly.id }, { serviceId: cashDoctor.id, doctorId: doctor.staffId }, { serviceId: cashDoctor.id }, { serviceId: none.id }];

    expect(await resolvePrices(ctx.prisma, { priceListId: falling.id, on: today, items })).toEqual([
      priced(own.id, null, 9_000, id(own, falling.id), falling.id, "LIST"),
      priced(cashOnly.id, null, 7_000, id(cashOnly, cashId), cashId, "CASH"),
      priced(cashDoctor.id, doctor.staffId, 6_500, id(cashDoctor, cashId, doctor.staffId), cashId, "CASH_DOCTOR"),
      priced(cashDoctor.id, null, 6_000, id(cashDoctor, cashId), cashId, "CASH"),
      noTariff(none.id, null, "NOT_IN_LIST_OR_CASH"),
    ]);
    expect(await resolvePrices(ctx.prisma, { priceListId: strict.id, on: today, items })).toEqual([
      priced(own.id, null, 8_000, id(own, strict.id), strict.id, "LIST"),
      noTariff(cashOnly.id, null, "NOT_IN_LIST"),
      noTariff(cashDoctor.id, doctor.staffId, "NOT_IN_LIST"),
      noTariff(cashDoctor.id, null, "NOT_IN_LIST"),
      noTariff(none.id, null, "NOT_IN_LIST"),
    ]);
  });

  it("runs inside the caller's transaction, and resolvePrice is the one-item form", async () => {
    const s = await createService(ctx.prisma);
    await approvedTariffs(ctx, [set("CASH", s.code, 4_200)]);
    const inTx = await asSystem(ctx.prisma, (tx) => resolvePrice(tx, { priceListId: null, on: today, serviceId: s.id }));
    expect(inTx).toMatchObject({ serviceId: s.id, doctorId: null, status: "PRICED", amountPaise: 4_200, basis: "LIST" });
    expect(inTx).toEqual((await resolvePrices(ctx.prisma, { priceListId: null, on: today, items: [{ serviceId: s.id }] }))[0]);
  });
});

describe("what throws: a bug in the caller (a 500), never a missing price", () => {
  it("an unknown or malformed list or service, a bad date, a malformed doctor, 0 items or over 200 items", async () => {
    const s = await createService(ctx.prisma);
    const ok = { priceListId: null, on: today, items: [{ serviceId: s.id }] };
    expect(await resolvePrices(ctx.prisma, ok)).toHaveLength(1);
    for (const [query, pattern] of [
      [{ ...ok, priceListId: randomUUID() }, /no price list/],
      [{ ...ok, priceListId: "CASH" }, /priceListId/],
      [{ ...ok, items: [{ serviceId: s.id }, { serviceId: randomUUID() }] }, /no service/],
      [{ ...ok, items: [{ serviceId: "LAB-CBC" }] }, /serviceId/],
      [{ ...ok, items: [{ serviceId: s.id, doctorId: "DEMO-0003" }] }, /doctorId/],
      [{ ...ok, items: [null] }, /serviceId/],
      [{ ...ok, on: "2026-02-30" }, /YYYY-MM-DD/],
      [{ ...ok, on: undefined }, /YYYY-MM-DD/],
      [{ ...ok, items: [] }, /1 to 200/],
      [{ ...ok, items: undefined }, /1 to 200/],
      [{ ...ok, items: Array.from({ length: MAX_PRICE_ITEMS + 1 }, () => ({ serviceId: s.id })) }, /1 to 200/],
    ]) {
      await expect(resolvePrices(ctx.prisma, query), JSON.stringify(query).slice(0, 80)).rejects.toThrow(pattern);
    }
    expect(await resolvePrices(ctx.prisma, { ...ok, items: Array.from({ length: MAX_PRICE_ITEMS }, () => ({ serviceId: s.id })) })).toHaveLength(MAX_PRICE_ITEMS);
  });
});
