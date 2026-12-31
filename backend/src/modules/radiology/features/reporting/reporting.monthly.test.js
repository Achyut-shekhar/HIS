// The monthly measure rad.tat_median_minutes (slice 37): the median minutes from a study's done time (finished_at) to the first released report, for reports released in the month (hospital dates,
// both sides of midnight IST); null when none; an amendment is no new study. Studies are reported through the API, their times then planted as the owner. Synthetic data.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { amendReport, key, radWorld, reportText, toReleased } from "#test/radiology-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { createRadiologyModule } from "../../index.js";

const M = { from: "2019-11-01", to: "2019-11-30" };
const MEASURE = createRadiologyModule({ approvals: { registerKind() {}, requestApproval() {} } }).monthly.find((d) => d.code === "rad.tat_median_minutes");
let ctx;
let o;
let rw;
let slot = 0;
const median = (month = M) => MEASURE.hospital(ctx.prisma, month);

/** An X-ray finished and reported (a machine and hour of its own); its finish moved to `finishedAt` and its release to `releasedAt` (ISO). */
async function tat(finishedAt, releasedAt) {
  const r = await toReleased(rw, o, ctx, "xray", reportText(), { at: `${String(8 + (slot++ % 10)).padStart(2, "0")}:00` });
  await ownerSql(["rad_booking"], "UPDATE rad_booking SET finished_at = $2::timestamptz, started_at = $2::timestamptz - interval '5 minutes' WHERE id = $1::uuid", [r.booking.id, finishedAt]);
  await ownerSql(["rad_report_version"], "UPDATE rad_report_version SET released_at = $2::timestamptz WHERE booking_id = $1::uuid", [r.booking.id, releasedAt]);
  return r;
}

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 90 * 86400, SESSION_IDLE_SEC: 90 * 86400 } });
  o = await opdWorld(ctx);
  rw = await radWorld(ctx, o);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
}, 240_000);
afterAll(() => ctx?.close());

describe("rad.tat_median_minutes", () => {
  it("is registered with the catalogue's code, with no byDoctor", () => {
    expect(MEASURE).toBeDefined();
    expect(MEASURE.byDoctor).toBeUndefined();
  });

  it("is null for a month with no released report", async () => {
    expect(await median({ from: "2019-01-01", to: "2019-01-31" })).toBeNull();
  });

  it("is the median of done time to first release for reports released in the month: the first and last second in, the neighbours out", async () => {
    await tat(stamp("2019-11-01", "00:00:00"), stamp("2019-11-01", "00:20:00")); // 20 min
    await tat(stamp("2019-11-30", "23:00:00"), stamp("2019-11-30", "23:59:59")); // about 60 min (59:59)
    await tat(stamp("2019-10-31", "20:00:00"), stamp("2019-10-31", "23:59:59")); // the month before
    await tat(stamp("2019-11-30", "23:00:00"), stamp("2019-12-01", "00:00:00")); // the month after, 60 min
    expect(await median()).toBe(40); // (20 + 59.98) / 2 = 39.99 rounds to 40
    expect(await median({ from: "2019-10-01", to: "2019-10-31" })).toBe(240);
    expect(await median({ from: "2019-12-01", to: "2019-12-31" })).toBe(60);
  });

  it("ignores an amendment (a later report version)", async () => {
    const r = await tat(stamp("2019-11-10", "10:00:00"), stamp("2019-11-10", "10:30:00")); // 30 min: 20, 30, 59.98 -> 30
    expect(await median()).toBe(30);
    const amended = await amendReport(rw.radiologist.browser, r.booking.id, r.released.report?.version ?? 1, "Corrected after a re-read", reportText({ impression: "Normal study, rechecked." }), key());
    expect(amended.status, JSON.stringify(amended.body)).toBeLessThan(300);
    await ownerSql(["rad_report_version"], "UPDATE rad_report_version SET released_at = $2::timestamptz WHERE booking_id = $1::uuid AND version_no = 2", [r.booking.id, stamp("2019-11-20", "10:00:00")]);
    expect(await median()).toBe(30);
  });
});
