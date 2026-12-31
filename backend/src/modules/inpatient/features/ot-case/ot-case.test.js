// The OT case (slice 22, O5, O6 and O8) through the API: check-in with the wristband, the times and their gates, the checklist, the anaesthesia record and
// the operation note (draft, sign, frozen, addenda), the close and its three charges, scope by guessed ids, ACCESS rows and replay. Each test makes its own
// admission and booking (the file's theatres and slots are its own).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CHECKLIST_ITEMS, OT_TIME_SERVICE_CODE, ANAESTHESIA_SERVICE_CODES } from "@his/shared/ot-rules";
import { hospitalDate } from "@his/shared/dates";
import { WRONG_PATIENT_TEXT } from "@his/shared/medication-rules";
import { approvedTariffs, createService, createTestContext, ownerExec, resetRateLimits } from "#test/helpers.js";
import { cashWardPatient, wardPatient } from "#test/ward-care-fixtures.js";
import { confirmedBooking, booked, otWorld, recordPac, getBooking } from "#test/ot-fixtures.js";
import {
  MIN,
  OTAPI,
  PRICES,
  anaesthesiaBody,
  barePanel,
  checkIn,
  chargesOfCase,
  close,
  completePhase,
  getCase,
  key,
  noteBody,
  ok,
  phaseBody,
  priceOt,
  putTimes,
  readyToClose,
  sync,
} from "#test/ot-case-fixtures.js";

let ctx;
let w;
let wBare;

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await otWorld(ctx, { name: "case" });
  sync(ctx);
  await priceOt(ctx, w.o.panel, [w.procedure.code]);
  wBare = { ...w, o: { ...w.o, panel: await barePanel(ctx) } };
}, 300_000);
afterAll(() => ctx.close());
beforeEach(async () => {
  sync(ctx);
  await resetRateLimits(ctx.prisma);
});

/** A theatre of this file's own and a start a few minutes ahead: check-in is open and no other test shares the slot. */
async function near(world = w, minutes = 5) {
  const r = await ownerExec("INSERT INTO ot_theatre (code, name, unit_id) VALUES ($1, $2, $3::uuid) RETURNING id::text AS id", [`N${randomUUID().slice(0, 8).toUpperCase()}`, "Near theatre", world.otUnit.id]);
  return { theatreId: r.rows[0].id, startAt: new Date(Date.now() + minutes * 60_000).toISOString() };
}

/** An admission (on the priced panel unless `world`), a confirmed booking starting within the hour, and the case checked in by the OT nurse. */
async function newCase({ world = w, over = {} } = {}) {
  sync(ctx);
  const a = (await wardPatient(ctx, world)).admission;
  const b = await confirmedBooking(world, a, { ...(await near(world)), ...over });
  const c = await ok(await checkIn(w.otNurse, b.id, a.patient.uhid), 201);
  return { a, b, c };
}
const fresh = async (c, who = w.otNurse) => (await getCase(who, c.id)).body.case;
const bookingOf = async (id) => (await ownerExec("SELECT status, version FROM ot_booking WHERE id = $1::uuid", [id])).rows[0];

