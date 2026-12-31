// Regressions of the slice 22 probes (OT-F4, OT-F6, OT-F7), each through the API or raw SQL as his_app, on a world of its own.
//   OT-F4 (O3.5, O5.1, O11): a case opens only for a booking whose fit check and live consent still hold when the transaction commits. A
//         transaction that voids the consent, or records a NOT_FIT check, opens the case and starts the booking is refused (HIS30).
//   OT-F6 (O1, O5.3, OT11): only the booking's surgeon among the doctors completes a checklist phase or writes the LOCAL anaesthesia record,
//         in the API and in the database.
//   OT-F7 (O6): the incision is not before the completed time-out, nor the leaving of the theatre before the completed sign-out.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { confirmedBooking, otWorld } from "#test/ot-fixtures.js";
import { MIN, OTAPI, anaesthesiaBody, checkIn, completePhase, getCase, ok, putTimes, sync } from "#test/ot-case-fixtures.js";

let ctx;
let w;
let app;
let who;

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await otWorld(ctx, { name: "otprobe" });
  sync(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  who = {};
  for (const [k, p] of Object.entries({ doctor: w.doctor, anaesthetist: w.anaesthetist, nurse: w.otNurse, resident: w.resident })) who[k] = p.user?.id ?? p.userId;
}, 300_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});
beforeEach(async () => {
  sync(ctx);
  await resetRateLimits(ctx.prisma);
});

/** A confirmed booking starting in five minutes in a theatre of its own (check-in is open): { booking, admission }. */
async function confirmedSoon() {
  sync(ctx);
  const a = (await wardPatient(ctx, w)).admission;
  const t = await ownerExec("INSERT INTO ot_theatre (code, name, unit_id) VALUES ($1, 'Probe theatre', $2::uuid) RETURNING id::text AS id", [`P${randomUUID().slice(0, 8).toUpperCase()}`, w.otUnit.id]);
  const booking = await confirmedBooking(w, a, { theatreId: t.rows[0].id, startAt: new Date(Date.now() + 5 * MIN).toISOString() });
  return { booking, admission: a };
}
/** A case checked in. */
async function newCase() {
  const { booking, admission } = await confirmedSoon();
  return ok(await checkIn(w.otNurse, booking.id, admission.patient.uhid), 201);
}

