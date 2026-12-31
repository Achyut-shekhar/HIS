// The hospital day and an emergency case (slice 14, E5.2): the service date is the app clock's hospital date in Asia/Kolkata
// (18:30 UTC is midnight there), and a case that arrived before midnight is taken, ordered for and disposed of after it:
// no day check applies to it. The dates are years ahead and the database's hospital date moves with the app clock, as in the OPD clock test.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { movableDbToday } from "#test/db-today.js";
import { createTestContext, loginAs, resetRateLimits } from "#test/helpers.js";
import { doctorIn } from "#test/opd-fixtures.js";
import { arrive, E, edWorld, key } from "#test/emergency-fixtures.js";

let ctx;
let w;
let dbToday;

async function clockAt(iso) {
  ctx.clock.set(iso);
  await dbToday.set(hospitalDate(new Date(iso)));
}

beforeAll(async () => {
  dbToday = await movableDbToday();
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 30 * 86_400, SESSION_IDLE_SEC: 30 * 86_400, SESSION_MAX_SEC: 30 * 86_400 } });
  w = await edWorld(ctx);
  // The clock jumps years ahead; the logins the tests use are made there.
  await clockAt("2030-01-15T18:00:00Z");
  w.desk = await loginAs(ctx, { roles: ["emergency_desk"] });
  w.doctor = await doctorIn(ctx, w.department.id, { roles: ["emergency_doctor"] });
  w.o.frontOffice = await loginAs(ctx, { roles: ["front_office"] });
}, 120_000);
afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const serviceDateOf = async (c) => (await w.doctor.browser.get(`/api/v1/opd/visits/${c.encounterId}`)).body.visit.serviceDate;

describe("the hospital day", () => {
  it("dates an arrival at 18:29:59 UTC on that day and one at 18:30:00 UTC on the next, with no token either way", async () => {
    await clockAt("2030-01-15T18:29:59Z");
    const before = await arrive(w);
    expect(await serviceDateOf(before)).toBe("2030-01-15");
    await clockAt("2030-01-15T18:30:00Z");
    const after = await arrive(w);
    expect(await serviceDateOf(after)).toBe("2030-01-16");
    const view = (await w.doctor.browser.get(`/api/v1/opd/visits/${after.encounterId}`)).body.visit;
    expect(view.token).toBeNull();
  });

  it("takes a case after midnight that arrived before it, and the OPD day-end never closes it", async () => {
    await clockAt("2030-02-10T18:29:59Z");
    const c = await arrive(w);
    await clockAt("2030-02-11T18:31:00Z"); // two hospital days later
    const now = (await w.doctor.browser.get(`${E}/cases/${c.encounterId}`)).body.case;
    const taken = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/take`, { version: now.version, reason: null }, {});
    expect(taken.status).toBe(200);
    const view = (await w.doctor.browser.get(`/api/v1/opd/visits/${c.encounterId}`)).body.visit;
    expect(view).toMatchObject({ serviceDate: "2030-02-10", status: "IN_CONSULTATION", dayState: "OPEN" });
    const left = await w.o.frontOffice.browser.get("/api/v1/opd/visits/left-open");
    expect(JSON.stringify(left.body)).not.toContain(c.encounterId);
    const dup = await w.desk.browser.post(`${E}/cases`, { patient: { kind: "EXISTING", patientId: c.patient.id }, arrivalMode: "WALK_IN" }, key());
    expect(dup.status).toBe(409);
  });
});
