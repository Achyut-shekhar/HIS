import { describe, expect, it } from "vitest";
import {
  END_RECORD_KINDS,
  END_RECORD_KIND_LABELS,
  END_RECORD_STATUSES,
  END_STEPS,
  END_STEP_LABELS,
  END_STOP_REASON,
  FUTURE_TOLERANCE_SECONDS,
  REGISTRAR_DUE_DAYS,
  RETURN_WINDOW_HOURS,
  REVIEW_CLASSIFICATION_FIELDS,
  REVIEW_CLOSE_BLOCK_CODES,
  REVIEW_DUE_DAYS,
  REVIEW_KIND_OF_DISPOSITION,
  REVIEW_KIND_OF_END,
  STAY_END_LIMITS,
  ageYearsAt,
  bodyMayGoTo,
  clinicalTimeProblem,
  daysSinceEnd,
  duesStatus,
  isUnder18At,
  isWithdrawable,
  lamaRelativeRequired,
  mayProposeDeathVoid,
  mayRecordDeparture,
  medicoLegalAfter,
  openSteps,
  refundPayeeRequired,
  registrarDueDate,
  registrarState,
  returnWindowOpen,
  reviewClassificationMissing,
  reviewClassificationStray,
  reviewClosedLate,
  reviewCloseProblems,
  reviewDaysLeft,
  reviewDaysText,
  reviewDueDate,
  reviewOverdue,
  stayEndListed,
  stayEndedReason,
  underlyingCause,
} from "./stay-end-rules.js";
import { DISPOSITION_KINDS } from "./emergency-rules.js";
import { ADMISSION_END_KINDS } from "./discharge-rules.js";

describe("kinds and words", () => {
  it("are the four non-discharge kinds of slice 24's admission end kinds, each with words and a stop reason", () => {
    expect(END_RECORD_KINDS).toEqual(["LAMA", "DEATH", "REFERRED", "ABSCONDED"]);
    for (const k of END_RECORD_KINDS) {
      expect(ADMISSION_END_KINDS).toContain(k);
      expect(END_RECORD_KIND_LABELS[k].length).toBeGreaterThan(3);
      expect(END_STOP_REASON[k].length).toBeGreaterThan(3);
      expect(stayEndedReason(k)).toMatch(/^Stay ended: /);
    }
    expect(END_STOP_REASON).toEqual({ LAMA: "LAMA", DEATH: "Died", REFERRED: "Referred out", ABSCONDED: "Absconded" });
    expect(stayEndedReason("DEATH")).toBe("Stay ended: death");
    expect(() => stayEndedReason("DISCHARGED")).toThrow(TypeError);
    expect(() => stayEndedReason("toString")).toThrow(TypeError);
    expect(END_RECORD_STATUSES).toEqual(["RECORDED", "ENDED", "WITHDRAWN", "VOIDED"]);
  });
  it("withdraw and departure follow E3 and E4: only a RECORDED LAMA or referral", () => {
    for (const kind of END_RECORD_KINDS) {
      expect(isWithdrawable(kind, "RECORDED")).toBe(kind === "LAMA" || kind === "REFERRED");
      expect(mayRecordDeparture(kind, "RECORDED")).toBe(kind === "LAMA" || kind === "REFERRED");
      expect(isWithdrawable(kind, "ENDED")).toBe(false);
      expect(isWithdrawable(kind, "WITHDRAWN")).toBe(false);
      expect(mayRecordDeparture(kind, "VOIDED")).toBe(false);
    }
  });
  it("every step has words, and every kind lists known steps", () => {
    for (const steps of Object.values(END_STEPS)) for (const s of steps) expect(END_STEP_LABELS[s]).toBeTruthy();
    expect(END_STEPS.DEATH).toHaveLength(6);
  });
});

