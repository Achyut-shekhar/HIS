// Biomedical waste (slice 33, spec E3): recording (the unit scope, the back-date rule at 10:00, the weight conversion at its edges, bags 1 to 999), correcting (the recorder or the in-charge only, never
// after a handover, the replacement linked), the waiting list with the 48-hour flag exactly at 48 hours, the operators, the handover (every waiting entry recorded before it started, entries left out with
// a reason, one line per category, two at once take each entry once, an entry recorded while it runs stays waiting, the authorisation valid on the handover day, the number taken last), the operator's
// weight added once with the 5% flag at its edge, the reports, and other units' entries a 404 and absent from every list. The database date is pinned to the app clock's day (movableDbToday) so no
// run depends on midnight; the file never asserts on a whole table (it clears what earlier files left waiting before its handover tests).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, financialYearLabel, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { createClock, createTestContext, ownerClient, ownerExec } from "#test/helpers.js";
import { movableDbToday } from "#test/db-today.js";
import { flushWaiting, key, newEntry, newOperator, plantEntry, rnd, W, wasteWorld } from "#test/facilities-waste-fixtures.js";

let ctx;
let w;
let dbToday;
let t0;
let today;
const FAR = "2099-12-31";
const NIL = "00000000-0000-4000-8000-000000000000";
const at = (hh, mm = 0, ss = 0, ms = 0) => new Date(startOfHospitalDay(today).getTime() + (((hh * 60 + mm) * 60 + ss) * 1000 + ms));

beforeAll(async () => {
  t0 = Date.now();
  today = hospitalDate(new Date(t0));
  dbToday = await movableDbToday();
  await dbToday.set(today);
  ctx = await createTestContext({ clock: createClock(t0) });
  w = await wasteWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});

