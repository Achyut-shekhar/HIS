// The measure lab.tests_reported (slice 36): tests whose first report version was released on the hospital date (both sides of midnight IST); an amendment is a later
// version and no new test; an unreleased test is not counted. Reports are released through the API, their release time then moved as the owner. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createTestContext } from "#test/helpers.js";
import { amendTest, box, key, labWorld, orderLab, releaseTest, save, toReceived, verifyTest } from "#test/lab-fixtures.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { labTestsReportedMeasure } from "./reports.measures.js";

let ctx;
let o;
let lw;
const measure = labTestsReportedMeasure();
const count = (date) => measure.count(ctx.prisma, { date });
const VALUES = [{ parameter: "HB", value: "14.0" }, { parameter: "PLT", value: "250" }];

/** A complete blood count entered, verified by the technician and released by the pathologist; its release time moved to `iso` when given. */
async function released(iso = null) {
  const { visit, items } = await orderLab(ctx, o, lw, ["cbc"]);
  await toReceived(lw, visit, [box("cbc", items.cbc)]);
  const saved = await save(lw.tech.browser, items.cbc, VALUES);
  const verified = await verifyTest(lw.tech.browser, items.cbc, saved.body.test.version);
  const rel = await releaseTest(lw.pathologist.browser, items.cbc, verified.body.test.version);
  expect(rel.status, JSON.stringify(rel.body)).toBe(201);
  if (iso) await ownerSql(["lab_report_version", "lab_result"], "UPDATE lab_report_version SET released_at = $2::timestamptz WHERE result_id = (SELECT id FROM lab_result WHERE order_item_id = $1::uuid)", [items.cbc.id, iso]);
  return { items, version: rel.body.test.version };
}

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  o = await opdWorld(ctx);
  lw = await labWorld(ctx, o);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
}, 240_000);
afterAll(() => ctx.close());

describe("lab.tests_reported", () => {
  it("counts the tests released on the date: 23:59:59 IST in, 00:00:00 IST out; a test only verified is not counted", async () => {
    const date = addDays(hospitalDate(new Date()), -1000);
    expect(await count(date)).toBe(0);
    await released(stamp(addDays(date, -1), "23:59:59"));
    await released(stamp(date, "00:00:00"));
    await released(stamp(date, "23:59:59"));
    await released(stamp(addDays(date, 1), "00:00:00"));
    const { visit, items } = await orderLab(ctx, o, lw, ["cbc"]);
    await toReceived(lw, visit, [box("cbc", items.cbc)]);
    await verifyTest(lw.tech.browser, items.cbc, (await save(lw.tech.browser, items.cbc, VALUES)).body.test.version);
    expect(await count(date)).toBe(2);
    expect(await count(addDays(date, -1))).toBe(1);
    expect(await count(addDays(date, 1))).toBe(1);
    expect(await count(date)).toBe(2);
  });

  it("does not count an amendment as a new test, even one made on another date", async () => {
    const date = addDays(hospitalDate(new Date()), -1010);
    const { items, version } = await released(stamp(date, "10:00:00"));
    expect(await count(date)).toBe(1);
    const amended = await amendTest(lw.pathologist.browser, items.cbc, version, "Corrected after a recheck", [{ parameter: "HB", value: "13.0" }, { parameter: "PLT", value: "250" }], key());
    expect(amended.status, JSON.stringify(amended.body)).toBe(201);
    expect(await count(date)).toBe(1);
  });
});
