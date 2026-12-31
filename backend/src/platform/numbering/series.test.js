// Gap-free counters, against the real test database: values in order from 1,
// none lost to a rollback, none repeated under concurrency, and the table
// refuses any other change (HIS13).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDb } from "#test/helpers.js";
import { createPrisma } from "../db/client.js";
import { pgCode, SYSTEM_USER_ID, withTx } from "../db/tx.js";
import { nextInSeries } from "./index.js";

let prisma;

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 12 });
});

afterAll(async () => {
  await prisma.$disconnect();
});

const ctx = { userId: SYSTEM_USER_ID };
const seriesName = (tag) => `test.series.${tag}.${Math.random().toString(36).slice(2, 10)}`;
const next = (series, period = "P1") => withTx(prisma, ctx, (tx) => nextInSeries(tx, { series, period }));

describe("nextInSeries", () => {
  it("counts 1, 2, 3 in a period, and a new period starts again at 1", async () => {
    const series = seriesName("count");
    expect([await next(series), await next(series), await next(series)]).toEqual([1, 2, 3]);
    expect(await next(series, "P2")).toBe(1);
    expect(await next(series)).toBe(4);
  });

  it("a rolled-back value is handed out again: no gap", async () => {
    const series = seriesName("rollback");
    expect(await next(series)).toBe(1);
    const failed = await withTx(prisma, ctx, async (tx) => {
      expect(await nextInSeries(tx, { series, period: "P1" })).toBe(2);
      throw new Error("the receipt could not be written");
    }).catch((e) => e);
    expect(failed.message).toBe("the receipt could not be written");
    expect(await next(series)).toBe(2);
  });

  it("20 transactions at once get 1-20, each once", async () => {
    const series = seriesName("parallel");
    const values = await Promise.all(Array.from({ length: 20 }, () => next(series)));
    expect([...values].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("refuses to run outside withTx", async () => {
    const err = await nextInSeries(prisma, { series: seriesName("outside"), period: "P1" }).catch((e) => e);
    expect(err.message).toMatch(/inside withTx/);
  });

  it.each([
    [{ series: "Billing.Receipt", period: "2627" }],
    [{ series: "", period: "2627" }],
    [{ series: "billing receipt", period: "2627" }],
    [{ series: "x".repeat(61), period: "2627" }],
    [{ series: "billing.receipt", period: "" }],
    [{ series: "billing.receipt", period: "26/27" }],
    [{ series: "billing.receipt", period: "1".repeat(21) }],
    [{ series: "billing.receipt", period: 2627 }],
    [{}],
  ])("refuses a bad series or period %o", async (args) => {
    const err = await withTx(prisma, ctx, (tx) => nextInSeries(tx, args)).catch((e) => e);
    expect(err).toBeInstanceOf(TypeError);
  });
});

describe("number_series_counter in SQL (as his_app)", () => {
  const attempt = (sql, params) => withTx(prisma, ctx, (tx) => tx.$executeRawUnsafe(sql, ...params)).catch((e) => e);

  it("a counter starts at 1, moves only by one, and keeps its key", async () => {
    const series = seriesName("guard");
    await next(series);
    expect(pgCode(await attempt("INSERT INTO number_series_counter (series, period, last_value) VALUES ($1, 'P9', 5)", [series]))).toBe("HIS13");
    expect(pgCode(await attempt("UPDATE number_series_counter SET last_value = 3 WHERE series = $1", [series]))).toBe("HIS13");
    expect(pgCode(await attempt("UPDATE number_series_counter SET last_value = 1 WHERE series = $1", [series]))).toBe("HIS13");
    expect(await attempt("UPDATE number_series_counter SET last_value = last_value + 1 WHERE series = $1", [series])).toBe(1);
    expect(await next(series)).toBe(3);
  });

  it("his_app may not change a counter's key, delete it, or truncate the table", async () => {
    const series = seriesName("grants");
    await next(series);
    expect(pgCode(await attempt("UPDATE number_series_counter SET period = 'P2' WHERE series = $1", [series]))).toBe("42501");
    expect(pgCode(await attempt("DELETE FROM number_series_counter WHERE series = $1", [series]))).toBe("42501");
    expect(pgCode(await attempt("TRUNCATE number_series_counter", []))).toBe("42501");
  });

  it.each([
    ["Bad Series", "P1"],
    ["test.series.ok", "P 1"],
  ])("the table CHECKs the shape of series %j and period %j", async (series, period) => {
    const bad = await attempt("INSERT INTO number_series_counter (series, period, last_value) VALUES ($1, $2, 1)", [series, period]);
    expect(pgCode(bad)).toBe("23514");
  });
});
