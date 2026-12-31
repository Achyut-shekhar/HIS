// The monthly measures ed.arrivals_month and ed.returns_72h (slice 37): the month's arrivals by the hospital date of the arrival time (both edges, IST), and those whose
// patient arrived before within the 72 hours (an arrival of an earlier month counts as the earlier one; exactly 72 hours is a return, a minute more is not). Synthetic data only.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "#test/helpers.js";
import { arrive, edWorld } from "#test/emergency-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { edArrivalsMonthly, edReturnsMonthly } from "./cases.monthly.js";

let ctx;
let w;
const hospital = (m, range) => m.hospital(ctx.prisma, range);

/** An arrival through the API, its arrival time moved to `iso` (it has left a minute later: a patient has one open case at a time) and, when given, its patient (and its encounter's) set to `patientId`. */
async function arrivedAt(iso, patientId = null) {
  const c = await arrive(w);
  await ownerSql(["ed_case", "encounter"], "UPDATE ed_case SET arrived_at = $2::timestamptz, doctor_first_seen_at = $2::timestamptz + interval '1 minute', disposed_at = $2::timestamptz + interval '1 minute', departed_at = $2::timestamptz + interval '1 minute', patient_id = coalesce($3::uuid, patient_id) WHERE encounter_id = $1::uuid", [c.encounterId, iso, patientId]);
  if (patientId) await ownerSql(["encounter"], "UPDATE encounter SET patient_id = $2::uuid WHERE id = $1::uuid", [c.encounterId, patientId]);
  return c;
}
const patientOf = async (c) => (await ownerSql([], "SELECT patient_id::text AS p FROM ed_case WHERE encounter_id = $1::uuid", [c.encounterId])).rows[0].p;
const plusMinutes = (iso, m) => new Date(new Date(iso).getTime() + m * 60_000).toISOString();

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await edWorld(ctx);
}, 240_000);
afterAll(() => ctx.close());

describe("ed.arrivals_month", () => {
  const range = { from: "2023-09-01", to: "2023-09-30" };
  it("counts the arrivals of the month: 00:00:00 IST on the 1st in, 23:59:59 on the 30th in, a second either side out; hospital only, a count and nothing else", async () => {
    expect(await hospital(edArrivalsMonthly(), range)).toBe(0);
    await arrivedAt(stamp("2023-08-31", "23:59:59"));
    await arrivedAt(stamp("2023-09-01", "00:00:00"));
    await arrivedAt(stamp("2023-09-30", "23:59:59"));
    await arrivedAt(stamp("2023-10-01", "00:00:00"));
    const n = await hospital(edArrivalsMonthly(), range);
    expect(n).toBe(2);
    expect(edArrivalsMonthly().byDoctor).toBeUndefined();
    expect(await hospital(edArrivalsMonthly(), range)).toBe(2); // counted again, the same
  });
});

describe("ed.returns_72h", () => {
  const range = { from: "2023-10-01", to: "2023-10-31" };
  it("counts the arrivals of the month whose patient arrived before within 72 hours (exactly 72 hours in, a minute more out), an earlier month's arrival counting as the earlier one, and not a later arrival", async () => {
    const t1 = stamp("2023-10-10", "12:00:00");
    const x1 = await arrivedAt(t1);
    await arrivedAt(plusMinutes(t1, 72 * 60), await patientOf(x1)); // exactly 72 hours: a return
    const y1 = await arrivedAt(t1);
    await arrivedAt(plusMinutes(t1, 72 * 60 + 1), await patientOf(y1)); // 72 hours and a minute: not
    const z1 = await arrivedAt(stamp("2023-09-30", "23:00:00"));
    await arrivedAt(stamp("2023-10-01", "02:00:00"), await patientOf(z1)); // the earlier arrival is of September: a return in October
    const q1 = await arrivedAt(stamp("2023-10-20", "10:00:00"));
    await arrivedAt(stamp("2023-11-01", "10:00:00"), await patientOf(q1)); // the return is November's, not October's
    const n = await hospital(edReturnsMonthly(), range);
    expect(n).toBe(2);
    expect(await hospital(edArrivalsMonthly(), range)).toBe(7); // x1, x2, y1, y2, z2, q1 and the 1 October 00:00:00 arrival of the first test (z1 is September's, q2 November's)
    expect(edReturnsMonthly().byDoctor).toBeUndefined();
  });
});
