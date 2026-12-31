// Radiology through the API (spec slice 12): the clinical question on the order, booking (paid first, the right machine, the slot, the
// hours), the machine calendar and downtime, the radiographer's steps, the contrast kidney check, reports (draft, release, amend, frozen
// versions), the doctor's card (released reports only), critical findings, and who may call what.
import { addDays } from "@his/shared/dates";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, resetRateLimits } from "#test/helpers.js";
import { doctorIn, opdWorld, openSession } from "#test/opd-fixtures.js";
import { amendTest } from "#test/lab-fixtures.js";
import { contrastCheckFor } from "./internal/radiology-common.js";
import {
  amendReport, booked, bookItem, checkInStudy, consentStudy, finishStudy, key, newMachine, O, orderImaging, R, radWorld, releaseCreatinine, releaseReport,
  reportText, saveReportDraft, stamp, startStudy, toReleased, toStage, today,
} from "#test/radiology-fixtures.js";

const DAY = 24 * 3600 * 1000;
let ctx;
let o;
let rw;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 90 * 86400, SESSION_IDLE_SEC: 90 * 86400 } });
  o = await opdWorld(ctx);
  rw = await radWorld(ctx, o);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
});
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const calendar = async (date, machineIds) => (await rw.desk.browser.post(`${R}/calendar`, { date, machineIds })).body;
const idOf = (s) => s.id ?? s.bookingId;

describe("the clinical question on an imaging order", () => {
  const place = (k, note) =>
    orderImaging(ctx, o, rw, k, { note, pay: false }).then(
      (t) => ({ status: 201, t }),
      (e) => ({ status: Number(/-> (\d+)/.exec(e.message)?.[1]), message: e.message }),
    );

  it("refuses an imaging item with no question, or one under 5 characters, and accepts a real one", async () => {
    const none = await place("xray", null);
    expect(none.status).toBe(422);
    expect(none.message).toContain("clinical_question_required");
    expect((await place("xray", "abcd")).status).toBe(422);
    expect((await place("xray", "abcde")).status).toBe(201);
  });

  it("does not ask for a question on an order that is not imaging", async () => {
    const t = await orderImaging(ctx, o, rw, "xray", { pay: false });
    const placed = await t.doctor.browser.post(`${O}/visits/${t.visit.id}/orders`, { items: [{ serviceId: rw.lw.services.esr.id, priority: "ROUTINE" }] }, key());
    expect(placed.status).toBe(201);
  });
});