const post = (who, path, body, k = key()) => who.browser.post(`${W}${path}`, body, k);
const search = async (who, body) => {
  const rows = [];
  let cursor;
  for (let i = 0; i < 50; i += 1) {
    const res = await who.browser.post(`${W}/entries/search`, { ...body, ...(cursor ? { cursor } : {}) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    rows.push(...res.body.entries);
    cursor = res.body.nextCursor;
    if (!cursor) return rows;
  }
  throw new Error("too many pages");
};
const entryRow = async (id) => (await ownerExec("SELECT voided_at, handover_id::text AS handover_id, replaces_id::text AS replaces_id, grams FROM fac_waste_entry WHERE id = $1::uuid", [id])).rows[0];

describe("recording", () => {
  it("a nurse records bags for their unit: the weight is kept in grams, the recorder is the session's, a repeated key answers the first answer", async () => {
    const body = { unitId: w.unit.id, date: today, category: "RED", bags: 3, weightKg: "1.250" };
    const k = key();
    const first = await post(w.nurse, "/entries", body, k);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.entry).toMatchObject({ unit: { id: w.unit.id }, date: today, category: "RED", bags: 3, grams: 1250, status: "WAITING", flags: [], recordedBy: { id: w.nurse.staffId }, youCan: { correct: true } });
    const replay = await post(w.nurse, "/entries", body, k);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.entry.id).toBe(first.body.entry.id);
    expect((await post(w.hk, "/entries", { ...body, category: "BLUE" })).status).toBe(201); // housekeeping records for its unit too
    expect((await post(w.incharge, "/entries", { ...body, unitId: w.unit2.id })).status).toBe(201); // the in-charge for any unit
  });

  it("is refused for a unit outside the caller's (404), without the permission (403), to a read-only role (403) and for an unknown unit (404); the request takes no staff id, no state and no price", async () => {
    const body = { unitId: w.unit.id, date: today, category: "YELLOW", bags: 1, weightKg: "1" };
    expect((await post(w.nurseOther, "/entries", body)).status).toBe(404);
    expect((await post(w.plain, "/entries", body)).status).toBe(403);
    expect((await post(w.quality, "/entries", body)).status).toBe(403);
    expect((await post(w.nurse, "/entries", { ...body, unitId: NIL })).status).toBe(404);
    for (const extra of [{ recordedById: w.nurse.staffId }, { grams: 5 }, { status: "HANDED_OVER" }, { amountPaise: 5 }]) expect((await post(w.nurse, "/entries", { ...body, ...extra })).status).toBe(422);
    expect((await w.nurse.browser.post(`${W}/entries`, body)).status).toBe(400); // no Idempotency-Key
  });

  it("converts kilograms to grams strictly: 0.001 and 200 are accepted; 0, 200.001, four decimals, a comma, a sign, an exponent and a number are not; bags run 1 to 999", async () => {
    const base = { unitId: w.unit.id, date: today, category: "WHITE", bags: 1 };
    const ok = async (weightKg) => (await post(w.nurse, "/entries", { ...base, weightKg })).body.entry?.grams;
    expect(await ok("0.001")).toBe(1);
    expect(await ok("200")).toBe(200_000);
    expect(await ok("0.1")).toBe(100);
    expect(await ok("12.345")).toBe(12_345);
    for (const bad of ["0", "0.000", "200.001", "2.5000", "1,5", "-1", "+1", "1e2", " 1", ".5", "5.", "00.5", "", 2.5, null]) {
      const res = await post(w.nurse, "/entries", { ...base, weightKg: bad });
      expect(res.status, String(bad)).toBe(422);
    }
    for (const bags of [0, 1000, -1, 1.5, "2", null]) expect((await post(w.nurse, "/entries", { ...base, weightKg: "1", bags })).status, String(bags)).toBe(422);
    expect((await post(w.nurse, "/entries", { ...base, weightKg: "1", bags: 999 })).status).toBe(201);
    expect((await post(w.nurse, "/entries", { ...base, weightKg: "1", bags: 1 })).status).toBe(201);
  });

  it("dates: today always, tomorrow never, yesterday only until 10:00 hospital time (09:59:59.999 yes, 10:00:00.000 no), two days ago never", async () => {
    const body = { unitId: w.unit.id, category: "YELLOW", bags: 1, weightKg: "1" };
    const yesterday = addDays(today, -1);
    try {
      ctx.clock.set(at(9, 59, 59, 999));
      expect((await post(w.nurse, "/entries", { ...body, date: yesterday })).status).toBe(201);
      ctx.clock.set(at(10, 0, 0, 0));
      const late = await post(w.nurse, "/entries", { ...body, date: yesterday });
      expect(late.status).toBe(422);
      expect(late.body).toMatchObject({ code: "waste_date_not_allowed", reason: "TOO_OLD" });
      expect((await post(w.nurse, "/entries", { ...body, date: today })).status).toBe(201);
      const future = await post(w.nurse, "/entries", { ...body, date: addDays(today, 1) });
      expect(future.status).toBe(422);
      expect(future.body.reason).toBe("IN_THE_FUTURE");
      ctx.clock.set(at(0, 0, 0, 0));
      expect((await post(w.nurse, "/entries", { ...body, date: addDays(today, -2) })).body.reason).toBe("TOO_OLD");
    } finally {
      ctx.clock.set(t0);
    }
  });
});

