import { describe, expect, it } from "vitest";
import {
  ANAESTHESIA_LABELS,
  ANAESTHESIA_SERVICE_CODES,
  ANAESTHESIA_TYPES,
  answerNeedsReason,
  bookingStartProblem,
  caseTimeEntryProblem,
  caseTimeBeforePhase,
  caseTimeGate,
  caseTimeOrderProblems,
  checkInOpen,
  checkInOpensAt,
  checklistComplete,
  checklistItems,
  checklistOrderProblem,
  checklistProblems,
  CHECKLIST_ITEMS,
  CHECKLIST_PHASES,
  closeMissing,
  confirmationMissing,
  consentSignedAtProblem,
  durationProblem,
  itemUseProblem,
  nextChecklistPhase,
  otBlocks,
  pacValidAt,
  scheduleDateOf,
  scheduleDayBounds,
  slotsOverlap,
} from "./ot-rules.js";

const answersFor = (phase, answer = "YES") =>
  checklistItems(phase).map((i) => ({
    code: i.code,
    answer: i.answers.includes(answer) && !i.reasonOn.includes(answer) ? answer : i.answers.find((a) => !i.reasonOn.includes(a)),
    reason: null,
  }));

describe("checklist data", () => {
  it("has the three phases in order with unique item codes and a legal answer set per item", () => {
    expect(CHECKLIST_PHASES).toEqual(["SIGN_IN", "TIME_OUT", "SIGN_OUT"]);
    expect(new Set(CHECKLIST_ITEMS.map((i) => i.code)).size).toBe(CHECKLIST_ITEMS.length);
    for (const p of CHECKLIST_PHASES) expect(checklistItems(p).length).toBeGreaterThan(3);
    for (const i of CHECKLIST_ITEMS) {
      expect(i.answers.length).toBeGreaterThanOrEqual(2);
      for (const r of i.reasonOn) expect(i.answers).toContain(r);
    }
  });
  it("needs a reason on NO for the safety items and on YES for the equipment item", () => {
    expect(answerNeedsReason("IDENTITY_CONFIRMED", "NO")).toBe(true);
    expect(answerNeedsReason("COUNTS_CORRECT", "NO")).toBe(true);
    expect(answerNeedsReason("COUNTS_CORRECT", "NOT_APPLICABLE")).toBe(false);
    expect(answerNeedsReason("KNOWN_ALLERGY", "NO")).toBe(false);
    expect(answerNeedsReason("EQUIPMENT_PROBLEMS", "YES")).toBe(true);
    expect(answerNeedsReason("EQUIPMENT_PROBLEMS", "NO")).toBe(false);
    expect(answerNeedsReason("NOT_AN_ITEM", "NO")).toBe(false);
  });
  it("accepts a full phase and names each problem otherwise", () => {
    for (const p of CHECKLIST_PHASES) expect(checklistProblems(p, answersFor(p))).toEqual([]);
    const full = answersFor("SIGN_IN");
    expect(checklistProblems("SIGN_IN", full.slice(1))).toEqual([{ field: full[0].code, code: "missing_item" }]);
    expect(checklistProblems("SIGN_IN", [...full, full[0]])).toEqual([{ field: full[0].code, code: "duplicate_item" }]);
    expect(checklistProblems("SIGN_IN", [...full, { code: "COUNTS_CORRECT", answer: "YES", reason: null }])).toEqual([{ field: "COUNTS_CORRECT", code: "unknown_item" }]);
    const noReason = full.map((a) => (a.code === "IDENTITY_CONFIRMED" ? { ...a, answer: "NO" } : a));
    expect(checklistProblems("SIGN_IN", noReason)).toEqual([{ field: "IDENTITY_CONFIRMED", code: "reason_required" }]);
    const withReason = full.map((a) => (a.code === "IDENTITY_CONFIRMED" ? { ...a, answer: "NO", reason: "Patient unsure" } : a));
    expect(checklistProblems("SIGN_IN", withReason)).toEqual([]);
    const bad = full.map((a) => (a.code === "KNOWN_ALLERGY" ? { ...a, answer: "NOT_APPLICABLE" } : a));
    expect(checklistProblems("SIGN_IN", bad)).toEqual([{ field: "KNOWN_ALLERGY", code: "answer_not_allowed" }]);
    const extra = full.map((a) => (a.code === "PULSE_OXIMETER" ? { ...a, reason: "x" } : a));
    expect(checklistProblems("SIGN_IN", extra)).toEqual([{ field: "PULSE_OXIMETER", code: "reason_not_allowed" }]);
    expect(checklistProblems("NOPE", [])).toEqual([{ field: "phase", code: "unknown_phase" }]);
    expect(checklistProblems("TIME_OUT", [])).toHaveLength(checklistItems("TIME_OUT").length);
  });
  it("orders the phases and tracks completeness", () => {
    expect(nextChecklistPhase([])).toBe("SIGN_IN");
    expect(nextChecklistPhase(["SIGN_IN"])).toBe("TIME_OUT");
    expect(nextChecklistPhase(["SIGN_IN", "TIME_OUT", "SIGN_OUT"])).toBeNull();
    expect(checklistComplete(["SIGN_IN", "TIME_OUT"])).toBe(false);
    expect(checklistComplete(["SIGN_OUT", "SIGN_IN", "TIME_OUT"])).toBe(true);
    expect(checklistOrderProblem([], "SIGN_IN")).toBeNull();
    expect(checklistOrderProblem([], "TIME_OUT")).toBe("out_of_order");
    expect(checklistOrderProblem(["SIGN_IN"], "SIGN_OUT")).toBe("out_of_order");
    expect(checklistOrderProblem(["TIME_OUT"], "SIGN_OUT")).toBe("out_of_order");
    expect(checklistOrderProblem(["SIGN_IN", "TIME_OUT"], "SIGN_OUT")).toBeNull();
    expect(checklistOrderProblem(["SIGN_IN"], "SIGN_IN")).toBe("already_completed");
    expect(checklistOrderProblem([], "LUNCH")).toBe("unknown_phase");
  });
});

