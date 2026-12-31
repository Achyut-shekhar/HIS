import { describe, expect, it } from "vitest";
import {
  acceptHandoverRequest,
  closeHandoverRequest,
  dietListQuery,
  dietOrderRequest,
  handoverAddendumRequest,
  handoverIdParams,
  handoverNoteAdmissionParams,
  handoverNoteIdParams,
  handoversOversightQuery,
  kitchenListQuery,
  markChangesSeenRequest,
  saveHandoverNoteRequest,
  submitHandoverRequest,
} from "./handover-diet.js";

// Synthetic values only.
const ch = (...codes) => String.fromCharCode(...codes);
const RLM = ch(0x200f);
const NUL = ch(0);
const ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const ID2 = "4f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const T = "2026-12-18T10:00:00.000Z";
const ok = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(true);
const bad = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false);
const TEXT_HOSTILE = [NUL, `abc${RLM}d`, "x".repeat(5000), 7, {}, []];
const SHIFT = { shiftDate: "2026-12-18", shift: "MORNING" };
const NOTE = { ...SHIFT, version: 0, situation: "Stable, pain controlled" };

describe("ids in the path", () => {
  it("accept a UUID and nothing else", () => {
    ok(handoverIdParams, { id: ID });
    ok(handoverNoteIdParams, { id: ID });
    ok(handoverNoteAdmissionParams, { unitId: ID, admissionId: ID2 });
    for (const v of ["", "1", "x", NUL, null, "../etc", `${ID}x`]) {
      bad(handoverIdParams, { id: v });
      bad(handoverNoteIdParams, { id: v });
      bad(handoverNoteAdmissionParams, { unitId: ID, admissionId: v });
    }
    bad(handoverIdParams, { id: ID, extra: 1 });
  });
});

describe("handover note", () => {
  it("accepts SBAR with only the situation required and fills the rest with null", () => {
    expect(saveHandoverNoteRequest.parse(NOTE)).toMatchObject({ background: null, assessment: null, recommendation: null });
    ok(saveHandoverNoteRequest, { ...NOTE, background: "Day 2 after surgery", assessment: "Afebrile", recommendation: "Review at 20:00" });
  });
  it("refuses a missing or hostile situation and over-long fields", () => {
    for (const v of ["", " ", ...TEXT_HOSTILE, undefined, null]) bad(saveHandoverNoteRequest, { ...NOTE, situation: v });
    bad(saveHandoverNoteRequest, { ...NOTE, situation: "x".repeat(501) });
    ok(saveHandoverNoteRequest, { ...NOTE, situation: "x".repeat(500) });
    for (const k of ["background", "assessment", "recommendation"]) {
      for (const v of TEXT_HOSTILE) bad(saveHandoverNoteRequest, { ...NOTE, [k]: v });
      bad(saveHandoverNoteRequest, { ...NOTE, [k]: "x".repeat(501) });
      expect(saveHandoverNoteRequest.parse({ ...NOTE, [k]: "  " })[k]).toBe(null);
    }
  });
  it("needs a real shift key and a row version, and refuses frozen facts and authors", () => {
    for (const v of ["", "2026-02-30", "18-12-2026", null, 5, "2026-12-18T00:00:00Z"]) bad(saveHandoverNoteRequest, { ...NOTE, shiftDate: v });
    for (const v of ["", "DAY", "morning", null, 1]) bad(saveHandoverNoteRequest, { ...NOTE, shift: v });
    for (const v of [-1, 1.5, "1", null, 2_147_483_648, NaN]) bad(saveHandoverNoteRequest, { ...NOTE, version: v });
    bad(saveHandoverNoteRequest, { situation: "x", ...SHIFT });
    for (const k of ["status", "ewsScore", "ewsBand", "missedDoses", "dietSummary", "inWardAtSubmit", "writtenBy", "writtenAt", "admissionId", "facts"]) bad(saveHandoverNoteRequest, { ...NOTE, [k]: 1 });
    bad(saveHandoverNoteRequest, null);
    bad(saveHandoverNoteRequest, []);
  });
});

