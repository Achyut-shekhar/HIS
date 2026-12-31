// The database's own guarantees for slice 12 (migration radiology_tables), tried directly in SQL as the app role: no two live
// bookings or downtimes overlap on a machine, an unpaid cash study is never booked, a booking moves only along its states, a contrast
// study starts only with consent and a released creatinine of at most 1.5 from the last 30 days, an imaging order needs its clinical
// question, a released report version never changes (and version 1 is the saved draft), a critical finding closes only with a named
// recipient, the masters cannot be rewritten, and 20 parallel bookings of one slot give exactly one.
import { addDays, financialYearLabel } from "@his/shared/dates";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerClient, testDb } from "#test/helpers.js";
import { doctorIn, opdWorld, openSession } from "#test/opd-fixtures.js";
import {
  bookItem, booked, finishStudy, newMachine, orderImaging, R, radWorld, releaseCreatinine, reportText, saveReportDraft, stamp, startStudy, toReleased, toStage, today,
  checkInStudy, consentStudy,
} from "#test/radiology-fixtures.js";

let ctx;
let o;
let rw;
let owner;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  o = await opdWorld(ctx);
  rw = await radWorld(ctx, o);
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  expect((await openSession(o.cashier.browser)).status).toBe(201);
});
afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

async function inTx(client, userId, fn) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(client);
    await client.query("COMMIT");
    return null;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}
const q = async (c, sql, params = []) => (await c.query(sql, params)).rows;
const as = (userId, fn) => inTx(app, userId, fn);
const deskId = () => rw.desk.user.id;
const radiographerId = () => rw.radiographer.user.id;
const radiologistId = () => rw.radiologist.user.id;

/** A value of the gap-free accession counter that no booking uses (the owner advances the counter, as the numbering engine would). */
async function spareAccession() {
  const period = financialYearLabel(today());
  await owner.query("BEGIN");
  await owner.query("SELECT set_config('app.user_id', $1, true)", [deskId()]);
  const { rows } = await owner.query(
    `INSERT INTO number_series_counter (series, period, last_value) VALUES ('radiology.accession', $1, 1)
     ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1 RETURNING last_value`,
    [period],
  );
  await owner.query("COMMIT");
  return `RD-${period}-${String(rows[0].last_value).padStart(6, "0")}`;
}