describe("case times", () => {
  const T = (m) => new Date(Date.UTC(2026, 11, 19, 10, m)).toISOString();
  it("accepts equal or rising times and names the first that goes backwards", () => {
    expect(caseTimeOrderProblems({ inOtAt: T(0), anaesthesiaStartAt: T(0), incisionAt: T(10), closureAt: T(60), anaesthesiaEndAt: null, outOtAt: T(70) })).toEqual([]);
    expect(caseTimeOrderProblems({})).toEqual([]);
    expect(caseTimeOrderProblems({ inOtAt: T(10), incisionAt: T(9) })).toEqual([{ field: "incisionAt", after: "inOtAt" }]);
    expect(caseTimeOrderProblems({ inOtAt: T(10), anaesthesiaStartAt: T(20), incisionAt: T(15), closureAt: T(30) })).toEqual([{ field: "incisionAt", after: "anaesthesiaStartAt" }]);
    expect(caseTimeOrderProblems({ inOtAt: T(10), outOtAt: T(10) })).toEqual([]);
  });
  it("limits entry to 2 hours late and 2 minutes ahead, edges allowed", () => {
    const now = new Date("2026-12-19T10:00:00.000Z");
    expect(caseTimeEntryProblem("2026-12-19T08:00:00.000Z", now)).toBeNull();
    expect(caseTimeEntryProblem("2026-12-19T07:59:59.999Z", now)).toBe("too_old");
    expect(caseTimeEntryProblem("2026-12-19T10:02:00.000Z", now)).toBeNull();
    expect(caseTimeEntryProblem("2026-12-19T10:02:00.001Z", now)).toBe("in_future");
  });
  it("gates incision on the time-out and leaving on the sign-out", () => {
    expect(caseTimeGate("incisionAt", ["SIGN_IN"])).toBe("TIME_OUT");
    expect(caseTimeGate("incisionAt", ["SIGN_IN", "TIME_OUT"])).toBeNull();
    expect(caseTimeGate("outOtAt", ["SIGN_IN", "TIME_OUT"])).toBe("SIGN_OUT");
    expect(caseTimeGate("outOtAt", CHECKLIST_PHASES)).toBeNull();
    expect(caseTimeGate("closureAt", [])).toBeNull();
  });
});

describe("OT time blocks", () => {
  const base = Date.UTC(2026, 11, 19, 10, 0, 0);
  const at = (ms) => new Date(base + ms).toISOString();
  it("charges per started 30 minutes", () => {
    expect(otBlocks(at(0), at(0))).toBe(1);
    expect(otBlocks(at(0), at(1))).toBe(1);
    expect(otBlocks(at(0), at(30 * 60_000 - 1))).toBe(1);
    expect(otBlocks(at(0), at(30 * 60_000))).toBe(1);
    expect(otBlocks(at(0), at(30 * 60_000 + 1))).toBe(2);
    expect(otBlocks(at(0), at(60 * 60_000))).toBe(2);
    expect(otBlocks(at(0), at(60 * 60_000 + 1))).toBe(3);
    expect(otBlocks(at(0), at(12 * 3_600_000))).toBe(24);
  });
  it("refuses out before in and bad instants", () => {
    expect(() => otBlocks(at(1), at(0))).toThrow(TypeError);
    expect(() => otBlocks("x", at(0))).toThrow(TypeError);
  });
});