describe("correcting", () => {
  it("the recorder voids the entry with a reason and records the corrected one, both kept and linked; the voided one is not waiting any more", async () => {
    const e = await newEntry(w, { bags: 4, weightKg: "3" });
    const res = await post(w.nurse, `/entries/${e.id}/correct`, { reason: "Weighed twice by mistake", category: "YELLOW", bags: 4, weightKg: "1.5" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.voided).toMatchObject({ id: e.id, status: "VOIDED", voidReason: "Weighed twice by mistake", voidedBy: { id: w.nurse.staffId }, replacedById: res.body.entry.id, youCan: { correct: false } });
    expect(res.body.entry).toMatchObject({ status: "WAITING", grams: 1500, bags: 4, replacesId: e.id, unit: { id: w.unit.id }, date: e.date, recordedBy: { id: w.nurse.staffId } });
    expect((await entryRow(e.id)).voided_at).not.toBeNull();
    const again = await post(w.nurse, `/entries/${e.id}/correct`, { reason: "Trying again later", category: "RED", bags: 1, weightKg: "1" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("conflict");
    const listed = (await search(w.nurse, { unitId: w.unit.id, status: "WAITING" })).map((x) => x.id);
    expect(listed).toContain(res.body.entry.id);
    expect(listed).not.toContain(e.id);
    expect((await search(w.nurse, { unitId: w.unit.id, status: "VOIDED" })).map((x) => x.id)).toContain(e.id);
  });

  it("a third person is refused (403 waste_entry_not_yours); the in-charge may correct any entry; another unit's entry is a 404; the reason is 5 to 300 characters", async () => {
    const e = await newEntry(w, {});
    const body = { reason: "Wrong category chosen", category: "RED", bags: 2, weightKg: "2.5" };
    const third = await post(w.nurse2, `/entries/${e.id}/correct`, body);
    expect(third.status).toBe(403);
    expect(third.body.code).toBe("waste_entry_not_yours");
    expect((await entryRow(e.id)).voided_at).toBeNull();
    expect((await post(w.nurseOther, `/entries/${e.id}/correct`, body)).status).toBe(404);
    expect((await post(w.plain, `/entries/${e.id}/correct`, body)).status).toBe(403);
    expect((await post(w.nurse, `/entries/${e.id}/correct`, { ...body, reason: "no" })).status).toBe(422);
    expect((await post(w.nurse, `/entries/${e.id}/correct`, { ...body, reason: "x".repeat(301) })).status).toBe(422);
    expect((await post(w.nurse, `/entries/${e.id}/correct`, { ...body, unitId: w.unit2.id })).status).toBe(422);
    const mine = await post(w.incharge, `/entries/${e.id}/correct`, body);
    expect(mine.status, JSON.stringify(mine.body)).toBe(201);
    expect(mine.body.entry.recordedBy.id).toBe(w.incharge.staffId);
    expect((await post(w.nurse, `/entries/${NIL}/correct`, body)).status).toBe(404);
  });

  it("a repeated key answers the first answer and corrects once", async () => {
    const e = await newEntry(w, {});
    const k = key();
    const body = { reason: "Counted one bag too many", category: "YELLOW", bags: 1, weightKg: "1" };
    const first = await post(w.nurse, `/entries/${e.id}/correct`, body, k);
    const replay = await post(w.nurse, `/entries/${e.id}/correct`, body, k);
    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.entry.id).toBe(first.body.entry.id);
    expect(replay.body.voided.id).toBe(e.id);
  });
});

describe("waiting, the 48-hour flag and the unit scope", () => {
  it("an entry exactly 48 hours old is not flagged, one second more is; the list, the waiting rows and the counts agree", async () => {
    const unit = w.unit2;
    const hours48 = 48 * 3_600_000;
    const exact = await plantEntry({ unitId: unit.id, staffId: w.nurseOther.staffId, category: "YELLOW", bags: 2, grams: 2000, recordedAt: new Date(ctx.clock.now().getTime() - hours48) });
    const over = await plantEntry({ unitId: unit.id, staffId: w.nurseOther.staffId, category: "BLUE", bags: 1, grams: 500, recordedAt: new Date(ctx.clock.now().getTime() - hours48 - 1000) });
    const byId = Object.fromEntries((await search(w.nurseOther, { unitId: unit.id, status: "WAITING" })).map((e) => [e.id, e]));
    expect(byId[exact]).toMatchObject({ flags: [], ageHours: 48 });
    expect(byId[over]).toMatchObject({ flags: ["OVER_48_HOURS"], ageHours: 48 });
    const flagged = (await search(w.nurseOther, { unitId: unit.id, over48Only: true })).map((e) => e.id);
    expect(flagged).toContain(over);
    expect(flagged).not.toContain(exact);
    const rows = (await w.nurseOther.browser.get(`${W}/waiting`)).body.rows;
    expect(rows.find((r) => r.unit.id === unit.id && r.category === "BLUE").flags).toEqual(["OVER_48_HOURS"]);
    expect(rows.find((r) => r.unit.id === unit.id && r.category === "YELLOW").flags).toEqual([]);
    const counts = (await w.nurseOther.browser.get(`${W}/counts`)).body;
    expect(counts.over48).toBeGreaterThanOrEqual(1);
    expect(counts.waiting).toBeGreaterThanOrEqual(counts.over48 + 1);
    expect((await w.incharge.browser.get(`${W}/counts`)).body.over48).toBeGreaterThanOrEqual(counts.over48);
  });

  it("another unit's entries are absent from lists, waiting rows, counts and lookups for a nurse; a correction of one is a 404", async () => {
    const mine = await newEntry(w, { category: "RED" });
    const theirs = await newEntry(w, { unitId: w.unit2.id, category: "RED" }, w.nurseOther);
    const seen = (await search(w.nurse, { status: "ALL" })).map((e) => e.id);
    expect(seen).toContain(mine.id);
    expect(seen).not.toContain(theirs.id);
    expect((await search(w.nurse, { unitId: w.unit2.id, status: "ALL" })).length).toBe(0);
    expect((await w.nurse.browser.get(`${W}/waiting`)).body.rows.every((r) => r.unit.id === w.unit.id)).toBe(true);
    expect((await search(w.incharge, { status: "ALL", unitId: w.unit2.id })).map((e) => e.id)).toContain(theirs.id);
    const lookups = (await w.nurse.browser.get(`${W}/lookups`)).body;
    expect(lookups.units.map((u) => u.id)).toEqual([w.unit.id]);
    expect(lookups.units[0].mayRecord).toBe(true);
    expect(lookups.operators).toEqual([]);
    expect((await w.incharge.browser.get(`${W}/lookups`)).body.units.map((u) => u.id)).toEqual(expect.arrayContaining([w.unit.id, w.unit2.id]));
    expect((await post(w.nurse, "/report/daily", { from: today, to: today })).status).toBe(403); // a nurse has no waste.read
    expect((await w.plain.browser.get(`${W}/waiting`)).status).toBe(403);
    expect((await w.plain.browser.get(`${W}/counts`)).body).toEqual({ over48: 0, waiting: 0 });
    expect((await post(w.nurse, `/entries/${theirs.id}/correct`, { reason: "Not my unit at all", category: "RED", bags: 1, weightKg: "1" })).status).toBe(404);
  });

  it("the search takes both dates or neither, up to 92 days", async () => {
    expect((await post(w.nurse, "/entries/search", { from: today })).status).toBe(422);
    expect((await post(w.nurse, "/entries/search", { from: addDays(today, -93), to: today })).status).toBe(422);
    expect((await post(w.nurse, "/entries/search", { from: today, to: today, status: "ALL" })).status).toBe(200);
  });
});

describe("operators", () => {
  it("the in-charge adds, edits and makes an operator inactive; the authorisation number is unique (any case); a stale version is a conflict; nobody else may", async () => {
    const no = `AUTH-${rnd()}`;
    const body = { name: "Sunrise Waste Carriers", authorisationNo: no, authorisedUntil: FAR, phone: "+91 135 2700000" };
    const k = key();
    const first = await post(w.incharge, "/operators", body, k);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.operator).toMatchObject({ name: body.name, authorisationNo: no, authorisedUntil: FAR, authorisationEnded: false, active: true, version: 0 });
    expect((await post(w.incharge, "/operators", body, k)).headers["idempotent-replayed"]).toBe("true");
    const dup = await post(w.incharge2, "/operators", { ...body, authorisationNo: ` ${no.toLowerCase()} ` });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("duplicate");
    for (const who of [w.nurse, w.plain, w.quality, w.hk]) {
      expect((await post(who, "/operators", { ...body, authorisationNo: `AUTH-${rnd()}` })).status).toBe(403);
      expect((await who.browser.get(`${W}/operators`)).status).toBe(403);
    }
    const id = first.body.operator.id;
    const edit = await w.incharge.browser.patch(`${W}/operators/${id}`, { version: 0, name: "Sunrise Carriers", authorisedUntil: addDays(today, -1) });
    expect(edit.status).toBe(200);
    expect(edit.body.operator).toMatchObject({ name: "Sunrise Carriers", version: 1, authorisationEnded: true });
    expect((await w.incharge.browser.patch(`${W}/operators/${id}`, { version: 0, active: false })).body.code).toBe("conflict");
    expect((await w.incharge.browser.patch(`${W}/operators/${id}`, { version: 1, active: false })).body.operator.active).toBe(false);
    expect((await w.incharge.browser.get(`${W}/operators`)).body.operators.map((o) => o.id)).not.toContain(id);
    expect((await w.incharge.browser.get(`${W}/operators?includeInactive=true`)).body.operators.map((o) => o.id)).toContain(id);
    expect((await w.incharge.browser.patch(`${W}/operators/${id}`, { version: 2 })).status).toBe(422);
    expect((await w.incharge.browser.patch(`${W}/operators/${NIL}`, { version: 0, active: true })).status).toBe(404);
    expect((await post(w.incharge, "/operators", { ...body, authorisationNo: `AUTH-${rnd()}`, phone: "abc" })).status).toBe(422);
  });
});

describe("handovers", () => {
  let op;
  beforeAll(async () => {
    await flushWaiting(w, FAR);
    op = await newOperator(w, FAR);
  });
  const hand = (over = {}, who = w.incharge, k = key()) => post(who, "/handovers", { operatorId: op.id, vehicleNo: "UK07-AB-1234", collectorName: "Ramesh Kumar", ...over }, k);

  it("takes every waiting entry as one line per category, numbers it BMW-<FY>-<6 digits>, leaves out the entries named with a reason, and hands each entry over once", async () => {
    const e1 = await newEntry(w, { category: "YELLOW", bags: 3, weightKg: "4.000" });
    const e2 = await newEntry(w, { category: "YELLOW", bags: 2, weightKg: "1.250" }, w.hk);
    const e3 = await newEntry(w, { category: "BLUE", bags: 1, weightKg: "0.500", unitId: w.unit2.id }, w.nurseOther);
    const left = await newEntry(w, { category: "RED", bags: 5, weightKg: "9" });
    const res = await hand({ manifestNo: "MAN-0042", leftOut: [{ entryId: left.id, reason: "Bag torn, to be repacked" }] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const h = res.body.handover;
    expect(h.number).toMatch(/^BMW-\d{4}-\d{6}$/);
    expect(h.number.split("-")[1]).toBe(financialYearLabel(today));
    expect(h).toMatchObject({ handoverDate: today, vehicleNo: "UK07-AB-1234", collectorName: "Ramesh Kumar", manifestNo: "MAN-0042", entryCount: 3, operatorGrams: null, difference: null, handedOverBy: { id: w.incharge.staffId }, operator: { id: op.id } });
    expect(h.lines).toEqual([
      { category: "YELLOW", bags: 5, grams: 5250 },
      { category: "BLUE", bags: 1, grams: 500 },
    ]);
    expect(h).toMatchObject({ totalBags: 6, totalGrams: 5750 });
    expect(h.entries.map((e) => e.id).sort()).toEqual([e1.id, e2.id, e3.id].sort());
    expect((await entryRow(left.id)).handover_id).toBeNull();
    const kept = (await ownerExec("SELECT reason FROM fac_waste_left_out WHERE handover_id = $1::uuid AND entry_id = $2::uuid", [h.id, left.id])).rows;
    expect(kept.map((r) => r.reason)).toEqual(["Bag torn, to be repacked"]);
    const handedOver = (await search(w.nurse, { status: "HANDED_OVER", unitId: w.unit.id })).find((e) => e.id === e1.id);
    expect(handedOver).toMatchObject({ handoverId: h.id, handoverNumber: h.number, youCan: { correct: false } });
    const next = await hand(); // the next handover takes the one left out, and its number follows
    expect(next.status).toBe(201);
    expect(next.body.handover.entries.map((e) => e.id)).toEqual([left.id]);
    expect(Number(next.body.handover.number.slice(-6))).toBe(Number(h.number.slice(-6)) + 1);
    const c = await post(w.nurse, `/entries/${e1.id}/correct`, { reason: "Too late to correct", category: "YELLOW", bags: 1, weightKg: "1" });
    expect(c.status).toBe(409);
    expect(c.body.code).toBe("waste_entry_handed_over");
  });

  it("refuses an empty handover, an entry left out that is not waiting, an unknown or inactive operator, and anyone but the in-charge", async () => {
    const empty = await hand();
    expect(empty.status).toBe(409);
    expect(empty.body.code).toBe("handover_empty");
    const e = await newEntry(w, {});
    expect((await hand({ leftOut: [{ entryId: NIL, reason: "Not a real entry" }] })).status).toBe(422);
    expect((await hand({ operatorId: NIL })).status).toBe(404);
    const inactive = await newOperator(w, FAR);
    await w.incharge.browser.patch(`${W}/operators/${inactive.id}`, { version: 0, active: false });
    const r = await hand({ operatorId: inactive.id });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("operator_inactive");
    for (const who of [w.nurse, w.hk, w.plain, w.quality]) expect((await hand({}, who)).status).toBe(403);
    expect((await entryRow(e.id)).handover_id).toBeNull();
    expect((await w.incharge.browser.post(`${W}/handovers`, { operatorId: op.id, vehicleNo: "UK07-AB-1234", collectorName: "Ramesh Kumar" })).status).toBe(400); // no key
    await hand(); // leaves nothing waiting for the next tests
  });

  it("an operator whose authorisation ended yesterday is refused (nothing taken, no number used); one ending today is accepted", async () => {
    const e = await newEntry(w, {});
    const ended = await newOperator(w, addDays(today, -1));
    const counter = async () => (await ownerExec("SELECT last_value::text AS v FROM number_series_counter WHERE series = 'facilities.waste_handover' AND period = $1", [financialYearLabel(today)])).rows[0]?.v;
    const before = await counter();
    const refused = await hand({ operatorId: ended.id });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "operator_authorisation_ended", authorisedUntil: addDays(today, -1) });
    expect((await entryRow(e.id)).handover_id).toBeNull();
    expect(await counter()).toBe(before);
    const lastDay = await newOperator(w, today);
    const ok = await hand({ operatorId: lastDay.id });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.handover.entries.map((x) => x.id)).toContain(e.id);
  });

  it("two handovers at once take each entry once: one wins the entries, the other finds none", async () => {
    const ids = [];
    for (let i = 0; i < 4; i += 1) ids.push((await newEntry(w, { category: ["YELLOW", "RED", "WHITE", "BLUE"][i] })).id);
    const op2 = await newOperator(w, FAR);
    const [a, b] = await Promise.all([hand({ vehicleNo: "UK07-AA-0001" }), hand({ operatorId: op2.id, vehicleNo: "UK07-BB-0002" }, w.incharge2)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.code).toBe("handover_empty");
    const winner = a.status === 201 ? a : b;
    expect(winner.body.handover.entries.map((e) => e.id).sort()).toEqual([...ids].sort());
    const taken = (await ownerExec("SELECT handover_id::text AS h, count(*)::int AS n FROM fac_waste_entry WHERE id = ANY($1::uuid[]) GROUP BY 1", [ids])).rows;
    expect(taken).toEqual([{ h: winner.body.handover.id, n: 4 }]);
  });

  it("an entry recorded while a handover runs stays waiting (it is not part of the lines)", async () => {
    const mine = await newEntry(w, { bags: 2, weightKg: "2" });
    const owner = await ownerClient();
    let late;
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [w.nurse.user.id]);
      const ins = await owner.query(
        "INSERT INTO fac_waste_entry (unit_id, entry_date, category, bags, grams, recorded_by_id) VALUES ($1::uuid, public.hospital_today(), 'RED', 7, 7000, $2::uuid) RETURNING id::text AS id",
        [w.unit.id, w.nurse.staffId],
      );
      late = ins.rows[0].id;
      const res = await hand(); // runs while the insert above is still uncommitted
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.handover.entries.map((e) => e.id)).toContain(mine.id);
      expect(res.body.handover.entries.map((e) => e.id)).not.toContain(late);
      await owner.query("COMMIT");
    } finally {
      await owner.end();
    }
    expect((await entryRow(late)).handover_id).toBeNull();
    expect((await search(w.nurse, { unitId: w.unit.id })).map((e) => e.id)).toContain(late);
  });

  it("an entry with a recorded time after the handover started is never taken", async () => {
    const future = await plantEntry({ unitId: w.unit.id, staffId: w.nurse.staffId, category: "WHITE", bags: 1, grams: 100, recordedAt: "now() + interval '2 minutes'" });
    const now = await newEntry(w, {});
    const res = await hand();
    expect(res.status).toBe(201);
    const ids = res.body.handover.entries.map((e) => e.id);
    expect(ids).toContain(now.id);
    expect(ids).not.toContain(future);
    expect((await entryRow(future)).handover_id).toBeNull();
  });

  it("the operator's weight is added once; a difference of exactly 5% is not flagged, more than 5% is; it is read in the log and on the record", async () => {
    await flushWaiting(w, FAR); // ours below: exactly 20 kg
    await newEntry(w, { category: "YELLOW", bags: 10, weightKg: "12" });
    await newEntry(w, { category: "RED", bags: 10, weightKg: "8" });
    const h = (await hand()).body.handover;
    expect(h.totalGrams).toBe(20_000);
    expect(h.youCan.addOperatorWeight).toBe(true);
    expect((await post(w.nurse, `/handovers/${h.id}/operator-weight`, { weightKg: "21" })).status).toBe(403);
    expect((await post(w.incharge, `/handovers/${h.id}/operator-weight`, { weightKg: "0" })).status).toBe(422);
    expect((await post(w.incharge, `/handovers/${h.id}/operator-weight`, { weightKg: 21 })).status).toBe(422);
    const added = await post(w.incharge, `/handovers/${h.id}/operator-weight`, { weightKg: "21.000" }); // exactly +5%
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(added.body.handover).toMatchObject({ operatorGrams: 21_000, difference: { differenceGrams: 1000, percent: 5, flagged: false }, youCan: { addOperatorWeight: false } });
    const twice = await post(w.incharge2, `/handovers/${h.id}/operator-weight`, { weightKg: "22" });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("operator_weight_recorded");
    await newEntry(w, { category: "YELLOW", bags: 10, weightKg: "20" });
    const h2 = (await hand()).body.handover;
    const over = await post(w.incharge, `/handovers/${h2.id}/operator-weight`, { weightKg: "21.001" });
    expect(over.body.handover.difference).toMatchObject({ differenceGrams: 1001, flagged: true });
    await newEntry(w, { category: "YELLOW", bags: 10, weightKg: "20" });
    const h3 = (await hand()).body.handover;
    expect((await post(w.incharge, `/handovers/${h3.id}/operator-weight`, { weightKg: "19" })).body.handover.difference).toMatchObject({ differenceGrams: -1000, percent: 5, flagged: false });
    const log = await w.quality.browser.post(`${W}/handovers/search`, { differenceOnly: true, from: today, to: today });
    expect(log.status, JSON.stringify(log.body)).toBe(200);
    const ids = log.body.handovers.map((x) => x.id);
    expect(ids).toContain(h2.id);
    expect(ids).not.toContain(h.id);
    expect(ids).not.toContain(h3.id);
    const byOperator = await w.incharge.browser.post(`${W}/handovers/search`, { operatorId: op.id });
    expect(byOperator.body.handovers.every((x) => x.operator.id === op.id)).toBe(true);
    const one = await w.quality.browser.get(`${W}/handovers/${h.id}`);
    expect(one.status).toBe(200);
    expect(one.body.handover).toMatchObject({ id: h.id, operatorGrams: 21_000, lines: h.lines });
    expect(one.body.handover.entries.length).toBe(2);
    expect((await w.nurse.browser.get(`${W}/handovers/${h.id}`)).status).toBe(403);
    expect((await w.nurse.browser.post(`${W}/handovers/search`, {})).status).toBe(403);
    expect((await w.quality.browser.get(`${W}/handovers/${NIL}`)).status).toBe(404);
  });
});

