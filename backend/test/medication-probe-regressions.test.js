// Regressions for the slice 20 medication-loop probe findings, each found by a probe that failed before its fix. One file, one test context.
//   ML-1  wrong patient and wrong medicine are never overridable: a code that WAS scanned must match, override reason or not (API and HIS28).
//   ML-2  a when-needed (SOS) dose is charted only inside its order's course (not before the start, not after the stop), in the API and in SQL.
//   ML-3  a dose given on a scan override counts against a label line: cancel is refused, return and supply see it, and no units means no dose.
//   ML-4  a STAT order is one dose: once it was given it is not dispensed (and charged) again and leaves Ward dispensing.
//   ML-5  a dose time before the doctor's stop stays chartable after the stop.
//   ML-6  the H1 register marks a ward line that was cancelled afterwards.
//   ML-7  an order start sent with microseconds is stored in whole milliseconds, so the SQL and JS slots agree.
//   ML-8  opening a high-alert second check in the Approvals inbox writes an ACCESS row for the admission.
// Every test makes its own patients, orders and lines; none reads a whole list or table.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { instantAt, windowEnd } from "@his/shared/medication-rules";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { IP, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";
import { P, onHand, pharmacyWorld, receiptLine, stockUp } from "#test/pharmacy-fixtures.js";

let ctx;
let w;
let pw;
let app;
let heparin;
let batchH1;
const tag = () => randomUUID().slice(0, 7).toUpperCase();

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  pw = await pharmacyWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  batchH1 = `H${tag()}`;
  await stockUp(pw, [
    receiptLine(pw, "CET-10", `Q${tag()}`, { quantity: 4000 }),
    receiptLine(pw, "PARA-500", `S${tag()}`, { quantity: 2000 }),
    receiptLine(pw, "CEFI-200", batchH1, { quantity: 500 }),
  ]);
  await seedPharmacy(ctx.prisma);
  heparin = (await ownerExec("SELECT id::text AS id FROM drug_item WHERE code = 'HEPARIN-5K'")).rows[0].id;
}, 240_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const uid = (who) => who.user?.id ?? who.userId;
const body = (code, over = {}) => ({ itemId: pw.item[code], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: true, indication: null, minIntervalHours: null, instructions: null, ...over });
const sosBody = (over = {}) => body("PARA-500", { frequency: "SOS", days: 1, firstDoseNow: false, indication: "Temperature above 38.5", minIntervalHours: 6, ...over });
const statBody = (over = {}) => body("CET-10", { frequency: "STAT", days: null, firstDoseNow: false, ...over });
const records = async (orderId) => (await ownerExec("SELECT count(*)::int AS n FROM ip_med_administration WHERE order_id = $1", [orderId])).rows[0].n;
const chart = (orderId, b) => w.nurseA.browser.post(`${IP}/medication-orders/${orderId}/administrations`, { scheduledFor: null, administeredAt: null, ...b }, key());

/** A ward patient with a verified order dispensed on ONE line of `quantity`: { admission, order, line, uhid }. `order.version` is as the doctor placed it. */
async function ready(orderBody, quantity) {
  const { admission } = await wardPatient(ctx, w);
  const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, orderBody, key());
  expect(placed.status, JSON.stringify(placed.body)).toBe(201);
  const order = placed.body.order;
  expect((await pw.pharmacist.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key())).status).toBe(200);
  const d = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: admission.id, lines: [{ orderId: order.id, quantity, batchId: null }] }, key());
  expect(d.status, JSON.stringify(d.body)).toBe(201);
  return { admission, order, line: d.body.dispense.lines[0], uhid: admission.patient.uhid };
}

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

/** Moves the order's course into the past (start 3 days ago, ended 2 days ago) as the owner with the order guard off. */
async function endCourse(orderId) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await c.query("ALTER TABLE ip_med_order DISABLE TRIGGER ip_med_order_guard");
    await c.query("UPDATE ip_med_order SET start_at = now() - interval '3 days', stop_at = now() - interval '2 days', ordered_at = now() - interval '3 days', verified_at = now() - interval '3 days' WHERE id = $1", [orderId]);
    await c.query("ALTER TABLE ip_med_order ENABLE TRIGGER ip_med_order_guard");
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

