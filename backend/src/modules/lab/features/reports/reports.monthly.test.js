// The monthly measure lab.tat_median_minutes (slice 37): the median minutes from a sample being received in the lab to the release of its result, for results released in the month (hospital
// dates, both sides of midnight IST); null when none; an amendment is no new result. Tests are released through the API, their times then planted as the owner. Synthetic data.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "#test/helpers.js";
import { amendTest, box, key, labWorld, orderLab, releaseTest, save, toReceived, verifyTest } from "#test/lab-fixtures.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { createLabModule } from "../../index.js";

const M = { from: "2019-10-01", to: "2019-10-31" };
const MEASURE = createLabModule({ approvals: { registerKind() {}, requestApproval() {} } }).monthly.find((d) => d.code === "lab.tat_median_minutes");
let ctx;
let o;
let lw;
const VALUES = [{ parameter: "HB", value: "14.0" }, { parameter: "PLT", value: "250" }];
const median = (month = M) => MEASURE.hospital(ctx.prisma, month);

/** A blood count released through the API, then its sample received at `receivedAt` and its release at `releasedAt` (ISO). Returns the order item and the version. */
async function tat(receivedAt, releasedAt) {
  const { visit, items } = await orderLab(ctx, o, lw, ["cbc"]);
  await toReceived(lw, visit, [box("cbc", items.cbc)]);
  const saved = await save(lw.tech.browser, items.cbc, VALUES);
  const verified = await verifyTest(lw.tech.browser, items.cbc, saved.body.test.version);
  const rel = await releaseTest(lw.pathologist.browser, items.cbc, verified.body.test.version);
  expect(rel.status, JSON.stringify(rel.body)).toBe(201);
  await ownerSql(["lab_sample"], "UPDATE lab_sample SET received_at = $2::timestamptz WHERE id = (SELECT sample_id FROM lab_result WHERE order_item_id = $1::uuid)", [items.cbc.id, receivedAt]);
  await ownerSql(["lab_report_version", "lab_result"], "UPDATE lab_report_version SET released_at = $2::timestamptz WHERE result_id = (SELECT id FROM lab_result WHERE order_item_id = $1::uuid)", [items.cbc.id, releasedAt]);
  return { items, version: rel.body.test.version };
}

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  o = await opdWorld(ctx);
  lw = await labWorld(ctx, o);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
}, 240_000);
afterAll(() => ctx?.close());

describe("lab.tat_median_minutes", () => {
  it("is registered with the catalogue's code, with no byDoctor", () => {
    expect(MEASURE).toBeDefined();
    expect(MEASURE.byDoctor).toBeUndefined();
  });

  it("is null for a month with no released result", async () => {
    expect(await median({ from: "2019-01-01", to: "2019-01-31" })).toBeNull();
  });

  it("is the median of receipt to release for results released in the month: the first and last second in, the neighbours out", async () => {
    await tat(stamp("2019-10-01", "00:00:00"), stamp("2019-10-01", "00:10:00")); // 10 min, released at the first instant
    await tat(stamp("2019-10-31", "23:29:59"), stamp("2019-10-31", "23:59:59")); // 30 min, released at the last second
    await tat(stamp("2019-09-30", "20:00:00"), stamp("2019-09-30", "23:59:59")); // 240 min, the month before
    await tat(stamp("2019-10-31", "23:00:00"), stamp("2019-11-01", "00:00:00")); // 60 min, the month after
    expect(await median()).toBe(20);
    expect(await median({ from: "2019-09-01", to: "2019-09-30" })).toBe(240);
    expect(await median({ from: "2019-11-01", to: "2019-11-30" })).toBe(60);
  });

  it("rounds to whole minutes and ignores an amendment (a later version of a result)", async () => {
    const { items, version } = await tat(stamp("2019-10-10", "10:00:00"), stamp("2019-10-10", "10:50:00")); // 50 min: with 10 and 30 the median is 30
    expect(await median()).toBe(30);
    const amended = await amendTest(lw.pathologist.browser, items.cbc, version, "Corrected after a recheck", [{ parameter: "HB", value: "13.0" }, { parameter: "PLT", value: "250" }], key());
    expect(amended.status, JSON.stringify(amended.body)).toBe(201);
    await ownerSql(["lab_report_version", "lab_result"], "UPDATE lab_report_version SET released_at = $2::timestamptz WHERE result_id = (SELECT id FROM lab_result WHERE order_item_id = $1::uuid) AND version_no = 2", [items.cbc.id, stamp("2019-10-20", "10:00:00")]);
    expect(await median()).toBe(30);
    await tat(stamp("2019-10-11", "10:00:00"), stamp("2019-10-11", "10:00:40")); // 0.67 min: the four values 1, 10, 30, 50 have the median 20
    expect(await median()).toBe(20);
  });
});
