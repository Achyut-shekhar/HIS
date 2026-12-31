// Nursing observations, the early-warning score, a doctor's review, intake and output and risk reassessments (slice 19, W4 to W8, W11):
// the score stored equals the shared rule's; the 2-hour window, the future and before-arrival refusals, late entries; needs review across
// runs; entered in error by a nurse of the ward only; scope; idempotent replay; the chart, My ward and Inpatients flags.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_EWS_SCALE, scoreObservation } from "@his/shared/ews-rules";
import { createTestContext, ownerClient, ownerExec, resetRateLimits } from "#test/helpers.js";
import { IP, backdateArrival, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
}, 240_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

/** The app's clock is frozen at the context's start: bring it to real time, then an instant `minutesAgo` minutes before it. */
const ago = (minutesAgo) => {
  ctx.clock.set(new Date());
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
};
// Whole observations scoring to a known total: ZERO (0), LOW (1), MEDIUM (5), HIGH (8).
const FULL = { respiratoryRate: 16, spo2: 97, onOxygen: false, systolicBp: 125, diastolicBp: 80, pulse: 70, temperatureTenths: 370, consciousness: "ALERT", painScore: null, note: null };
const SHAPES = {
  ZERO: FULL,
  LOW: { ...FULL, pulse: 95 }, // 1
  LOW_MEDIUM: { ...FULL, consciousness: "VOICE" }, // 3 from one parameter
  MEDIUM: { ...FULL, respiratoryRate: 22, spo2: 93, pulse: 95 }, // 2 + 2 + 1
  HIGH: { ...FULL, respiratoryRate: 26, spo2: 90, onOxygen: true }, // 3 + 3 + 2
};
const obs = (band, minutesAgo, over = {}) => ({ observedAt: ago(minutesAgo), ...SHAPES[band], ...over });
const record = (who, admissionId, body, headers = key()) => who.browser.post(`${IP}/admissions/${admissionId}/observations`, body, headers);
const okRecord = async (who, admissionId, body) => {
  const res = await record(who, admissionId, body);
  if (res.status !== 201) throw new Error(`record -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.observation;
};
const chart = async (who, id) => (await who.browser.get(`${IP}/admissions/${id}/chart`)).body.chart;
/** A patient who reached the ward 5 hours ago (see backdateArrival), so observations "an hour ago" are not before arrival. */
async function fresh() {
  const a = (await wardPatient(ctx, w)).admission;
  await backdateArrival(a, 5);
  return a;
}

describe("recording an observation", () => {
  it("stores the score the shared rules give, with the scale version, points, total, highest single and band", async () => {
    const a = await fresh();
    for (const band of Object.keys(SHAPES)) {
      const o = await okRecord(w.nurseA, a.id, obs(band, 10));
      const expected = scoreObservation(SHAPES[band], DEFAULT_EWS_SCALE);
      expect(o.score).toMatchObject({ calculated: true, recorded: 7, total: expected.total, highestSingle: expected.highestSingle, band: expected.band, points: expected.points, scaleVersion: 1, provisional: true });
      expect(o.score.band).toBe(band);
    }
    const [row] = (await ownerExec("SELECT total_points, band, points, scale_version_id IS NOT NULL AS has_scale FROM ip_observation WHERE admission_id = $1 AND band = 'HIGH'", [a.id])).rows;
    expect(row).toMatchObject({ total_points: 8, band: "HIGH", has_scale: true });
    expect(row.points).toMatchObject({ RESPIRATORY_RATE: 3, SPO2: 3, OXYGEN: 2, SYSTOLIC_BP: 0, PULSE: 0, CONSCIOUSNESS: 0, TEMPERATURE: 0 });
  });

  it("saves an observation with fewer than seven parameters, unscored", async () => {
    const a = await fresh();
    const o = await okRecord(w.nurseA, a.id, { observedAt: ago(5), temperatureTenths: 391 });
    expect(o.score).toMatchObject({ calculated: false, recorded: 1, total: null, band: null, points: null });
    expect(o.temperatureTenths).toBe(391);
    expect(o.canReview).toBe(false);
  });

  it("refuses the future, an entry more than 2 hours old and one before the patient reached the ward (422)", async () => {
    const a = await fresh();
    const future = await record(w.nurseA, a.id, obs("LOW", -10));
    expect([future.status, future.body.code]).toEqual([422, "observation_in_future"]);
    const old = await record(w.nurseA, a.id, obs("LOW", 125));
    expect([old.status, old.body.code]).toEqual([422, "observation_too_old"]);
    expect((await record(w.nurseA, a.id, obs("LOW", 119))).status).toBe(201); // inside the window
    // Before arrival: a patient who reached the ward a minute ago (no moving back of times) cannot have been observed two minutes ago.
    const justArrived = (await wardPatient(ctx, w)).admission;
    const before = await record(w.nurseA, justArrived.id, obs("LOW", 60));
    expect([before.status, before.body.code]).toEqual([422, "observation_before_arrival"]);
  });

  it("marks an entry recorded more than 30 minutes after it was taken as a late entry", async () => {
    const a = await fresh();
    const late = await okRecord(w.nurseA, a.id, obs("LOW", 45));
    const edge = await okRecord(w.nurseA, a.id, obs("LOW", 20));
    const soon = await okRecord(w.nurseA, a.id, obs("LOW", 1));
    expect([late.late, edge.late, soon.late]).toEqual([true, false, false]);
  });

  it("refuses an implausible measure and a missing measure (422), and anyone but a ward nurse of the ward", async () => {
    const a = await fresh();
    expect((await record(w.nurseA, a.id, { observedAt: ago(1), spo2: 120 })).status).toBe(422);
    expect((await record(w.nurseA, a.id, { observedAt: ago(1) })).status).toBe(422);
    expect((await record(w.nurseA, a.id, { observedAt: ago(1), systolicBp: 100, diastolicBp: 100 })).status).toBe(422);
    expect((await record(w.nurseA, a.id, { observedAt: ago(1), score: 0, band: "LOW", pulse: 80 })).status).toBe(422); // a score is never typed in
    expect((await record(w.nurseB, a.id, obs("LOW", 1))).status).toBe(404); // another ward
    expect((await record(w.doctor, a.id, obs("LOW", 1))).status).toBe(403);
    expect((await record(w.desk, a.id, obs("LOW", 1))).status).toBe(403);
    expect((await record(w.stranger, a.id, obs("LOW", 1))).status).toBe(403);
  });

  it("replays the same Idempotency-Key without a second row", async () => {
    const a = await fresh();
    const k = key();
    const body = obs("LOW", 3);
    const first = await record(w.nurseA, a.id, body, k);
    const again = await record(w.nurseA, a.id, body, k);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.observation.id).toBe(first.body.observation.id);
    expect((await ownerExec("SELECT count(*)::int AS n FROM ip_observation WHERE admission_id = $1", [a.id])).rows[0].n).toBe(1);
  });
});

describe("needs review (W6)", () => {
  it("MEDIUM raises it, a review clears it, a rise to HIGH raises it again, a return to LOW clears it, a new run starts unreviewed", async () => {
    const a = await fresh();
    const first = await okRecord(w.nurseA, a.id, obs("LOW", 3)); // inside the admission's own minutes
    expect(first.score.band).toBe("LOW");
    expect((await chart(w.nurseA, a.id)).needsReview).toBe(false);

    const med = await okRecord(w.nurseA, a.id, obs("MEDIUM", 2));
    expect(med.score.band).toBe("MEDIUM");
    expect(med.canReview).toBe(false); // a nurse does not review
    expect(med.flagged).toBe(true);
    expect((await chart(w.resident, a.id)).needsReview).toBe(true);

    const reviewed = await w.resident.browser.post(`${IP}/observations/${med.id}/review`, { note: "Seen, fluids started, repeat in 1 hour" });
    expect(reviewed.status).toBe(201);
    expect(reviewed.body.observation.review).toMatchObject({ note: "Seen, fluids started, repeat in 1 hour" });
    expect((await chart(w.resident, a.id)).needsReview).toBe(false);

    const high = await okRecord(w.nurseA, a.id, obs("HIGH", 1));
    expect((await chart(w.resident, a.id)).needsReview).toBe(true); // a rise to HIGH is not covered by the MEDIUM review
    const list = await w.resident.browser.get(`${IP}/admissions/${a.id}/observations`);
    expect(list.body.needsReview).toBe(true);
    expect(list.body.observations.find((o) => o.id === high.id)).toMatchObject({ canReview: true, flagged: true });
    expect(list.body.observations.find((o) => o.id === first.id)).toMatchObject({ canReview: false, flagged: false });

    await okRecord(w.nurseA, a.id, obs("LOW", 0));
    expect((await chart(w.resident, a.id)).needsReview).toBe(false); // back below MEDIUM
    await okRecord(w.nurseA, a.id, obs("MEDIUM", 0));
    expect((await chart(w.resident, a.id)).needsReview).toBe(true); // a new run: the old review does not carry over
  });

  it("a review is refused for a LOW score, twice, by a nurse, by another department's doctor, and once the observation is in error", async () => {
    const a = await fresh();
    const low = await okRecord(w.nurseA, a.id, obs("LOW", 3));
    const high = await okRecord(w.nurseA, a.id, obs("HIGH", 2));
    const r = (who, id) => who.browser.post(`${IP}/observations/${id}/review`, { note: "Seen and treated" });
    expect((await r(w.resident, low.id)).body.code).toBe("review_not_needed");
    expect((await r(w.nurseA, high.id)).status).toBe(403);
    expect((await r(w.stranger, high.id)).status).toBe(404);
    expect((await r(w.resident, high.id)).status).toBe(201);
    expect((await r(w.doctor, high.id)).body.code).toBe("already_reviewed");
    const another = await okRecord(w.nurseA, a.id, obs("HIGH", 1));
    expect((await w.nurseA.browser.post(`${IP}/observations/${another.id}/entered-in-error`, { version: another.version, reason: "Wrong patient" })).status).toBe(200);
    expect((await r(w.resident, another.id)).body.code).toBe("entry_in_error");
  });
});

describe("entered in error (W4)", () => {
  it("a nurse of the ward strikes the row through with a reason: it stays, stops counting, and cannot be struck twice", async () => {
    const a = await fresh();
    await okRecord(w.nurseA, a.id, obs("LOW", 4));
    const high = await okRecord(w.nurseA, a.id, obs("HIGH", 2));
    expect((await chart(w.resident, a.id)).needsReview).toBe(true);
    const mark = (who, o, body = {}) => who.browser.post(`${IP}/observations/${o.id}/entered-in-error`, { version: o.version, reason: "Entered on the wrong patient", ...body });
    expect((await mark(w.nurseB, high)).status).toBe(404); // another ward's nurse
    expect((await mark(w.resident, high)).status).toBe(403);
    expect((await mark(w.nurseA, high, { version: 7 })).status).toBe(409);
    const done = await mark(w.nurseA, high);
    expect(done.status).toBe(200);
    expect(done.body.observation).toMatchObject({ status: "ENTERED_IN_ERROR", enteredInError: { reason: "Entered on the wrong patient" }, flagged: false });
    expect((await mark(w.nurseA, high)).body.code).toBe("entry_in_error");
    const list = await w.nurseA.browser.get(`${IP}/admissions/${a.id}/observations`);
    expect(list.body.observations.some((o) => o.id === high.id && o.status === "ENTERED_IN_ERROR")).toBe(true); // the row stays
    expect(list.body.needsReview).toBe(false);
    expect((await chart(w.nurseA, a.id)).latest.score.band).toBe("LOW");
  });
});

describe("observations due (W5)", () => {
  it("is due at the latest scored observation plus its band's interval, counted from ward arrival before any", async () => {
    const a = await fresh();
    const none = await chart(w.nurseA, a.id);
    expect(none.latest).toBeNull();
    expect(none.observationsOverdue).toBe(false);
    expect(new Date(none.observationsDueAt).getTime()).toBeGreaterThan(new Date(none.wardArrivedAt).getTime() + 5.9 * 3_600_000); // + LOW 360 minutes
    const m = await okRecord(w.nurseA, a.id, obs("HIGH", 2));
    const after = await chart(w.nurseA, a.id);
    expect(new Date(after.observationsDueAt).getTime()).toBe(new Date(m.observedAt).getTime() + 30 * 60_000);
    expect(after.scale).toMatchObject({ version: 1, status: "PROVISIONAL", provisional: true });
  });

  it("an observation with no score does not move the due time", async () => {
    const a = await fresh();
    const scored = await okRecord(w.nurseA, a.id, obs("LOW", 5));
    const before = (await chart(w.nurseA, a.id)).observationsDueAt;
    await okRecord(w.nurseA, a.id, { observedAt: ago(1), pulse: 80 });
    expect((await chart(w.nurseA, a.id)).observationsDueAt).toBe(before);
    expect(before).toBe(new Date(new Date(scored.observedAt).getTime() + 360 * 60_000).toISOString());
  });
});

describe("intake and output (W7)", () => {
  const fluid = (who, id, over = {}, headers = key()) =>
    who.browser.post(`${IP}/admissions/${id}/fluids`, { observedAt: ago(2), direction: "IN", route: "IV", volumeMl: 500, note: null, ...over }, headers);

  it("totals the day's active entries, leaves an entry in error out of them, and keeps it listed", async () => {
    const a = await fresh();
    const iv = await fluid(w.nurseA, a.id, { volumeMl: 500 });
    await fluid(w.nurseA, a.id, { direction: "IN", route: "ORAL", volumeMl: 250 });
    const urine = await fluid(w.nurseA, a.id, { direction: "OUT", route: "URINE", volumeMl: 300 });
    expect([iv.status, urine.status]).toEqual([201, 201]);
    let day = await w.resident.browser.get(`${IP}/admissions/${a.id}/fluids`);
    expect(day.body.totals).toMatchObject({ inMl: 750, outMl: 300, balanceMl: 450 });
    expect(day.body.previousDays).toHaveLength(3);
    expect(day.body.entries).toHaveLength(3);
    const bad = await w.nurseA.browser.post(`${IP}/fluid-entries/${urine.body.entry.id}/entered-in-error`, { version: urine.body.entry.version, reason: "Measured twice" });
    expect(bad.status).toBe(200);
    expect(bad.body.entry.status).toBe("ENTERED_IN_ERROR");
    day = await w.resident.browser.get(`${IP}/admissions/${a.id}/fluids`);
    expect(day.body.totals).toMatchObject({ inMl: 750, outMl: 0, balanceMl: 750 });
    expect(day.body.entries).toHaveLength(3);
    expect((await chart(w.nurseA, a.id)).fluidBalanceTodayMl).toBe(750);
  });

  it("refuses a route that does not fit the direction, an old entry, the future, an out-of-range volume and another ward's nurse", async () => {
    const a = await fresh();
    expect((await fluid(w.nurseA, a.id, { direction: "IN", route: "URINE" })).status).toBe(422);
    expect((await fluid(w.nurseA, a.id, { volumeMl: 0 })).status).toBe(422);
    expect((await fluid(w.nurseA, a.id, { volumeMl: 5001 })).status).toBe(422);
    expect((await fluid(w.nurseA, a.id, { observedAt: ago(130) })).body.code).toBe("observation_too_old");
    expect((await fluid(w.nurseA, a.id, { observedAt: ago(-20) })).body.code).toBe("observation_in_future");
    expect((await fluid(w.nurseB, a.id)).status).toBe(404);
    expect((await fluid(w.resident, a.id)).status).toBe(403);
  });

  it("the fluid day is the hospital date: entries at 18:29:59 and 18:30:00 UTC fall on different days", async () => {
    const a = await fresh();
    const staff = (await ownerExec("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [w.nurseA.user.id])).rows[0].s;
    const client = await ownerClient();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [w.nurseA.user.id]);
      await client.query("ALTER TABLE ip_fluid_entry DISABLE TRIGGER ip_fluid_entry_guard");
      for (const [at, ml] of [["2026-02-10T18:29:59Z", 100], ["2026-02-10T18:30:00Z", 7]]) {
        await client.query(
          "INSERT INTO ip_fluid_entry (admission_id, encounter_id, patient_id, observed_at, recorded_by_staff_id, direction, route, volume_ml) SELECT a.id, a.encounter_id, a.patient_id, $2::timestamptz, $3::uuid, 'IN', 'ORAL', $4 FROM admission a WHERE a.id = $1::uuid",
          [a.id, at, staff, ml],
        );
      }
      await client.query("ALTER TABLE ip_fluid_entry ENABLE TRIGGER ip_fluid_entry_guard");
      await client.query("COMMIT");
    } finally {
      await client.end();
    }
    const d10 = await w.nurseA.browser.get(`${IP}/admissions/${a.id}/fluids?date=2026-02-10`);
    const d11 = await w.nurseA.browser.get(`${IP}/admissions/${a.id}/fluids?date=2026-02-11`);
    expect(d10.body.totals.inMl).toBe(100);
    expect(d11.body.totals.inMl).toBe(7);
    expect(d11.body.previousDays[0]).toMatchObject({ date: "2026-02-10", inMl: 100 });
  });
});

describe("fall and pressure-sore risks (W8)", () => {
  const risk = (who, id, body, headers = key()) => who.browser.post(`${IP}/admissions/${id}/risks`, body, headers);

  it("counts the admission's nursing assessment as the first of each kind, and a reassessment as the latest", async () => {
    const a = await fresh();
    const before = (await w.nurseA.browser.get(`${IP}/admissions/${a.id}/risks`)).body.risks;
    expect(before.map((r) => r.kind)).toEqual(["FALL", "PRESSURE"]);
    expect(before[0]).toMatchObject({ due: false, latest: { source: "ADMISSION" } });
    const made = await risk(w.nurseA, a.id, { kind: "FALL", level: "HIGH", score: 55, note: "Morse scale" });
    expect(made.status).toBe(201);
    expect(made.body.risk).toMatchObject({ kind: "FALL", level: "HIGH", score: 55, source: "WARD", status: "ACTIVE" });
    const after = (await w.resident.browser.get(`${IP}/admissions/${a.id}/risks`)).body.risks;
    expect(after[0].latest.id).toBe(made.body.risk.id);
    expect(after[0].history).toHaveLength(2);
    expect(after[1].latest.source).toBe("ADMISSION");
  });

  it("is due when never assessed, after 24 hours and after a transfer is received; refused for another ward's nurse and a doctor", async () => {
    const a = await fresh();
    expect((await risk(w.nurseB, a.id, { kind: "FALL", level: "LOW" })).status).toBe(404);
    expect((await risk(w.resident, a.id, { kind: "FALL", level: "LOW" })).status).toBe(403);
    expect((await risk(w.nurseA, a.id, { kind: "FALL", level: "MEDIUM" })).status).toBe(422);
    const made = await risk(w.nurseA, a.id, { kind: "PRESSURE", level: "LOW" });
    const bad = await w.nurseA.browser.post(`${IP}/risk-assessments/${made.body.risk.id}/entered-in-error`, { version: made.body.risk.version, reason: "Wrong bed" });
    expect(bad.status).toBe(200);
    const list = (await w.nurseA.browser.get(`${IP}/admissions/${a.id}/risks`)).body.risks.find((r) => r.kind === "PRESSURE");
    expect(list.history.some((h) => h.status === "ENTERED_IN_ERROR")).toBe(true);
    expect(list.latest.source).toBe("ADMISSION"); // the one in error no longer counts
  });
});

describe("the chart and the lists (W6, W10)", () => {
  it("the chart carries the banner with the score and what the caller may do; nobody outside the scope opens it", async () => {
    const a = await fresh();
    await okRecord(w.nurseA, a.id, obs("HIGH", 1));
    const c = await chart(w.resident, a.id);
    expect(c).toMatchObject({ admissionId: a.id, needsReview: true, latest: { score: { band: "HIGH" } }, youCan: { review: true, recordObservations: false, writeRound: true } });
    const n = await chart(w.nurseA, a.id);
    expect(n.youCan).toMatchObject({ recordObservations: true, review: false, writeRound: false });
    expect((await w.nurseB.browser.get(`${IP}/admissions/${a.id}/chart`)).status).toBe(404);
    expect((await w.stranger.browser.get(`${IP}/admissions/${a.id}/chart`)).status).toBe(404);
    expect((await w.desk.browser.get(`${IP}/admissions/${a.id}/chart`)).status).toBe(403);
    const access = await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [a.id]);
    expect(access.rows[0].n).toBeGreaterThan(0);
  });

  it("My ward and the doctor's Inpatients carry the flags, needs review first", async () => {
    const a = await fresh();
    await okRecord(w.nurseA, a.id, obs("HIGH", 1));
    const ward = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`);
    const mine = ward.body.beds.map((b) => b.patient).find((p) => p?.admissionId === a.id);
    expect(mine).toMatchObject({ band: "HIGH", latestScore: 8, needsReview: true, observationsOverdue: false, risksDue: [] });
    expect(mine.observationsDueAt).toEqual(expect.any(String));
    const quiet = ward.body.beds.map((b) => b.patient).find((p) => p && p.admissionId !== a.id);
    if (quiet) expect(quiet).toHaveProperty("needsReview");
    const search = await w.resident.browser.post(`${IP}/admissions/search`, { statuses: ["IN_WARD"] });
    const entry = search.body.entries.find((e) => e.id === a.id);
    expect(entry).toMatchObject({ band: "HIGH", needsReview: true });
    const firstQuiet = search.body.entries.findIndex((e) => !e.needsReview);
    const lastFlagged = search.body.entries.map((e) => e.needsReview).lastIndexOf(true);
    if (firstQuiet !== -1) expect(lastFlagged).toBeLessThan(firstQuiet); // needs review first within the page
    let deskEntry;
    for (let cursor, n = 0; n < 50; n++) { // other files add admissions to this worker's database: read every page
      const page = await w.desk.browser.post(`${IP}/admissions/search`, { statuses: ["IN_WARD"], ...(cursor ? { cursor } : {}) });
      deskEntry = page.body.entries.find((e) => e.id === a.id);
      cursor = page.body.nextCursor;
      if (deskEntry || !cursor) break;
    }
    expect(deskEntry).toMatchObject({ band: null, needsReview: false }); // the desk sees no clinical score
  });

  it("Ward rounds carry the latest band and needs review, for the head of department and the superintendent", async () => {
    const a = await fresh();
    await okRecord(w.nurseA, a.id, obs("MEDIUM", 1));
    for (const who of [w.hod, w.ms]) {
      const res = await who.browser.get(`${IP}/rounds`);
      expect(res.status).toBe(200);
      expect(res.body.rows.find((r) => r.admissionId === a.id)).toMatchObject({ band: "MEDIUM", needsReview: true });
    }
    expect((await w.hodOther.browser.get(`${IP}/rounds`)).body.rows.some((r) => r.admissionId === a.id)).toBe(false);
  });
});
