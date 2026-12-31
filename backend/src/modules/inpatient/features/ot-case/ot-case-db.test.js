// The database's own guarantees for the OT case (slice 22, HIS30), tried directly in SQL as the app role, each try rolled back unless it needs the
// commit (the deferred checks): who may open a case, the window, the time order and gates, the checklist, the records, the close and its charges, the
// frozen closed case, no DELETE. Setup goes through the API (the people's steps); the attempts are raw SQL.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHECKLIST_ITEMS } from "@his/shared/ot-rules";
import { createTestContext, ownerExec, testDb } from "#test/helpers.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { confirmedBooking, otWorld } from "#test/ot-fixtures.js";
import { OTAPI, anaesthesiaBody, checkIn, close, completePhase, ok, priceOt, putTimes, readyToClose, sync } from "#test/ot-case-fixtures.js";

let ctx;
let w;
let app;
let who;
const MIN = 60_000;

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await otWorld(ctx, { name: "casedb" });
  sync(ctx);
  await priceOt(ctx, w.o.panel, [w.procedure.code]);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  const people = { doctor: w.doctor, stranger: w.stranger, anaesthetist: w.anaesthetist, nurse: w.otNurse, nurse2: w.otNurse2, ward: w.nurseA };
  who = {};
  for (const [k, p] of Object.entries(people)) who[k] = p.user?.id ?? p.userId;
}, 300_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});

/** Runs fn as user `u` in a transaction: rolled back, or committed with `commit`. Resolves to the SQLSTATE of the error, or null. */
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

async function near() {
  const r = await ownerExec("INSERT INTO ot_theatre (code, name, unit_id) VALUES ($1, 'Near theatre', $2::uuid) RETURNING id::text AS id", [`D${randomUUID().slice(0, 8).toUpperCase()}`, w.otUnit.id]);
  return { theatreId: r.rows[0].id, startAt: new Date(Date.now() + 5 * MIN).toISOString() };
}
/** A confirmed booking starting in five minutes in a theatre of its own: { a, b }. */
async function confirmed(over = {}) {
  sync(ctx);
  const a = (await wardPatient(ctx, w)).admission;
  const b = await confirmedBooking(w, a, { ...(await near()), ...over });
  return { a, b };
}
/** A case checked in through the API. */
async function opened() {
  const { a, b } = await confirmed();
  const c = await ok(await checkIn(w.otNurse, b.id, a.patient.uhid), 201);
  return { a, b, c };
}
const rawCase = (c, bookingId) =>
  c.query("INSERT INTO ot_case (booking_id, patient_id, in_ot_at) SELECT b.id, b.patient_id, now() FROM ot_booking b WHERE b.id = $1::uuid RETURNING id::text AS id", [bookingId]);
const sqlOf = async (text, params) => (await ownerExec(text, params)).rows;

describe("opening a case (HIS30)", () => {
  it("allows the OT nurse of the theatre's unit for a confirmed booking, and sets the status, the time and the version itself", async () => {
    const { b } = await confirmed();
    let row;
    const code = await inTx("nurse", async (c) => {
      const id = (await rawCase(c, b.id)).rows[0].id;
      row = (await c.query("SELECT status, version, closed_at, in_ot_at <= now() AS now_ok FROM ot_case WHERE id = $1::uuid", [id])).rows[0];
    });
    expect(code).toBeNull();
    expect(row).toMatchObject({ status: "IN_PROGRESS", version: 0, closed_at: null, now_ok: true });
  });

  it("refuses everyone else, a booking that is not confirmed, another patient, and a start more than 2 hours away", async () => {
    const { b } = await confirmed();
    for (const u of ["doctor", "anaesthetist", "stranger", "nurse2", "ward"]) expect(await inTx(u, (c) => rawCase(c, b.id)), u).toBe("HIS30");
    const a2 = (await wardPatient(ctx, w)).admission;
    const unconfirmed = (await (await import("#test/ot-fixtures.js")).booked(w, a2, await near()));
    expect(await inTx("nurse", (c) => rawCase(c, unconfirmed.id))).toBe("HIS30");
    expect(
      await inTx("nurse", (c) =>
        c.query("INSERT INTO ot_case (booking_id, patient_id, in_ot_at) SELECT b.id, $2::uuid, now() FROM ot_booking b WHERE b.id = $1::uuid", [b.id, a2.patient.id]),
      ),
    ).toBe("HIS30");
    const far = await confirmed({ startAt: new Date(Date.now() + 4 * 3_600_000).toISOString() });
    expect(await inTx("nurse", (c) => rawCase(c, far.b.id))).toBe("HIS30");
  });

  it("a case needs its booking to be IN_PROGRESS by the commit, and a second case for a booking is refused", async () => {
    const { b } = await confirmed();
    expect(await inTx("nurse", (c) => rawCase(c, b.id), { commit: true })).toBe("HIS30"); // the booking would stay CONFIRMED
    expect((await sqlOf("SELECT count(*)::int AS n FROM ot_case WHERE booking_id = $1::uuid", [b.id]))[0].n).toBe(0);
    const o = await opened();
    expect(await inTx("nurse", (c) => rawCase(c, o.b.id))).not.toBeNull();
  });

  it("cannot be deleted", async () => {
    const { c } = await opened();
    expect(await inTx("nurse", (cl) => cl.query("DELETE FROM ot_case WHERE id = $1::uuid", [c.id]))).toBe("42501");
  });
});

