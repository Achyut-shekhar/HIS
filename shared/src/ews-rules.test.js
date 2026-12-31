import { describe, expect, it } from "vitest";
import {
  bandFor,
  currentRun,
  DEFAULT_EWS_SCALE,
  fluidDayTotals,
  fluidSummary,
  isLateEntry,
  needsReview,
  notSeenToday,
  observationsDue,
  observedAtProblem,
  pointsFor,
  riskReassessmentDue,
  roundDueInstant,
  scoreNotCalculatedText,
  scoreObservation,
} from "./ews-rules.js";

const NORMAL = { respiratoryRate: 16, spo2: 98, onOxygen: false, systolicBp: 120, pulse: 70, consciousness: "ALERT", temperatureTenths: 370 };
const KEY = { respiratoryRate: "RESPIRATORY_RATE", spo2: "SPO2", systolicBp: "SYSTOLIC_BP", pulse: "PULSE", temperatureTenths: "TEMPERATURE" };

// Every boundary of the W5 table: [field, value, points]. Each edge is tested on both sides.
const EDGES = [
  ["respiratoryRate", 8, 3], ["respiratoryRate", 9, 1], ["respiratoryRate", 11, 1], ["respiratoryRate", 12, 0], ["respiratoryRate", 20, 0], ["respiratoryRate", 21, 2], ["respiratoryRate", 24, 2], ["respiratoryRate", 25, 3],
  ["spo2", 91, 3], ["spo2", 92, 2], ["spo2", 93, 2], ["spo2", 94, 1], ["spo2", 95, 1], ["spo2", 96, 0],
  ["systolicBp", 90, 3], ["systolicBp", 91, 2], ["systolicBp", 100, 2], ["systolicBp", 101, 1], ["systolicBp", 110, 1], ["systolicBp", 111, 0], ["systolicBp", 219, 0], ["systolicBp", 220, 3],
  ["pulse", 40, 3], ["pulse", 41, 1], ["pulse", 50, 1], ["pulse", 51, 0], ["pulse", 90, 0], ["pulse", 91, 1], ["pulse", 110, 1], ["pulse", 111, 2], ["pulse", 130, 2], ["pulse", 131, 3],
  ["temperatureTenths", 350, 3], ["temperatureTenths", 351, 1], ["temperatureTenths", 360, 1], ["temperatureTenths", 361, 0], ["temperatureTenths", 380, 0], ["temperatureTenths", 381, 1], ["temperatureTenths", 390, 1], ["temperatureTenths", 391, 2],
];

describe("scoring against the version 1 table, every edge on both sides", () => {
  it.each(EDGES)("%s = %i scores %i", (field, value, points) => {
    const s = scoreObservation({ ...NORMAL, [field]: value });
    expect(s.points[KEY[field]]).toBe(points);
    expect(s.total).toBe(points);
    expect(s.calculated).toBe(true);
  });

  it("scores oxygen 2 and air 0, and any consciousness but alert 3", () => {
    expect(scoreObservation({ ...NORMAL, onOxygen: true }).points.OXYGEN).toBe(2);
    expect(scoreObservation(NORMAL).points.OXYGEN).toBe(0);
    for (const c of ["NEW_CONFUSION", "VOICE", "PAIN", "UNRESPONSIVE"]) expect(scoreObservation({ ...NORMAL, consciousness: c }).points.CONSCIOUSNESS).toBe(3);
    expect(scoreObservation(NORMAL).points.CONSCIOUSNESS).toBe(0);
  });

  it("a normal observation is ZERO and the version is recorded", () => {
    expect(scoreObservation(NORMAL)).toMatchObject({ total: 0, highestSingle: 0, band: "ZERO", recorded: 7, scaleVersion: 1 });
  });

  it("is null and unscored with fewer than seven parameters, saying how many", () => {
    const { temperatureTenths: _t, ...six } = NORMAL;
    const s = scoreObservation(six);
    expect(s).toMatchObject({ calculated: false, recorded: 6, points: null, total: null, highestSingle: null, band: null });
    expect(scoreNotCalculatedText(6)).toBe("Score not calculated (6 of 7 recorded)");
    expect(scoreObservation({ temperatureTenths: 380 }).recorded).toBe(1);
    expect(scoreObservation({ ...NORMAL, onOxygen: null }).calculated).toBe(false);
    expect(scoreObservation({ ...NORMAL, consciousness: undefined }).calculated).toBe(false);
  });

  it("refuses a value no band covers", () => {
    expect(() => pointsFor("PULSE", 70.5)).toThrow(RangeError);
    expect(() => pointsFor("PULSE", 70, { ...DEFAULT_EWS_SCALE, bands: [] })).toThrow(RangeError);
  });

  it("scores against a scale given as data", () => {
    const strict = { ...DEFAULT_EWS_SCALE, version: 2, bands: DEFAULT_EWS_SCALE.bands.map((b) => (b.parameter === "PULSE" && b.points === 0 ? { ...b, points: 1 } : b)) };
    expect(scoreObservation(NORMAL, strict)).toMatchObject({ total: 1, band: "LOW", scaleVersion: 2 });
  });
});