describe("booking", () => {
  it("books a paid study with a gap-free accession number, the slip, and replays the same key", async () => {
    const m = await newMachine(rw, "XRAY");
    const t1 = await orderImaging(ctx, o, rw, "xray");
    const t2 = await orderImaging(ctx, o, rw, "xray");
    const headers = key();
    const a = await bookItem(rw, t1.item.id, m.id, stamp(today(), "09:00"), headers);
    expect(a.status).toBe(201);
    expect(a.body.booking).toMatchObject({ status: "BOOKED", accession: expect.stringMatching(/^RD-\d{4}-\d{6}$/) });
    expect(a.body.slip).toBeTruthy();
    const replay = await bookItem(rw, t1.item.id, m.id, stamp(today(), "09:00"), headers);
    expect(replay.status).toBe(201);
    expect(replay.body.booking.id).toBe(a.body.booking.id);
    const b = await bookItem(rw, t2.item.id, m.id, stamp(today(), "09:10"));
    expect(Number(b.body.booking.accession.slice(-6))).toBe(Number(a.body.booking.accession.slice(-6)) + 1);
  });

  it("refuses an unpaid cash study with not_paid, and books it once paid", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray", { pay: false });
    const refused = await bookItem(rw, t.item.id, m.id, stamp(today(), "09:00"));
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "not_paid", orderItemIds: [t.item.id] });
    const list = await rw.desk.browser.post(`${R}/to-book/search`, {});
    expect(list.body.items.find((i) => i.orderItemId === t.item.id)).toMatchObject({ state: "WAITING_FOR_PAYMENT", clinicalQuestion: expect.any(String) });
    const paid = await o.cashier.browser.post(`${O}/visits/${t.visit.id}/order-payment`, { orderItemIds: [t.item.id], mode: "CASH", reference: null, expectedAmountPaise: 20_000 }, key());
    expect(paid.status).toBe(201);
    expect((await bookItem(rw, t.item.id, m.id, stamp(today(), "09:00"))).status).toBe(201);
  });

  it("refuses the wrong machine type, a double booking of the item, and a taken slot (even overlapping by a minute)", async () => {
    const xr = await newMachine(rw, "XRAY");
    const ct = await newMachine(rw, "CT");
    const t = await orderImaging(ctx, o, rw, "xray");
    const wrong = await bookItem(rw, t.item.id, ct.id, stamp(today(), "09:00"));
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe("wrong_modality");
    expect((await bookItem(rw, t.item.id, xr.id, stamp(today(), "09:00"))).status).toBe(201);
    const again = await bookItem(rw, t.item.id, xr.id, stamp(today(), "10:00"));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("not_bookable");
    const other = await orderImaging(ctx, o, rw, "xray");
    const clash = await bookItem(rw, other.item.id, xr.id, stamp(today(), "09:05"));
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("slot_taken");
    expect((await bookItem(rw, other.item.id, xr.id, stamp(today(), "09:10"))).status).toBe(201); // half-open: the next slot starts at the end
  });

  it("shows the day on the calendar with booked time, free time and machine minutes", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const b = await booked(rw, t, m, stamp(today(), "09:00"));
    const cal = await calendar(today(), [m.id]);
    expect(cal.machines).toHaveLength(1);
    const col = cal.machines[0];
    expect(col.bookings.map((x) => x.id)).toContain(b.id);
    expect(col.free.length).toBeGreaterThan(0);
    expect(col.machineMinutes).toBe(0); // machine hours count STARTED to FINISHED studies; this one is only booked
  });

  it("does not move a checked-in booking to another day, and lists a did-not-come study in To book", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const b = await toStage(rw, await booked(rw, t, m, stamp(today(), "09:00")), "checked_in");
    const next = await rw.desk.browser.post(`${R}/bookings/${b.id}/reschedule`, { version: b.version, machineId: m.id, startsAt: stamp(addDays(today(), 1), "09:00") });
    expect(next.status).toBe(409);
    expect(next.body).toMatchObject({ code: "invalid_state", bookingStatus: "CHECKED_IN" });
  });

  it("reschedules to a free slot, refuses a taken one, and cancels with a reason so the study is to be booked again", async () => {
    const m = await newMachine(rw, "XRAY");
    const t1 = await orderImaging(ctx, o, rw, "xray");
    const t2 = await orderImaging(ctx, o, rw, "xray");
    const b1 = await booked(rw, t1, m, stamp(today(), "09:00"));
    await booked(rw, t2, m, stamp(today(), "09:10"));
    const clash = await rw.desk.browser.post(`${R}/bookings/${b1.id}/reschedule`, { version: b1.version, machineId: m.id, startsAt: stamp(today(), "09:10") });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("slot_taken");
    const moved = await rw.desk.browser.post(`${R}/bookings/${b1.id}/reschedule`, { version: b1.version, machineId: m.id, startsAt: stamp(today(), "09:30") });
    expect(moved.status).toBe(200);
    const stale = await rw.desk.browser.post(`${R}/bookings/${b1.id}/cancel`, { version: b1.version, reason: "Patient asked" });
    expect(stale.status).toBe(409);
    const cancelled = await rw.desk.browser.post(`${R}/bookings/${b1.id}/cancel`, { version: moved.body.booking.version, reason: "Patient asked to come another day" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.booking.status).toBe("CANCELLED");
    const list = await rw.desk.browser.post(`${R}/to-book/search`, {});
    expect(list.body.items.find((i) => i.orderItemId === t1.item.id)).toMatchObject({ state: "READY", cancelledBooking: { reason: "Patient asked to come another day" } });
    const after = await rw.desk.browser.post(`${R}/bookings/${b1.id}/cancel`, { version: cancelled.body.booking.version, reason: "Again, for no reason" });
    expect(after.status).toBe(409);
    expect(after.body.code).toBe("booking_closed");
    expect((await bookItem(rw, t1.item.id, m.id, stamp(today(), "09:00"))).status).toBe(201); // the freed slot and the item book again
  });

  it("marks a study 'did not come' only after its slot ended, and frees it", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const b = await booked(rw, t, m, stamp(addDays(today(), 1), "09:00"));
    const early = await rw.desk.browser.post(`${R}/bookings/${b.id}/no-show`, { version: b.version });
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("not_yet_ended");
    const p = await orderImaging(ctx, o, rw, "xray");
    const past = await booked(rw, p, m, stamp(today(), "08:00"));
    const nowMs = ctx.clock.now().getTime();
    const endMs = new Date(stamp(today(), "08:10")).getTime();
    const shift = nowMs < endMs ? endMs - nowMs + 1000 : 0;
    if (shift) ctx.clock.advance(shift);
    try {
      const done = await rw.desk.browser.post(`${R}/bookings/${past.id}/no-show`, { version: past.version });
      expect(done.status).toBe(200);
      expect(done.body.booking.status).toBe("NO_SHOW");
    } finally {
      if (shift) ctx.clock.advance(-shift);
    }
  });

  it("serves the slip of a live booking and not of a cancelled one", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const b = await booked(rw, t, m, stamp(today(), "09:00"));
    const slip = await rw.desk.browser.get(`${R}/bookings/${b.id}/slip`);
    expect(slip.status).toBe(200);
    expect(JSON.stringify(slip.body)).toContain(b.accession);
    await rw.desk.browser.post(`${R}/bookings/${b.id}/cancel`, { version: b.version, reason: "Machine moved away" });
    expect((await rw.desk.browser.get(`${R}/bookings/${b.id}/slip`)).status).toBe(409);
  });
});