describe("pre-anaesthetic check validity", () => {
  const start = "2026-12-26T10:00:00.000Z";
  it("is valid up to exactly 7 days before the start", () => {
    expect(pacValidAt("2026-12-19T10:00:00.000Z", start)).toBe(true);
    expect(pacValidAt("2026-12-19T09:59:59.999Z", start)).toBe(false);
    expect(pacValidAt("2026-12-25T10:00:00.000Z", start)).toBe(true);
    expect(pacValidAt(start, start)).toBe(true);
    expect(pacValidAt("2026-12-26T10:00:00.001Z", start)).toBe(false);
  });
  it("lists what stops a confirmation", () => {
    const fit = { fitness: "FIT", signedAt: "2026-12-25T10:00:00.000Z" };
    expect(confirmationMissing({ pac: fit, consentRecorded: true, startAt: start })).toEqual([]);
    expect(confirmationMissing({ pac: { ...fit, fitness: "FIT_WITH_CONDITIONS" }, consentRecorded: true, startAt: start })).toEqual([]);
    expect(confirmationMissing({ pac: null, consentRecorded: false, startAt: start }).map((m) => m.code)).toEqual(["PAC_MISSING", "CONSENT_MISSING"]);
    for (const f of ["NOT_FIT", "DEFERRED"]) expect(confirmationMissing({ pac: { ...fit, fitness: f }, consentRecorded: true, startAt: start }).map((m) => m.code)).toEqual(["PAC_NOT_FIT"]);
    expect(confirmationMissing({ pac: { ...fit, signedAt: "2026-12-10T00:00:00.000Z" }, consentRecorded: true, startAt: start }).map((m) => m.code)).toEqual(["PAC_TOO_OLD"]);
  });
  it("limits a consent's signing time to the last 7 days and not the future", () => {
    const now = "2026-12-19T10:00:00.000Z";
    expect(consentSignedAtProblem("2026-12-12T10:00:00.000Z", now)).toBeNull();
    expect(consentSignedAtProblem("2026-12-12T09:59:59.999Z", now)).toBe("too_old");
    expect(consentSignedAtProblem("2026-12-19T10:02:00.000Z", now)).toBeNull();
    expect(consentSignedAtProblem("2026-12-19T10:02:00.001Z", now)).toBe("in_future");
  });
});

describe("check-in window and booking horizon", () => {
  const start = "2026-12-20T10:00:00.000Z";
  it("opens exactly 2 hours before the start", () => {
    expect(checkInOpensAt(start)).toBe("2026-12-20T08:00:00.000Z");
    expect(checkInOpen(start, "2026-12-20T07:59:59.999Z")).toBe(false);
    expect(checkInOpen(start, "2026-12-20T08:00:00.000Z")).toBe(true);
    expect(checkInOpen(start, "2026-12-20T15:00:00.000Z")).toBe(true);
  });
  it("refuses a start in the past or beyond 30 days, edges allowed", () => {
    const now = "2026-12-19T10:00:00.000Z";
    expect(bookingStartProblem(now, now)).toBeNull();
    expect(bookingStartProblem("2026-12-19T09:59:59.999Z", now)).toBe("in_past");
    expect(bookingStartProblem("2027-01-18T10:00:00.000Z", now)).toBeNull();
    expect(bookingStartProblem("2027-01-18T10:00:00.001Z", now)).toBe("too_far");
  });
  it("checks the duration bounds", () => {
    for (const d of [15, 16, 719, 720]) expect(durationProblem(d)).toBeNull();
    for (const d of [14, 721, 0, -1, 15.5, "30", null, NaN]) expect(durationProblem(d)).toBe("bad_duration");
  });
  it("detects overlaps with the end exclusive", () => {
    const a = { startAt: "2026-12-20T10:00:00.000Z", durationMin: 60 };
    expect(slotsOverlap(a, { startAt: "2026-12-20T11:00:00.000Z", durationMin: 30 })).toBe(false);
    expect(slotsOverlap(a, { startAt: "2026-12-20T10:59:59.999Z", durationMin: 30 })).toBe(true);
    expect(slotsOverlap(a, { startAt: "2026-12-20T09:30:00.000Z", durationMin: 30 })).toBe(false);
    expect(slotsOverlap(a, { startAt: "2026-12-20T09:30:00.001Z", durationMin: 30 })).toBe(true);
  });
});

