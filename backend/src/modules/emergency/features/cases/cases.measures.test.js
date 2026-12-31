// The measures ed.arrivals and ed.admitted (slice 36): the hospital date of the arrival time (both sides of midnight IST), admissions by disposition, and a case entered
// late for an earlier arrival (enterLateArrival, the module's own path) changing the recount of that earlier date. Synthetic data only.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createTestContext } from "#test/helpers.js";
import { arrive, edWorld, E, key, takenCase } from "#test/emergency-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { enterLateArrival } from "./late-arrival.js";
import { edAdmittedMeasure, edArrivalsMeasure } from "./cases.measures.js";

let ctx;
let w;
const arrivals = edArrivalsMeasure();
const admitted = edAdmittedMeasure();
const count = (m, date) => m.count(ctx.prisma, { date });
const today = () => hospitalDate(new Date());

/** An arrival through the API, its arrival time moved to `iso` (the database stamps its own clock). */
async function arrivedAt(iso) {
  const c = await arrive(w);
  await ownerSql(["ed_case"], "UPDATE ed_case SET arrived_at = $2::timestamptz WHERE encounter_id = $1::uuid", [c.encounterId, iso]);
  return c;
}

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await edWorld(ctx);
}, 240_000);
afterAll(() => ctx.close());

describe("ed.arrivals", () => {
  it("counts the cases that arrived on the hospital date: 23:59:59 IST in, 00:00:00 IST the next day out", async () => {
    const date = addDays(today(), -800);
    expect(await count(arrivals, date)).toBe(0);
    await arrivedAt(stamp(addDays(date, -1), "23:59:59"));
    await arrivedAt(stamp(date, "00:00:00"));
    await arrivedAt(stamp(date, "23:59:59"));
    await arrivedAt(stamp(addDays(date, 1), "00:00:00"));
    expect(await count(arrivals, date)).toBe(2);
    expect(await count(arrivals, addDays(date, -1))).toBe(1);
    expect(await count(arrivals, date)).toBe(2); // counting again gives the same number
  });

  it("is restated by a case entered later for an earlier arrival (the module's own late entry)", async () => {
    const date = addDays(today(), -1);
    const before = await count(arrivals, date);
    const arrivedAtLate = new Date(`${date}T22:30:00+05:30`);
    const out = await enterLateArrival({
      prisma: ctx.prisma,
      ctx: { userId: w.desk.user.id, sessionId: null, requestId: null },
      patient: { kind: "UNKNOWN", sex: "FEMALE", ageYears: 40 },
      arrivedAt: arrivedAtLate,
      now: new Date(),
      today: today(),
    });
    expect(out.status).toBe(201);
    expect(await count(arrivals, date)).toBe(before + 1);
    const [row] = (await ownerSql([], "SELECT hospital_date(arrived_at)::text AS d, created_at > arrived_at AS late FROM ed_case WHERE encounter_id = $1::uuid", [out.case.encounterId])).rows;
    expect(row).toEqual({ d: date, late: true });
  });
});

describe("ed.admitted", () => {
  it("counts the cases of the date whose disposition is an admission, and no other disposition", async () => {
    const date = addDays(today(), -810);
    const admit = async (iso, kind = "ADMIT") => {
      const c = await takenCase(w);
      const body =
        kind === "ADMIT"
          ? { kind, version: c.version, reason: "Needs monitoring", admission: { departmentId: w.o.department.id, consultantStaffId: w.o.doctor.staffId, wardType: "ICU", urgency: "URGENT", diagnosisCode: null, diagnosisText: "Chest pain", note: null } }
          : { kind, version: c.version, reason: "Settled" };
      const res = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/disposition`, body, key());
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      await ownerSql(["ed_case"], "UPDATE ed_case SET arrived_at = $2::timestamptz WHERE encounter_id = $1::uuid", [c.encounterId, iso]);
    };
    await admit(stamp(date, "00:00:00"));
    await admit(stamp(date, "23:59:59"));
    await admit(stamp(date, "12:00:00"), "HOME");
    await admit(stamp(addDays(date, 1), "00:00:00"));
    await admit(stamp(addDays(date, -1), "23:59:59"));
    expect(await count(admitted, date)).toBe(2);
    expect(await count(arrivals, date)).toBe(3);
    expect(await count(admitted, addDays(date, 1))).toBe(1);
  });
});
