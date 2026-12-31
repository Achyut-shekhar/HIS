// Closing the visit (slice 9, workflows Front office and OPD step 11), through
// the API on an app clock and a database hospital date that move together
// (movableDbToday): visits are made on a day years ahead, then the clock
// crosses its midnight (18:30:00 UTC; 18:29:59 is still that day).
//   - the day state of every visit the API returns (OPEN, CLOSED, LEFT_OPEN);
//   - GET /opd/visits/left-open: earlier days only, open statuses only, no
//     clinical fields, a cursor, front office only;
//   - POST /opd/visits/:id/not-seen: permission, today's visit refused, wrong
//     status refused, stale version, an unpaid fee reversed exactly once, a paid
//     fee keeps its receipt, the token stays, final;
//   - an earlier day's patient cannot be called in and its fee cannot be
//     collected (409 visit_day_ended); a consultation still open is finished
//     by its doctor on the next day.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { movableDbToday } from "#test/db-today.js";
import { Browser, createTestContext, loginAs, ownerClient, resetRateLimits } from "#test/helpers.js";
import { createPatient, openSession, opdWorld, pay, postVisit, recordOutcome, signVisitNote, visitBody } from "#test/opd-fixtures.js";
import { encodeLeftOpenCursor } from "./visits.policy.js";

let ctx;
let w;
let owner;
let dbToday;
let fo; // front office, logged in on the first day
let cashier;
let doctor;

const DAY1_MORNING = "2035-08-10T05:00:00Z"; // 10:30 IST on 10 August 2035
const MIDNIGHT = "2035-08-10T18:30:00Z"; // 00:00 IST on 11 August

beforeAll(async () => {
  dbToday = await movableDbToday(); // before the context
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 30 * 86_400, SESSION_IDLE_SEC: 30 * 86_400, SESSION_MAX_SEC: 30 * 86_400 } });
  owner = await ownerClient();
  w = await opdWorld(ctx);
  await clockAt(DAY1_MORNING);
  fo = await loginAs(ctx, { roles: ["front_office"] });
  cashier = await loginAs(ctx, { roles: ["cashier"] });
  doctor = new Browser(ctx.app);
  expect((await doctor.login(w.doctor.username, w.doctor.password)).status).toBe(200);
  expect((await openSession(cashier.browser)).status).toBe(201);
});

afterAll(async () => {
  await owner?.end();
  await ctx?.close();
  await dbToday?.restore();
});

beforeEach(() => resetRateLimits(ctx.prisma));

async function clockAt(iso) {
  ctx.clock.set(iso);
  await dbToday.set(hospitalDate(new Date(iso)));
}

const rows = async (sql, params = []) => (await owner.query(sql, params)).rows;
const panel = () => ({ payer: { kind: "PANEL", priceListId: w.panel.id, reference: "TPA 9" } });
const cash = (visit) => ({ mode: "CASH", expectedAmountPaise: visit.fee.amountPaise ?? w.cashPaise });

/** A visit for a new patient (on the clock's day) by front office. */
async function visit(over = {}) {
  const patient = await createPatient(ctx.prisma);
  const res = await postVisit(fo.browser, patient.id, visitBody(w, over));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.visit;
}

const closeAs = (browser, v, body = {}) => browser.post(`/api/v1/opd/visits/${v.id}/not-seen`, { version: v.version, reason: "Never came back", ...body });

/** Every left-open row of the list (all pages), as the API gives them. */
async function leftOpen(browser = fo.browser) {
  const all = [];
  let url = "/api/v1/opd/visits/left-open";
  for (let guard = 0; guard < 100; guard++) {
    const res = await browser.get(url);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    all.push(...res.body.visits);
    if (!res.body.nextCursor) return all;
    url = `/api/v1/opd/visits/left-open?cursor=${res.body.nextCursor}`;
  }
  throw new Error("left-open: too many pages");
}