describe("the times (HIS30 and CHECK)", () => {
  it("must be in order (a CHECK), not in the future, not older than the window, and never cleared", async () => {
    const { c } = await opened();
    const upd = (set) => (cl) => cl.query(`UPDATE ot_case SET ${set} WHERE id = $1::uuid`, [c.id]);
    expect(await inTx("nurse", upd("anaesthesia_start_at = in_ot_at - interval '1 minute'"))).toBe("23514");
    expect(await inTx("nurse", upd("anaesthesia_start_at = now() + interval '10 minutes'"))).toBe("HIS30");
    expect(await inTx("nurse", upd("in_ot_at = now() - interval '3 hours'"))).toBe("HIS30");
    expect(await inTx("nurse", upd("anaesthesia_start_at = now()"))).toBeNull();
    const set = await ok(await putTimes(w.otNurse, c, { anaesthesiaStartAt: new Date().toISOString() }));
    expect(set.times.anaesthesiaStartAt).toBeTruthy();
    expect(await inTx("nurse", upd("anaesthesia_start_at = NULL"))).toBe("HIS30");
    for (const u of ["doctor", "anaesthetist", "nurse2", "ward"]) expect(await inTx(u, upd("closure_at = now()")), u).not.toBeNull();
  });

  it("the incision needs the completed time-out, leaving the theatre the sign-out", async () => {
    const { c } = await opened();
    const upd = (set) => (cl) => cl.query(`UPDATE ot_case SET ${set} WHERE id = $1::uuid`, [c.id]);
    expect(await inTx("nurse", upd("incision_at = now()"))).toBe("HIS30");
    expect(await inTx("nurse", upd("out_ot_at = now()"))).toBe("HIS30");
    await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
    await ok(await completePhase(w.otNurse, c.id, "TIME_OUT"));
    expect(await inTx("nurse", upd("incision_at = now()"))).toBeNull();
    expect(await inTx("nurse", upd("out_ot_at = now()"))).toBe("HIS30");
  });
});