describe("bands", () => {
  it("ZERO, LOW, LOW_MEDIUM, MEDIUM and HIGH at their edges", () => {
    expect(bandFor(0, 0)).toBe("ZERO");
    expect(bandFor(1, 1)).toBe("LOW");
    expect(bandFor(4, 2)).toBe("LOW");
    expect(bandFor(3, 3)).toBe("LOW_MEDIUM");
    expect(bandFor(4, 3)).toBe("LOW_MEDIUM");
    expect(bandFor(5, 2)).toBe("MEDIUM");
    expect(bandFor(5, 3)).toBe("MEDIUM");
    expect(bandFor(6, 3)).toBe("MEDIUM");
    expect(bandFor(7, 3)).toBe("HIGH");
    expect(bandFor(7, 2)).toBe("HIGH");
    expect(bandFor(20, 3)).toBe("HIGH");
  });

  it("a whole observation lands in the right band", () => {
    expect(scoreObservation({ ...NORMAL, pulse: 131 }).band).toBe("LOW_MEDIUM");
    expect(scoreObservation({ ...NORMAL, respiratoryRate: 22, spo2: 93, onOxygen: true }).band).toBe("MEDIUM"); // 2 + 2 + 2
    expect(scoreObservation({ ...NORMAL, respiratoryRate: 26, spo2: 90, onOxygen: true }).band).toBe("HIGH"); // 3 + 3 + 2
    expect(scoreObservation({ ...NORMAL, respiratoryRate: 22 }).band).toBe("LOW");
  });
});

describe("observation intervals", () => {
  const at = "2026-12-18T10:00:00.000Z";
  it("adds the band's interval to the latest scored observation", () => {
    const mins = { ZERO: 720, LOW: 360, LOW_MEDIUM: 60, MEDIUM: 60, HIGH: 30 };
    for (const [band, m] of Object.entries(mins)) {
      expect(observationsDue({ latest: { observedAt: at, band }, wardArrivedAt: "2026-12-18T00:00:00Z", now: at }).dueAt).toBe(new Date(Date.parse(at) + m * 60_000).toISOString());
    }
  });
  it("is overdue only after the due time, not at it", () => {
    const latest = { observedAt: at, band: "HIGH" };
    const due = Date.parse(at) + 30 * 60_000;
    expect(observationsDue({ latest, wardArrivedAt: at, now: new Date(due) }).overdue).toBe(false);
    expect(observationsDue({ latest, wardArrivedAt: at, now: new Date(due + 1) }).overdue).toBe(true);
    expect(observationsDue({ latest, wardArrivedAt: at, now: new Date(due - 1) }).overdue).toBe(false);
  });
  it("counts from ward arrival with the LOW interval when nothing is scored", () => {
    expect(observationsDue({ latest: null, wardArrivedAt: at, now: at }).dueAt).toBe(new Date(Date.parse(at) + 360 * 60_000).toISOString());
  });
});