/** The day's visits, made on 10 August 2035, then midnight crossed: { unpaid, waiting, paid, inConsultation, finished, cancelled }. */
let day;
describe("the day ends", () => {
  it("sets up one of each kind of visit on 10 August, all OPEN that day", async () => {
    await clockAt(DAY1_MORNING);
    const unpaid = await visit();
    const waiting = await visit(panel());
    const paid = await visit();
    expect((await pay(cashier.browser, paid.id, cash(paid))).status).toBe(201);
    const inConsultation = await visit(panel());
    expect((await doctor.post(`/api/v1/opd/visits/${inConsultation.id}/call`, { version: 0 })).status).toBe(200);
    const finished = await visit(panel());
    expect((await doctor.post(`/api/v1/opd/visits/${finished.id}/call`, { version: 0 })).status).toBe(200);
    await signVisitNote(doctor, finished);
    await recordOutcome(doctor, { ...finished, version: 1 });
    expect((await doctor.post(`/api/v1/opd/visits/${finished.id}/finish`, { version: 1 })).status).toBe(200);
    const cancelled = await visit();
    expect((await fo.browser.post(`/api/v1/opd/visits/${cancelled.id}/cancel`, { reason: "Changed mind", version: 0 })).status).toBe(200);
    day = { unpaid, waiting, paid: { ...paid, version: 1 }, inConsultation, finished, cancelled };
    for (const v of Object.values(day)) {
      const got = await fo.browser.get(`/api/v1/opd/visits/${v.id}`);
      expect(got.body.visit.dayState, v.id).toBe("OPEN");
    }
    expect((await fo.browser.get("/api/v1/opd/visits/left-open")).body.visits.map((x) => x.id)).not.toContain(unpaid.id);
  });

  it("at 18:29:59 UTC the day is still open; at 18:30:00 UTC (midnight IST) it has ended", async () => {
    await clockAt("2035-08-10T18:29:59Z");
    expect((await fo.browser.get(`/api/v1/opd/visits/${day.unpaid.id}`)).body.visit.dayState).toBe("OPEN");
    expect((await leftOpen()).map((x) => x.id)).not.toContain(day.unpaid.id);
    await clockAt(MIDNIGHT);
    expect((await fo.browser.get(`/api/v1/opd/visits/${day.unpaid.id}`)).body.visit.dayState).toBe("LEFT_OPEN");
  });

  it("every visit the API returns now says its day state: finished and cancelled are CLOSED, the rest LEFT_OPEN", async () => {
    const state = async (v) => (await fo.browser.get(`/api/v1/opd/visits/${v.id}`)).body.visit.dayState;
    expect(await state(day.finished)).toBe("CLOSED");
    expect(await state(day.cancelled)).toBe("CLOSED");
    for (const v of [day.unpaid, day.waiting, day.paid, day.inConsultation]) expect(await state(v), v.id).toBe("LEFT_OPEN");
    const list = await fo.browser.get(`/api/v1/opd/patients/${day.unpaid.patient.id}/visits`);
    expect(list.body.visits[0]).toMatchObject({ id: day.unpaid.id, dayState: "LEFT_OPEN" });
    const doctorQueue = await doctor.get("/api/v1/opd/queue/mine");
    expect(doctorQueue.body.visits.find((x) => x.id === day.inConsultation.id)).toMatchObject({ carriedOver: true, dayState: "LEFT_OPEN" });
  });
});

describe("GET /opd/visits/left-open", () => {
  it("lists earlier days' REGISTERED, WAITING and IN_CONSULTATION visits only, with no clinical data", async () => {
    const mine = new Set(Object.values(day).map((v) => v.id));
    const got = (await leftOpen()).filter((x) => mine.has(x.id));
    expect(got.map((x) => x.id).sort()).toEqual([day.unpaid.id, day.waiting.id, day.paid.id, day.inConsultation.id].sort());
    const unpaid = got.find((x) => x.id === day.unpaid.id);
    expect(unpaid).toEqual({
      id: day.unpaid.id,
      version: 0,
      serviceDate: "2035-08-10",
      status: "REGISTERED",
      tokenNo: null,
      patient: { id: day.unpaid.patient.id, fullName: day.unpaid.patient.fullName, uhid: day.unpaid.patient.uhid },
      doctor: { fullName: day.unpaid.doctor.fullName },
      department: { name: w.department.name },
      feePaid: false,
      dayState: "LEFT_OPEN",
    });
    expect(got.find((x) => x.id === day.paid.id)).toMatchObject({ status: "WAITING", feePaid: true, tokenNo: expect.any(Number) });
    expect(got.find((x) => x.id === day.waiting.id)).toMatchObject({ status: "WAITING", feePaid: false });
    expect(got.find((x) => x.id === day.inConsultation.id)).toMatchObject({ status: "IN_CONSULTATION" });
    expect(JSON.stringify(got)).not.toMatch(/Paise|reason|diagnos|complaint|allerg|panel|payer/i);
  });

  it("is oldest day first, and a cursor it made continues after that row (one it did not make is 422)", async () => {
    const all = await leftOpen();
    const keys = all.map((x) => `${x.serviceDate}`);
    expect([...keys].sort()).toEqual(keys);
    const [row] = await rows(
      `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at FROM encounter WHERE id = $1`,
      [day.unpaid.id],
    );
    const cursor = encodeLeftOpenCursor("2035-08-10", row.at, day.unpaid.id);
    const after = await fo.browser.get(`/api/v1/opd/visits/left-open?cursor=${cursor}`);
    expect(after.status).toBe(200);
    expect(after.body.visits.map((x) => x.id)).not.toContain(day.unpaid.id);
    const bad = await fo.browser.get("/api/v1/opd/visits/left-open?cursor=not-one-of-mine");
    expect(bad.status).toBe(422);
    expect((await fo.browser.get("/api/v1/opd/visits/left-open?patient=Asha")).status).toBe(422);
  });

  it("needs opd.queue.read: the cashier and the doctor get 403, a signed-out caller 401", async () => {
    expect((await cashier.browser.get("/api/v1/opd/visits/left-open")).status).toBe(403);
    expect((await doctor.get("/api/v1/opd/visits/left-open")).status).toBe(403);
    expect((await new Browser(ctx.app).get("/api/v1/opd/visits/left-open")).status).toBe(401);
  });
});