describe("check-in (O5.1)", () => {
  it("stamps the time in the theatre on the minute, so a first time entered as Now in that minute is not before it", async () => {
    const { c } = await newCase();
    expect(Date.parse(c.times.inOtAt) % 60_000).toBe(0);
    const minuteNow = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();
    const res = await ok(await putTimes(w.otNurse, c, { anaesthesiaStartAt: minuteNow }));
    expect(res.times.anaesthesiaStartAt).toBe(minuteNow);
  });

  it("opens the case of a confirmed booking: IN_PROGRESS, in the theatre now, and the booking IN_PROGRESS with the case", async () => {
    const { b, c } = await newCase();
    expect(c).toMatchObject({ bookingId: b.id, version: 0, status: "IN_PROGRESS", closedAt: null, closedBy: null, outTo: null });
    expect(Math.abs(Date.parse(c.times.inOtAt) - Date.now())).toBeLessThan(60_000);
    expect(c.times).toMatchObject({ anaesthesiaStartAt: null, incisionAt: null, closureAt: null, anaesthesiaEndAt: null, outOtAt: null });
    expect(c.checkedInBy.staffId).toBeTruthy();
    expect(c.checklist).toMatchObject({ completed: [], next: "SIGN_IN" });
    expect(c.checklist.phases.map((p) => p.phase)).toEqual(["SIGN_IN", "TIME_OUT", "SIGN_OUT"]);
    expect(c.checklist.phases[0].items.every((i) => i.answer === null)).toBe(true);
    expect(c.booking).toMatchObject({ status: "IN_PROGRESS", caseId: c.id });
    expect(c.items).toEqual([]);
    expect(c.closeMissing.map((m) => m.code)).toEqual(expect.arrayContaining(["SIGN_IN_MISSING", "OPERATION_NOTE_UNSIGNED", "ANAESTHESIA_RECORD_UNSIGNED", "INCISION_TIME_MISSING"]));
    expect(c.youCan).toMatchObject({ setTimes: true, completePhase: "SIGN_IN", recordItems: true, close: true });
    expect(JSON.stringify(c)).not.toMatch(/amountPaise|pricePaise/); // no money on a clinical screen
  });

  it("refuses the wrong patient's wristband, with the slice 20 words, and nothing changes", async () => {
    sync(ctx);
    const a = (await wardPatient(ctx, w)).admission;
    const other = (await wardPatient(ctx, w)).admission;
    const b = await confirmedBooking(w, a, await near(w));
    const res = await checkIn(w.otNurse, b.id, other.patient.uhid);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "wrong_patient", title: WRONG_PATIENT_TEXT });
    expect((await ownerExec("SELECT count(*)::int AS n FROM ot_case WHERE booking_id = $1::uuid", [b.id])).rows[0].n).toBe(0);
    expect((await bookingOf(b.id)).status).toBe("CONFIRMED");
    expect((await checkIn(w.otNurse, b.id, `${a.patient.uhid} `.trim() + "X")).status).toBe(409);
    expect((await checkIn(w.otNurse, b.id, a.patient.uhid)).status).toBe(201);
  });

  it("is only for a confirmed booking: a booking waiting for its check or consent is refused", async () => {
    sync(ctx);
    const a = (await wardPatient(ctx, w)).admission;
    const b = await booked(w, a, await near());
    const res = await checkIn(w.otNurse, b.id, a.patient.uhid);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("booking_not_confirmed");
    expect((await recordPac(w, b.id)).status).toBe(201);
    expect((await checkIn(w.otNurse, b.id, a.patient.uhid)).body.code).toBe("booking_not_confirmed"); // the consent is still missing
  });

  it("opens 2 hours before the start (the edge is open) and says when", async () => {
    sync(ctx);
    const a = (await wardPatient(ctx, w)).admission;
    const start = new Date(Math.floor(Date.now() / 1000) * 1000 + 2 * 3_600_000).toISOString();
    const b = await confirmedBooking(w, a, { ...(await near()), startAt: start });
    const opens = new Date(Date.parse(start) - 2 * 3_600_000);
    ctx.clock.set(new Date(opens.getTime() - 1000)); // one second before it opens
    const early = await checkIn(w.otNurse, b.id, a.patient.uhid);
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({ code: "checkin_too_early", opensAt: opens.toISOString() });
    const day = await w.otNurse.browser.get(`${OTAPI}/day?date=${hospitalDate(new Date(start))}`);
    const row = day.body.rows?.find((r) => r.bookingId === b.id);
    if (row) expect(row).toMatchObject({ canCheckIn: false, checkInOpensAt: early.body.opensAt });
    ctx.clock.set(opens); // exactly at the edge: open
    expect((await checkIn(w.otNurse, b.id, a.patient.uhid)).status).toBe(201);
  });

  it("a second check-in is refused (the booking has started), and a replay with the same key gives the same case", async () => {
    sync(ctx);
    const a = (await wardPatient(ctx, w)).admission;
    const b = await confirmedBooking(w, a, await near(w));
    const headers = key();
    const first = await checkIn(w.otNurse, b.id, a.patient.uhid, headers);
    expect(first.status).toBe(201);
    const replay = await checkIn(w.otNurse, b.id, a.patient.uhid, headers);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.case.id).toBe(first.body.case.id);
    const again = await checkIn(w.otNurse, b.id, a.patient.uhid);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("booking_state_changed");
    expect((await ownerExec("SELECT count(*)::int AS n FROM ot_case WHERE booking_id = $1::uuid", [b.id])).rows[0].n).toBe(1);
  });

  it("is for the OT nurse of the theatre's unit only: another unit's nurse, a doctor, an anaesthetist, a ward nurse and a guessed id get nothing", async () => {
    sync(ctx);
    const a = (await wardPatient(ctx, w)).admission;
    const b = await confirmedBooking(w, a, await near(w));
    expect((await checkIn(w.otNurse2, b.id, a.patient.uhid)).status).toBe(404);
    for (const who of [w.doctor, w.anaesthetist, w.nurseA, w.o.cashier]) expect([403, 404], who.user?.username ?? "").toContain((await checkIn(who, b.id, a.patient.uhid)).status);
    expect((await checkIn(w.otNurse, randomUUID(), a.patient.uhid)).status).toBe(404);
    expect((await w.otNurse.browser.post(`${OTAPI}/bookings/${b.id}/check-in`, {}, key())).status).toBe(422); // the scan is required
    expect((await ownerExec("SELECT count(*)::int AS n FROM ot_case WHERE booking_id = $1::uuid", [b.id])).rows[0].n).toBe(0);
  });
});

