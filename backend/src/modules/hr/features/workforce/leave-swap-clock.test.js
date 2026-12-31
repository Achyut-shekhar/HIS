// The dates and hours of leave and swaps against a moved clock (slice 30, E5 and E6; WF10, WF11): the app clock and the database's hospital date are set to a fixed day in 2030, so no test depends
// on the real date, weekday or hour. Sick leave may start 7 days back, other leave today; an approved leave is cancelled only before its first day; a swap is proposed for a shift starting
// strictly more than 2 hours from now (exactly 2 hours is refused) and is re-checked against the clock when agreed and when approved.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { rosterShiftBounds } from "@his/shared/roster-rules";
import { movableDbToday } from "#test/db-today.js";
import { createTestContext, loginAs, resetRateLimits } from "#test/helpers.js";
import { decide, HR, key, nurseLogin, unitWithBeds } from "#test/leave-fixtures.js";
import { addShifts, makeRoster } from "#test/roster-fixtures.js";

let ctx;
let dbToday;
let ns;
let hrm;
const TODAY = "2030-06-12"; // a Wednesday
const MONDAY = "2030-06-10";

async function clockAt(iso) {
  ctx.clock.set(iso);
  await dbToday.set(TODAY);
}
const relogin = async (who) => {
  await resetRateLimits(ctx.prisma);
  const res = await who.browser.login(who.user.username, who.user.password);
  expect(res.status).toBe(200);
};

beforeAll(async () => {
  dbToday = await movableDbToday();
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 30 * 86_400, SESSION_IDLE_SEC: 30 * 86_400, SESSION_MAX_SEC: 30 * 86_400 } });
  await clockAt("2030-06-12T06:00:00Z"); // 11:30 in hospital time
  ns = await loginAs(ctx, { roles: ["nursing_superintendent"] });
  hrm = await loginAs(ctx, { roles: ["hr_manager"] });
}, 120_000);
afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});