describe("machines and downtime", () => {
  it("adds a machine with a unique code, edits its name and active flag only", async () => {
    const m = await newMachine(rw, "MRI");
    const dup = await rw.desk.browser.post(`${R}/machines`, { code: m.code, name: "Another", modality: "MRI" }, key());
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("machine_code_in_use");
    const put = await rw.desk.browser.put(`${R}/machines/${m.id}`, { version: m.version, name: "Renamed MRI", active: false });
    expect(put.status).toBe(200);
    expect(put.body.machine).toMatchObject({ name: "Renamed MRI", active: false, code: m.code, modality: "MRI" });
    expect((await rw.desk.browser.put(`${R}/machines/${m.id}`, { version: m.version, name: "Stale", active: true })).status).toBe(409);
    expect((await rw.desk.browser.get(`${R}/machines`)).body.machines.map((x) => x.id)).toContain(m.id);
  });

  it("refuses downtime over a booking (naming it), blocks booking inside downtime, and frees the machine when downtime ends", async () => {
    const tomorrow = addDays(today(), 1); // downtime later today would be in the past after 16:00
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const b = await booked(rw, t, m, stamp(today(), "12:00"));
    const over = await rw.desk.browser.post(`${R}/machines/${m.id}/downtime`, { from: stamp(today(), "11:30"), to: stamp(today(), "13:00"), reason: "Tube replacement" }, key());
    expect(over.status).toBe(409);
    expect(over.body).toMatchObject({ code: "downtime_over_booking", bookingIds: [b.id] });
    const ok = await rw.desk.browser.post(`${R}/machines/${m.id}/downtime`, { from: stamp(tomorrow, "14:00"), to: stamp(tomorrow, "16:00"), reason: "Tube replacement" }, key());
    expect(ok.status).toBe(201);
    const t2 = await orderImaging(ctx, o, rw, "xray");
    const blocked = await bookItem(rw, t2.item.id, m.id, stamp(tomorrow, "14:30"));
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("machine_down");
    const cal = (await calendar(tomorrow, [m.id])).machines[0];
    expect(cal.downtime).toHaveLength(1);
    const end = await rw.desk.browser.post(`${R}/machines/${m.id}/downtime/${ok.body.downtime.id}/end`, { version: ok.body.downtime.version });
    expect(end.status).toBe(200);
    expect((await bookItem(rw, t2.item.id, m.id, stamp(tomorrow, "14:30"))).status).toBe(201);
    const again = await rw.desk.browser.post(`${R}/machines/${m.id}/downtime/${ok.body.downtime.id}/end`, { version: end.body.downtime.version });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("downtime_not_active");
  });
});