/** One transaction of [user, sql, params] steps, each as its user, committed. Resolves to the SQLSTATE of the error, or null. */
async function committed(steps) {
  await app.query("BEGIN");
  try {
    for (const [u, sql, params] of steps) {
      await app.query("SELECT set_config('app.user_id', $1, true)", [who[u]]);
      await app.query(sql, params);
    }
    await app.query("COMMIT");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}
const OPEN_CASE = "INSERT INTO ot_case (booking_id, patient_id, in_ot_at) SELECT b.id, b.patient_id, now() FROM ot_booking b WHERE b.id = $1::uuid";
const START = "UPDATE ot_booking SET status = 'IN_PROGRESS', version = version + 1 WHERE id = $1::uuid";
const casesOf = async (bookingId) => (await ownerExec("SELECT count(*)::int AS n FROM ot_case WHERE booking_id = $1::uuid", [bookingId])).rows[0].n;

describe("OT-F4: a case opens only while the booking's check and consent hold (HIS30 at commit)", () => {
  it("refuses a case opened in the transaction that voids the consent", async () => {
    const { booking: b } = await confirmedSoon();
    const code = await committed([
      ["doctor", "UPDATE ot_procedure_consent SET void_reason = 'Signed by the wrong relative' WHERE booking_id = $1::uuid AND voided_at IS NULL", [b.id]],
      ["nurse", OPEN_CASE, [b.id]],
      ["nurse", START, [b.id]],
    ]);
    expect(code).toBe("HIS30");
    expect(await casesOf(b.id)).toBe(0);
  });

  it("refuses a case opened in the transaction that records a NOT_FIT check", async () => {
    const { booking: b } = await confirmedSoon();
    const code = await committed([
      [
        "anaesthetist",
        "INSERT INTO ot_pac (booking_id, version, asa_class, emergency, mallampati, history, fitness, planned_anaesthesia) VALUES ($1::uuid, 2, 'III', false, 2, 'Uncontrolled blood sugar found this morning', 'NOT_FIT', 'SPINAL')",
        [b.id],
      ],
      ["nurse", OPEN_CASE, [b.id]],
      ["nurse", START, [b.id]],
    ]);
    expect(code).toBe("HIS30");
    expect(await casesOf(b.id)).toBe(0);
  });

  it("still opens a case for an honestly confirmed booking", async () => {
    const { booking: b } = await confirmedSoon();
    expect(await committed([["nurse", OPEN_CASE, [b.id]], ["nurse", START, [b.id]]])).toBeNull();
    expect(await casesOf(b.id)).toBe(1);
  });

  it("refuses a later void of the consent of a booking that is under way", async () => {
    const c = await newCase();
    const code = await committed([["doctor", "UPDATE ot_procedure_consent SET void_reason = 'Signed by the wrong relative' WHERE booking_id = $1::uuid AND voided_at IS NULL", [c.bookingId]]]);
    expect(code).toBe("HIS30");
  });
});

describe("OT-F6: only the case's surgeon among the doctors", () => {
  it("another doctor of the department does not complete the sign-in", async () => {
    const c = await newCase();
    const res = await completePhase(w.resident, c.id, "SIGN_IN");
    expect(res.status).toBe(404);
    expect((await getCase(w.otNurse, c.id)).body.case.checklist.completed).toEqual([]);
  });

  it("another doctor of the department does not write the LOCAL anaesthesia record", async () => {
    const c = await newCase();
    const res = await w.resident.browser.put(`${OTAPI}/cases/${c.id}/anaesthesia-record`, anaesthesiaBody(c, { anaesthesiaType: "LOCAL", drugsAndDoses: "Lignocaine 2% 10 ml infiltration" }));
    expect(res.status).toBe(404);
    expect((await getCase(w.otNurse, c.id)).body.case.anaesthesiaRecord).toBeNull();
  });

  it("the booking's surgeon completes the sign-in and writes the LOCAL anaesthesia record", async () => {
    const c = await newCase();
    expect((await completePhase(w.doctor, c.id, "SIGN_IN")).status).toBe(200);
    const res = await w.doctor.browser.put(`${OTAPI}/cases/${c.id}/anaesthesia-record`, anaesthesiaBody(c, { anaesthesiaType: "LOCAL", drugsAndDoses: "Lignocaine 2% 10 ml infiltration" }));
    expect(res.status).toBe(200);
  });

  it("the database refuses the other doctor's phase and record too", async () => {
    const c = await newCase();
    expect(await committed([["resident", "INSERT INTO ot_checklist_phase (case_id, phase) VALUES ($1::uuid, 'SIGN_IN')", [c.id]]])).toBe("HIS30");
  });
});

describe("OT-F7: the incision is not before the completed time-out", () => {
  it("refuses an incision time earlier than the time-out's completion, through the API and in the database", async () => {
    let c = await newCase();
    await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
    c = await ok(await completePhase(w.otNurse, c.id, "TIME_OUT"));
    const timeOutAt = Date.parse(c.checklist.phases.find((p) => p.phase === "TIME_OUT").completedAt);
    sync(ctx);
    const res = await putTimes(w.otNurse, c, { incisionAt: new Date(Date.now() - 30 * MIN).toISOString() });
    expect(res.status).toBe(422);
    expect(res.body.errors?.[0]?.code ?? res.body.errors?.[0]?.field).toBeTruthy();
    const after = (await getCase(w.otNurse, c.id)).body.case;
    expect(after.times.incisionAt === null || Date.parse(after.times.incisionAt) >= timeOutAt).toBe(true);
    const raw = await ownerExec(
      "SELECT count(*)::int AS n FROM ot_case c JOIN ot_checklist_phase p ON p.case_id = c.id AND p.phase = 'TIME_OUT' WHERE c.id = $1::uuid AND c.incision_at < p.completed_at",
      [c.id],
    );
    expect(raw.rows[0].n).toBe(0);
    const direct = await committed([["nurse", "UPDATE ot_case SET incision_at = now() - interval '30 minutes' WHERE id = $1::uuid", [c.id]]]);
    expect(direct).toBe("HIS30");
  });

  it("refuses leaving the theatre before the sign-out was completed, and accepts a time after it", async () => {
    let c = await newCase();
    await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
    await ok(await completePhase(w.otNurse, c.id, "TIME_OUT"));
    c = await ok(await completePhase(w.otNurse, c.id, "SIGN_OUT"));
    sync(ctx);
    expect((await putTimes(w.otNurse, c, { outOtAt: new Date(Date.now() - 20 * MIN).toISOString() })).status).toBe(422);
    expect((await putTimes(w.otNurse, c, { incisionAt: new Date().toISOString(), outOtAt: new Date().toISOString() })).status).toBe(200);
  });
});

describe("OT-F7: the screen's whole minutes (OTV-2)", () => {
  const IST = 5.5 * 60 * MIN;
  /** What the screen sends for the instant `at`: the hospital minute with seconds 00. */
  const screenMinute = (at) => `${new Date(at + IST).toISOString().slice(0, 16)}:00+05:30`;
  const completedAt = (c, phase) => Date.parse(c.checklist.phases.find((p) => p.phase === phase).completedAt);
  /** Keeps a completion off the first 2 s of a minute, so its minute floor is strictly before it. */
  const offTheMinute = async () => {
    if (Date.now() % MIN < 2000) await new Promise((r) => setTimeout(r, 2500));
  };

  it("accepts the incision entered as the minute in which the time-out was completed", async () => {
    let c = await newCase();
    sync(ctx);
    c = await ok(await putTimes(w.otNurse, c, { inOtAt: new Date(Date.now() - 20 * MIN).toISOString() }));
    await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
    await offTheMinute();
    c = await ok(await completePhase(w.otNurse, c.id, "TIME_OUT"));
    sync(ctx);
    const res = await putTimes(w.otNurse, c, { incisionAt: screenMinute(completedAt(c, "TIME_OUT")) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it("accepts leaving the theatre entered as the minute in which the sign-out was completed", async () => {
    let c = await newCase();
    sync(ctx);
    c = await ok(await putTimes(w.otNurse, c, { inOtAt: new Date(Date.now() - 20 * MIN).toISOString() }));
    await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
    await ok(await completePhase(w.otNurse, c.id, "TIME_OUT"));
    await offTheMinute();
    c = await ok(await completePhase(w.otNurse, c.id, "SIGN_OUT"));
    sync(ctx);
    const res = await putTimes(w.otNurse, c, { outOtAt: screenMinute(completedAt(c, "SIGN_OUT")) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it("an incision at exactly the completedAt the API returned is not a 500", async () => {
    let c = await newCase();
    sync(ctx);
    c = await ok(await putTimes(w.otNurse, c, { inOtAt: new Date(Date.now() - 20 * MIN).toISOString() }));
    await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
    c = await ok(await completePhase(w.otNurse, c.id, "TIME_OUT"));
    sync(ctx);
    const res = await putTimes(w.otNurse, c, { incisionAt: c.checklist.phases.find((p) => p.phase === "TIME_OUT").completedAt });
    expect(res.status, JSON.stringify(res.body)).not.toBe(500);
  });
});