describe("submit, accept, addendum and close", () => {
  it("submits with the draft's version or null (no draft)", () => {
    ok(submitHandoverRequest, { ...SHIFT, version: 3 });
    ok(submitHandoverRequest, { ...SHIFT, version: null });
    bad(submitHandoverRequest, SHIFT);
    for (const v of [-1, "1", 1.2]) bad(submitHandoverRequest, { ...SHIFT, version: v });
    bad(submitHandoverRequest, { ...SHIFT, version: 1, submittedBy: ID });
  });
  it("accepts with an optional comment", () => {
    expect(acceptHandoverRequest.parse({ version: 1 })).toEqual({ version: 1, comment: null });
    ok(acceptHandoverRequest, { version: 1, comment: "Bed 3 needs fluids chart" });
    bad(acceptHandoverRequest, { comment: "x" });
    for (const v of [...TEXT_HOSTILE, "x".repeat(301)]) bad(acceptHandoverRequest, { version: 1, comment: v });
    ok(acceptHandoverRequest, { version: 1, comment: "x".repeat(300) });
    for (const k of ["acceptedBy", "acceptedAt", "status"]) bad(acceptHandoverRequest, { version: 1, [k]: ID });
  });
  it("adds an addendum of 1 to 500 characters", () => {
    ok(handoverAddendumRequest, { text: "Patient vomited at 15:10" });
    ok(handoverAddendumRequest, { text: "x" });
    ok(handoverAddendumRequest, { text: "x".repeat(500) });
    for (const v of ["", " ", ...TEXT_HOSTILE, "x".repeat(501), undefined, null]) bad(handoverAddendumRequest, { text: v });
    bad(handoverAddendumRequest, { text: "ok", noteId: ID });
  });
  it("closes with a reason, for a submitted handover or a shift with none", () => {
    ok(closeHandoverRequest, { ...SHIFT, version: 2, reason: "Same nurse continued on a double shift" });
    ok(closeHandoverRequest, { ...SHIFT, version: null, reason: "No nurse available to write it" });
    for (const v of ["", "ab", " ", ...TEXT_HOSTILE, "x".repeat(301), undefined, null]) bad(closeHandoverRequest, { ...SHIFT, version: 2, reason: v });
    bad(closeHandoverRequest, { ...SHIFT, reason: "Because" });
    bad(closeHandoverRequest, { ...SHIFT, version: 2, reason: "Because", closedBy: ID });
  });
  it("filters the oversight list by ward and flagged only", () => {
    ok(handoversOversightQuery, {});
    ok(handoversOversightQuery, { unitId: ID, flagged: "true" });
    for (const v of ["", "x", NUL]) bad(handoversOversightQuery, { unitId: v });
    for (const v of ["false", "1", "TRUE", true, ""]) bad(handoversOversightQuery, { flagged: v });
    bad(handoversOversightQuery, { name: "Kavita" });
  });
});