describe("the times (O5.1, O6)", () => {
  it("sets them in order, up to 2 hours late and never in the future; an unchanged time is not checked again", async () => {
    const { c } = await newCase();
    const at = (min) => new Date(Date.now() - min * MIN).toISOString();
    const late = await putTimes(w.otNurse, c, { inOtAt: at(125) });
    expect(late.status).toBe(422);
    expect(late.body.errors).toEqual([expect.objectContaining({ field: "inOtAt", code: "too_old" })]);
    const future = await putTimes(w.otNurse, c, { anaesthesiaStartAt: new Date(Date.now() + 10 * MIN).toISOString() });
    expect(future.body.errors).toEqual([expect.objectContaining({ field: "anaesthesiaStartAt", code: "in_future" })]);
    const edge = await ok(await putTimes(w.otNurse, c, { inOtAt: at(119) }));
    expect(edge.version).toBe(1);
    const same = await ok(await putTimes(w.otNurse, edge, { inOtAt: edge.times.inOtAt, anaesthesiaStartAt: at(100) }));
    expect(same.times.inOtAt).toBe(edge.times.inOtAt);
    expect(same.times.anaesthesiaStartAt).toBeTruthy();
    const before = await putTimes(w.otNurse, same, { anaesthesiaStartAt: at(120) }); // before the time in the theatre
    expect(before.status).toBe(422);
    expect(before.body.errors[0].code).toBe("in_order");
    const stale = await putTimes(w.otNurse, { ...same, version: 0 }, { closureAt: at(5) });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("conflict");
    expect((await putTimes(w.otNurse, same, {})).status).toBe(422); // at least one time
    expect((await putTimes(w.otNurse, same, { outTo: "OTHER", closureAt: at(5) })).status).toBe(422); // OTHER needs the text
  });

  it("the incision needs the time-out and leaving the theatre the sign-out (409 checklist_phase_out_of_order)", async () => {
    const { c } = await newCase();
    const inc = await putTimes(w.otNurse, c, { incisionAt: new Date().toISOString() });
    expect(inc.status).toBe(409);
    expect(inc.body).toMatchObject({ code: "checklist_phase_out_of_order", phase: "TIME_OUT" });
    const cur = await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
    expect((await putTimes(w.otNurse, cur, { incisionAt: new Date().toISOString() })).body.phase).toBe("TIME_OUT");
    const out = await putTimes(w.otNurse, cur, { outOtAt: new Date().toISOString() });
    expect(out.body).toMatchObject({ code: "checklist_phase_out_of_order", phase: "SIGN_OUT" });
    const cur2 = await ok(await completePhase(w.otNurse, c.id, "TIME_OUT"));
    expect((await putTimes(w.otNurse, cur2, { incisionAt: new Date().toISOString() })).status).toBe(200);
  });

  it("records where the patient went, and refuses everyone but the OT nurse of the unit", async () => {
    const { c } = await newCase();
    const cur = await ok(await putTimes(w.otNurse, c, { anaesthesiaStartAt: new Date().toISOString(), outTo: "OTHER", outToText: "Day-care recovery" }));
    expect(cur).toMatchObject({ outTo: "OTHER", outToText: "Day-care recovery" });
    for (const who of [w.otNurse2, w.doctor, w.anaesthetist, w.nurseA]) expect([403, 404]).toContain((await putTimes(who, cur, { closureAt: new Date().toISOString() })).status);
    expect((await putTimes(w.otNurse, { id: randomUUID(), version: 0 }, { closureAt: new Date().toISOString() })).status).toBe(404);
  });
});

