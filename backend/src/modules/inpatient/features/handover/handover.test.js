// Nursing handover (slice 21, H3 to H5): notes per patient in a draft, handing over (early, incomplete, frozen facts), accepting (never the
// writer, one accepter when two race), addenda and their 48-hour window, closing, flags at the +30 minute edge, the oversight list, scope by
// guessed ids, ACCESS rows and idempotent replay. The app's clock only moves forward from real time (a session cannot be older than its token):
// each test works on its own shift, counted from the shift after the one running now.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addendumClosesAt, acceptOpensAt, submitOpensAt } from "@his/shared/handover-rules";
import { addDays } from "@his/shared/dates";
import { nextShift, shiftBounds, shiftKeyOf } from "@his/shared/shifts";
import { createTestContext, createUnit, loginAs, ownerClient, ownerExec, resetRateLimits } from "#test/helpers.js";
import { ensureBeds } from "#modules/inpatient/index.js";
import { inWard } from "#test/inpatient-fixtures.js";
import { IP, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";
import { countsAsMissed } from "./handover.service.js";

let ctx;
let w;
let nurse2; // a second, third and fourth nurse of ward A
let nurse3;
let nurse4;
let superintendent;
let kitchen;
let p1;
let p2;
let p3; // alone in ward B
let wardC; // an empty ward
let nurseC;
let beds; // bed code by admission id

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await careWorld(ctx);
  ctx.clock.set(new Date());
  nurse2 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
  nurse3 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
  nurse4 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
  superintendent = await loginAs(ctx, { roles: ["nursing_superintendent"] });
  kitchen = await loginAs(ctx, { roles: ["kitchen"] });
  p1 = (await wardPatient(ctx, w)).admission;
  p2 = (await wardPatient(ctx, w)).admission;
  p3 = (await inWard(ctx, w, w.bedsB.general[0], w.nurseB)).admission;
  wardC = await createUnit(ctx.prisma, { kind: "WARD" });
  await ensureBeds(ctx.prisma, [{ unitId: wardC.id, bedClass: "GENERAL", codes: [`C-${randomUUID().slice(0, 5).toUpperCase()}`] }]);
  nurseC = await loginAs(ctx, { roles: ["ward_nurse"], unitId: wardC.id });
  beds = new Map((await ownerExec("SELECT a.id::text AS id, b.code FROM admission a JOIN bed_stay s ON s.admission_id = a.id AND s.ended_at IS NULL JOIN bed b ON b.id = s.bed_id WHERE a.id = ANY($1::uuid[])", [[p1.id, p2.id]])).rows.map((r) => [r.id, r.code]));
}, 300_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const REAL = () => shiftKeyOf(new Date());
/** The nth shift after the one running in real time ("n" = 1 is the next shift). */
function shift(n) {
  let b = shiftBounds(REAL());
  for (let i = 0; i < n; i += 1) b = nextShift(b);
  return b;
}
const at = (iso, minutes = 0) => ctx.clock.set(new Date(Date.parse(iso) + minutes * 60_000));
const MIN = 60_000;
const U = () => `${IP}/wards/${w.wardA.id}/handover`;
const note = (b, version = 0, over = {}) => ({ shiftDate: b.date, shift: b.shift, version, situation: "Stable, comfortable", background: null, assessment: null, recommendation: null, ...over });
const put = (who, b, admission, body) => who.browser.put(`${U()}/notes/${admission.id}`, body ?? note(b));
const submit = (who, b, version) => who.browser.post(`${U()}/submit`, { shiftDate: b.date, shift: b.shift, version }, key());
const accept = (who, id, version, comment = null) => who.browser.post(`${IP}/handovers/${id}/accept`, { version, comment });
const page = (who) => who.browser.get(U());
/** Ends the open bed stay of an admission as the database owner with the bed and admission consistency checks off (the admission stays IN_WARD with no bed): a patient who left the unit. */
async function endStayAsOwner(admissionId) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    for (const t of ["bed_stay_guard", "admission_consistent", "bed_consistent"]) await c.query(`ALTER TABLE bed_stay DISABLE TRIGGER ${t}`);
    await c.query("UPDATE bed_stay SET ended_at = now() WHERE admission_id = $1::uuid AND ended_at IS NULL", [admissionId]);
    for (const t of ["bed_stay_guard", "admission_consistent", "bed_consistent"]) await c.query(`ALTER TABLE bed_stay ENABLE TRIGGER ${t}`);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}