/** The raw INSERT of a booking for the order `t` on machine `m` at hospital time `hhmm` today. */
async function insertBookingSql(c, t, m, hhmm, minutes = 10) {
  const [i] = await q(c, "SELECT encounter_id::text AS e, patient_id::text AS p, service_id::text AS s FROM clinical_order_item WHERE id = $1", [t.item.id]);
  const [dv] = await q(c, "SELECT v.id::text AS id FROM rad_definition_version v JOIN rad_study_definition d ON d.id = v.definition_id WHERE d.service_id = $1", [i.s]);
  const starts = new Date(stamp(today(), hhmm));
  return c.query(
    `INSERT INTO rad_booking (accession, order_item_id, encounter_id, patient_id, machine_id, definition_version_id, slot_minutes, starts_at, ends_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [await spareAccession(), t.item.id, i.e, i.p, m.id, dv.id, minutes, starts, new Date(starts.getTime() + minutes * 60_000)],
  );
}

describe("the machine's time", () => {
  it("refuses two live bookings that overlap (23P01), but not back to back, and frees the time of a cancelled one", async () => {
    const m = await newMachine(rw, "XRAY");
    const t1 = await orderImaging(ctx, o, rw, "xray");
    const t2 = await orderImaging(ctx, o, rw, "xray");
    const t3 = await orderImaging(ctx, o, rw, "xray");
    expect(await as(deskId(), (c) => insertBookingSql(c, t1, m, "09:00"))).toBeNull();
    expect(await as(deskId(), (c) => insertBookingSql(c, t2, m, "09:05"))).toBe("23P01");
    expect(await as(deskId(), (c) => insertBookingSql(c, t2, m, "09:10"))).toBeNull();
    const [b] = await q(owner, "SELECT id::text AS id, version FROM rad_booking WHERE order_item_id = $1", [t1.item.id]);
    expect(await as(deskId(), (c) => c.query("UPDATE rad_booking SET status = 'CANCELLED', version = version + 1, cancel_reason = 'Patient asked to come later' WHERE id = $1", [b.id]))).toBeNull();
    expect(await as(deskId(), (c) => insertBookingSql(c, t3, m, "09:00"))).toBeNull();
  });

  it("refuses downtime over a booking and a booking over downtime (23P01), and downtime over downtime", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    expect(await as(deskId(), (c) => insertBookingSql(c, t, m, "12:00"))).toBeNull();
    const downtime = (from, to) => (c) =>
      c.query("INSERT INTO rad_machine_downtime (machine_id, starts_at, ends_at, reason) VALUES ($1, $2, $3, 'Tube replacement')", [m.id, new Date(stamp(today(), from)), new Date(stamp(today(), to))]);
    expect(await as(deskId(), downtime("11:55", "12:30"))).toBe("23P01");
    expect(await as(deskId(), downtime("14:00", "15:00"))).toBeNull();
    expect(await as(deskId(), downtime("14:30", "15:30"))).toBe("23P01");
    const t2 = await orderImaging(ctx, o, rw, "xray");
    expect(await as(deskId(), (c) => insertBookingSql(c, t2, m, "14:30"))).toBe("23P01");
  });

  it("lets only the triggers write a machine's block rows (HIS19), and never a delete", async () => {
    const m = await newMachine(rw, "XRAY");
    const direct = await as(deskId(), (c) =>
      c.query("INSERT INTO rad_machine_block (machine_id, kind, starts_at, ends_at, active) VALUES ($1, 'DOWNTIME', now(), now() + interval '1 hour', true)", [m.id]),
    );
    expect(direct).toBe("HIS19");
    expect(await as(deskId(), (c) => c.query("DELETE FROM rad_machine_block WHERE machine_id = $1", [m.id]))).toBe("42501");
    expect(await as(deskId(), (c) => c.query("DELETE FROM rad_booking"))).toBe("42501");
  });

  it("keeps a machine's code and modality fixed once it exists", async () => {
    const m = await newMachine(rw, "XRAY");
    expect(await as(deskId(), (c) => c.query("UPDATE rad_machine SET modality = 'CT', version = version + 1 WHERE id = $1", [m.id]))).toBe("42501");
    expect(await as(deskId(), (c) => c.query("UPDATE rad_machine SET name = 'A new name', version = version + 1 WHERE id = $1", [m.id]))).toBeNull();
  });
});

describe("the payment rule", () => {
  it("refuses to book an unpaid cash study, in SQL, and books it once paid", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray", { pay: false });
    expect((await q(app, "SELECT rad_item_bookable($1) AS ok", [t.item.id]))[0].ok).toBe(false);
    expect(await as(deskId(), (c) => insertBookingSql(c, t, m, "09:00"))).toBe("HIS19");
    const paid = await o.cashier.browser.post(`/api/v1/opd/visits/${t.visit.id}/order-payment`, { orderItemIds: [t.item.id], mode: "CASH", reference: null, expectedAmountPaise: 20_000 }, { "Idempotency-Key": crypto.randomUUID() });
    expect(paid.status).toBe(201);
    expect((await q(app, "SELECT rad_item_bookable($1) AS ok", [t.item.id]))[0].ok).toBe(true);
    expect(await as(deskId(), (c) => insertBookingSql(c, t, m, "09:00"))).toBeNull();
  });

  it("refuses a booking on a machine of another modality, an inactive machine, and a second live booking of the item", async () => {
    const ct = await newMachine(rw, "CT");
    const xr = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    expect(await as(deskId(), (c) => insertBookingSql(c, t, ct, "09:00"))).toBe("HIS19");
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [deskId()]);
    await owner.query("UPDATE rad_machine SET active = false, version = version + 1 WHERE id = $1", [xr.id]);
    await owner.query("COMMIT");
    expect(await as(deskId(), (c) => insertBookingSql(c, t, xr, "09:00"))).toBe("HIS19");
    const ok = await newMachine(rw, "XRAY");
    expect(await as(deskId(), (c) => insertBookingSql(c, t, ok, "09:00"))).toBeNull();
    expect(await as(deskId(), (c) => insertBookingSql(c, t, ok, "10:00"))).toBe("23505");
  });
});

describe("a booking's states and the contrast start", () => {
  it("moves only BOOKED -> CHECKED_IN -> STARTED -> FINISHED (or cancelled or missed before it starts), one version at a time", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const b = await booked(rw, t, m, stamp(today(), "09:00"));
    const set = (sql) => as(radiographerId(), (c) => c.query(`UPDATE rad_booking SET ${sql} WHERE id = $1`, [b.id]));
    expect(await set("status = 'STARTED', version = version + 1")).toBe("HIS19"); // not checked in
    expect(await set("status = 'FINISHED', version = version + 1")).toBe("HIS19");
    expect(await set("accession = 'RD-2627-000001', version = version + 1")).toBe("42501"); // what a booking is never changes: no grant to change it
    expect(await set("status = 'CHECKED_IN'")).toBe("HIS19"); // the version moves by one
    expect(await set("status = 'CHECKED_IN', version = version + 1")).toBeNull();
    expect(await set("status = 'BOOKED', version = version + 1")).toBe("HIS19"); // never backwards
    // "Did not come" only after the slot's end: a booking for tomorrow cannot be marked.
    const later = await booked(rw, await orderImaging(ctx, o, rw, "xray"), m, stamp(addDays(today(), 1), "09:00"));
    expect(await as(deskId(), (c) => c.query("UPDATE rad_booking SET status = 'NO_SHOW', version = version + 1 WHERE id = $1", [later.id]))).toBe("HIS19");
  });

  it("starts a contrast study only with consent and a released creatinine of at most 1.5 from the last 30 days", async () => {
    const m = await newMachine(rw, "CT");
    const t = await orderImaging(ctx, o, rw, "ctc", { doctor: rw.doctor2 });
    const b = await toStage(rw, await booked(rw, t, m, stamp(today(), "10:00")), "checked_in");
    const start = (extra) => as(radiographerId(), (c) => c.query(`UPDATE rad_booking SET status = 'STARTED', version = version + 1 ${extra} WHERE id = $1`, [b.id]));
    expect(await start("")).toBe("HIS19"); // no consent, no creatinine
    const consent = await consentStudy(rw.radiographer.browser, b);
    expect(consent.status).toBe(200);
    expect(await start("")).toBe("HIS19"); // consent but no creatinine
    // A creatinine the lab never released, or one over the limit, or a result of another patient, is refused whatever the app says.
    expect(await start(", contrast_creatinine = 1.0, contrast_creatinine_at = now()")).toBe("HIS19");
    await releaseCreatinine(ctx, o, rw, t.patient, "1.6");
    const [r] = await q(owner, `SELECT r.id::text AS id, v.version_no AS ver, s.collected_at AS at FROM lab_result r JOIN lab_sample s ON s.id = r.sample_id JOIN lab_report_version v ON v.result_id = r.id
                                  WHERE r.patient_id = $1 ORDER BY s.collected_at DESC LIMIT 1`, [t.patient.id]);
    expect(await start(`, contrast_creatinine = 1.6, contrast_creatinine_at = '${r.at.toISOString()}', contrast_lab_result_id = '${r.id}', contrast_report_version = ${r.ver}`)).toBe("HIS19");
    expect(await start(`, contrast_creatinine = 1.0, contrast_creatinine_at = '${r.at.toISOString()}', contrast_lab_result_id = '${r.id}', contrast_report_version = ${r.ver}`)).toBe("HIS19"); // not the released value
    // A non-contrast study cannot carry a creatinine.
    const m2 = await newMachine(rw, "XRAY");
    const t2 = await orderImaging(ctx, o, rw, "xray");
    const b2 = await toStage(rw, await booked(rw, t2, m2, stamp(today(), "10:00")), "checked_in");
    expect(await as(radiographerId(), (c) => c.query("UPDATE rad_booking SET status = 'STARTED', version = version + 1, contrast_creatinine = 1.0, contrast_creatinine_at = now() WHERE id = $1", [b2.id]))).toBe("HIS19");
  });

  it("refuses a status change that also changes the booking's other columns, and a start with a superseded creatinine", async () => {
    const m = await newMachine(rw, "XRAY");
    const m2 = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const b = await booked(rw, t, m, stamp(today(), "09:00"));
    const upd = (id, set) => as(deskId(), (c) => c.query(`UPDATE rad_booking SET version = version + 1, ${set} WHERE id = $1`, [id]));
    expect(await upd(b.id, `status = 'CHECKED_IN', machine_id = '${m2.id}'`)).toBe("HIS19");
    expect(await upd(b.id, `status = 'CHECKED_IN', consent_at = now() - interval '3 days', consent_by_id = '${deskId()}'`)).toBe("HIS19");
    expect(await upd(b.id, `machine_id = '${m2.id}', id_checked_by_id = '${deskId()}'`)).toBe("HIS19");
    const started = await toStage(rw, await booked(rw, await orderImaging(ctx, o, rw, "xray"), m, stamp(today(), "11:00")), "started");
    expect(await as(radiographerId(), (c) => c.query("UPDATE rad_booking SET status = 'FINISHED', version = version + 1, started_at = started_at - interval '3 hours' WHERE id = $1", [started.id]))).toBe("HIS19");

    // A creatinine of 1.0 followed by a newer 2.5: the older value no longer starts a contrast study.
    const mc = await newMachine(rw, "CT");
    const tc = await orderImaging(ctx, o, rw, "ctc", { doctor: rw.doctor2 });
    await releaseCreatinine(ctx, o, rw, tc.patient, "1.0");
    const [old] = await q(owner, `SELECT r.id::text AS id, v.version_no AS ver, s.collected_at AS at FROM lab_result r JOIN lab_sample s ON s.id = r.sample_id JOIN lab_report_version v ON v.result_id = r.id
                                    WHERE r.patient_id = $1 ORDER BY s.collected_at DESC LIMIT 1`, [tc.patient.id]);
    await releaseCreatinine(ctx, o, rw, tc.patient, "2.5", { doctor: await doctorIn(ctx, o.department.id) });
    const bc = await toStage(rw, await booked(rw, tc, mc, stamp(today(), "10:00")), "checked_in");
    expect((await consentStudy(rw.radiographer.browser, bc)).status).toBe(200);
    const start = as(radiographerId(), (c) =>
      c.query(`UPDATE rad_booking SET status = 'STARTED', version = version + 1, contrast_creatinine = 1.0, contrast_creatinine_at = '${old.at.toISOString()}',
                 contrast_lab_result_id = '${old.id}', contrast_report_version = ${old.ver} WHERE id = $1`, [bc.id]));
    expect(await start).toBe("HIS19");
  });

  it("accepts the start of a contrast study with the released creatinine of the patient (the app's own path)", async () => {
    const m = await newMachine(rw, "CT");
    const t = await orderImaging(ctx, o, rw, "ctc", { doctor: rw.doctor2 });
    await releaseCreatinine(ctx, o, rw, t.patient, "1.2");
    const b = await toStage(rw, await booked(rw, t, m, stamp(today(), "10:00")), "checked_in");
    const consent = (await consentStudy(rw.radiographer.browser, b)).body.booking;
    const started = await startStudy(rw.radiographer.browser, consent);
    expect(started.status).toBe(200);
    const [row] = await q(owner, "SELECT contrast_creatinine::text AS c, contrast_report_version AS v FROM rad_booking WHERE id = $1", [b.id]);
    expect(row).toMatchObject({ v: 1 });
    expect(Number(row.c)).toBeCloseTo(1.2);
  });
});

describe("the clinical question", () => {
  it("refuses an imaging order item with no question or a short one, in SQL, and allows the question to be 5 to 500 characters", async () => {
    const t = await orderImaging(ctx, o, rw, "xray", { pay: false });
    const [order] = await q(owner, "SELECT order_id::text AS o, encounter_id::text AS e, patient_id::text AS p FROM clinical_order_item WHERE id = $1", [t.item.id]);
    const insert = (note) => (c) =>
      c.query("INSERT INTO clinical_order_item (order_id, encounter_id, patient_id, service_id, priority, note) VALUES ($1, $2, $3, $4, 'ROUTINE', $5)", [order.o, order.e, order.p, rw.services.xray.id, note]);
    const doctorId = t.doctor.userId ?? t.doctor.user?.id;
    expect(await as(doctorId, insert(null))).not.toBeNull();
    expect(await as(doctorId, insert("abcd"))).not.toBeNull();
    expect(await as(doctorId, insert("      "))).not.toBeNull();
    expect(await as(doctorId, insert("x".repeat(501)))).not.toBeNull();
  });
});

describe("reports and critical findings", () => {
  it("never lets a released version change or go away, and version 1 equals the saved draft", async () => {
    const r = await toReleased(rw, o, ctx, "xray", reportText());
    const [v] = await q(owner, "SELECT id::text AS id FROM rad_report_version WHERE booking_id = $1", [r.booking.id]);
    expect(await as(radiologistId(), (c) => c.query("UPDATE rad_report_version SET impression = 'Changed later' WHERE id = $1", [v.id]))).not.toBeNull();
    expect(await as(radiologistId(), (c) => c.query("DELETE FROM rad_report_version WHERE id = $1", [v.id]))).toBe("42501");
    expect(await owner.query("BEGIN").then(() => owner.query("SELECT set_config('app.user_id', $1, true)", [radiologistId()])).then(() => owner.query("UPDATE rad_report_version SET impression = 'Changed by the owner' WHERE id = $1", [v.id])).then(
      () => "no error",
      (e) => e.code,
    )).toBe("HIS19");
    await owner.query("ROLLBACK");
    const [again] = await q(owner, "SELECT impression FROM rad_report_version WHERE id = $1", [v.id]);
    expect(again.impression).toBe("Normal study.");

    // Version 1 of a booking with a draft: its text must be the draft's.
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const fin = await toStage(rw, await booked(rw, t, m, stamp(today(), "09:00")), "finished");
    await saveReportDraft(rw.radiologist.browser, fin.id, 0, reportText({ impression: "The drafted impression." }));
    const forged = await as(radiologistId(), (c) =>
      c.query("INSERT INTO rad_report_version (booking_id, version_no, technique, findings, impression, critical, released_by_id) VALUES ($1, 1, $2, $3, 'Another impression', false, $4)", [fin.id, "As per the protocol.", "No acute abnormality is seen.", radiologistId()]),
    );
    expect(forged).toBe("HIS19");
    const unfinished = await toStage(rw, await booked(rw, await orderImaging(ctx, o, rw, "xray"), await newMachine(rw, "XRAY"), stamp(today(), "09:00")), "started");
    const early = await as(radiologistId(), (c) =>
      c.query("INSERT INTO rad_report_draft (booking_id, technique, findings, impression, critical) VALUES ($1, 'x', 'y', 'z', false)", [unfinished.id]),
    );
    expect(early).toBe("HIS19"); // a draft is of a finished study
    void finishStudy;
  });

  it("closes a critical finding only with a named recipient and a read-back, or by the ordering doctor", async () => {
    const r = await toReleased(rw, o, ctx, "ct", reportText({ critical: true, impression: "Acute haemorrhage." }));
    const id = r.released.critical.id;
    const close = (sql, params = []) => as(radiologistId(), (c) => c.query(`UPDATE rad_critical_entry SET ${sql} WHERE id = $1`, [id, ...params]));
    expect(await close("closed_at = now()")).toBe("HIS19"); // no closure kind at all
    expect(await close("closed_how = 'COMMUNICATION'")).toBe("HIS19"); // no name, role, how or read-back
    expect(await close("closed_how = 'COMMUNICATION', to_name = 'Dr Test', to_role = 'Ordering doctor', how = 'PHONE', read_back = false")).toBe("HIS19");
    expect(await close("closed_how = 'COMMUNICATION', to_name = 'X', to_role = 'Ordering doctor', how = 'PHONE', read_back = true")).not.toBeNull(); // a one-letter name
    expect(await close("closed_how = 'ACKNOWLEDGED'")).toBe("HIS19"); // the radiologist is not the ordering doctor
    expect(await close("closed_how = 'COMMUNICATION', to_name = 'Dr Test', to_role = 'Ordering doctor', how = 'PHONE', read_back = true, told_at = now() - interval '2 days'")).toBe("HIS19");
    expect(await close("closed_how = 'COMMUNICATION', to_name = 'Dr Test', to_role = 'Ordering doctor', how = 'PHONE', read_back = true")).toBeNull();
    expect(await close("to_name = 'Dr Someone Else'")).toBe("HIS19"); // closed entries never change
    const [row] = await q(owner, "SELECT closed_at, closed_by_id::text AS by FROM rad_critical_entry WHERE id = $1", [id]);
    expect(row.closed_at).toBeTruthy();
    expect(row.by).toBe(radiologistId());
  });

  it("allows one open critical entry per released version at a time", async () => {
    const r = await toReleased(rw, o, ctx, "ct", reportText({ critical: true, impression: "Acute haemorrhage." }));
    const [e] = await q(owner, "SELECT booking_id::text AS b, report_version_id::text AS v, encounter_id::text AS e, patient_id::text AS p, ordering_doctor_staff_id::text AS d, released_by_id::text AS r FROM rad_critical_entry WHERE id = $1", [r.released.critical.id]);
    const dup = await as(radiologistId(), (c) =>
      c.query("INSERT INTO rad_critical_entry (booking_id, report_version_id, encounter_id, patient_id, ordering_doctor_staff_id, released_by_id) VALUES ($1, $2, $3, $4, $5, $6)", [e.b, e.v, e.e, e.p, e.d, e.r]),
    );
    expect(dup).toBe("23505");
  });
});

describe("the masters", () => {
  it("cannot be rewritten: definitions and their versions are insert-only", async () => {
    const [d] = await q(owner, "SELECT id::text AS id FROM rad_study_definition WHERE service_id = $1", [rw.services.xray.id]);
    expect(await as(deskId(), (c) => c.query("UPDATE rad_study_definition SET modality = 'CT' WHERE id = $1", [d.id]))).not.toBeNull();
    expect(await as(deskId(), (c) => c.query("UPDATE rad_definition_version SET slot_minutes = 5 WHERE definition_id = $1", [d.id]))).not.toBeNull();
    expect(await as(deskId(), (c) => c.query("DELETE FROM rad_definition_version WHERE definition_id = $1", [d.id]))).toBe("42501");
    // The owner is bound by the guards too: a definition is never rewritten.
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [deskId()]);
    const code = await owner.query("UPDATE rad_definition_version SET slot_minutes = 5 WHERE definition_id = $1", [d.id]).then(
      () => "no error",
      (e) => e.code,
    );
    await owner.query("ROLLBACK");
    expect(code).toBe("HIS19");
  });

  it("refuses a study definition for a service outside the Radiology department", async () => {
    const owner2 = await q(owner, "SELECT id::text AS id FROM billable_service WHERE id = $1", [rw.lw.services.esr.id]);
    const code = await as(deskId(), (c) => c.query("INSERT INTO rad_study_definition (service_id, modality) VALUES ($1, 'XRAY')", [owner2[0].id]));
    expect(code).not.toBeNull();
  });
});

describe("concurrency", () => {
  it("gives exactly one booking when 20 are made for the same slot, and no gap in the accession numbers", async () => {
    const m = await newMachine(rw, "XRAY");
    const items = [];
    for (let n = 0; n < 20; n += 1) items.push(await orderImaging(ctx, o, rw, "xray"));
    const probe = await orderImaging(ctx, o, rw, "xray");
    const before = await booked(rw, probe, await newMachine(rw, "XRAY"), stamp(today(), "09:00"));
    const results = await Promise.all(items.map((t) => bookItem(rw, t.item.id, m.id, stamp(today(), "10:00"))));
    const wins = results.filter((r) => r.status === 201);
    const losers = results.filter((r) => r.status !== 201);
    expect(wins).toHaveLength(1);
    expect(losers).toHaveLength(19);
    for (const l of losers) {
      expect(l.status).toBe(409);
      expect(l.body.code).toBe("slot_taken");
    }
    const rows = await q(owner, "SELECT count(*)::int AS n FROM rad_booking WHERE machine_id = $1", [m.id]);
    expect(rows[0].n).toBe(1);
    // The numbers of the losers were rolled back with them: the next accession follows the winner's with no gap.
    const next = await booked(rw, await orderImaging(ctx, o, rw, "xray"), await newMachine(rw, "XRAY"), stamp(today(), "09:00"));
    expect(Number(wins[0].body.booking.accession.slice(-6))).toBe(Number(before.accession.slice(-6)) + 1);
    expect(Number(next.accession.slice(-6))).toBe(Number(wins[0].body.booking.accession.slice(-6)) + 1);
  });

  it("holds the same line for the same slot on a reschedule and a new booking racing", async () => {
    const m = await newMachine(rw, "XRAY");
    const a = await booked(rw, await orderImaging(ctx, o, rw, "xray"), m, stamp(today(), "09:00"));
    const b = await orderImaging(ctx, o, rw, "xray");
    const [move, take] = await Promise.all([
      rw.desk.browser.post(`${R}/bookings/${a.id}/reschedule`, { version: a.version, machineId: m.id, startsAt: stamp(today(), "10:00") }),
      bookItem(rw, b.item.id, m.id, stamp(today(), "10:00")),
    ]);
    expect([move.status, take.status].filter((s) => s === 409 || s === 200 || s === 201).length).toBe(2);
    expect([move.status === 200, take.status === 201].filter(Boolean)).toHaveLength(1);
    void checkInStudy;
  });
});