describe("reports", () => {
  it("the daily weights and the monthly totals count the entries of the caller's units, leave voided ones out and agree with each other", async () => {
    const w2 = await wasteWorld(ctx); // a unit of its own, so the totals are exact
    const e1 = await newEntry(w2, { category: "YELLOW", bags: 2, weightKg: "1.500" }, w2.nurse);
    await newEntry(w2, { category: "YELLOW", bags: 1, weightKg: "0.250" }, w2.nurse);
    await newEntry(w2, { category: "WHITE", bags: 4, weightKg: "3" }, w2.nurse);
    await post(w2.nurse, `/entries/${e1.id}/correct`, { reason: "Entered the wrong weight", category: "YELLOW", bags: 2, weightKg: "2" });
    const unit = { id: w2.unit.id, name: (await ownerExec("SELECT name FROM unit WHERE id = $1::uuid", [w2.unit.id])).rows[0].name };
    const daily = await post(w2.quality, "/report/daily", { from: today, to: today, unitId: unit.id });
    expect(daily.status, JSON.stringify(daily.body)).toBe(200);
    expect(daily.body.rows).toEqual([
      { date: today, unit, category: "YELLOW", bags: 3, grams: 2250 },
      { date: today, unit, category: "WHITE", bags: 4, grams: 3000 },
    ]);
    const totals = [
      { category: "YELLOW", bags: 3, grams: 2250 },
      { category: "WHITE", bags: 4, grams: 3000 },
    ];
    expect(daily.body.totals).toEqual(totals);
    const monthly = await post(w2.quality, "/report/monthly", { year: Number(today.slice(0, 4)), unitId: unit.id });
    expect(monthly.body.rows).toEqual(totals.map((t) => ({ month: today.slice(0, 7), ...t })));
    expect(monthly.body.totals).toEqual(totals);
    expect((await post(w2.quality, "/report/daily", { from: addDays(today, -93), to: today })).status).toBe(422);
    expect((await post(w2.quality, "/report/monthly", { year: 1999 })).status).toBe(422);
    expect((await post(w2.quality, "/report/daily", { from: today, to: today, unitId: NIL })).status).toBe(200); // the quality team reads every unit: an unknown one is simply empty
  });
});