describe("clinical times: at most 2 minutes ahead, not before the ward arrival", () => {
  const now = "2026-12-20T10:00:00.000Z";
  const arrival = "2026-12-20T06:00:00.000Z";
  const plus = (t, sec) => new Date(Date.parse(t) + sec * 1000).toISOString();
  it("allows exactly 2 minutes ahead and refuses a millisecond more", () => {
    expect(FUTURE_TOLERANCE_SECONDS).toBe(120);
    expect(clinicalTimeProblem(plus(now, 120), { wardArrivedAt: arrival, now })).toBeNull();
    expect(clinicalTimeProblem(new Date(Date.parse(now) + 120_001).toISOString(), { wardArrivedAt: arrival, now })).toBe("FUTURE");
  });
  it("allows the ward arrival itself and refuses a minute before", () => {
    expect(clinicalTimeProblem(arrival, { wardArrivedAt: arrival, now })).toBeNull();
    expect(clinicalTimeProblem(new Date(Date.parse(arrival) - 60_000).toISOString(), { wardArrivedAt: arrival, now })).toBe("BEFORE_ARRIVAL");
  });
  it("compares with the minute of the arrival (the screens record whole minutes)", () => {
    const arrived = "2026-12-20T10:05:42.000Z";
    const nowAt = "2026-12-20T11:00:00.000Z";
    expect(clinicalTimeProblem("2026-12-20T10:05:00.000Z", { wardArrivedAt: arrived, now: nowAt })).toBeNull();
    expect(clinicalTimeProblem("2026-12-20T10:04:59.999Z", { wardArrivedAt: arrived, now: nowAt })).toBe("BEFORE_ARRIVAL");
  });
  it("accepts Dates and refuses what is not an instant", () => {
    expect(clinicalTimeProblem(new Date(now), { wardArrivedAt: new Date(arrival), now: new Date(now) })).toBeNull();
    for (const bad of ["", "not a time", null, undefined, NaN, {}]) expect(clinicalTimeProblem(bad, { wardArrivedAt: arrival, now })).toBe("INVALID");
  });
  it("a death time at 18:29:59 and 18:30:00 UTC is only compared as an instant (the clock is not the date)", () => {
    const n = "2026-12-20T18:35:00.000Z";
    expect(clinicalTimeProblem("2026-12-20T18:29:59.000Z", { wardArrivedAt: arrival, now: n })).toBeNull();
    expect(clinicalTimeProblem("2026-12-20T18:30:00.000Z", { wardArrivedAt: arrival, now: n })).toBeNull();
    expect(clinicalTimeProblem("2026-12-20T18:37:01.000Z", { wardArrivedAt: arrival, now: n })).toBe("FUTURE");
  });
});

describe("the under-18 rule", () => {
  it("is an adult on the 18th birthday in hospital time, under 18 the second before", () => {
    // 2008-12-21 turns 18 on 2026-12-21 00:00 IST = 2026-12-20T18:30:00Z.
    expect(isUnder18At("2008-12-21", "2026-12-20T18:29:59.000Z")).toBe(true);
    expect(isUnder18At("2008-12-21", "2026-12-20T18:30:00.000Z")).toBe(false);
    expect(ageYearsAt("2008-12-21", "2026-12-20T18:29:59.000Z")).toBe(17);
    expect(ageYearsAt("2008-12-21", "2026-12-20T18:30:00.000Z")).toBe(18);
  });
  it("handles a 29 February birthday and a birth date after the day", () => {
    // As PostgreSQL age() counts (the database guard of the LAMA form): the 18th birthday of 29 February is reached on 1 March in a common year (SE-C8).
    expect(ageYearsAt("2008-02-29", new Date("2026-02-27T18:30:00.000Z"))).toBe(17); // 28 Feb IST
    expect(ageYearsAt("2008-02-29", new Date("2026-02-28T18:30:00.000Z"))).toBe(18); // 1 Mar IST
    expect(ageYearsAt("2026-12-21", "2026-12-20T10:00:00.000Z")).toBe(0);
    expect(isUnder18At("2026-12-21", "2026-12-20T10:00:00.000Z")).toBe(true);
  });
  it("refuses a birth date that is not a date, and never echoes it", () => {
    for (const bad of ["", "2008-13-01", "20081221", null, undefined, 5]) expect(() => ageYearsAt(bad, "2026-12-20T10:00:00.000Z")).toThrow(TypeError);
    try {
      ageYearsAt("2008-13-45", "2026-12-20T10:00:00.000Z");
    } catch (e) {
      expect(String(e.message)).not.toContain("2008");
    }
  });
  it("needs a relative when under 18 or unable to sign", () => {
    expect(lamaRelativeRequired({ under18: true, unableToSign: false })).toBe("UNDER_18");
    expect(lamaRelativeRequired({ under18: false, unableToSign: true })).toBe("UNABLE_TO_SIGN");
    expect(lamaRelativeRequired({ under18: true, unableToSign: true })).toBe("UNDER_18");
    expect(lamaRelativeRequired({ under18: false, unableToSign: false })).toBeNull();
    expect(lamaRelativeRequired({})).toBeNull();
  });
});

