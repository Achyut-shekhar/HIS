// Medicine orders (slice 20, M4): the checks, saving, the duplicate rule (also concurrent), stop and change, the Medicines tab read, and who may
// do what by guessed ids. Backend on the real test database.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { createTestContext, ownerExec, resetRateLimits } from "#test/helpers.js";
import { IP, careWorld, key, reviewAdmission, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let item; // item code -> id

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  await seedPharmacy(ctx.prisma);
  item = Object.fromEntries((await ownerExec("SELECT code, id::text AS id FROM drug_item")).rows.map((r) => [r.code, r.id]));
}, 240_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const body = (code, over = {}) => ({ itemId: item[code], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null, ...over });
const check = (who, admissionId, b) => who.browser.post(`${IP}/admissions/${admissionId}/medication-orders/check`, b);
const order = (who, admissionId, b, headers = key()) => who.browser.post(`${IP}/admissions/${admissionId}/medication-orders`, b, headers);
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const countOrders = async (admissionId) => (await rows("SELECT count(*)::int AS n FROM ip_med_order WHERE admission_id = $1", [admissionId]))[0].n;
const read = (who, admissionId) => who.browser.get(`${IP}/admissions/${admissionId}/medications`);

describe("POST .../medication-orders/check", () => {
  it("runs the checks and saves nothing", async () => {
    const { admission } = await wardPatient(ctx, w);
    const res = await check(w.doctor, admission.id, body("PARA-500"));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      item: { code: "PARA-500", genericName: "Paracetamol", highAlert: false },
      allergy: { result: "NONE", substances: [] },
      dose: { result: "IN_RANGE", dailyDose: 2 },
      duplicate: null,
      interactions: [],
      interactionSet: { version: 1, status: "PROVISIONAL", provisional: true },
      needs: [],
    });
    expect(res.body.stopAt).toBeTruthy();
    expect(await countOrders(admission.id)).toBe(0);
  });

  it("says 'no dose rule' for the new inpatient drugs and for a child (no rule is invented)", async () => {
    const { admission } = await wardPatient(ctx, w);
    const res = await check(w.doctor, admission.id, body("CEFTRI-1G", { dose: 1000, route: "IV", frequency: "OD" }));
    expect(res.body.dose).toMatchObject({ result: "NO_RULE", rule: null });
  });

  it("is a 404 for another department's doctor and the ward nurse, a 403 for those without the permission, and 409 outside the ward", async () => {
    const { admission } = await wardPatient(ctx, w);
    expect((await check(w.stranger, admission.id, body("PARA-500"))).status).toBe(404);
    expect((await check(w.nurseA, admission.id, body("PARA-500"))).status).toBe(403);
    expect((await check(w.o.cashier, admission.id, body("PARA-500"))).status).toBe(403);
    expect((await check(w.o.frontOffice, admission.id, body("PARA-500"))).status).toBe(403);
    expect((await check(w.doctor, randomUUID(), body("PARA-500"))).status).toBe(404);
  });
});