describe("ML-1: a scan override never lets a wrong scanned code through", () => {
  it("API: patient B's wristband scanned for patient A's dose, with 'label damaged' as the override, is blocked as wrong_patient", async () => {
    const a = await ready(body("CET-10"), 6);
    const b = await ready(body("CET-10"), 6);
    const res = await chart(a.order.id, { outcome: "GIVEN", scheduledFor: a.order.startAt, wristbandCode: b.uhid, labelCode: null, scanOverrideReason: "LABEL_DAMAGED", scanOverrideNote: "Label torn, read the drug name" });
    expect([res.status, res.body.code]).toEqual([409, "wrong_patient"]);
    expect(await records(a.order.id)).toBe(0);
  });

  it("API: patient B's label scanned for patient A's dose, with 'wristband unreadable' as the override, is blocked as wrong_patient", async () => {
    const a = await ready(body("CET-10"), 6);
    const b = await ready(body("CET-10"), 6);
    const res = await chart(a.order.id, { outcome: "GIVEN", scheduledFor: a.order.startAt, wristbandCode: null, labelCode: b.line.labelCode, scanOverrideReason: "WRISTBAND_UNREADABLE", scanOverrideNote: "Band smudged, asked name and date of birth" });
    expect([res.status, res.body.code]).toEqual([409, "wrong_patient"]);
    expect(await records(a.order.id)).toBe(0);
  });

  it("SQL as the ward nurse: a GIVEN with an override reason and patient B's wristband code is refused (HIS28)", async () => {
    const a = await ready(body("CET-10"), 6);
    const b = await ready(body("CET-10"), 6);
    const insert = (c) =>
      c.query(
        `INSERT INTO ip_med_administration (order_id, admission_id, encounter_id, patient_id, scheduled_for, outcome, administered_at, recorded_by_staff_id,
                                            wristband_code, scan_override_reason, scan_override_note)
         SELECT o.id, o.admission_id, o.encounter_id, o.patient_id, o.start_at, 'GIVEN', now(), (SELECT staff_id FROM app_user WHERE id = $2), $3,
                'LABEL_DAMAGED', 'Label torn' FROM ip_med_order o WHERE o.id = $1`,
        [a.order.id, uid(w.nurseA), b.uhid],
      );
    expect(await inTx(uid(w.nurseA), insert)).toBe("HIS28");
  });

  it("an override for the scan that could not be made still stands (no codes at all)", async () => {
    const a = await ready(body("CET-10"), 6);
    const res = await chart(a.order.id, { outcome: "GIVEN", scheduledFor: a.order.startAt, wristbandCode: null, labelCode: null, scanOverrideReason: "SCANNER_NOT_WORKING", scanOverrideNote: "Scanner has no battery" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });
});

describe("ML-2: a when-needed dose only inside its order's course", () => {
  const give = (x) => chart(x.order.id, { outcome: "GIVEN", wristbandCode: x.uhid, labelCode: x.line.labelCode });
  const sqlGive = (x) => (c) =>
    c.query(
      `INSERT INTO ip_med_administration (order_id, admission_id, encounter_id, patient_id, scheduled_for, outcome, administered_at, recorded_by_staff_id, wristband_code, label_code)
       SELECT o.id, o.admission_id, o.encounter_id, o.patient_id, NULL, 'GIVEN', now(), (SELECT staff_id FROM app_user WHERE id = $2), $3, $4 FROM ip_med_order o WHERE o.id = $1`,
      [x.order.id, uid(w.nurseA), x.uhid, x.line.labelCode],
    );

  it("API: refuses a dose of an SOS order that starts 20 hours from now", async () => {
    const x = await ready(sosBody({ startAt: new Date(Date.now() + 20 * 3600_000).toISOString() }), 10);
    const res = await give(x);
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(await records(x.order.id)).toBe(0);
    const view = (await w.doctor.browser.get(`${IP}/admissions/${x.admission.id}/medications`)).body.orders.find((o) => o.id === x.order.id);
    expect(view.youCan.administer).toBe(false);
  });

  it("API: refuses a dose of an SOS order whose course ended two days ago (shown COMPLETED)", async () => {
    const x = await ready(sosBody(), 10);
    await endCourse(x.order.id);
    const view = (await w.doctor.browser.get(`${IP}/admissions/${x.admission.id}/medications`)).body.orders.find((o) => o.id === x.order.id);
    expect(view.status).toBe("COMPLETED");
    const res = await give(x);
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(await records(x.order.id)).toBe(0);
  });

  it("SQL as the ward nurse: the guard refuses both (HIS28)", async () => {
    const future = await ready(sosBody({ startAt: new Date(Date.now() + 20 * 3600_000).toISOString() }), 10);
    expect(await inTx(uid(w.nurseA), sqlGive(future))).toBe("HIS28");
    const ended = await ready(sosBody(), 10);
    await endCourse(ended.order.id);
    expect(await inTx(uid(w.nurseA), sqlGive(ended))).toBe("HIS28");
  });

  it("an SOS dose inside its course is still charted", async () => {
    const x = await ready(sosBody(), 10);
    expect((await give(x)).status).toBe(201);
  });
});

describe("ML-3: a dose given on a scan override counts against a label line", () => {
  const override = { outcome: "GIVEN", wristbandCode: null, labelCode: null, scanOverrideReason: "LABEL_DAMAGED", scanOverrideNote: "Label wet and torn, drug checked by name" };
  const giveOnOverride = async (x) => {
    const res = await chart(x.order.id, { ...override, scheduledFor: x.order.startAt });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body;
  };

  it("the order's supply shows the tablet as given (1 of 2 left)", async () => {
    const x = await ready(body("CET-10", { days: 3 }), 2);
    const out = await giveOnOverride(x);
    expect(out.order.supply).toMatchObject({ supplied: 2, given: 1, unitsLeft: 1 });
    expect(out.administration.labelCode).toBe(x.line.labelCode);
  });

  it("the only line of the order cannot be cancelled once a dose was charted from the order", async () => {
    const x = await ready(body("CET-10"), 2);
    await giveOnOverride(x);
    const cancel = await pw.pharmacist.browser.post(`${P}/ward-dispense-lines/${x.line.id}/cancel`, { reason: "Wrong batch picked" }, key());
    expect([cancel.status, cancel.body.code]).toEqual([409, "line_already_charted"]);
    const reversed = await ownerExec("SELECT count(*)::int AS n FROM charge WHERE source_type = 'PHARMACY_IP_DISPENSE_LINE' AND source_id = $1 AND entry_type = 'REVERSAL'", [x.line.id]);
    expect(reversed.rows[0].n).toBe(0);
  });

  it("the nurse cannot return (and so the account is not credited for) the tablet that was given", async () => {
    const x = await ready(body("CET-10"), 2);
    await giveOnOverride(x);
    const ret = await w.nurseA.browser.post(`${IP}/admissions/${x.admission.id}/medication-returns`, { lineId: x.line.id, labelCode: null, units: 2, reason: "NOT_NEEDED", note: null }, key());
    expect([ret.status, ret.body.code]).toEqual([409, "return_exceeds_units"]);
  });

  it("with no units left a dose on an override is refused (API no_units_left, SQL HIS28)", async () => {
    const x = await ready(body("CET-10", { dose: 1, days: 3 }), 1);
    await giveOnOverride(x);
    const next = await chart(x.order.id, { ...override, scheduledFor: null });
    expect(next.status).toBe(422); // no slot: not a dose time (the only slot is taken)
    const again = await chart(x.order.id, { ...override, scheduledFor: x.order.startAt });
    expect(again.status).toBe(409);
    const sql = (c) =>
      c.query(
        `INSERT INTO ip_med_administration (order_id, admission_id, encounter_id, patient_id, scheduled_for, outcome, administered_at, recorded_by_staff_id, scan_override_reason, scan_override_note)
         SELECT o.id, o.admission_id, o.encounter_id, o.patient_id, o.start_at + interval '12 hours', 'GIVEN', now(), (SELECT staff_id FROM app_user WHERE id = $2), 'SCANNER_NOT_WORKING', 'No battery' FROM ip_med_order o WHERE o.id = $1`,
        [x.order.id, uid(w.nurseA)],
      );
    expect(await inTx(uid(w.nurseA), sql)).toBe("HIS28");
  });

  it("an override dose with no dispensed supply at all is refused (no_units_left)", async () => {
    const { admission } = await wardPatient(ctx, w);
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, body("CET-10"), key());
    const order = placed.body.order;
    expect((await pw.pharmacist.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key())).status).toBe(200);
    const res = await chart(order.id, { ...override, scheduledFor: order.startAt });
    expect([res.status, res.body.code]).toEqual([409, "no_units_left"]);
  });
});

