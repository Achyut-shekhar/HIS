// The database's own guarantees for slice 18 (migration opd_appointments), tried directly in SQL as the app role:
// a session never edited and never overlapping (the exclusion constraint), unavailability that is only withdrawn, an
// appointment on a slot its session offers, the slot limit (a seat per place), one live appointment per patient per
// doctor per day, no booking in the past, a status that moves once, frozen fields, the contact only for a caller not yet
// registered, a check-in only with the patient's own visit of that day, and no DELETE (HIS26).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { apptContext, bookBody, dayOffset, postBook, postSession, sessionBody } from "#test/appointments-fixtures.js";
import { createPatient, doctorIn, postVisit, visitBody } from "#test/opd-fixtures.js";
import { ownerClient, testDb } from "#test/helpers.js";

let ctx;
let w;
let coordinator;
let today;
let owner;
let app;
let user; // the acting user of the raw writes: the front office
let doctor;
const sessions = new Map();

beforeAll(async () => {
  ({ ctx, w, coordinator, today } = await apptContext());
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  user = w.frontOffice.user.id;
  doctor = await doctorIn(ctx, w.department.id);
  for (let weekday = 1; weekday <= 7; weekday++) {
    const res = await postSession(coordinator.browser, sessionBody(w, { doctorStaffId: doctor.staffId, validFrom: today, weekday, perSlot: 2 }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    sessions.set(weekday, res.body.session.id);
  }
});

afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

async function inTx(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const value = await fn(app);
    await app.query("COMMIT");
    return { value, error: null };
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return { value: undefined, error: { code: e.code, message: e.message } };
  }
}
const q = async (c, text, params = []) => (await c.query(text, params)).rows;
const code = async (userId, fn) => (await inTx(userId, fn)).error?.code ?? null;
const sql = (userId, text, params = []) => code(userId, (c) => c.query(text, params));
const ok = async (userId, fn) => {
  const r = await inTx(userId, fn);
  if (r.error) throw new Error(`${r.error.code} ${r.error.message}`);
  return r.value;
};

const weekdayOf = async (date) => (await q(owner, "SELECT extract(isodow FROM $1::date)::int AS d", [date]))[0].d;
let counter = 0;
const nextNo = () => String(100_000_000 + ((Date.now() + counter++) % 899_999_999));

/** An appointment of the doctor on a date: raw columns with the session of that weekday, overridable. */
async function rawAppointment(c, date, slot, over = {}) {
  const weekday = await weekdayOf(date);
  const cols = {
    appointment_no: nextNo(),
    doctor_staff_id: doctor.staffId,
    department_id: w.department.id,
    session_id: sessions.get(weekday),
    date,
    slot_start: slot,
    slot_capacity: 2,
    seat: 1,
    patient_id: null,
    contact_name: "Rekha Bisht",
    contact_phone: "9876501234",
    source: "PHONE",
    ...over,
  };
  const names = Object.keys(cols);
  const rows = await q(c, `INSERT INTO opd_appointment (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text AS id`, Object.values(cols));
  return rows[0].id;
}
const tryAppointment = (date, slot, over) => code(user, (c) => rawAppointment(c, date, slot, over));
const day = (n) => dayOffset(today, n);

describe("the session (HIS26 and the exclusion constraint)", () => {
  it("is refused when it overlaps the doctor's other session on the weekday (23P01), and a start in the past (HIS26)", async () => {
    const insert = (over) =>
      sql(user, `INSERT INTO opd_schedule_session (doctor_staff_id, department_id, weekday, start_time, end_time, slot_minutes, per_slot, valid_from)
                 VALUES ($1, $2, $3, $4, $5, 15, 1, $6)`, [doctor.staffId, w.department.id, over.weekday ?? 1, over.start ?? "10:00", over.end ?? "11:00", over.validFrom ?? today]);
    expect(await insert({})).toBe("23P01");
    expect(await insert({ start: "13:00", end: "14:00" })).toBeNull(); // touching/after is fine: 09:00-13:00 ends at 13:00
    expect(await insert({ start: "13:00", end: "14:00", validFrom: addDays(today, -1) })).toBe("HIS26");
    const [def] = await q(owner, "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'opd_schedule_session_no_overlap'");
    expect(def.def).toContain("EXCLUDE USING gist");
  });

  it("is checked for its shape (a slot that does not divide, a weekday of 8, an end before the start)", async () => {
    const insert = (over) =>
      sql(user, `INSERT INTO opd_schedule_session (doctor_staff_id, department_id, weekday, start_time, end_time, slot_minutes, per_slot, valid_from)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [doctor.staffId, w.department.id, over.weekday ?? 2, over.start ?? "14:00", over.end ?? "15:00", over.slot ?? 15, over.per ?? 1, today]);
    expect(await insert({ slot: 7 })).toBe("23514");
    expect(await insert({ weekday: 8 })).toBe("23514");
    expect(await insert({ start: "16:00", end: "15:00" })).toBe("23514");
    expect(await insert({ per: 11 })).toBe("23514");
    expect(await insert({ per: 0 })).toBe("23514");
  });

  it("is never edited: only ended, once, and never before yesterday; the time of ending is the database's", async () => {
    // Its own doctor and session: ending one must not shorten the sessions the other tests book into.
    const ender = await doctorIn(ctx, w.department.id);
    const added = await postSession(coordinator.browser, sessionBody(w, { doctorStaffId: ender.staffId, validFrom: today, weekday: 5 }));
    const id = added.body.session.id;
    expect(await sql(user, "UPDATE opd_schedule_session SET start_time = '08:00' WHERE id = $1", [id])).toBe("42501"); // no grant on the column
    expect(await sql(user, "UPDATE opd_schedule_session SET valid_to = $2, version = version + 1 WHERE id = $1", [id, addDays(today, -3)])).toBe("HIS26");
    expect(await sql(user, "UPDATE opd_schedule_session SET valid_to = $2 WHERE id = $1", [id, addDays(today, 5)])).toBe("HIS26"); // version must move by one
    expect(await sql(user, "UPDATE opd_schedule_session SET valid_to = $2, version = version + 1 WHERE id = $1", [id, addDays(today, 5)])).toBeNull();
    const [row] = await q(owner, "SELECT ended_at IS NOT NULL AS ended, ended_by_id::text AS by FROM opd_schedule_session WHERE id = $1", [id]);
    expect(row).toEqual({ ended: true, by: user });
    expect(await sql(user, "UPDATE opd_schedule_session SET valid_to = $2, version = version + 1 WHERE id = $1", [id, addDays(today, 2)])).toBe("HIS26"); // once
    expect(await sql(user, "DELETE FROM opd_schedule_session WHERE id = $1", [id])).toBe("42501");
  });
});

describe("unavailability (HIS26)", () => {
  it("is refused in the past, needs both times or neither, and is only withdrawn, once", async () => {
    const insert = (date, from, to) => code(user, (c) => q(c, "INSERT INTO opd_doctor_unavailable (doctor_staff_id, date, from_time, to_time, reason) VALUES ($1, $2, $3, $4, 'Leave') RETURNING id::text AS id", [doctor.staffId, date, from, to]));
    expect(await insert(addDays(today, -1), null, null)).toBe("HIS26");
    expect(await insert(day(3), "09:00", null)).toBe("23514");
    expect(await insert(day(3), "10:00", "09:00")).toBe("23514");
    const id = await ok(user, async (c) => (await q(c, "INSERT INTO opd_doctor_unavailable (doctor_staff_id, date, reason) VALUES ($1, $2, 'Conference') RETURNING id::text AS id", [doctor.staffId, day(3)]))[0].id);
    expect(await sql(user, "UPDATE opd_doctor_unavailable SET reason = 'Other' WHERE id = $1", [id])).toBe("42501");
    expect(await sql(user, "UPDATE opd_doctor_unavailable SET withdrawn_at = now(), withdrawn_by_id = $2, version = version + 1 WHERE id = $1", [id, user])).toBeNull();
    expect(await sql(user, "UPDATE opd_doctor_unavailable SET withdrawn_at = now(), withdrawn_by_id = $2, version = version + 1 WHERE id = $1", [id, user])).toBe("HIS26");
    expect(await sql(user, "DELETE FROM opd_doctor_unavailable WHERE id = $1", [id])).toBe("42501");
  });
});

describe("booking (HIS26, the slot limit, one per day)", () => {
  it("takes a caller not yet registered or a patient, never both, never neither", async () => {
    const p = await createPatient(ctx.prisma);
    expect(await tryAppointment(day(2), "09:00", {})).toBeNull();
    expect(await tryAppointment(day(2), "09:15", { patient_id: p.id, contact_name: null, contact_phone: null, source: "COUNTER" })).toBeNull();
    expect(await tryAppointment(day(2), "09:30", { patient_id: (await createPatient(ctx.prisma)).id })).toBe("HIS26"); // the contact is kept for a caller only
    expect(await tryAppointment(day(2), "09:45", { contact_name: null, contact_phone: null })).toBe("23514");
    expect(await tryAppointment(day(2), "10:00", { contact_phone: null })).toBe("23514");
    expect(await tryAppointment(day(2), "10:15", { contact_phone: "1234567890" })).toBe("23514");
  });

  it("refuses a past date, a slot the session does not offer, another doctor's session and a capacity that differs from the session's", async () => {
    expect(await tryAppointment(addDays(today, -1), "09:00", {})).toBe("HIS26");
    expect(await tryAppointment(day(2), "09:07", {})).toBe("HIS26"); // not on the 15-minute grid
    expect(await tryAppointment(day(2), "13:00", {})).toBe("HIS26"); // the session ends at 13:00
    expect(await tryAppointment(day(2), "08:45", {})).toBe("HIS26"); // before it starts
    expect(await tryAppointment(day(2), "09:00", { slot_capacity: 3, seat: 1 })).toBe("HIS26");
    expect(await tryAppointment(day(2), "09:00", { doctor_staff_id: w.doctor.staffId })).toBe("HIS26");
    expect(await tryAppointment(day(2), "09:00", { session_id: sessions.get(((await weekdayOf(day(2))) % 7) + 1) })).toBe("HIS26"); // another weekday's session
  });

  it("gives a seat to each place and refuses another (23505), and a seat beyond the places (23514)", async () => {
    const date = day(3);
    expect(await tryAppointment(date, "11:00", { seat: 1 })).toBeNull();
    expect(await tryAppointment(date, "11:00", { seat: 2 })).toBeNull();
    expect(await tryAppointment(date, "11:00", { seat: 1 })).toBe("23505");
    expect(await tryAppointment(date, "11:00", { seat: 3 })).toBe("23514");
    expect(await tryAppointment(date, "11:00", { seat: 0 })).toBe("23514");
    // A cancelled appointment gives its seat back.
    const id = await ok(user, (c) => rawAppointment(c, date, "11:15", { seat: 1 }));
    expect(await sql(user, "UPDATE opd_appointment SET status = 'CANCELLED', cancel_kind = 'PATIENT_ASKED', cancel_reason = 'Not needed', version = version + 1 WHERE id = $1", [id])).toBeNull();
    expect(await tryAppointment(date, "11:15", { seat: 1 })).toBeNull();
  });

  it("refuses a second live appointment of the patient with the doctor on a day, but not another day or once cancelled", async () => {
    const p = await createPatient(ctx.prisma);
    const own = { patient_id: p.id, contact_name: null, contact_phone: null, source: "COUNTER" };
    const first = await ok(user, (c) => rawAppointment(c, day(4), "09:00", own));
    expect(await tryAppointment(day(4), "09:15", own)).toBe("23505");
    expect(await tryAppointment(day(5), "09:15", own)).toBeNull();
    expect(await sql(user, "UPDATE opd_appointment SET status = 'CANCELLED', cancel_kind = 'PATIENT_ASKED', cancel_reason = 'Not needed', version = version + 1 WHERE id = $1", [first])).toBeNull();
    expect(await tryAppointment(day(4), "09:15", own)).toBeNull();
  });

  it("takes a rescheduled appointment only after the one it replaces was cancelled as RESCHEDULED", async () => {
    const own = { source: "PHONE" };
    const old = await ok(user, (c) => rawAppointment(c, day(6), "09:00", own));
    expect(await tryAppointment(day(6), "09:15", { ...own, rescheduled_from_id: old })).toBe("HIS26"); // still BOOKED
    expect(await sql(user, "UPDATE opd_appointment SET status = 'CANCELLED', cancel_kind = 'RESCHEDULED', cancel_reason = 'Moved', version = version + 1 WHERE id = $1", [old])).toBeNull();
    expect(await tryAppointment(day(6), "09:15", { ...own, rescheduled_from_id: old })).toBeNull();
    expect(await tryAppointment(day(6), "09:30", { ...own, rescheduled_from_id: old })).toBe("23505"); // a cancelled appointment is replaced once
  });

  it("is checked for the source links: a follow-up needs its visit, a referral its referral, the others neither", async () => {
    expect(await tryAppointment(day(7), "09:00", { source: "FOLLOW_UP" })).toBe("23514");
    expect(await tryAppointment(day(7), "09:15", { source: "REFERRAL" })).toBe("HIS26"); // the guard asks for an open referral first
    expect(await tryAppointment(day(7), "09:30", { source: "PHONE", referral_id: randomUUID() })).toBe("23514");
  });
});

describe("what moves afterwards (HIS26)", () => {
  it("moves BOOKED to CANCELLED once, stamps the time and the user itself, and nothing changes after", async () => {
    const id = await ok(user, (c) => rawAppointment(c, day(8), "09:00", {}));
    expect(await sql(user, "UPDATE opd_appointment SET status = 'CANCELLED', cancel_kind = 'PATIENT_ASKED', cancel_reason = 'x', version = version + 1 WHERE id = $1", [id])).toBe("23514"); // reason is 3 to 200
    expect(await sql(user, "UPDATE opd_appointment SET status = 'CANCELLED', cancel_reason = 'Not needed', version = version + 1 WHERE id = $1", [id])).toBe("23514"); // a kind is needed
    expect(await sql(user, "UPDATE opd_appointment SET status = 'CANCELLED', cancel_kind = 'PATIENT_ASKED', cancel_reason = 'Not needed', cancelled_by_id = $2, version = version + 1 WHERE id = $1", [id, randomUUID()])).toBeNull(); // the stamp overrides what was sent
    const [row] = await q(owner, "SELECT cancelled_by_id::text AS by, cancelled_at IS NOT NULL AS at FROM opd_appointment WHERE id = $1", [id]);
    expect(row).toEqual({ by: user, at: true });
    for (const change of ["status = 'BOOKED'", "cancel_reason = 'Another reason'", "reminder_outcome = 'REACHED'", "status = 'CHECKED_IN'"]) {
      expect(await sql(user, `UPDATE opd_appointment SET ${change}, version = version + 1 WHERE id = $1`, [id]), change).toBe("HIS26");
    }
  });

  it("refuses a version that does not move by one, and every frozen column (no grant at all)", async () => {
    const id = await ok(user, (c) => rawAppointment(c, day(8), "09:15", {}));
    expect(await sql(user, "UPDATE opd_appointment SET reminder_outcome = 'REACHED' WHERE id = $1", [id])).toBe("HIS26");
    for (const column of ["slot_start = '09:30'", "date = date + 1", "seat = 2", "doctor_staff_id = department_id", "appointment_no = '123456789'", "contact_phone = '9999999999'", "source = 'COUNTER'", "session_id = id"]) {
      expect(await sql(user, `UPDATE opd_appointment SET ${column} WHERE id = $1`, [id]), column).toBe("42501");
    }
    expect(await sql(user, "DELETE FROM opd_appointment WHERE id = $1", [id])).toBe("42501");
  });

  it("takes a reminder call only while BOOKED, stamping the time and the user, and a patient change only at check-in", async () => {
    const id = await ok(user, (c) => rawAppointment(c, day(8), "09:30", {}));
    expect(await sql(user, "UPDATE opd_appointment SET reminder_outcome = 'NO_ANSWER', reminded_by_id = $2, version = version + 1 WHERE id = $1", [id, randomUUID()])).toBeNull();
    const [row] = await q(owner, "SELECT reminded_by_id::text AS by, reminded_at IS NOT NULL AS at FROM opd_appointment WHERE id = $1", [id]);
    expect(row).toEqual({ by: user, at: true });
    const stranger = await createPatient(ctx.prisma);
    expect(await sql(user, "UPDATE opd_appointment SET patient_id = $2, reminder_outcome = 'REACHED', version = version + 1 WHERE id = $1", [id, stranger.id])).toBe("HIS26");
  });

  it("is checked in only on its own day, with the visit of its patient and doctor and department on that day", async () => {
    const todayAppt = await ok(user, (c) => rawAppointment(c, today, "11:00", { slot_start: "11:00" }));
    const tomorrowAppt = await ok(user, (c) => rawAppointment(c, day(1), "11:00", { slot_start: "11:00" }));
    const p = await createPatient(ctx.prisma);
    const visit = await postVisit(w.frontOffice.browser, p.id, visitBody(w, { doctorStaffId: doctor.staffId, payer: { kind: "PANEL", priceListId: w.panel.id, reference: "Q1" } }));
    expect(visit.status, JSON.stringify(visit.body)).toBe(201);
    const checkIn = (id, patientId, encounterId) =>
      sql(user, "UPDATE opd_appointment SET status = 'CHECKED_IN', patient_id = $2, encounter_id = $3, version = version + 1 WHERE id = $1", [id, patientId, encounterId]);
    expect(await checkIn(tomorrowAppt, p.id, visit.body.visit.id)).toBe("HIS26"); // not its day
    const other = await createPatient(ctx.prisma);
    expect(await checkIn(todayAppt, other.id, visit.body.visit.id)).toBe("HIS26"); // another patient's visit
    const doctorless = await postVisit(w.frontOffice.browser, other.id, visitBody(w, { payer: { kind: "PANEL", priceListId: w.panel.id, reference: "Q1" } }));
    expect(doctorless.status).toBe(201);
    expect(await checkIn(todayAppt, other.id, doctorless.body.visit.id)).toBe("HIS26"); // another doctor's visit
    expect(await checkIn(todayAppt, p.id, visit.body.visit.id)).toBeNull();
    expect(await sql(user, "UPDATE opd_appointment SET status = 'CHECKED_IN', version = version + 1 WHERE id = $1", [todayAppt])).toBe("HIS26");
    // CHECKED_IN needs its encounter and patient (a CHECK), and is unique per visit.
    const again = await ok(user, (c) => rawAppointment(c, today, "11:15", { slot_start: "11:15" }));
    expect(await checkIn(again, p.id, visit.body.visit.id)).toBe("23505");
  });

  it("is booked through the API into the same table, so a raw seat taken blocks the API's choice of seat", async () => {
    const date = day(9);
    expect(await tryAppointment(date, "09:00", { seat: 1 })).toBeNull();
    const patients = await Promise.all([createPatient(ctx.prisma), createPatient(ctx.prisma)]);
    const results = [];
    for (const p of patients) results.push(await postBook(w.frontOffice.browser, bookBody(w, date, "09:00", { doctorStaffId: doctor.staffId, patientId: p.id })));
    expect(results.map((r) => r.status)).toEqual([201, 409]);
    expect(results[0].body.appointment.seat).toBe(2);
    expect(results[1].body.code).toBe("slot_full");
  });
});

describe("privileges", () => {
  it("lets the report role read no name, phone or reason", async () => {
    const can = async (table, column) => (await q(owner, "SELECT has_column_privilege('his_report', $1, $2, 'SELECT') AS can", [table, column]))[0].can;
    expect(await can("opd_appointment", "contact_phone")).toBe(false);
    expect(await can("opd_appointment", "contact_name")).toBe(false);
    expect(await can("opd_appointment", "cancel_reason")).toBe(false);
    expect(await can("opd_doctor_unavailable", "reason")).toBe(false);
    expect(await can("opd_appointment", "status")).toBe(true);
    expect(await can("opd_appointment", "date")).toBe(true);
  });
});