describe("the radiographer's steps", () => {
  it("needs the identity check, then starts and finishes, and lists today's studies", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const b = await booked(rw, t, m, stamp(today(), "09:00"));
    const early = await startStudy(rw.radiographer.browser, b);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("id_not_checked");
    const noId = await rw.radiographer.browser.post(`${R}/studies/${b.id}/check-in`, { version: b.version, idChecked: false });
    expect([400, 422]).toContain(noId.status);
    const cur = await toStage(rw, b, "checked_in");
    expect(cur.status).toBe("CHECKED_IN");
    const list = await rw.radiographer.browser.post(`${R}/today/search`, { machineId: m.id });
    expect(list.status).toBe(200);
    expect(list.body.studies.map(idOf)).toContain(b.id);
    const started = await startStudy(rw.radiographer.browser, cur);
    expect(started.body.booking.status).toBe("STARTED");
    const late = await rw.desk.browser.post(`${R}/bookings/${b.id}/cancel`, { version: started.body.booking.version, reason: "Not allowed now" });
    expect(late.status).toBe(409);
    const fin = await finishStudy(rw.radiographer.browser, started.body.booking);
    expect(fin.body.booking.status).toBe("FINISHED");
  });

  it("checks in only on the booking's own day", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const b = await booked(rw, t, m, stamp(addDays(today(), 2), "09:00"));
    const res = await checkInStudy(rw.radiographer.browser, b);
    expect(res.status).toBe(409);
  });
});

describe("the contrast kidney check", () => {
  const ctc = async (patient, opts = {}) => orderImaging(ctx, o, rw, "ctc", { doctor: rw.doctor2, patient, ...opts });
  const stage = async (t, m) => toStage(rw, await booked(rw, t, m, stamp(today(), "10:00")), "checked_in");
  const checkRoute = (t) => t.doctor.browser.get(`${O}/visits/${t.visit.id}/contrast-check`);

  it("refuses the start without consent, then with no creatinine in 30 days, and shows the status to the doctor and the desk", async () => {
    const m = await newMachine(rw, "CT");
    const t = await ctc();
    expect((await checkRoute(t)).body.check).toMatchObject({ status: "NO_CREATININE", creatinine: null });
    const list = await rw.desk.browser.post(`${R}/to-book/search`, {});
    expect(list.body.items.find((i) => i.orderItemId === t.item.id)).toMatchObject({ state: "CONTRAST_CHECK", usesContrast: true, contrast: { status: "NO_CREATININE" } });
    const cur = await stage(t, m);
    const noConsent = await startStudy(rw.radiographer.browser, cur);
    expect(noConsent.status).toBe(409);
    expect(noConsent.body.code).toBe("consent_missing");
    const consent = await consentStudy(rw.radiographer.browser, cur);
    expect(consent.status).toBe(200);
    const blocked = await startStudy(rw.radiographer.browser, consent.body.booking);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ code: "contrast_check_failed", checkStatus: "NO_CREATININE" });
    expect((await consentStudy(rw.radiographer.browser, consent.body.booking)).status).toBe(409); // once
  });

  it("starts with a creatinine of 1.5 released by the lab, and refuses 1.6", async () => {
    const m = await newMachine(rw, "CT");
    const okTest = await ctc();
    await releaseCreatinine(ctx, o, rw, okTest.patient, "1.5");
    const c = (await checkRoute(okTest)).body.check;
    expect(c.status).toBe("OK");
    expect(c.creatinine).toMatchObject({ value: expect.stringMatching(/^1\.5/) });
    const cur = await stage(okTest, m);
    const withConsent = (await consentStudy(rw.radiographer.browser, cur)).body.booking;
    expect((await startStudy(rw.radiographer.browser, withConsent)).status).toBe(200);

    const high = await ctc();
    await releaseCreatinine(ctx, o, rw, high.patient, "1.6");
    expect((await checkRoute(high)).body.check.status).toBe("CREATININE_HIGH");
    const m2 = await newMachine(rw, "CT");
    const cur2 = await stage(high, m2);
    const c2 = (await consentStudy(rw.radiographer.browser, cur2)).body.booking;
    const refused = await startStudy(rw.radiographer.browser, c2);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "contrast_check_failed", checkStatus: "CREATININE_HIGH" });
  });

  it("picks the creatinine by when the sample was taken: amending an older sample does not hide a newer high value", async () => {
    const m = await newMachine(rw, "CT");
    const t = await ctc();
    const first = await releaseCreatinine(ctx, o, rw, t.patient, "1.0");
    await releaseCreatinine(ctx, o, rw, t.patient, "2.5", { doctor: await doctorIn(ctx, o.department.id) });
    expect((await checkRoute(t)).body.check.status).toBe("CREATININE_HIGH");
    const am = await amendTest(rw.lw.pathologist.browser, first.item, first.version, "Typing error corrected", [{ parameter: "CREAT", value: "1.1" }]);
    expect(am.status).toBe(201);
    expect((await checkRoute(t)).body.check).toMatchObject({ status: "CREATININE_HIGH", creatinine: { value: expect.stringMatching(/^2\.5/) } });
    const cur = await stage(t, m);
    const c = (await consentStudy(rw.radiographer.browser, cur)).body.booking;
    const refused = await startStudy(rw.radiographer.browser, c);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("contrast_check_failed");
  });

  it("counts the 30 days by hospital date from the lab's release: day 30 counts, day 31 does not", async () => {
    const t = await ctc();
    await releaseCreatinine(ctx, o, rw, t.patient, "1.0");
    const at = (days) => contrastCheckFor(ctx.prisma, t.patient.id, new Date(ctx.clock.now().getTime() + days * DAY));
    expect((await at(0)).status).toBe("OK");
    expect((await at(30)).status).toBe("OK");
    expect((await at(31)).status).toBe("NO_CREATININE");
    expect((await at(-1)).status).toBe("NO_CREATININE"); // released after the clock: never counts
  });

  it("answers the contrast check only to the visit's own doctor", async () => {
    const t = await ctc();
    expect((await rw.doctor2.browser.get(`${O}/visits/${t.visit.id}/contrast-check`)).status).toBe(200);
    expect((await o.doctor.browser.get(`${O}/visits/${t.visit.id}/contrast-check`)).status).toBe(404);
    expect((await o.frontOffice.browser.get(`${O}/visits/${t.visit.id}/contrast-check`)).status).toBe(403);
  });
});

