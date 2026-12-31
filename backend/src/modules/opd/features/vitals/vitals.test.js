// OPD vitals API (spec slice 4, C1-C3/C9): worklist, provisional ranges,
// adult vs under-18 flags, °F to °C conversion, BMI, entered in error clearing
// doctor queue flag, ACCESS audit rows, and permission boundaries.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { toDbDate } from "#platform/db/dates.js";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { createPatient, opdWorld, postVisit, recordOutcome, signVisitNote, visitBody } from "#test/opd-fixtures.js";

let ctx;
let w;
let nurse;

beforeAll(async () => {
  ctx = await createTestContext();
  w = await opdWorld(ctx);
  nurse = await loginAs(ctx, { roles: ["opd_nurse"] });
});

afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

async function waitingVisit(overPatient = {}) {
  const patient = await createPatient(ctx.prisma, overPatient);
  const res = await postVisit(
    w.frontOffice.browser,
    patient.id,
    visitBody(w, { payer: { kind: "PANEL", priceListId: w.panel.id, reference: "VIT1" } }),
  );
  expect(res.status).toBe(201);
  return res.body.visit;
}

describe("OPD vitals API", () => {
  it("nurse records adult vitals (°F -> °C, BMI, flags vs v1 PROVISIONAL), doctor sees vitalsFlagged, entered in error clears it", async () => {
    const visit = await waitingVisit({ birthDate: toDbDate("1985-05-01") });

    // Front office and cashier get 403 on vitals routes.
    for (const b of [w.frontOffice.browser, w.cashier.browser]) {
      expect((await b.get("/api/v1/opd/vitals/worklist")).status).toBe(403);
      expect((await b.get(`/api/v1/opd/visits/${visit.id}/vitals`)).status).toBe(403);
      expect((await b.post(`/api/v1/opd/visits/${visit.id}/vitals`, { pulse: 72 }, { "Idempotency-Key": randomUUID() })).status).toBe(403);
    }

    // Worklist shows waiting visit with vitals.count 0.
    const wl1 = await nurse.browser.get("/api/v1/opd/vitals/worklist");
    expect(wl1.status).toBe(200);
    expect(wl1.body.rangeSet).toMatchObject({ version: 1, status: "PROVISIONAL" });
    const row1 = wl1.body.doctors.flatMap((d) => d.visits).find((v) => v.id === visit.id);
    expect(row1.vitals).toEqual({ count: 0, lastRecordedAt: null, outOfRange: false, noRange: false });

    // GET visit vitals writes ACCESS row on encounter.
    const g1 = await nurse.browser.get(`/api/v1/opd/visits/${visit.id}/vitals`);
    expect(g1.status).toBe(200);
    expect(g1.body.rangeSet).toMatchObject({ version: 1, status: "PROVISIONAL" });
    expect(g1.body.ranges).toMatchObject({ TEMPERATURE: { low: 36.1, high: 37.2 }, PULSE: { low: 60, high: 100 } });
    const { rows: accessRows } = await ownerExec(
      "SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'encounter' AND row_id = $1 AND action = 'ACCESS' AND user_id = $2",
      [visit.id, nurse.user.id],
    );
    expect(accessRows[0].n).toBeGreaterThanOrEqual(1);

    // Record out-of-range vitals: 101.0 F -> 38.3 C (HIGH), height 170 cm + weight 70 kg -> BMI 24.2 (NORMAL).
    const key = randomUUID();
    const rec = await nurse.browser.post(
      `/api/v1/opd/visits/${visit.id}/vitals`,
      {
        heightCm: 170,
        weightKg: 70,
        systolic: 120,
        diastolic: 80,
        pulse: 78,
        temperature: { value: 101.0, unit: "F" },
        spo2: 98,
      },
      { "Idempotency-Key": key },
    );
    expect(rec.status, JSON.stringify(rec.body)).toBe(201);
    expect(rec.body.vitals).toMatchObject({
      heightCm: 170,
      weightKg: 70,
      bmi: 24.2,
      temperatureC: 38.3,
      flags: { BMI: "NORMAL", SYSTOLIC: "NORMAL", DIASTOLIC: "NORMAL", PULSE: "NORMAL", TEMPERATURE: "HIGH", SPO2: "NORMAL" },
      rangeSet: { version: 1, status: "PROVISIONAL" },
      status: "ACTIVE",
    });

    // Doctor's queue shows vitalsFlagged: true.
    const q1 = await w.doctor.browser.get("/api/v1/opd/queue/mine");
    expect(q1.body.visits.find((v) => v.id === visit.id).vitalsFlagged).toBe(true);

    // Mark entered in error -> vitalsFlagged clears; record normal vitals -> count 1, outOfRange false.
    const vId = rec.body.vitals.id;
    const errRes = await nurse.browser.post(`/api/v1/opd/vitals/${vId}/entered-in-error`, { reason: "Wrong thermometer", version: 0 });
    expect(errRes.status).toBe(200);
    expect(errRes.body.vitals.status).toBe("ENTERED_IN_ERROR");
    expect((await w.doctor.browser.get("/api/v1/opd/queue/mine")).body.visits.find((v) => v.id === visit.id).vitalsFlagged).toBe(false);

    const normal = await nurse.browser.post(
      `/api/v1/opd/visits/${visit.id}/vitals`,
      { temperature: { value: 36.6, unit: "C" } },
      { "Idempotency-Key": randomUUID() },
    );
    expect(normal.status).toBe(201);
    expect(normal.body.vitals.flags).toEqual({ TEMPERATURE: "NORMAL" });
  });

  it("wrong vitals can be marked entered in error after the visit is finished, but no new vitals are recorded (finding 8)", async () => {
    const visit = await waitingVisit({ birthDate: toDbDate("1985-05-01") });
    const rec = await nurse.browser.post(`/api/v1/opd/visits/${visit.id}/vitals`, { pulse: 72 }, { "Idempotency-Key": randomUUID() });
    expect(rec.status).toBe(201);
    expect((await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/call`, { version: visit.version })).status).toBe(200);
    await signVisitNote(w.doctor.browser, { ...visit, version: visit.version + 1 });
    await recordOutcome(w.doctor.browser, visit);
    const fin = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/finish`, { version: visit.version + 1 });
    expect(fin.body.visit.status).toBe("COMPLETED");
    expect((await nurse.browser.post(`/api/v1/opd/visits/${visit.id}/vitals`, { pulse: 80 }, { "Idempotency-Key": randomUUID() })).status).toBe(409);
    const err = await nurse.browser.post(`/api/v1/opd/vitals/${rec.body.vitals.id}/entered-in-error`, { reason: "Wrong patient", version: 0 });
    expect(err.status, JSON.stringify(err.body)).toBe(200);
    expect(err.body.vitals.status).toBe("ENTERED_IN_ERROR");
  });

  it("under-18 patient gets NO_RANGE flags, never false NORMAL, and guessed visit returns 404", async () => {
    const today = hospitalDate(ctx.clock.now());
    const childDob = addDays(today, -365 * 10);
    const visit = await waitingVisit({ birthDate: toDbDate(childDob) });
    const g = await nurse.browser.get(`/api/v1/opd/visits/${visit.id}/vitals`);
    expect(g.body.ranges).toEqual({});
    const rec = await nurse.browser.post(`/api/v1/opd/visits/${visit.id}/vitals`, { pulse: 90 }, { "Idempotency-Key": randomUUID() });
    expect(rec.status).toBe(201);
    expect(rec.body.vitals.flags).toEqual({ PULSE: "NO_RANGE" });
    // Finding 7: a child's vitals are not "normal" in the worklist or the doctor's queue.
    const wl = await nurse.browser.get("/api/v1/opd/vitals/worklist");
    expect(wl.body.doctors.flatMap((d) => d.visits).find((v) => v.id === visit.id).vitals).toMatchObject({ count: 1, outOfRange: false, noRange: true });
    const mine = await w.doctor.browser.get("/api/v1/opd/queue/mine");
    expect(mine.body.visits.find((v) => v.id === visit.id)).toMatchObject({ vitalsFlagged: false, vitalsNoRange: true });
    // Finding 6: once vitals exist the read is logged against the vitals row itself.
    await nurse.browser.get(`/api/v1/opd/visits/${visit.id}/vitals`);
    const { rows: vAccess } = await ownerExec(
      "SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'vitals' AND row_id = $1 AND action = 'ACCESS' AND user_id = $2",
      [rec.body.vitals.id, nurse.user.id],
    );
    expect(vAccess[0].n).toBe(1);
    expect((await nurse.browser.get(`/api/v1/opd/visits/${randomUUID()}/vitals`)).status).toBe(404);
    expect((await nurse.browser.post(`/api/v1/opd/vitals/${randomUUID()}/entered-in-error`, { reason: "Typo", version: 0 })).status).toBe(404);
    expect((await nurse.browser.post(`/api/v1/opd/visits/${visit.id}/vitals`, { systolic: 90, diastolic: 100 }, { "Idempotency-Key": randomUUID() })).body.code).toBe(PROBLEM.VALIDATION_FAILED);
  });
});