describe("dues at the event", () => {
  it("is settled at zero or more, outstanding below zero, panel whatever the balance", () => {
    expect(duesStatus({ balancePaise: 0 })).toBe("SETTLED");
    expect(duesStatus({ balancePaise: 5000 })).toBe("SETTLED");
    expect(duesStatus({ balancePaise: -1 })).toBe("OUTSTANDING");
    expect(duesStatus({ balancePaise: -100, isPanel: true })).toBe("PANEL");
    expect(duesStatus({ balancePaise: 100, isPanel: true })).toBe("PANEL");
  });
  it("refuses a float or a non-number balance: money is whole paise", () => {
    for (const bad of [1.5, 0.1 + 0.2, NaN, Infinity, "100", null, undefined, 2 ** 53]) expect(() => duesStatus({ balancePaise: bad })).toThrow(TypeError);
  });
  it("counts days since the end on hospital dates, across midnight IST", () => {
    expect(daysSinceEnd("2026-12-20T18:29:59.000Z", "2026-12-20")).toBe(0);
    expect(daysSinceEnd("2026-12-20T18:30:00.000Z", "2026-12-20")).toBe(-1); // the end is on 21 Dec IST: not yet
    expect(daysSinceEnd("2026-12-10T18:30:00.000Z", "2026-12-20")).toBe(9);
  });
  it("a refund after a death needs a named relative", () => {
    expect(refundPayeeRequired("DEATH")).toBe(true);
    for (const k of ["LAMA", "REFERRED", "ABSCONDED", "DISCHARGED"]) expect(refundPayeeRequired(k)).toBe(false);
  });
});

describe("medico-legal and the body", () => {
  it("only ever goes from false to true", () => {
    expect(medicoLegalAfter(false, false)).toBe(false);
    expect(medicoLegalAfter(false, true)).toBe(true);
    expect(medicoLegalAfter(true, false)).toBe(true);
    expect(medicoLegalAfter(true, true)).toBe(true);
  });
  it("a medico-legal body goes only to the police; money is not an input", () => {
    expect(bodyMayGoTo({ medicoLegal: true, handedTo: "RELATIVES" })).toBe(false);
    expect(bodyMayGoTo({ medicoLegal: true, handedTo: "POLICE" })).toBe(true);
    expect(bodyMayGoTo({ medicoLegal: false, handedTo: "RELATIVES" })).toBe(true);
    expect(bodyMayGoTo({ medicoLegal: false, handedTo: "POLICE" })).toBe(true);
    expect(bodyMayGoTo({ medicoLegal: false, handedTo: "MORTUARY" })).toBe(false);
    expect(bodyMayGoTo({ medicoLegal: "yes", handedTo: "RELATIVES" })).toBe(true);
  });
  it("a death is voided only before the body leaves the ward", () => {
    expect(mayProposeDeathVoid({ status: "RECORDED", bodyLeftAt: null })).toBe(true);
    expect(mayProposeDeathVoid({ status: "RECORDED", bodyLeftAt: "2026-12-20T10:00:00.000Z" })).toBe(false);
    expect(mayProposeDeathVoid({ status: "ENDED", bodyLeftAt: null })).toBe(false);
    expect(mayProposeDeathVoid({ status: "VOIDED", bodyLeftAt: null })).toBe(false);
  });
});