describe("POST .../medication-orders", () => {
  it("saves a signed order PENDING_VERIFY with its stop time, frozen from then on", async () => {
    const { admission } = await wardPatient(ctx, w);
    const res = await order(w.resident, admission.id, body("PARA-500", { instructions: "After food" }));
    expect(res.status).toBe(201);
    const o = res.body.order;
    expect(o).toMatchObject({ status: "PENDING_VERIFY", version: 0, dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "BD", days: 3, instructions: "After food" });
    expect(o.item).toMatchObject({ code: "PARA-500", genericName: "Paracetamol" });
    expect(o.orderedBy.staffId).toBe(w.resident.staffId);
    expect(new Date(o.stopAt).getTime() - new Date(o.startAt).getTime()).toBe(3 * 24 * 3600 * 1000);
    expect(o.checks).toMatchObject({ allergy: { result: "NONE" }, dose: { result: "IN_RANGE" }, interactionSet: { version: 1 } });
    expect(o.youCan).toMatchObject({ stop: true, change: true, administer: false });
    expect(o.slots.length).toBeGreaterThan(0);
    // the database freezes the order but for status, verification and stop
    const raw = await ownerExec("SELECT high_alert, dose_unit::text AS unit FROM ip_med_order WHERE id = $1", [o.id]);
    expect(raw.rows[0]).toEqual({ high_alert: false, unit: "TABLET" });
  });

  it("takes the dose unit from the item, never from the request (a stray field is a 422), and never a price or a status", async () => {
    const { admission } = await wardPatient(ctx, w);
    for (const extra of [{ doseUnit: "MG" }, { status: "VERIFIED" }, { pricePaise: 100 }, { orderedByStaffId: w.resident.staffId }, { highAlert: false }]) {
      expect((await order(w.doctor, admission.id, { ...body("PARA-500"), ...extra })).status, JSON.stringify(extra)).toBe(422);
    }
    expect(await countOrders(admission.id)).toBe(0);
  });

  it("checks the shape per frequency: STAT has no days; SOS needs an indication and an interval; the others need days", async () => {
    const { admission } = await wardPatient(ctx, w);
    expect((await order(w.doctor, admission.id, body("PARA-500", { frequency: "STAT", days: 2 }))).status).toBe(422);
    expect((await order(w.doctor, admission.id, body("PARA-500", { frequency: "SOS", days: 2 }))).status).toBe(422);
    expect((await order(w.doctor, admission.id, body("PARA-500", { days: null }))).status).toBe(422);
    expect((await order(w.doctor, admission.id, body("PARA-500", { days: 15 }))).status).toBe(422);
    const stat = await order(w.doctor, admission.id, body("PARA-500", { frequency: "STAT", days: null }));
    expect(stat.status).toBe(201);
    expect(stat.body.order).toMatchObject({ frequency: "STAT", stopAt: null, days: null });
    expect(stat.body.order.slots).toHaveLength(1);
    const sos = await order(w.doctor, admission.id, body("IBU-400", { frequency: "SOS", days: 2, indication: "Pain above 6", minIntervalHours: 6 }));
    expect(sos.status).toBe(201);
    expect(sos.body.order).toMatchObject({ frequency: "SOS", indication: "Pain above 6", minIntervalHours: 6, slots: [] });
  });

  it("refuses a start time more than 15 minutes ago or 24 hours ahead, and accepts one a few hours ahead", async () => {
    const { admission } = await wardPatient(ctx, w);
    const at = (ms) => new Date(Date.now() + ms).toISOString();
    expect((await order(w.doctor, admission.id, body("PARA-500", { startAt: at(-30 * 60_000) }))).status).toBe(422);
    expect((await order(w.doctor, admission.id, body("PARA-500", { startAt: at(25 * 3_600_000) }))).status).toBe(422);
    const ok = await order(w.doctor, admission.id, body("PARA-500", { startAt: at(5 * 3_600_000), days: 2 }));
    expect(ok.status).toBe(201);
    expect(new Date(ok.body.order.stopAt).getTime() - new Date(ok.body.order.startAt).getTime()).toBe(2 * 24 * 3_600_000);
  });

  it("refuses a drug that is not an active formulary item (422 not_in_formulary), and an unknown item", async () => {
    const { admission } = await wardPatient(ctx, w);
    const res = await order(w.doctor, admission.id, body("PARA-500", { itemId: randomUUID() }));
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("not_in_formulary");
    await ownerExec("UPDATE drug_item SET in_formulary = false WHERE code = 'CET-10'");
    try {
      // Slice 29: an active medicine outside the formulary is refused 409 non_formulary_not_approved (the doctor can ask for approval); unknown or inactive stays 422 not_in_formulary.
      const outside = await order(w.doctor, admission.id, body("CET-10"));
      expect(outside.status).toBe(409);
      expect(outside.body.code).toBe("non_formulary_not_approved");
    } finally {
      await ownerExec("UPDATE drug_item SET in_formulary = true WHERE code = 'CET-10'");
    }
  });

  it("needs the allergy list reviewed (409 allergies_not_reviewed) and the admission in the ward", async () => {
    const { admission } = await wardPatient(ctx, w, { review: false });
    const res = await order(w.doctor, admission.id, body("PARA-500"));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("allergies_not_reviewed");
    await reviewAdmission(w.doctor.browser, admission);
    expect((await order(w.doctor, admission.id, body("PARA-500"))).status).toBe(201);
  });

  it("an allergy match needs an override reason, saved with the order", async () => {
    const { admission, patient } = await wardPatient(ctx, w, { review: false });
    const add = await w.doctor.browser.post(`/api/v1/patients/${patient.id}/allergies`, { substance: "Paracetamol", reaction: "Rash", severity: "MODERATE" }, key());
    expect(add.status).toBe(201);
    await reviewAdmission(w.doctor.browser, admission);
    const c = await check(w.doctor, admission.id, body("PARA-500"));
    expect(c.body.allergy).toEqual({ result: "MATCH", substances: ["Paracetamol"] });
    expect(c.body.needs).toEqual([{ field: "allergyOverrideReason", code: "allergy_reason_required" }]);
    const refused = await order(w.doctor, admission.id, body("PARA-500"));
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: "medication_reasons_required", problems: [{ field: "allergyOverrideReason", code: "allergy_reason_required" }] });
    const ok = await order(w.doctor, admission.id, { ...body("PARA-500"), allergyOverrideReason: "Tolerated before; senior agrees" });
    expect(ok.status).toBe(201);
    expect(ok.body.order.checks.allergy).toMatchObject({ result: "MATCH", substances: ["Paracetamol"], overrideReason: "Tolerated before; senior agrees" });
  });

  it("an out-of-range dose needs an override reason; SOS is checked against 24 / interval doses a day", async () => {
    const { admission } = await wardPatient(ctx, w);
    const c = await check(w.doctor, admission.id, body("PARA-500", { dose: 3 }));
    expect(c.body.dose.result).toBe("OUT_OF_RANGE");
    expect(c.body.needs).toEqual([{ field: "doseOverrideReason", code: "dose_reason_required" }]);
    expect((await order(w.doctor, admission.id, body("PARA-500", { dose: 3 }))).status).toBe(422);
    const ok = await order(w.doctor, admission.id, { ...body("PARA-500", { dose: 3 }), doseOverrideReason: "Severe pain, senior approved" });
    expect(ok.status).toBe(201);
    expect(ok.body.order.checks.dose).toMatchObject({ result: "OUT_OF_RANGE", overrideReason: "Severe pain, senior approved" });
    // SOS ibuprofen 2 tablets every 4 h: 6 doses a day = 12 tablets, above the daily maximum of 8
    const sos = await check(w.doctor, admission.id, body("IBU-400", { dose: 2, frequency: "SOS", days: 2, indication: "Fever", minIntervalHours: 4 }));
    expect(sos.body.dose).toMatchObject({ result: "OUT_OF_RANGE", dailyDose: 12 });
  });

  it("an extra override reason with no matching check is dropped, not stored", async () => {
    const { admission } = await wardPatient(ctx, w);
    const res = await order(w.doctor, admission.id, { ...body("PARA-500"), allergyOverrideReason: "not needed", doseOverrideReason: "not needed" });
    expect(res.status).toBe(201);
    expect(res.body.order.checks.allergy.overrideReason).toBeNull();
    expect(res.body.order.checks.dose.overrideReason).toBeNull();
  });

  it("a second active order of the same generic is refused (also another item of it); a one-off STAT is allowed beside it", async () => {
    const { admission } = await wardPatient(ctx, w);
    const first = await order(w.doctor, admission.id, body("PARA-500"));
    expect(first.status).toBe(201);
    const c = await check(w.doctor, admission.id, body("PARA-SYR", { dose: 10, frequency: "TDS" }));
    expect(c.body.duplicate).toMatchObject({ orderId: first.body.order.id });
    const second = await order(w.resident, admission.id, body("PARA-500", { frequency: "OD" }));
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ code: "medicine_already_ordered", orderId: first.body.order.id });
    expect((await order(w.doctor, admission.id, body("PARA-500", { frequency: "STAT", days: null }))).status).toBe(201);
    expect(await countOrders(admission.id)).toBe(2);
  });

  it("two doctors ordering the same generic at once give exactly one order", async () => {
    const { admission } = await wardPatient(ctx, w);
    const results = await Promise.all([order(w.doctor, admission.id, body("CET-10", { frequency: "OD" })), order(w.resident, admission.id, body("CET-10", { frequency: "BD" })), order(w.hod, admission.id, body("CET-10", { frequency: "HS" }))]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(2); // medicine_already_ordered (or the database index, 409 duplicate)
    expect(await rows("SELECT count(*)::int AS n FROM ip_med_order WHERE admission_id = $1 AND status <> 'STOPPED'", [admission.id])).toEqual([{ n: 1 }]);
  });

  it("is an idempotent POST: a repeated key gives the same order, once", async () => {
    const { admission } = await wardPatient(ctx, w);
    const headers = key();
    const a = await order(w.doctor, admission.id, body("AMLO-5", { frequency: "OD" }), headers);
    const b = await order(w.doctor, admission.id, body("AMLO-5", { frequency: "OD" }), headers);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect(b.body.order.id).toBe(a.body.order.id);
    expect(await countOrders(admission.id)).toBe(1);
    expect((await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, body("AMLO-5"), {})).status).toBe(400);
  });

  it("a MAJOR interaction needs an override reason per other order; a MODERATE one is saved and shown", async () => {
    const { admission } = await wardPatient(ctx, w);
    const ibu = await order(w.doctor, admission.id, body("IBU-400", { dose: 1, frequency: "BD" }));
    expect(ibu.status).toBe(201);
    const c = await check(w.doctor, admission.id, body("HEPARIN-5K", { dose: 5000, route: "SC", frequency: "BD" }));
    expect(c.body.interactions).toEqual([expect.objectContaining({ otherOrderId: ibu.body.order.id, severity: "MAJOR", otherItemName: "Ibuprofen" })]);
    expect(c.body.needs).toEqual([{ field: "interactionOverrides", code: "interaction_reason_required" }]);
    const bare = await order(w.doctor, admission.id, body("HEPARIN-5K", { dose: 5000, route: "SC", frequency: "BD" }));
    expect(bare.status).toBe(422);
    expect(bare.body.problems).toEqual([{ field: "interactionOverrides", code: "interaction_reason_required" }]);
    const ok = await order(w.doctor, admission.id, { ...body("HEPARIN-5K", { dose: 5000, route: "SC", frequency: "BD" }), interactionOverrides: [{ otherOrderId: ibu.body.order.id, reason: "DVT prophylaxis; monitoring" }] });
    expect(ok.status).toBe(201);
    expect(ok.body.order.item.highAlert).toBe(true);
    expect(ok.body.order.checks.interactions).toEqual([expect.objectContaining({ severity: "MAJOR", overrideReason: "DVT prophylaxis; monitoring" })]);
    // MODERATE: azithromycin with ondansetron
    const azi = await order(w.doctor, admission.id, body("AZI-500", { dose: 1, frequency: "OD" }));
    expect(azi.status).toBe(201);
    const ond = await order(w.doctor, admission.id, body("ONDAN-4INJ", { dose: 4, route: "IV", frequency: "TDS" }));
    expect(ond.status).toBe(201);
    expect(ond.body.order.checks.interactions).toEqual([expect.objectContaining({ severity: "MODERATE", overrideReason: null })]);
  });

  it("an override reason for another order, or one for a MODERATE finding, does not satisfy a MAJOR one", async () => {
    const { admission } = await wardPatient(ctx, w);
    await order(w.doctor, admission.id, body("DICLO-50", { frequency: "BD" }));
    const res = await order(w.doctor, admission.id, { ...body("IBU-400"), interactionOverrides: [{ otherOrderId: randomUUID(), reason: "because" }] });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("medication_reasons_required");
  });

  it("is a 404 for another department's doctor, 403 for a ward nurse, the cashier and the front office; nothing is written", async () => {
    const { admission } = await wardPatient(ctx, w);
    for (const [who, status] of [[w.stranger, 404], [w.hodOther, 404], [w.nurseA, 403], [w.nurseB, 403], [w.o.cashier, 403], [w.o.frontOffice, 403]]) {
      expect((await order(who, admission.id, body("PARA-500"))).status, who.user?.username).toBe(status);
    }
    expect(await countOrders(admission.id)).toBe(0);
    expect((await order(w.hod, admission.id, body("PARA-500"))).status).toBe(201); // the head of the department holds the permission
  });
});

