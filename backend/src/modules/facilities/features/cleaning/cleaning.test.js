// Area cleaning schedules and rounds (slice 33, spec E2): areas and slots (names unique in a unit, the 24 slot limit, the default windows, deactivating and re-activating), rounds read in the
// caller's units only (a guessed id is 404), done (not more than 30 minutes early, Late after the window, once), inspect (never the person who did the round, a Fail makes a linked redo round),
// cancel, extra cleaning (urgent 30 minutes, normal 120, only for the caller's units), the compliance report, the menu counts and the pickers. Rounds that no service makes (a past due time)
// are planted as the owner with the round guard off for that statement. Every file makes its own units, areas and people, and never asserts on a whole table.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { complianceCounts } from "@his/shared/facilities-compliance-rules";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { C, cleaningWorld, key, newArea, newSlot, plantRound, rnd } from "#test/facilities-cleaning-fixtures.js";

let ctx;
let w;
const T = () => ctx.clock.now();
const today = () => hospitalDate(T());
const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
const ahead = (minutes) => new Date(Date.now() + minutes * 60_000);
const sql = (d) => `'${d.toISOString()}'::timestamptz`;
const roundRow = async (id) => (await ownerExec("SELECT state::text AS state, done_by_id::text AS done_by, inspected_by_id::text AS inspected_by, redo_of_id::text AS redo_of FROM fac_clean_round WHERE id = $1::uuid", [id])).rows[0];
const search = async (who, body) => {
  const rows = [];
  let cursor;
  for (let i = 0; i < 50; i += 1) {
    const res = await who.browser.post(`${C}/rounds/search`, { ...body, ...(cursor ? { cursor } : {}) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    rows.push(...res.body.rounds);
    cursor = res.body.nextCursor;
    if (!cursor) return rows;
  }
  throw new Error("too many pages");
};

beforeAll(async () => {
  ctx = await createTestContext();
  w = await cleaningWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

describe("areas", () => {
  it("the supervisor adds an area; the same name in the unit (any case, outer spaces) is a duplicate, in another unit it is not; a repeated key answers the first answer", async () => {
    const name = `Toilets ${rnd()}`;
    const body = { unitId: w.unit.id, name, riskLevel: "HIGH" };
    const k = key();
    const first = await w.supervisor.browser.post(`${C}/areas`, body, k);
    expect(first.status).toBe(201);
    expect(first.body.area).toMatchObject({ name, riskLevel: "HIGH", active: true, version: 0, slots: [], activeSlotCount: 0, unit: { id: w.unit.id } });
    const replay = await w.supervisor.browser.post(`${C}/areas`, body, k);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.area.id).toBe(first.body.area.id);
    expect((await w.supervisor.browser.post(`${C}/areas`, { ...body, name: ` ${name.toLowerCase()} ` }, key())).body.code).toBe("duplicate");
    expect((await w.supervisor.browser.post(`${C}/areas`, { ...body, unitId: w.unit2.id }, key())).status).toBe(201);
  });

  it("only a hospital-wide holder of facilities.cleaning.manage adds or changes an area; an unknown unit is 404", async () => {
    const body = { unitId: w.unit.id, name: `Bays ${rnd()}`, riskLevel: "LOW" };
    for (const who of [w.hk, w.nurse, w.plain, w.quality, w.nursingSup]) expect((await who.browser.post(`${C}/areas`, body, key())).status).toBe(403);
    expect((await w.supervisor.browser.post(`${C}/areas`, { ...body, unitId: "00000000-0000-4000-8000-000000000000" }, key())).status).toBe(404);
    const area = await newArea(w);
    expect((await w.hk.browser.patch(`${C}/areas/${area.id}`, { version: 0, name: "Another name" })).status).toBe(403);
  });

  it("renames, changes the risk level and makes inactive and active again, each with the version shown; a stale version is a conflict", async () => {
    const area = await newArea(w, { riskLevel: "LOW" });
    const a = await w.supervisor.browser.patch(`${C}/areas/${area.id}`, { version: 0, name: `${area.name} renamed`, riskLevel: "HIGH" });
    expect(a.status).toBe(200);
    expect(a.body.area).toMatchObject({ name: `${area.name} renamed`, riskLevel: "HIGH", version: 1 });
    expect((await w.supervisor.browser.patch(`${C}/areas/${area.id}`, { version: 0, active: false })).body.code).toBe("conflict");
    const off = await w.supervisor.browser.patch(`${C}/areas/${area.id}`, { version: 1, active: false });
    expect(off.body.area).toMatchObject({ active: false, version: 2 });
    const listed = (await w.supervisor.browser.get(`${C}/areas?unitId=${w.unit.id}`)).body.areas.map((x) => x.id);
    expect(listed).not.toContain(area.id);
    const all = (await w.supervisor.browser.get(`${C}/areas?unitId=${w.unit.id}&includeInactive=true`)).body.areas.map((x) => x.id);
    expect(all).toContain(area.id);
    expect((await w.supervisor.browser.patch(`${C}/areas/${area.id}`, { version: 2, active: true })).body.area.active).toBe(true);
    expect((await w.supervisor.browser.get(`${C}/areas/00000000-0000-4000-8000-000000000000`)).status).toBe(404);
  });

  it("is read by those who hold facilities.cleaning.read and not by housekeeping or nurses, who only work or ask", async () => {
    const area = await newArea(w);
    for (const who of [w.supervisor, w.quality, w.nursingSup]) expect((await who.browser.get(`${C}/areas/${area.id}`)).body.area.id).toBe(area.id);
    for (const who of [w.hk, w.nurse, w.plain]) expect((await who.browser.get(`${C}/areas/${area.id}`)).status).toBe(403);
  });
});

describe("slots", () => {
  it("get the default window of their kind (60 routine, 240 deep) or the one given, every day by default, and start tomorrow", async () => {
    const area = await newArea(w);
    const routine = (await newSlot(w, area, { timeOfDay: "06:00" })).slot;
    const deep = (await newSlot(w, area, { timeOfDay: "14:00", kind: "DEEP", weekdayMask: 64 })).slot;
    const custom = (await newSlot(w, area, { timeOfDay: "18:30", windowMinutes: 90 })).slot;
    expect(routine).toMatchObject({ windowMinutes: 60, weekdayMask: 127, active: true, kind: "ROUTINE", timeOfDay: "06:00" });
    expect(deep).toMatchObject({ windowMinutes: 240, weekdayMask: 64, kind: "DEEP" });
    expect(custom.windowMinutes).toBe(90);
    const { rows } = await ownerExec("SELECT starts_on::text AS s, public.hospital_today()::text AS t FROM fac_clean_slot WHERE id = $1::uuid", [routine.id]);
    expect(rows[0].s).toBe(addDays(rows[0].t, 1));
    const detail = (await w.supervisor.browser.get(`${C}/areas/${area.id}`)).body.area;
    expect(detail.activeSlotCount).toBe(3);
    expect(detail.slots.map((s) => s.timeOfDay)).toEqual(["06:00", "14:00", "18:30"]);
  });

  it("an area has at most 24 active slots: the 25th is area_slot_limit, and making one inactive frees a place", async () => {
    const area = await newArea(w);
    let last;
    for (let i = 0; i < 24; i += 1) last = (await newSlot(w, area, { timeOfDay: `${String(i).padStart(2, "0")}:15` })).slot;
    const over = await w.supervisor.browser.post(`${C}/areas/${area.id}/slots`, { timeOfDay: "23:45", kind: "ROUTINE" }, key());
    expect(over.status).toBe(409);
    expect(over.body).toMatchObject({ code: "area_slot_limit", limit: 24 });
    expect((await w.supervisor.browser.patch(`${C}/slots/${last.id}`, { version: 0, active: false })).body.slot.active).toBe(false);
    expect((await w.supervisor.browser.post(`${C}/areas/${area.id}/slots`, { timeOfDay: "23:45", kind: "ROUTINE" }, key())).status).toBe(201);
    const again = await w.supervisor.browser.patch(`${C}/slots/${last.id}`, { version: 1, active: true }); // over the limit again
    expect(again.body.code).toBe("area_slot_limit");
  });

  it("a slot is changed with its version, made inactive on its own, and active again starts tomorrow; an inactive area takes no slot", async () => {
    const area = await newArea(w);
    const slot = (await newSlot(w, area, { timeOfDay: "09:00" })).slot;
    const edit = await w.supervisor.browser.patch(`${C}/slots/${slot.id}`, { version: 0, timeOfDay: "09:30", windowMinutes: 45, weekdayMask: 31 });
    expect(edit.body.slot).toMatchObject({ timeOfDay: "09:30", windowMinutes: 45, weekdayMask: 31, version: 1 });
    expect((await w.supervisor.browser.patch(`${C}/slots/${slot.id}`, { version: 0, windowMinutes: 50 })).body.code).toBe("conflict");
    expect((await w.supervisor.browser.patch(`${C}/slots/${slot.id}`, { version: 1, active: false, windowMinutes: 50 })).status).toBe(422);
    const off = await w.supervisor.browser.patch(`${C}/slots/${slot.id}`, { version: 1, active: false });
    expect(off.body.slot.active).toBe(false);
    expect((await w.supervisor.browser.patch(`${C}/slots/${slot.id}`, { version: 2, windowMinutes: 50 })).status).toBe(422); // inactive: make it active to change it
    const on = await w.supervisor.browser.patch(`${C}/slots/${slot.id}`, { version: 2, active: true });
    expect(on.body.slot.active).toBe(true);
    const { rows } = await ownerExec("SELECT starts_on::text AS s, public.hospital_today()::text AS t FROM fac_clean_slot WHERE id = $1::uuid", [slot.id]);
    expect(rows[0].s).toBe(addDays(rows[0].t, 1));
    expect((await w.supervisor.browser.patch(`${C}/areas/${area.id}`, { version: 0, active: false })).status).toBe(200);
    const inInactive = await w.supervisor.browser.post(`${C}/areas/${area.id}/slots`, { timeOfDay: "10:00", kind: "ROUTINE" }, key());
    expect(inInactive.body.code).toBe("area_inactive");
    expect((await w.supervisor.browser.patch(`${C}/slots/${slot.id}`, { version: 3, timeOfDay: "10:00" })).body.code).toBe("area_inactive");
  });

  it("is managed by the supervisor only; a repeated key answers the first slot", async () => {
    const area = await newArea(w);
    const body = { timeOfDay: "11:00", kind: "ROUTINE" };
    const k = key();
    const first = await w.supervisor.browser.post(`${C}/areas/${area.id}/slots`, body, k);
    const replay = await w.supervisor.browser.post(`${C}/areas/${area.id}/slots`, body, k);
    expect(replay.body.slot.id).toBe(first.body.slot.id);
    expect((await w.supervisor.browser.get(`${C}/areas/${area.id}`)).body.area.slots).toHaveLength(1);
    for (const who of [w.hk, w.nurse, w.quality]) expect((await who.browser.post(`${C}/areas/${area.id}/slots`, body, key())).status).toBe(403);
  });
});

describe("rounds are read in the caller's units only", () => {
  it("housekeeping and nurses see their unit's rounds, the supervisor every unit's, and a guessed id outside the unit is 404", async () => {
    const mine = await newArea(w, { unitId: w.unit.id });
    const theirs = await newArea(w, { unitId: w.unit2.id });
    const r1 = await plantRound(w, { area: mine, dueAt: sql(ahead(5)) });
    const r2 = await plantRound(w, { area: theirs, dueAt: sql(ahead(5)) });
    const ids = async (who) => (await search(who, { day: "TODAY" })).map((r) => r.id);
    const hk = await ids(w.hk);
    expect(hk).toContain(r1);
    expect(hk).not.toContain(r2);
    const other = await ids(w.hkOther);
    expect(other).toContain(r2);
    expect(other).not.toContain(r1);
    expect(await ids(w.nurse)).toContain(r1);
    expect(await ids(w.nurse)).not.toContain(r2);
    expect(await ids(w.supervisor)).toEqual(expect.arrayContaining([r1, r2]));
    expect((await w.hkOther.browser.get(`${C}/rounds/${r1}`)).status).toBe(404);
    expect((await w.hk.browser.get(`${C}/rounds/${r1}`)).status).toBe(200);
    expect((await w.hkOther.browser.post(`${C}/rounds/search`, { unitId: w.unit.id })).body.rounds).toEqual([]);
    expect((await w.plain.browser.post(`${C}/rounds/search`, {})).status).toBe(403);
  });

  it("filters by area, state and the Late queue, and orders today's rounds by due time", async () => {
    const area = await newArea(w);
    const late = await plantRound(w, { area, dueAt: sql(ago(120)), windowMinutes: 60 });
    const early = await plantRound(w, { area, dueAt: sql(ago(10)), windowMinutes: 60 });
    const later = await plantRound(w, { area, dueAt: sql(ahead(300)), windowMinutes: 60 });
    const rows = await search(w.supervisor, { day: "TODAY", areaId: area.id });
    expect(rows.map((r) => r.id)).toEqual([late, early, later]);
    expect(rows.map((r) => r.late)).toEqual([true, false, false]);
    expect((await search(w.supervisor, { day: "TODAY", areaId: area.id, queue: "LATE" })).map((r) => r.id)).toEqual([late]);
    expect(await search(w.supervisor, { day: "TODAY", areaId: area.id, state: "DONE" })).toEqual([]);
    expect((await search(w.supervisor, { day: "LAST_7_DAYS", areaId: area.id })).map((r) => r.id).sort()).toEqual([late, early, later].sort());
    expect(await search(w.supervisor, { day: "YESTERDAY", areaId: area.id })).toEqual([]);
  });
});

describe("done", () => {
  it("marks the round done with the person and the database clock, with an optional note; a second time is round_not_due", async () => {
    const area = await newArea(w);
    const id = await plantRound(w, { area, dueAt: sql(ago(5)) });
    const res = await w.hk.browser.post(`${C}/rounds/${id}/done`, { note: "Floor and fittings wiped" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.round).toMatchObject({ state: "DONE", doneBy: { id: w.hk.staffId }, doneNote: "Floor and fittings wiped", late: false, youCan: { done: false, inspect: false, cancel: false } });
    expect(Math.abs(new Date(res.body.round.doneAt).getTime() - Date.now())).toBeLessThan(60_000);
    const twice = await w.hk.browser.post(`${C}/rounds/${id}/done`, {});
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("round_not_due");
  });

  it("is refused more than 30 minutes before the due time (with when it opens), and allowed at 29 minutes before", async () => {
    const area = await newArea(w);
    const soon = await plantRound(w, { area, dueAt: sql(ahead(29)) });
    const far = await plantRound(w, { area, dueAt: sql(ahead(120)) });
    const refused = await w.hk.browser.post(`${C}/rounds/${far}/done`, {});
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("round_window_not_open");
    expect(Math.abs(new Date(refused.body.opensAt).getTime() - (Date.now() + 90 * 60_000))).toBeLessThan(60_000);
    expect((await w.hk.browser.post(`${C}/rounds/${soon}/done`, {})).status).toBe(200);
    expect((await roundRow(far)).state).toBe("DUE");
  });

  it("after the window the round can still be done and counts Late; inside it does not", async () => {
    const area = await newArea(w);
    const late = await plantRound(w, { area, dueAt: sql(ago(90)), windowMinutes: 60 });
    const inside = await plantRound(w, { area, dueAt: sql(ago(50)), windowMinutes: 60 });
    expect((await w.hk.browser.post(`${C}/rounds/${late}/done`, {})).body.round).toMatchObject({ state: "DONE", late: true });
    expect((await w.hk.browser.post(`${C}/rounds/${inside}/done`, {})).body.round).toMatchObject({ state: "DONE", late: false });
  });

  it("is for the housekeeping of the round's unit: another unit's housekeeping gets 404, a nurse (who only asks) and a reader get 403, and the supervisor may", async () => {
    const area = await newArea(w, { unitId: w.unit.id });
    const id = await plantRound(w, { area, dueAt: sql(ago(5)) });
    expect((await w.hkOther.browser.post(`${C}/rounds/${id}/done`, {})).status).toBe(404);
    for (const who of [w.nurse, w.quality, w.plain]) expect((await who.browser.post(`${C}/rounds/${id}/done`, {})).status).toBe(403);
    expect((await roundRow(id)).state).toBe("DUE");
    expect((await w.supervisor.browser.post(`${C}/rounds/${id}/done`, {})).status).toBe(200);
  });

  it("two people marking one round done at once: one wins and the other is round_not_due", async () => {
    const area = await newArea(w);
    const id = await plantRound(w, { area, dueAt: sql(ago(5)) });
    const [a, b] = await Promise.all([w.hk.browser.post(`${C}/rounds/${id}/done`, {}), w.supervisor.browser.post(`${C}/rounds/${id}/done`, {})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409).body.code).toBe("round_not_due");
  });

  it("youCan tells each caller what they may do now", async () => {
    const area = await newArea(w);
    const id = await plantRound(w, { area, dueAt: sql(ago(5)) });
    const can = async (who) => (await who.browser.get(`${C}/rounds/${id}`)).body.round.youCan;
    expect(await can(w.hk)).toEqual({ done: true, inspect: false, cancel: false });
    expect(await can(w.nurse)).toEqual({ done: false, inspect: false, cancel: false });
    expect(await can(w.supervisor)).toEqual({ done: true, inspect: false, cancel: true });
    const far = await plantRound(w, { area, dueAt: sql(ahead(180)) });
    expect((await w.hk.browser.get(`${C}/rounds/${far}`)).body.round.youCan.done).toBe(false);
  });
});

describe("inspect", () => {
  const doneBy = async (who, area) => {
    const id = await plantRound(w, { area, dueAt: sql(ago(5)) });
    expect((await who.browser.post(`${C}/rounds/${id}/done`, {})).status).toBe(200);
    return id;
  };

  it("nobody inspects a round they did: the supervisor who did it is refused (inspect_own_round), a second supervisor may", async () => {
    const area = await newArea(w);
    const id = await doneBy(w.supervisor, area);
    const own = await w.supervisor.browser.post(`${C}/rounds/${id}/inspect`, { result: "PASS" });
    expect(own.status).toBe(403);
    expect(own.body.code).toBe("inspect_own_round");
    expect((await w.supervisor.browser.get(`${C}/rounds/${id}`)).body.round.youCan.inspect).toBe(false);
    expect((await w.supervisor2.browser.get(`${C}/rounds/${id}`)).body.round.youCan.inspect).toBe(true);
    const pass = await w.supervisor2.browser.post(`${C}/rounds/${id}/inspect`, { result: "PASS" });
    expect(pass.status).toBe(200);
    expect(pass.body.round).toMatchObject({ state: "PASSED", inspectedBy: { id: w.supervisor2.staffId }, redoRoundId: null });
    expect(pass.body.redo).toBeNull();
    expect((await roundRow(id)).state).toBe("PASSED");
    expect((await w.supervisor2.browser.post(`${C}/rounds/${id}/inspect`, { result: "PASS" })).body.code).toBe("round_not_due");
  });

  it("a Fail needs a reason and makes a redo round, due now with a 60-minute window, linked both ways; a Pass takes no reason", async () => {
    const area = await newArea(w);
    const id = await doneBy(w.hk, area);
    expect((await w.supervisor.browser.post(`${C}/rounds/${id}/inspect`, { result: "FAIL" })).status).toBe(422);
    expect((await w.supervisor.browser.post(`${C}/rounds/${id}/inspect`, { result: "PASS", reason: "fine" })).status).toBe(422);
    const res = await w.supervisor.browser.post(`${C}/rounds/${id}/inspect`, { result: "FAIL", reason: "Corners and bed rails still dirty" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.round).toMatchObject({ state: "FAILED", inspectionReason: "Corners and bed rails still dirty", redoRoundId: res.body.redo.id });
    expect(res.body.redo).toMatchObject({ kind: "REDO", state: "DUE", windowMinutes: 60, redoOfId: id, slotId: null, area: { id: area.id } });
    expect(Math.abs(new Date(res.body.redo.dueAt).getTime() - Date.now())).toBeLessThan(60_000);
    expect((await roundRow(res.body.redo.id)).redo_of).toBe(id);
    expect((await w.hk.browser.post(`${C}/rounds/${res.body.redo.id}/done`, {})).status).toBe(200); // the redo round is done like any other
  });

  it("only a DONE round is inspected; housekeeping and nurses cannot inspect", async () => {
    const area = await newArea(w);
    const due = await plantRound(w, { area, dueAt: sql(ago(5)) });
    expect((await w.supervisor.browser.post(`${C}/rounds/${due}/inspect`, { result: "PASS" })).body.code).toBe("round_not_due");
    const done = await doneBy(w.hk, area);
    for (const who of [w.hk, w.nurse, w.quality]) expect((await who.browser.post(`${C}/rounds/${done}/inspect`, { result: "PASS" })).status).toBe(403);
  });

  it("an area made inactive after the round was done: a Fail is recorded and no redo round is made", async () => {
    const area = await newArea(w);
    const id = await doneBy(w.hk, area);
    expect((await w.supervisor.browser.patch(`${C}/areas/${area.id}`, { version: 0, active: false })).status).toBe(200);
    const res = await w.supervisor.browser.post(`${C}/rounds/${id}/inspect`, { result: "FAIL", reason: "Still dirty near the sink" });
    expect(res.body.round.state).toBe("FAILED");
    expect(res.body.redo).toBeNull();
  });
});

describe("cancel", () => {
  it("the supervisor cancels a due round with a reason, once; a done round cannot be cancelled; housekeeping cannot", async () => {
    const area = await newArea(w);
    const id = await plantRound(w, { area, dueAt: sql(ahead(60)) });
    expect((await w.hk.browser.post(`${C}/rounds/${id}/cancel`, { reason: "Ward closed today" })).status).toBe(403);
    expect((await w.supervisor.browser.post(`${C}/rounds/${id}/cancel`, { reason: "no" })).status).toBe(422);
    const res = await w.supervisor.browser.post(`${C}/rounds/${id}/cancel`, { reason: "Ward closed for repairs" });
    expect(res.body.round).toMatchObject({ state: "CANCELLED", cancelReason: "Ward closed for repairs", cancelledBy: { id: w.supervisor.staffId } });
    expect((await w.supervisor.browser.post(`${C}/rounds/${id}/cancel`, { reason: "Ward closed again" })).body.code).toBe("round_not_due");
    const done = await plantRound(w, { area, dueAt: sql(ago(5)) });
    await w.hk.browser.post(`${C}/rounds/${done}/done`, {});
    expect((await w.supervisor.browser.post(`${C}/rounds/${done}/cancel`, { reason: "Ward closed today" })).body.code).toBe("round_not_due");
  });
});

describe("extra cleaning", () => {
  it("a nurse asks for an urgent one in their unit: an EXTRA round due now with a 30-minute window, and sees it; a normal one has 120 minutes; a repeated key answers the first", async () => {
    const area = await newArea(w, { unitId: w.unit.id });
    const body = { unitId: w.unit.id, areaId: area.id, urgency: "URGENT", reason: "Blood spill near bed 4" };
    const k = key();
    const res = await w.nurse.browser.post(`${C}/extra`, body, k);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.round).toMatchObject({ kind: "EXTRA", state: "DUE", windowMinutes: 30, urgency: "URGENT", requestReason: "Blood spill near bed 4", requestedBy: { id: w.nurse.staffId }, slotId: null });
    expect(Math.abs(new Date(res.body.round.dueAt).getTime() - Date.now())).toBeLessThan(60_000);
    const replay = await w.nurse.browser.post(`${C}/extra`, body, k);
    expect(replay.body.round.id).toBe(res.body.round.id);
    const normal = await w.nurse.browser.post(`${C}/extra`, { ...body, urgency: "NORMAL" }, key());
    expect(normal.body.round.windowMinutes).toBe(120);
    expect((await search(w.nurse, { day: "TODAY", kind: "EXTRA", areaId: area.id })).map((r) => r.id).sort()).toEqual([res.body.round.id, normal.body.round.id].sort());
    expect((await search(w.hk, { day: "TODAY", kind: "EXTRA", areaId: area.id })).length).toBe(2); // housekeeping of the unit sees them to do them
  });

  it("only for the caller's own units: another unit's nurse gets 404, housekeeping (no request right) and a person with no role 403, an area of another unit 404, an inactive area 409; the supervisor may", async () => {
    const area = await newArea(w, { unitId: w.unit.id });
    const other = await newArea(w, { unitId: w.unit2.id });
    const body = { unitId: w.unit.id, areaId: area.id, urgency: "NORMAL", reason: "Spill in the corridor" };
    expect((await w.nurseOther.browser.post(`${C}/extra`, body, key())).status).toBe(404);
    expect((await w.hk.browser.post(`${C}/extra`, body, key())).status).toBe(403);
    expect((await w.plain.browser.post(`${C}/extra`, body, key())).status).toBe(403);
    expect((await w.nurse.browser.post(`${C}/extra`, { ...body, areaId: other.id }, key())).status).toBe(404);
    expect((await w.nurse.browser.post(`${C}/extra`, { ...body, reason: "no" }, key())).status).toBe(422);
    expect((await w.supervisor.browser.post(`${C}/extra`, body, key())).status).toBe(201);
    await w.supervisor.browser.patch(`${C}/areas/${area.id}`, { version: 0, active: false });
    expect((await w.nurse.browser.post(`${C}/extra`, body, key())).body.code).toBe("area_inactive");
  });
});

describe("the compliance report", () => {
  it("counts rounds once their window has passed (on time, late, missed, open, cancelled, inspected, failed) with the share on time; a round still inside its window is not counted", async () => {
    const unit = w.unit2;
    const area = await newArea(w, { unitId: unit.id });
    const day = today();
    const due = ago(5 * 60);
    const doneOnTime = new Date(due.getTime() + 30 * 60_000);
    const doneLate = new Date(due.getTime() + 3 * 3_600_000);
    const done = (when) => ({ state: "'DONE'", done_at: sql(when), done_by_id: `'${w.hk.staffId}'` });
    const inspected = (state, when, reason = "NULL") => ({ state: `'${state}'`, done_at: sql(when), done_by_id: `'${w.hk.staffId}'`, inspected_at: sql(ahead(0)), inspected_by_id: `'${w.supervisor.staffId}'`, inspection_reason: reason });
    const cancelled = { state: "'CANCELLED'", cancelled_at: "now()", cancelled_by_id: `'${w.supervisor.staffId}'`, cancel_reason: "'Ward closed today'" };
    const set = [
      { dueAt: sql(due), columns: done(doneOnTime) }, // on time
      { dueAt: sql(due), columns: done(doneLate) }, // late
      { dueAt: sql(due), columns: { state: "'MISSED'", missed_at: "now()" } },
      { dueAt: sql(due) }, // open
      { dueAt: sql(due), columns: cancelled },
      { dueAt: sql(due), columns: inspected("PASSED", doneOnTime) },
      { dueAt: sql(due), columns: inspected("FAILED", doneLate, "'Dirty corners'") },
      { dueAt: sql(ahead(180)) }, // not yet counted
    ];
    for (const bits of set) await plantRound(w, { area, ...bits, roundOn: `'${day}'` });
    const res = await w.supervisor.browser.post(`${C}/compliance/report`, { unitId: unit.id, from: day, to: day, groupBy: "RANGE" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const counts = { due: 6, onTime: 2, late: 2, missed: 1, open: 1, cancelled: 1, inspected: 2, inspectionsFailed: 1 };
    expect(res.body.report.rows).toEqual([{ key: "RANGE", area: null, date: null, counts, onTimeSharePercent: 33.3 }]);
    expect(res.body.report.total).toEqual({ counts, onTimeSharePercent: 33.3 });
    expect(res.body.report.unit).toEqual({ id: unit.id, name: expect.any(String) });
    const rounds = (await ownerExec("SELECT state::text AS state, due_at, window_minutes AS \"windowMinutes\", done_at FROM fac_clean_round WHERE area_id = $1::uuid", [area.id])).rows;
    expect(complianceCounts(rounds.map((r) => ({ ...r, dueAt: r.due_at.toISOString(), doneAt: r.done_at?.toISOString() ?? null })), T())).toEqual(counts);
    const byArea = await w.supervisor.browser.post(`${C}/compliance/report`, { unitId: unit.id, from: day, to: day, groupBy: "AREA" });
    expect(byArea.body.report.rows.find((r) => r.area.id === area.id)).toMatchObject({ counts, onTimeSharePercent: 33.3, date: null });
  });

  it("a day whose windows have ended counts every round of it, an open one included; no rounds at all gives zero counts and a null share", async () => {
    const unit = w.unit2;
    const area = await newArea(w, { unitId: unit.id });
    const yesterday = addDays(today(), -1);
    await plantRound(w, { area, roundOn: `'${yesterday}'`, dueAt: sql(ago(26 * 60)) }); // still DUE: not yet closed by the job
    const one = await w.supervisor.browser.post(`${C}/compliance/report`, { unitId: unit.id, from: yesterday, to: yesterday, groupBy: "AREA" });
    expect(one.body.report.rows.find((r) => r.area.id === area.id).counts).toMatchObject({ due: 1, open: 1, onTime: 0 });
    const empty = await newArea(w, { unitId: w.unit.id });
    const none = await w.supervisor.browser.post(`${C}/compliance/report`, { unitId: w.unit.id, from: addDays(today(), -60), to: addDays(today(), -50), groupBy: "AREA" });
    expect(none.body.report.total).toEqual({ counts: { due: 0, onTime: 0, late: 0, missed: 0, open: 0, cancelled: 0, inspected: 0, inspectionsFailed: 0 }, onTimeSharePercent: null });
    expect(none.body.report.rows.find((r) => r.area.id === empty.id)).toMatchObject({ onTimeSharePercent: null });
  });

  it("groups by day and by week (rows start on a Monday), refuses more than 92 days and a reversed range, and is read by the readers only", async () => {
    const from = addDays(today(), -9);
    const days = await w.supervisor.browser.post(`${C}/compliance/report`, { from, to: today(), groupBy: "DAY" });
    expect(days.body.report.rows.map((r) => r.date)).toEqual(Array.from({ length: 10 }, (_, i) => addDays(from, i)));
    const weeks = await w.supervisor.browser.post(`${C}/compliance/report`, { from, to: today(), groupBy: "WEEK" });
    for (const r of weeks.body.report.rows) expect(new Date(`${r.date}T00:00:00Z`).getUTCDay()).toBe(1);
    expect((await w.supervisor.browser.post(`${C}/compliance/report`, { from: addDays(today(), -92), to: today() })).status).toBe(422); // 93 days
    expect((await w.supervisor.browser.post(`${C}/compliance/report`, { from: addDays(today(), -91), to: today() })).status).toBe(200); // 92 days
    expect((await w.supervisor.browser.post(`${C}/compliance/report`, { from: today(), to: addDays(today(), -1) })).status).toBe(422);
    for (const who of [w.quality, w.nursingSup]) expect((await who.browser.post(`${C}/compliance/report`, { from, to: today() })).status).toBe(200);
    for (const who of [w.hk, w.nurse, w.plain]) expect((await who.browser.post(`${C}/compliance/report`, { from, to: today() })).status).toBe(403);
  });
});

describe("the menu counts and the pickers", () => {
  const counts = async (who) => (await who.browser.get(`${C}/counts`)).body;
  it("late rounds count in the caller's units only and rounds waiting for inspection for the supervisor, never the ones they did", async () => {
    const area = await newArea(w, { unitId: w.unit.id });
    const people = { hk: w.hk, other: w.hkOther, sup: w.supervisor, sup2: w.supervisor2, plain: w.plain };
    const snapshot = async () => Object.fromEntries(await Promise.all(Object.entries(people).map(async ([k, who]) => [k, await counts(who)])));
    const before = await snapshot();
    await plantRound(w, { area, dueAt: sql(ago(150)), windowMinutes: 60 });
    const toDo = await plantRound(w, { area, dueAt: sql(ago(5)) });
    expect((await w.supervisor.browser.post(`${C}/rounds/${toDo}/done`, {})).status).toBe(200);
    const after = await snapshot();
    expect(after.hk.lateRounds - before.hk.lateRounds).toBe(1);
    expect(after.other.lateRounds - before.other.lateRounds).toBe(0);
    expect(after.sup.lateRounds - before.sup.lateRounds).toBe(1);
    expect(after.sup.toInspect - before.sup.toInspect).toBe(0); // they did it themselves
    expect(after.sup2.toInspect - before.sup2.toInspect).toBe(1);
    expect(after.hk.toInspect).toBe(0);
    expect(after.plain).toEqual({ lateRounds: 0, toInspect: 0 });
  });

  it("rounds waiting for inspection count the last 7 days (as the inspection queue offers), and the TO_INSPECT queue never lists the caller's own rounds", async () => {
    const area = await newArea(w, { unitId: w.unit.id });
    const before = (await counts(w.supervisor2)).toInspect;
    const done = { state: "'DONE'", done_at: "now()", done_by_id: `'${w.hk.staffId}'` };
    const old = await plantRound(w, { area, roundOn: `'${addDays(today(), -3)}'`, dueAt: sql(ago(5)), columns: done });
    const recent = await plantRound(w, { area, roundOn: `'${addDays(today(), -1)}'`, dueAt: sql(ago(5)), columns: done });
    const mine = await plantRound(w, { area, dueAt: sql(ago(5)), columns: { ...done, done_by_id: `'${w.supervisor2.staffId}'` } });
    expect((await counts(w.supervisor2)).toInspect - before).toBe(2); // yesterday and 3 days ago; not their own
    const ids = (await search(w.supervisor2, { queue: "TO_INSPECT", day: "LAST_7_DAYS", unitId: w.unit.id })).map((r) => r.id);
    expect(ids).toContain(old);
    expect(ids).toContain(recent);
    expect(ids).not.toContain(mine);
  });

  it("the pickers list the caller's units with what they may do, and the active areas of those units", async () => {
    const area = await newArea(w, { unitId: w.unit.id });
    const off = await newArea(w, { unitId: w.unit.id });
    await w.supervisor.browser.patch(`${C}/areas/${off.id}`, { version: 0, active: false });
    const hk = (await w.hk.browser.get(`${C}/lookups`)).body;
    expect(hk.units).toEqual([{ id: w.unit.id, name: expect.any(String), mayWork: true, mayRequest: false }]);
    expect(hk.areas.map((a) => a.id)).toContain(area.id);
    expect(hk.areas.map((a) => a.id)).not.toContain(off.id);
    const nurse = (await w.nurse.browser.get(`${C}/lookups`)).body;
    expect(nurse.units).toEqual([{ id: w.unit.id, name: expect.any(String), mayWork: false, mayRequest: true }]);
    const sup = (await w.supervisor.browser.get(`${C}/lookups`)).body;
    expect(sup.units.map((u) => u.id)).toEqual(expect.arrayContaining([w.unit.id, w.unit2.id]));
    expect(sup.units.find((u) => u.id === w.unit.id)).toMatchObject({ mayWork: true, mayRequest: true });
    expect((await w.plain.browser.get(`${C}/lookups`)).status).toBe(403);
  });
});