/** A published unit roster of the week of MONDAY (the app clock is in that week): { roster }. */
async function publishedRoster(ctx, who, shifts) {
  const unit = await unitWithBeds(ctx, { beds: 0 });
  const draft = await makeRoster(who, { unitId: unit.id }, MONDAY);
  const filled = await addShifts(who, draft, shifts.map((s) => ({ staffId: s.staffId, date: addDays(MONDAY, s.day), shift: s.shift })));
  const res = await who.browser.post(`${HR}/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] });
  if (res.status !== 200) throw new Error(`publish: ${res.status} ${res.body?.code}`);
  return { roster: res.body.roster };
}

const ask = (who, over) => who.browser.post(`${HR}/me/leave`, { type: "CASUAL", from: TODAY, to: TODAY, reason: null, covers: [], ...over }, key());

describe("the dates of a leave (WF10)", () => {
  it("sick leave may start 7 days back (not 8); other leave starts today or later; 180 days at most", async () => {
    await clockAt("2030-06-12T06:00:00Z");
    const n = await nurseLogin(ctx);
    const eight = await ask(n, { type: "SICK", from: addDays(TODAY, -8), to: TODAY });
    expect(eight.status).toBe(422);
    expect(eight.body.reason).toBe("TOO_EARLY");
    const yesterday = await ask(n, { type: "CASUAL", from: addDays(TODAY, -1), to: TODAY });
    expect(yesterday.status).toBe(422);
    expect(yesterday.body.reason).toBe("TOO_EARLY");
    expect((await ask(n, { type: "SICK", from: addDays(TODAY, -7), to: addDays(TODAY, -5) })).status).toBe(201);
    const m = await nurseLogin(ctx);
    expect((await ask(m, { type: "EARNED", from: TODAY, to: addDays(TODAY, 179) })).status).toBe(201); // 180 days
    const k = await nurseLogin(ctx);
    expect((await ask(k, { type: "EARNED", from: TODAY, to: addDays(TODAY, 180) })).status).toBe(422); // 181
  });

  it("an approved leave is cancelled before its first day, not on it (WF11)", async () => {
    await clockAt("2030-06-12T06:00:00Z");
    const [today, tomorrow] = [await nurseLogin(ctx), await nurseLogin(ctx)];
    const a = await ask(today, { from: TODAY, to: addDays(TODAY, 1) });
    const b = await ask(tomorrow, { from: addDays(TODAY, 1), to: addDays(TODAY, 2) });
    await relogin(ns);
    expect((await decide(ns, a.body.approvalRequest.id)).status).toBe(200);
    expect((await decide(ns, b.body.approvalRequest.id)).status).toBe(200);
    const begun = await hrm.browser.post(`${HR}/leave/${a.body.leave.id}/cancel`, { reason: "Needed on the ward" });
    expect(begun.status).toBe(409);
    expect(begun.body.code).toBe("leave_not_cancellable");
    const ok = await hrm.browser.post(`${HR}/leave/${b.body.leave.id}/cancel`, { reason: "Needed on the ward" });
    expect(ok.status).toBe(200);
    expect(ok.body.leave.status).toBe("CANCELLED");
    // at one minute to midnight in hospital time the next day's leave can still be cancelled; at midnight it has begun
    const third = await nurseLogin(ctx);
    const c = await ask(third, { from: addDays(TODAY, 1), to: addDays(TODAY, 1) });
    await relogin(ns);
    expect((await decide(ns, c.body.approvalRequest.id)).status).toBe(200);
    await clockAt("2030-06-12T18:29:00Z"); // 23:59 IST
    expect((await hrm.browser.post(`${HR}/leave/${c.body.leave.id}/cancel`, { reason: "Needed on the ward" })).status).toBe(200);
  });
});

describe("a swap and the 2 hours (E6)", () => {
  it("is proposed for a shift starting more than 2 hours from now: exactly 2 hours is refused, one second more is allowed", async () => {
    await clockAt("2030-06-12T06:00:00Z");
    const [a, b] = [await nurseLogin(ctx), await nurseLogin(ctx)];
    const { roster } = await publishedRoster(
      ctx,
      ns,
      [
        { staffId: a.staffId, day: 4, shift: "MORNING" }, // Friday 14 June 08:00 IST
        { staffId: a.staffId, day: 5, shift: "MORNING" },
      ],
    );
    expect(roster.weekStart).toBe(MONDAY);
    const friday = roster.entries.find((e) => e.date === addDays(MONDAY, 4));
    const start = new Date(rosterShiftBounds({ date: friday.date, shift: "MORNING" }).start).getTime();
    await clockAt(new Date(start - 2 * 3_600_000).toISOString());
    const exact = await a.browser.post(`${HR}/swaps`, { entryId: friday.id, partnerStaffId: b.staffId, partnerEntryId: null }, key());
    expect(exact.status).toBe(409);
    expect(exact.body.code).toBe("swap_unavailable");
    await clockAt(new Date(start - 2 * 3_600_000 - 1000).toISOString());
    const ok = await a.browser.post(`${HR}/swaps`, { entryId: friday.id, partnerStaffId: b.staffId, partnerEntryId: null }, key());
    expect(ok.status).toBe(201);
    const shifts = await a.browser.get(`${HR}/me/shifts?from=${friday.date}&to=${friday.date}`);
    expect(shifts.body.shifts[0].youCan.proposeSwap).toBe(false); // already in a swap
    // the other person agrees too late: the shift has started
    await clockAt(new Date(start + 60_000).toISOString());
    const late = await b.browser.post(`${HR}/swaps/${ok.body.swap.id}/agree`, {});
    expect(late.status).toBe(409);
    expect(late.body.reason).toBe("ALREADY_STARTED");
  });

  it("an agreed swap cannot be approved once its shift has started", async () => {
    await clockAt("2030-06-12T06:00:00Z");
    const [a, b] = [await nurseLogin(ctx), await nurseLogin(ctx)];
    const { roster } = await publishedRoster(ctx, ns, [{ staffId: a.staffId, day: 4, shift: "NIGHT" }]);
    const night = roster.entries[0];
    const bounds = rosterShiftBounds({ date: night.date, shift: "NIGHT" });
    expect(new Date(bounds.end).getTime() - new Date(bounds.start).getTime()).toBe(12 * 3_600_000); // across midnight
    const proposed = await a.browser.post(`${HR}/swaps`, { entryId: night.id, partnerStaffId: b.staffId, partnerEntryId: null }, key());
    expect(proposed.status).toBe(201);
    const agreed = await b.browser.post(`${HR}/swaps/${proposed.body.swap.id}/agree`, {});
    expect(agreed.status).toBe(200);
    await clockAt(new Date(new Date(bounds.start).getTime() + 3_600_000).toISOString()); // an hour into the night
    await relogin(ns);
    const res = await decide(ns, agreed.body.approvalRequest.id);
    expect(res.status).toBe(409);
    expect(res.body.reason).toBe("ALREADY_STARTED");
    await clockAt(new Date(new Date(bounds.start).getTime() - 3 * 3_600_000).toISOString());
    await relogin(ns);
    expect((await decide(ns, agreed.body.approvalRequest.id)).status).toBe(200);
  });
});