describe("the hospital day across the UTC 18:30 edge", () => {
  it("puts 18:29:59 UTC on the same hospital date and 18:30:00 UTC on the next", () => {
    expect(scheduleDateOf("2026-12-19T18:29:59.999Z")).toBe("2026-12-19");
    expect(scheduleDateOf("2026-12-19T18:30:00.000Z")).toBe("2026-12-20");
    expect(scheduleDayBounds("2026-12-20")).toEqual({ from: "2026-12-19T18:30:00.000Z", to: "2026-12-20T18:30:00.000Z" });
    expect(() => scheduleDayBounds("2026-02-30")).toThrow(TypeError);
  });
});

describe("words and codes", () => {
  it("covers every anaesthesia type", () => {
    for (const t of ANAESTHESIA_TYPES) {
      expect(ANAESTHESIA_LABELS[t]).toBeTypeOf("string");
      expect(ANAESTHESIA_SERVICE_CODES[t]).toMatch(/^OT-ANAES-/);
    }
  });
  it("validates item use by kind", () => {
    expect(itemUseProblem({ kind: "CONSUMABLE", units: 5, serialNo: null })).toBeNull();
    expect(itemUseProblem({ kind: "DRUG", units: 999, serialNo: null })).toBeNull();
    expect(itemUseProblem({ kind: "DRUG", units: 1000, serialNo: null })).toBe("bad_units");
    expect(itemUseProblem({ kind: "DRUG", units: 0, serialNo: null })).toBe("bad_units");
    expect(itemUseProblem({ kind: "IMPLANT", units: 1, serialNo: "SN-1" })).toBeNull();
    expect(itemUseProblem({ kind: "IMPLANT", units: 1, serialNo: null })).toBe("serial_required");
    expect(itemUseProblem({ kind: "IMPLANT", units: 2, serialNo: "SN-1" })).toBe("implant_one_unit");
    expect(itemUseProblem({ kind: "CONSUMABLE", units: 1, serialNo: "SN-1" })).toBe("serial_not_allowed");
    expect(itemUseProblem({ kind: "TOY", units: 1, serialNo: null })).toBe("bad_kind");
  });
});

describe("the close checklist", () => {
  const times = { inOtAt: "a", incisionAt: "b", closureAt: "c", outOtAt: "d" };
  it("is empty when everything is done", () => {
    expect(closeMissing({ completedPhases: CHECKLIST_PHASES, operationNoteSigned: true, anaesthesiaSigned: true, times })).toEqual([]);
  });
  it("lists everything missing in a fixed order with words", () => {
    const all = closeMissing({ completedPhases: [], operationNoteSigned: false, anaesthesiaSigned: false, times: {} });
    expect(all.map((m) => m.code)).toEqual([
      "SIGN_IN_MISSING",
      "TIME_OUT_MISSING",
      "SIGN_OUT_MISSING",
      "OPERATION_NOTE_UNSIGNED",
      "ANAESTHESIA_RECORD_UNSIGNED",
      "IN_OT_TIME_MISSING",
      "INCISION_TIME_MISSING",
      "CLOSURE_TIME_MISSING",
      "OUT_OT_TIME_MISSING",
    ]);
    for (const m of all) expect(m.text.length).toBeGreaterThan(10);
    expect(closeMissing({ completedPhases: ["SIGN_IN", "TIME_OUT"], operationNoteSigned: true, anaesthesiaSigned: true, times }).map((m) => m.code)).toEqual(["SIGN_OUT_MISSING"]);
    expect(closeMissing({ completedPhases: CHECKLIST_PHASES, operationNoteSigned: true, anaesthesiaSigned: true, times: { ...times, outOtAt: null } }).map((m) => m.code)).toEqual(["OUT_OT_TIME_MISSING"]);
  });
});

describe("caseTimeBeforePhase (O6, in time)", () => {
  const phases = [{ phase: "TIME_OUT", completedAt: "2026-12-19T10:00:00.000Z" }, { phase: "SIGN_OUT", completedAt: "2026-12-19T11:00:00.000Z" }];
  it("flags an incision before the time-out and a leaving before the sign-out, not the equal or later ones", () => {
    expect(caseTimeBeforePhase({ incisionAt: "2026-12-19T09:59:59.000Z" }, phases)).toEqual([{ field: "incisionAt", phase: "TIME_OUT" }]);
    expect(caseTimeBeforePhase({ outOtAt: "2026-12-19T10:59:00.000Z" }, phases)).toEqual([{ field: "outOtAt", phase: "SIGN_OUT" }]);
    expect(caseTimeBeforePhase({ incisionAt: "2026-12-19T10:00:00.000Z", outOtAt: "2026-12-19T11:00:00.000Z" }, phases)).toEqual([]);
    expect(caseTimeBeforePhase({ incisionAt: "2026-12-19T09:00:00.000Z" }, [])).toEqual([]);
  });
});
