// The database's own guarantees for OT bookings, the pre-anaesthetic check, the procedure consent and the item kinds (slice 22, HIS30), tried directly in
// SQL as the app role, each try rolled back: who may book, the overlap exclusion, the frozen booking, confirmation (checked at commit), the append-only
// check and consent, no DELETE, and the drug-only tables refusing consumables and implants.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createService, createTestContext, ownerExec, testDb } from "#test/helpers.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { booked, confirmedBooking, otWorld, recordPac, createStockItem } from "#test/ot-fixtures.js";

let ctx;
let w;
let app;
let p1;
let consumable;
let who;
const HOUR = 3_600_000;
let slotN = 0; // theatres of this file's own: no other file books them
const slot = () => new Date(Math.ceil((Date.now() + HOUR) / 60_000) * 60_000 + slotN++ * 90 * 60_000).toISOString();

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await otWorld(ctx, { name: "db" });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  p1 = (await wardPatient(ctx, w)).admission;
  consumable = await createStockItem({ kind: "CONSUMABLE", code: `CON-${w.tag}`, name: `Gauze ${w.tag}` });
  const stranger = w.stranger;
  const people = { doctor: w.doctor, stranger, anaesthetist: w.anaesthetist, nurse: w.otNurse, nurse2: w.otNurse2, ward: w.nurseA };
  who = {};
  for (const [k, p] of Object.entries(people)) who[k] = p.user?.id ?? p.userId;
}, 300_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});

/** Runs fn as user `u` in a transaction that is rolled back, or committed with `commit`. Resolves to the SQLSTATE of the error, or null. */
async function inTx(u, fn, { commit = false } = {}) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [who[u]]);
    await fn(app);
    await app.query(commit ? "COMMIT" : "ROLLBACK");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}

