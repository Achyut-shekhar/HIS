// OT booking, the pre-anaesthetic check and the procedure consent (slice 22, O3 and O4): booking and its refusals, one winner for a slot, the
// confirmation rule and its reversal, reschedule and cancel, the check's validity edge, the consent's, scope by guessed ids, the schedule, free
// slots, the anaesthetist's queue, the chart tab, ACCESS rows and replay. Each test uses its own admission and its own slots (otWorld().slot()).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { OTAPI, IP, book, bookingBody, booked, confirmedBooking, consentBody, getBooking, key, otWorld, pacBody, recordConsent, recordPac } from "#test/ot-fixtures.js";

let ctx;
let w;

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await otWorld(ctx);
  ctx.clock.set(new Date());
}, 300_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const patient = async () => (await wardPatient(ctx, w)).admission;
const rowOf = async (id) => (await ownerExec("SELECT status, version, theatre_id::text AS theatre, start_at, end_at, cancel_reason, reschedule_reason FROM ot_booking WHERE id = $1::uuid", [id])).rows[0];
const MIN = 60_000;
const DAY = 24 * 3_600_000;
const reschedule = (who, b, over = {}) =>
  who.browser.post(`${OTAPI}/bookings/${b.id}/reschedule`, { version: b.version, theatreId: b.theatre.id, startAt: b.startAt, durationMin: b.durationMin, reason: "Theatre list changed", ...over });
const cancel = (who, b, reason = "Patient not fit for surgery today") => who.browser.post(`${OTAPI}/bookings/${b.id}/cancel`, { version: b.version, reason });
const fresh = async (b) => (await getBooking(w.doctor, b.id)).body.booking;