describe("ML-4: a STAT order whose one dose was given is done for dispensing", () => {
  async function statGiven() {
    const x = await ready(statBody(), 1);
    const g = await chart(x.order.id, { outcome: "GIVEN", scheduledFor: x.order.startAt, wristbandCode: x.uhid, labelCode: x.line.labelCode });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    return x;
  }

  it("is not dispensed (and charged) a second time", async () => {
    const x = await statGiven();
    const again = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: x.admission.id, lines: [{ orderId: x.order.id, quantity: 1, batchId: null }] }, key());
    expect([again.status, again.body.code]).toEqual([409, "order_not_verified"]);
    const charges = await ownerExec(
      "SELECT count(*)::int AS n FROM charge c JOIN ip_dispense_line l ON l.id = c.source_id WHERE c.source_type = 'PHARMACY_IP_DISPENSE_LINE' AND c.entry_type = 'CHARGE' AND l.order_id = $1",
      [x.order.id],
    );
    expect(charges.rows[0].n).toBe(1);
  });

  it("no longer puts its admission on the Ward dispensing list", async () => {
    const x = await statGiven();
    const list = await pw.pharmacist.browser.get(`${P}/ward-dispensing`);
    expect(list.status).toBe(200);
    expect(list.body.rows.some((r) => r.admissionId === x.admission.id)).toBe(false);
  });

  it("SQL: the line guard refuses a new line of a done STAT order (HIS28)", async () => {
    const x = await statGiven();
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [uid(pw.pharmacist)]);
      await expect(
        c.query(
          `WITH h AS (INSERT INTO ip_dispense (dispense_no, admission_id, encounter_id, patient_id, store_id)
                      SELECT 'WD' || lpad(nextval('ip_dispense_no_seq')::text, 8, '0'), d.admission_id, d.encounter_id, d.patient_id, d.store_id FROM ip_dispense d JOIN ip_dispense_line l ON l.dispense_id = d.id WHERE l.id = $1 RETURNING id)
           INSERT INTO ip_dispense_line (dispense_id, order_id, item_id, batch_id, quantity, label_code)
           SELECT h.id, l.order_id, l.item_id, l.batch_id, 1, 'ZZZZ234567' FROM h, ip_dispense_line l WHERE l.id = $1`,
          [x.line.id],
        ),
      ).rejects.toMatchObject({ code: "HIS28", message: expect.stringContaining("verified") });
    } finally {
      await c.query("ROLLBACK").catch(() => {});
      await c.end();
    }
  });

  it("a STAT order not yet given is still dispensable", async () => {
    const x = await ready(statBody(), 1);
    const more = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: x.admission.id, lines: [{ orderId: x.order.id, quantity: 1, batchId: null }] }, key());
    expect(more.status).toBe(201);
  });
});