const DIET = { replacesOrderId: null, dietType: "SOFT", modifiers: ["DIABETIC", "LOW_SALT"], foodPreference: "VEG" };
const NBM = { replacesOrderId: ID, dietType: "NIL_BY_MOUTH", nbmReason: "For surgery", nbmUntil: T };
describe("diet order", () => {
  it("accepts a plain diet, fills defaults, and requires replacesOrderId to be said", () => {
    expect(dietOrderRequest.parse({ replacesOrderId: null, dietType: "NORMAL" })).toEqual({
      replacesOrderId: null, dietType: "NORMAL", modifiers: [], foodPreference: null, foodAllergies: null, fluidLimitMl: null, energyKcal: null, proteinG: null, instructions: null, nbmReason: null, nbmUntil: null,
    });
    ok(dietOrderRequest, { ...DIET, replacesOrderId: ID, foodAllergies: "No peanuts", fluidLimitMl: 1500, energyKcal: 1800, proteinG: 70, instructions: "Small frequent meals" });
    bad(dietOrderRequest, { dietType: "NORMAL" });
    for (const v of ["", "x", NUL, 7, undefined]) bad(dietOrderRequest, { ...DIET, replacesOrderId: v });
  });
  it("refuses unknown types, modifiers and preferences, and repeated modifiers", () => {
    for (const v of ["", "soft", "DIET", null, 1]) bad(dietOrderRequest, { ...DIET, dietType: v });
    for (const v of [["SUGAR"], ["DIABETIC", "DIABETIC"], "DIABETIC", [null], [1], Array(7).fill("DIABETIC")]) bad(dietOrderRequest, { ...DIET, modifiers: v });
    for (const v of ["", "vegan", "veg", 1]) bad(dietOrderRequest, { ...DIET, foodPreference: v });
  });
  it("keeps the numbers inside their ranges", () => {
    for (const [k, lo, hi] of [["fluidLimitMl", 100, 5000], ["energyKcal", 500, 5000], ["proteinG", 10, 300]]) {
      ok(dietOrderRequest, { ...DIET, [k]: lo });
      ok(dietOrderRequest, { ...DIET, [k]: hi });
      for (const v of [lo - 1, hi + 1, 0, -1, 1.5, "1500", NaN, Infinity]) bad(dietOrderRequest, { ...DIET, [k]: v });
    }
  });
  it("limits and cleans the free text", () => {
    for (const k of ["foodAllergies", "instructions", "nbmReason"]) for (const v of [NUL, `a${RLM}b`, 7, {}]) bad(dietOrderRequest, { ...DIET, [k]: v });
    bad(dietOrderRequest, { ...DIET, foodAllergies: "x".repeat(201) });
    ok(dietOrderRequest, { ...DIET, foodAllergies: "x".repeat(200) });
    bad(dietOrderRequest, { ...DIET, instructions: "x".repeat(301) });
    expect(dietOrderRequest.parse({ ...DIET, foodAllergies: "   " }).foodAllergies).toBe(null);
  });
  it("needs a reason for nil by mouth and takes no modifiers, preference or fluid limit with it", () => {
    ok(dietOrderRequest, NBM);
    ok(dietOrderRequest, { ...NBM, nbmUntil: null });
    bad(dietOrderRequest, { ...NBM, nbmReason: null });
    bad(dietOrderRequest, { replacesOrderId: null, dietType: "NIL_BY_MOUTH" });
    bad(dietOrderRequest, { ...NBM, nbmReason: "x".repeat(101) });
    ok(dietOrderRequest, { ...NBM, nbmReason: "x".repeat(100) });
    bad(dietOrderRequest, { ...NBM, modifiers: ["DIABETIC"] });
    bad(dietOrderRequest, { ...NBM, foodPreference: "VEG" });
    bad(dietOrderRequest, { ...NBM, fluidLimitMl: 1000 });
    for (const v of ["", "tomorrow", 5, "2026-12-18", true]) bad(dietOrderRequest, { ...NBM, nbmUntil: v });
  });
  it("keeps a nil by mouth reason and end off every other diet", () => {
    bad(dietOrderRequest, { ...DIET, nbmReason: "For surgery" });
    bad(dietOrderRequest, { ...DIET, nbmUntil: T });
  });
  it("refuses a price, a status, an orderer and anything else", () => {
    for (const k of ["status", "orderedBy", "orderedByRole", "orderedAt", "admissionId", "version", "pricePaise", "priceInPaise", "words", "supersededAt"]) bad(dietOrderRequest, { ...DIET, [k]: 1 });
    bad(dietOrderRequest, null);
    bad(dietOrderRequest, []);
  });
  it("filters the dietician's list", () => {
    ok(dietListQuery, {});
    ok(dietListQuery, { unitId: ID, flag: "NO_DIET_ORDER" });
    ok(dietListQuery, { flag: "CHANGED_TODAY" });
    for (const v of ["", "x", "no_diet_order", NUL, 1]) bad(dietListQuery, { flag: v });
    bad(dietListQuery, { unitId: "x" });
    bad(dietListQuery, { patient: "x" });
  });
});

describe("kitchen list", () => {
  it("takes a meal, or a day with a meal", () => {
    ok(kitchenListQuery, {});
    ok(kitchenListQuery, { meal: "LUNCH" });
    ok(kitchenListQuery, { date: "2026-12-18", meal: "DINNER" });
    bad(kitchenListQuery, { date: "2026-12-18" });
  });
  it("refuses hostile values", () => {
    for (const v of ["", "lunch", "SUPPER", NUL, 1, null]) bad(kitchenListQuery, { meal: v });
    for (const v of ["", "2026-02-30", "tomorrow", 5]) bad(kitchenListQuery, { date: v, meal: "LUNCH" });
    bad(kitchenListQuery, { meal: "LUNCH", unitId: ID });
  });
  it("marks changes seen with the asOf of the list on screen only", () => {
    ok(markChangesSeenRequest, { seenUpTo: T });
    ok(markChangesSeenRequest, { seenUpTo: "2026-12-18T15:30:00+05:30" });
    bad(markChangesSeenRequest, {});
    bad(markChangesSeenRequest, { seenAt: T });
    bad(markChangesSeenRequest, { seenUpTo: T, extra: 1 });
    bad(markChangesSeenRequest, null);
    for (const v of ["", "yesterday", "2026-12-18", "2026-12-18T10:00:00", NUL, 5, null, {}, [], "x".repeat(5000)]) bad(markChangesSeenRequest, { seenUpTo: v });
  });
});