describe("booking an operation (O3)", () => {
  it("a doctor of the department books an IN_WARD admission: BOOKED, with everything the screen shows and no price", async () => {
    const a = await patient();
    const res = await book(w, a, { assistantText: "Dr Assistant", plannedAnaesthesia: "SPINAL", anaesthetistStaffId: w.anaesthetist.staffId, implantsNeeded: [{ itemId: w.implant.id, quantity: 2 }], implantsNote: "Locking plate, 8 holes", notes: "Diabetic" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const b = res.body.booking;
    expect(b).toMatchObject({
      version: 0,
      admissionId: a.id,
      ipNo: a.admissionNo,
      side: "LEFT",
      status: "BOOKED",
      statusText: expect.stringContaining("Booked"),
      procedure: { serviceId: w.procedure.id, code: w.procedure.code },
      surgeon: { staffId: w.surgeon.staffId },
      anaesthetist: { staffId: w.anaesthetist.staffId },
      plannedAnaesthesia: "SPINAL",
      assistantText: "Dr Assistant",
      implantsNote: "Locking plate, 8 holes",
      notes: "Diabetic",
      durationMin: 60,
      theatre: { id: w.theatres[0].id, code: w.theatres[0].code },
      implantsNeeded: [{ itemId: w.implant.id, itemName: expect.stringContaining("Plate"), quantity: 2 }],
      pac: null,
      pacValid: false,
      consent: null,
      caseId: null,
      cancelReason: null,
      bookedBy: { staffId: w.surgeon.staffId },
      youCan: { reschedule: true, cancel: true, recordConsent: true, voidConsent: false, recordPac: false, checkIn: false, writeNote: false },
    });
    expect(b.patient).toMatchObject({ id: a.patient.id, uhid: a.patient.uhid });
    expect(b.confirmationMissing.map((m) => m.code)).toEqual(["PAC_MISSING", "CONSENT_MISSING"]);
    expect(Date.parse(b.endAt) - Date.parse(b.startAt)).toBe(60 * MIN);
    expect(JSON.stringify(b)).not.toMatch(/paise|price|amount/i);
    expect(res.headers["idempotent-replayed"]).toBeUndefined();
  });

  it("replays one key to one booking", async () => {
    const a = await patient();
    const k = key();
    const over = { startAt: w.slot() };
    const first = await book(w, a, over, w.doctor, k);
    const again = await book(w, a, over, w.doctor, k);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.booking.id).toBe(first.body.booking.id);
    expect((await ownerExec("SELECT count(*)::int AS n FROM ot_booking WHERE admission_id = $1::uuid", [a.id])).rows[0].n).toBe(1);
  });

  it("refuses a start in the past, one more than 30 days ahead, an unreal duration, and allows the 30-day edge", async () => {
    const a = await patient();
    const now = ctx.clock.now().getTime();
    const past = await book(w, a, { startAt: new Date(now - MIN).toISOString() });
    expect(past.status).toBe(422);
    expect(past.body.errors).toContainEqual(expect.objectContaining({ field: "startAt", code: "in_past" }));
    const far = await book(w, a, { startAt: new Date(now + 30 * DAY + MIN).toISOString() });
    expect(far.status).toBe(422);
    expect(far.body.errors).toContainEqual(expect.objectContaining({ field: "startAt", code: "too_far" }));
    expect((await book(w, a, { durationMin: 14 })).status).toBe(422);
    expect((await book(w, a, { durationMin: 721 })).status).toBe(422);
    const edge = await book(w, a, { startAt: new Date(now + 30 * DAY).toISOString(), durationMin: 15, theatreId: w.theatres[1].id });
    expect(edge.status, JSON.stringify(edge.body)).toBe(201);
  });

  it("refuses a service that is not an operation, a surgeon of another department, an anaesthetist who is not one, a theatre or implant that does not exist", async () => {
    const a = await patient();
    const notAnOperation = (await ownerExec("SELECT id::text AS id FROM billable_service WHERE category = 'PROCEDURE' AND code NOT LIKE 'OT-%' LIMIT 1")).rows[0];
    const consult = (await ownerExec("SELECT id::text AS id FROM billable_service WHERE category = 'CONSULTATION' LIMIT 1")).rows[0];
    for (const id of [notAnOperation?.id, consult.id, randomUUID()].filter(Boolean)) {
      const res = await book(w, a, { procedureServiceId: id });
      expect(res.status, id).toBe(422);
      expect(res.body.errors.map((e) => e.field)).toContain("procedureServiceId");
    }
    expect((await book(w, a, { surgeonStaffId: w.stranger.staffId })).body.errors.map((e) => e.field)).toContain("surgeonStaffId");
    expect((await book(w, a, { anaesthetistStaffId: w.resident.staffId })).body.errors.map((e) => e.field)).toContain("anaesthetistStaffId");
    expect((await book(w, a, { theatreId: randomUUID() })).body.errors.map((e) => e.field)).toContain("theatreId");
    const drug = (await ownerExec("SELECT id::text AS id FROM drug_item WHERE kind = 'DRUG' LIMIT 1")).rows[0];
    const bad = await book(w, a, { implantsNeeded: [{ itemId: drug?.id ?? randomUUID(), quantity: 1 }] });
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((e) => e.field)).toContain("implantsNeeded.0.itemId");
  });

  it("is only for an admission in the ward", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const notYet = await startAdmission(w, requestId, { panel: true });
    const res = await book(w, notYet);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("admission_not_in_ward");
  });

  it("two bookings racing for one slot give exactly one; a back-to-back one (the end is exclusive) and another theatre are fine", async () => {
    const [a, b, c] = [await patient(), await patient(), await patient()];
    const startAt = w.slot();
    const [x, y] = await Promise.all([book(w, a, { startAt }), book(w, b, { startAt })]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    const loser = x.status === 409 ? x : y;
    expect(loser.body.code).toBe("theatre_slot_taken");
    const overlap = await book(w, c, { startAt: new Date(Date.parse(startAt) + 30 * MIN).toISOString() });
    expect(overlap.status).toBe(409);
    expect(overlap.body.code).toBe("theatre_slot_taken");
    const after = await book(w, c, { startAt: new Date(Date.parse(startAt) + 60 * MIN).toISOString() });
    expect(after.status, JSON.stringify(after.body)).toBe(201);
    const elsewhere = await book(w, c, { startAt, theatreId: w.theatres[1].id });
    expect(elsewhere.status, JSON.stringify(elsewhere.body)).toBe(201);
    const n = await ownerExec("SELECT count(*)::int AS n FROM ot_booking WHERE theatre_id = $1::uuid AND start_at = $2::timestamptz", [w.theatres[0].id, startAt]);
    expect(n.rows[0].n).toBe(1);
  });

  it("a cancelled booking frees its slot", async () => {
    const a = await patient();
    const b = await booked(w, a);
    const other = await patient();
    expect((await book(w, other, { startAt: b.startAt })).status).toBe(409);
    expect((await cancel(w.doctor, b)).status).toBe(200);
    expect((await book(w, other, { startAt: b.startAt })).status).toBe(201);
  });
});

