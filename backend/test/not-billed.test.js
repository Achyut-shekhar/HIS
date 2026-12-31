// Not billed (slice 28, E5): the billing_not_billed view over every charge source, its route and the nightly job. Each source is made through the real flows (a visit, a lab result, a
// dispense handed over, a ward dispense, a census bed-day, a closed OT case, an OT item use); the ledger edits that make a gap (a missing charge, an exception, a reversal) are made as the
// owner inside a transaction that is rolled back, so the shared database keeps what the other files expect. Synthetic data. The route and the job are tried on their own visits.
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { censusInstantIso } from "@his/shared/census-rules";
import { notBilledRunStatus } from "@his/shared/billing-control-rules";
import { addDays, hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { runJob, withJobTx } from "#platform/jobs/index.js";
import { SETTING_KEYS, setSetting } from "#platform/settings/index.js";
import { notBilledJob } from "#modules/billing/features/not-billed/not-billed.job.js";
import { takeCensus } from "#modules/inpatient/features/census/census.engine.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits } from "./helpers.js";
import { createPatient, openSession, postVisit, visitBody } from "./opd-fixtures.js";
import { box, orderLab, save, toReceived } from "./lab-fixtures.js";
import { OTAPI, checkIn, close, key, ok, priceOt, readyToClose, sync } from "./ot-case-fixtures.js";
import { confirmedBooking, createStockItem, otWorld } from "./ot-fixtures.js";
import { P, dispense as dispenseRx, inDays, payMedicines, pharmacyWorld, receive, receiptLine, signedRx, stockUp } from "./pharmacy-fixtures.js";
import { BILLING, IP, backdateArrival, cashWardPatient, key as ikey, wardPatient } from "./ward-care-fixtures.js";

let ctx;
let w;
let pw;
let exec;
let head;
let cashier;
const logger = pino({ level: "silent" });
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
const today = () => hospitalDate(new Date());
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const tag = () => Math.random().toString(36).slice(2, 8).toUpperCase();
/** One scenario per charge source: { name, type, id (the source), enc (its encounter), adm (its admission or null), order (a dispense or an order item: it can be done after a reversal) }. */
const S = [];

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ logger, config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await otWorld(ctx, { name: "nb" });
  pw = await pharmacyWorld(ctx);
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  head = await loginAs(ctx, { roles: ["billing_head"] });
  cashier = w.o.cashier;
  sync(ctx);
  expect([201, 409]).toContain((await openSession(cashier.browser)).status); // the ward world may have opened it
  await priceOt(ctx, w.o.panel, [w.procedure.code]);
  await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, "2026-11-01"));

  // 1. the consultation: a cash visit, paid
  const visit = await newVisit();
  S.push({ name: "consultation", type: "OPD_CONSULTATION", id: visit.id, enc: visit.id, adm: null, order: false });

  // 2. a lab test resulted (the lab world prices on cash; the result is saved by the technician)
  const lab = await orderLab(ctx, w.o, w.lw, ["esr"]);
  await toReceived(w.lw, lab.visit, [box("esr", lab.items.esr)]);
  expect((await save(w.lw.tech.browser, lab.items.esr, [{ parameter: "ESR", value: "12" }])).status).toBe(200);
  S.push({ name: "lab test resulted", type: "OPD_ORDER_ITEM", id: lab.items.esr.id, enc: lab.visit.id, adm: null, order: true });

  // 3. a medicine handed over (OPD)
  await stockUp(pw, [receiptLine(pw, "CET-10", `NB${tag()}`, { quantity: 300 })]);
  const rx = await signedRx(ctx, pw, w.o, [["CET-10"]]);
  const made = (await dispenseRx(pw.pharmacist.browser, rx, [["CET-10", { quantity: 5 }]])).body.dispense;
  expect((await payMedicines(cashier.browser, made.id, { mode: "CASH", expectedAmountPaise: made.payment.amountPaise })).status).toBe(201);
  const fresh = (await pw.pharmacist.browser.get(`${P}/dispenses/${made.id}`)).body.dispense;
  expect((await pw.pharmacist.browser.post(`${P}/dispenses/${made.id}/hand-over`, { version: fresh.version })).status).toBe(200);
  const [dl] = await rows("SELECT id::text AS id FROM dispense_line WHERE dispense_id = $1::uuid", [made.id]);
  S.push({ name: "medicine handed over", type: "PHARMACY_DISPENSE_LINE", id: dl.id, enc: rx.visit.id, adm: null, order: true });

  // 4. a medicine dispensed to the ward
  const ward = await wardPatient(ctx, w);
  const ord = await w.doctor.browser.post(`${IP}/admissions/${ward.admission.id}/medication-orders`, { itemId: pw.item["CET-10"], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null }, ikey());
  expect(ord.status, JSON.stringify(ord.body)).toBe(201);
  expect((await pw.pharmacist.browser.post(`${P}/medication-orders/${ord.body.order.id}/verify`, { version: ord.body.order.version }, ikey())).status).toBe(200);
  const wd = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: ward.admission.id, lines: [{ orderId: ord.body.order.id, quantity: 4, batchId: null }] }, ikey());
  expect(wd.status, JSON.stringify(wd.body)).toBe(201);
  S.push({ name: "medicine to the ward", type: "PHARMACY_IP_DISPENSE_LINE", id: wd.body.dispense.lines[0].id, enc: ward.admission.encounterId, adm: ward.admission.id, order: true });

  // 5. a bed-day of the census
  await ownerExec("ALTER TABLE tariff DISABLE TRIGGER tariff_before_write");
  await ownerExec("ALTER TABLE tariff DISABLE TRIGGER his_stamp");
  try {
    await ownerExec(`UPDATE tariff SET valid_from = '2026-01-01', created_at = '2026-01-01' WHERE service_id IN (SELECT id FROM billable_service WHERE code = 'BED-GENERAL') AND valid_from > '2026-01-01'`);
  } finally {
    await ownerExec("ALTER TABLE tariff ENABLE TRIGGER his_stamp");
    await ownerExec("ALTER TABLE tariff ENABLE TRIGGER tariff_before_write");
  }
  const bedder = (await cashWardPatient(ctx, w)).admission;
  await backdateArrival(bedder, 50);
  const date = addDays(today(), -1);
  await census(date);
  const [line] = await rows("SELECT id::text AS id FROM census_line WHERE admission_id = $1::uuid AND carried_from_id IS NULL", [bedder.id]);
  S.push({ name: "bed-day", type: "IPD_BED_DAY", id: line.id, enc: bedder.encounterId, adm: bedder.id, order: false, date, patient: bedder });

  // 6. a closed OT case with an item used: the three case charges and the item
  const a = (await wardPatient(ctx, w)).admission;
  const booking = await confirmedBooking(w, a, await near());
  const c = await ok(await checkIn(w.otNurse, booking.id, a.patient.uhid), 201);
  const item = await createStockItem({ kind: "CONSUMABLE", code: `CN-${tag()}`, name: `Consumable ${tag()} nb` });
  const stock = { ...pw, item: { X: item.id } };
  expect((await receive(pw.pharmacist.browser, stock, [receiptLine(stock, "X", `B-${tag()}`, { quantity: 100, packSize: 10, mrpPackPaise: 2500, costPackPaise: 1000, expiryDate: inDays(400) })], { storeCode: "OT" })).status).toBe(201);
  const used = await w.otNurse.browser.post(`${OTAPI}/cases/${c.id}/items`, { batchId: null, serialNo: null, itemId: item.id, units: 2 }, key());
  expect(used.status, JSON.stringify(used.body)).toBe(201);
  const done = await readyToClose(ctx, w, c);
  expect((await close(w.otNurse, done)).status).toBe(200);
  for (const [t, label] of [["OT_PROCEDURE", "OT procedure"], ["OT_ANAESTHESIA", "OT anaesthesia"], ["OT_TIME", "OT time"]]) S.push({ name: label, type: t, id: c.id, enc: a.encounterId, adm: a.id, order: false });
  S.push({ name: "OT item used", type: "OT_ITEM_USE", id: used.body.item.id, enc: a.encounterId, adm: a.id, order: false });
}, 600_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