const rowsOf = async (table, where, params) => (await ownerExec(`SELECT * FROM ${table} WHERE ${where}`, params)).rows;

/** Writes both patients' notes for shift `b` (as `who`), then hands over at the opening minute; returns the submitted handover. */
async function handedOver(b, { writer = w.nurseA, minutesBeforeEnd = 60 } = {}) {
  at(b.start, 30);
  await put(writer, b, p1);
  const second = await put(writer, b, p2);
  expect(second.status).toBe(200);
  at(b.end, -minutesBeforeEnd);
  const res = await submit(writer, b, second.body.handover.version);
  if (res.status !== 200) throw new Error(`submit -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.handover;
}

describe("the unit page and saving notes (H3.1, H5)", () => {
  it("lists every patient in a bed with the facts, and a nurse of another ward, a doctor, the desk and the kitchen cannot open it", async () => {
    const b = shift(1);
    at(b.start, 10);
    const res = await page(w.nurseA);
    expect(res.status).toBe(200);
    expect(res.body.currentShift).toMatchObject({ date: b.date, shift: b.shift });
    expect(res.body.current).toBeNull();
    expect(res.body.patients.map((p) => p.admissionId).sort()).toEqual([p1.id, p2.id].sort());
    expect(res.body.patients[0]).toMatchObject({ ews: { score: null, band: null }, missedDoses: 0, diet: { words: "No diet order" }, note: null });
    expect(res.body.patients.map((p) => p.bed.code)).toEqual([...res.body.patients.map((p) => p.bed.code)].sort());
    expect(res.body.youCan).toMatchObject({ write: true, submit: false, close: false });
    expect((await page(w.nurseB)).status).toBe(404);
    expect((await page(w.doctor)).status).toBe(403);
    expect((await page(w.desk)).status).toBe(403);
    expect((await page(kitchen)).status).toBe(403);
    expect((await page(w.o.cashier)).status).toBe(403);
    const oversee = await page(superintendent);
    expect(oversee.status).toBe(200);
    expect(oversee.body.youCan).toMatchObject({ write: false, close: true });
    expect((await w.ms.browser.get(U())).status).toBe(200);
  });

  it("creates the draft on the first save, moves the last author and refuses a stale version", async () => {
    const b = shift(2);
    at(b.start, 10);
    const first = await put(w.nurseA, b, p1, note(b, 0, { situation: "Fever settling", background: "Day 2 of antibiotics" }));
    expect(first.status).toBe(200);
    expect(first.body.handover).toMatchObject({ status: "DRAFT", version: 0, counts: { written: 1, patientsInBeds: 2 } });
    expect(first.body.note).toMatchObject({ version: 1, situation: "Fever settling", background: "Day 2 of antibiotics", facts: null });
    const ok = await put(nurse2, b, p1, note(b, first.body.note.version, { situation: "Fever settling, paracetamol given" }));
    expect(ok.status).toBe(200);
    expect(ok.body.note).toMatchObject({ version: 2, situation: "Fever settling, paracetamol given" });
    expect(ok.body.note.writtenBy.staffId).not.toBe(first.body.note.writtenBy.staffId);
    const stale = await put(w.nurseA, b, p1, note(b, 0)); // nurse A still holds version 0
    expect([stale.status, stale.body.code]).toEqual([409, "note_version_stale"]);
    const fresh = await put(w.nurseA, b, p2, note(b, 3)); // a new note is saved at version 0 only
    expect([fresh.status, fresh.body.code]).toEqual([409, "note_version_stale"]);
    expect(await page(w.nurseA).then((r) => r.body.current.counts)).toMatchObject({ written: 1 });
    const [row] = await rowsOf("ip_handover_note", "admission_id = $1", [p1.id]);
    expect(row.author_staff_ids).toHaveLength(2);
  });

  it("refuses a note for a patient of another ward, an unknown admission, a bad body, a shift that is neither current nor previous, and another nurse's ward", async () => {
    const b = shift(3);
    at(b.start, 10);
    expect((await put(w.nurseB, b, p1)).status).toBe(404);
    expect((await w.nurseA.browser.put(`${IP}/wards/${w.wardB.id}/handover/notes/${p1.id}`, note(b))).status).toBe(404);
    expect((await w.nurseA.browser.put(`${U()}/notes/${randomUUID()}`, note(b))).status).toBe(404);
    expect((await put(w.nurseA, b, p1, { ...note(b), situation: "" })).status).toBe(422);
    expect((await put(w.nurseA, b, p1, { ...note(b), score: 3 })).status).toBe(422); // a frozen fact is never typed in
    expect((await put(w.nurseA, b, p1, note(b, 0, { situation: "x".repeat(501) }))).status).toBe(422);
    const far = shift(8);
    const old = await put(w.nurseA, far, p1, note(far));
    expect([old.status, old.body.code]).toEqual([409, "handover_not_editable"]);
    expect((await put(w.doctor, b, p1)).status).toBe(403);
    expect((await put(superintendent, b, p1)).status).toBe(403); // oversees, does not write
    expect((await put(kitchen, b, p1)).status).toBe(403);
  });

  it("lets a nurse write the previous shift's handover late while it is a draft", async () => {
    const b = shift(4);
    const previous = shiftBounds(shiftKeyOf(new Date(Date.parse(b.start) - MIN)));
    at(b.start, 20);
    const late = await put(w.nurseA, previous, p1, note(previous));
    expect(late.status).toBe(200);
    expect(late.body.handover).toMatchObject({ date: previous.date, shift: previous.shift, status: "DRAFT" });
    expect((await page(w.nurseA)).body.youCan.writePrevious).toBe(true);
  });
});

describe("handing over (H3.2)", () => {
  it("is refused before the window opens, with the minute it opens", async () => {
    const b = shift(5);
    at(b.start, 30);
    await put(w.nurseA, b, p1);
    await put(w.nurseA, b, p2);
    at(submitOpensAt(b), -1);
    const early = await submit(w.nurseA, b, 1);
    expect([early.status, early.body.code]).toEqual([409, "handover_too_early"]);
    expect(early.body.opensAt).toBe(submitOpensAt(b));
  });

  it("lists the beds without a note, then hands over at the opening minute and freezes the facts and the notes", async () => {
    const b = shift(6);
    at(b.start, 30);
    const one = await put(w.nurseA, b, p1);
    at(b.end, -60);
    const incomplete = await submit(w.nurseA, b, one.body.handover.version);
    expect([incomplete.status, incomplete.body.code]).toEqual([409, "handover_incomplete"]);
    expect(incomplete.body.beds).toEqual([{ admissionId: p2.id, bedCode: beds.get(p2.id) }]);
    const two = await put(w.nurseA, b, p2);
    const done = await submit(w.nurseA, b, two.body.handover.version);
    expect(done.status).toBe(200);
    expect(done.body.handover).toMatchObject({ status: "SUBMITTED", version: two.body.handover.version + 1 });
    expect(done.body.handover.submittedBy.staffId).toBeTruthy();
    for (const n of done.body.handover.notes) expect(n.facts).toEqual({ ewsScore: null, ewsBand: null, missedDoses: 0, dietSummary: "No diet order", inWardAtSubmit: true });
    // the notes are frozen in the API
    const frozen = await put(w.nurseA, b, p1, note(b, 0, { situation: "changed" }));
    expect([frozen.status, frozen.body.code]).toEqual([409, "handover_not_editable"]);
    // a second submit finds it handed over already
    const twice = await submit(w.nurseA, b, done.body.handover.version);
    expect([twice.status, twice.body.code]).toEqual([409, "handover_already_closed"]);
  });

  it("replays the same Idempotency-Key without a second submission, and a wrong version is a conflict", async () => {
    const b = shift(7);
    at(b.start, 30);
    await put(w.nurseA, b, p1);
    const two = await put(w.nurseA, b, p2);
    at(b.end, -60);
    expect((await submit(w.nurseA, b, 99)).status).toBe(409);
    const k = key();
    const body = { shiftDate: b.date, shift: b.shift, version: two.body.handover.version };
    const first = await w.nurseA.browser.post(`${U()}/submit`, body, k);
    const again = await w.nurseA.browser.post(`${U()}/submit`, body, k);
    expect([first.status, again.status]).toEqual([200, 200]);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.handover.id).toBe(first.body.handover.id);
  });

  it("a unit with no patients hands over an empty handover", async () => {
    const b = shift(8);
    at(b.end, -60);
    const res = await nurseC.browser.post(`${IP}/wards/${wardC.id}/handover/submit`, { shiftDate: b.date, shift: b.shift, version: null }, key());
    expect(res.status).toBe(200);
    expect(res.body.handover).toMatchObject({ status: "SUBMITTED", notes: [] });
  });

  it("keeps a note of a patient who left the unit, flagged not in the ward at submission", async () => {
    const left = p3;
    const b = shift(9);
    at(b.start, 30);
    const n3 = await w.nurseB.browser.put(`${IP}/wards/${w.wardB.id}/handover/notes/${left.id}`, note(b));
    expect(n3.status).toBe(200);
    // the patient leaves the unit's beds (the open stay ends: the database owner stands in for a transfer out)
    await endStayAsOwner(left.id);
    at(b.end, -60);
    const res = await w.nurseB.browser.post(`${IP}/wards/${w.wardB.id}/handover/submit`, { shiftDate: b.date, shift: b.shift, version: n3.body.handover.version }, key());
    expect(res.status).toBe(200);
    const mine = res.body.handover.notes.find((n) => n.admissionId === left.id);
    expect(mine.facts.inWardAtSubmit).toBe(false);
    expect(mine.bed).toBeNull();
  });
});

describe("accepting (H3.4)", () => {
  it("refuses the nurse who handed over and one who wrote a note, accepts another nurse from 30 minutes before the end, and then no one else", async () => {
    const b = shift(10);
    at(b.start, 30);
    await put(w.nurseA, b, p1);
    const two = await put(nurse2, b, p2); // nurse2 writes a note; nurse3 submits
    at(b.end, -60);
    const submitted = (await submit(nurse3, b, two.body.handover.version)).body.handover;
    expect(submitted.status).toBe("SUBMITTED");
    at(acceptOpensAt(b), 0);
    for (const who of [nurse3, w.nurseA, nurse2]) {
      const res = await accept(who, submitted.id, submitted.version);
      expect([res.status, res.body.code], who.user.username).toEqual([409, "same_nurse"]);
    }
    const p = await page(nurse2);
    expect(p.body.youCan).toMatchObject({ accept: false, acceptRefusal: "NOTE_AUTHOR" });
    expect((await page(nurse3)).body.youCan.acceptRefusal).toBe("SUBMITTER");
    const early = shiftBounds(b);
    at(early.end, -31);
    const tooEarly = await accept(nurse4, submitted.id, submitted.version);
    expect([tooEarly.status, tooEarly.body.code]).toEqual([409, "handover_too_early"]);
    at(early.end, -30);
    expect((await accept(w.nurseB, submitted.id, submitted.version)).status).toBe(404); // a nurse of another ward
    expect((await accept(w.doctor, submitted.id, submitted.version)).status).toBe(403);
    expect((await accept(superintendent, submitted.id, submitted.version)).status).toBe(403);
    const ok = await accept(nurse4, submitted.id, submitted.version, "Seen and understood");
    expect(ok.status).toBe(200);
    expect(ok.body.handover).toMatchObject({ status: "ACCEPTED", acceptComment: "Seen and understood" });
    expect(ok.body.handover.acceptedBy.staffId).not.toBe(ok.body.handover.submittedBy.staffId);
    const second = await accept(w.nurseA, submitted.id, submitted.version);
    expect(second.status).toBe(409);
  });

  it("gives exactly one accept when two nurses race", async () => {
    const b = shift(11);
    const h = await handedOver(b);
    at(b.end, -30);
    const results = await Promise.all([accept(nurse2, h.id, h.version), accept(nurse4, h.id, h.version), accept(nurse2, h.id, h.version)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 200)) expect([r.status, r.body.code]).toEqual([409, "handover_already_closed"]);
    expect((await rowsOf("ip_handover", "id = $1", [h.id]))[0].status).toBe("ACCEPTED");
  });

  it("refuses a handover that is still a draft", async () => {
    const b = shift(12);
    at(b.end, -30);
    const draft = await put(w.nurseA, b, p1, note(b));
    const res = await accept(nurse4, draft.body.handover.id, draft.body.handover.version);
    expect([res.status, res.body.code]).toEqual([409, "handover_not_submitted"]);
  });
});

describe("addenda (H3.3)", () => {
  it("are added by a nurse of the unit and the nursing superintendent until 48 hours after the shift, append-only", async () => {
    const b = shift(13);
    const h = await handedOver(b);
    const noteId = h.notes[0].id;
    const add = (who, text = "BP rechecked: 120/80", k = key()) => who.browser.post(`${IP}/handover-notes/${noteId}/addenda`, { text }, k);
    at(b.end, 5);
    const a1 = await add(nurse4);
    expect(a1.status).toBe(201);
    expect(a1.body.addendum).toMatchObject({ text: "BP rechecked: 120/80" });
    expect(a1.body.note.addenda).toHaveLength(1);
    expect((await add(superintendent, "Seen by nursing superintendent")).status).toBe(201);
    expect((await add(w.nurseB)).status).toBe(404);
    expect((await add(w.doctor)).status).toBe(403);
    expect((await add(kitchen)).status).toBe(403);
    const k = key();
    const first = await add(w.nurseA, "Replay me", k);
    const replay = await add(w.nurseA, "Replay me", k);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.addendum.id).toBe(first.body.addendum.id);
    at(addendumClosesAt(b), 0); // inclusive at the 48 hour mark
    expect((await add(nurse4, "At the edge")).status).toBe(201);
    at(addendumClosesAt(b), 1000);
    const late = await add(nurse4, "Too late");
    expect([late.status, late.body.code]).toEqual([409, "addendum_window_passed"]);
    expect((await rowsOf("ip_handover_addendum", "note_id = $1", [noteId])).length).toBe(4);
  });

  it("is refused while the handover is a draft", async () => {
    const b = shift(14);
    at(b.start, 10);
    const draft = await put(w.nurseA, b, p1, note(b));
    const res = await w.nurseA.browser.post(`${IP}/handover-notes/${draft.body.note.id}/addenda`, { text: "Not yet" }, key());
    expect([res.status, res.body.code]).toEqual([409, "handover_not_editable"]);
  });
});

describe("closing (H3.5)", () => {
  it("lets the nursing superintendent close a submitted handover that was not accepted, and nobody else", async () => {
    const b = shift(15);
    const h = await handedOver(b);
    at(b.end, 31);
    const close = (who, over = {}) => who.browser.post(`${U()}/close`, { shiftDate: b.date, shift: b.shift, version: h.version, reason: "Same nurse continued on a double shift", ...over }, key());
    expect((await close(w.nurseA)).status).toBe(403);
    expect((await close(w.doctor)).status).toBe(403);
    expect((await close(superintendent, { reason: "ab" })).status).toBe(422);
    const done = await close(superintendent);
    expect(done.status).toBe(200);
    expect(done.body.handover).toMatchObject({ status: "CLOSED", closeReason: "Same nurse continued on a double shift", flag: null });
    expect(done.body.handover.closedBy.staffId).toBeTruthy();
    const again = await close(superintendent);
    expect([again.status, again.body.code]).toEqual([409, "handover_already_closed"]);
    expect((await accept(nurse4, h.id, h.version)).body.code).toBe("handover_already_closed");
  });

  it("creates the row CLOSED for a shift with no handover, only once the shift has ended, and never an accepted one", async () => {
    const b = shift(16);
    const body = { shiftDate: b.date, shift: b.shift, version: null, reason: "No nurse was on duty: staff shortage" };
    at(b.end, -1);
    const early = await superintendent.browser.post(`${U()}/close`, body, key());
    expect([early.status, early.body.code]).toEqual([409, "handover_too_early"]);
    at(b.end, 0);
    const ok = await superintendent.browser.post(`${U()}/close`, body, key());
    expect(ok.status).toBe(200);
    expect(ok.body.handover).toMatchObject({ status: "CLOSED", notes: [] });
    const accepted = shift(17);
    const h = await handedOver(accepted);
    at(accepted.end, -30);
    expect((await accept(nurse4, h.id, h.version)).status).toBe(200);
    at(accepted.end, 40);
    const res = await superintendent.browser.post(`${U()}/close`, { ...body, shiftDate: accepted.date, shift: accepted.shift, version: h.version + 1 }, key());
    expect([res.status, res.body.code]).toEqual([409, "handover_already_closed"]);
    // a stale version on a submitted one is a conflict
    const stale = shift(18);
    const sh = await handedOver(stale);
    at(stale.end, 40);
    expect((await superintendent.browser.post(`${U()}/close`, { ...body, shiftDate: stale.date, shift: stale.shift, version: sh.version + 5 }, key())).status).toBe(409);
  });
});

describe("flags (H4) and the oversight list", () => {
  const setFirstDate = (d) => ownerExec(d === null ? "DELETE FROM app_setting WHERE key = 'handover_first_date'" : "INSERT INTO app_setting (key, value) VALUES ('handover_first_date', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", d === null ? [] : [d]);
  const flagsAt = async (b, minutes) => {
    at(b.end, minutes);
    return (await page(w.nurseA)).body.flags.filter((f) => f.date === b.date && f.shift === b.shift);
  };

  it("NOT_ACCEPTED is on from 30 minutes after the shift ends, with or without the setting, and clears when accepted", async () => {
    await setFirstDate(null);
    const b = shift(19);
    const h = await handedOver(b);
    expect(await flagsAt(b, 29)).toEqual([]);
    const flagged = await flagsAt(b, 30);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toMatchObject({ unitId: w.wardA.id, flag: "NOT_ACCEPTED", handoverId: h.id, status: "SUBMITTED", flaggedFrom: new Date(Date.parse(b.end) + 30 * MIN).toISOString() });
    const over = await superintendent.browser.get(`${IP}/handovers?unitId=${w.wardA.id}&flagged=true`);
    expect(over.body.rows.find((r) => r.handoverId === h.id)).toMatchObject({ flag: "NOT_ACCEPTED", status: "SUBMITTED", noteCount: 2 });
    expect((await accept(nurse4, h.id, h.version)).status).toBe(200);
    expect(await flagsAt(b, 31)).toEqual([]);
  });

  it("NOT_HANDED_OVER needs a patient in a bed during the shift and the setting, from the shift date on; an empty unit is never flagged", async () => {
    const b = shift(20);
    await setFirstDate(null);
    expect(await flagsAt(b, 31)).toEqual([]); // off
    await setFirstDate(addDays(b.date, 1)); // later than this shift
    expect(await flagsAt(b, 31)).toEqual([]);
    await setFirstDate(b.date);
    const flagged = await flagsAt(b, 30);
    expect(flagged).toMatchObject([{ flag: "NOT_HANDED_OVER", handoverId: null, status: null }]);
    expect(await flagsAt(b, 29)).toEqual([]);
    // a draft is still not handed over
    at(b.start, 20);
    await put(w.nurseA, b, p1);
    expect((await flagsAt(b, 31)).map((f) => f.flag)).toEqual(["NOT_HANDED_OVER"]);
    const empty = await nurseC.browser.get(`${IP}/wards/${wardC.id}/handover`);
    expect(empty.body.flags.filter((f) => f.date === b.date && f.shift === b.shift)).toEqual([]);
    // closing clears it
    const h = (await page(w.nurseA)).body.flags[0];
    expect(h.handoverId).toBeTruthy();
    const closed = await superintendent.browser.post(`${U()}/close`, { shiftDate: b.date, shift: b.shift, version: 0, reason: "Handover done on paper" }, key());
    expect(closed.status).toBe(200);
    expect(await flagsAt(b, 31)).toEqual([]);
    await setFirstDate(null);
  });

  it("looks back three days only, and lists every unit's handovers newest first for the superintendent alone", async () => {
    await setFirstDate(null);
    const b = shift(22);
    const h = await handedOver(b);
    at(b.end, 3 * 24 * 60 - 1);
    expect((await page(w.nurseA)).body.flags.some((f) => f.handoverId === h.id)).toBe(true);
    at(b.end, 3 * 24 * 60 + 8 * 60);
    expect((await page(w.nurseA)).body.flags.some((f) => f.handoverId === h.id)).toBe(false);
    at(b.end, 90);
    const list = await superintendent.browser.get(`${IP}/handovers`);
    expect(list.status).toBe(200);
    const ends = list.body.rows.map((r) => Date.parse(r.end));
    expect(ends).toEqual([...ends].sort((x, y) => y - x));
    expect(list.body.rows.find((r) => r.handoverId === h.id)).toMatchObject({ unitName: expect.any(String), submittedBy: { staffId: expect.any(String) } });
    expect((await w.ms.browser.get(`${IP}/handovers`)).status).toBe(200);
    for (const who of [w.nurseA, w.doctor, kitchen, w.desk]) expect((await who.browser.get(`${IP}/handovers`)).status).toBe(403);
    expect((await superintendent.browser.get(`${IP}/handovers?flagged=yes`)).status).toBe(422);
    expect((await superintendent.browser.get(`${IP}/handovers?unitId=${randomUUID()}`)).status).toBe(404);
  });

  it("My ward (the census) carries the unit's handover status and what the nurse can do", async () => {
    const b = shift(23);
    at(b.start, 5);
    const before = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`);
    expect(before.body.unit.handover).toMatchObject({ status: null, statusText: "Not started", youCan: { write: true } });
    await put(w.nurseA, b, p1);
    expect((await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`)).body.unit.handover).toMatchObject({ status: "DRAFT", statusText: "Draft" });
    const nextB = shift(24);
    const h = await handedOver(b);
    at(nextB.start, 5);
    const waiting = (await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`)).body.unit.handover.waiting;
    expect(waiting).toMatchObject({ handoverId: h.id, status: "SUBMITTED" });
    expect((await nurse4.browser.get(`${IP}/wards/${w.wardA.id}/census`)).body.unit.handover.youCan.accept).toBe(true);
    expect((await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`)).body.unit.handover.youCan.accept).toBe(false); // wrote it
  });
});

describe("reading and ACCESS (H3.7)", () => {
  it("logs one ACCESS event per patient shown when a handover is opened or the page is read", async () => {
    const b = shift(25);
    const h = await handedOver(b);
    const reader = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
    const count = async () => Number((await ownerExec("SELECT count(*) AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = ANY($1::text[]) AND user_id = $2::uuid", [[p1.id, p2.id], reader.user.id])).rows[0].n);
    expect(await count()).toBe(0);
    const res = await reader.browser.get(`${IP}/handovers/${h.id}`);
    expect(res.status).toBe(200);
    expect(res.body.handover.notes).toHaveLength(2);
    expect(await count()).toBe(2);
    await reader.browser.get(`${IP}/handovers/${h.id}`); // within 15 minutes: not logged again
    expect(await count()).toBe(2);
    expect((await w.nurseB.browser.get(`${IP}/handovers/${h.id}`)).status).toBe(404);
    expect((await w.doctor.browser.get(`${IP}/handovers/${h.id}`)).status).toBe(403);
    expect((await kitchen.browser.get(`${IP}/handovers/${h.id}`)).status).toBe(403);
    expect((await reader.browser.get(`${IP}/handovers/${randomUUID()}`)).status).toBe(404);
  });

  it("shows a doctor of the department the notes on the chart, submitted ones only, and no one outside the chart's scope", async () => {
    const b = shift(26);
    const h = await handedOver(b);
    const mine = await w.doctor.browser.get(`${IP}/admissions/${p1.id}/handover-notes`);
    expect(mine.status).toBe(200);
    expect(mine.body.admissionId).toBe(p1.id);
    const entry = mine.body.notes.find((n) => n.handoverId === h.id);
    expect(entry).toMatchObject({ status: "SUBMITTED", date: b.date, shift: b.shift, note: { admissionId: p1.id } });
    const draftShift = shift(27);
    at(draftShift.start, 5);
    await put(w.nurseA, draftShift, p1, note(draftShift));
    at(b.start, 5 * MIN / MIN);
    const after = await w.doctor.browser.get(`${IP}/admissions/${p1.id}/handover-notes`);
    expect(after.body.notes.every((n) => n.status !== "DRAFT")).toBe(true);
    expect((await w.stranger.browser.get(`${IP}/admissions/${p1.id}/handover-notes`)).status).toBe(404); // another department
    expect((await w.nurseB.browser.get(`${IP}/admissions/${p1.id}/handover-notes`)).status).toBe(404);
    expect((await kitchen.browser.get(`${IP}/admissions/${p1.id}/handover-notes`)).status).toBe(403);
    expect((await superintendent.browser.get(`${IP}/admissions/${p1.id}/handover-notes`)).status).toBe(403); // no chart permission
  });
});

describe("missed doses in the frozen facts", () => {
  const bounds = { start: "2026-12-20T02:30:00.000Z", end: "2026-12-20T08:30:00.000Z" };
  const f = (scheduledFor, state) => ({ scheduledFor, state });
  it("counts the shift's own doses that were not given, at the start (inclusive) and the end (exclusive) edges", () => {
    expect(countsAsMissed(f("2026-12-20T02:30:00.000Z", "MISSED"), bounds)).toBe(true);
    expect(countsAsMissed(f("2026-12-20T02:29:59.000Z", "MISSED"), bounds)).toBe(false);
    expect(countsAsMissed(f("2026-12-20T08:30:00.000Z", "MISSED"), bounds)).toBe(false);
    expect(countsAsMissed(f("2026-12-20T08:29:59.000Z", "OVERDUE"), bounds)).toBe(true); // still waiting at handover: the next shift must know
    expect(countsAsMissed(f("2026-12-20T04:00:00.000Z", "MISSED_CLOSED"), bounds)).toBe(true);
    for (const state of ["GIVEN", "HELD", "REFUSED", "DUE", "NOT_DUE"]) expect(countsAsMissed(f("2026-12-20T04:00:00.000Z", state), bounds), state).toBe(false);
  });
});