describe("who may book, read and cancel (scope by guessed ids)", () => {
  it("only a doctor of the admission's department books: another department, a ward nurse, a cashier, the kitchen, an OT nurse and the anaesthetist are refused", async () => {
    const a = await patient();
    const kitchen = await loginAs(ctx, { roles: ["kitchen"] });
    expect((await book(w, a, {}, w.stranger)).status).toBe(404);
    expect((await book(w, a, {}, w.hodOther)).status).toBe(403);
    for (const who of [w.nurseA, w.o.cashier, kitchen, w.otNurse, w.anaesthetist, w.ms]) expect([403, 404], who.user?.username).toContain((await book(w, a, {}, who)).status);
    expect((await book(w, a, {}, w.resident)).status).toBe(201); // a second doctor of the same department
    expect((await ownerExec("SELECT count(*)::int AS n FROM ot_booking WHERE admission_id = $1::uuid", [a.id])).rows[0].n).toBe(1);
  });

  it("a booking is read by the department's doctors, the anaesthetist and the OT nurse of its unit; not by another department, another unit's nurse, a ward nurse or a cashier", async () => {
    const b = await booked(w, await patient());
    for (const who of [w.doctor, w.resident, w.anaesthetist, w.otNurse, w.ms]) expect((await getBooking(who, b.id)).status, who.user?.username ?? "doctor").toBe(200);
    for (const who of [w.stranger, w.otNurse2, w.nurseA, w.o.cashier]) expect([403, 404]).toContain((await getBooking(who, b.id)).status);
    expect((await getBooking(w.stranger, b.id)).status).toBe(404);
    expect((await getBooking(w.otNurse2, b.id)).status).toBe(404);
    expect((await getBooking(w.doctor, randomUUID())).status).toBe(404);
    expect((await getBooking(w.doctor, "not-an-id")).status).toBe(422);
  });

  it("opening a booking writes an ACCESS row, once per fifteen minutes", async () => {
    const b = await booked(w, await patient());
    await getBooking(w.anaesthetist, b.id);
    await getBooking(w.anaesthetist, b.id);
    const rows = await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'ot_booking' AND row_id = $1 AND user_id = $2::uuid", [b.id, w.anaesthetist.user.id]);
    expect(rows.rows[0].n).toBe(1);
  });

  it("the surgeon's colleagues and the OT nurse of the unit cancel; the anaesthetist, a ward nurse and another unit's nurse do not", async () => {
    const b = await booked(w, await patient());
    expect([403, 404]).toContain((await cancel(w.anaesthetist, b)).status);
    expect([403, 404]).toContain((await cancel(w.nurseA, b)).status);
    expect((await cancel(w.otNurse2, b)).status).toBe(404);
    expect((await cancel(w.stranger, b)).status).toBe(404);
    const done = await cancel(w.otNurse, b);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.booking).toMatchObject({ status: "CANCELLED", cancelReason: "Patient not fit for surgery today", cancelledBy: { fullName: expect.any(String) } });
  });
});