describe("needs review across runs", () => {
  const o = (n, band, reviewed = false) => ({ id: `o${n}`, observedAt: new Date(Date.UTC(2026, 11, 18, 6, n)).toISOString(), band, reviewed });
  it("is false for nothing, below MEDIUM, and for LOW_MEDIUM", () => {
    expect(needsReview([])).toBe(false);
    expect(needsReview([o(1, "LOW")])).toBe(false);
    expect(needsReview([o(1, "MEDIUM", true), o(2, "LOW_MEDIUM")])).toBe(false);
  });
  it("is true at MEDIUM or HIGH with no review, false once reviewed", () => {
    expect(needsReview([o(1, "MEDIUM")])).toBe(true);
    expect(needsReview([o(1, "HIGH")])).toBe(true);
    expect(needsReview([o(1, "MEDIUM", true)])).toBe(false);
  });
  it("a rise from MEDIUM to HIGH raises it again; a review at HIGH covers lower bands", () => {
    expect(needsReview([o(1, "MEDIUM", true), o(2, "HIGH")])).toBe(true);
    expect(needsReview([o(1, "MEDIUM", true), o(2, "HIGH", true)])).toBe(false);
    expect(needsReview([o(1, "HIGH", true), o(2, "MEDIUM")])).toBe(false);
  });
  it("a fall below MEDIUM ends the run, so a later MEDIUM is a new run needing its own review", () => {
    expect(needsReview([o(1, "MEDIUM", true), o(2, "LOW"), o(3, "MEDIUM")])).toBe(true);
    expect(needsReview([o(1, "HIGH", true), o(2, "ZERO"), o(3, "MEDIUM")])).toBe(true);
    expect(currentRun([o(1, "HIGH"), o(2, "LOW"), o(3, "MEDIUM"), o(4, "HIGH")]).map((x) => x.id)).toEqual(["o3", "o4"]);
  });
  it("ignores unscored observations and does not depend on input order", () => {
    expect(needsReview([o(2, "HIGH"), o(1, "MEDIUM", true), o(3, null)])).toBe(true);
    expect(needsReview([o(3, null), o(1, "MEDIUM", true), o(2, "MEDIUM")])).toBe(false);
  });
});

describe("the 2-hour window and late entries", () => {
  const rec = "2026-12-18T10:00:00.000Z";
  const t = (ms) => new Date(Date.parse(rec) + ms).toISOString();
  it("accepts up to exactly 2 hours old and refuses a millisecond more", () => {
    expect(observedAtProblem({ observedAt: t(-120 * 60_000), recordedAt: rec })).toBeNull();
    expect(observedAtProblem({ observedAt: t(-120 * 60_000 - 1), recordedAt: rec })).toBe("TOO_OLD");
  });
  it("accepts 2 minutes ahead and refuses more", () => {
    expect(observedAtProblem({ observedAt: t(120_000), recordedAt: rec })).toBeNull();
    expect(observedAtProblem({ observedAt: t(120_001), recordedAt: rec })).toBe("FUTURE");
  });
  it("refuses before the ward arrival, and skips that check without an arrival", () => {
    expect(observedAtProblem({ observedAt: t(-120_000), recordedAt: rec, arrivedAt: t(-30_000) })).toBe("BEFORE_ARRIVAL");
    expect(observedAtProblem({ observedAt: t(-30_000), recordedAt: rec, arrivedAt: t(-30_000) })).toBeNull();
    expect(observedAtProblem({ observedAt: t(-60_000), recordedAt: rec })).toBeNull();
  });
  it("compares with the minute of the arrival: a whole-minute time in the minute the patient arrived is accepted, the minute before is not", () => {
    const arrived = "2026-12-20T10:05:42.000Z";
    expect(observedAtProblem({ observedAt: "2026-12-20T10:05:00.000Z", recordedAt: "2026-12-20T10:06:00.000Z", arrivedAt: arrived })).toBeNull();
    expect(observedAtProblem({ observedAt: "2026-12-20T10:04:59.000Z", recordedAt: "2026-12-20T10:06:00.000Z", arrivedAt: arrived })).toBe("BEFORE_ARRIVAL");
  });
  it("refuses garbage times", () => {
    expect(observedAtProblem({ observedAt: "nope", recordedAt: rec })).toBe("FUTURE");
  });
  it("marks late only when recorded more than 30 minutes after", () => {
    expect(isLateEntry(t(-30 * 60_000), rec)).toBe(false);
    expect(isLateEntry(t(-30 * 60_000 - 1), rec)).toBe(true);
    expect(isLateEntry(t(0), rec)).toBe(false);
  });
});