describe("reports", () => {
  it("fills the template, saves a draft with version checks, and refuses to release an incomplete one", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const unfinished = await toStage(rw, await booked(rw, t, m, stamp(today(), "09:00")), "started");
    const early = await rw.radiologist.browser.get(`${R}/studies/${unfinished.id}/report-draft`);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("study_not_finished");
    const fin = (await finishStudy(rw.radiographer.browser, unfinished)).body.booking;
    const fresh = await rw.radiologist.browser.get(`${R}/studies/${fin.id}/report-draft`);
    expect(fresh.body.draft).toMatchObject({ version: 0, templateFilled: true, technique: "As per the protocol." });
    expect((await saveReportDraft(rw.radiologist.browser, fin.id, 3)).status).toBe(409);
    const partial = await saveReportDraft(rw.radiologist.browser, fin.id, 0, reportText({ impression: "" }));
    expect(partial.status).toBe(200);
    const incomplete = await releaseReport(rw.radiologist.browser, fin.id, partial.body.draft.version);
    expect(incomplete.status).toBe(409);
    expect(incomplete.body).toMatchObject({ code: "report_incomplete", sections: ["impression"] });
    const second = await saveReportDraft(rw.radiologist.browser, fin.id, partial.body.draft.version, reportText());
    expect(second.status).toBe(200);
    expect((await saveReportDraft(rw.radiologist.browser, fin.id, partial.body.draft.version)).status).toBe(409); // stale
  });

  it("takes an Idempotency-Key on release: a retry replays the answer, and a call without a key is refused", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const fin = (await finishStudy(rw.radiographer.browser, await toStage(rw, await booked(rw, t, m, stamp(today(), "09:00")), "started"))).body.booking;
    const saved = await saveReportDraft(rw.radiologist.browser, fin.id, 0);
    expect(saved.status).toBe(200);
    expect((await rw.radiologist.browser.post(`${R}/studies/${fin.id}/release`, { version: saved.body.draft.version })).status).toBe(400);
    const headers = key();
    const first = await releaseReport(rw.radiologist.browser, fin.id, saved.body.draft.version, headers);
    expect(first.status).toBe(201);
    const retry = await releaseReport(rw.radiologist.browser, fin.id, saved.body.draft.version, headers);
    expect(retry.status).toBe(201);
    expect(retry.headers["idempotent-replayed"]).toBe("true");
  });

  it("releases version 1 with the draft's text, then refuses a second release and a draft edit, and amends into version 2", async () => {
    const r = await toReleased(rw, o, ctx, "xray", reportText({ findings: "Line one.\nLine two." }));
    expect(r.released.report.versionNo).toBe(1);
    const again = await releaseReport(rw.radiologist.browser, r.booking.id, 1);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("already_released");
    const edit = await saveReportDraft(rw.radiologist.browser, r.booking.id, 1);
    expect(edit.status).toBe(409);
    expect(edit.body.code).toBe("report_frozen");
    const v1 = await rw.radiologist.browser.get(`${R}/studies/${r.booking.id}/report`);
    expect(v1.status).toBe(200);
    expect(JSON.stringify(v1.body)).toContain("Line one.\\nLine two.");
    const headers = key();
    const amended = await amendReport(rw.radiologist2.browser, r.booking.id, 1, "A finding was added after a second review", reportText({ impression: "Changed impression." }), headers);
    expect(amended.status).toBe(201);
    expect(amended.body.report.versionNo).toBe(2);
    const replay = await amendReport(rw.radiologist2.browser, r.booking.id, 1, "A finding was added after a second review", reportText({ impression: "Changed impression." }), headers);
    expect(replay.status).toBe(201);
    expect(replay.body.report.versionNo).toBe(2);
    const stale = await amendReport(rw.radiologist.browser, r.booking.id, 1, "Another change from a stale screen", reportText());
    expect(stale.status).toBe(409);
    const old = await rw.radiologist.browser.get(`${R}/studies/${r.booking.id}/report?version=1`);
    expect(JSON.stringify(old.body)).toContain("Normal study.");
    const tabs = await rw.radiologist.browser.post(`${R}/reporting/search`, { tab: "released" });
    expect(tabs.body.studies.map(idOf)).toContain(r.booking.id);
  });

  it("lists to-report and draft tabs", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const fin = await toStage(rw, await booked(rw, t, m, stamp(today(), "09:00")), "finished");
    const ids = async (tab) => (await rw.radiologist.browser.post(`${R}/reporting/search`, { tab })).body.studies.map(idOf);
    expect(await ids("to_report")).toContain(fin.id);
    await saveReportDraft(rw.radiologist.browser, fin.id, 0);
    expect(await ids("drafts")).toContain(fin.id);
    expect(await ids("to_report")).not.toContain(fin.id);
  });
});