describe("the pre-anaesthetic check, the consent and confirmation (O3.5, O4)", () => {
  it("is CONFIRMED only after both a fit check and a consent, in either order; each alone leaves it BOOKED", async () => {
    const a = await patient();
    const b = await booked(w, a);
    const pac = await recordPac(w, b.id);
    expect(pac.status, JSON.stringify(pac.body)).toBe(201);
    expect(pac.body.pac).toMatchObject({ bookingId: b.id, asaClass: "II", fitness: "FIT", mallampati: 2, plannedAnaesthesia: "SPINAL", signedBy: { staffId: w.anaesthetist.staffId } });
    expect(pac.body.booking).toMatchObject({ status: "BOOKED", pacValid: true });
    expect(pac.body.booking.confirmationMissing.map((m) => m.code)).toEqual(["CONSENT_MISSING"]);
    const consent = await recordConsent(w, b.id);
    expect(consent.status, JSON.stringify(consent.body)).toBe(201);
    expect(consent.body.consent).toMatchObject({ bookingId: b.id, formNo: "OT-C-0001", signer: { kind: "PATIENT", name: null }, language: "ENGLISH", anaesthesiaIncluded: true, voidedAt: null, recordedBy: { staffId: w.surgeon.staffId } });
    expect(consent.body.booking).toMatchObject({ status: "CONFIRMED", confirmationMissing: [], youCan: { voidConsent: true, recordConsent: false } });
    expect((await rowOf(b.id)).status).toBe("CONFIRMED");

    const c = await booked(w, await patient());
    const consentFirst = await recordConsent(w, c.id, { signer: { kind: "RELATIVE", name: "Meena Rawat", relationship: "Wife", phone: "9876543210" } });
    expect(consentFirst.body.booking.status).toBe("BOOKED");
    expect(consentFirst.body.consent.signer).toEqual({ kind: "RELATIVE", name: "Meena Rawat", relationship: "Wife", phone: "9876543210" });
    expect((await recordPac(w, c.id, { fitness: "FIT_WITH_CONDITIONS", conditions: "Keep the beta blocker going" })).body.booking.status).toBe("CONFIRMED");
  });

  it("a NOT_FIT or DEFERRED check sends a confirmed booking back to BOOKED, and a later fit one confirms it again (the latest counts)", async () => {
    const b = await confirmedBooking(w, await patient());
    for (const fitness of ["NOT_FIT", "DEFERRED"]) {
      const res = await recordPac(w, b.id, { fitness });
      expect(res.status).toBe(201);
      expect(res.body.booking.status, fitness).toBe("BOOKED");
      expect(res.body.booking.confirmationMissing[0].code).toBe("PAC_NOT_FIT");
    }
    const fit = await recordPac(w, b.id, { fitness: "FIT" });
    expect(fit.body.booking.status).toBe("CONFIRMED");
    const versions = await ownerExec("SELECT version FROM ot_pac WHERE booking_id = $1::uuid ORDER BY version", [b.id]);
    expect(versions.rows.map((r) => r.version)).toEqual([1, 2, 3, 4]);
  });

  it("voiding the consent returns the booking to BOOKED; recording a second consent while one is live is refused, after a void it is fine", async () => {
    const b = await confirmedBooking(w, await patient());
    const consentId = b.consent.id;
    expect((await recordConsent(w, b.id)).body.code).toBe("consent_exists");
    const voided = await w.doctor.browser.post(`${OTAPI}/bookings/${b.id}/consents/${consentId}/void`, { reason: "Signed on the wrong form" });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    expect(voided.body.consent).toMatchObject({ voidReason: "Signed on the wrong form", voidedAt: expect.any(String) });
    expect(voided.body.booking).toMatchObject({ status: "BOOKED", consent: null });
    expect(voided.body.booking.confirmationMissing.map((m) => m.code)).toEqual(["CONSENT_MISSING"]);
    const again = await w.doctor.browser.post(`${OTAPI}/bookings/${b.id}/consents/${consentId}/void`, { reason: "Once more" });
    expect(again.status).toBe(409);
    expect((await recordConsent(w, b.id, { formNo: "OT-C-0002" })).body.booking.status).toBe("CONFIRMED");
  });

  it("the consent's signing time: not in the future, at most 7 days old", async () => {
    const b = await booked(w, await patient());
    const future = await recordConsent(w, b.id, { signedAt: new Date(ctx.clock.now().getTime() + 10 * MIN).toISOString() });
    expect(future.status).toBe(422);
    expect(future.body.errors).toContainEqual(expect.objectContaining({ field: "signedAt", code: "in_future" }));
    const old = await recordConsent(w, b.id, { signedAt: new Date(ctx.clock.now().getTime() - 7 * DAY - 5 * MIN).toISOString() });
    expect(old.status).toBe(422);
    expect(old.body.errors).toContainEqual(expect.objectContaining({ field: "signedAt", code: "too_old" }));
    const edge = await recordConsent(w, b.id, { signedAt: new Date(ctx.clock.now().getTime() - 7 * DAY + MIN).toISOString() });
    expect(edge.status, JSON.stringify(edge.body)).toBe(201);
  });

  it("a check signed more than 7 days before the start does not confirm; one within the 7 days does (the booking is 8 days ahead, so rescheduling it nearer confirms it)", async () => {
    const a = await patient();
    const far = await booked(w, a, { startAt: new Date(Date.now() + 8 * DAY).toISOString(), theatreId: w.theatres[1].id });
    await recordConsent(w, far.id);
    const early = await recordPac(w, far.id);
    expect(early.body.booking).toMatchObject({ status: "BOOKED", pacValid: false });
    expect(early.body.booking.confirmationMissing.map((m) => m.code)).toEqual(["PAC_TOO_OLD"]);
    const queue = await w.anaesthetist.browser.get(`${OTAPI}/pac-queue`);
    expect(queue.body.rows.find((r) => r.bookingId === far.id)).toMatchObject({ why: "TOO_OLD", latestFitness: "FIT" });
    const nearer = await reschedule(w.doctor, early.body.booking, { startAt: new Date(Date.now() + 6 * DAY).toISOString() });
    expect(nearer.status, JSON.stringify(nearer.body)).toBe(200);
    expect(nearer.body.booking).toMatchObject({ status: "CONFIRMED", pacValid: true });
  });

  it("rescheduling keeps the check and consent; one that moves the start beyond the check's 7 days returns it to BOOKED", async () => {
    const b = await confirmedBooking(w, await patient());
    const moved = await reschedule(w.resident, b, { startAt: w.slot(), reason: "Surgeon on another case" });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.booking).toMatchObject({ status: "CONFIRMED", version: b.version + 1, pac: { fitness: "FIT" }, consent: { formNo: "OT-C-0001" } });
    const row = await rowOf(b.id);
    expect(row.reschedule_reason).toBe("Surgeon on another case");
    const later = await reschedule(w.doctor, moved.body.booking, { startAt: new Date(Date.now() + 9 * DAY).toISOString() });
    expect(later.status, JSON.stringify(later.body)).toBe(200);
    expect(later.body.booking).toMatchObject({ status: "BOOKED", pacValid: false });
  });

  it("only the anaesthetist records a check; it is for a booked or confirmed booking only; replay gives the same check", async () => {
    const b = await booked(w, await patient());
    for (const who of [w.doctor, w.otNurse, w.nurseA, w.o.cashier]) expect((await recordPac(w, b.id, {}, who)).status, who.user?.username ?? "doctor").toBe(403);
    const k = key();
    const first = await recordPac(w, b.id, {}, w.anaesthetist, k);
    const again = await recordPac(w, b.id, {}, w.anaesthetist, k);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.pac.id).toBe(first.body.pac.id);
    expect((await ownerExec("SELECT count(*)::int AS n FROM ot_pac WHERE booking_id = $1::uuid", [b.id])).rows[0].n).toBe(1);
    await cancel(w.doctor, (await fresh(b)));
    const late = await recordPac(w, b.id);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("booking_state_changed");
    const noteless = await recordPac(w, (await booked(w, await patient())).id, { fitness: "FIT_WITH_CONDITIONS", conditions: null });
    expect(noteless.status).toBe(422);
  });

  it("the consent is the department's: another department's doctor, a ward nurse and the anaesthetist cannot record or void one", async () => {
    const b = await booked(w, await patient());
    expect((await recordConsent(w, b.id, {}, w.stranger)).status).toBe(404);
    expect([403, 404]).toContain((await recordConsent(w, b.id, {}, w.anaesthetist)).status);
    expect([403, 404]).toContain((await recordConsent(w, b.id, {}, w.nurseA)).status);
    const done = await recordConsent(w, b.id);
    const bad = await w.stranger.browser.post(`${OTAPI}/bookings/${b.id}/consents/${done.body.consent.id}/void`, { reason: "No reason given" });
    expect(bad.status).toBe(404);
    expect((await w.anaesthetist.browser.post(`${OTAPI}/bookings/${b.id}/consents/${done.body.consent.id}/void`, { reason: "No reason given" })).status).toBe(403);
    expect((await w.doctor.browser.post(`${OTAPI}/bookings/${b.id}/consents/${randomUUID()}/void`, { reason: "No reason given" })).status).toBe(404);
  });
});

