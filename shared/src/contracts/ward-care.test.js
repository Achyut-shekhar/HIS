import { describe, expect, it } from "vitest";
import {
  admissionIdParams,
  amendRoundNoteRequest,
  cancelInpatientOrderRequest,
  enteredInErrorRequest,
  ewsReviewRequest,
  fluidEntryRequest,
  fluidsQuery,
  observationIdParams,
  observationsQuery,
  placeInpatientOrdersRequest,
  recordObservationRequest,
  riskAssessmentRequest,
  roundNoteIdParams,
  roundsQuery,
  wardRoundsQuery,
  writeRoundNoteRequest,
} from "./ward-care.js";

// Synthetic values only.
const ch = (...codes) => String.fromCharCode(...codes);
const RLM = ch(0x200f);
const NUL = ch(0);
const ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const T = "2026-12-18T10:00:00.000Z";
const ok = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(true);
const bad = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false);
const HOSTILE = ["", " ", NUL, `a${RLM}b`, "x".repeat(5000), null, 7, {}, []];

describe("ids", () => {
  it("accept uuids, refuse the rest and extra keys", () => {
    for (const s of [admissionIdParams, roundNoteIdParams, observationIdParams]) {
      ok(s, { id: ID });
      for (const v of ["1", "../x", "'; drop", null, 1]) bad(s, { id: v });
      bad(s, { id: ID, extra: 1 });
      bad(s, {});
    }
  });
});

describe("round notes", () => {
  const note = { assessment: "Improving", plan: "Continue antibiotics" };
  it("takes findings, an assessment and a plan; findings are optional", () => {
    ok(writeRoundNoteRequest, note);
    expect(writeRoundNoteRequest.parse({ ...note, findings: "  Feels better\n today " }).findings).toBe("Feels better today");
    expect(writeRoundNoteRequest.parse(note).findings).toBeNull();
  });
  it("needs both an assessment and a plan, within the limits", () => {
    bad(writeRoundNoteRequest, { plan: "x y z" });
    bad(writeRoundNoteRequest, { assessment: "xyz" });
    bad(writeRoundNoteRequest, { ...note, assessment: "x".repeat(2001) });
    bad(writeRoundNoteRequest, { ...note, plan: "x".repeat(2001) });
    bad(writeRoundNoteRequest, { ...note, findings: "x".repeat(4001) });
    ok(writeRoundNoteRequest, { ...note, findings: "x".repeat(4000) });
  });
  it("refuses hostile text, a signer, a time or any extra key", () => {
    for (const v of HOSTILE.filter((h) => h !== "" && h !== " ")) {
      bad(writeRoundNoteRequest, { ...note, assessment: v });
      bad(writeRoundNoteRequest, { ...note, plan: v });
    }
    for (const k of ["signedAt", "authorId", "version", "admissionId", "price"]) bad(writeRoundNoteRequest, { ...note, [k]: 1 });
    bad(writeRoundNoteRequest, { ...note, assessment: "" });
  });
  it("an amendment needs the version and a reason", () => {
    const a = { ...note, version: 1, reason: "Corrected the dose" };
    ok(amendRoundNoteRequest, a);
    bad(amendRoundNoteRequest, { ...note, reason: "Corrected" });
    bad(amendRoundNoteRequest, { ...note, version: 1 });
    bad(amendRoundNoteRequest, { ...a, reason: "ab" });
    bad(amendRoundNoteRequest, { ...a, version: -1 });
    bad(amendRoundNoteRequest, { ...a, version: 1.5 });
    bad(amendRoundNoteRequest, { ...a, version: "1" });
    bad(amendRoundNoteRequest, { ...a, signedBy: ID });
  });
});