describe("the surgical safety checklist (O6)", () => {
  it("completes the phases in order, once each, every item answered, and shows who and when", async () => {
    const { c } = await newCase();
    const order = await completePhase(w.otNurse, c.id, "TIME_OUT");
    expect(order.status).toBe(409);
    expect(order.body.code).toBe("checklist_phase_out_of_order");
    const one = await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
    expect(one.checklist).toMatchObject({ completed: ["SIGN_IN"], next: "TIME_OUT" });
    const phase = one.checklist.phases[0];
    expect(phase.completedBy.staffId).toBeTruthy();
    expect(Math.abs(Date.parse(phase.completedAt) - Date.now())).toBeLessThan(60_000);
    expect(phase.items).toHaveLength(CHECKLIST_ITEMS.filter((i) => i.phase === "SIGN_IN").length);
    expect(phase.items.every((i) => i.answer !== null)).toBe(true);
    const again = await completePhase(w.otNurse, c.id, "SIGN_IN");
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("checklist_phase_done");
    const two = await ok(await completePhase(w.otNurse, c.id, "TIME_OUT"));
    const three = await ok(await completePhase(w.otNurse, c.id, "SIGN_OUT"));
    expect(two.checklist.next).toBe("SIGN_OUT");
    expect(three.checklist).toMatchObject({ completed: ["SIGN_IN", "TIME_OUT", "SIGN_OUT"], next: null });
    expect(three.youCan.completePhase).toBeNull();
  });

  it("needs every item, and a reason for a NO on a safety item (the schema and the database)", async () => {
    const { c } = await newCase();
    const body = phaseBody("SIGN_IN");
    expect((await w.otNurse.browser.post(`${OTAPI}/cases/${c.id}/checklist`, { ...body, items: body.items.slice(1) })).status).toBe(422);
    const no = body.items.map((i) => (i.code === "IDENTITY_CONFIRMED" ? { ...i, answer: "NO" } : i));
    expect((await w.otNurse.browser.post(`${OTAPI}/cases/${c.id}/checklist`, { ...body, items: no })).status).toBe(422);
    const reasoned = body.items.map((i) => (i.code === "IDENTITY_CONFIRMED" ? { ...i, answer: "NO", reason: "Patient could not confirm: unconscious on arrival" } : i));
    const done = await ok(await w.otNurse.browser.post(`${OTAPI}/cases/${c.id}/checklist`, { ...body, items: reasoned }));
    expect(done.checklist.phases[0].items.find((i) => i.code === "IDENTITY_CONFIRMED")).toMatchObject({ answer: "NO", reason: "Patient could not confirm: unconscious on arrival" });
    expect((await ownerExec("SELECT count(*)::int AS n FROM ot_checklist_phase WHERE case_id = $1::uuid", [c.id])).rows[0].n).toBe(1);
  });

  it("is completed by the OT nurse, a doctor of the department or an anaesthetist; never by a ward nurse, a stranger doctor or another unit's nurse", async () => {
    const { c } = await newCase();
    for (const who of [w.nurseA, w.stranger, w.otNurse2, w.o.cashier]) expect([403, 404], who.user?.username ?? "").toContain((await completePhase(who, c.id, "SIGN_IN")).status);
    expect((await ownerExec("SELECT count(*)::int AS n FROM ot_checklist_phase WHERE case_id = $1::uuid", [c.id])).rows[0].n).toBe(0);
    const byDoctor = await ok(await completePhase(w.doctor, c.id, "SIGN_IN"));
    expect(byDoctor.checklist.completed).toEqual(["SIGN_IN"]);
    const byAnaesthetist = await ok(await completePhase(w.anaesthetist, c.id, "TIME_OUT"));
    expect(byAnaesthetist.checklist.completed).toEqual(["SIGN_IN", "TIME_OUT"]);
    expect((await completePhase(w.otNurse, randomUUID(), "SIGN_OUT")).status).toBe(404);
  });
});