describe("rescheduling and cancelling", () => {
  it("a stale version is a conflict; a cancelled or closed booking cannot be rescheduled or cancelled again (booking_state_changed)", async () => {
    const b = await booked(w, await patient());
    const stale = await reschedule(w.doctor, { ...b, version: b.version + 5 });
    expect(stale.status).toBe(409);
    const done = await cancel(w.doctor, b);
    expect(done.status).toBe(200);
    const again = await cancel(w.doctor, done.body.booking);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("booking_state_changed");
    expect((await reschedule(w.doctor, done.body.booking)).body.code).toBe("booking_state_changed");
  });

  it("a reschedule into a taken slot is refused and changes nothing; into the past or beyond 30 days is a 422", async () => {
    const [a, c] = [await patient(), await patient()];
    const first = await booked(w, a);
    const second = await booked(w, c);
    const taken = await reschedule(w.doctor, second, { startAt: first.startAt });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe("theatre_slot_taken");
    expect(Date.parse((await rowOf(second.id)).start_at)).toBe(Date.parse(second.startAt));
    expect((await reschedule(w.doctor, second, { startAt: new Date(ctx.clock.now().getTime() - 5 * MIN).toISOString() })).status).toBe(422);
    expect((await reschedule(w.doctor, second, { startAt: new Date(ctx.clock.now().getTime() + 31 * DAY).toISOString() })).status).toBe(422);
    const toOther = await reschedule(w.doctor, second, { theatreId: w.theatres[1].id, startAt: first.startAt });
    expect(toOther.status, JSON.stringify(toOther.body)).toBe(200);
    expect(toOther.body.booking.theatre.id).toBe(w.theatres[1].id);
  });

  it("rescheduling the same booking over its own old time is fine (a longer duration)", async () => {
    const b = await booked(w, await patient());
    const longer = await reschedule(w.doctor, b, { durationMin: 120 });
    expect(longer.status, JSON.stringify(longer.body)).toBe(200);
    expect(longer.body.booking.durationMin).toBe(120);
  });
});

