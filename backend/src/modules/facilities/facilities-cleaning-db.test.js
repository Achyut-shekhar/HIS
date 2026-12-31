// The database's own guarantees for cleaning areas, slots and rounds (migration facilities_cleaning, SQLSTATE HIS41), tried directly in SQL as the app role (his_app): the shapes, the unique name
// per unit, the 24 slot limit, a slot starting tomorrow, the round state machine, nobody inspecting a round they did, the early start of 30 minutes, MISSED only for an earlier day, the redo round of
// a FAILED round, the extra round asked for by the signed-in person, the round a slot may make, and no DELETE. Each statement runs in a transaction that is rolled back; the people, areas and
// slots are made through the API first and rounds that no service makes are planted as the owner with the round guard off for that statement.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, testDb } from "#test/helpers.js";
import { cleaningWorld, newArea, newSlot, plantRound, startSlotsEarlier } from "#test/facilities-cleaning-fixtures.js";

let ctx;
let w;
let app;

beforeAll(async () => {
  ctx = await createTestContext();
  w = await cleaningWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 120_000);
afterAll(async () => {
  await app?.end();
  await ctx?.close();
});

/** Runs fn in a transaction as `userId`; the SQLSTATE of the failure, or null when it worked. Always rolled back. */
async function as(userId, fn) {
  await app.query("BEGIN");
  try {
    if (userId) await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}
const q = (sql, params = []) => (c) => c.query(sql, params);
const sup = () => w.supervisor.user.id;
const NOW_AGO = (m) => `now() - interval '${m} minutes'`;
const NOW_AHEAD = (m) => `now() + interval '${m} minutes'`;
const doneAt = (staffId) => ({ state: "'DONE'", done_at: "now()", done_by_id: `'${staffId}'` });

describe("areas", () => {
  it("are added active and new; the name is 3 to 80 characters and unique in the unit (any case); the unit never changes; a change bumps the version; nothing is deleted", async () => {
    const area = await newArea(w);
    const ins = (over = {}) => {
      const v = { unit: w.unit.id, name: `Area ${Math.random().toString(36).slice(2, 8)}`, version: 0, active: true, ...over };
      return q("INSERT INTO fac_clean_area (unit_id, name, risk_level, version, active) VALUES ($1::uuid, $2, 'LOW', $3::int, $4::boolean)", [v.unit, v.name, v.version, v.active]);
    };
    expect(await as(sup(), ins())).toBeNull();
    expect(await as(sup(), ins({ version: 1 }))).toBe("HIS41");
    expect(await as(sup(), ins({ active: false }))).toBe("HIS41");
    expect(await as(sup(), ins({ name: "ab" }))).toBe("23514");
    expect(await as(sup(), ins({ name: area.name.toUpperCase() }))).toBe("23505");
    expect(await as(sup(), ins({ name: ` ${area.name} ` }))).toBe("23505");
    expect(await as(sup(), ins({ name: area.name, unit: w.unit2.id }))).toBeNull();
    expect(await as(null, ins())).toBe("HIS01"); // no user context
    expect(await as(sup(), q("UPDATE fac_clean_area SET name = 'Renamed ward area' WHERE id = $1::uuid", [area.id]))).toBe("HIS41"); // no version bump
    expect(await as(sup(), q("UPDATE fac_clean_area SET name = 'Renamed ward area', version = version + 1 WHERE id = $1::uuid", [area.id]))).toBeNull();
    expect(await as(sup(), q("UPDATE fac_clean_area SET unit_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [area.id, w.unit2.id]))).toBe("42501"); // no column grant
    expect(await as(sup(), q("DELETE FROM fac_clean_area WHERE id = $1::uuid", [area.id]))).toBe("42501");
  });
});

describe("slots", () => {
  it("start tomorrow at the earliest; the time is HH:MM, the days 1 to 127 and the window 15 to 720 minutes", async () => {
    const area = await newArea(w);
    const ins = (over = {}) => {
      const v = { time: "06:00", mask: 127, window: 60, startsOn: "public.hospital_today() + 1", ...over };
      return q(`INSERT INTO fac_clean_slot (area_id, time_of_day, kind, weekday_mask, window_minutes, starts_on) VALUES ($1::uuid, $2, 'ROUTINE', $3::smallint, $4::int, ${v.startsOn})`, [area.id, v.time, v.mask, v.window]);
    };
    expect(await as(sup(), ins())).toBeNull();
    expect(await as(sup(), ins({ startsOn: "public.hospital_today()" }))).toBe("HIS41"); // a slot added today makes its first round tomorrow
    expect(await as(sup(), ins({ time: "24:00" }))).toBe("23514");
    expect(await as(sup(), ins({ time: "6:00" }))).toBe("23514");
    expect(await as(sup(), ins({ mask: 0 }))).toBe("23514");
    expect(await as(sup(), ins({ mask: 128 }))).toBe("23514");
    expect(await as(sup(), ins({ window: 14 }))).toBe("23514");
    expect(await as(sup(), ins({ window: 721 }))).toBe("23514");
    expect(await as(sup(), ins({ window: 15 }))).toBeNull();
    expect(await as(sup(), ins({ window: 720 }))).toBeNull();
  });

  it("an area has at most 24 active slots, an inactive area takes none, and making a slot active again starts it tomorrow", async () => {
    const area = await newArea(w);
    let last;
    for (let i = 0; i < 24; i += 1) last = (await newSlot(w, area, { timeOfDay: `${String(i).padStart(2, "0")}:10` })).slot;
    const ins = q("INSERT INTO fac_clean_slot (area_id, time_of_day, kind, weekday_mask, window_minutes, starts_on) VALUES ($1::uuid, '23:50', 'ROUTINE', 127, 60, public.hospital_today() + 1)", [area.id]);
    expect(await as(sup(), ins)).toBe("HIS41");
    // Two slots added together (the area row is locked): the count is taken one after the other, so the second sees the first.
    const free = await newArea(w);
    for (let i = 0; i < 23; i += 1) await newSlot(w, free, { timeOfDay: `${String(i).padStart(2, "0")}:20` });
    const add = (c) => c.query("INSERT INTO fac_clean_slot (area_id, time_of_day, kind, weekday_mask, window_minutes, starts_on) VALUES ($1::uuid, '23:55', 'ROUTINE', 127, 60, public.hospital_today() + 1)", [free.id]);
    expect(await as(sup(), async (c) => { await add(c); await add(c); })).toBe("HIS41");
    expect(await as(sup(), add)).toBeNull();
    expect((await w.supervisor.browser.patch(`/api/v1/facilities/cleaning/slots/${last.id}`, { version: 0, active: false })).status).toBe(200);
    const react = (startsOn) => q(`UPDATE fac_clean_slot SET active = true, starts_on = ${startsOn}, version = version + 1 WHERE id = $1::uuid`, [last.id]);
    expect(await as(sup(), react("public.hospital_today()"))).toBe("HIS41");
    expect(await as(sup(), react("public.hospital_today() + 1"))).toBeNull();
    expect(await as(sup(), q("UPDATE fac_clean_slot SET starts_on = public.hospital_today() - 5, version = version + 1 WHERE id = $1::uuid", [last.id]))).toBe("HIS41"); // not when it stays inactive
    const off = await newArea(w);
    await w.supervisor.browser.patch(`/api/v1/facilities/cleaning/areas/${off.id}`, { version: 0, active: false });
    const inInactive = q("INSERT INTO fac_clean_slot (area_id, time_of_day, kind, weekday_mask, window_minutes, starts_on) VALUES ($1::uuid, '07:00', 'ROUTINE', 127, 60, public.hospital_today() + 1)", [off.id]);
    expect(await as(sup(), inInactive)).toBe("HIS41");
  });
});

describe("making a round", () => {
  it("a slot makes only the round it should: of an active slot of the area that has started, on a day of its mask, at its time with its window; one per slot and day", async () => {
    const area = await newArea(w);
    const slot = (await newSlot(w, area, { timeOfDay: "06:00", windowMinutes: 45 })).slot;
    const other = await newArea(w);
    const make = (over = {}) => {
      const v = { slot: slot.id, area: area.id, kind: "ROUTINE", on: "public.hospital_today()", due: "(public.hospital_today()::timestamp + time '06:00') AT TIME ZONE 'Asia/Kolkata'", window: 45, ...over };
      return q(`INSERT INTO fac_clean_round (slot_id, area_id, kind, round_on, due_at, window_minutes) VALUES ($1::uuid, $2::uuid, '${v.kind}', ${v.on}, ${v.due}, $3::int)`, [v.slot, v.area, v.window]);
    };
    expect(await as(null, make())).toBe("HIS01");
    expect(await as(sup(), make())).toBe("HIS41"); // the slot starts tomorrow
    await startSlotsEarlier(area.id);
    expect(await as(sup(), make())).toBeNull();
    expect(await as(sup(), make({ window: 60 }))).toBe("HIS41");
    expect(await as(sup(), make({ due: "(public.hospital_today()::timestamp + time '06:30') AT TIME ZONE 'Asia/Kolkata'" }))).toBe("HIS41");
    expect(await as(sup(), make({ due: "(public.hospital_today()::timestamp + time '06:00') AT TIME ZONE 'UTC'" }))).toBe("HIS41"); // the due instant is hospital time (IST), not UTC
    expect(await as(sup(), make({ area: other.id }))).toBe("HIS41"); // a slot of another area
    expect(await as(sup(), make({ kind: "DEEP" }))).toBe("HIS41"); // the slot's kind
    expect(await as(sup(), make({ on: "public.hospital_today() + 1", due: "(public.hospital_today()::timestamp + interval '1 day' + time '06:00') AT TIME ZONE 'Asia/Kolkata'" }))).toBe("HIS41"); // not tomorrow's
    expect(await as(sup(), async (c) => { await make()(c); await make()(c); })).toBe("23505"); // one round per slot and day
    const mondayOnly = (await newSlot(w, area, { timeOfDay: "08:00", weekdayMask: 1 })).slot;
    await startSlotsEarlier(area.id);
    const onMonday = (day) => q(`INSERT INTO fac_clean_round (slot_id, area_id, kind, round_on, due_at, window_minutes) VALUES ($1::uuid, $2::uuid, 'ROUTINE', $3::date, ($3::date::timestamp + time '08:00') AT TIME ZONE 'Asia/Kolkata', 60)`, [mondayOnly.id, area.id, day]);
    const { rows } = await app.query("SELECT d::date::text AS d FROM generate_series(public.hospital_today() - 6, public.hospital_today(), '1 day') d");
    for (const { d } of rows) {
      const isMonday = new Date(`${d}T00:00:00Z`).getUTCDay() === 1;
      expect(await as(sup(), onMonday(d)), d).toBe(isMonday ? null : "HIS41");
    }
    const off = await newArea(w);
    const offSlot = (await newSlot(w, off, { timeOfDay: "06:00", windowMinutes: 45 })).slot;
    await startSlotsEarlier(off.id);
    await w.supervisor.browser.patch(`/api/v1/facilities/cleaning/areas/${off.id}`, { version: 0, active: false });
    expect(await as(sup(), make({ slot: offSlot.id, area: off.id }))).toBe("HIS41"); // an inactive area takes no new round
  });

  it("an extra cleaning is asked for by the signed-in person, due now, with the window of its urgency; a redo round follows a FAILED round of the same area, due now for 60 minutes", async () => {
    const area = await newArea(w);
    const extra = (over = {}) => {
      const v = { by: w.nurse.staffId, urgency: "URGENT", window: 30, due: "now()", ...over };
      return q(
        `INSERT INTO fac_clean_round (area_id, kind, round_on, due_at, window_minutes, requested_at, requested_by_id, urgency, request_reason)
         VALUES ($1::uuid, 'EXTRA', public.hospital_today(), ${v.due}, $2::int, now(), $3::uuid, $4::fac_clean_urgency, 'Spill near bed 4')`,
        [area.id, v.window, v.by, v.urgency],
      );
    };
    expect(await as(w.nurse.user.id, extra())).toBeNull();
    expect(await as(w.nurse.user.id, extra({ urgency: "NORMAL", window: 120 }))).toBeNull();
    expect(await as(w.nurse.user.id, extra({ window: 120 }))).toBe("HIS41");
    expect(await as(w.nurse.user.id, extra({ by: w.hk.staffId }))).toBe("HIS41"); // someone else's name
    expect(await as(w.nurse.user.id, extra({ due: NOW_AHEAD(5) }))).toBe("HIS41");
    expect(await as(w.nurse.user.id, extra({ due: NOW_AGO(5) }))).toBe("HIS41");
    const done = await plantRound(w, { area, dueAt: NOW_AGO(10), columns: doneAt(w.hk.staffId) });
    const failed = await plantRound(w, {
      area,
      dueAt: NOW_AGO(10),
      columns: { ...doneAt(w.hk.staffId), state: "'FAILED'", inspected_at: "now()", inspected_by_id: `'${w.supervisor.staffId}'`, inspection_reason: "'Dirty corners'" },
    });
    const redo = (of, over = {}) => {
      const v = { area: area.id, window: 60, ...over };
      return q(`INSERT INTO fac_clean_round (area_id, kind, round_on, due_at, window_minutes, redo_of_id) VALUES ($1::uuid, 'REDO', public.hospital_today(), now(), $2::int, $3::uuid)`, [v.area, v.window, of]);
    };
    expect(await as(sup(), redo(failed))).toBeNull();
    expect(await as(sup(), redo(done))).toBe("HIS41"); // not failed
    expect(await as(sup(), redo(failed, { window: 30 }))).toBe("HIS41");
    expect(await as(sup(), redo(failed, { area: (await newArea(w)).id }))).toBe("HIS41"); // another area
    expect(await as(sup(), async (c) => { await redo(failed)(c); await redo(failed)(c); })).toBe("23505"); // one redo round per failed round
  });
});

describe("the state machine", () => {
  const upd = (id, set) => q(`UPDATE fac_clean_round SET ${set} WHERE id = $1::uuid`, [id]);
  const setDone = (staffId, extra = "") => `state = 'DONE', done_at = now(), done_by_id = '${staffId}'${extra}`;

  it("DUE goes to DONE (by the signed-in person, now, from 30 minutes before it is due), MISSED (an earlier day only) or CANCELLED (with its reason); nothing else", async () => {
    const area = await newArea(w);
    const soon = await plantRound(w, { area, dueAt: NOW_AHEAD(29) });
    const far = await plantRound(w, { area, dueAt: NOW_AHEAD(31) });
    const past = await plantRound(w, { area, dueAt: NOW_AGO(300) });
    expect(await as(w.hk.user.id, upd(soon, setDone(w.hk.staffId)))).toBeNull();
    expect(await as(w.hk.user.id, upd(far, setDone(w.hk.staffId)))).toBe("HIS41"); // more than 30 minutes early
    expect(await as(w.hk.user.id, upd(past, setDone(w.hk.staffId)))).toBeNull(); // late is allowed
    expect(await as(w.hk.user.id, upd(past, setDone(w.supervisor.staffId)))).toBe("HIS41"); // someone else's name
    expect(await as(w.hk.user.id, upd(past, `state = 'DONE', done_at = now() - interval '1 minute', done_by_id = '${w.hk.staffId}'`))).toBe("HIS41"); // the done time is now
    expect(await as(w.hk.user.id, upd(past, `state = 'DONE', done_at = now() + interval '1 hour', done_by_id = '${w.hk.staffId}'`))).toBe("HIS41");
    expect(await as(w.hk.user.id, upd(past, "state = 'PASSED'"))).not.toBeNull();
    expect(await as(sup(), upd(soon, `state = 'CANCELLED', cancelled_at = now(), cancelled_by_id = '${w.supervisor.staffId}', cancel_reason = 'Ward closed today'`))).toBeNull();
    expect(await as(sup(), upd(soon, `state = 'CANCELLED', cancelled_at = now(), cancelled_by_id = '${w.supervisor2.staffId}', cancel_reason = 'Ward closed today'`))).toBe("HIS41");
    expect(await as(sup(), upd(soon, "state = 'CANCELLED', cancelled_at = now(), cancelled_by_id = NULL, cancel_reason = 'Ward closed today'"))).toBe("HIS41");
    expect(await as(sup(), upd(soon, `state = 'CANCELLED', cancelled_at = now(), cancelled_by_id = '${w.supervisor.staffId}', cancel_reason = 'no'`))).toBe("23514");
  });

  it("MISSED only by the job (the system user), for a round of a day before hospital_today() whose window has ended; a round of today is never missed, a person never marks one", async () => {
    const area = await newArea(w);
    const today = await plantRound(w, { area, dueAt: NOW_AGO(300) });
    const yesterday = await plantRound(w, { area, roundOn: "public.hospital_today() - 1", dueAt: NOW_AGO(26 * 60) });
    const miss = "state = 'MISSED', missed_at = now()";
    expect(await as(null, upd(today, miss))).toBe("HIS01");
    expect(await as(w.supervisor.user.id, upd(today, miss))).toBe("HIS41");
    expect(await as(w.supervisor.user.id, upd(yesterday, miss))).toBe("HIS41"); // a person never
    expect(await as(SYSTEM_USER_ID, upd(today, miss))).toBe("HIS41");
    expect(await as(SYSTEM_USER_ID, upd(yesterday, miss))).toBeNull();
    expect(await as(SYSTEM_USER_ID, upd(yesterday, "state = 'MISSED', missed_at = now() + interval '1 hour'"))).toBe("HIS41");
    const open = await plantRound(w, { area, roundOn: "public.hospital_today() - 1", dueAt: NOW_AGO(10), windowMinutes: 90 }); // its window runs on
    expect(await as(SYSTEM_USER_ID, upd(open, miss))).toBe("HIS41");
  });

  it("nobody inspects a round they did: the doer is refused as the inspector, another person is accepted, and only in their own name", async () => {
    const area = await newArea(w);
    const id = await plantRound(w, { area, dueAt: NOW_AGO(10), columns: doneAt(w.supervisor.staffId) });
    const pass = (by) => upd(id, `state = 'PASSED', inspected_at = now(), inspected_by_id = '${by}'`);
    expect(await as(sup(), pass(w.supervisor.staffId))).toBe("HIS41"); // their own round
    expect(await as(w.supervisor2.user.id, pass(w.supervisor.staffId))).toBe("HIS41"); // naming the doer as inspector
    expect(await as(w.supervisor2.user.id, pass(w.supervisor2.staffId))).toBeNull();
    expect(await as(w.supervisor2.user.id, upd(id, `state = 'FAILED', inspected_at = now(), inspected_by_id = '${w.supervisor2.staffId}'`))).toBe("23514"); // a Fail has its reason
    expect(await as(w.supervisor2.user.id, upd(id, `state = 'FAILED', inspected_at = now(), inspected_by_id = '${w.supervisor2.staffId}', inspection_reason = 'Dirty corners'`))).toBeNull();
    expect(await as(w.supervisor2.user.id, upd(id, `state = 'PASSED', inspected_at = now(), inspected_by_id = '${w.supervisor2.staffId}', done_by_id = '${w.supervisor2.staffId}'`))).toBe("HIS41"); // an inspection rewrites nothing of what was done
  });

  it("finished rounds never change, DONE does not go back, and what a round was made with is closed to the app role", async () => {
    const area = await newArea(w);
    const finished = await plantRound(w, { area, dueAt: NOW_AGO(10), columns: { ...doneAt(w.hk.staffId), state: "'PASSED'", inspected_at: "now()", inspected_by_id: `'${w.supervisor.staffId}'` } });
    const done = await plantRound(w, { area, dueAt: NOW_AGO(10), columns: doneAt(w.hk.staffId) });
    expect(await as(sup(), upd(finished, "done_note = 'Edited later'"))).toBe("HIS41");
    expect(await as(sup(), upd(finished, "state = 'FAILED', inspection_reason = 'Dirty corners'"))).toBe("HIS41");
    expect(await as(sup(), upd(done, "state = 'DUE', done_at = NULL, done_by_id = NULL"))).toBe("HIS41");
    expect(await as(sup(), upd(done, `state = 'CANCELLED', cancelled_at = now(), cancelled_by_id = '${w.supervisor.staffId}', cancel_reason = 'Ward closed today'`))).toBe("HIS41");
    expect(await as(sup(), upd(done, "done_note = 'Edited later'"))).toBe("HIS41"); // a round change moves its state
    for (const col of ["due_at = now()", "window_minutes = 30", "round_on = public.hospital_today() - 1", "kind = 'DEEP'", "area_id = area_id", "slot_id = NULL"]) {
      expect(await as(sup(), upd(done, col)), col).toBe("42501");
    }
    expect(await as(sup(), q("DELETE FROM fac_clean_round WHERE id = $1::uuid", [done]))).toBe("42501");
    expect(await as(sup(), q("DELETE FROM fac_clean_slot WHERE area_id = $1::uuid", [area.id]))).toBe("42501");
  });

  it("a DONE round without its person is refused (the guard says it before the CHECK), as is a DUE round given a done time without moving", async () => {
    const area = await newArea(w);
    const id = await plantRound(w, { area, dueAt: NOW_AGO(10) });
    expect(await as(w.hk.user.id, upd(id, "state = 'DONE', done_at = now()"))).toBe("HIS41");
    expect(await as(w.hk.user.id, upd(id, "done_at = now()"))).toBe("HIS41"); // a round change moves its state
  });
});
