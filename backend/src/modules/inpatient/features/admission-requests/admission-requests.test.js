// Admission requests through the API (spec slice 7): the desk's list (urgent
// first, then oldest, with the waiting time), one request (an access row), and
// the desk's two steps, each once. Each route with a permitted user, one
// without and a guessed id.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { consultVisit, doctorIn, opdWorld, openSession, recordOutcome } from "#test/opd-fixtures.js";

const API = "/api/v1/inpatient/admission-requests";
let ctx;
let w;
let desk;
let nurse;
let consultant;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await opdWorld(ctx);
  desk = await loginAs(ctx, { roles: ["admission_desk"] });
  nurse = await loginAs(ctx, { roles: ["opd_nurse"] });
  consultant = await doctorIn(ctx, w.department.id);
  expect((await openSession(w.cashier.browser)).status).toBe(201);
});

afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

/** A request raised by a visit's outcome: { id, patient, visit }. */
async function raise(over = {}) {
  const c = await consultVisit(ctx, w);
  const outcome = await recordOutcome(c.doctor.browser, c.visit, {
    kind: "ADMISSION",
    admission: { departmentId: w.department.id, consultantStaffId: consultant.staffId, wardType: "ICU", urgency: "ROUTINE", diagnosisCode: "J18.9", note: "Needs oxygen", ...over },
  });
  return { id: outcome.admission.id, patient: c.patient, visit: c.visit };
}

describe("GET /inpatient/admission-requests", () => {
  it("lists waiting requests urgent first, then oldest, with the patient, the diagnosis and the waiting time", async () => {
    const a = await raise();
    const b = await raise({ urgency: "URGENT" });
    const c = await raise();
    ctx.clock.advance(90 * 60_000);
    try {
      const res = await desk.browser.get(API);
      expect(res.status).toBe(200);
      const mine = res.body.requests.filter((r) => [a.id, b.id, c.id].includes(r.id));
      expect(mine.map((r) => r.id)).toEqual([b.id, a.id, c.id]);
      expect(mine[1]).toEqual({
        id: a.id,
        version: 0,
        status: "REQUESTED",
        patient: { id: a.patient.id, uhid: a.patient.uhid, fullName: a.patient.fullName, ageText: expect.any(String), sex: "FEMALE" },
        department: { id: w.department.id, name: w.department.name },
        consultant: { staffId: consultant.staffId, fullName: expect.any(String) },
        wardType: "ICU",
        urgency: "ROUTINE",
        diagnosis: { code: "J18.9", text: "Pneumonia, unspecified" },
        requestedAt: expect.any(String),
        waitingMinutes: expect.any(Number),
        source: "OPD",
      });
      expect(mine[1].waitingMinutes).toBeGreaterThanOrEqual(89);
      expect(mine[1].waitingMinutes).toBeLessThan(95);
    } finally {
      ctx.clock.advance(-90 * 60_000);
    }
  });

  it("is for the admission desk: the doctor, the nurse, front office and the cashier get 403; a bad status is 422", async () => {
    for (const who of [w.doctor, nurse, w.frontOffice, w.cashier]) expect((await who.browser.get(API)).status).toBe(403);
    expect((await desk.browser.get(`${API}?status=DONE`)).status).toBe(422);
    expect((await desk.browser.get(`${API}?status=CANCELLED`)).status).toBe(200);
  });
});

describe("GET /inpatient/admission-requests/:id", () => {
  it("shows the request with its note and logs an access; a guessed id is 404; others are 403", async () => {
    const a = await raise();
    const res = await desk.browser.get(`${API}/${a.id}`);
    expect(res.status).toBe(200);
    expect(res.body.request).toMatchObject({ id: a.id, note: "Needs oxygen", handledAt: null, handledBy: null, externalIpNumber: null, cancelReason: null });
    const n = (await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'admission_request' AND row_id = $1 AND action = 'ACCESS'", [a.id])).rows[0].n;
    expect(n).toBe(1);
    expect((await desk.browser.get(`${API}/${randomUUID()}`)).status).toBe(404);
    expect((await desk.browser.get(`${API}/not-a-uuid`)).status).toBe(422);
    expect((await w.doctor.browser.get(`${API}/${a.id}`)).status).toBe(403);
  });
});

describe("admitted and cancel", () => {
  it("records Admitted with the old system's IP number and stops the clock; it cannot be handled again", async () => {
    const a = await raise();
    const res = await desk.browser.post(`${API}/${a.id}/admitted`, { version: 0, externalIpNumber: "IP/2026/118" });
    expect(res.status).toBe(200);
    expect(res.body.request).toMatchObject({ status: "ADMITTED_EXTERNALLY", version: 1, externalIpNumber: "IP/2026/118", handledAt: expect.any(String), handledBy: { displayName: expect.any(String) } });
    const wait = res.body.request.waitingMinutes;
    ctx.clock.advance(60 * 60_000);
    try {
      expect((await desk.browser.get(`${API}/${a.id}`)).body.request.waitingMinutes).toBeLessThanOrEqual(wait + 1);
    } finally {
      ctx.clock.advance(-60 * 60_000);
    }
    expect((await desk.browser.post(`${API}/${a.id}/admitted`, { version: 1 })).body).toMatchObject({ code: "invalid_state", status: "ADMITTED_EXTERNALLY" });
    expect((await desk.browser.post(`${API}/${a.id}/cancel`, { version: 1, reason: "Declined" })).body).toMatchObject({ code: "invalid_state" });
    expect((await desk.browser.get(`${API}`)).body.requests.map((r) => r.id)).not.toContain(a.id);
    expect((await desk.browser.get(`${API}?status=ADMITTED_EXTERNALLY`)).body.requests.map((r) => r.id)).toContain(a.id);
  });

  it("cancels with a reason; a stale version is a conflict; a short reason is 422", async () => {
    const a = await raise();
    expect((await desk.browser.post(`${API}/${a.id}/cancel`, { version: 5, reason: "Patient declined" })).body).toMatchObject({ code: "conflict" });
    expect((await desk.browser.post(`${API}/${a.id}/cancel`, { version: 0, reason: "no" })).status).toBe(422);
    const res = await desk.browser.post(`${API}/${a.id}/cancel`, { version: 0, reason: "Patient declined" });
    expect(res.body.request).toMatchObject({ status: "CANCELLED", cancelReason: "Patient declined", externalIpNumber: null });
    expect((await desk.browser.post(`${API}/${a.id}/admitted`, { version: 1 })).status).toBe(409);
  });

  it("needs the handle permission; a guessed id is 404; unknown fields are 422", async () => {
    const a = await raise();
    for (const who of [w.doctor, nurse, w.frontOffice]) {
      expect((await who.browser.post(`${API}/${a.id}/admitted`, { version: 0 })).status).toBe(403);
      expect((await who.browser.post(`${API}/${a.id}/cancel`, { version: 0, reason: "Declined" })).status).toBe(403);
    }
    expect((await desk.browser.post(`${API}/${randomUUID()}/admitted`, { version: 0 })).status).toBe(404);
    expect((await desk.browser.post(`${API}/${a.id}/admitted`, { version: 0, status: "CANCELLED" })).status).toBe(422);
    expect((await ownerExec("SELECT status::text AS s FROM admission_request WHERE id = $1", [a.id])).rows[0].s).toBe("REQUESTED");
  });
});