const insertBooking = (c, adm, over = {}) => {
  const v = {
    procedure_service_id: `'${w.procedure.id}'`,
    procedure_text: "'Fixation of the left femur'",
    side: "'LEFT'",
    surgeon_staff_id: `'${w.doctor.staffId}'`,
    theatre_id: `'${w.theatres[1].id}'`,
    start_at: `'${slot()}'`,
    duration_min: "40",
    ...over,
  };
  return c.query(
    `INSERT INTO ot_booking (admission_id, patient_id, ${Object.keys(v).join(", ")})
     SELECT a.id, a.patient_id, ${Object.values(v).join(", ")} FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
    [adm.id],
  );
};

describe("who may book, and what (HIS30)", () => {
  it("allows a doctor of the admission's department, and sets the end, the status and the version itself", async () => {
    let row;
    expect(await inTx("doctor", async (c) => { const id = (await insertBooking(c, p1, { status: "'CONFIRMED'", version: "7", end_at: "now()" })).rows[0].id; row = (await c.query("SELECT status, version, end_at - start_at AS len FROM ot_booking WHERE id = $1::uuid", [id])).rows[0]; })).toBeNull();
    expect(row).toMatchObject({ status: "BOOKED", version: 0 });
    expect(row.len).toMatchObject({ minutes: 40 });
  });

  it("refuses a doctor of another department, an anaesthetist, an OT nurse, a ward nurse and an admission not in the ward", async () => {
    for (const u of ["stranger", "anaesthetist", "nurse", "ward"]) expect(await inTx(u, (c) => insertBooking(c, p1)), u).toBe("HIS30");
    expect(await inTx("doctor", (c) => c.query("UPDATE admission SET status = 'DISCHARGED' WHERE id = $1::uuid", [p1.id]).then(() => insertBooking(c, p1)))).not.toBeNull();
  });

  it("refuses a patient other than the admission's, a service that is not an operation, a surgeon of another department, an anaesthetist who is not one, a start in the past or beyond 30 days", async () => {
    const otherPatient = (await wardPatient(ctx, w)).admission.patient.id;
    expect(await inTx("doctor", (c) => c.query("INSERT INTO ot_booking (admission_id, patient_id, procedure_service_id, procedure_text, side, surgeon_staff_id, theatre_id, start_at, duration_min) VALUES ($1::uuid, $5::uuid, $2::uuid, 'Fixation of the femur', 'LEFT', $3::uuid, $4::uuid, now() + interval '2 days', 40)", [p1.id, w.procedure.id, w.doctor.staffId, w.theatres[1].id, otherPatient]))).toBe("HIS30");
    const other = (await createService(ctx.prisma, { category: "PROCEDURE", code: `PR-${w.tag}`, name: `Dressing ${w.tag}` })).id;
    expect(await inTx("doctor", (c) => insertBooking(c, p1, { procedure_service_id: `'${other}'` }))).toBe("HIS30");
    expect(await inTx("doctor", (c) => insertBooking(c, p1, { surgeon_staff_id: `'${w.stranger.staffId}'` }))).toBe("HIS30");
    expect(await inTx("doctor", (c) => insertBooking(c, p1, { anaesthetist_staff_id: `'${w.doctor.staffId}'` }))).toBe("HIS30");
    expect(await inTx("doctor", (c) => insertBooking(c, p1, { start_at: "now() - interval '5 minutes'" }))).toBe("HIS30");
    expect(await inTx("doctor", (c) => insertBooking(c, p1, { start_at: "now() + interval '31 days'" }))).toBe("HIS30");
    expect(await inTx("doctor", (c) => insertBooking(c, p1, { anaesthetist_staff_id: `'${w.anaesthetist.staffId}'` }))).toBeNull();
  });

  it("keeps the shape: a duration of 15 to 720, a side, a text of clean characters", async () => {
    for (const over of [{ duration_min: "14" }, { duration_min: "721" }, { side: "'UP'" }, { procedure_text: "'x'" }, { procedure_text: "E'Left\\u202Eknee'" }, { planned_anaesthesia: "'MAGIC'" }]) {
      expect(await inTx("doctor", (c) => insertBooking(c, p1, over)), JSON.stringify(over)).toBe("23514");
    }
  });
});

describe("one booking per slot of a theatre (the end is exclusive)", () => {
  it("refuses an overlap with an active booking (23P01), allows the next one back to back, and ignores a cancelled one", async () => {
    const start = new Date(Date.now() + 20 * 24 * HOUR).toISOString();
    const at = (min) => `'${new Date(Date.parse(start) + min * 60_000).toISOString()}'`;
    expect(await inTx("doctor", async (c) => {
      await insertBooking(c, p1, { start_at: `'${start}'`, theatre_id: `'${w.theatres[0].id}'` });
      await insertBooking(c, p1, { start_at: at(39), theatre_id: `'${w.theatres[0].id}'` });
    })).toBe("23P01");
    expect(await inTx("doctor", async (c) => {
      await insertBooking(c, p1, { start_at: `'${start}'`, theatre_id: `'${w.theatres[0].id}'` });
      await insertBooking(c, p1, { start_at: at(40), theatre_id: `'${w.theatres[0].id}'` });
      await insertBooking(c, p1, { start_at: `'${start}'`, theatre_id: `'${w.theatres[1].id}'` });
    })).toBeNull();
    expect(await inTx("doctor", async (c) => {
      const id = (await insertBooking(c, p1, { start_at: `'${start}'`, theatre_id: `'${w.theatres[0].id}'` })).rows[0].id;
      await c.query("UPDATE ot_booking SET status = 'CANCELLED', cancel_reason = 'Patient not fit', version = version + 1 WHERE id = $1::uuid", [id]);
      await insertBooking(c, p1, { start_at: `'${start}'`, theatre_id: `'${w.theatres[0].id}'` });
    })).toBeNull();
  });
});

describe("the frozen booking and its moves", () => {
  it("never changes what it says; reschedule needs a reason; cancel needs a reason and a doctor of the department or the unit's OT nurse", async () => {
    const b = await booked(w, p1, { startAt: slot() });
    const upd = (u, set, id = b.id) => inTx(u, (c) => c.query(`UPDATE ot_booking SET ${set} WHERE id = $1::uuid`, [id]));
    expect(await upd("doctor", "procedure_text = 'Something else entirely'")).toBe("42501");
    expect(await upd("doctor", "start_at = start_at + interval '1 hour'")).toBe("HIS30");
    expect(await upd("doctor", "start_at = start_at + interval '1 hour', reschedule_reason = 'Surgeon busy'")).toBeNull();
    expect(await upd("stranger", "start_at = start_at + interval '1 hour', reschedule_reason = 'Surgeon busy'")).toBe("HIS30");
    expect(await upd("anaesthetist", "start_at = start_at + interval '1 hour', reschedule_reason = 'Surgeon busy'")).toBe("HIS30");
    expect(await upd("doctor", "status = 'CLOSED'")).toBe("HIS30");
    expect(await upd("doctor", "status = 'CANCELLED'")).toBe("HIS30"); // no reason
    expect(await upd("doctor", "status = 'IN_PROGRESS'")).toBe("HIS30");
    const cancelSet = "status = 'CANCELLED', cancel_reason = 'Patient not fit', cancelled_at = now(), cancelled_by_id = his_current_user_id()";
    expect(await upd("doctor", cancelSet)).toBeNull();
    expect(await upd("nurse", cancelSet)).toBeNull();
    for (const u of ["stranger", "nurse2", "ward", "anaesthetist"]) expect(await upd(u, cancelSet), u).toBe("HIS30");
    // a cancelled booking moves no more
    await inTx("doctor", () => {}, {});
    const gone = await booked(w, p1, { startAt: slot() });
    await inTx("doctor", (c) => c.query("UPDATE ot_booking SET status = 'CANCELLED', cancel_reason = 'Patient not fit' WHERE id = $1::uuid", [gone.id]), { commit: true });
    expect(await upd("doctor", "status = 'BOOKED'", gone.id)).toBe("HIS30");
    expect(await upd("doctor", "cancel_reason = 'Changed my mind'", gone.id)).toBe("HIS30");
  });

  it("refuses a delete (no privilege), and the implants a booking needs are written with it only", async () => {
    const b = await booked(w, p1, { startAt: slot(), implantsNeeded: [{ itemId: w.implant.id, quantity: 1 }] });
    expect(await inTx("doctor", (c) => c.query("DELETE FROM ot_booking WHERE id = $1::uuid", [b.id]))).toBe("42501");
    expect(await inTx("doctor", (c) => c.query("DELETE FROM ot_booking_implant WHERE booking_id = $1::uuid", [b.id]))).toBe("42501");
    expect(await inTx("doctor", (c) => c.query("UPDATE ot_booking_implant SET quantity = 3 WHERE booking_id = $1::uuid", [b.id]))).toBe("42501");
    expect(await inTx("doctor", (c) => c.query("INSERT INTO ot_booking_implant (booking_id, item_id, quantity) VALUES ($1::uuid, $2::uuid, 1)", [b.id, w.implant.id]))).toBe("HIS30");
    expect(await inTx("doctor", (c) => c.query("INSERT INTO ot_booking_implant (booking_id, item_id, quantity) VALUES ($1::uuid, $2::uuid, 1)", [b.id, consumable.id]))).toBe("HIS30");
  });
});

describe("confirmation is checked at commit", () => {
  it("refuses a CONFIRMED booking without a fit check and a live consent, and allows it with both", async () => {
    const b = await booked(w, p1, { startAt: slot() });
    const confirm = (c) => c.query("UPDATE ot_booking SET status = 'CONFIRMED', version = version + 1 WHERE id = $1::uuid", [b.id]);
    expect(await inTx("doctor", confirm, { commit: true })).toBe("HIS30");
    expect((await ownerExec("SELECT status FROM ot_booking WHERE id = $1::uuid", [b.id])).rows[0].status).toBe("BOOKED");
    const c2 = await confirmedBooking(w, p1, { startAt: slot() });
    expect(c2.status).toBe("CONFIRMED");
    // a later NOT_FIT check, a voided consent or a move beyond the validity, each leaving the booking CONFIRMED, fail at commit
    expect(await inTx("anaesthetist", (c) => c.query("INSERT INTO ot_pac (booking_id, version, asa_class, emergency, mallampati, history, fitness, planned_anaesthesia) VALUES ($1::uuid, 2, 'II', false, 2, 'Reviewed again', 'NOT_FIT', 'SPINAL')", [c2.id]), { commit: true })).toBe("HIS30");
    expect(await inTx("doctor", (c) => c.query("UPDATE ot_procedure_consent SET voided_at = now(), void_reason = 'Wrong form' WHERE booking_id = $1::uuid", [c2.id]), { commit: true })).toBe("HIS30");
    expect(await inTx("doctor", (c) => c.query("UPDATE ot_booking SET start_at = start_at + interval '9 days', reschedule_reason = 'Later' WHERE id = $1::uuid", [c2.id]), { commit: true })).toBe("HIS30");
    expect((await ownerExec("SELECT status FROM ot_booking WHERE id = $1::uuid", [c2.id])).rows[0].status).toBe("CONFIRMED");
  });
});

describe("the check and the consent are append-only", () => {
  it("a check: only an anaesthetist signs, the next version, the signing time is stamped, and it never changes or goes", async () => {
    const b = await booked(w, p1, { startAt: slot() });
    const row = (ver, over = "") => `INSERT INTO ot_pac (booking_id, version, asa_class, emergency, mallampati, history, fitness, planned_anaesthesia${over ? ", signed_at" : ""}) VALUES ('${b.id}'::uuid, ${ver}, 'II', false, 2, 'Reviewed', 'FIT', 'SPINAL'${over ? ", " + over : ""})`;
    expect(await inTx("doctor", (c) => c.query(row(1)))).toBe("HIS30");
    expect(await inTx("nurse", (c) => c.query(row(1)))).toBe("HIS30");
    expect(await inTx("anaesthetist", (c) => c.query(row(2)))).toBe("HIS30");
    let signed;
    expect(await inTx("anaesthetist", async (c) => { await c.query(row(1, "'2020-01-01'")); signed = (await c.query("SELECT signed_at > now() - interval '1 minute' AS fresh FROM ot_pac WHERE booking_id = $1::uuid", [b.id])).rows[0].fresh; })).toBeNull();
    expect(signed).toBe(true);
    const r = await recordPac(w, b.id);
    expect(r.status).toBe(201);
    expect(await inTx("anaesthetist", (c) => c.query("UPDATE ot_pac SET fitness = 'NOT_FIT' WHERE booking_id = $1::uuid", [b.id]))).toBe("42501");
    expect(await inTx("anaesthetist", (c) => c.query("DELETE FROM ot_pac WHERE booking_id = $1::uuid", [b.id]))).toBe("42501");
  });

  it("a consent: only a doctor of the department, a signer's name for a relative, one live per booking, voided once with a reason, never deleted", async () => {
    const b = await booked(w, p1, { startAt: slot() });
    const ins = (c, over = "") => c.query(`INSERT INTO ot_procedure_consent (booking_id, form_no, signer_kind, language, signed_at, anaesthesia_included${over ? ", " + over.split("=")[0] : ""}) VALUES ('${b.id}'::uuid, 'OT-C-9', 'PATIENT', 'ENGLISH', now() - interval '1 minute', true${over ? ", " + over.split("=")[1] : ""})`);
    for (const u of ["stranger", "anaesthetist", "nurse", "ward"]) expect(await inTx(u, (c) => ins(c)), u).toBe("HIS30");
    expect(await inTx("doctor", (c) => c.query(`INSERT INTO ot_procedure_consent (booking_id, form_no, signer_kind, language, signed_at, anaesthesia_included) VALUES ('${b.id}'::uuid, 'OT-C-9', 'RELATIVE', 'ENGLISH', now() - interval '1 minute', true)`))).toBe("23514");
    expect(await inTx("doctor", (c) => c.query(`INSERT INTO ot_procedure_consent (booking_id, form_no, signer_kind, language, signed_at, anaesthesia_included) VALUES ('${b.id}'::uuid, 'OT-C-9', 'PATIENT', 'ENGLISH', now() + interval '1 hour', true)`))).toBe("HIS30");
    expect(await inTx("doctor", (c) => c.query(`INSERT INTO ot_procedure_consent (booking_id, form_no, signer_kind, language, signed_at, anaesthesia_included) VALUES ('${b.id}'::uuid, 'OT-C-9', 'PATIENT', 'ENGLISH', now() - interval '8 days', true)`))).toBe("HIS30");
    expect(await inTx("doctor", async (c) => { await ins(c); await ins(c); })).toBe("23505");
    expect(await inTx("doctor", (c) => ins(c))).toBeNull();
    await inTx("doctor", (c) => ins(c), { commit: true });
    const id = (await ownerExec("SELECT id::text AS id FROM ot_procedure_consent WHERE booking_id = $1::uuid", [b.id])).rows[0].id;
    const void_ = (u, set) => inTx(u, (c) => c.query(`UPDATE ot_procedure_consent SET ${set} WHERE id = $1::uuid`, [id]));
    expect(await void_("doctor", "form_no = 'OT-C-10'")).toBe("42501");
    expect(await void_("doctor", "voided_at = now()")).toBe("HIS30");
    expect(await void_("stranger", "voided_at = now(), void_reason = 'Wrong form'")).toBe("HIS30");
    expect(await void_("nurse", "voided_at = now(), void_reason = 'Wrong form'")).toBe("HIS30");
    expect(await void_("doctor", "voided_at = now(), void_reason = 'Wrong form'")).toBeNull();
    expect(await inTx("doctor", (c) => c.query("DELETE FROM ot_procedure_consent WHERE id = $1::uuid", [id]))).toBe("42501");
  });
});

describe("drug-only tables take no consumable or implant (HIS30)", () => {
  it("prescription lines, dispense lines, medication orders and ward dispense lines refuse a non-DRUG item, as the database sees it", async () => {
    const item = consumable.id;
    expect(await inTx("doctor", (c) => c.query("INSERT INTO prescription_line (item_id) VALUES ($1::uuid)", [item]))).toBe("HIS30");
    expect(await inTx("doctor", (c) => c.query("INSERT INTO prescription_line (item_id) VALUES ($1::uuid)", [w.implant.id]))).toBe("HIS30");
    expect(await inTx("doctor", (c) => c.query("INSERT INTO dispense_line (item_id) VALUES ($1::uuid)", [item]))).toBe("HIS30");
    expect(await inTx("doctor", (c) => c.query("INSERT INTO ip_med_order (item_id) VALUES ($1::uuid)", [item]))).toBe("HIS30");
    expect(await inTx("doctor", (c) => c.query("INSERT INTO ip_dispense_line (item_id) VALUES ($1::uuid)", [item]))).toBe("HIS30");
  });

  it("keeps the item kinds' shape: a non-DRUG has no generic, a unit word and a name; an implant is serial tracked and a consumable is not; a drug needs a generic", async () => {
    const ins = (over) => ownerExec(`INSERT INTO drug_item (code, kind, brand_name, unit_word, serial_tracked${over.extra ?? ""}) VALUES ($1, $2, $3, $4, $5${over.vals ?? ""})`, [`X${Math.random().toString(36).slice(2, 8).toUpperCase()}`, over.kind ?? "CONSUMABLE", "name" in over ? over.name : "Syringe", "unit" in over ? over.unit : "piece", over.serial ?? false]);
    await expect(ins({ kind: "IMPLANT", serial: false })).rejects.toMatchObject({ code: "23514" });
    await expect(ins({ kind: "CONSUMABLE", serial: true })).rejects.toMatchObject({ code: "23514" });
    await expect(ins({ kind: "CONSUMABLE", unit: null })).rejects.toMatchObject({ code: "23514" });
    await expect(ins({ kind: "CONSUMABLE", name: null })).rejects.toMatchObject({ code: "23514" });
    await expect(ins({ kind: "DRUG" })).rejects.toMatchObject({ code: "23514" });
    await expect(ins({ kind: "WIDGET" })).rejects.toMatchObject({ code: "23514" });
    await expect(ins({ kind: "CONSUMABLE", extra: ", strength", vals: ", '5 mg'" })).rejects.toMatchObject({ code: "23514" });
  });
});