describe("ML-5: a dose time before the stop stays chartable", () => {
  it("the dose given at the first slot, charted a moment after the doctor stopped the order, is accepted", async () => {
    const x = await ready(body("CET-10"), 6);
    const stop = await w.doctor.browser.post(`${IP}/medication-orders/${x.order.id}/stop`, { version: x.order.version + 1, reason: "Switched to IV" });
    expect(stop.status, JSON.stringify(stop.body)).toBe(200);
    const due = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/medicines-due`);
    expect(due.body.rows.some((r) => r.orderId === x.order.id && r.scheduledFor === x.order.startAt)).toBe(true);
    const res = await chart(x.order.id, { outcome: "GIVEN", scheduledFor: x.order.startAt, wristbandCode: x.uhid, labelCode: x.line.labelCode });
    expect([res.status, res.body.code]).toEqual([201, undefined]);
    expect(await records(x.order.id)).toBe(1);
  });

  it("a dose time after the stop is still refused", async () => {
    const x = await ready(body("CET-10"), 6);
    const stop = await w.doctor.browser.post(`${IP}/medication-orders/${x.order.id}/stop`, { version: x.order.version + 1, reason: "Switched to IV" });
    expect(stop.status).toBe(200);
    const res = await chart(x.order.id, { outcome: "GIVEN", scheduledFor: new Date(Date.parse(x.order.startAt) + 12 * 3600_000).toISOString(), wristbandCode: x.uhid, labelCode: x.line.labelCode });
    expect([res.status, res.body.code]).toEqual([409, "order_not_verified"]);
  });
});

describe("ML-6: the H1 register and a cancelled ward line", () => {
  it("does not keep showing a cancelled ward line as supplied to the patient", async () => {
    const { admission } = await wardPatient(ctx, w);
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, body("CEFI-200", { days: 5, firstDoseNow: false }), key());
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const order = placed.body.order;
    expect((await pw.pharmacist.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key())).status).toBe(200);
    const before = (await onHand("CEFI-200"))[batchH1];
    const d = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: admission.id, lines: [{ orderId: order.id, quantity: 4, batchId: null }] }, key());
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const line = d.body.dispense.lines[0];
    const cancel = await pw.pharmacist.browser.post(`${P}/ward-dispense-lines/${line.id}/cancel`, { reason: "Dispensed to the wrong bed" }, key());
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect((await onHand("CEFI-200"))[batchH1]).toBe(before);
    const today = hospitalDate(new Date());
    const reg = await pw.pharmacist.browser.get(`${P}/registers/h1?from=${today}&to=${today}`);
    expect(reg.status).toBe(200);
    const mine = reg.body.rows.filter((r) => r.patient.uhid === admission.patient.uhid && r.batchNo === batchH1);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ cancelled: true, cancelReason: "Dispensed to the wrong bed" });
    expect(mine.filter((r) => !r.cancelled)).toHaveLength(0);
  });
});

describe("ML-7: an order's start sent with microseconds", () => {
  it("still gives a STAT slot the nurse can chart (the SQL and JS slots agree)", async () => {
    const { admission } = await wardPatient(ctx, w);
    const startAt = new Date(ctx.clock.now().getTime() - 60_000).toISOString().replace("Z", "456Z");
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, statBody({ startAt }), key());
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const order = placed.body.order;
    expect((await pw.pharmacist.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key())).status).toBe(200);
    const d = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: admission.id, lines: [{ orderId: order.id, quantity: 1, batchId: null }] }, key());
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const res = await chart(order.id, { outcome: "GIVEN", scheduledFor: order.startAt, wristbandCode: admission.patient.uhid, labelCode: d.body.dispense.lines[0].labelCode });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const [row] = (await ownerExec("SELECT (extract(microseconds FROM start_at)::bigint % 1000)::int AS sub_ms FROM ip_med_order WHERE id = $1", [order.id])).rows;
    expect(row.sub_ms).toBe(0);
  });
});

describe("ML-8: the high-alert second check detail logs an access", () => {
  it("logs an ACCESS row for the admission when a second pharmacist opens it", async () => {
    const ph1 = await loginAs(ctx, { roles: ["pharmacist"] });
    const ph2 = await loginAs(ctx, { roles: ["pharmacist"] });
    const { admission } = await wardPatient(ctx, w);
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, { itemId: heparin, dose: 5000, route: "SC", frequency: "OD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null }, key());
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const verified = await ph1.browser.post(`${P}/medication-orders/${placed.body.order.id}/verify`, { version: placed.body.order.version }, key());
    expect(verified.status).toBe(200);
    expect(verified.body.approvalId).toBeTruthy();
    const accessRows = async () =>
      (await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'admission' AND row_id = $1 AND action = 'ACCESS' AND user_id = $2", [admission.id, ph2.user.id])).rows[0].n;
    expect(await accessRows()).toBe(0);
    const detail = await ph2.browser.get(`/api/v1/approvals/${verified.body.approvalId}`);
    expect(detail.status).toBe(200);
    expect(JSON.stringify(detail.body)).toContain(admission.patient.uhid);
    expect(await accessRows()).toBe(1);
  });
});

// ---- Second probe round (MLV-1 to MLV-4)
async function startEarlier(orderId, minutes) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await c.query("ALTER TABLE ip_med_order DISABLE TRIGGER ip_med_order_guard");
    await c.query("UPDATE ip_med_order SET start_at = start_at - $2::interval, ordered_at = ordered_at - $2::interval WHERE id = $1", [orderId, `${minutes} minutes`]);
    await c.query("ALTER TABLE ip_med_order ENABLE TRIGGER ip_med_order_guard");
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}
describe("MLV-1: a head of another department does not see this department's admissions", () => {
  it("404 on open and no entry in search, as for a doctor of that department", async () => {
    const { admission } = await wardPatient(ctx, w);
    expect((await w.stranger.browser.get(`${IP}/admissions/${admission.id}`)).status).toBe(404);
    expect((await w.hodOther.browser.get(`${IP}/admissions/${admission.id}`)).status).toBe(404);
    const search = await w.hodOther.browser.post(`${IP}/admissions/search`, { text: admission.patient.uhid });
    expect(search.status).toBe(200);
    expect(search.body.entries.map((e) => e.id)).not.toContain(admission.id);
  });
});

describe("MLV-2: a STAT dose verified late stays on the Medicines tab", () => {
  it("shows its one dose and the API takes it", async () => {
    const { admission } = await wardPatient(ctx, w);
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, statBody(), key());
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const order = placed.body.order;
    expect((await pw.pharmacist.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key())).status).toBe(200);
    const d = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: admission.id, lines: [{ orderId: order.id, quantity: 1, batchId: null }] }, key());
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    await startEarlier(order.id, 40);
    const tab = await w.nurseA.browser.get(`${IP}/admissions/${admission.id}/medications`);
    const view = tab.body.orders.find((o) => o.id === order.id);
    const startAt = new Date(Date.parse(order.startAt) - 40 * 60_000).toISOString();
    expect(view.slots.map((s) => s.scheduledFor)).toEqual([startAt]);
    const res = await chart(order.id, { outcome: "GIVEN", scheduledFor: startAt, wristbandCode: admission.patient.uhid, labelCode: d.body.dispense.lines[0].labelCode, timingReason: "GIVEN_LATE", timingNote: "Pharmacy verified late" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });
});

describe("MLV-5: a first dose now verified late stays on the tab and in the ward lists", () => {
  it.each([90, 300])("%i minutes late: the first dose shows, can be given late; a regular slot that ended before verification is still dropped", async (late) => {
    const { admission } = await wardPatient(ctx, w);
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, body("CET-10", { frequency: "BD", firstDoseNow: true }), key());
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const order = placed.body.order;
    expect((await pw.pharmacist.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key())).status).toBe(200);
    const d = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: admission.id, lines: [{ orderId: order.id, quantity: 4, batchId: null }] }, key());
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    await startEarlier(order.id, late);
    const startAt = new Date(Date.parse(order.startAt) - late * 60_000).toISOString();
    const tab = await w.nurseA.browser.get(`${IP}/admissions/${admission.id}/medications`);
    const view = tab.body.orders.find((o) => o.id === order.id);
    const first = view.slots.find((s) => s.scheduledFor === startAt);
    expect(first, JSON.stringify(view.slots)).toBeTruthy();
    expect(["OVERDUE", "MISSED"]).toContain(first.state);
    // every other slot's window had not ended before the verification (the old rule still applies to it)
    const verifiedAt = Date.parse((await ownerExec("SELECT verified_at FROM ip_med_order WHERE id = $1", [order.id])).rows[0].verified_at);
    for (const s of view.slots) if (s.scheduledFor !== startAt && !s.record) expect(windowEnd(s.scheduledFor, "BD")).toBeGreaterThanOrEqual(verifiedAt);
    // the ward lists show it with the same state, and the count on My ward includes it
    const due = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/medicines-due`);
    const missed = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/missed-doses`);
    const inList = [...due.body.rows, ...missed.body.rows].find((r) => r.orderId === order.id && r.scheduledFor === startAt);
    expect(inList).toBeTruthy();
    if (first.state === "OVERDUE") expect(due.body.rows).toContain(inList);
    expect(inList.state ?? "MISSED").toBe(first.state);
    const census = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`);
    const mine = census.body.beds.map((b) => b.patient).find((p) => p?.admissionId === admission.id);
    expect(mine.dosesOverdue + mine.dosesMissedThisShift + mine.missedDoses24h).toBeGreaterThanOrEqual(1);
    const res = await chart(order.id, { outcome: "GIVEN", scheduledFor: startAt, wristbandCode: admission.patient.uhid, labelCode: d.body.dispense.lines[0].labelCode, timingReason: "GIVEN_LATE", timingNote: "Pharmacy verified late" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });
});

