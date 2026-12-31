// The cleaning rounds job facilities.cleaning_rounds (slice 33, spec E2 and E6): the day's rounds from the active slots of active areas that run on the day's weekday and have started (a slot
// added today starts tomorrow), the due instant and window of the slot (IST, 29 February and a month's end included, agreeing with the shared roundDueAt), each round once whatever the
// number of runs or racing runs, earlier days' DUE rounds marked MISSED (a round of the run's own day never, at 00:05 and at 23:59 hospital time), a round a person holds left for the next run,
// an inactive area or slot making nothing while its due rounds stay, counts-only logging and the registration. The job takes its date from the run key, and the database's hospital date is moved
// for this file (movableDbToday) so the guards see the same day as the run; the file never asserts on a whole table (other areas of the file are marked missed too).
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOB_CATALOGUE, JOB_NAMES } from "@his/shared/census-rules";
import { addDays, startOfHospitalDay } from "@his/shared/dates";
import { maskFromWeekdays, roundDueAt, weekdayIndex } from "@his/shared/facilities-compliance-rules";
import { runJob } from "#platform/jobs/index.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { asSystem, createTestContext, ownerClient, ownerExec } from "#test/helpers.js";
import { movableDbToday } from "#test/db-today.js";
import { bendRound, C, cleaningWorld, newArea, newSlot, plantRound } from "#test/facilities-cleaning-fixtures.js";
import { createFacilitiesModule } from "../../index.js";
import { cleaningRoundsJob, makeCleaningRounds } from "./cleaning.job.js";

let ctx;
let w;
let dbToday;
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
const D = "2031-05-14";

beforeAll(async () => {
  dbToday = await movableDbToday();
  await dbToday.set(D);
  ctx = await createTestContext();
  w = await cleaningWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});

const runFor = (date) => asSystem(ctx.prisma, (tx) => makeCleaningRounds(tx, date));
const roundsOf = async (areaId) =>
  (await ownerExec("SELECT id::text AS id, slot_id::text AS slot_id, kind::text AS kind, state::text AS state, round_on::text AS round_on, due_at, window_minutes FROM fac_clean_round WHERE area_id = $1::uuid ORDER BY round_on, due_at", [areaId])).rows;
/** An area with slots, all made on the day before `date` so they start on it; the database date ends on `date`. */
async function areaWithSlots(date, slots, over = {}) {
  await dbToday.set(addDays(date, -1));
  const area = await newArea(w, over);
  const made = [];
  for (const s of slots) made.push((await newSlot(w, area, s)).slot);
  await dbToday.set(date);
  return { area, slots: made };
}
/** The run object a handler gets, with the app clock at `at`. */
const runObject = (date, at, logger = pino({ level: "silent" })) => ({
  date,
  now: () => new Date(at),
  prisma: ctx.prisma,
  logger,
  withTx: (fn) => withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, fn),
  checkpoint: async () => {},
});
const at = (date, hhmm) => roundDueAt(date, hhmm); // an instant of hospital time on the date

