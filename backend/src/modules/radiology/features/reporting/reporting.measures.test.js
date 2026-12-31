// The measure rad.studies_reported (slice 36): studies whose first report version (the release) was on the hospital date (both sides of midnight IST); an amendment
// is a later version and no new study. Reports are released through the API, their release time then moved as the
// owner. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createTestContext } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { amendReport, key, radWorld, reportText, toReleased } from "#test/radiology-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { radStudiesReportedMeasure } from "./reporting.measures.js";

let ctx;
let o;
let rw;
const measure = radStudiesReportedMeasure();
const count = (date) => measure.count(ctx.prisma, { date });
let slot = 0;

/** An X-ray finished and reported (a machine and hour of its own), its release time moved to `iso`. */
async function reported(iso) {
  const r = await toReleased(rw, o, ctx, "xray", reportText(), { at: `${String(8 + (slot++ % 10)).padStart(2, "0")}:00` });
  await ownerSql(["rad_report_version"], "UPDATE rad_report_version SET released_at = $2::timestamptz WHERE booking_id = $1::uuid", [r.booking.id, iso]);
  return r;
}

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 90 * 86400, SESSION_IDLE_SEC: 90 * 86400 } });
  o = await opdWorld(ctx);
  rw = await radWorld(ctx, o);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
}, 240_000);
afterAll(() => ctx.close());

describe("rad.studies_reported", () => {
  it("counts the studies reported on the date: 23:59:59 IST in, 00:00:00 IST out", async () => {
    const date = addDays(hospitalDate(new Date()), -1100);
    expect(await count(date)).toBe(0);
    await reported(stamp(addDays(date, -1), "23:59", "59"));
    await reported(stamp(date, "00:00", "00"));
    await reported(stamp(date, "23:59", "59"));
    await reported(stamp(addDays(date, 1), "00:00", "00"));
    expect(await count(date)).toBe(2);
    expect(await count(addDays(date, -1))).toBe(1);
    expect(await count(addDays(date, 1))).toBe(1);
    expect(await count(date)).toBe(2);
  });

  it("does not count an amendment as a new study", async () => {
    const date = addDays(hospitalDate(new Date()), -1110);
    const r = await reported(stamp(date, "10:00", "00"));
    expect(await count(date)).toBe(1);
    const amended = await amendReport(rw.radiologist.browser, r.booking.id, r.released.report?.version ?? 1, "Corrected after a re-read", reportText({ impression: "Normal study, rechecked." }), key());
    expect(amended.status, JSON.stringify(amended.body)).toBeLessThan(300);
    expect(await count(date)).toBe(1);
  });
});