describe("the underlying cause is the last line filled", () => {
  const line = (text) => ({ text, interval: null });
  it("is (a) alone, then (b), then (c)", () => {
    expect(underlyingCause({ immediate: line("Cardiac arrest") })).toEqual({ line: "A", text: "Cardiac arrest" });
    expect(underlyingCause({ immediate: line("a"), antecedentB: line("b") })).toEqual({ line: "B", text: "b" });
    expect(underlyingCause({ immediate: line("a"), antecedentB: line("b"), antecedentC: line("c") })).toEqual({ line: "C", text: "c" });
  });
  it("is null without (a), or when (c) has no (b)", () => {
    expect(underlyingCause({})).toBeNull();
    expect(underlyingCause()).toBeNull();
    expect(underlyingCause({ immediate: line("  ") })).toBeNull();
    expect(underlyingCause({ immediate: line("a"), antecedentC: line("c") })).toBeNull();
  });
});

describe("registrar report due 21 days after the death", () => {
  it("counts hospital dates: 18:29:59 and 18:30:00 UTC are different days", () => {
    expect(REGISTRAR_DUE_DAYS).toBe(21);
    expect(registrarDueDate("2026-12-20T18:29:59.000Z")).toBe("2027-01-10");
    expect(registrarDueDate("2026-12-20T18:30:00.000Z")).toBe("2027-01-11");
    expect(registrarDueDate(new Date("2026-12-20T18:30:00.000Z"))).toBe("2027-01-11");
  });
  it("is due on the due date itself, overdue the day after, reported once reported", () => {
    expect(registrarState({ dueDate: "2027-01-10", today: "2027-01-10" })).toBe("DUE");
    expect(registrarState({ dueDate: "2027-01-10", today: "2027-01-11" })).toBe("OVERDUE");
    expect(registrarState({ dueDate: "2027-01-10", reportedOn: "2027-01-12", today: "2027-02-01" })).toBe("REPORTED");
  });
});

describe("steps open on a live record only", () => {
  it("lists what is not done, in order", () => {
    expect(openSteps("DEATH", "RECORDED", { CERTIFICATE_SIGNED: true })).toEqual(["SUMMARY_SIGNED", "RELATIVES_INFORMED", "BODY_LEFT_WARD", "BODY_HANDED_OVER", "REGISTRAR_REPORTED"]);
    expect(openSteps("LAMA", "RECORDED")).toEqual(["LEFT"]);
    expect(openSteps("LAMA", "ENDED", { LEFT: true })).toEqual([]);
    expect(openSteps("ABSCONDED", "ENDED", { MS_ACKNOWLEDGED: false })).toEqual(["MS_ACKNOWLEDGED"]);
  });
  it("a withdrawn or voided record has none, and an unknown kind throws", () => {
    expect(openSteps("LAMA", "WITHDRAWN")).toEqual([]);
    expect(openSteps("DEATH", "VOIDED")).toEqual([]);
    expect(() => openSteps("DISCHARGED", "RECORDED")).toThrow(TypeError);
    expect(() => openSteps("constructor", "RECORDED")).toThrow(TypeError);
  });
  it("lists a record of the last 30 days, or any with an open step", () => {
    const today = "2026-12-20";
    expect(stayEndListed({ recordedAt: "2026-11-20T10:00:00.000Z", kind: "LAMA", status: "ENDED", done: { LEFT: true }, today })).toBe(true); // exactly 30 days
    expect(stayEndListed({ recordedAt: "2026-11-19T10:00:00.000Z", kind: "LAMA", status: "ENDED", done: { LEFT: true }, today })).toBe(false);
    expect(stayEndListed({ recordedAt: "2026-01-01T10:00:00.000Z", kind: "DEATH", status: "ENDED", done: {}, today })).toBe(true);
    expect(stayEndListed({ recordedAt: "2026-12-19T10:00:00.000Z", kind: "LAMA", status: "WITHDRAWN", today })).toBe(false);
  });
});