describe("the anaesthesia record (O5.3)", () => {
  it("is a draft the anaesthetist saves as often as needed (versions), then signed and frozen, and takes addenda", async () => {
    const { c } = await newCase();
    const url = `${OTAPI}/cases/${c.id}/anaesthesia-record`;
    const first = await ok(await w.anaesthetist.browser.put(url, anaesthesiaBody(c, { drugsAndDoses: null })));
    expect(first.anaesthesiaRecord).toMatchObject({ version: 0, status: "DRAFT", anaesthesiaType: "SPINAL", asaClass: "II", signedAt: null, addenda: [] });
    expect((await w.anaesthetist.browser.put(url, anaesthesiaBody(c, { version: 0 }))).status).toBe(200); // the first save was 0
    const stale = await w.anaesthetist.browser.put(url, anaesthesiaBody(c, { version: 0 }));
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("note_version_stale");
    const cur = await fresh(c);
    const unsigned = await w.anaesthetist.browser.post(`${url}/sign`, { version: cur.anaesthesiaRecord.version });
    expect(unsigned.status).toBe(200);
    const signedCase = unsigned.body.case;
    expect(signedCase.anaesthesiaRecord).toMatchObject({ status: "SIGNED", signedBy: { staffId: w.anaesthetist.staffId }, drugsAndDoses: expect.stringContaining("Bupivacaine") });
    const frozen = await w.anaesthetist.browser.put(url, anaesthesiaBody(signedCase, { events: "Changed after signing" }));
    expect(frozen.status).toBe(409);
    expect(frozen.body.code).toBe("record_signed");
    expect((await w.anaesthetist.browser.post(`${url}/sign`, { version: signedCase.anaesthesiaRecord.version })).body.code).toBe("record_signed");
    const addendum = await w.anaesthetist.browser.post(`${url}/addenda`, { text: "Shivering in recovery, treated with warm blankets" }, key());
    expect(addendum.status).toBe(201);
    expect(addendum.body.case.anaesthesiaRecord.addenda).toEqual([expect.objectContaining({ text: "Shivering in recovery, treated with warm blankets", writtenBy: { staffId: w.anaesthetist.staffId, fullName: expect.any(String) } })]);
    expect(addendum.body.case.anaesthesiaRecord.drugsAndDoses).toBe(signedCase.anaesthesiaRecord.drugsAndDoses);
  });

  it("needs the type, the ASA class and the drugs to sign; an addendum only after signing", async () => {
    const { c } = await newCase();
    const url = `${OTAPI}/cases/${c.id}/anaesthesia-record`;
    const early = await w.anaesthetist.browser.post(`${url}/addenda`, { text: "Too early for an addendum" }, key());
    expect(early.status).toBe(404); // no record yet
    const draft = await ok(await w.anaesthetist.browser.put(url, anaesthesiaBody(c, { drugsAndDoses: null })));
    const noDrugs = await w.anaesthetist.browser.post(`${url}/sign`, { version: draft.anaesthesiaRecord.version });
    expect(noDrugs.status).toBe(422);
    expect(noDrugs.body.errors).toEqual([expect.objectContaining({ field: "drugsAndDoses" })]);
    expect((await w.anaesthetist.browser.post(`${url}/addenda`, { text: "Too early for an addendum" }, key())).status).toBe(409);
  });

  it("is written by an anaesthetist; the surgeon only records LOCAL anaesthesia; no one else", async () => {
    const { c } = await newCase();
    const url = `${OTAPI}/cases/${c.id}/anaesthesia-record`;
    expect((await w.doctor.browser.put(url, anaesthesiaBody(c))).status).toBe(404); // SPINAL: not the surgeon's
    const local = await ok(await w.doctor.browser.put(url, anaesthesiaBody(c, { anaesthesiaType: "LOCAL", drugsAndDoses: "Lignocaine 2% 10 ml infiltration" })));
    expect(local.anaesthesiaRecord.anaesthesiaType).toBe("LOCAL");
    for (const who of [w.otNurse, w.nurseA, w.stranger, w.otNurse2]) expect([403, 404]).toContain((await who.browser.put(url, anaesthesiaBody(local, { anaesthesiaType: "LOCAL" }))).status);
    expect((await w.stranger.browser.put(url, anaesthesiaBody(local, { anaesthesiaType: "LOCAL" }))).status).toBe(404);
    const toGeneral = await w.doctor.browser.put(url, anaesthesiaBody(local, { anaesthesiaType: "GENERAL" }));
    expect(toGeneral.status).toBe(404); // a surgeon cannot turn it into a general anaesthetic
    expect((await w.anaesthetist.browser.put(url, anaesthesiaBody(local, { anaesthesiaType: "GENERAL" }))).status).toBe(200);
  });
});

describe("the operation note (O5.4)", () => {
  it("is a draft by a doctor of the department, then signed and frozen, with addenda (also after the case closed)", async () => {
    const { c } = await newCase();
    const url = `${OTAPI}/cases/${c.id}/operation-note`;
    const draft = await ok(await w.doctor.browser.put(url, noteBody(c, w, { steps: null })));
    expect(draft.operationNote).toMatchObject({ version: 0, status: "DRAFT", side: "LEFT", procedure: { serviceId: w.procedure.id }, implants: [], savedBy: { staffId: w.doctor.staffId } });
    const cant = await w.doctor.browser.post(`${url}/sign`, { version: draft.operationNote.version });
    expect(cant.status).toBe(422);
    expect(cant.body.errors).toEqual([expect.objectContaining({ field: "steps" })]);
    const second = await ok(await w.resident.browser.put(url, noteBody(draft, w))); // any doctor of the department
    expect(second.operationNote.version).toBe(1);
    expect((await w.doctor.browser.put(url, noteBody(draft, w))).body.code).toBe("note_version_stale");
    const signedCase = await ok(await w.doctor.browser.post(`${url}/sign`, { version: second.operationNote.version }));
    expect(signedCase.operationNote).toMatchObject({ status: "SIGNED", signedBy: { staffId: w.doctor.staffId } });
    expect((await w.doctor.browser.put(url, noteBody(signedCase, w, { findings: "Changed after signing" }))).body.code).toBe("record_signed");
    const add = await w.resident.browser.post(`${url}/addenda`, { text: "Histology of the bone sample is awaited" }, key());
    expect(add.status).toBe(201);
    expect(add.body.case.operationNote.addenda).toEqual([expect.objectContaining({ text: "Histology of the bone sample is awaited" })]);
    expect((await w.doctor.browser.post(`${url}/addenda`, { text: "x" }, key())).status).toBe(422);
  });

  it("is for the doctors of the admission's department only (a guessed case id is a 404 for everyone else)", async () => {
    const { c } = await newCase();
    const url = `${OTAPI}/cases/${c.id}/operation-note`;
    for (const who of [w.stranger, w.anaesthetist, w.otNurse, w.nurseA]) expect([403, 404], who.user?.username ?? "").toContain((await who.browser.put(url, noteBody(c, w))).status);
    expect((await w.stranger.browser.put(url, noteBody(c, w))).status).toBe(404);
    expect((await w.doctor.browser.put(`${OTAPI}/cases/${randomUUID()}/operation-note`, noteBody(c, w))).status).toBe(404);
    const missing = await w.doctor.browser.put(url, noteBody(c, w, { procedureServiceId: w.tests.cbc.id }));
    expect(missing.status).toBe(422); // a laboratory test is not a procedure
    expect((await ownerExec("SELECT count(*)::int AS n FROM ot_operation_note WHERE case_id = $1::uuid", [c.id])).rows[0].n).toBe(0);
  });
});