describe("the checklist (HIS30)", () => {
  it("phases come in order, by the people who may, every item answered by the commit, a reason where the item asks", async () => {
    const { c } = await opened();
    const phase = (name) => (cl) => cl.query("INSERT INTO ot_checklist_phase (case_id, phase) VALUES ($1::uuid, $2) RETURNING id::text AS id", [c.id, name]);
    expect(await inTx("nurse", phase("TIME_OUT"))).toBe("HIS30"); // before the sign-in
    expect(await inTx("nurse", phase("BOGUS"))).not.toBeNull();
    for (const u of ["ward", "nurse2", "stranger"]) expect(await inTx(u, phase("SIGN_IN")), u).toBe("HIS30");
    for (const u of ["nurse", "doctor", "anaesthetist"]) expect(await inTx(u, phase("SIGN_IN")), u).toBeNull();
    // a phase with no answers: refused at the commit
    expect(await inTx("nurse", phase("SIGN_IN"), { commit: true })).toBe("HIS30");
    // a NO on a safety item without a reason
    const first = CHECKLIST_ITEMS.find((i) => i.phase === "SIGN_IN" && i.reasonOn.includes("NO"));
    expect(
      await inTx("nurse", async (cl) => {
        const id = (await phase("SIGN_IN")(cl)).rows[0].id;
        await cl.query("INSERT INTO ot_checklist_answer (phase_id, item_code, answer, reason) VALUES ($1::uuid, $2, 'NO', NULL)", [id, first.code]);
      }),
    ).not.toBeNull();
    expect((await sqlOf("SELECT count(*)::int AS n FROM ot_checklist_phase WHERE case_id = $1::uuid", [c.id]))[0].n).toBe(0);
  });

  it("a completed phase is frozen: no second one, no answer changed, none added, none removed", async () => {
    const { c } = await opened();
    await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
    expect(await inTx("nurse", (cl) => cl.query("INSERT INTO ot_checklist_phase (case_id, phase) VALUES ($1::uuid, 'SIGN_IN')", [c.id]))).not.toBeNull();
    expect(await inTx("nurse", (cl) => cl.query("UPDATE ot_checklist_answer SET answer = 'NO' WHERE phase_id IN (SELECT id FROM ot_checklist_phase WHERE case_id = $1::uuid)", [c.id]))).not.toBeNull();
    expect(await inTx("nurse", (cl) => cl.query("UPDATE ot_checklist_phase SET completed_at = now() WHERE case_id = $1::uuid", [c.id]))).not.toBeNull();
    expect(await inTx("nurse", (cl) => cl.query("DELETE FROM ot_checklist_answer WHERE phase_id IN (SELECT id FROM ot_checklist_phase WHERE case_id = $1::uuid)", [c.id]))).toBe("42501");
  });

  it("the reference list holds exactly the shared checklist, and the app cannot change it", async () => {
    const rows = await sqlOf("SELECT code, phase, position, answers, reason_on AS \"reasonOn\" FROM ot_checklist_item ORDER BY phase, position");
    expect(rows.map((r) => r.code).sort()).toEqual(CHECKLIST_ITEMS.map((i) => i.code).sort());
    for (const i of CHECKLIST_ITEMS) expect(rows.find((r) => r.code === i.code)).toMatchObject({ phase: i.phase, answers: i.answers, reasonOn: i.reasonOn });
    expect(await inTx("nurse", (cl) => cl.query("UPDATE ot_checklist_item SET answers = '{YES}'"))).toBe("42501");
  });
});