describe("the schedule, free slots, the anaesthetist's queue and the chart (O9)", () => {
  it("the schedule of a day lists theatres with their bookings, not the cancelled ones, with the check and consent ticks; scope narrows it", async () => {
    const a = await patient();
    const b = await confirmedBooking(w, a, { theatreId: w.theatres[1].id });
    const gone = await booked(w, await patient(), { theatreId: w.theatres[1].id, startAt: new Date(Date.parse(b.startAt) + 3 * 3_600_000).toISOString() });
    await cancel(w.doctor, gone);
    const date = hospitalDate(new Date(b.startAt));
    const mine = await w.doctor.browser.get(`${OTAPI}/schedule?date=${date}`);
    expect(mine.status).toBe(200);
    expect(mine.body.date).toBe(date);
    const listed = mine.body.theatres.find((t) => t.id === w.theatres[1].id).bookings;
    const row = listed.find((x) => x.id === b.id);
    expect(row).toMatchObject({ status: "CONFIRMED", pacTick: true, consentTick: true, procedureName: w.procedure.name, side: "LEFT", patient: { uhid: a.patient.uhid }, caseId: null });
    expect(listed.map((x) => x.id)).not.toContain(gone.id);
    // another department's doctor sees none of it; the nurse of another unit sees no theatre of this unit; the anaesthetist and the superintendent see it
    const stranger = await w.stranger.browser.get(`${OTAPI}/schedule?date=${date}`);
    expect(stranger.body.theatres.flatMap((t) => t.bookings.map((x) => x.id))).not.toContain(b.id);
    const nurse2 = await w.otNurse2.browser.get(`${OTAPI}/schedule?date=${date}`);
    expect(nurse2.body.theatres.map((t) => t.id)).toEqual([w.theatre2.id]);
    for (const who of [w.anaesthetist, w.ms, w.otNurse]) {
      const res = await who.browser.get(`${OTAPI}/schedule?date=${date}&theatreId=${w.theatres[1].id}`);
      expect(res.status).toBe(200);
      expect(res.body.theatres.flatMap((t) => t.bookings.map((x) => x.id))).toContain(b.id);
    }
    expect((await w.nurseA.browser.get(`${OTAPI}/schedule?date=${date}`)).status).toBe(403);
    expect((await w.o.cashier.browser.get(`${OTAPI}/schedule?date=${date}`)).status).toBe(403);
    expect((await w.doctor.browser.get(`${OTAPI}/schedule?date=2026-02-30`)).status).toBe(422);
  });

  it("the schedule's day is the hospital day: 18:29 UTC is the same day, 18:30 UTC is the next", async () => {
    const a = await patient();
    const day = hospitalDate(new Date(Date.now() + 10 * DAY));
    const startOfNext = new Date(`${day}T00:00:00+05:30`).getTime() + DAY;
    const late = await booked(w, a, { startAt: new Date(startOfNext - 15 * MIN).toISOString(), durationMin: 15, theatreId: w.theatres[1].id });
    const midnight = await booked(w, await patient(), { startAt: new Date(startOfNext).toISOString(), durationMin: 15, theatreId: w.theatres[1].id });
    const ids = async (date) => (await w.doctor.browser.get(`${OTAPI}/schedule?date=${date}&theatreId=${w.theatres[1].id}`)).body.theatres.flatMap((t) => t.bookings.map((x) => x.id));
    expect(await ids(day)).toContain(late.id);
    expect(await ids(day)).not.toContain(midnight.id);
    const next = hospitalDate(new Date(startOfNext));
    expect(await ids(next)).toContain(midnight.id);
    expect(await ids(next)).not.toContain(late.id);
  });

  it("free slots are the gaps of the day from now, at least the duration long", async () => {
    const start = new Date(Date.now() + 12 * DAY);
    const day = hospitalDate(start);
    const dayStart = new Date(`${day}T00:00:00+05:30`).getTime();
    await booked(w, await patient(), { startAt: new Date(dayStart + 10 * 3_600_000).toISOString(), durationMin: 60, theatreId: w.theatres[1].id });
    const res = await w.doctor.browser.get(`${OTAPI}/free-slots?date=${day}&theatreId=${w.theatres[1].id}&durationMin=120`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.slots).toEqual([
      { startAt: new Date(dayStart).toISOString(), endAt: new Date(dayStart + 10 * 3_600_000).toISOString() },
      { startAt: new Date(dayStart + 11 * 3_600_000).toISOString(), endAt: new Date(dayStart + 24 * 3_600_000).toISOString() },
    ]);
    const tight = await w.doctor.browser.get(`${OTAPI}/free-slots?date=${day}&theatreId=${w.theatres[1].id}&durationMin=720`);
    expect(tight.body.slots).toEqual([{ startAt: new Date(dayStart + 11 * 3_600_000).toISOString(), endAt: new Date(dayStart + 24 * 3_600_000).toISOString() }]);
    expect((await w.nurseA.browser.get(`${OTAPI}/free-slots?date=${day}&theatreId=${w.theatres[1].id}&durationMin=60`)).status).toBe(403);
    expect((await w.doctor.browser.get(`${OTAPI}/free-slots?date=${day}&theatreId=${randomUUID()}&durationMin=60`)).status).toBe(404);
  });

  it("the anaesthetist's queue lists bookings without a valid fit check, soonest first; a confirmed one leaves it", async () => {
    const a = await booked(w, await patient());
    const b = await booked(w, await patient());
    const c = await confirmedBooking(w, await patient());
    await recordPac(w, b.id, { fitness: "DEFERRED" });
    const res = await w.anaesthetist.browser.get(`${OTAPI}/pac-queue`);
    expect(res.status).toBe(200);
    const mine = res.body.rows.filter((r) => [a.id, b.id].includes(r.bookingId));
    expect((await rowOf(c.id)).status).toBe("CONFIRMED");
    expect(res.body.rows.map((r) => r.bookingId)).not.toContain(c.id);
    expect(mine.map((r) => [r.bookingId, r.why])).toEqual([[a.id, "NO_CHECK"], [b.id, "DEFERRED"]]);
    expect(mine[0]).toMatchObject({ procedureText: a.procedureText, side: "LEFT", patient: { uhid: a.patient.uhid }, theatre: { id: w.theatres[0].id } });
    const starts = res.body.rows.map((r) => Date.parse(r.startAt));
    expect(starts).toEqual([...starts].sort((x, y) => x - y));
    for (const who of [w.doctor, w.otNurse, w.ms]) expect((await who.browser.get(`${OTAPI}/pac-queue`)).status).toBe(403);
  });

  it("the chart's OT tab lists the admission's bookings, newest first, for the department's chart readers; another department gets a 404", async () => {
    const a = await patient();
    const first = await booked(w, a);
    const second = await booked(w, a);
    const res = await w.resident.browser.get(`${OTAPI}/admissions/${a.id}/ot`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.admissionId).toBe(a.id);
    expect(res.body.bookings.map((x) => x.booking.id)).toEqual([second.id, first.id].sort((x, y) => Date.parse(y === first.id ? first.startAt : second.startAt) - Date.parse(x === first.id ? first.startAt : second.startAt)));
    expect(res.body.bookings.every((x) => x.case === null)).toBe(true);
    expect(res.body.youCan).toEqual({ book: true });
    expect((await w.stranger.browser.get(`${OTAPI}/admissions/${a.id}/ot`)).status).toBe(404);
    expect((await w.o.cashier.browser.get(`${OTAPI}/admissions/${a.id}/ot`)).status).toBe(403);
    expect((await w.nurseA.browser.get(`${OTAPI}/admissions/${a.id}/ot`)).body.youCan).toEqual({ book: false });
  });

  it("the Book OT form's options and the implant search", async () => {
    const a = await patient();
    const res = await w.doctor.browser.get(`${OTAPI}/admissions/${a.id}/ot-options`);
    expect(res.status).toBe(200);
    expect(res.body.procedures.map((p) => p.serviceId)).toContain(w.procedure.id);
    expect(res.body.procedures.every((p) => p.code.startsWith("OT-PROC-"))).toBe(true);
    expect(res.body.surgeons.map((s) => s.staffId)).toEqual(expect.arrayContaining([w.doctor.staffId, w.resident.staffId]));
    expect(res.body.surgeons.map((s) => s.staffId)).not.toContain(w.stranger.staffId);
    expect(res.body.anaesthetists.map((s) => s.staffId)).toContain(w.anaesthetist.staffId);
    expect(res.body.theatres.map((t) => t.id)).toEqual(expect.arrayContaining(w.theatres.map((t) => t.id)));
    expect((await w.stranger.browser.get(`${OTAPI}/admissions/${a.id}/ot-options`)).status).toBe(404);
    const found = await w.doctor.browser.post(`${OTAPI}/implant-items/search`, { q: w.implant.code.slice(0, 6) });
    expect(found.status).toBe(200);
    expect(found.body.rows).toContainEqual({ itemId: w.implant.id, code: w.implant.code, name: expect.stringContaining("Plate"), unitWord: "piece" });
    expect((await w.nurseA.browser.post(`${OTAPI}/implant-items/search`, { q: "plate" })).status).toBe(403);
  });

  it("theatres are listed to anyone who holds an OT permission: the unit's nurse sees the unit's theatres only", async () => {
    const all = await w.doctor.browser.get(`${OTAPI}/theatres`);
    expect(all.body.theatres.map((t) => t.id)).toEqual(expect.arrayContaining([...w.theatres.map((t) => t.id), w.theatre2.id]));
    const mine = await w.otNurse.browser.get(`${OTAPI}/theatres`);
    expect(mine.body.theatres.map((t) => t.id).sort()).toEqual(w.theatres.map((t) => t.id).sort());
    expect((await w.o.cashier.browser.get(`${OTAPI}/theatres`)).status).toBe(403);
  });
});

