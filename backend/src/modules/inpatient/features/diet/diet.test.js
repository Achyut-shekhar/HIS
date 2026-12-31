// Diet orders and the kitchen list (slice 21, H6, H9, H10): the first order and a change, a stale replace, concurrent first orders giving one,
// nil by mouth and the ranges, scope by guessed ids (another ward, a doctor, the kitchen, the desk), the dietician's list and its flags, the
// kitchen list (initials only, Late change and New at their edges, Mark changes seen, a transfer moving the row at once), ACCESS rows and replay.
// The app's clock only moves forward from real time, so the one test that moves it is last.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mealOn } from "@his/shared/diet-rules";
import { hospitalDate } from "@his/shared/dates";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits } from "#test/helpers.js";
import { ensureBeds } from "#modules/inpatient/index.js";
import { inWard, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { IP, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let dietician;
let kitchen;
let nurse2;

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await careWorld(ctx);
  ctx.clock.set(new Date());
  dietician = await loginAs(ctx, { roles: ["dietician"] });
  kitchen = await loginAs(ctx, { roles: ["kitchen"] });
  nurse2 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
}, 300_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const SOFT = { replacesOrderId: null, dietType: "SOFT", modifiers: ["DIABETIC", "LOW_SALT"], foodPreference: "VEG", foodAllergies: "No peanuts", fluidLimitMl: null, energyKcal: null, proteinG: null, instructions: "Small portions", nbmReason: null, nbmUntil: null };
const body = (over = {}) => ({ ...SOFT, ...over });
const order = (who, admission, over = {}, k = key()) => who.browser.post(`${IP}/admissions/${admission.id}/diet-orders`, body(over), k);
const page = (who, admission) => who.browser.get(`${IP}/admissions/${admission.id}/diet`);
const kitchenList = (q = "") => kitchen.browser.get(`${IP}/kitchen-list${q}`);
const rowOf = (res, admission) => res.body.units.flatMap((u) => u.rows).find((r) => r.admissionId === admission.id);
const hoursAhead = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const newPatient = async () => (await wardPatient(ctx, w)).admission;

/** Runs fn as the database owner with the diet order guard off in one transaction: the way a test puts a past time on an order or an acknowledgement. */
async function plant(table, guard, fn) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await c.query(`ALTER TABLE ${table} DISABLE TRIGGER ${guard}`);
    await fn(c);
    await c.query(`ALTER TABLE ${table} ENABLE TRIGGER ${guard}`);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}
const orderedAt = (id, at) => plant("ip_diet_order", "ip_diet_order_guard", (c) => c.query("UPDATE ip_diet_order SET ordered_at = $2::timestamptz WHERE id = $1::uuid", [id, at]));
const ackAt = (at) => plant("ip_kitchen_ack", "ip_kitchen_ack_guard", (c) => c.query("INSERT INTO ip_kitchen_ack (acked_at, seen_up_to, acked_by_staff_id) SELECT $1::timestamptz, $1::timestamptz, staff_id FROM app_user WHERE id = $2::uuid", [at, dietician.user.id]));

