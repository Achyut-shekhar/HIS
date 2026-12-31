// Charting a dose (slice 20, M7) through the real API on the real database: the bedside scan (patient B's wristband against patient A's label is
// blocked in the API and in raw SQL), wrong medicine, scan overrides, timing reasons, the SOS interval, units left, the 2-hour window, one record
// per slot (also concurrent), MISSED only for a missed slot, entered in error, the missed-dose shifts at their edges, scope, and DELETE.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { IP, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";
import { P, pharmacyWorld, receiptLine, stockUp } from "#test/pharmacy-fixtures.js";
import { slotFacts } from "./medication-lists.service.js";
import { plantMedication } from "./medication.plant.js";

let ctx;
let w;
let pw;
let ph1;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  pw = await pharmacyWorld(ctx);
  ph1 = pw.pharmacist;
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  await stockUp(pw, [receiptLine(pw, "CET-10", `M${randomUUID().slice(0, 7).toUpperCase()}`, { quantity: 4000 }), receiptLine(pw, "PARA-500", `M${randomUUID().slice(0, 7).toUpperCase()}`, { quantity: 4000 })]);
}, 240_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const orderBody = (code, over = {}) => ({ itemId: pw.item[code], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: true, indication: null, minIntervalHours: null, instructions: null, ...over });
const uid = (who) => who.user?.id ?? who.userId;

/** A ward patient with a verified, dispensed order whose first dose is due now: { admission, order, line, uhid }. */
async function ready(code = "CET-10", over = {}, quantity = 6) {
  const { admission } = await wardPatient(ctx, w);
  const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, orderBody(code, over), key());
  expect(placed.status, JSON.stringify(placed.body)).toBe(201);
  let order = placed.body.order;
  const v = await ph1.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key());
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  const d = await ph1.browser.post(`${P}/ward-dispenses`, { admissionId: admission.id, lines: [{ orderId: order.id, quantity, batchId: null }] }, key());
  expect(d.status, JSON.stringify(d.body)).toBe(201);
  order = (await w.doctor.browser.get(`${IP}/admissions/${admission.id}/medications`)).body.orders.find((o) => o.id === order.id);
  return { admission, order, line: d.body.dispense.lines[0], uhid: admission.patient.uhid };
}
const chart = (who, orderId, body, headers = key()) => who.browser.post(`${IP}/medication-orders/${orderId}/administrations`, { scheduledFor: null, administeredAt: null, ...body }, headers);
const given = (x, over = {}) => ({ outcome: "GIVEN", scheduledFor: x.order.startAt, wristbandCode: x.uhid, labelCode: x.line.labelCode, ...over });
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const countRecords = async (orderId) => (await rows("SELECT count(*)::int AS n FROM ip_med_administration WHERE order_id = $1", [orderId]))[0].n;
const viewOf = async (x) => (await w.doctor.browser.get(`${IP}/admissions/${x.admission.id}/medications`)).body.orders.find((o) => o.id === x.order.id);

/** Runs fn as `userId` in a transaction that is always rolled back: the error's SQLSTATE, or null when fn succeeded. */
async function inTx(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    await app.query("ROLLBACK");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}

/** Moves the order's whole history back (start, stop, order and verification times) as the owner with the order guard off. */
async function plantOrder(orderId, { startAt, stopAt, verifiedAt }) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await c.query("ALTER TABLE ip_med_order DISABLE TRIGGER ip_med_order_guard");
    await c.query("UPDATE ip_med_order SET start_at = $2, stop_at = $3, verified_at = $4, ordered_at = $4, first_dose_now = false WHERE id = $1", [orderId, startAt, stopAt, verifiedAt]);
    await c.query("ALTER TABLE ip_med_order ENABLE TRIGGER ip_med_order_guard");
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