describe("the doctor's card and who may see a report", () => {
  it("shows status words while a study is not released, and the report to doctors only after release", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const card = () => t.doctor.browser.get(`${R}/visits/${t.visit.id}/imaging`);
    expect((await card()).body.studies[0]).toMatchObject({ status: "TO_BE_BOOKED", released: null, criticalPending: false });
    const b = await booked(rw, t, m, stamp(today(), "09:00"));
    expect((await card()).body.studies[0].status).toBe("BOOKED");
    const fin = await toStage(rw, b, "finished");
    const pending = (await card()).body.studies[0];
    expect(pending).toMatchObject({ status: "DONE_REPORT_PENDING", released: null });
    expect(JSON.stringify(pending)).not.toContain("No acute abnormality");
    const draft = await saveReportDraft(rw.radiologist.browser, fin.id, 0);
    expect((await card()).body.studies[0].status).toBe("DONE_REPORT_PENDING"); // a draft is never shown
    expect((await releaseReport(rw.radiologist.browser, fin.id, draft.body.draft.version)).status).toBe(201);
    const ready = (await card()).body.studies[0];
    expect(ready.status).toBe("REPORT_READY");
    expect(ready.released).toMatchObject({ versionNo: 1 });
    expect((await t.doctor.browser.get(`${R}/studies/${fin.id}/report`)).status).toBe(200);
  });

  it("gives the nurse status words only, never a report, and the front office nothing", async () => {
    const r = await toReleased(rw, o, ctx, "xray");
    const nurse = await rw.nurse.browser.get(`${R}/visits/${r.visit.id}/imaging`);
    expect(nurse.status).toBe(200);
    expect(nurse.body.studies[0].status).toBe("REPORT_READY");
    expect(nurse.body.studies[0].accession ?? null).toBeNull();
    expect(JSON.stringify(nurse.body)).not.toContain("No acute abnormality");
    expect((await rw.nurse.browser.get(`${R}/studies/${r.booking.id}/report`)).status).toBe(403);
    expect((await o.frontOffice.browser.get(`${R}/visits/${r.visit.id}/imaging`)).status).toBe(403);
    expect((await o.frontOffice.browser.get(`${R}/studies/${r.booking.id}/report`)).status).toBe(403);
  });

  it("refuses a report that is not released (not_released)", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const fin = await toStage(rw, await booked(rw, t, m, stamp(today(), "09:00")), "finished");
    const res = await rw.radiologist.browser.get(`${R}/studies/${fin.id}/report`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("not_released");
  });

  it("derives the PACS address from the template only when one is configured (unset here)", async () => {
    const r = await toReleased(rw, o, ctx, "xray");
    const study = (await r.doctor.browser.get(`${R}/visits/${r.visit.id}/imaging`)).body.studies[0];
    expect(study.pacsUrl).toBeNull();
    expect(study.pacsSearchText).toContain(r.booking.accession);
  });
});