describe("the 72-hour return window", () => {
  const end = "2026-12-17T10:00:00.000Z";
  it("is open to and including 72 hours after the end, closed a millisecond later", () => {
    expect(RETURN_WINDOW_HOURS).toBe(72);
    expect(returnWindowOpen({ endedAt: end, now: "2026-12-20T10:00:00.000Z" })).toBe(true);
    expect(returnWindowOpen({ endedAt: end, now: "2026-12-20T10:00:00.001Z" })).toBe(false);
    expect(returnWindowOpen({ endedAt: end, now: "2026-12-17T10:00:00.000Z" })).toBe(true);
    expect(returnWindowOpen({ endedAt: end, now: "2026-12-17T09:00:00.000Z" })).toBe(true);
  });
  it("is open while the body is still on the bed (no end yet), and closed for a bad instant", () => {
    expect(returnWindowOpen({ endedAt: null, now: "2030-01-01T00:00:00.000Z" })).toBe(true);
    expect(returnWindowOpen({ now: "2030-01-01T00:00:00.000Z" })).toBe(true);
    expect(returnWindowOpen({ endedAt: "nope", now: "2026-12-20T10:00:00.000Z" })).toBe(false);
  });
});

describe("review due dates", () => {
  it("is 7 days for a death and a LAMA, 14 for a referral, from the event's hospital date", () => {
    expect(REVIEW_DUE_DAYS).toEqual({ DEATH: 7, LAMA: 7, REFERRAL: 14 });
    expect(reviewDueDate("DEATH", "2026-12-20T10:00:00.000Z")).toBe("2026-12-27");
    expect(reviewDueDate("LAMA", "2026-12-20T10:00:00.000Z")).toBe("2026-12-27");
    expect(reviewDueDate("REFERRAL", "2026-12-20T10:00:00.000Z")).toBe("2027-01-03");
  });
  it("moves a day at midnight IST: 18:29:59 UTC is still the 20th, 18:30:00 UTC is the 21st", () => {
    expect(reviewDueDate("DEATH", "2026-12-20T18:29:59.000Z")).toBe("2026-12-27");
    expect(reviewDueDate("DEATH", "2026-12-20T18:30:00.000Z")).toBe("2026-12-28");
    expect(reviewDueDate("REFERRAL", new Date("2026-12-31T18:30:00.000Z"))).toBe("2027-01-15");
  });
  it("refuses an unknown kind", () => {
    for (const bad of ["ABSCONDED", "", "constructor", undefined, null]) expect(() => reviewDueDate(bad, "2026-12-20T10:00:00.000Z")).toThrow(TypeError);
  });
  it("maps end kinds and emergency dispositions to review kinds; an absconding and the other dispositions have none", () => {
    expect(REVIEW_KIND_OF_END).toEqual({ LAMA: "LAMA", DEATH: "DEATH", REFERRED: "REFERRAL" });
    expect(REVIEW_KIND_OF_END.ABSCONDED).toBeUndefined();
    for (const d of DISPOSITION_KINDS) expect(REVIEW_KIND_OF_DISPOSITION[d] !== undefined).toBe(["LAMA", "DEATH", "REFERRED_OUT"].includes(d));
  });
  it("days left, overdue and the words", () => {
    expect(reviewDaysLeft("2026-12-25", "2026-12-20")).toBe(5);
    expect(reviewDaysLeft("2026-12-20", "2026-12-20")).toBe(0);
    expect(reviewDaysLeft("2026-12-11", "2026-12-20")).toBe(-9);
    expect(reviewDaysText(5)).toBe("5 days left");
    expect(reviewDaysText(1)).toBe("1 day left");
    expect(reviewDaysText(0)).toBe("Due today");
    expect(reviewDaysText(-1)).toBe("1 day overdue");
    expect(reviewDaysText(-9)).toBe("9 days overdue");
    expect(() => reviewDaysText(1.5)).toThrow(TypeError);
    expect(reviewOverdue({ status: "OPEN", dueDate: "2026-12-20", today: "2026-12-20" })).toBe(false);
    expect(reviewOverdue({ status: "OPEN", dueDate: "2026-12-20", today: "2026-12-21" })).toBe(true);
    expect(reviewOverdue({ status: "CLOSED", dueDate: "2026-12-01", today: "2026-12-21" })).toBe(false);
    expect(reviewOverdue({ status: "VOID", dueDate: "2026-12-01", today: "2026-12-21" })).toBe(false);
  });
  it("closing late is decided on the hospital date of the closing", () => {
    expect(reviewClosedLate({ dueDate: "2026-12-27", closedAt: "2026-12-27T18:29:59.000Z" })).toBe(false);
    expect(reviewClosedLate({ dueDate: "2026-12-27", closedAt: "2026-12-27T18:30:00.000Z" })).toBe(true);
  });
});