describe("which rounds are made", () => {
  it("one per active slot that runs on the day's weekday, at the slot's time (IST) with its window and kind; an inactive slot and a slot of another weekday make none", async () => {
    const today = weekdayIndex(D);
    const { area, slots } = await areaWithSlots(D, [
      { timeOfDay: "06:00", kind: "ROUTINE" },
      { timeOfDay: "14:00", kind: "DEEP", weekdayMask: maskFromWeekdays([today]) },
      { timeOfDay: "09:00", kind: "ROUTINE", weekdayMask: maskFromWeekdays([(today + 1) % 7]) },
      { timeOfDay: "10:00", kind: "ROUTINE" },
      { timeOfDay: "23:30", kind: "ROUTINE", windowMinutes: 90 },
    ]);
    await dbToday.set(addDays(D, -1)); // the slot to be inactive is made inactive before the day
    expect((await w.supervisor.browser.patch(`${C}/slots/${slots[3].id}`, { version: 0, active: false })).status).toBe(200);
    await dbToday.set(D);
    const out = await runFor(D);
    expect(out.made).toBeGreaterThanOrEqual(3);
    const rounds = await roundsOf(area.id);
    expect(rounds.map((r) => [r.slot_id, r.kind, r.round_on, r.state, r.window_minutes])).toEqual([
      [slots[0].id, "ROUTINE", D, "DUE", 60],
      [slots[1].id, "DEEP", D, "DUE", 240],
      [slots[4].id, "ROUTINE", D, "DUE", 90],
    ]);
    expect(rounds.map((r) => r.due_at.toISOString())).toEqual([at(D, "06:00"), at(D, "14:00"), at(D, "23:30")]);
  });

  it("the due instant is the shared roundDueAt on 29 February, on a year's last day and on a month's end", async () => {
    for (const date of ["2032-02-29", "2031-12-31", "2031-03-31", "2031-06-30"]) {
      const { area } = await areaWithSlots(date, [{ timeOfDay: "00:00" }, { timeOfDay: "07:45", windowMinutes: 30 }, { timeOfDay: "23:59" }]);
      await runFor(date);
      const rounds = await roundsOf(area.id);
      expect(rounds.map((r) => r.due_at.toISOString()), date).toEqual([at(date, "00:00"), at(date, "07:45"), at(date, "23:59")]);
      expect(rounds.map((r) => r.round_on)).toEqual([date, date, date]);
    }
    await dbToday.set(D);
  });

  it("a slot added today starts tomorrow: the run of today makes nothing for it and the run of tomorrow makes its round", async () => {
    await dbToday.set(D);
    const area = await newArea(w);
    await newSlot(w, area, { timeOfDay: "08:00" }); // added on D
    await runFor(D);
    expect(await roundsOf(area.id)).toEqual([]);
    await dbToday.set(addDays(D, 1));
    await runFor(addDays(D, 1));
    expect((await roundsOf(area.id)).map((r) => r.round_on)).toEqual([addDays(D, 1)]);
    await dbToday.set(D);
  });

  it("an area made inactive makes no round and keeps the due ones until their day has passed; the next run marks them missed", async () => {
    const { area } = await areaWithSlots(D, [{ timeOfDay: "06:00" }]);
    await runFor(D);
    expect((await roundsOf(area.id)).map((r) => r.state)).toEqual(["DUE"]);
    expect((await w.supervisor.browser.patch(`${C}/areas/${area.id}`, { version: 0, active: false })).status).toBe(200);
    expect((await roundsOf(area.id)).map((r) => r.state)).toEqual(["DUE"]);
    await bendRound((await roundsOf(area.id))[0].id, { due_at: "now() - interval '3 hours'" }); // the window has really ended (the database date is faked, the clock is not)
    await dbToday.set(addDays(D, 1));
    await runFor(addDays(D, 1));
    expect((await roundsOf(area.id)).map((r) => [r.round_on, r.state])).toEqual([[D, "MISSED"]]); // none made for the new day
    await dbToday.set(D);
  });
});

describe("idempotent and safe under races", () => {
  it("a second run, and three runs at once, make each round once", async () => {
    const { area } = await areaWithSlots(D, [{ timeOfDay: "06:00" }, { timeOfDay: "12:00" }, { timeOfDay: "18:00" }]);
    const first = await runFor(D);
    expect(first.made).toBeGreaterThanOrEqual(3);
    const again = await runFor(D);
    expect(again.made).toBe(0);
    expect(await roundsOf(area.id)).toHaveLength(3);
    const racing = await areaWithSlots(D, [{ timeOfDay: "05:00" }, { timeOfDay: "13:00" }]);
    const outs = await Promise.all([runFor(D), runFor(D), runFor(D)]);
    expect(outs.reduce((n, o) => n + o.made, 0)).toBeGreaterThanOrEqual(2);
    expect(await roundsOf(racing.area.id)).toHaveLength(2);
    expect(new Set((await roundsOf(racing.area.id)).map((r) => r.slot_id)).size).toBe(2);
  });

  it("two job runs for one key record one success; the other is not claimed", async () => {
    const date = "2033-02-02";
    await dbToday.set(date);
    const runKey = date;
    const logger = pino({ level: "silent" });
    const [a, b] = await Promise.all([
      runJob({ prisma: ctx.prisma, config, logger, job: cleaningRoundsJob(), runKey, workerId: "test-worker" }),
      runJob({ prisma: ctx.prisma, config, logger, job: cleaningRoundsJob(), runKey, workerId: "test-worker" }),
    ]);
    expect([a.outcome, b.outcome].sort()).toEqual(["NOT_CLAIMED", "SUCCEEDED"]);
    const { rows } = await ownerExec("SELECT status FROM job_run WHERE job = $1 AND run_key = $2", [JOB_NAMES.FACILITIES_CLEANING_ROUNDS, runKey]);
    expect(rows.map((r) => r.status)).toEqual(["SUCCEEDED"]);
    await dbToday.set(D);
  });
});