describe("FDV-1: the lists and the tab read verified_at to the same precision", () => {
  it("a BD dose whose window ended 500 ms before verification is on neither (tab and ward counts agree)", async () => {
    const now = ctx.clock.now().getTime();
    let s = null; // the latest BD dose time whose window has ended
    for (let d = -2; d <= 0; d++) for (const t of ["09:00", "21:00"]) {
      const at = Date.parse(instantAt(addDays(hospitalDate(new Date(now)), d), t));
      if (at + 61 * 60_000 < now && (s === null || at > s)) s = at;
    }
    const { admission } = await wardPatient(ctx, w);
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, body("CET-10", { frequency: "BD", firstDoseNow: false }), key());
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const order = placed.body.order;
    expect((await pw.pharmacist.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key())).status).toBe(200);
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
      await c.query("ALTER TABLE ip_med_order DISABLE TRIGGER ip_med_order_guard");
      await c.query("UPDATE ip_med_order SET start_at = $2, ordered_at = $2, verified_at = $3 WHERE id = $1", [order.id, new Date(s - 30 * 60_000), new Date(s + 60 * 60_000 + 500)]);
      await c.query("ALTER TABLE ip_med_order ENABLE TRIGGER ip_med_order_guard");
      await c.query("COMMIT");
    } finally {
      await c.end();
    }
    const slot = new Date(s).toISOString();
    const tab = (await w.nurseA.browser.get(`${IP}/admissions/${admission.id}/medications`)).body.orders.find((o) => o.id === order.id);
    const onTab = tab.slots.some((x) => x.scheduledFor === slot);
    const census = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`);
    const mine = census.body.beds.map((b) => b.patient).find((p) => p?.admissionId === admission.id);
    const due = (await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/medicines-due`)).body.rows;
    const missed = (await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/missed-doses`)).body.rows;
    const inList = [...due, ...missed].some((r) => r.orderId === order.id && r.scheduledFor === slot);
    expect({ onTab, counted: inList || mine.dosesOverdue + mine.missedDoses24h > 0 }).toEqual({ onTab: false, counted: false });
  });
});

describe("MLV-3: a stopped order the pharmacy never verified takes no dose record", () => {
  it("API: stopped while pending, HELD is refused", async () => {
    const { admission } = await wardPatient(ctx, w);
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, body("CET-10"), key());
    const order = placed.body.order;
    expect((await w.doctor.browser.post(`${IP}/medication-orders/${order.id}/stop`, { version: order.version, reason: "Not needed after all" })).status).toBe(200);
    const res = await chart(order.id, { outcome: "HELD", scheduledFor: order.startAt, heldReason: "NIL_BY_MOUTH", note: null });
    expect([res.status, res.body.code]).toEqual([409, "order_not_verified"]);
    expect(await records(order.id)).toBe(0);
  });

  it("SQL as the ward nurse: HIS28 for a REFUSED record on it", async () => {
    const { admission } = await wardPatient(ctx, w);
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, body("CET-10"), key());
    const order = placed.body.order;
    expect((await w.doctor.browser.post(`${IP}/medication-orders/${order.id}/stop`, { version: order.version, reason: "Not needed after all" })).status).toBe(200);
    const insert = (c) =>
      c.query(
        `INSERT INTO ip_med_administration (order_id, admission_id, encounter_id, patient_id, scheduled_for, outcome, administered_at, recorded_by_staff_id, note)
         SELECT o.id, o.admission_id, o.encounter_id, o.patient_id, o.start_at, 'REFUSED', now(), (SELECT staff_id FROM app_user WHERE id = $2), 'Patient refused'
           FROM ip_med_order o WHERE o.id = $1`,
        [order.id, uid(w.nurseA)],
      );
    expect(await inTx(uid(w.nurseA), insert)).toBe("HIS28");
  });

  it("API: a high-alert order stopped before its second check, REFUSED is refused", async () => {
    const ph1 = await loginAs(ctx, { roles: ["pharmacist"] });
    const { admission } = await wardPatient(ctx, w);
    const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, { itemId: heparin, dose: 5000, route: "SC", frequency: "OD", startAt: null, days: 3, firstDoseNow: true, indication: null, minIntervalHours: null, instructions: null }, key());
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const order = placed.body.order;
    expect((await ph1.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key())).status).toBe(200);
    expect((await w.doctor.browser.post(`${IP}/medication-orders/${order.id}/stop`, { version: order.version + 1, reason: "Not needed after all" })).status).toBe(200);
    const res = await chart(order.id, { outcome: "REFUSED", scheduledFor: order.startAt, note: "Patient refused the injection" });
    expect([res.status, res.body.code]).toEqual([409, "order_not_verified"]);
    expect(await records(order.id)).toBe(0);
  });
});

describe("MLV-4: the dispensing page does not pre-fill a done STAT order", () => {
  it("the pre-filled form of the other orders is accepted", async () => {
    const { admission } = await wardPatient(ctx, w);
    const place = async (b) => {
      const r = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, b, key());
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect((await pw.pharmacist.browser.post(`${P}/medication-orders/${r.body.order.id}/verify`, { version: r.body.order.version }, key())).status).toBe(200);
      return r.body.order;
    };
    const stat = await place(body("PARA-500", { frequency: "STAT", days: null, firstDoseNow: false }));
    const d = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: admission.id, lines: [{ orderId: stat.id, quantity: 1, batchId: null }] }, key());
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const g = await chart(stat.id, { outcome: "GIVEN", scheduledFor: stat.startAt, wristbandCode: admission.patient.uhid, labelCode: d.body.dispense.lines[0].labelCode });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    const regular = await place(body("CET-10", { firstDoseNow: false }));
    const page = await pw.pharmacist.browser.get(`${P}/ward-dispensing/${admission.id}`);
    expect(page.status).toBe(200);
    expect(page.body.orders.find((o) => o.order.id === stat.id)?.prefillQuantity ?? null).toBeNull();
    const lines = page.body.orders.filter((o) => o.order.status === "VERIFIED" && o.prefillQuantity !== null).map((o) => ({ orderId: o.order.id, quantity: o.prefillQuantity, batchId: null }));
    expect(lines.map((l) => l.orderId)).toContain(regular.id);
    const res = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: admission.id, lines }, key());
    expect([res.status, res.body.code]).toEqual([201, undefined]);
  });
});
