// The roster's week is the HOSPITAL week (slice 30, E3, WF1): the Monday is computed from the hospital date in Asia/Kolkata, not from the UTC date (18:30 UTC is midnight there), and
// a roster may be made for this week up to 8 weeks ahead. The dates are years ahead and the database's hospital date moves with the app clock, as in the emergency clock test.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { movableDbToday } from "#test/db-today.js";
import { createTestContext, loginAs, resetRateLimits } from "#test/helpers.js";
import { HR, key, unitWithBeds } from "#test/roster-fixtures.js";

let ctx;
let dbToday;
let ns;
let unit;

async function clockAt(iso) {
  ctx.clock.set(iso);
  await dbToday.set(hospitalDate(new Date(iso)));
}

beforeAll(async () => {
  dbToday = await movableDbToday();
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 30 * 86_400, SESSION_IDLE_SEC: 30 * 86_400, SESSION_MAX_SEC: 30 * 86_400 } });
  await clockAt("2030-01-06T18:00:00Z");
  ns = await loginAs(ctx, { roles: ["nursing_superintendent"] });
  unit = await unitWithBeds(ctx, { beds: 0 });
}, 120_000);
afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});

const make = async (unitId, weekStart) => {
  await resetRateLimits(ctx.prisma);
  return ns.browser.post(`${HR}/rosters`, { unitId, weekStart }, key());
};

describe("the Monday of the hospital week", () => {
  it("at 23:30 IST on Sunday 2030-01-06 (18:00 UTC) this week is the one that began on 2029-12-31", async () => {
    await clockAt("2030-01-06T18:00:00Z");
    const fresh = await unitWithBeds(ctx, { beds: 0 });
    expect((await make(fresh.id, "2029-12-24")).status).toBe(422); // last week
    expect((await make(fresh.id, "2029-12-31")).status).toBe(201); // this week
  });

  it("at 00:30 IST on Monday 2030-01-07 (Sunday 19:00 UTC, still 6 January in UTC) this week is already the one from 2030-01-07", async () => {
    await clockAt("2030-01-06T19:00:00Z");
    const fresh = await unitWithBeds(ctx, { beds: 0 });
    const lastWeek = await make(fresh.id, "2029-12-31"); // the UTC date's Monday: past in hospital time
    expect(lastWeek.status).toBe(422);
    expect(lastWeek.body.code).toBe("roster_week_not_allowed");
    expect((await make(fresh.id, "2030-01-07")).status).toBe(201);
  });

  it("allows 8 weeks ahead of this week and refuses the 9th, from the hospital week", async () => {
    await clockAt("2030-01-06T19:00:00Z"); // hospital Monday 2030-01-07: the 8th week ahead begins 2030-03-04
    const fresh = await unitWithBeds(ctx, { beds: 0 });
    expect((await make(fresh.id, "2030-03-11")).status).toBe(422);
    expect((await make(fresh.id, "2030-03-04")).status).toBe(201);
  });

  it("holds on a Sunday evening and a Monday morning alike (the week turns at midnight IST)", async () => {
    const fresh = await unitWithBeds(ctx, { beds: 0 });
    await clockAt("2030-01-13T18:29:59Z"); // 23:59:59 IST on Sunday 2030-01-13: this week began 2030-01-07
    expect((await make(fresh.id, "2030-01-07")).status).toBe(201);
    const other = await unitWithBeds(ctx, { beds: 0 });
    await clockAt("2030-01-13T18:30:00Z"); // midnight IST: Monday 2030-01-14
    expect((await make(other.id, "2030-01-07")).status).toBe(422);
    expect((await make(other.id, "2030-01-14")).status).toBe(201);
    expect(unit.id).toBeTruthy();
  });
});