describe("an earlier day's visit is not called in and its fee is not collected (C4)", () => {
  it("call-in: 409 visit_day_ended; the fee: 409 visit_day_ended; nothing changes", async () => {
    const call = await doctor.post(`/api/v1/opd/visits/${day.waiting.id}/call`, { version: day.waiting.version });
    expect(call.status).toBe(409);
    expect(call.body).toMatchObject({ code: "visit_day_ended", status: "WAITING" });
    const due = await pay(cashier.browser, day.unpaid.id, cash(day.unpaid));
    expect(due.status).toBe(409);
    expect(due.body).toMatchObject({ code: "visit_day_ended", status: "REGISTERED" });
    expect(await rows("SELECT status::text, version FROM encounter WHERE id = ANY($1::uuid[]) ORDER BY status", [[day.waiting.id, day.unpaid.id]])).toEqual([
      { status: "REGISTERED", version: 0 },
      { status: "WAITING", version: 0 },
    ]);
    expect(await rows("SELECT 1 FROM receipt WHERE encounter_id = $1", [day.unpaid.id])).toEqual([]);
  });

  it("the database refuses both too (the API's answer is first): HIS11", async () => {
    const code = async (sql, params) => {
      try {
        await owner.query("BEGIN");
        await owner.query("SELECT set_config('app.user_id', $1, true)", [w.doctor.userId]);
        await owner.query(sql, params);
        return null;
      } catch (e) {
        return e.code;
      } finally {
        await owner.query("ROLLBACK");
      }
    };
    expect(await code("UPDATE encounter SET status = 'IN_CONSULTATION', version = version + 1 WHERE id = $1", [day.waiting.id])).toBe("HIS11");
    expect(await code("UPDATE encounter SET status = 'WAITING', token_no = 99, version = version + 1 WHERE id = $1", [day.unpaid.id])).toBe("HIS11");
  });
});