describe("closing the case and its charges (O8)", () => {
  it("is refused while anything is missing, and says what (no charge is posted)", async () => {
    const { c } = await newCase();
    const res = await close(w.otNurse, c);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("case_cannot_close");
    expect(res.body.missing.map((m) => m.code)).toEqual(["SIGN_IN_MISSING", "TIME_OUT_MISSING", "SIGN_OUT_MISSING", "OPERATION_NOTE_UNSIGNED", "ANAESTHESIA_RECORD_UNSIGNED", "INCISION_TIME_MISSING", "CLOSURE_TIME_MISSING", "OUT_OT_TIME_MISSING"]);
    expect(res.body.missing.every((m) => typeof m.text === "string")).toBe(true);
    expect((await chargesOfCase(c.id))).toEqual({ charges: [], exceptions: [] });
    expect((await fresh(c)).status).toBe("IN_PROGRESS");
  });

  it("with a checklist phase, a signature or a time missing it is still refused (one thing at a time)", async () => {
    const { c } = await newCase();
    let cur = await ok(await putTimes(w.otNurse, c, { inOtAt: new Date(Date.now() - 50 * MIN).toISOString() }));
    for (const phase of ["SIGN_IN", "TIME_OUT"]) cur = await ok(await completePhase(w.otNurse, c.id, phase));
    cur = await ok(await putTimes(w.otNurse, cur, { incisionAt: new Date().toISOString(), closureAt: new Date().toISOString() }));
    const first = await close(w.otNurse, cur);
    expect(first.body.missing.map((m) => m.code)).toEqual(["SIGN_OUT_MISSING", "OPERATION_NOTE_UNSIGNED", "ANAESTHESIA_RECORD_UNSIGNED", "OUT_OT_TIME_MISSING"]);
  });

  it("posts the procedure, the anaesthesia and the OT time charges once each, priced by the server, and closes the booking", async () => {
    const { a, b, c } = await newCase();
    const done = await readyToClose(ctx, w, c);
    expect(done.status).toBe("IN_PROGRESS");
    expect(done.closeMissing).toEqual([]);
    const res = await close(w.otNurse, done);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.case).toMatchObject({ status: "CLOSED", closedBy: { staffId: expect.any(String) }, booking: { status: "CLOSED" }, youCan: { setTimes: false, close: false, recordItems: false } });
    const { charges, exceptions } = await chargesOfCase(c.id);
    expect(exceptions).toEqual([]);
    const spinal = (await ownerExec("SELECT id::text AS id FROM billable_service WHERE code = $1", [ANAESTHESIA_SERVICE_CODES.SPINAL])).rows[0].id;
    const time = (await ownerExec("SELECT id::text AS id FROM billable_service WHERE code = $1", [OT_TIME_SERVICE_CODE])).rows[0].id;
    const bySource = Object.fromEntries(charges.map((r) => [r.source, r]));
    expect(Object.keys(bySource).sort()).toEqual(["OT_ANAESTHESIA", "OT_PROCEDURE", "OT_TIME"]);
    expect(bySource.OT_PROCEDURE).toMatchObject({ service: w.procedure.id, quantity: null, amount: String(PRICES.procedure), entry: "CHARGE" });
    expect(bySource.OT_ANAESTHESIA).toMatchObject({ service: spinal, quantity: null, amount: String(PRICES.anaesthesia) });
    expect(bySource.OT_TIME).toMatchObject({ service: time, quantity: 3, amount: String(3 * PRICES.time) }); // 90 minutes: 3 started blocks
    expect(await bookingOf(b.id)).toMatchObject({ status: "CLOSED" });
    // on the admission's account (the encounter), none of it on a clinical screen
    const enc = (await ownerExec("SELECT count(*)::int AS n FROM charge c JOIN admission a ON a.encounter_id = c.encounter_id WHERE a.id = $1::uuid AND c.source_id = $2::uuid", [a.id, c.id])).rows[0].n;
    expect(enc).toBe(3);
    expect(JSON.stringify(res.body)).not.toMatch(/amount|price/i);
  });

  it("closes a second time with nothing posted twice: refused as closed, and the same key replays the same answer", async () => {
    const { c } = await newCase();
    const done = await readyToClose(ctx, w, c);
    const headers = key();
    const first = await close(w.otNurse, done, headers);
    expect(first.status).toBe(200);
    const replay = await close(w.otNurse, done, headers);
    expect(replay.status).toBe(200);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    const again = await close(w.otNurse, done);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("case_not_in_progress");
    expect((await chargesOfCase(c.id)).charges).toHaveLength(3);
  });

  it("two closes at once post one set of charges", async () => {
    const { c } = await newCase();
    const done = await readyToClose(ctx, w, c);
    const results = await Promise.all([close(w.otNurse, done), close(w.otNurse, done), close(w.otNurse, done)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) expect(r.body.code).toBe("case_not_in_progress");
    const { charges, exceptions } = await chargesOfCase(c.id);
    expect(charges).toHaveLength(3);
    expect(exceptions).toEqual([]);
  });

  it("charges the OT time per started 30 minutes: 30:00 is one block, 30:01 two, in equal to out one", async () => {
    const cases = [
      { gap: 30 * MIN, blocks: 1 },
      { gap: 30 * MIN + 1000, blocks: 2 },
      { gap: 0, blocks: 1 },
    ];
    for (const { gap, blocks } of cases) {
      const { c } = await newCase();
      const done = await readyToClose(ctx, w, c, { span: gap });
      expect((await close(w.otNurse, done)).status).toBe(200);
      const time = (await chargesOfCase(c.id)).charges.find((r) => r.source === "OT_TIME");
      expect(time, `gap ${gap}`).toMatchObject({ quantity: blocks, amount: String(blocks * PRICES.time) });
    }
  });

  it("charges the anaesthesia of the type recorded (epidural as spinal), and a doctor-priced procedure at the surgeon's price", async () => {
    sync(ctx);
    const dp = await createService(ctx.prisma, { category: "PROCEDURE", code: `OT-PROC-${w.tag}DP`, name: `Doctor priced operation ${w.tag}`, doctorPricing: true });
    await approvedTariffs(ctx, [{ priceListCode: w.o.panel.code, serviceCode: dp.code, amountPaise: 5_500_000, doctorEmployeeNo: w.doctor.employeeNo }]);
    const { c } = await newCase({ over: { procedureServiceId: dp.id } });
    const done = await readyToClose(ctx, w, c, { anaesthesiaType: "EPIDURAL" });
    expect((await close(w.otNurse, done)).status).toBe(200);
    const { charges } = await chargesOfCase(c.id);
    const spinal = (await ownerExec("SELECT id::text AS id FROM billable_service WHERE code = 'OT-ANAES-SPINAL'")).rows[0].id;
    expect(charges.find((r) => r.source === "OT_ANAESTHESIA")).toMatchObject({ service: spinal });
    expect(charges.find((r) => r.source === "OT_PROCEDURE")).toMatchObject({ service: dp.id, doctor: w.doctor.staffId, amount: "5500000" });
  });

  it("a missing tariff becomes a charge exception for that source and never blocks the close (the quantity is kept on the OT time)", async () => {
    sync(ctx);
    const a = (await wardPatient(ctx, wBare)).admission; // a panel with no price at all
    const b = await confirmedBooking(wBare, a, await near(wBare));
    const c = await ok(await checkIn(w.otNurse, b.id, a.patient.uhid), 201);
    const done = await readyToClose(ctx, w, c);
    const res = await close(w.otNurse, done);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.case.status).toBe("CLOSED");
    const { charges, exceptions } = await chargesOfCase(c.id);
    expect(charges).toEqual([]);
    expect(exceptions.map((x) => x.source).sort()).toEqual(["OT_ANAESTHESIA", "OT_PROCEDURE", "OT_TIME"]);
    expect(exceptions.find((x) => x.source === "OT_TIME")).toMatchObject({ quantity: 3, reason: "NOT_IN_LIST" });
    expect(exceptions.find((x) => x.source === "OT_PROCEDURE").quantity).toBeNull();
  });

  it("a cash admission closes too (the patient is in the ward: no counter rule applies)", async () => {
    sync(ctx);
    const a = (await cashWardPatient(ctx, w)).admission;
    const b = await confirmedBooking(w, a, await near(w));
    const c = await ok(await checkIn(w.otNurse, b.id, a.patient.uhid), 201);
    const done = await readyToClose(ctx, w, c);
    expect((await close(w.otNurse, done)).status).toBe(200);
    const { charges, exceptions } = await chargesOfCase(c.id);
    expect(charges.length + exceptions.length).toBe(3);
  });

  it("is for the OT nurse of the unit (a replay of the key or a guessed id changes nothing), and a stale version is refused", async () => {
    const { c } = await newCase();
    const done = await readyToClose(ctx, w, c);
    for (const who of [w.otNurse2, w.doctor, w.anaesthetist, w.nurseA]) expect([403, 404]).toContain((await close(who, done)).status);
    expect((await close(w.otNurse, { id: randomUUID(), version: 0 })).status).toBe(404);
    const stale = await close(w.otNurse, { ...done, version: done.version - 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("conflict");
    expect((await chargesOfCase(c.id)).charges).toEqual([]);
    expect((await close(w.otNurse, done)).status).toBe(200);
  });

  it("freezes the case: no times, checklist or record changes, but addenda still", async () => {
    const { c } = await newCase();
    const done = await readyToClose(ctx, w, c);
    const closed = await ok(await close(w.otNurse, done));
    const t = await putTimes(w.otNurse, closed, { closureAt: new Date().toISOString() });
    expect(t.status).toBe(409);
    expect(t.body.code).toBe("case_not_in_progress");
    expect((await completePhase(w.otNurse, c.id, "SIGN_OUT")).body.code).toBe("case_not_in_progress");
    expect((await w.doctor.browser.put(`${OTAPI}/cases/${c.id}/operation-note`, noteBody(closed, w))).body.code).toBe("record_signed");
    expect((await w.anaesthetist.browser.post(`${OTAPI}/cases/${c.id}/anaesthesia-record/addenda`, { text: "A late observation after the case closed" }, key())).status).toBe(201);
    expect((await w.doctor.browser.post(`${OTAPI}/cases/${c.id}/operation-note/addenda`, { text: "A late finding after the case closed" }, key())).status).toBe(201);
  });
});

describe("reading the case, the day list and the chart tab", () => {
  it("opening a case writes an ACCESS row once per user and fifteen minutes, and a guessed id is a 404", async () => {
    const { c } = await newCase();
    const count = async (userId) => (await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'ot_case' AND row_id = $1 AND action = 'ACCESS' AND user_id = $2::uuid", [c.id, userId])).rows[0].n;
    expect(await count(w.anaesthetist.user.id)).toBe(0);
    expect((await getCase(w.anaesthetist, c.id)).status).toBe(200);
    expect((await getCase(w.anaesthetist, c.id)).status).toBe(200);
    expect(await count(w.anaesthetist.user.id)).toBe(1);
    expect((await getCase(w.doctor, c.id)).body.case.booking.surgeon.staffId).toBe(w.doctor.staffId);
    expect(await count(w.doctor.user?.id ?? w.doctor.userId)).toBe(1);
    for (const who of [w.otNurse2, w.stranger, w.nurseA, w.o.cashier]) expect([403, 404], who.user?.username ?? "").toContain((await getCase(who, c.id)).status);
    expect((await getCase(w.anaesthetist, randomUUID())).status).toBe(404);
    expect((await getCase(w.otNurse, "not-a-uuid")).status).toBe(422);
  });

  it("the nurse's day lists her unit's confirmed, running and closed bookings with the checklist state; the schedule shows the case id", async () => {
    const { b, c } = await newCase();
    await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
    const date = hospitalDate(new Date(b.startAt)); // the hospital date (IST), not the UTC date
    const day = await w.otNurse.browser.get(`${OTAPI}/day?date=${date}`);
    expect(day.status).toBe(200);
    const row = day.body.rows.find((r) => r.bookingId === b.id);
    expect(row).toMatchObject({ caseId: c.id, status: "IN_PROGRESS", canCheckIn: false, checklist: { completed: ["SIGN_IN"], next: "TIME_OUT" }, patient: { uhid: expect.any(String) } });
    expect((await w.otNurse2.browser.get(`${OTAPI}/day?date=${date}`)).body.rows.find((r) => r.bookingId === b.id)).toBeUndefined();
    expect((await w.doctor.browser.get(`${OTAPI}/day?date=${date}`)).status).toBe(403);
    expect((await w.otNurse.browser.get(`${OTAPI}/day?date=nope`)).status).toBe(422);
    const sched = await w.anaesthetist.browser.get(`${OTAPI}/schedule?date=${date}`);
    const shown = sched.body.theatres.flatMap((t) => t.bookings).find((x) => x.id === b.id);
    expect(shown).toMatchObject({ caseId: c.id, status: "IN_PROGRESS" });
    expect((await getBooking(w.doctor, b.id)).body.booking).toMatchObject({ caseId: c.id, status: "IN_PROGRESS" });
  });

  it("the chart's OT tab shows the case and, once signed, the operation note", async () => {
    const { a, c } = await newCase();
    const before = await w.doctor.browser.get(`${OTAPI}/admissions/${a.id}/ot`);
    expect(before.body.bookings[0].case).toMatchObject({ id: c.id, status: "IN_PROGRESS", operationNoteSigned: false, operationNote: null, implants: [] });
    const done = await readyToClose(ctx, w, c);
    const after = (await w.doctor.browser.get(`${OTAPI}/admissions/${a.id}/ot`)).body.bookings[0].case;
    expect(after).toMatchObject({ operationNoteSigned: true, operationNote: { status: "SIGNED", side: "LEFT" } });
    expect(done.operationNote.status).toBe("SIGNED");
    expect((await w.stranger.browser.get(`${OTAPI}/admissions/${a.id}/ot`)).status).toBe(404);
  });
});