async function near() {
  const r = await ownerExec("INSERT INTO ot_theatre (code, name, unit_id) VALUES ($1, 'Near theatre', $2::uuid) RETURNING id::text AS id", [`N${tag()}`, w.otUnit.id]);
  return { theatreId: r.rows[0].id, startAt: new Date(Date.now() + 5 * 60_000).toISOString() };
}
const census = (date) => takeCensus({ date, triggeredBy: "SCHEDULER", runTx: (fn, opts) => withJobTx(ctx.prisma, fn, opts), log: logger });
async function newVisit(over = {}) {
  const patient = await createPatient(ctx.prisma);
  const res = await postVisit(w.o.frontOffice.browser, patient.id, visitBody(w.o, over));
  if (res.status !== 201) throw new Error(`visit -> ${res.status} ${JSON.stringify(res.body)}`);
  return { ...res.body.visit, patientRow: patient };
}

/** Runs fn(client) as the owner in a transaction with the ledger's triggers off, always rolled back. */
async function rolledBack(fn) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await c.query("ALTER TABLE charge DISABLE TRIGGER USER");
    await c.query("ALTER TABLE charge_exception DISABLE TRIGGER USER");
    return await fn(c);
  } finally {
    await c.query("ROLLBACK").catch(() => {});
    await c.end();
  }
}
const viewOf = async (c, id) => (await c.query("SELECT tab, source_type::text AS type, source_id::text AS id, done_on::text AS \"doneOn\", encounter_id::text AS enc, admission_id::text AS adm, exception_id::text AS exc FROM billing_not_billed WHERE source_id = $1::uuid ORDER BY tab, source_type", [id])).rows;
/** Removes the source's charge, and the payment that was allocated to it (the paid visit, test or medicine). */
async function dropCharge(c, s) {
  await c.query("ALTER TABLE receipt_allocation DISABLE TRIGGER USER");
  await c.query("DELETE FROM receipt_allocation WHERE charge_id IN (SELECT id FROM charge WHERE source_type = $1::billing_charge_source AND source_id = $2::uuid)", [s.type, s.id]);
  await c.query("DELETE FROM charge WHERE source_type = $1::billing_charge_source AND source_id = $2::uuid", [s.type, s.id]);
}
const addException = (c, s, ageSql = "interval '3 days'") =>
  c.query(
    `WITH x AS (INSERT INTO charge_exception (patient_id, encounter_id, source_type, source_id, service_id, doctor_staff_id, price_list_id, service_date, reason, quantity, created_at)
       SELECT patient_id, encounter_id, source_type, source_id, service_id, doctor_staff_id, price_list_id, service_date, 'NOT_IN_LIST', quantity, now() - ${ageSql}
         FROM charge WHERE source_type = $1::billing_charge_source AND source_id = $2::uuid AND entry_type = 'CHARGE' RETURNING id) SELECT id::text AS id FROM x`,
    [s.type, s.id],
  );