describe("what blocks closing a review", () => {
  const today = "2026-12-20";
  const findings = "x".repeat(30);
  it("lists every missing part at once", () => {
    const p = reviewCloseProblems({ kind: "DEATH" }, today);
    expect(p.map((x) => x.code)).toEqual(["NO_MEETING_DATE", "NO_FINDINGS", "NO_CLASSIFICATION"]);
    for (const x of p) expect(x.text.length).toBeGreaterThan(5);
  });
  it("accepts a complete review of each kind, false counting as an answer", () => {
    expect(reviewCloseProblems({ kind: "DEATH", meetingDate: today, findings, classification: { deathClassification: "EXPECTED" } }, today)).toEqual([]);
    expect(reviewCloseProblems({ kind: "LAMA", meetingDate: today, findings, classification: { lamaMainReason: "FINANCIAL", lamaPreventable: false } }, today)).toEqual([]);
    expect(reviewCloseProblems({ kind: "REFERRAL", meetingDate: "2026-12-01", findings, classification: { referralAppropriate: false, referralGap: "NONE" } }, today)).toEqual([]);
  });
  it("needs 30 characters of findings, a meeting date of today or earlier, and only the kind's own classification", () => {
    expect(reviewCloseProblems({ kind: "DEATH", meetingDate: today, findings: "x".repeat(29), classification: { deathClassification: "EXPECTED" } }, today).map((p) => p.code)).toEqual(["NO_FINDINGS"]);
    expect(reviewCloseProblems({ kind: "DEATH", meetingDate: "2026-12-21", findings, classification: { deathClassification: "EXPECTED" } }, today).map((p) => p.code)).toEqual(["MEETING_IN_FUTURE"]);
    expect(reviewCloseProblems({ kind: "DEATH", meetingDate: "not a date", findings, classification: { deathClassification: "EXPECTED" } }, today).map((p) => p.code)).toEqual(["MEETING_IN_FUTURE"]);
    expect(reviewCloseProblems({ kind: "DEATH", meetingDate: today, findings, classification: { deathClassification: "EXPECTED", lamaPreventable: true } }, today).map((p) => p.code)).toEqual(["STRAY_CLASSIFICATION"]);
    expect(reviewCloseProblems({ kind: "LAMA", meetingDate: today, findings, classification: { lamaMainReason: "FINANCIAL" } }, today).map((p) => p.code)).toEqual(["NO_CLASSIFICATION"]);
    expect(reviewCloseProblems({ kind: "DEATH", meetingDate: today, findings: null, classification: { deathClassification: "EXPECTED" } }, today).map((p) => p.code)).toEqual(["NO_FINDINGS"]);
  });
  it("knows the classification fields per kind and every block code has words", () => {
    expect(reviewClassificationMissing("REFERRAL", { referralAppropriate: true })).toEqual(["referralGap"]);
    expect(reviewClassificationStray("REFERRAL", { referralAppropriate: true, deathClassification: "EXPECTED" })).toEqual(["deathClassification"]);
    expect(Object.keys(REVIEW_CLASSIFICATION_FIELDS)).toEqual(["DEATH", "LAMA", "REFERRAL"]);
    expect(REVIEW_CLOSE_BLOCK_CODES).toHaveLength(5);
    expect(() => reviewClassificationMissing("ABSCONDED")).toThrow(TypeError);
  });
});

describe("limits", () => {
  it("hold the minimums of the spec", () => {
    expect(STAY_END_LIMITS.risksMin).toBe(20);
    expect(STAY_END_LIMITS.withdrawReasonMin).toBe(10);
    expect(STAY_END_LIMITS.searchMin).toBe(20);
    expect(STAY_END_LIMITS.policeReasonMin).toBe(10);
    expect(STAY_END_LIMITS.voidReasonMin).toBe(20);
  });
});