describe("fluid day and balances in hospital time", () => {
  const e = (observedAt, direction, volumeMl, status = "ACTIVE") => ({ observedAt, direction, volumeMl, status });
  it("splits the day at 18:30 UTC (midnight IST)", () => {
    const entries = [e("2026-12-17T18:29:59Z", "IN", 100), e("2026-12-17T18:30:00Z", "IN", 200), e("2026-12-18T18:29:59Z", "OUT", 50), e("2026-12-18T18:30:00Z", "OUT", 70)];
    expect(fluidDayTotals(entries, "2026-12-17")).toEqual({ date: "2026-12-17", inMl: 100, outMl: 0, balanceMl: 100 });
    expect(fluidDayTotals(entries, "2026-12-18")).toEqual({ date: "2026-12-18", inMl: 200, outMl: 50, balanceMl: 150 });
    expect(fluidDayTotals(entries, "2026-12-19")).toEqual({ date: "2026-12-19", inMl: 0, outMl: 70, balanceMl: -70 });
  });
  it("leaves out entries in error and gives the three previous days most recent first", () => {
    const entries = [e("2026-12-18T05:00:00Z", "IN", 500), e("2026-12-18T06:00:00Z", "IN", 900, "ENTERED_IN_ERROR"), e("2026-12-17T05:00:00Z", "OUT", 300), e("2026-12-16T05:00:00Z", "IN", 100), e("2026-12-14T05:00:00Z", "IN", 999)];
    const s = fluidSummary(entries, "2026-12-18");
    expect(s.day.balanceMl).toBe(500);
    expect(s.previousDays.map((d) => d.date)).toEqual(["2026-12-17", "2026-12-16", "2026-12-15"]);
    expect(s.previousDays.map((d) => d.balanceMl)).toEqual([-300, 100, 0]);
  });
});

describe("risk reassessment due", () => {
  const a = "2026-12-17T10:00:00.000Z";
  it("is due when none exists", () => expect(riskReassessmentDue({ latestAssessedAt: null, now: a })).toEqual({ dueAt: null, due: true }));
  it("is due exactly 24 hours after the latest", () => {
    expect(riskReassessmentDue({ latestAssessedAt: a, now: "2026-12-18T09:59:59.999Z" }).due).toBe(false);
    expect(riskReassessmentDue({ latestAssessedAt: a, now: "2026-12-18T10:00:00.000Z" })).toEqual({ dueAt: "2026-12-18T10:00:00.000Z", due: true });
  });
  it("is due at once after a ward transfer received after the latest assessment", () => {
    expect(riskReassessmentDue({ latestAssessedAt: a, transferReceivedAt: "2026-12-17T12:00:00Z", now: "2026-12-17T12:00:00Z" }).due).toBe(true);
    expect(riskReassessmentDue({ latestAssessedAt: a, transferReceivedAt: "2026-12-17T12:00:00Z", now: "2026-12-17T11:00:00Z" }).due).toBe(false);
    expect(riskReassessmentDue({ latestAssessedAt: "2026-12-17T13:00:00Z", transferReceivedAt: "2026-12-17T12:00:00Z", now: "2026-12-17T14:00:00Z" }).due).toBe(false);
  });
});