describe("observations", () => {
  const full = { observedAt: T, respiratoryRate: 18, spo2: 97, onOxygen: false, systolicBp: 120, diastolicBp: 80, pulse: 72, temperatureTenths: 368, consciousness: "ALERT", painScore: 2, note: "Resting" };
  it("takes every measure and defaults the rest to null", () => {
    ok(recordObservationRequest, full);
    expect(recordObservationRequest.parse({ observedAt: T, pulse: 80 })).toMatchObject({ pulse: 80, spo2: null, onOxygen: null, consciousness: null, note: null });
  });
  it("needs at least one measure (a note alone is not one)", () => {
    bad(recordObservationRequest, { observedAt: T });
    bad(recordObservationRequest, { observedAt: T, note: "Asleep" });
    ok(recordObservationRequest, { observedAt: T, onOxygen: false });
    ok(recordObservationRequest, { observedAt: T, consciousness: "VOICE" });
    ok(recordObservationRequest, { observedAt: T, painScore: 0 });
  });
  it("holds every plausible range at both edges", () => {
    const edges = { respiratoryRate: [0, 80], spo2: [50, 100], systolicBp: [40, 300], diastolicBp: [20, 39], pulse: [20, 300], temperatureTenths: [250, 450], painScore: [0, 10] };
    for (const [k, [lo, hi]] of Object.entries(edges)) {
      ok(recordObservationRequest, { observedAt: T, [k]: lo });
      ok(recordObservationRequest, { observedAt: T, [k]: hi });
      bad(recordObservationRequest, { observedAt: T, [k]: lo - 1 });
      bad(recordObservationRequest, { observedAt: T, [k]: k === "diastolicBp" ? 201 : hi + 1 });
    }
    ok(recordObservationRequest, { observedAt: T, diastolicBp: 200 });
  });
  it("the diastolic must be below the systolic", () => {
    ok(recordObservationRequest, { observedAt: T, systolicBp: 100, diastolicBp: 99 });
    bad(recordObservationRequest, { observedAt: T, systolicBp: 100, diastolicBp: 100 });
    bad(recordObservationRequest, { observedAt: T, systolicBp: 60, diastolicBp: 90 });
  });
  it("refuses non-integers, strings, hostile values and a score or recorder typed in", () => {
    for (const v of [36.5, "98", NaN, Infinity, -0.5, true, [], {}]) bad(recordObservationRequest, { observedAt: T, spo2: v });
    for (const v of ["yes", 1, "true", []]) bad(recordObservationRequest, { observedAt: T, pulse: 80, onOxygen: v });
    for (const v of ["alert", "CONFUSED", "", 3]) bad(recordObservationRequest, { observedAt: T, consciousness: v });
    for (const v of [NUL, `a${RLM}b`, "x".repeat(501), 5]) bad(recordObservationRequest, { observedAt: T, pulse: 80, note: v });
    for (const k of ["total", "band", "score", "points", "recordedAt", "recordedBy", "status", "admissionId", "scaleVersion", "late"]) bad(recordObservationRequest, { ...full, [k]: 1 });
  });
  it("needs a real instant with an offset", () => {
    for (const v of [undefined, null, "", "yesterday", "2026-12-18", "2026-12-18T10:00:00", 1766052000000, "2026-13-40T10:00:00Z"]) bad(recordObservationRequest, { ...full, observedAt: v });
    ok(recordObservationRequest, { ...full, observedAt: "2026-12-18T15:30:00+05:30" });
  });
});

describe("entered in error, review and queries", () => {
  it("entered in error needs a version and a reason", () => {
    ok(enteredInErrorRequest, { version: 0, reason: "Wrong patient" });
    bad(enteredInErrorRequest, { reason: "Wrong patient" });
    bad(enteredInErrorRequest, { version: 0 });
    for (const v of ["", "ab", NUL, `a${RLM}b`, "x".repeat(201), null]) bad(enteredInErrorRequest, { version: 0, reason: v });
    bad(enteredInErrorRequest, { version: 0, reason: "Wrong patient", status: "ENTERED_IN_ERROR" });
  });
  it("a review needs a note", () => {
    ok(ewsReviewRequest, { note: "Seen, fluids started, repeat in 1 hour" });
    for (const v of ["", " ", "ab", NUL, `a${RLM}b`, "x".repeat(501), null, 4]) bad(ewsReviewRequest, { note: v });
    bad(ewsReviewRequest, {});
    bad(ewsReviewRequest, { note: "Seen by me", observationId: ID });
  });
  it("the observation window is ordered and at most 14 days", () => {
    ok(observationsQuery, {});
    ok(observationsQuery, { from: "2026-12-04T10:00:00Z", to: "2026-12-18T10:00:00Z" });
    bad(observationsQuery, { from: "2026-12-04T09:59:59Z", to: "2026-12-18T10:00:00Z" });
    bad(observationsQuery, { from: T, to: T });
    bad(observationsQuery, { from: "2026-12-18T11:00:00Z", to: T });
    bad(observationsQuery, { from: "yesterday" });
    bad(observationsQuery, { limit: 5 });
  });
  it("rounds take only a cursor", () => {
    ok(roundsQuery, {});
    ok(roundsQuery, { cursor: "abc" });
    bad(roundsQuery, { cursor: "x".repeat(101) });
    bad(roundsQuery, { page: 2 });
  });
});

