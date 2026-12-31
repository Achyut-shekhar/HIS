// Fixes after the slice 14 review, through the API and the database: the case's CURRENT doctor cancels an earlier doctor's prescription
// and alone acknowledges a critical lab value or imaging finding (the earlier doctor cannot; the ordering doctor of an OPD visit still
// does), a death is not before arrival unless the patient was brought dead, a handed-over case no longer changes, the MLC register
// search is logged, the department list reaches the doctor, and the report role sees no medico-legal trace.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { createTestContext, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { loginAs } from "#test/helpers.js";
import { arrive, E, edWorld, key, signNote, takeCase, takenCase, triageCase } from "#test/emergency-fixtures.js";
import { box, L, labWorld, toReceived, save, verifyTest } from "#test/lab-fixtures.js";
import { bookItem, newMachine, QUESTION, R, radWorld, releaseReport, reportText, saveReportDraft, stamp, toStage, today } from "#test/radiology-fixtures.js";
import { pharmacyWorld } from "#test/pharmacy-fixtures.js";

const O = "/api/v1/opd";
let ctx;
let w;
let lw;
let rw;
let pw;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await edWorld(ctx);
  lw = await labWorld(ctx, w.o, { only: ["cbc"] });
  rw = await radWorld(ctx, w.o, { lab: false });
  pw = await pharmacyWorld(ctx);
}, 180_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const order = async (c, serviceId, extra = {}) => {
  const res = await w.doctor.browser.post(`${O}/visits/${c.encounterId}/orders`, { items: [{ serviceId, priority: "URGENT", ...extra }] }, key());
  if (res.status !== 201) throw new Error(`order -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.items[0];
};
const prescribe = async (c) => {
  const res = await w.doctor.browser.post(`${O}/visits/${c.encounterId}/prescriptions`, { lines: [{ itemId: pw.item["AMLO-5"], dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "OD", durationDays: 5 }] }, key());
  if (res.status !== 201) throw new Error(`prescribe -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.prescription;
};
const arrivedAt = async (c) => new Date((await ownerExec("SELECT arrived_at FROM ed_case WHERE encounter_id = $1", [c.encounterId])).rows[0].arrived_at);
const dispose = (browser, c, body) => browser.post(`${E}/cases/${c.encounterId}/disposition`, { version: c.version, reason: "Outcome", ...body }, key());

describe("a take-over moves the case's alerts and prescriptions to the new doctor", () => {
  it("lets the new doctor cancel a prescription the earlier doctor signed (and not the earlier doctor)", async () => {
    const c = await takenCase(w);
    const rx = await prescribe(c);
    await takeCase(w.doctor2.browser, c, "Shift change");
    const earlier = await w.doctor.browser.post(`${O}/prescriptions/${rx.id}/cancel`, { reason: "Allergy found", version: rx.version });
    expect(earlier.status).toBe(404);
    const now = await w.doctor2.browser.post(`${O}/prescriptions/${rx.id}/cancel`, { reason: "Allergy found", version: rx.version });
    expect(now.status).toBe(200);
    expect(now.body.prescription.status).toBe("CANCELLED");
  });

  it("lets only the current doctor acknowledge a critical lab value, and offers the button to that doctor (migration emergency_critical_ack)", async () => {
    const c = await takenCase(w);
    const item = await order(c, lw.services.cbc.id);
    await toReceived(lw, { id: c.encounterId }, [box("cbc", item)]);
    const saved = await save(lw.tech.browser, item, [{ parameter: "HB", value: "6.1" }, { parameter: "PLT", value: "240" }]);
    const verified = await verifyTest(lw.tech.browser, item, saved.body.test.version);
    expect(verified.status).toBe(200);
    const entryId = verified.body.critical.id;
    await takeCase(w.doctor2.browser, c, "Shift change");
    const card = async (browser) => (await browser.get(`${L}/visits/${c.encounterId}/results`)).body.tests[0].critical;
    expect(await card(w.doctor2.browser)).toMatchObject({ status: "open", acknowledgeable: true });
    expect(await card(w.doctor.browser)).toMatchObject({ acknowledgeable: false });
    const earlier = await w.doctor.browser.post(`${L}/critical/${entryId}/acknowledge`, {});
    expect(earlier.status).toBe(403);
    expect((await w.doctor2.browser.post(`${L}/critical/${entryId}/acknowledge`, {})).status).toBe(200);
  });

  it("does the same for a critical imaging finding", async () => {
    const machine = await newMachine(rw, "XRAY");
    const c = await takenCase(w);
    const item = await order(c, rw.services.xray.id, { note: QUESTION });
    const booking = (await bookItem(rw, item.id, machine.id, stamp(today(), "09:00"))).body.booking;
    const b = await toStage(rw, booking, "finished");
    const draft = await saveReportDraft(rw.radiologist.browser, b.id, 0, reportText({ critical: true, impression: "Tension pneumothorax." }));
    const released = await releaseReport(rw.radiologist.browser, b.id, draft.body.draft.version);
    expect(released.status).toBe(201);
    const entryId = released.body.critical.id;
    await takeCase(w.doctor2.browser, c, "Shift change");
    const card = async (browser) => (await browser.get(`${R}/visits/${c.encounterId}/imaging`)).body.studies[0].critical;
    expect(await card(w.doctor2.browser)).toMatchObject({ status: "open", acknowledgeable: true });
    expect(await card(w.doctor.browser)).toMatchObject({ acknowledgeable: false });
    expect((await w.doctor.browser.post(`${R}/critical/${entryId}/acknowledge`, {})).status).toBe(403);
    expect((await w.doctor2.browser.post(`${R}/critical/${entryId}/acknowledge`, {})).status).toBe(200);
  });
});

describe("a death is not before arrival, unless the patient was brought dead", () => {
  it("refuses an earlier time for a patient who was not brought dead", async () => {
    const c = await takenCase(w);
    const at = await arrivedAt(c);
    const early = await dispose(w.doctor.browser, c, { kind: "DEATH", deathAt: new Date(at.getTime() - 2 * 3600_000).toISOString(), deathCause: "Cardiac arrest", broughtDead: false });
    expect(early.status).toBe(422);
  });

  it("allows up to a day before arrival for a patient brought dead, in the API and in SQL, and no more", async () => {
    const c = await takenCase(w);
    const at = await arrivedAt(c);
    const tooEarly = await dispose(w.doctor.browser, c, { kind: "DEATH", deathAt: new Date(at.getTime() - 26 * 3600_000).toISOString(), deathCause: "Found dead", broughtDead: true });
    expect(tooEarly.status).toBe(422);
    const sql = async (hoursBefore, brought) => {
      const o = new pg.Client({ connectionString: testDb().appUrl });
      await o.connect();
      try {
        await o.query("BEGIN");
        await o.query("SELECT set_config('app.user_id', $1, true)", [w.doctor.userId]);
        const id = (await o.query("SELECT id FROM ed_case WHERE encounter_id = $1", [c.encounterId])).rows[0].id;
        await o.query(
          `INSERT INTO ed_disposition (ed_case_id, patient_id, kind, reason, disposed_by_staff_id, age_years_at_disposition, dues_paise_at_disposition, dues_status, death_at, death_cause, brought_dead)
           VALUES ($1::uuid, $2::uuid, 'DEATH', 'Found', $3::uuid, 35, 0, 'SETTLED', $4::timestamptz, 'Found dead', $5)`,
          [id, c.patient.id, w.doctor.staffId, new Date(at.getTime() - hoursBefore * 3600_000).toISOString(), brought],
        );
        return null;
      } catch (e) {
        return e.code === "23514" ? `${e.code} ${e.constraint}` : e.code;
      } finally {
        await o.query("ROLLBACK").catch(() => {});
        await o.end();
      }
    };
    expect(await sql(3, false)).toBe("HIS21");
    expect(await sql(3, true)).toBeNull();
    expect(await sql(26, true)).toBe("HIS21");
  });
});

describe("a handed-over case no longer changes", () => {
  it("refuses to cancel its order item or prescription (409 ed_case_closed), and to change its vitals in SQL", async () => {
    const c = await arrive(w);
    await triageCase(w, c, "YELLOW", { vitals: { heightCm: null, weightKg: null, systolic: 118, diastolic: 76, pulse: 80, temperature: null, spo2: 98 } });
    const taken = await takeCase(w.doctor.browser, c);
    await signNote(w.doctor.browser, taken);
    const item = await order(taken, lw.services.cbc.id);
    const rx = await prescribe(taken);
    const cur = await w.doctor.browser.get(`${E}/cases/${c.encounterId}`);
    const d = await dispose(w.doctor.browser, cur.body.case, { kind: "HOME" });
    expect(d.status).toBe(201);
    const h = await w.nurse.browser.post(`${E}/cases/${c.encounterId}/handover`, { version: d.body.case.version, departedAt: null, note: null, lamaFormSigned: false }, key());
    expect(h.status).toBe(201);
    const cancelItem = await w.doctor.browser.post(`${O}/order-items/${item.id}/cancel`, { reason: "Not needed", version: item.version });
    expect(cancelItem.status).toBe(409);
    expect(cancelItem.body.code).toBe("ed_case_closed");
    const cancelRx = await w.doctor.browser.post(`${O}/prescriptions/${rx.id}/cancel`, { reason: "Not needed", version: rx.version });
    expect(cancelRx.status).toBe(409);
    expect(cancelRx.body.code).toBe("ed_case_closed");
    const o = await ownerClient();
    try {
      for (const sql of [
        "UPDATE clinical_order_item SET status = 'CANCELLED', cancel_reason = 'x', version = version + 1 WHERE encounter_id = $1",
        "UPDATE vitals SET version = version + 1 WHERE encounter_id = $1",
        "UPDATE prescription SET status = 'CANCELLED', cancel_reason = 'x', version = version + 1 WHERE encounter_id = $1",
      ]) {
        await o.query("BEGIN");
        await o.query("SELECT set_config('app.user_id', $1, true)", [w.doctor.userId]);
        const code = await o.query(sql, [c.encounterId]).then(() => null, (e) => e.code);
        await o.query("ROLLBACK");
        expect(code, sql).toBe("HIS21");
      }
    } finally {
      await o.end();
    }
  });
});

describe("the MLC register and the report role", () => {
  it("logs a register search with the ids it returned, and never the typed values", async () => {
    const ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const c = await takenCase(w);
    const marked = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/mlc`, {
      details: { nature: "ASSAULT", historyAsTold: "Assaulted with a stick near the market", injuriesNoted: "Contusion on the left forearm", policeStation: "Kotwali", intimatedAt: new Date(Date.now() - 600_000).toISOString(), intimationMode: "PHONE", officerName: null, gdEntryNo: null, broughtByPolice: false },
    }, key());
    expect(marked.status).toBe(201);
    const res = await ms.browser.post(`${E}/mlc/search`, {});
    expect(res.status).toBe(200);
    const ids = res.body.entries.map((e) => e.id);
    expect(ids).toContain(marked.body.mlc.id);
    const rows = (await ownerExec("SELECT detail FROM security_event WHERE kind = 'record_lookup' AND user_id = $1 AND detail->>'mode' = 'mlc_register'", [ms.user.id])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].detail).toMatchObject({ subject: "mlc_record", results: ids.length });
    expect(rows[0].detail.ids).toEqual(expect.arrayContaining(ids));
  });

  it("shows the report role no medico-legal case in the audit log or the number counters, and no table behind them", async () => {
    const hidden = (await ownerExec("SELECT count(*)::int AS n FROM report_audit_event WHERE table_name IN ('mlc_record', 'mlc_record_version') OR (table_name = 'ed_case' AND 'is_mlc' = ANY (changed_fields))")).rows[0].n;
    expect(hidden).toBe(0);
    expect((await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'mlc_record'")).rows[0].n).toBeGreaterThan(0); // the log has them: the view leaves them out
    expect((await ownerExec("SELECT count(*)::int AS n FROM report_audit_event")).rows[0].n).toBeGreaterThan(0);
    expect((await ownerExec("SELECT count(*)::int AS n FROM report_number_series_counter WHERE series = 'ed.mlc'")).rows[0].n).toBe(0);
    const acl = (await ownerExec(`SELECT has_table_privilege('his_report', 'audit_event', 'SELECT') AS a, has_table_privilege('his_report', 'number_series_counter', 'SELECT') AS b,
                                  has_table_privilege('his_report', 'report_audit_event', 'SELECT') AS c, has_table_privilege('his_report', 'report_number_series_counter', 'SELECT') AS d,
                                  has_table_privilege('his_app', 'report_audit_event', 'SELECT') AS e`)).rows[0];
    expect(acl).toEqual({ a: false, b: false, c: true, d: true, e: false });
  });
});

describe("the department list", () => {
  it("reaches the emergency doctor (Admit and To OPD) and the desk, and not the nurse", async () => {
    for (const who of [w.doctor, w.desk]) {
      const res = await who.browser.get(`${E}/options`);
      expect(res.status).toBe(200);
      expect(res.body.departments.length).toBeGreaterThan(0);
    }
    expect((await w.nurse.browser.get(`${E}/options`)).status).toBe(403);
  });
});