describe("ordering and changing a diet (H6)", () => {
  it("a ward nurse orders the first diet, the dietician changes it: two orders, the history newest first, one ACTIVE", async () => {
    const a = await newPatient();
    const first = await order(w.nurseA, a);
    expect(first.status).toBe(201);
    expect(first.body.replaced).toBeNull();
    expect(first.body.order).toMatchObject({ status: "ACTIVE", version: 0, dietType: "SOFT", modifiers: ["DIABETIC", "LOW_SALT"], foodPreference: "VEG", words: "Soft, diabetic, low salt, vegetarian", orderedByRole: "WARD_NURSE", nbmState: "NONE", replacedById: null });
    const second = await order(dietician, a, { replacesOrderId: first.body.order.id, dietType: "NORMAL", modifiers: ["HIGH_PROTEIN"], foodPreference: "NON_VEG", energyKcal: 2000, proteinG: 90, foodAllergies: null, instructions: null });
    expect(second.status).toBe(201);
    expect(second.body.order).toMatchObject({ status: "ACTIVE", orderedByRole: "DIETICIAN", words: "Normal, high protein, non-vegetarian", energyKcal: 2000, proteinG: 90 });
    expect(second.body.replaced).toMatchObject({ id: first.body.order.id, status: "SUPERSEDED", replacedById: second.body.order.id });
    const p = await page(dietician, a);
    expect(p.status).toBe(200);
    expect(p.body.current.id).toBe(second.body.order.id);
    expect(p.body.history.map((o) => o.id)).toEqual([second.body.order.id, first.body.order.id]);
    expect(p.body.admission).toMatchObject({ id: a.id, ipNo: a.admissionNo, bed: { code: expect.any(String) } });
    expect(p.body.admission.patient.fullName).toBeTruthy();
    expect(p.body.youCan).toEqual({ order: true });
    const active = await ownerExec("SELECT count(*)::int AS n FROM ip_diet_order WHERE admission_id = $1 AND status = 'ACTIVE'", [a.id]);
    expect(active.rows[0].n).toBe(1);
  });

  it("refuses a stale replace, a first order over an existing one, and a replace of an order that does not exist", async () => {
    const a = await newPatient();
    const first = await order(w.nurseA, a);
    const second = await order(nurse2, a, { replacesOrderId: first.body.order.id, dietType: "NORMAL", modifiers: [] });
    expect(second.status).toBe(201);
    const stale = await order(w.nurseA, a, { replacesOrderId: first.body.order.id, dietType: "SEMI_SOLID", modifiers: [] });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("diet_order_changed");
    expect((await order(w.nurseA, a, { replacesOrderId: null })).body.code).toBe("diet_order_changed");
    const b = await newPatient();
    expect((await order(w.nurseA, b, { replacesOrderId: randomUUID() })).body.code).toBe("diet_order_changed");
    expect((await page(w.nurseA, a)).body.current.id).toBe(second.body.order.id);
  });

  it("two first orders at once give exactly one", async () => {
    const a = await newPatient();
    const [x, y] = await Promise.all([order(w.nurseA, a, { dietType: "SOFT" }), order(nurse2, a, { dietType: "NORMAL", modifiers: [] })]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    const loser = x.status === 409 ? x : y;
    expect(loser.body.code).toBe("diet_order_changed");
    const n = await ownerExec("SELECT count(*)::int AS n FROM ip_diet_order WHERE admission_id = $1", [a.id]);
    expect(n.rows[0].n).toBe(1);
  });

  it("replays one key to one order", async () => {
    const a = await newPatient();
    const k = key();
    const first = await order(w.nurseA, a, {}, k);
    const again = await order(w.nurseA, a, {}, k);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.order.id).toBe(first.body.order.id);
    expect((await ownerExec("SELECT count(*)::int AS n FROM ip_diet_order WHERE admission_id = $1", [a.id])).rows[0].n).toBe(1);
  });

  it("is only for a patient in a bed of the ward", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const started = await startAdmission(w, requestId, { panel: true });
    const res = await order(dietician, started);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("not_in_ward");
  });
});

describe("nil by mouth and the ranges (H6.3)", () => {
  const nbm = (over = {}) => ({ dietType: "NIL_BY_MOUTH", modifiers: [], foodPreference: null, foodAllergies: null, instructions: null, nbmReason: "For surgery", nbmUntil: hoursAhead(6), ...over });

  it("needs a reason, takes no modifiers, preference or fluid limit, and ends within 72 hours ahead", async () => {
    const a = await newPatient();
    expect((await order(w.nurseA, a, nbm({ nbmReason: null }))).status).toBe(422);
    expect((await order(w.nurseA, a, nbm({ modifiers: ["DIABETIC"] }))).status).toBe(422);
    expect((await order(w.nurseA, a, nbm({ foodPreference: "VEG" }))).status).toBe(422);
    expect((await order(w.nurseA, a, nbm({ fluidLimitMl: 500 }))).status).toBe(422);
    expect((await order(w.nurseA, a, nbm({ nbmUntil: hoursAhead(-1) }))).body.code).toBe("validation_failed");
    expect((await order(w.nurseA, a, nbm({ nbmUntil: hoursAhead(73) }))).body.code).toBe("validation_failed");
    expect((await order(w.nurseA, a, { nbmReason: "Not nil by mouth" })).status).toBe(422);
    const ok = await order(w.nurseA, a, nbm());
    expect(ok.status).toBe(201);
    expect(ok.body.order).toMatchObject({ dietType: "NIL_BY_MOUTH", nbmReason: "For surgery", nbmState: "ACTIVE" });
    expect(ok.body.order.words).toMatch(/^Nil by mouth until \d\d:\d\d( on \d{4}-\d\d-\d\d)?$/);
    const noEnd = await order(dietician, a, nbm({ replacesOrderId: ok.body.order.id, nbmUntil: null }));
    expect(noEnd.body.order.words).toBe("Nil by mouth");
  });

  it("keeps the numeric ranges", async () => {
    const a = await newPatient();
    for (const over of [{ fluidLimitMl: 99 }, { fluidLimitMl: 5001 }, { energyKcal: 499 }, { energyKcal: 5001 }, { proteinG: 9 }, { proteinG: 301 }, { fluidLimitMl: 1.5 }]) {
      expect((await order(w.nurseA, a, over)).status, JSON.stringify(over)).toBe(422);
    }
    expect((await order(w.nurseA, a, { fluidLimitMl: 100, energyKcal: 500, proteinG: 10 })).status).toBe(201);
  });
});