describe("intake and output", () => {
  const e = { observedAt: T, direction: "IN", route: "ORAL", volumeMl: 250 };
  it("accepts matching directions and routes", () => {
    ok(fluidEntryRequest, e);
    for (const route of ["URINE", "DRAIN", "VOMIT", "STOOL", "ASPIRATE", "OTHER"]) ok(fluidEntryRequest, { ...e, direction: "OUT", route });
    for (const route of ["ORAL", "IV", "TUBE_FEED", "BLOOD", "OTHER"]) ok(fluidEntryRequest, { ...e, route });
  });
  it("refuses a route that does not fit the direction", () => {
    bad(fluidEntryRequest, { ...e, direction: "OUT", route: "ORAL" });
    bad(fluidEntryRequest, { ...e, direction: "IN", route: "URINE" });
    bad(fluidEntryRequest, { ...e, route: "SKIN" });
    bad(fluidEntryRequest, { ...e, direction: "SIDEWAYS" });
  });
  it("holds the volume at 1 to 5000 whole mL", () => {
    ok(fluidEntryRequest, { ...e, volumeMl: 1 });
    ok(fluidEntryRequest, { ...e, volumeMl: 5000 });
    for (const v of [0, -5, 5001, 2.5, "250", NaN, null, undefined]) bad(fluidEntryRequest, { ...e, volumeMl: v });
  });
  it("refuses extras and hostile notes", () => {
    for (const v of [NUL, `a${RLM}b`, "x".repeat(201), 3]) bad(fluidEntryRequest, { ...e, note: v });
    for (const k of ["status", "recordedBy", "balance", "late"]) bad(fluidEntryRequest, { ...e, [k]: 1 });
    bad(fluidEntryRequest, { ...e, observedAt: "now" });
  });
  it("the day query is a real date", () => {
    ok(fluidsQuery, {});
    ok(fluidsQuery, { date: "2026-12-18" });
    for (const v of ["2026-02-30", "18-12-2026", "2026-12-18T00:00:00Z", "", null, 20261218]) bad(fluidsQuery, { date: v });
    bad(fluidsQuery, { day: "2026-12-18" });
  });
});

describe("risk reassessments", () => {
  const r = { kind: "FALL", level: "HIGH" };
  it("takes a kind, a level, an optional score and note", () => {
    ok(riskAssessmentRequest, r);
    ok(riskAssessmentRequest, { kind: "PRESSURE", level: "LOW", score: 12, note: "Braden 12" });
    expect(riskAssessmentRequest.parse(r)).toMatchObject({ score: null, note: null });
  });
  it("holds kinds, levels and the score range", () => {
    for (const v of ["fall", "SPILL", "", null]) bad(riskAssessmentRequest, { ...r, kind: v });
    for (const v of ["MEDIUM", "high", "", null]) bad(riskAssessmentRequest, { ...r, level: v });
    ok(riskAssessmentRequest, { ...r, score: 0 });
    ok(riskAssessmentRequest, { ...r, score: 100 });
    for (const v of [-1, 101, 1.5, "5", NaN]) bad(riskAssessmentRequest, { ...r, score: v });
    for (const v of [NUL, `a${RLM}b`, "x".repeat(501)]) bad(riskAssessmentRequest, { ...r, note: v });
    for (const k of ["assessedAt", "assessedBy", "status", "admissionId"]) bad(riskAssessmentRequest, { ...r, [k]: 1 });
  });
});

describe("inpatient orders reuse the OPD item schema", () => {
  const item = { serviceId: ID, priority: "ROUTINE" };
  it("accepts items and refuses prices, repeats and an empty list", () => {
    ok(placeInpatientOrdersRequest, { items: [item] });
    bad(placeInpatientOrdersRequest, { items: [] });
    bad(placeInpatientOrdersRequest, { items: [item, item] });
    bad(placeInpatientOrdersRequest, { items: [{ ...item, amountPaise: 100 }] });
    bad(placeInpatientOrdersRequest, { items: [{ ...item, priority: "STAT" }] });
    bad(placeInpatientOrdersRequest, { items: [{ ...item, serviceId: "x" }] });
    bad(placeInpatientOrdersRequest, { items: [item], priceListId: ID });
    bad(placeInpatientOrdersRequest, { items: Array.from({ length: 21 }, (_, i) => ({ ...item, serviceId: `3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a${String(i).padStart(2, "0")}` })) });
  });
  it("cancel needs a version and a reason", () => {
    ok(cancelInpatientOrderRequest, { version: 0, reason: "Ordered twice" });
    bad(cancelInpatientOrderRequest, { reason: "Ordered twice" });
    bad(cancelInpatientOrderRequest, { version: 0, reason: "ab" });
    bad(cancelInpatientOrderRequest, { version: 0, reason: `a${RLM}b c` });
  });
});

describe("Ward rounds query", () => {
  it("takes an optional date and department", () => {
    ok(wardRoundsQuery, {});
    ok(wardRoundsQuery, { date: "2026-12-18", departmentId: ID });
    for (const v of ["2026-02-30", "today", "", null]) bad(wardRoundsQuery, { date: v });
    for (const v of ["1", "", null, "'; drop"]) bad(wardRoundsQuery, { departmentId: v });
    bad(wardRoundsQuery, { name: "x" });
  });
});