describe("the anaesthesia record and the operation note (HIS30)", () => {
  it("a record starts as a draft whatever is sent, is frozen once signed, and an addendum needs the signature", async () => {
    const { c } = await opened();
    let status;
    const code = await inTx("anaesthetist", async (cl) => {
      await cl.query(
        "INSERT INTO ot_anaesthesia_record (case_id, anaesthesia_type, asa_class, status, signed_at) VALUES ($1::uuid, 'SPINAL', 'II', 'SIGNED', now())",
        [c.id],
      );
      status = (await cl.query("SELECT status, signed_at FROM ot_anaesthesia_record WHERE case_id = $1::uuid", [c.id])).rows[0];
    });
    expect(code).toBeNull();
    expect(status).toMatchObject({ status: "DRAFT", signed_at: null });
    expect(await inTx("ward", (cl) => cl.query("INSERT INTO ot_anaesthesia_record (case_id, anaesthesia_type, asa_class) VALUES ($1::uuid, 'SPINAL', 'II')", [c.id]))).toBe("HIS30");
    expect(await inTx("nurse", (cl) => cl.query("INSERT INTO ot_anaesthesia_record (case_id, anaesthesia_type, asa_class) VALUES ($1::uuid, 'SPINAL', 'II')", [c.id]))).toBe("HIS30");
    const saved = await ok(await w.anaesthetist.browser.put(`${OTAPI}/cases/${c.id}/anaesthesia-record`, anaesthesiaBody(c)));
    expect(
      await inTx("anaesthetist", (cl) => cl.query("INSERT INTO ot_anaesthesia_addendum (record_id, text) SELECT id, 'Early addendum' FROM ot_anaesthesia_record WHERE case_id = $1::uuid", [c.id])),
    ).toBe("HIS30");
    await ok(await w.anaesthetist.browser.post(`${OTAPI}/cases/${c.id}/anaesthesia-record/sign`, { version: saved.anaesthesiaRecord.version }));
    const frozen = (set) => (cl) => cl.query(`UPDATE ot_anaesthesia_record SET ${set} WHERE case_id = $1::uuid`, [c.id]);
    expect(await inTx("anaesthetist", frozen("drugs_and_doses = 'Changed'"))).toBe("HIS30");
    expect(await inTx("anaesthetist", frozen("status = 'DRAFT', signed_at = NULL"))).toBe("HIS30");
    expect(
      await inTx("anaesthetist", (cl) => cl.query("INSERT INTO ot_anaesthesia_addendum (record_id, text) SELECT id, 'Shivering in recovery' FROM ot_anaesthesia_record WHERE case_id = $1::uuid", [c.id])),
    ).toBeNull();
    expect(await inTx("anaesthetist", (cl) => cl.query("UPDATE ot_anaesthesia_addendum SET text = 'Edited'"))).toBe("42501");
    expect(await inTx("anaesthetist", (cl) => cl.query("DELETE FROM ot_anaesthesia_record WHERE case_id = $1::uuid", [c.id]))).toBe("42501");
  });

  it("a note is written by a doctor of the department only, is frozen once signed, and takes addenda after the signature", async () => {
    const { c } = await opened();
    const ins = (cl) => cl.query("INSERT INTO ot_operation_note (case_id, status, signed_at) VALUES ($1::uuid, 'SIGNED', now())", [c.id]);
    for (const u of ["stranger", "anaesthetist", "nurse", "ward"]) expect(await inTx(u, ins), u).toBe("HIS30");
    expect(await inTx("doctor", ins)).toBeNull(); // forced to a draft, as the record
    await ok(await w.doctor.browser.put(`${OTAPI}/cases/${c.id}/operation-note`, { version: 0, procedureServiceId: w.procedure.id, procedureText: "Fixation of the left femur", side: "LEFT", findings: "Fracture of the shaft", steps: "Open reduction, plate and six screws", specimens: null, estimatedBloodLossMl: 200, complications: null, postOpInstructions: null }));
    const note = (await sqlOf("SELECT version FROM ot_operation_note WHERE case_id = $1::uuid", [c.id]))[0];
    expect(
      await inTx("doctor", (cl) => cl.query("INSERT INTO ot_operation_note_addendum (note_id, text) SELECT id, 'Too early for this' FROM ot_operation_note WHERE case_id = $1::uuid", [c.id])),
    ).toBe("HIS30");
    await ok(await w.doctor.browser.post(`${OTAPI}/cases/${c.id}/operation-note/sign`, { version: note.version }));
    expect(await inTx("doctor", (cl) => cl.query("UPDATE ot_operation_note SET steps = 'Rewritten' WHERE case_id = $1::uuid", [c.id]))).toBe("HIS30");
    expect(
      await inTx("doctor", (cl) => cl.query("INSERT INTO ot_operation_note_addendum (note_id, text) SELECT id, 'Histology awaited' FROM ot_operation_note WHERE case_id = $1::uuid", [c.id])),
    ).toBeNull();
    expect(await inTx("doctor", (cl) => cl.query("DELETE FROM ot_operation_note_addendum"))).toBe("42501");
  });
});