describe("scope (H6.1)", () => {
  it("a nurse of another ward, the doctor, the kitchen, the desk and a guessed id", async () => {
    const a = await newPatient();
    const first = await order(w.nurseA, a);
    expect((await order(w.nurseB, a, { replacesOrderId: first.body.order.id })).status).toBe(404);
    expect((await page(w.nurseB, a)).status).toBe(404);
    expect((await order(w.doctor, a, { replacesOrderId: first.body.order.id })).status).toBe(403);
    const read = await page(w.doctor, a);
    expect(read.status).toBe(200); // the doctor reads the diet on the chart
    expect(read.body.youCan).toEqual({ order: false });
    expect((await order(w.stranger, a, { replacesOrderId: first.body.order.id })).status).toBe(403);
    expect((await page(w.stranger, a)).status).toBe(404); // another department's doctor
    for (const who of [kitchen, w.desk, w.housekeeper]) {
      expect((await page(who, a)).status, "page").toBe(403);
      expect((await order(who, a, { replacesOrderId: first.body.order.id })).status, "order").toBe(403);
    }
    expect((await kitchen.browser.get(`${IP}/admissions/${a.id}/chart`)).status).toBe(403);
    expect((await kitchen.browser.get(`${IP}/admissions/${a.id}/handover-notes`)).status).toBe(403);
    expect((await dietician.browser.get(`${IP}/admissions/${a.id}/chart`)).status).toBe(403); // the dietician does not read the chart (DT11)
    const guess = { id: randomUUID() };
    expect((await page(dietician, guess)).status).toBe(404);
    expect((await order(dietician, guess)).status).toBe(404);
    expect((await w.nurseA.browser.get(`${IP}/diet-orders`)).status).toBe(403); // the list is for hospital-wide holders
    expect((await kitchen.browser.get(`${IP}/diet-orders`)).status).toBe(403);
    expect((await w.nurseA.browser.get(`${IP}/kitchen-list`)).status).toBe(403);
    expect((await w.nurseA.browser.post(`${IP}/kitchen-list/seen`, {}, key())).status).toBe(403);
  });
});