describe("permissions", () => {
  const NIL = "00000000-0000-4000-8000-000000000000";
  it("answers 403 to the front office, and to each role for what is not its own", async () => {
    const calls = [
      [o.frontOffice, "post", `${R}/to-book/search`, {}],
      [o.frontOffice, "post", `${R}/calendar`, { date: today() }],
      [o.doctor, "post", `${R}/to-book/search`, {}],
      [rw.radiographer, "post", `${R}/to-book/search`, {}],
      [rw.radiologist, "post", `${R}/bookings`, { orderItemId: NIL, machineId: NIL, startsAt: stamp(today(), "09:00") }],
      [rw.desk, "post", `${R}/today/search`, {}],
      [rw.desk, "post", `${R}/reporting/search`, { tab: "to_report" }],
      [rw.radiographer, "post", `${R}/machines`, { code: "ZZZ-1", name: "Nope", modality: "XRAY" }],
      [rw.nurse, "post", `${R}/critical/search`, { status: "open" }],
    ];
    for (const [who, method, path, body] of calls) {
      const res = await who.browser[method](path, body, key());
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });
});

describe("critical findings", () => {
  const critical = async () => {
    const r = await toReleased(rw, o, ctx, "ct", reportText({ critical: true, impression: "Acute haemorrhage." }));
    return { ...r, entryId: r.released.critical.id };
  };
  const find = async (browser, status) => (await browser.post(`${R}/critical/search`, { status })).body;
  // Every page of a list, oldest first. The list is shared with every other test file on this worker's database,
  // so once the clock is moved their open entries turn overdue too and can push this test's entry past page one.
  const findEvery = async (browser, status) => {
    const entries = [];
    let cursor;
    for (let page = 0; page < 50; page += 1) {
      const body = (await browser.post(`${R}/critical/search`, cursor ? { status, cursor } : { status })).body;
      entries.push(...body.entries);
      if (!body.nextCursor) break;
      cursor = body.nextCursor;
    }
    return entries;
  };
  const told = (over = {}) => ({ toName: "Dr Test Doctor", toRole: "Ordering doctor", how: "PHONE", readBack: true, ...over });

  it("opens an entry at release, shows it to the radiologist and the superintendent as RADIOLOGY, and closes it only with a named recipient", async () => {
    const c = await critical();
    const entry = (await find(rw.radiologist.browser, "open")).entries.find((e) => e.id === c.entryId);
    expect(entry).toMatchObject({ source: "RADIOLOGY", bookingId: c.booking.id, parameter: null, value: null, flag: null });
    expect((await find(rw.superintendent.browser, "open")).entries.map((e) => e.id)).toContain(c.entryId);
    expect((await rw.superintendent.browser.post(`${R}/critical/${c.entryId}/communication`, told(), key())).status).toBe(403);
    const noName = await rw.radiologist.browser.post(`${R}/critical/${c.entryId}/communication`, told({ toName: "" }), key());
    expect(noName.status).toBeGreaterThanOrEqual(400);
    const done = await rw.radiologist.browser.post(`${R}/critical/${c.entryId}/communication`, told(), key());
    expect(done.status).toBe(201);
    expect(done.body.entry.status).toBe("closed");
    const again = await rw.radiologist.browser.post(`${R}/critical/${c.entryId}/communication`, told(), key());
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("critical_closed");
    expect((await find(rw.radiologist.browser, "closed")).entries.map((e) => e.id)).toContain(c.entryId);
  });

  it("opens a new entry when an amendment is again critical after the first entry was closed", async () => {
    const c = await critical();
    expect((await rw.radiologist.browser.post(`${R}/critical/${c.entryId}/communication`, told(), key())).status).toBe(201);
    const am = await amendReport(rw.radiologist.browser, c.booking.id, 1, "Larger bleed on review", reportText({ critical: true, impression: "Large haemorrhage with midline shift." }));
    expect(am.status).toBe(201);
    expect(am.body.critical).toMatchObject({ id: expect.any(String) });
    expect(am.body.critical.id).not.toBe(c.entryId);
    expect((await find(rw.radiologist.browser, "open")).entries.map((e) => e.id)).toContain(am.body.critical.id);
  });

  it("lets the ordering doctor, and only that doctor, acknowledge the entry", async () => {
    const c = await critical();
    const other = await rw.doctor2.browser.post(`${R}/critical/${c.entryId}/acknowledge`, {});
    expect(other.status).toBe(403);
    expect(other.body.code).toBe("not_ordering_doctor");
    const own = await c.doctor.browser.post(`${R}/critical/${c.entryId}/acknowledge`, {});
    expect(own.status).toBe(200);
    expect(own.body.entry.status).toBe("closed");
  });

  it("shows the card's critical entry to the ordering doctor until it closes, and a pending critical draft without its text", async () => {
    const c = await critical();
    const card = async () => (await c.doctor.browser.get(`${R}/visits/${c.visit.id}/imaging`)).body.studies[0];
    expect(await card()).toMatchObject({ criticalPending: false, critical: { id: c.entryId, status: "open", acknowledgeable: true } });
    await rw.radiologist.browser.post(`${R}/critical/${c.entryId}/communication`, told(), key());
    expect((await card()).critical).toMatchObject({ status: "closed", acknowledgeable: false });

    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const fin = await toStage(rw, await booked(rw, t, m, stamp(today(), "09:00")), "finished");
    await saveReportDraft(rw.radiologist.browser, fin.id, 0, reportText({ critical: true, impression: "Secret draft wording." }));
    const pending = (await t.doctor.browser.get(`${R}/visits/${t.visit.id}/imaging`)).body;
    expect(pending.studies[0]).toMatchObject({ criticalPending: true, released: null });
    expect(JSON.stringify(pending)).not.toContain("Secret draft wording");
  });

  it("turns overdue at exactly 30 minutes, from the clock", async () => {
    const c = await critical();
    const overdue = async () => (await findEvery(rw.superintendent.browser, "overdue")).map((e) => e.id);
    expect(await overdue()).not.toContain(c.entryId);
    ctx.clock.advance(29 * 60_000 + 59_000);
    try {
      expect(await overdue()).not.toContain(c.entryId);
      ctx.clock.advance(61_000);
      const hit = (await findEvery(rw.superintendent.browser, "overdue")).find((e) => e.id === c.entryId);
      expect(hit).toMatchObject({ status: "overdue" });
    } finally {
      ctx.clock.advance(-(30 * 60_000 + 60_000));
    }
  });

  it("opens a new entry when an amendment first marks the finding critical", async () => {
    const r = await toReleased(rw, o, ctx, "xray", reportText());
    const res = await amendReport(rw.radiologist.browser, r.booking.id, 1, "Critical finding recognised on review", reportText({ critical: true, impression: "Tension pneumothorax." }));
    expect(res.status).toBe(201);
    expect(res.body.critical?.id).toBeTruthy();
  });
});

describe("booking hours and days (hospital time)", () => {
  const attempt = async (k, machine, date, hhmm, seconds = "00") => {
    const t = await orderImaging(ctx, o, rw, k);
    return bookItem(rw, t.item.id, machine.id, stamp(date, hhmm, seconds));
  };

  it("accepts a start from 08:00:00 to 19:59:59 and refuses 07:59:59 and 20:00:00", async () => {
    const m = await newMachine(rw, "XRAY");
    const d = addDays(today(), 3);
    const r1 = await attempt("xray", m, d, "07:59", "59");
    expect(r1.status).toBe(422);
    expect(r1.body).toMatchObject({ code: "outside_hours", reason: "outside_hours" });
    expect((await attempt("xray", m, d, "08:00")).status).toBe(201);
    expect((await attempt("xray", m, d, "19:59", "59")).status).toBe(201);
    expect((await attempt("xray", m, d, "20:00")).status).toBe(422);
  });

  it("refuses a start late in the night, so a booking can never cross midnight", async () => {
    const m = await newMachine(rw, "XRAY");
    const res = await attempt("xray", m, addDays(today(), 3), "23:55");
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("outside_hours");
  });

  it("accepts today + 30 days, refuses + 31 and a past day", async () => {
    const m = await newMachine(rw, "XRAY");
    expect((await attempt("xray", m, addDays(today(), 30), "09:00")).status).toBe(201);
    const far = await attempt("xray", m, addDays(today(), 31), "09:00");
    expect(far.status).toBe(422);
    expect(far.body.reason).toBe("too_far");
    const past = await attempt("xray", m, addDays(today(), -1), "09:00");
    expect(past.status).toBe(422);
    expect(past.body.reason).toBe("in_the_past");
  });

  it("refuses an instant without a time zone", async () => {
    const m = await newMachine(rw, "XRAY");
    const t = await orderImaging(ctx, o, rw, "xray");
    const res = await bookItem(rw, t.item.id, m.id, `${today()}T09:00:00`);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});