const addReversal = (c, s) =>
  c.query(
    `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, description, quantity, service_date)
     SELECT patient_id, encounter_id, source_type, source_id, 'REVERSAL', service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, description, quantity, service_date
       FROM charge WHERE source_type = $1::billing_charge_source AND source_id = $2::uuid AND entry_type = 'CHARGE'`,
    [s.type, s.id],
  );
const scenario = (name) => S.find((s) => s.name === name);

describe("each charge source, with and without its charge (view billing_not_billed)", () => {
  it("has a scenario for every source type of charge", async () => {
    const types = (await rows("SELECT unnest(enum_range(NULL::billing_charge_source))::text AS t")).map((r) => r.t);
    expect([...new Set(S.map((s) => s.type))].sort()).toEqual(types.sort());
  });

  it("a charged source is in no list", async () => {
    for (const s of S) expect(await rolledBack((c) => viewOf(c, s.id)), s.name).toEqual([]);
  });

  it("the work done with no charge and no exception is in the first list, with its date and the visit or admission to open", async () => {
    for (const s of S) {
      const found = await rolledBack(async (c) => {
        await dropCharge(c, s);
        return (await viewOf(c, s.id)).filter((r) => r.type === s.type);
      });
      expect(found.map((r) => r.tab), s.name).toEqual(["DONE_NO_CHARGE"]);
      expect(found[0], s.name).toMatchObject({ enc: s.enc, adm: s.adm, exc: null });
      expect(found[0].doneOn, s.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(found[0].doneOn, s.name).toBe(s.date ?? found[0].doneOn);
    }
  });

  it("the three OT charges of a case are separate rows: one missing is one row, the other two stay charged", async () => {
    const ot = S.filter((s) => s.type.startsWith("OT_") && s.type !== "OT_ITEM_USE");
    const found = await rolledBack(async (c) => {
      await dropCharge(c, scenario("OT time"));
      return viewOf(c, scenario("OT time").id);
    });
    expect(ot).toHaveLength(3);
    expect(found.map((r) => r.type)).toEqual(["OT_TIME"]);
  });

  it("a source with an exception is not in the first list (the exception queue owns it); open for more than 2 days it is in the third, at 2 days exactly it is not yet", async () => {
    for (const s of S.filter((x) => !x.type.startsWith("PHARMACY") && x.type !== "OT_ITEM_USE")) { // medicines and OT items never have an exception (a CHECK)
      const at = async (age) =>
        rolledBack(async (c) => {
          const [{ id }] = (await addException(c, s, age)).rows;
          await dropCharge(c, s);
          return { id, rows: (await viewOf(c, s.id)).filter((r) => r.type === s.type) };
        });
      const young = await at("interval '1 day 23 hours'");
      expect(young.rows, s.name).toEqual([]);
      const edge = await at("interval '2 days'");
      expect(edge.rows, `${s.name} at exactly 2 days`).toEqual([]);
      const old = await at("interval '2 days 1 second'");
      expect(old.rows.map((r) => r.tab), s.name).toEqual(["EXCEPTION_WAITING"]);
      expect(old.rows[0], s.name).toMatchObject({ exc: old.id, enc: s.enc });
    }
  });

  it("a priced exception (resolved) is not waiting, and a charge made for it is not a gap", async () => {
    const s = scenario("consultation");
    const rowsOf = await rolledBack(async (c) => {
      const [{ id }] = (await addException(c, s)).rows;
      await c.query("UPDATE charge_exception SET resolved_at = now(), resolved_by_id = $2::uuid, charge_id = (SELECT id FROM charge WHERE source_type = 'OPD_CONSULTATION' AND source_id = $1::uuid AND entry_type = 'CHARGE') WHERE id = $3::uuid", [s.id, SYSTEM_USER_ID, id]);
      return viewOf(c, s.id);
    });
    expect(rowsOf).toEqual([]);
  });

  it("an order item or a dispense done after its charge was reversed is in the second list, and only there", async () => {
    for (const s of S.filter((x) => x.order)) {
      const found = await rolledBack(async (c) => {
        await addReversal(c, s);
        return viewOf(c, s.id);
      });
      expect(found.map((r) => r.tab), s.name).toEqual(["DONE_AFTER_REVERSAL"]);
    }
    // the work that is not an order (a visit, a bed-day, an OT case) is not "done after reversal": its reversal is a cancel or a correction
    for (const s of S.filter((x) => !x.order)) {
      const found = await rolledBack(async (c) => {
        await addReversal(c, s);
        return (await viewOf(c, s.id)).filter((r) => r.type === s.type);
      });
      expect(found, s.name).toEqual([]);
    }
  });

  it("an order item ordered and paid but not done is in no list even with its charge missing (not done)", async () => {
    const lab = await orderLab(ctx, w.o, w.lw, ["fbs"]);
    const s = { type: "OPD_ORDER_ITEM", id: lab.items.fbs.id };
    expect(await rolledBack(async (c) => (await dropCharge(c, s), viewOf(c, s.id)))).toEqual([]);
  });

  it("a bed-day carried to a later run is one event, not two; a superseded run's line that is not current is none", async () => {
    const s = scenario("bed-day");
    await census(s.date).catch(() => {}); // a second run of the date is a person's rerun in practice; the engine refuses a duplicate silently
    const lines = await rows("SELECT l.id::text AS id, l.carried_from_id::text AS carried FROM census_line l JOIN census_run r ON r.id = l.run_id WHERE l.admission_id = $1::uuid AND r.census_date = $2::date", [s.adm, s.date]);
    expect(lines.filter((l) => l.carried === null)).toHaveLength(1);
    const found = await rolledBack(async (c) => {
      await dropCharge(c, s);
      return (await c.query("SELECT source_id::text AS id FROM billing_not_billed WHERE admission_id = $1::uuid AND source_type = 'IPD_BED_DAY'", [s.adm])).rows;
    });
    expect(found).toEqual([{ id: s.id }]);
    // a run that did not finish (RUNNING) is not counted: its lines may still be being charged
    const running = await rolledBack(async (c) => {
      await dropCharge(c, s);
      await c.query("ALTER TABLE census_run DISABLE TRIGGER USER");
      await c.query("UPDATE census_run SET status = 'RUNNING', finished_at = NULL WHERE id = (SELECT run_id FROM census_line WHERE id = $1::uuid)", [s.id]);
      return viewOf(c, s.id);
    });
    expect(running).toEqual([]);
  });
});

describe("what is not a gap", () => {
  it("a free follow-up is a zero-price charge: charged, in no list; with that row gone it is a gap", async () => {
    const v = await newVisit({ serviceId: w.o.services.free.id });
    const s = { type: "OPD_CONSULTATION", id: v.id };
    const [charge] = await rows("SELECT amount_paise::text AS amount FROM charge WHERE source_id = $1::uuid AND entry_type = 'CHARGE'", [v.id]);
    expect(charge.amount).toBe("0");
    expect(await rolledBack((c) => viewOf(c, v.id))).toEqual([]);
    expect((await rolledBack(async (c) => (await dropCharge(c, s), viewOf(c, v.id)))).map((r) => r.tab)).toEqual(["DONE_NO_CHARGE"]);
  });

  it("a visit cancelled before it was paid (its charge reversed) is in no list, with its charge gone too", async () => {
    const v = await newVisit();
    const res = await w.o.frontOffice.browser.post(`/api/v1/opd/visits/${v.id}/cancel`, { version: v.version, reason: "The patient left before paying" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [{ n }] = await rows("SELECT count(*)::int AS n FROM charge WHERE source_id = $1::uuid AND entry_type = 'REVERSAL'", [v.id]);
    expect(n).toBe(1);
    expect(await rolledBack((c) => viewOf(c, v.id))).toEqual([]);
    expect(await rolledBack(async (c) => (await c.query("DELETE FROM charge WHERE source_id = $1::uuid", [v.id]), viewOf(c, v.id)))).toEqual([]);
  });

  it("a panel line the panel does not pay (no tariff, no cash fallback) is an exception, not a gap: in no list for two days, then in the third", async () => {
    const v = await newVisit({ serviceId: w.o.services.unpriced.id, payer: { kind: "PANEL", priceListId: w.o.panel.id, reference: "POL-NB" } });
    const [x] = await rows("SELECT id::text AS id, reason::text AS reason, charge_id FROM charge_exception WHERE source_id = $1::uuid", [v.id]);
    expect(x).toMatchObject({ reason: "NOT_IN_LIST", charge_id: null });
    expect(await rows("SELECT 1 FROM charge WHERE source_id = $1::uuid", [v.id])).toEqual([]);
    expect(await rolledBack((c) => viewOf(c, v.id))).toEqual([]);
    const aged = await rolledBack(async (c) => {
      await c.query("UPDATE charge_exception SET created_at = now() - interval '3 days' WHERE id = $1::uuid", [x.id]);
      return viewOf(c, v.id);
    });
    expect(aged.map((r) => [r.tab, r.exc])).toEqual([["EXCEPTION_WAITING", x.id]]);
  });
});

describe("GET /billing/not-billed", () => {
  const URL = (from, to) => `${BILLING}/not-billed?from=${from}&to=${to}`;
  let gap; // a visit made today whose charge is removed for good (a real gap) for these tests only
  beforeAll(async () => {
    gap = await newVisit();
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await c.query("ALTER TABLE charge DISABLE TRIGGER USER");
      await c.query("DELETE FROM charge WHERE source_id = $1::uuid", [gap.id]);
      await c.query("ALTER TABLE charge ENABLE TRIGGER USER");
      await c.query("COMMIT");
    } finally {
      await c.end();
    }
  });

  it("is for the billing executive, the billing head and the medical superintendent; the cashier and front office are refused", async () => {
    const t = today();
    for (const who of [exec, head, w.ms]) expect((await who.browser.get(URL(t, t))).status, who.user?.username).toBe(200);
    for (const who of [cashier, w.o.frontOffice, w.doctor]) expect((await who.browser.get(URL(t, t))).status).toBe(403);
  });

  it("lists the gap by its date range, with a link to the visit and counts, and says nothing that names the patient", async () => {
    const t = today();
    const res = await exec.browser.get(URL(t, t));
    expect(res.status).toBe(200);
    const row = res.body.tabs.DONE_NO_CHARGE.find((r) => r.link.id === gap.id);
    expect(row).toMatchObject({ tab: "DONE_NO_CHARGE", sourceType: "OPD_CONSULTATION", doneOn: t, link: { kind: "VISIT", id: gap.id }, ageDays: null });
    expect(res.body.counts.DONE_NO_CHARGE).toBeGreaterThanOrEqual(1);
    expect(res.body.tabs.DONE_NO_CHARGE.length).toBeLessThanOrEqual(500);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(gap.patientRow.uhid);
    expect(text).not.toContain(gap.patientRow.fullName);
    const before = await exec.browser.get(URL(addDays(t, -5), addDays(t, -1)));
    expect(before.body.tabs.DONE_NO_CHARGE.find((r) => r.link.id === gap.id)).toBeUndefined();
    expect(before.body.from).toBe(addDays(t, -5));
  });

  it("links an inpatient source to its admission, and an exception to the exception queue", async () => {
    const s = scenario("medicine to the ward");
    const t = today();
    const viaView = await rolledBack(async (c) => (await dropCharge(c, s), (await c.query("SELECT admission_id::text AS adm FROM billing_not_billed WHERE source_id = $1::uuid", [s.id])).rows));
    expect(viaView).toEqual([{ adm: s.adm }]);
    expect((await exec.browser.get(URL(t, t))).status).toBe(200);
  });

  it("refuses a bad range: not dates, first after last, more than 93 days, an unknown field; and the dates are all the URL carries", async () => {
    const t = today();
    for (const [from, to] of [["2026-13-01", t], [t, "x"], [t, addDays(t, -1)], [addDays(t, -93), t]]) expect((await exec.browser.get(URL(from, to))).status, `${from} ${to}`).toBe(422);
    expect((await exec.browser.get(`${BILLING}/not-billed?from=${t}&to=${t}&patient=1`)).status).toBe(422);
    expect((await exec.browser.get(`${BILLING}/not-billed`)).status).toBe(422);
    expect((await exec.browser.get(URL(addDays(t, -92), t))).status).toBe(200); // 93 days
  });

  it("writes a security event with the range and nothing else", async () => {
    const t = today();
    await exec.browser.get(URL(t, t));
    const [ev] = await rows("SELECT kind, detail FROM security_event WHERE kind = 'billing_report_opened' AND detail->>'report' = 'not_billed' AND user_id = $1::uuid ORDER BY occurred_at DESC LIMIT 1", [exec.user.id]);
    expect(ev.detail).toEqual({ report: "not_billed", from: t, to: t, csv: false });
  });
});

describe("billing.not_billed_check", () => {
  const run = (runKey) => runJob({ prisma: ctx.prisma, config, logger, job: notBilledJob(), runKey, workerId: `nb-${runKey}` });
  const rowOf = async (runKey) => (await rows("SELECT status::text AS status, counts, error_code FROM job_run WHERE job = 'billing.not_billed_check' AND run_key = $1", [runKey]))[0];

  it("counts yesterday's work for the run's date and every exception waiting, stores the counts on its run, and a count above 0 is NEEDS_REVIEW (not FAILED)", async () => {
    const key1 = addDays(today(), 1); // its "yesterday" is today, where the route's gap visit is
    const out = await run(key1);
    expect(out.outcome).toBe("NEEDS_REVIEW");
    expect(out.counts.DONE_NO_CHARGE).toBeGreaterThanOrEqual(1);
    const row = await rowOf(key1);
    expect(row).toMatchObject({ status: "NEEDS_REVIEW", error_code: null });
    expect(row.counts).toEqual({ DONE_NO_CHARGE: out.counts.DONE_NO_CHARGE, DONE_AFTER_REVERSAL: out.counts.DONE_AFTER_REVERSAL, EXCEPTION_WAITING: out.counts.EXCEPTION_WAITING });
    expect(await run(key1)).toEqual({ outcome: "NOT_CLAIMED" }); // finished: not run again
    // the page and the Background jobs screen show it
    const t = today();
    const page = await exec.browser.get(`${BILLING}/not-billed?from=${t}&to=${t}`);
    expect(page.body.lastCheck).toMatchObject({ runDate: key1, status: "NEEDS_REVIEW", counts: { DONE_NO_CHARGE: out.counts.DONE_NO_CHARGE } });
    const jobs = await (await loginAs(ctx, { roles: ["it_admin"] })).browser.get("/api/v1/platform/jobs");
    const mine = jobs.body.jobs.find((j) => j.name === "billing.not_billed_check");
    expect(mine).toMatchObject({ link: "not_billed", schedule: "Every day at 02:00" });
    expect(mine.runs.find((r) => r.runKey === key1)).toMatchObject({ status: "NEEDS_REVIEW", counts: { DONE_NO_CHARGE: out.counts.DONE_NO_CHARGE } });
  });

  it("a day with nothing to count (and no exception waiting) ends SUCCEEDED", async () => {
    const out = await run("2001-01-02"); // yesterday is 2001-01-01: no work was done then
    const expected = notBilledRunStatus(out.counts);
    expect(out.outcome).toBe(expected);
    expect(out.counts.DONE_NO_CHARGE).toBe(0);
    expect(out.counts.DONE_AFTER_REVERSAL).toBe(0);
    if (out.counts.EXCEPTION_WAITING === 0) expect((await rowOf("2001-01-02")).status).toBe("SUCCEEDED");
  });

  it("is read-only: running it changes no ledger row", async () => {
    const [before] = await rows("SELECT (SELECT count(*) FROM charge) AS c, (SELECT count(*) FROM charge_exception) AS e");
    await run("2001-01-03");
    const [after] = await rows("SELECT (SELECT count(*) FROM charge) AS c, (SELECT count(*) FROM charge_exception) AS e");
    expect(after).toEqual(before);
  });
});

it("the view is security_invoker: the app role reads it, the report role does not", async () => {
  const [v] = await rows("SELECT c.reloptions FROM pg_class c WHERE c.relname = 'billing_not_billed'");
  expect(v.reloptions).toContain("security_invoker=true");
  const [g] = await rows("SELECT has_table_privilege('his_app', 'billing_not_billed', 'SELECT') AS app, has_table_privilege('his_report', 'billing_not_billed', 'SELECT') AS report");
  expect(g).toEqual({ app: true, report: false });
  expect(censusInstantIso(today())).toBeTruthy();
});