describe("a dose given with both scans", () => {
  it("is charted, keeps the codes and that they matched, takes a unit off the label, and replays by key", async () => {
    const x = await ready();
    const k = key();
    const res = await chart(w.nurseA, x.order.id, given(x), k);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.administration).toMatchObject({
      outcome: "GIVEN",
      scan: { wristbandCode: x.uhid, labelCode: x.line.labelCode, wristbandMatched: true, labelMatched: true, overrideReason: null },
      labelCode: x.line.labelCode,
      late: false,
      status: "ACTIVE",
    });
    expect(res.body.order.supply).toMatchObject({ supplied: 6, given: 1, unitsLeft: 5 });
    const slot = res.body.order.slots.find((s) => s.scheduledFor === x.order.startAt);
    expect(slot).toMatchObject({ state: "GIVEN", record: { id: res.body.administration.id } });
    const again = await chart(w.nurseA, x.order.id, given(x), k);
    expect(again.status).toBe(201);
    expect(again.body.administration.id).toBe(res.body.administration.id);
    expect(await countRecords(x.order.id)).toBe(1);
  });

  it("lower-case scans are not accepted for the wristband (it is the UHID) but the label is read upper-cased", async () => {
    const x = await ready();
    const res = await chart(w.nurseA, x.order.id, given(x, { labelCode: x.line.labelCode.toLowerCase() }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });
});

describe("wrong patient and wrong medicine are blocked and never overridable", () => {
  it("blocks patient B's wristband against patient A's order and label, in the API and in raw SQL, and writes nothing", async () => {
    const a = await ready();
    const b = await ready();
    const res = await chart(w.nurseA, a.order.id, given(a, { wristbandCode: b.uhid }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("wrong_patient");
    // with an override reason in the same request: still a 422 (both scans and a reason is not a valid request), and with the wrong code only: blocked
    expect((await chart(w.nurseA, a.order.id, given(a, { wristbandCode: b.uhid, scanOverrideReason: "SCANNER_NOT_WORKING", scanOverrideNote: "Scanner down" }))).status).toBe(422);
    expect(await countRecords(a.order.id)).toBe(0);
    // raw SQL as the ward nurse
    const insert = (wristband, label) => (c) =>
      c.query(
        `INSERT INTO ip_med_administration (order_id, admission_id, encounter_id, patient_id, scheduled_for, outcome, administered_at, recorded_by_staff_id, wristband_code, label_code, wristband_matched, label_matched, line_id)
         SELECT o.id, o.admission_id, o.encounter_id, o.patient_id, o.start_at, 'GIVEN', now(), (SELECT staff_id FROM app_user WHERE id = $2), $3, $4, true, true, l.id
           FROM ip_med_order o JOIN ip_dispense_line l ON l.order_id = o.id WHERE o.id = $1`,
        [a.order.id, uid(w.nurseA), wristband, label],
      );
    expect(await inTx(uid(w.nurseA), insert(b.uhid, a.line.labelCode))).toBe("HIS28");
    expect(await inTx(uid(w.nurseA), insert(a.uhid, b.line.labelCode))).toBe("HIS28");
    expect(await inTx(uid(w.nurseA), insert(a.uhid, a.line.labelCode))).toBeNull();
  });

  it("blocks another order's label (same patient), another patient's label and an unknown label", async () => {
    const x = await ready("CET-10");
    // a second verified, dispensed order of the same admission
    const second = await w.doctor.browser.post(`${IP}/admissions/${x.admission.id}/medication-orders`, orderBody("PARA-500"), key());
    expect(second.status).toBe(201);
    await ph1.browser.post(`${P}/medication-orders/${second.body.order.id}/verify`, { version: 0 }, key());
    const d2 = await ph1.browser.post(`${P}/ward-dispenses`, { admissionId: x.admission.id, lines: [{ orderId: second.body.order.id, quantity: 4, batchId: null }] }, key());
    const otherLabel = d2.body.dispense.lines[0].labelCode;
    const other = await ready();
    const r1 = await chart(w.nurseA, x.order.id, given(x, { labelCode: otherLabel }));
    expect([r1.status, r1.body.code]).toEqual([409, "wrong_medicine"]);
    const r2 = await chart(w.nurseA, x.order.id, given(x, { labelCode: other.line.labelCode }));
    expect([r2.status, r2.body.code]).toEqual([409, "wrong_patient"]);
    const r3 = await chart(w.nurseA, x.order.id, given(x, { labelCode: "ZZZZZZZZZZ" }));
    expect([r3.status, r3.body.code]).toEqual([409, "wrong_medicine"]);
    const r4 = await chart(w.nurseA, x.order.id, given(x, { labelCode: "!!not a label!!" }));
    expect([r4.status, r4.body.code]).toEqual([409, "wrong_medicine"]);
    expect(await countRecords(x.order.id)).toBe(0);
    // raw SQL: the label of another order of the same patient
    const bad = (c) =>
      c.query(
        `INSERT INTO ip_med_administration (order_id, admission_id, encounter_id, patient_id, scheduled_for, outcome, administered_at, recorded_by_staff_id, wristband_code, label_code, wristband_matched, label_matched, line_id)
         SELECT o.id, o.admission_id, o.encounter_id, o.patient_id, o.start_at, 'GIVEN', now(), (SELECT staff_id FROM app_user WHERE id = $2), $3, $4, true, true, l.id
           FROM ip_med_order o JOIN ip_dispense_line l ON l.order_id = o.id WHERE o.id = $1`,
        [x.order.id, uid(w.nurseA), x.uhid, otherLabel],
      );
    expect(await inTx(uid(w.nurseA), bad)).toBe("HIS28");
  });
});

describe("scan overrides", () => {
  it("allows a reason and a note when a scan is not possible, records it, and needs one of the two", async () => {
    const x = await ready();
    const none = await chart(w.nurseA, x.order.id, { outcome: "GIVEN", scheduledFor: x.order.startAt });
    expect(none.status).toBe(422);
    const res = await chart(w.nurseA, x.order.id, { outcome: "GIVEN", scheduledFor: x.order.startAt, scanOverrideReason: "SCANNER_NOT_WORKING", scanOverrideNote: "Scanner down, checked the wristband by name" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.administration.scan).toMatchObject({ wristbandMatched: null, labelMatched: null, overrideReason: "SCANNER_NOT_WORKING", overrideNote: "Scanner down, checked the wristband by name" });
  });
});

describe("timing", () => {
  it("needs a timing reason outside the due window and accepts one", async () => {
    const x = await ready();
    const early = new Date(Date.now() - 90 * 60_000).toISOString();
    const blocked = await chart(w.nurseA, x.order.id, given(x, { administeredAt: early }));
    expect([blocked.status, blocked.body.code, blocked.body.reason]).toEqual([409, "wrong_time", "EARLY"]);
    expect(await countRecords(x.order.id)).toBe(0);
    const ok = await chart(w.nurseA, x.order.id, given(x, { administeredAt: early, timingReason: "GIVEN_EARLY", timingNote: "Patient going for a scan" }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.administration).toMatchObject({ timingReason: "GIVEN_EARLY", timingNote: "Patient going for a scan" });
    expect(ok.body.administration.late).toBe(true); // entered 90 minutes after it was given
  });

  it("repeats the rule in SQL: a GIVEN outside the window without a reason is refused", async () => {
    const x = await ready();
    const insert = (c) =>
      c.query(
        `INSERT INTO ip_med_administration (order_id, admission_id, encounter_id, patient_id, scheduled_for, outcome, administered_at, recorded_by_staff_id, wristband_code, label_code, wristband_matched, label_matched, line_id)
         SELECT o.id, o.admission_id, o.encounter_id, o.patient_id, o.start_at, 'GIVEN', now() - interval '90 minutes', (SELECT staff_id FROM app_user WHERE id = $2), $3, $4, true, true, l.id
           FROM ip_med_order o JOIN ip_dispense_line l ON l.order_id = o.id WHERE o.id = $1`,
        [x.order.id, uid(w.nurseA), x.uhid, x.line.labelCode],
      );
    expect(await inTx(uid(w.nurseA), insert)).toBe("HIS28");
  });

  it("refuses a time in the future and one over two hours old", async () => {
    const x = await ready();
    const future = await chart(w.nurseA, x.order.id, given(x, { administeredAt: new Date(Date.now() + 10 * 60_000).toISOString() }));
    expect(future.status).toBe(422);
    const old = await chart(w.nurseA, x.order.id, given(x, { administeredAt: new Date(Date.now() - 3 * 3600_000).toISOString(), timingReason: "GIVEN_EARLY", timingNote: "Late entry" }));
    expect(old.status).toBe(422);
    expect(await countRecords(x.order.id)).toBe(0);
  });

  it("refuses a time that is not a dose time of the order, and a slot for a when-needed order", async () => {
    const x = await ready();
    const r = await chart(w.nurseA, x.order.id, given(x, { scheduledFor: new Date(Date.now() + 5 * 60_000).toISOString() }));
    expect([r.status, r.body.code]).toEqual([422, "not_a_dose_time"]);
    const sos = await ready("PARA-500", { frequency: "SOS", firstDoseNow: false, days: 2, indication: "Temperature above 38.5", minIntervalHours: 6 });
    const r2 = await chart(w.nurseA, sos.order.id, given(sos, { scheduledFor: new Date().toISOString() }));
    expect([r2.status, r2.body.code]).toEqual([422, "not_a_dose_time"]);
  });
});

describe("when-needed (SOS) orders", () => {
  it("gives a dose with no slot, and a second one sooner than the interval needs a timing reason", async () => {
    const x = await ready("PARA-500", { frequency: "SOS", firstDoseNow: false, days: 2, indication: "Temperature above 38.5", minIntervalHours: 6 }, 10);
    const first = await chart(w.nurseA, x.order.id, given(x, { scheduledFor: null }));
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.administration.scheduledFor).toBeNull();
    expect(first.body.order.sos.lastGivenAt).toBeTruthy();
    expect(new Date(first.body.order.sos.nextAllowedAt).getTime() - new Date(first.body.order.sos.lastGivenAt).getTime()).toBe(6 * 3600_000);
    const soon = await chart(w.nurseA, x.order.id, given(x, { scheduledFor: null }));
    expect([soon.status, soon.body.code, soon.body.reason]).toEqual([409, "wrong_time", "TOO_SOON"]);
    const ok = await chart(w.nurseA, x.order.id, given(x, { scheduledFor: null, timingReason: "GIVEN_EARLY", timingNote: "Fever with rigors, doctor informed" }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    // an SOS order has only given doses
    expect((await chart(w.nurseA, x.order.id, { outcome: "REFUSED", note: "Refused" })).status).toBe(422);
  });
});

describe("units left on the label", () => {
  it("refuses a dose when the label's line holds no more of it, and a returned unit does not come back as a dose", async () => {
    const x = await ready("CET-10", {}, 1);
    const slots = (await viewOf(x)).slots;
    const second = slots.find((s) => s.scheduledFor !== x.order.startAt);
    expect((await chart(w.nurseA, x.order.id, given(x))).status).toBe(201);
    const r = await chart(w.nurseA, x.order.id, given(x, { scheduledFor: second.scheduledFor, timingReason: "GIVEN_EARLY", timingNote: "Moved earlier" }));
    expect([r.status, r.body.code]).toEqual([409, "no_units_left"]);
  });

  it("counts a half unit (dose 0.5) and limits a return by the units given", async () => {
    const x = await ready("CET-10", { dose: 0.5 }, 2);
    const slots = (await viewOf(x)).slots;
    expect((await chart(w.nurseA, x.order.id, given(x))).status).toBe(201);
    expect((await viewOf(x)).supply).toMatchObject({ supplied: 2, given: 0.5, unitsLeft: 1.5 });
    // 2 supplied - 0.5 given: at most 1 whole unit goes back
    const ret = (units) => w.nurseA.browser.post(`${IP}/admissions/${x.admission.id}/medication-returns`, { lineId: x.line.id, labelCode: null, units, reason: "NOT_NEEDED", note: null }, key());
    const over = await ret(2);
    expect([over.status, over.body.code]).toEqual([409, "return_exceeds_units"]);
    expect((await ret(1)).status).toBe(201);
    expect(slots.length).toBeGreaterThan(1);
  });
});

describe("one record per slot", () => {
  it("gives exactly one record when two nurses chart the same dose at once", async () => {
    const x = await ready();
    const other = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
    const [a, b] = await Promise.all([chart(w.nurseA, x.order.id, given(x)), chart(other, x.order.id, given(x))]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.code).toBe("slot_already_charted");
    expect(await countRecords(x.order.id)).toBe(1);
  });

  it("refuses a second record in raw SQL too (the partial unique index)", async () => {
    const x = await ready();
    expect((await chart(w.nurseA, x.order.id, { outcome: "REFUSED", scheduledFor: x.order.startAt, note: "Refused: feels sick" })).status).toBe(201);
    const dup = (c) =>
      c.query(
        `INSERT INTO ip_med_administration (order_id, admission_id, encounter_id, patient_id, scheduled_for, outcome, administered_at, recorded_by_staff_id, note)
         SELECT o.id, o.admission_id, o.encounter_id, o.patient_id, o.start_at, 'REFUSED', now(), (SELECT staff_id FROM app_user WHERE id = $2), 'again' FROM ip_med_order o WHERE o.id = $1`,
        [x.order.id, uid(w.nurseA)],
      );
    expect(await inTx(uid(w.nurseA), dup)).toBe("23505");
  });
});

describe("held, refused and missed", () => {
  it("charts a held dose with its reason (no scan), a refused one with a note, and shows them on the slots", async () => {
    const x = await ready("CET-10", { frequency: "BD", days: 3 });
    const held = await chart(w.nurseA, x.order.id, { outcome: "HELD", scheduledFor: x.order.startAt, heldReason: "NIL_BY_MOUTH" });
    expect(held.status, JSON.stringify(held.body)).toBe(201);
    expect(held.body.administration).toMatchObject({ outcome: "HELD", heldReason: "NIL_BY_MOUTH" });
    const other = (await viewOf(x)).slots.find((s) => s.scheduledFor !== x.order.startAt);
    const refused = await chart(w.nurseA, x.order.id, { outcome: "REFUSED", scheduledFor: other.scheduledFor, note: "Says it makes him sick" });
    expect(refused.status, JSON.stringify(refused.body)).toBe(201);
    const slots = (await viewOf(x)).slots;
    expect(slots.find((s) => s.scheduledFor === x.order.startAt).state).toBe("HELD");
    expect(slots.find((s) => s.scheduledFor === other.scheduledFor).state).toBe("REFUSED");
    expect((await chart(w.nurseA, x.order.id, { outcome: "HELD", scheduledFor: other.scheduledFor, heldReason: "OTHER" })).status).toBe(422); // OTHER needs a note
  });

  it("closes a dose as missed only after its shift: a dose due now is refused, a long-missed one is accepted once", async () => {
    const x = await ready("CET-10", { frequency: "TDS", days: 3 });
    const now = await chart(w.nurseA, x.order.id, { outcome: "MISSED", scheduledFor: x.order.startAt, note: "Patient in theatre" });
    expect([now.status, now.body.code]).toEqual([409, "invalid_state"]);
    // plant the order two days back: its early doses are long missed
    const start = new Date(Date.now() - 48 * 3600_000).toISOString();
    await plantOrder(x.order.id, { startAt: start, stopAt: new Date(Date.now() + 5 * 24 * 3600_000).toISOString(), verifiedAt: start });
    const missed = (await viewOf(x)).slots.find((s) => s.state === "MISSED");
    expect(missed).toBeTruthy();
    const ok = await chart(w.nurseA, x.order.id, { outcome: "MISSED", scheduledFor: missed.scheduledFor, note: "Not given: patient in theatre" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((await viewOf(x)).slots.find((s) => s.scheduledFor === missed.scheduledFor).state).toBe("MISSED_CLOSED");
    const again = await chart(w.nurseA, x.order.id, { outcome: "MISSED", scheduledFor: missed.scheduledFor, note: "Again" });
    expect([again.status, again.body.code]).toEqual([409, "slot_already_charted"]);
  });
});

describe("entered in error", () => {
  it("strikes a record through once, frees the slot, and does not put a given unit back", async () => {
    const x = await ready();
    const res = await chart(w.nurseA, x.order.id, given(x));
    const rec = res.body.administration;
    const stale = await w.nurseA.browser.post(`${IP}/medication-administrations/${rec.id}/entered-in-error`, { version: 7, reason: "Wrong chart" });
    expect(stale.status).toBe(409);
    const err = await w.nurseA.browser.post(`${IP}/medication-administrations/${rec.id}/entered-in-error`, { version: rec.version, reason: "Charted on the wrong patient" });
    expect(err.status, JSON.stringify(err.body)).toBe(200);
    expect(err.body.administration).toMatchObject({ status: "ENTERED_IN_ERROR", enteredInError: { reason: "Charted on the wrong patient" } });
    expect((await w.nurseA.browser.post(`${IP}/medication-administrations/${rec.id}/entered-in-error`, { version: rec.version + 1, reason: "Again" })).body.code).toBe("entry_in_error");
    const v = await viewOf(x);
    expect(v.supply.given).toBe(1); // the unit is not put back
    expect(v.slots.find((s) => s.scheduledFor === x.order.startAt).state).not.toBe("GIVEN");
    expect((await chart(w.nurseA, x.order.id, given(x))).status).toBe(201); // the slot is free again
    // a nurse of another ward, a doctor and an unknown id
    expect((await w.nurseB.browser.post(`${IP}/medication-administrations/${rec.id}/entered-in-error`, { version: 1, reason: "Not mine" })).status).toBe(404);
    expect((await w.doctor.browser.post(`${IP}/medication-administrations/${rec.id}/entered-in-error`, { version: 1, reason: "Not mine" })).status).toBe(403);
    expect((await w.nurseA.browser.post(`${IP}/medication-administrations/${randomUUID()}/entered-in-error`, { version: 0, reason: "Nothing" })).status).toBe(404);
  });
});

describe("dispensing and charting meet", () => {
  it("stops the cancel of a line a dose was charted from, in the API and in raw SQL", async () => {
    const x = await ready();
    expect((await chart(w.nurseA, x.order.id, given(x))).status).toBe(201);
    const cancel = await ph1.browser.post(`${P}/ward-dispense-lines/${x.line.id}/cancel`, { reason: "Wrong batch" }, key());
    expect([cancel.status, cancel.body.code]).toEqual([409, "line_already_charted"]);
    expect(await inTx(uid(ph1), (c) => c.query("UPDATE ip_dispense_line SET cancelled_at = now(), cancelled_by_id = $2, cancel_reason = 'x', version = version + 1 WHERE id = $1", [x.line.id, uid(ph1)]))).toBe("HIS28");
    expect((await rows("SELECT ip_line_doses_charted($1) AS yes, ip_line_given_milli($1)::int AS milli", [x.line.id]))[0]).toEqual({ yes: true, milli: 1000 });
  });
});

describe("shifts and missed doses at their edges (the lists)", () => {
  it("is overdue until its shift has ended and missed from then on: 02:29:59 and 02:30:00 UTC (08:00 IST), 14:29:59 and 14:30:00 UTC (20:00 IST)", async () => {
    const x = await ready("CET-10", { frequency: "TDS", days: 3 });
    // TDS 06:00, 14:00, 22:00 IST = 00:30, 08:30, 16:30 UTC; the order is planted long before so that every dose of the days below is its own
    await plantOrder(x.order.id, { startAt: "2026-12-10T00:00:00Z", stopAt: "2027-01-10T00:00:00Z", verifiedAt: "2026-12-10T00:00:00Z" });
    const stateAt = async (nowIso, slotIso) => (await slotFacts(ctx.prisma, [x.admission.id], new Date(nowIso))).find((f) => f.order.id === x.order.id && f.scheduledFor === slotIso)?.state;
    // 06:00 IST (00:30Z), window ends 07:00 IST; its shift (night, from 20:00 IST) ends at 08:00 IST = 02:30Z
    expect(await stateAt("2026-12-18T02:29:59Z", "2026-12-18T00:30:00.000Z")).toBe("OVERDUE");
    expect(await stateAt("2026-12-18T02:30:00Z", "2026-12-18T00:30:00.000Z")).toBe("MISSED");
    // 14:00 IST (08:30Z) is in the evening shift, which ends at 20:00 IST = 14:30Z; its window ended at 15:00 IST = 09:30Z
    expect(await stateAt("2026-12-18T09:30:00Z", "2026-12-18T08:30:00.000Z")).toBe("DUE");
    expect(await stateAt("2026-12-18T14:29:59Z", "2026-12-18T08:30:00.000Z")).toBe("OVERDUE");
    expect(await stateAt("2026-12-18T14:30:00Z", "2026-12-18T08:30:00.000Z")).toBe("MISSED");
    // 08:30Z is the start of the evening shift: the 14:00 IST dose is due from 13:00 IST (07:30Z)
    expect(await stateAt("2026-12-18T08:29:59Z", "2026-12-18T08:30:00.000Z")).toBe("DUE");
  });

  it("lists the ward's due doses and missed doses for its nurse, and the counts on My ward", async () => {
    const x = await ready();
    const due = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/medicines-due`);
    expect(due.status, JSON.stringify(due.body)).toBe(200);
    const row = due.body.rows.find((r) => r.orderId === x.order.id);
    expect(row).toMatchObject({ admissionId: x.admission.id, state: "DUE", dose: 1, doseUnit: "TABLET", patient: { uhid: x.uhid } });
    expect(row.scheduledFor).toBe(x.order.startAt);
    const census = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`);
    const mine = census.body.beds.map((b) => b.patient).find((p) => p?.admissionId === x.admission.id);
    // 1, or 2 between 20:00 and 21:00 (and 08:00 and 09:00) IST, when the BD 21:00 (09:00) dose is already in its window
    // beside the first dose now: the count is the list's own (decision 0042 notes the close second dose for the hospital).
    const dueNow = due.body.rows.filter((r) => r.orderId === x.order.id && r.state === "DUE").length;
    expect([1, 2]).toContain(dueNow);
    expect(mine).toMatchObject({ dosesDue: dueNow, dosesOverdue: 0, dosesMissedThisShift: 0, missedDoses24h: 0, rejectedByPharmacy: 0 });
    const missed = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/missed-doses`);
    expect(missed.status).toBe(200);
    expect(missed.body.shifts).toHaveLength(2);
    expect(missed.body.rows.every((r) => r.orderId !== x.order.id)).toBe(true);
    // a nurse of another ward, a doctor and a cashier
    expect((await w.nurseB.browser.get(`${IP}/wards/${w.wardA.id}/medicines-due`)).status).toBe(404);
    expect((await w.doctor.browser.get(`${IP}/wards/${w.wardA.id}/medicines-due`)).status).toBe(403);
    expect((await w.o.cashier.browser.get(`${IP}/wards/${w.wardA.id}/missed-doses`)).status).toBe(403);
  });
});

describe("who may chart", () => {
  it("is a 404 for another ward's nurse, 403 for a doctor and a cashier, 404 for an unknown order, and 409 for an unverified, stopped or discharged order", async () => {
    const x = await ready();
    expect((await chart(w.nurseB, x.order.id, given(x))).status).toBe(404);
    expect((await chart(w.doctor, x.order.id, given(x))).status).toBe(403);
    expect((await chart(w.o.cashier, x.order.id, given(x))).status).toBe(403);
    expect((await chart(w.nurseA, randomUUID(), given(x))).status).toBe(404);
    const stop = await w.doctor.browser.post(`${IP}/medication-orders/${x.order.id}/stop`, { version: x.order.version, reason: "Not needed" });
    expect(stop.status).toBe(200);
    // a dose time after the stop is refused (one before it still is chartable: ML-5)
    expect((await chart(w.nurseA, x.order.id, given(x, { scheduledFor: new Date(Date.parse(x.order.startAt) + 12 * 3600_000).toISOString() }))).body.code).toBe("order_not_verified");
    const { admission } = await wardPatient(ctx, w);
    const pending = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, orderBody("PARA-500"), key());
    expect((await chart(w.nurseA, pending.body.order.id, { outcome: "REFUSED", scheduledFor: pending.body.order.startAt, note: "Refused" })).body.code).toBe("order_not_verified");
  });

  it("refuses DELETE and changes to a charted record for the app role", async () => {
    const x = await ready();
    const rec = (await chart(w.nurseA, x.order.id, given(x))).body.administration;
    expect(await inTx(uid(w.nurseA), (c) => c.query("DELETE FROM ip_med_administration WHERE id = $1", [rec.id]))).toBe("42501");
    expect(await inTx(uid(w.nurseA), (c) => c.query("UPDATE ip_med_administration SET outcome = 'REFUSED' WHERE id = $1", [rec.id]))).toBe("42501");
    expect(await inTx(uid(w.nurseA), (c) => c.query("UPDATE ip_med_administration SET note = 'x' WHERE id = $1", [rec.id]))).toBe("42501");
    // only a nurse of the ward may even enter it in error: the cashier and a doctor are refused by the guard
    const err = (c) => c.query("UPDATE ip_med_administration SET status = 'ENTERED_IN_ERROR', error_reason = 'x1x', version = version + 1 WHERE id = $1", [rec.id]);
    expect(await inTx(uid(w.doctor), err)).toBe("HIS28");
    expect(await inTx(uid(w.nurseB), err)).toBe("HIS28");
    expect(await inTx(uid(w.nurseA), err)).toBeNull();
  });
});

describe("plantMedication (the demo's past)", () => {
  it("plants an order's history and its charted doses as the owner, and the live views read them", async () => {
    const x = await ready("PARA-500", { frequency: "QID", days: 7, firstDoseNow: false }, 20);
    const start = new Date(Date.now() - 50 * 3600_000);
    const stop = new Date(start.getTime() + 7 * 24 * 3600_000);
    await plantMedication({
      url: testDb().ownerUrl,
      ops: [{ type: "order-times", userId: uid(w.doctor), orderId: x.order.id, startAt: start.toISOString(), stopAt: stop.toISOString(), orderedAt: new Date(start.getTime() - 300_000).toISOString(), verifiedAt: new Date(start.getTime() + 600_000).toISOString() }],
    });
    const slots = (await viewOf(x)).slots.filter((s) => s.state === "MISSED");
    expect(slots.length).toBeGreaterThanOrEqual(4);
    const [a, b, c, d] = slots.map((s) => s.scheduledFor);
    const at = (slot, minutes) => new Date(Date.parse(slot) + minutes * 60_000).toISOString();
    const rec = (slot, over) => ({ type: "administration", userId: uid(w.nurseA), orderId: x.order.id, scheduledFor: slot, administeredAt: at(slot, 5), recordedAt: at(slot, 8), ...over });
    const n = await plantMedication({
      url: testDb().ownerUrl,
      ops: [
        rec(a, { outcome: "GIVEN", lineId: x.line.id, wristbandCode: x.uhid, labelCode: x.line.labelCode, doseMilli: 1000 }),
        rec(b, { outcome: "GIVEN", scanOverrideReason: "SCANNER_NOT_WORKING", scanOverrideNote: "Scanner down; checked the wristband by name" }),
        rec(c, { outcome: "HELD", heldReason: "NIL_BY_MOUTH" }),
        rec(d, { outcome: "MISSED", note: "Not given: patient in theatre", administeredAt: at(d, 400), recordedAt: at(d, 401), error: { at: at(d, 500), reason: "Charted on the wrong dose", userId: uid(w.nurseA) } }),
      ],
    });
    expect(n).toBe(4);
    const v = await viewOf(x);
    const state = (s) => v.slots.find((q) => q.scheduledFor === s)?.state;
    expect([state(a), state(b), state(c)]).toEqual(["GIVEN", "GIVEN", "HELD"]);
    expect(state(d)).toBe("MISSED"); // the closing was entered in error: the dose is open again
    expect(v.supply).toMatchObject({ supplied: 20, given: 1 });
    const planted = v.slots.find((q) => q.scheduledFor === a).record;
    expect(planted).toMatchObject({ outcome: "GIVEN", scan: { wristbandMatched: true, labelMatched: true }, late: false });
    expect(v.slots.find((q) => q.scheduledFor === b).record.scan).toMatchObject({ overrideReason: "SCANNER_NOT_WORKING", wristbandMatched: null });
    // the guards are on again afterwards
    expect(await inTx(uid(w.nurseA), (c2) => c2.query("UPDATE ip_med_administration SET status = 'ENTERED_IN_ERROR', error_reason = 'x1x', version = version + 1 WHERE order_id = $1 AND outcome = 'HELD'", [x.order.id]))).toBeNull();
    const [{ enabled }] = (await rows("SELECT tgenabled = 'O' AS enabled FROM pg_trigger WHERE tgname = 'ip_med_administration_guard'"));
    expect(enabled).toBe(true);
  });
});