describe("not seen today", () => {
  // Hospital 12:00 on 18 Dec is 06:30 UTC.
  const base = { date: "2026-12-18", arrivedAt: "2026-12-17T10:00:00Z", firstSignedAt: [] };
  it("computes the due instant in hospital time", () => {
    expect(roundDueInstant("2026-12-18").toISOString()).toBe("2026-12-18T06:30:00.000Z");
    expect(roundDueInstant("2026-12-18", "08:15").toISOString()).toBe("2026-12-18T02:45:00.000Z");
    expect(() => roundDueInstant("2026-12-18", "24:00")).toThrow(RangeError);
  });
  it("is not flagged before the due time, flagged from it", () => {
    expect(notSeenToday({ ...base, now: "2026-12-18T06:29:59Z" })).toBe(false);
    expect(notSeenToday({ ...base, now: "2026-12-18T06:30:00Z" })).toBe(true);
  });
  it("a note signed today clears it, one signed yesterday does not", () => {
    expect(notSeenToday({ ...base, now: "2026-12-18T09:00:00Z", firstSignedAt: ["2026-12-18T03:00:00Z"] })).toBe(false);
    expect(notSeenToday({ ...base, now: "2026-12-18T09:00:00Z", firstSignedAt: ["2026-12-17T03:00:00Z"] })).toBe(true);
  });
  it("uses the IST date edge: 18:29:59 UTC is still the previous hospital day, 18:30:00 UTC the next", () => {
    const now = "2026-12-18T09:00:00Z";
    expect(notSeenToday({ ...base, now, firstSignedAt: ["2026-12-17T18:29:59Z"] })).toBe(true); // 17 Dec 23:59:59 IST
    expect(notSeenToday({ ...base, now, firstSignedAt: ["2026-12-17T18:30:00Z"] })).toBe(false); // 18 Dec 00:00:00 IST
    // and at the next midnight edge the day has changed: today is now 19 Dec, so the 18 Dec note no longer counts
    expect(notSeenToday({ ...base, date: "2026-12-19", arrivedAt: "2026-12-17T10:00:00Z", now: "2026-12-19T06:30:00Z", firstSignedAt: ["2026-12-18T18:29:59Z"] })).toBe(true);
    expect(notSeenToday({ ...base, date: "2026-12-19", now: "2026-12-19T06:30:00Z", firstSignedAt: ["2026-12-18T18:30:00Z"] })).toBe(false);
  });
  it("a patient who arrived at or after the due time is not flagged that day", () => {
    expect(notSeenToday({ ...base, now: "2026-12-18T09:00:00Z", arrivedAt: "2026-12-18T06:29:59Z" })).toBe(true);
    expect(notSeenToday({ ...base, now: "2026-12-18T09:00:00Z", arrivedAt: "2026-12-18T06:30:00Z" })).toBe(false);
  });
  it("recomputes a past date as of that day's due time, and never flags a future date", () => {
    const past = { ...base, date: "2026-12-16", arrivedAt: "2026-12-15T10:00:00Z", now: "2026-12-18T09:00:00Z" };
    expect(notSeenToday({ ...past, firstSignedAt: ["2026-12-16T05:00:00Z"] })).toBe(false); // before 12:00 IST that day
    expect(notSeenToday({ ...past, firstSignedAt: ["2026-12-16T07:00:00Z"] })).toBe(true); // seen only after the due time
    expect(notSeenToday({ ...past, firstSignedAt: [] })).toBe(true);
    expect(notSeenToday({ ...base, date: "2026-12-19", now: "2026-12-18T09:00:00Z" })).toBe(false);
  });
  it("honours another due time", () => {
    expect(notSeenToday({ ...base, dueTime: "16:00", now: "2026-12-18T09:00:00Z" })).toBe(false); // 14:30 IST
    expect(notSeenToday({ ...base, dueTime: "16:00", now: "2026-12-18T10:30:00Z" })).toBe(true);
  });
});