describe("POST /opd/visits/:id/not-seen", () => {
  it("needs opd.visit.close: only front office; the cashier and the doctor are refused", async () => {
    expect((await closeAs(cashier.browser, day.unpaid)).status).toBe(403);
    expect((await closeAs(doctor, day.unpaid)).status).toBe(403);
    expect((await closeAs(fo.browser, { id: "f3a3b2d0-6b0d-4a43-9a7b-0f2f7d2d1c11", version: 0 })).status).toBe(404);
    expect((await closeAs(fo.browser, { id: "not-a-uuid", version: 0 })).status).toBe(422);
  });

  it("refuses a visit of today, a visit already called in or finished or cancelled (409 invalid_state with its status)", async () => {
    const today = await visit(panel()); // made on the 11th
    const t = await closeAs(fo.browser, today);
    expect(t.status).toBe(409);
    expect(t.body).toMatchObject({ code: "invalid_state", status: "WAITING" });
    for (const [v, status] of [[day.inConsultation, "IN_CONSULTATION"], [day.finished, "COMPLETED"], [day.cancelled, "CANCELLED"]]) {
      const res = await closeAs(fo.browser, { ...v, version: 99 });
      expect(res.status, status).toBe(409);
      expect(res.body, status).toMatchObject({ code: "invalid_state", status });
    }
  });

  it("refuses a reason that is too short, hidden characters, a missing version and unknown fields (422), and a stale version (409 conflict)", async () => {
    expect((await closeAs(fo.browser, day.unpaid, { reason: "no" })).status).toBe(422);
    expect((await closeAs(fo.browser, day.unpaid, { reason: "x".repeat(201) })).status).toBe(422);
    expect((await closeAs(fo.browser, day.unpaid, { status: "COMPLETED" })).status).toBe(422);
    expect((await fo.browser.post(`/api/v1/opd/visits/${day.unpaid.id}/not-seen`, { reason: "Never came back" })).status).toBe(422);
    const stale = await closeAs(fo.browser, day.unpaid, { version: 7 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("conflict");
    expect(await rows("SELECT status::text FROM encounter WHERE id = $1", [day.unpaid.id])).toEqual([{ status: "REGISTERED" }]);
  });

  it("closes an unpaid cash visit: NOT_SEEN, who and why, the fee reversed exactly once, nothing due, front office sees no amount", async () => {
    const res = await closeAs(fo.browser, day.unpaid, { reason: "  Left  before payment " });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.visit).toMatchObject({
      id: day.unpaid.id,
      status: "NOT_SEEN",
      version: 1,
      dayState: "CLOSED",
      notSeenReason: "Left before payment",
      notSeenBy: { fullName: expect.any(String) },
      notSeenAt: expect.any(String),
      fee: { status: "CANCELLED" },
      token: null,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/Paise/);
    const charges = await rows("SELECT entry_type::text AS kind, amount_paise::int AS amount FROM charge WHERE encounter_id = $1 ORDER BY entry_type", [day.unpaid.id]);
    expect(charges).toEqual([{ kind: "CHARGE", amount: w.cashPaise }, { kind: "REVERSAL", amount: w.cashPaise }]);
    const [stamp] = await rows("SELECT not_seen_by_id::text AS by, not_seen_at FROM encounter WHERE id = $1", [day.unpaid.id]);
    expect(stamp.by).toBe(fo.user.id);
    expect(stamp.not_seen_at).toBeInstanceOf(Date);
    expect(await rows("SELECT 1 FROM audit_event WHERE table_name = 'encounter' AND row_id = $1 AND action = 'UPDATE'", [day.unpaid.id])).not.toHaveLength(0);
    // Final: a second close is refused, and the same visit's GET says the same.
    const again = await closeAs(fo.browser, { ...day.unpaid, version: 1 });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "invalid_state", status: "NOT_SEEN" });
    expect(await rows("SELECT count(*)::int AS n FROM charge WHERE encounter_id = $1 AND entry_type = 'REVERSAL'", [day.unpaid.id])).toEqual([{ n: 1 }]);
    const got = await fo.browser.get(`/api/v1/opd/visits/${day.unpaid.id}`);
    expect(got.body.visit).toMatchObject({ status: "NOT_SEEN", notSeenReason: "Left before payment", dayState: "CLOSED" });
    expect((await leftOpen()).map((x) => x.id)).not.toContain(day.unpaid.id);
    // And the cashier's fee screen no longer has it.
    expect((await cashier.browser.get(`/api/v1/opd/dues`)).body.dues.map((d) => d.visitId)).not.toContain(day.unpaid.id);
  });

  it("closes a WAITING panel visit: it keeps its token, its panel charge is reversed", async () => {
    const res = await closeAs(fo.browser, day.waiting);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.visit).toMatchObject({ status: "NOT_SEEN", token: { no: day.waiting.token.no }, fee: { status: "CANCELLED" } });
    expect(await rows("SELECT entry_type::text AS kind FROM charge WHERE encounter_id = $1 ORDER BY entry_type", [day.waiting.id])).toEqual([{ kind: "CHARGE" }, { kind: "REVERSAL" }]);
  });

  it("closes a WAITING visit whose fee is paid: the receipt stays, the charge is not reversed (the refund is slice 10), the fee reads PAID", async () => {
    const res = await closeAs(fo.browser, day.paid, { version: 1 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.visit).toMatchObject({ status: "NOT_SEEN", fee: { status: "PAID", receiptId: expect.any(String) } });
    expect(await rows("SELECT entry_type::text AS kind FROM charge WHERE encounter_id = $1", [day.paid.id])).toEqual([{ kind: "CHARGE" }]);
    expect(await rows("SELECT 1 FROM receipt WHERE encounter_id = $1", [day.paid.id])).toHaveLength(1);
  });

  it("a visit stays out of the doctor's queue once not seen, and the patient can start a new visit with the same doctor today", async () => {
    const queue = await doctor.get("/api/v1/opd/queue/mine");
    expect(queue.body.visits.map((x) => x.id)).not.toContain(day.waiting.id);
    const again = await postVisit(fo.browser, day.waiting.patient.id, visitBody(w, panel()));
    expect(again.status, JSON.stringify(again.body)).toBe(201);
  });
});

describe("a consultation still open at midnight (C5)", () => {
  it("is shown as 'Doctor to finish' (status IN_CONSULTATION in the list), is not closable by front office, and its doctor finishes it the next day", async () => {
    expect((await leftOpen()).find((x) => x.id === day.inConsultation.id)).toMatchObject({ status: "IN_CONSULTATION" });
    expect((await closeAs(fo.browser, day.inConsultation)).body).toMatchObject({ code: "invalid_state", status: "IN_CONSULTATION" });
    await signVisitNote(doctor, day.inConsultation);
    await recordOutcome(doctor, { ...day.inConsultation, version: 1 });
    const done = await doctor.post(`/api/v1/opd/visits/${day.inConsultation.id}/finish`, { version: 1 });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.visit).toMatchObject({ status: "COMPLETED", dayState: "CLOSED" });
    expect((await leftOpen()).map((x) => x.id)).not.toContain(day.inConsultation.id);
  });
});