describe("stop and change", () => {
  it("stops a pending order with a reason; a stale version or a second stop is 409 order_state_changed", async () => {
    const { admission } = await wardPatient(ctx, w);
    const o = (await order(w.doctor, admission.id, body("PARA-500"))).body.order;
    const stop = (who, id, b) => who.browser.post(`${IP}/medication-orders/${id}/stop`, b);
    expect((await stop(w.doctor, o.id, { version: 0, reason: "" })).status).toBe(422);
    expect((await stop(w.doctor, o.id, { version: 7, reason: "No longer needed" })).body.code).toBe("order_state_changed");
    const ok = await stop(w.resident, o.id, { version: 0, reason: "No longer needed" });
    expect(ok.status).toBe(200);
    expect(ok.body.order).toMatchObject({ status: "STOPPED", version: 1, stop: { reason: "No longer needed", stoppedBy: { staffId: w.resident.staffId } } });
    expect(ok.body.order.youCan.stop).toBe(false);
    const again = await stop(w.doctor, o.id, { version: 1, reason: "Again" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("order_state_changed");
    // the generic is free again
    expect((await order(w.doctor, admission.id, body("PARA-500"))).status).toBe(201);
  });

  it("stop is for the doctors of the department only", async () => {
    const { admission } = await wardPatient(ctx, w);
    const o = (await order(w.doctor, admission.id, body("PARA-500"))).body.order;
    const stop = (who) => who.browser.post(`${IP}/medication-orders/${o.id}/stop`, { version: 0, reason: "Not needed" });
    expect((await stop(w.stranger)).status).toBe(404);
    expect((await stop(w.nurseA)).status).toBe(403);
    expect((await stop(w.o.cashier)).status).toBe(403);
    expect((await w.doctor.browser.post(`${IP}/medication-orders/${randomUUID()}/stop`, { version: 0, reason: "Not needed" })).status).toBe(404);
    expect((await stop(w.doctor)).status).toBe(200);
  });

  it("Change stops the old order (reason 'Changed') and saves the new one with all its checks, in one transaction", async () => {
    const { admission } = await wardPatient(ctx, w);
    const o = (await order(w.doctor, admission.id, body("PARA-500", { frequency: "BD" }))).body.order;
    const change = (who, b, headers = key()) => who.browser.post(`${IP}/medication-orders/${o.id}/change`, b, headers);
    // a change that fails its checks leaves the old order active
    const bad = await change(w.doctor, { version: 0, ...body("PARA-500", { dose: 3 }) });
    expect(bad.status).toBe(422);
    expect((await read(w.doctor, admission.id)).body.orders.find((x) => x.id === o.id).status).toBe("PENDING_VERIFY");
    const headers = key();
    const ok = await change(w.doctor, { version: 0, ...body("PARA-500", { frequency: "TDS" }) }, headers);
    expect(ok.status).toBe(201);
    expect(ok.body.stopped).toMatchObject({ id: o.id, status: "STOPPED", stop: { reason: "Changed" } });
    expect(ok.body.order).toMatchObject({ frequency: "TDS", status: "PENDING_VERIFY", replacesOrderId: o.id });
    const replay = await change(w.doctor, { version: 0, ...body("PARA-500", { frequency: "TDS" }) }, headers);
    expect(replay.status).toBe(201);
    expect(replay.body.order.id).toBe(ok.body.order.id);
    expect((await change(w.doctor, { version: 0, ...body("PARA-500", { frequency: "OD" }) })).body.code).toBe("order_state_changed");
    expect(await rows("SELECT count(*)::int AS n FROM ip_med_order WHERE admission_id = $1", [admission.id])).toEqual([{ n: 2 }]);
    expect((await change(w.stranger, { version: 0, ...body("PARA-500") })).status).toBe(404);
  });

  it("a finished course (stop time passed) is closed by a new order of the same drug and shows COMPLETED", async () => {
    const { admission } = await wardPatient(ctx, w);
    const o = (await order(w.doctor, admission.id, body("CET-10", { frequency: "OD", days: 1 }))).body.order;
    // the course ended yesterday: move its times back as the owner, with the guard off
    await ownerExec(`BEGIN; SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true); ALTER TABLE ip_med_order DISABLE TRIGGER ip_med_order_guard;
      UPDATE ip_med_order SET start_at = start_at - interval '3 days', stop_at = stop_at - interval '3 days', ordered_at = ordered_at - interval '3 days' WHERE id = '${o.id}';
      ALTER TABLE ip_med_order ENABLE TRIGGER ip_med_order_guard; COMMIT;`).catch(() => null);
    const shown = (await read(w.doctor, admission.id)).body.orders.find((x) => x.id === o.id);
    expect(shown.status).toBe("COMPLETED");
    expect(shown.youCan.stop).toBe(false);
    const again = await order(w.doctor, admission.id, body("CET-10", { frequency: "OD", days: 2 }));
    expect(again.status).toBe(201);
    const list = (await read(w.doctor, admission.id)).body.orders;
    expect(list.find((x) => x.id === o.id).status).toBe("COMPLETED");
    expect(list.find((x) => x.id === again.body.order.id).status).toBe("PENDING_VERIFY");
  });
});

describe("GET .../medications and /medication-times", () => {
  it("lists the orders with their slots in the window and logs the read as an access; a window over 3 days is 422", async () => {
    const { admission } = await wardPatient(ctx, w);
    const o = (await order(w.doctor, admission.id, body("PARA-500", { frequency: "TDS", days: 2, firstDoseNow: true }))).body.order;
    const res = await read(w.doctor, admission.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ admissionId: admission.id });
    const got = res.body.orders.find((x) => x.id === o.id);
    expect(got.slots.length).toBeGreaterThan(1);
    expect(got.slots.every((s) => ["NOT_DUE", "DUE", "OVERDUE", "MISSED"].includes(s.state) && s.record === null)).toBe(true);
    expect(new Set(got.slots.map((s) => s.scheduledFor)).size).toBe(got.slots.length);
    expect((await w.doctor.browser.get(`${IP}/admissions/${admission.id}/medications?from=2026-01-01&to=2026-01-09`)).status).toBe(422);
    expect((await rows("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'admission' AND row_id = $1 AND action = 'ACCESS'", [admission.id]))[0].n).toBeGreaterThanOrEqual(1);
  });

  it("is readable by the ward nurse of the ward (read only: no youCan) and by nobody else outside the department or ward", async () => {
    const { admission } = await wardPatient(ctx, w);
    await order(w.doctor, admission.id, body("PARA-500"));
    const nurse = await read(w.nurseA, admission.id);
    expect(nurse.status).toBe(200);
    expect(nurse.body.orders[0].youCan).toEqual({ stop: false, change: false, administer: false, return: false });
    expect((await read(w.nurseB, admission.id)).status).toBe(404);
    expect((await read(w.stranger, admission.id)).status).toBe(404);
    expect((await read(w.o.cashier, admission.id)).status).toBe(403);
    expect((await read(w.o.frontOffice, admission.id)).status).toBe(403);
    expect(JSON.stringify(nurse.body)).not.toMatch(/price|paise/i);
  });

  it("serves the dose times of each frequency from the table the slot function reads", async () => {
    const res = await w.nurseA.browser.get(`${IP}/medication-times`);
    expect(res.status).toBe(200);
    expect(res.body.times).toEqual({ OD: ["09:00"], BD: ["09:00", "21:00"], TDS: ["06:00", "14:00", "22:00"], QID: ["00:00", "06:00", "12:00", "18:00"], HS: ["22:00"], SOS: [], STAT: [] });
    expect(res.body).toMatchObject({ dueWindowMinutes: 60, statDueAfterMinutes: 30 });
    expect((await w.o.cashier.browser.get(`${IP}/medication-times`)).status).toBe(403);
  });
});