describe("rounds of earlier days are marked missed, those of the day never", () => {
  const states = async (ids) => Object.fromEntries((await ownerExec("SELECT id::text AS id, state::text AS state FROM fac_clean_round WHERE id = ANY($1::uuid[])", [ids])).rows.map((r) => [r.id, r.state]));
  // The database date is moved to a future day; the real clock (which the window rule reads) is not, so every planted round's due time is really past, its window ended.
  const plant = async (area, day, columns = {}) => plantRound(w, { area, roundOn: `'${day}'`, dueAt: "now() - interval '3 hours'", columns });

  it("at 00:05 and at 23:59 hospital time the DUE rounds of earlier days become MISSED and the day's own rounds stay DUE; done and cancelled rounds are left", async () => {
    const area = await newArea(w);
    const y = addDays(D, -1);
    const old = addDays(D, -9);
    const doneBy = { state: "'DONE'", done_at: "now()", done_by_id: `'${w.hk.staffId}'` };
    const cancelled = { state: "'CANCELLED'", cancelled_at: "now()", cancelled_by_id: `'${w.supervisor.staffId}'`, cancel_reason: "'Ward closed today'" };
    const [yDue, oldDue, yDone, yCancelled, todayDue, tomorrowDue] = [await plant(area, y), await plant(area, old), await plant(area, y, doneBy), await plant(area, y, cancelled), await plant(area, D), await plant(area, D)];
    const ids = [yDue, oldDue, yDone, yCancelled, todayDue, tomorrowDue];
    const midnight = await cleaningRoundsJob().handler(runObject(D, new Date(startOfHospitalDay(D).getTime() + 5 * 60_000)));
    expect(midnight.missed).toBeGreaterThanOrEqual(2);
    expect(await states(ids)).toEqual({ [yDue]: "MISSED", [oldDue]: "MISSED", [yDone]: "DONE", [yCancelled]: "CANCELLED", [todayDue]: "DUE", [tomorrowDue]: "DUE" });
    const lateNight = await cleaningRoundsJob().handler(runObject(D, new Date(startOfHospitalDay(addDays(D, 1)).getTime() - 60_000))); // 23:59 on D
    expect(lateNight.missed).toBe(0);
    expect(await states(ids)).toEqual({ [yDue]: "MISSED", [oldDue]: "MISSED", [yDone]: "DONE", [yCancelled]: "CANCELLED", [todayDue]: "DUE", [tomorrowDue]: "DUE" });
    await dbToday.set(addDays(D, 1));
    await runFor(addDays(D, 1));
    expect(await states([todayDue])).toEqual({ [todayDue]: "MISSED" });
    await dbToday.set(D);
  });

  it("a round a person holds at that moment is left for the next run, and the rest are still marked", async () => {
    const area = await newArea(w);
    const held = await plant(area, addDays(D, -2));
    const free = await plant(area, addDays(D, -3));
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT id FROM fac_clean_round WHERE id = $1::uuid FOR UPDATE", [held]);
      const out = await runFor(D);
      expect(out.missed).toBeGreaterThanOrEqual(1);
      expect(await states([held, free])).toEqual({ [held]: "DUE", [free]: "MISSED" });
    } finally {
      await owner.query("ROLLBACK");
      await owner.end();
    }
    await runFor(D);
    expect(await states([held])).toEqual({ [held]: "MISSED" });
  });

  it("a person finishing a round of an earlier day before the job has marked it makes it DONE (late), and the job then leaves it", async () => {
    const area = await newArea(w);
    const id = await plantRound(w, { area, roundOn: `'${addDays(D, -1)}'`, dueAt: "now() - interval '3 hours'" });
    expect((await w.hk.browser.post(`${C}/rounds/${id}/done`, {})).status).toBe(200);
    await runFor(D);
    expect(await states([id])).toEqual({ [id]: "DONE" });
  });
});

describe("the log and the registration", () => {
  it("logs counts only: no area, unit or person", async () => {
    const { area } = await areaWithSlots(D, [{ timeOfDay: "06:00" }]);
    const lines = [];
    const logger = pino({ level: "info" }, { write: (s) => lines.push(s) });
    const counts = await cleaningRoundsJob().handler(runObject(D, new Date(), logger));
    expect(Object.keys(counts).sort()).toEqual(["made", "missed"]);
    const text = lines.join("\n");
    expect(text).toContain("cleaning rounds made");
    for (const secret of [area.name, area.id, area.unit.name, w.unit.id, w.supervisor.staffId]) expect(text).not.toContain(secret);
  });

  it("is in the catalogue as Make today's cleaning rounds at 00:05 with a 120 minute deadline, and the facilities module registers it", () => {
    expect(JOB_CATALOGUE[JOB_NAMES.FACILITIES_CLEANING_ROUNDS]).toMatchObject({ label: "Make today's cleaning rounds", cron: "5 0 * * *", keyKind: "DATE", deadline: { dayOffset: 0, minutes: 120 } });
    expect(JOB_NAMES.FACILITIES_CLEANING_ROUNDS).toBe("facilities.cleaning_rounds");
    expect(createFacilitiesModule().jobs.map((j) => j.name)).toContain(JOB_NAMES.FACILITIES_CLEANING_ROUNDS);
  });

  it("a bad run key is skipped, not run", async () => {
    await expect(cleaningRoundsJob().handler({ ...runObject(D, new Date()), date: "not-a-date" })).rejects.toMatchObject({ code: "CLEANING_ROUNDS_BAD_DATE" });
  });
});