describe("the close and its charges (HIS30)", () => {
  it("refuses a close while a phase, a signature or a time is missing", async () => {
    const { b, c } = await opened();
    const closeNow = (cl) => cl.query("UPDATE ot_case SET status = 'CLOSED' WHERE id = $1::uuid", [c.id]);
    expect(await inTx("nurse", closeNow)).toBe("HIS30");
    const done = await readyToClose(ctx, w, c);
    // missing one thing at a time: take the out time away in a fresh case
    const o = await opened();
    await ok(await completePhase(w.otNurse, o.c.id, "SIGN_IN"));
    expect(await inTx("nurse", (cl) => cl.query("UPDATE ot_case SET status = 'CLOSED' WHERE id = $1::uuid", [o.c.id]))).toBe("HIS30");
    expect(done.closeMissing).toEqual([]);
    expect((await sqlOf("SELECT status FROM ot_booking WHERE id = $1::uuid", [b.id]))[0].status).toBe("IN_PROGRESS");
  });

  it("a close without the three charges (or exceptions) fails at the commit; nothing persists", async () => {
    const { c } = await opened();
    const done = await readyToClose(ctx, w, c);
    const code = await inTx(
      "nurse",
      async (cl) => {
        await cl.query("UPDATE ot_case SET status = 'CLOSED', version = version + 1 WHERE id = $1::uuid", [done.id]);
        await cl.query("UPDATE ot_booking SET status = 'CLOSED' WHERE id = (SELECT booking_id FROM ot_case WHERE id = $1::uuid)", [done.id]);
      },
      { commit: true },
    );
    expect(code).not.toBeNull();
    expect((await sqlOf("SELECT status FROM ot_case WHERE id = $1::uuid", [done.id]))[0].status).toBe("IN_PROGRESS");
  });

  it("an OT charge is refused for a case that is not closed, and a closed case is frozen for good", async () => {
    const { a, c } = await opened();
    const spec = await sqlOf("SELECT id::text AS id FROM billable_service WHERE code = 'OT-TIME-30'");
    const enc = (await sqlOf("SELECT encounter_id::text AS id FROM admission WHERE id = $1::uuid", [a.id]))[0].id;
    const insert = (source, qty) => (cl) =>
      cl.query(
        `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, service_id, price_list_id, tariff_id, amount_paise, quantity, service_date)
         SELECT $1::uuid, $2::uuid, $3::billing_charge_source, $4::uuid, t.service_id, t.price_list_id, t.id, t.amount_paise * $5, $5, hospital_today()
           FROM tariff t WHERE t.service_id = $6::uuid AND t.price_list_id = (SELECT price_list_id FROM encounter WHERE id = $2::uuid) LIMIT 1`,
        [a.patient.id, enc, source, c.id, qty, spec[0].id],
      );
    expect(await inTx("nurse", insert("OT_TIME", 3))).not.toBeNull();
    const done = await readyToClose(ctx, w, c);
    expect((await close(w.otNurse, done)).status).toBe(200);
    expect(await inTx("nurse", (cl) => cl.query("UPDATE ot_case SET closure_at = now() WHERE id = $1::uuid", [c.id]))).toBe("HIS30");
    expect(await inTx("nurse", (cl) => cl.query("UPDATE ot_case SET status = 'IN_PROGRESS' WHERE id = $1::uuid", [c.id]))).toBe("HIS30");
    expect(await inTx("nurse", (cl) => cl.query("UPDATE ot_booking SET status = 'CANCELLED' WHERE id = (SELECT booking_id FROM ot_case WHERE id = $1::uuid)", [c.id]))).not.toBeNull();
    // a second charge of a source for the case is the unique key's refusal, and a wrong quantity is the guard's
    expect(await inTx("nurse", insert("OT_TIME", 3))).not.toBeNull();
    expect((await sqlOf("SELECT count(*)::int AS n FROM charge WHERE source_id = $1::uuid", [c.id]))[0].n).toBe(3);
  });

  it("the charge shape (the guard, then the CHECK behind it): OT time needs a quantity, the other OT sources must not carry one", async () => {
    const { a, c } = await opened();
    const enc = (await sqlOf("SELECT encounter_id::text AS id FROM admission WHERE id = $1::uuid", [a.id]))[0].id;
    const row = (source, qty) => (cl) =>
      cl.query(
        `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, service_id, price_list_id, tariff_id, amount_paise, quantity, service_date)
         SELECT $1::uuid, $2::uuid, $3::billing_charge_source, $4::uuid, t.service_id, t.price_list_id, t.id, t.amount_paise, $5::int, hospital_today()
           FROM tariff t JOIN billable_service s ON s.id = t.service_id WHERE s.code = 'OT-TIME-30' LIMIT 1`,
        [a.patient.id, enc, source, c.id, qty],
      );
    expect(await inTx("nurse", row("OT_TIME", null))).toBe("HIS12");
    expect(await inTx("nurse", row("OT_TIME", 0))).toBe("HIS12");
    expect(await inTx("nurse", row("OT_PROCEDURE", 2))).toBe("HIS12");
    expect(await inTx("nurse", row("OT_ANAESTHESIA", 1))).toBe("HIS12");
  });
});