describe("hostile values", () => {
  it("refuse a price, a status, a signer, a confirmation or an unknown key, and bad ids", async () => {
    const a = await patient();
    for (const extra of [{ status: "CONFIRMED" }, { amountPaise: 100 }, { confirmed: true }, { signedBy: randomUUID() }, { version: 3 }]) {
      expect((await book(w, a, extra)).status, JSON.stringify(extra)).toBe(422);
    }
    expect((await book(w, a, { procedureText: "x" })).status).toBe(422);
    expect((await book(w, a, { procedureText: "Left\u202Eknee" })).status).toBe(422);
    expect((await book(w, a, { side: "UP" })).status).toBe(422);
    expect((await book(w, a, { startAt: "tomorrow" })).status).toBe(422);
    expect((await book(w, a, { implantsNeeded: [{ itemId: w.implant.id, quantity: 1 }, { itemId: w.implant.id, quantity: 1 }] })).status).toBe(422);
    const res = await w.doctor.browser.post(`${OTAPI}/admissions/${a.id}/ot-bookings`, bookingBody(w), {});
    expect([400, 422]).toContain(res.status); // no Idempotency-Key
    const b = await booked(w, a);
    expect((await w.anaesthetist.browser.post(`${OTAPI}/bookings/${b.id}/pac`, { ...pacBody(), signedAt: new Date().toISOString() }, key())).status).toBe(422);
    expect((await w.doctor.browser.post(`${OTAPI}/bookings/${b.id}/consents`, { ...consentBody(), voidedAt: null }, key())).status).toBe(422);
    expect((await w.doctor.browser.get(`${IP}/admissions/${a.id}/chart`)).status).toBe(200);
  });
});