describe("the chart, My ward and the lists carry the diet (H7)", () => {
  it("shows the diet in words and the flags", async () => {
    const a = await newPatient();
    const bare = (await w.doctor.browser.get(`${IP}/admissions/${a.id}/chart`)).body.chart;
    expect(bare.diet).toEqual({ words: "No diet order", flag: "NO_DIET_ORDER", nilByMouth: false, orderId: null });
    expect(bare.youCan.orderDiet).toBe(false);
    const o = await order(w.nurseA, a, { dietType: "NIL_BY_MOUTH", modifiers: [], foodPreference: null, nbmReason: "For scan", nbmUntil: hoursAhead(5) });
    const chart = (await w.nurseA.browser.get(`${IP}/admissions/${a.id}/chart`)).body.chart;
    expect(chart.diet).toMatchObject({ nilByMouth: true, flag: null, orderId: o.body.order.id });
    expect(chart.youCan.orderDiet).toBe(true);
    const ward = (await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`)).body;
    const mine = ward.beds.map((b) => b.patient).find((p) => p?.admissionId === a.id);
    expect(mine.diet).toMatchObject({ nilByMouth: true, orderId: o.body.order.id });
    const other = ward.beds.map((b) => b.patient).find((p) => p && p.admissionId !== a.id);
    if (other) expect(other.diet).toHaveProperty("words");
    const rounds = (await w.ms.browser.get(`${IP}/rounds`)).body.rows.find((r) => r.admissionId === a.id);
    expect(rounds.diet).toMatchObject({ orderId: o.body.order.id });
  });
});

describe("the dietician's list (H9)", () => {
  it("lists every patient in a bed by ward with the flags, filters by ward and flag, and logs ACCESS", async () => {
    const withDiet = await newPatient();
    const without = await newPatient();
    await order(w.nurseA, withDiet);
    const all = await dietician.browser.get(`${IP}/diet-orders?unitId=${w.wardA.id}`);
    expect(all.status).toBe(200);
    const mine = (a) => all.body.rows.find((r) => r.admissionId === a.id);
    expect(mine(withDiet)).toMatchObject({ unitId: w.wardA.id, flags: ["CHANGED_TODAY"], orderedByRole: "WARD_NURSE", ipNo: withDiet.admissionNo });
    expect(mine(withDiet).patient.uhid).toBeTruthy();
    expect(mine(without)).toMatchObject({ flags: ["NO_DIET_ORDER"], orderedAt: null, orderedByRole: null, diet: { words: "No diet order" } });
    const flagged = await dietician.browser.get(`${IP}/diet-orders?unitId=${w.wardA.id}&flag=NO_DIET_ORDER`);
    expect(flagged.body.rows.map((r) => r.admissionId)).toContain(without.id);
    expect(flagged.body.rows.map((r) => r.admissionId)).not.toContain(withDiet.id);
    expect((await dietician.browser.get(`${IP}/diet-orders?unitId=${w.wardB.id}`)).body.rows.every((r) => r.unitId === w.wardB.id)).toBe(true);
    expect((await dietician.browser.get(`${IP}/diet-orders?flag=BOGUS`)).status).toBe(422);
    const logged = await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = ANY($1::text[]) AND user_id = $2::uuid", [[withDiet.id, without.id], dietician.user.id]);
    expect(logged.rows[0].n).toBe(2);
  });
});

describe("the kitchen list (H10)", () => {
  it("shows initials, bed and diet only: no name, UHID, allergy list or ids of the patient", async () => {
    const a = await newPatient();
    await order(w.nurseA, a);
    const none = await newPatient();
    const res = await kitchenList();
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body.units); // the rows only: lastSeenBy is a staff name, shown on purpose
    const patient = (await ownerExec("SELECT p.full_name, p.uhid, p.id::text AS pid FROM admission a JOIN patient p ON p.id = a.patient_id WHERE a.id = $1", [a.id])).rows[0];
    expect(text).not.toContain(patient.full_name);
    expect(text).not.toContain(patient.uhid);
    expect(text).not.toContain(patient.pid);
    expect(text).not.toMatch(/"(uhid|fullName|patient|patientId|diagnosis|allergies|sex|age)"/);
    const row = rowOf(res, a);
    expect(row).toMatchObject({ dietType: "SOFT", words: "Soft, diabetic, low salt, vegetarian", foodAllergies: "No peanuts", instructions: "Small portions", noOrder: false, nilByMouth: false, toConfirm: false });
    expect(row.initials).toMatch(/^[\p{L}. ]+$/u);
    expect(rowOf(res, none)).toMatchObject({ dietType: null, noOrder: true, words: "No diet order" });
    const unit = res.body.units.find((u) => u.unitId === w.wardA.id);
    expect(unit.rows.map((r) => r.bed.code)).toEqual([...unit.rows.map((r) => r.bed.code)].sort());
    const totals = res.body.totals.find((t) => t.unitId === w.wardA.id);
    const soft = totals.counts.find((c) => c.dietType === "SOFT");
    expect(soft.count).toBeGreaterThanOrEqual(1);
    expect(totals.counts.find((c) => c.dietType === "NO_DIET_ORDER").count).toBeGreaterThanOrEqual(1);
    expect(res.body.meals).toHaveLength(4);
    expect(res.body.printedForMeal).toEqual(res.body.meal);
  });

  it("marks nil by mouth as no tray and a nil by mouth that ended as a diet to confirm", async () => {
    const a = await newPatient();
    await order(w.nurseA, a, { dietType: "NIL_BY_MOUTH", modifiers: [], foodPreference: null, nbmReason: "For scan", nbmUntil: hoursAhead(5) });
    expect(rowOf(await kitchenList(), a)).toMatchObject({ nilByMouth: true, noOrder: false, toConfirm: false, dietType: "NIL_BY_MOUTH" });
  });

  it("marks a Late change after the cut-off and before the meal, both bounds exclusive", async () => {
    const a = await newPatient();
    const o = (await order(w.nurseA, a)).body.order;
    const today = hospitalDate(new Date());
    const lunch = mealOn(today, "LUNCH");
    const q = `?date=${today}&meal=LUNCH`;
    const at = async (instant) => {
      await orderedAt(o.id, instant);
      return rowOf(await kitchenList(q), a).lateChange;
    };
    const cutoff = Date.parse(lunch.cutoffAt);
    const mealAt = Date.parse(lunch.at);
    expect(await at(new Date(cutoff - 1000).toISOString())).toBe(false);
    expect(await at(new Date(cutoff).toISOString())).toBe(false);
    expect(await at(new Date(cutoff + 1000).toISOString())).toBe(true);
    expect(await at(new Date(mealAt - 1000).toISOString())).toBe(true);
    expect(await at(new Date(mealAt).toISOString())).toBe(false);
    expect((await kitchenList(q)).body.meal).toMatchObject({ meal: "LUNCH", date: today, cutoffAt: lunch.cutoffAt, at: lunch.at });
  });

  it("marks New after the last Mark changes seen, and Mark changes seen clears it", async () => {
    const a = await newPatient();
    const b = await newPatient();
    const oa = (await order(w.nurseA, a)).body.order;
    const ob = (await order(w.nurseA, b)).body.order;
    const t = Date.now();
    await ackAt(new Date(t).toISOString());
    await orderedAt(oa.id, new Date(t - 20_000).toISOString()); // older than the 10 s grace
    await orderedAt(ob.id, new Date(t + 1000).toISOString());
    const res = await kitchenList();
    expect(rowOf(res, a).isNew).toBe(false);
    expect(rowOf(res, b).isNew).toBe(true);
    expect(Date.parse(res.body.lastSeenAt)).toBeGreaterThanOrEqual(t);
    const seen = await kitchen.browser.post(`${IP}/kitchen-list/seen`, { seenUpTo: new Date().toISOString() }, key());
    expect(seen.status).toBe(201);
    expect(seen.body.seenBy.fullName).toBeTruthy();
    const after = await kitchenList();
    expect(after.body.lastSeenAt).toBe(seen.body.seenAt);
    const before = new Date(Date.parse(seen.body.seenAt) - 20_000).toISOString();
    await orderedAt(ob.id, before);
    expect(rowOf(await kitchenList(), b).isNew).toBe(false);
    const k = key();
    const upTo = new Date().toISOString();
    const one = await kitchen.browser.post(`${IP}/kitchen-list/seen`, { seenUpTo: upTo }, k);
    const replay = await kitchen.browser.post(`${IP}/kitchen-list/seen`, { seenUpTo: upTo }, k);
    expect(replay.body.seenAt).toBe(one.body.seenAt);
    expect(replay.body.seenUpTo).toBe(one.body.seenUpTo);
    expect((await kitchen.browser.post(`${IP}/kitchen-list/seen`, {}, key())).status).toBe(422);
    expect((await kitchen.browser.post(`${IP}/kitchen-list/seen`, { seenUpTo: upTo, extra: 1 }, key())).status).toBe(422);
    // a new order after the mark shows New again
    const c = await newPatient();
    const oc = (await order(w.nurseA, c)).body.order;
    await orderedAt(oc.id, new Date(Date.now() + 5000).toISOString());
    expect(rowOf(await kitchenList(), c).isNew).toBe(true);
  });

  it("refuses a date without a meal and an unknown meal; the kitchen's reads write no ACCESS event", async () => {
    expect((await kitchenList("?date=2026-12-20")).status).toBe(422);
    expect((await kitchenList("?meal=SUPPER")).status).toBe(422);
    const a = await newPatient();
    await order(w.nurseA, a);
    await kitchenList();
    const n = await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND user_id = $1::uuid", [kitchen.user.id]);
    expect(n.rows[0].n).toBe(0);
  });

  it("a transfer moves the row to the new ward at once", async () => {
    const a = (await inWard(ctx, w, w.nextBed())).admission;
    const first = await order(w.nurseA, a, { dietType: "SOFT", modifiers: [], foodPreference: null });
    const before = await kitchenList();
    expect(before.body.units.find((u) => u.unitId === w.wardA.id).rows.map((r) => r.admissionId)).toContain(a.id);
    const code = `K${randomUUID().slice(0, 7).toUpperCase()}`;
    await ensureBeds(ctx.prisma, [{ unitId: w.wardB.id, bedClass: "GENERAL", codes: [code] }]);
    const bedId = (await ownerExec("SELECT id::text AS id FROM bed WHERE code = $1", [code])).rows[0].id;
    const t = (await w.doctor.browser.post(`${IP}/admissions/${a.id}/transfers`, { wardType: "GENERAL", unitId: w.wardB.id, reason: "Step down to the general ward", urgency: "ROUTINE" }, key())).body.transfer;
    await w.desk.browser.post(`${IP}/transfers/${t.id}/hold`, { bedId, version: t.version, classDifferenceReason: null }, key());
    const done = await w.nurseB.browser.post(`${IP}/transfers/${t.id}/receive`, { version: 1, wristbandChecked: true }, key());
    expect(done.status).toBe(200);
    const after = await kitchenList();
    expect(after.body.units.find((u) => u.unitId === w.wardA.id)?.rows.map((r) => r.admissionId) ?? []).not.toContain(a.id);
    const moved = after.body.units.find((u) => u.unitId === w.wardB.id).rows.find((r) => r.admissionId === a.id);
    expect(moved).toMatchObject({ bed: { code }, words: "Soft" });
    // the diet follows the patient: the old ward's nurse no longer reaches it, the new ward's nurse changes it
    expect((await page(w.nurseA, a)).status).toBe(404);
    const changed = await order(w.nurseB, a, { replacesOrderId: first.body.order.id, dietType: "NORMAL", modifiers: [] });
    expect(changed.status).toBe(201);
  });
});

describe("the end of a nil by mouth (H6.3)", () => {
  it("shows Diet to confirm until a new order is written (the clock moves, so this test is last)", async () => {
    const a = await newPatient();
    const o = (await order(w.nurseA, a, { dietType: "NIL_BY_MOUTH", modifiers: [], foodPreference: null, nbmReason: "For scan", nbmUntil: hoursAhead(2) })).body.order;
    ctx.clock.set(new Date(Date.now() + 3 * 3_600_000));
    const p = (await page(dietician, a)).body;
    expect(p.current).toMatchObject({ nbmState: "ENDED" });
    expect(p.current.words).toMatch(/^Nil by mouth ended at \d\d:\d\d: diet to confirm$/);
    const list = await dietician.browser.get(`${IP}/diet-orders?unitId=${w.wardA.id}&flag=DIET_TO_CONFIRM`);
    expect(list.body.rows.find((r) => r.admissionId === a.id)).toMatchObject({ flags: expect.arrayContaining(["DIET_TO_CONFIRM"]), diet: { flag: "DIET_TO_CONFIRM", nilByMouth: false } });
    expect(rowOf(await kitchenList(), a)).toMatchObject({ toConfirm: true, nilByMouth: false, dietType: "NIL_BY_MOUTH" });
    const fixed = await order(dietician, a, { replacesOrderId: o.id, dietType: "CLEAR_LIQUID", modifiers: [], foodPreference: null, nbmReason: null, nbmUntil: null });
    expect(fixed.status).toBe(201);
    expect(rowOf(await kitchenList(), a)).toMatchObject({ toConfirm: false, words: "Clear liquid" });
  });
});
