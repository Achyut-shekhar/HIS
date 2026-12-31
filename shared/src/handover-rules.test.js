import { describe, expect, it } from "vitest";
import {
  acceptOpensAt,
  acceptRefusal,
  addendumClosesAt,
  canAcceptAt,
  canAddendumAt,
  canSubmitAt,
  canWriteShift,
  flagFromAt,
  flagShifts,
  handoverFlag,
  initialsOf,
  lookbackFromDate,
  missingNotes,
  submitOpensAt,
  writableShifts,
} from "./handover-rules.js";

const MORNING = { date: "2026-12-18", shift: "MORNING" }; // 02:30Z to 08:30Z
const E = Date.parse("2026-12-18T08:30:00Z"); // its end
const at = (offsetMin) => new Date(E + offsetMin * 60_000).toISOString();

describe("handover windows", () => {
  it("opens submit 60 minutes and accept 30 minutes before the shift ends, and addenda until 48 hours after", () => {
    expect(submitOpensAt(MORNING)).toBe("2026-12-18T07:30:00.000Z");
    expect(acceptOpensAt(MORNING)).toBe("2026-12-18T08:00:00.000Z");
    expect(addendumClosesAt(MORNING)).toBe("2026-12-20T08:30:00.000Z");
    expect(flagFromAt(MORNING)).toBe("2026-12-18T09:00:00.000Z");
  });
  it("applies the edges (inclusive)", () => {
    expect(canSubmitAt(MORNING, at(-61))).toBe(false);
    expect(canSubmitAt(MORNING, at(-60))).toBe(true);
    expect(canAcceptAt(MORNING, at(-31))).toBe(false);
    expect(canAcceptAt(MORNING, at(-30))).toBe(true);
    expect(canAddendumAt(MORNING, at(48 * 60))).toBe(true);
    expect(canAddendumAt(MORNING, at(48 * 60 + 1))).toBe(false);
  });
  it("lets a nurse write the shift in progress and the one before, not an earlier or a later one", () => {
    const now = "2026-12-18T05:00:00Z"; // morning
    expect(writableShifts(now).map((s) => `${s.date} ${s.shift}`)).toEqual(["2026-12-18 MORNING", "2026-12-17 NIGHT"]);
    expect(canWriteShift({ date: "2026-12-17", shift: "NIGHT" }, now)).toBe(true);
    expect(canWriteShift({ date: "2026-12-17", shift: "EVENING" }, now)).toBe(false);
    expect(canWriteShift({ date: "2026-12-18", shift: "EVENING" }, now)).toBe(false);
  });
  it("refuses a bad instant", () => {
    expect(() => canSubmitAt(MORNING, "soon")).toThrow(TypeError);
  });
});

describe("handover flags", () => {
  const base = { key: MORNING, hadPatients: true, handoverFirstDate: "2026-12-01" };
  it("flags NOT_ACCEPTED from exactly 30 minutes after the shift ends", () => {
    expect(handoverFlag({ ...base, status: "SUBMITTED", now: at(29) })).toBe(null);
    expect(handoverFlag({ ...base, status: "SUBMITTED", now: at(30) })).toBe("NOT_ACCEPTED");
  });
  it("flags NOT_ACCEPTED even with the setting off, and with no patients", () => {
    expect(handoverFlag({ ...base, status: "SUBMITTED", now: at(31), handoverFirstDate: null, hadPatients: false })).toBe("NOT_ACCEPTED");
  });
  it("clears when accepted or closed", () => {
    for (const status of ["ACCEPTED", "CLOSED"]) expect(handoverFlag({ ...base, status, now: at(600) })).toBe(null);
  });
  it("flags NOT_HANDED_OVER for a missing or draft handover of a unit that had patients", () => {
    expect(handoverFlag({ ...base, status: null, now: at(29) })).toBe(null);
    expect(handoverFlag({ ...base, status: null, now: at(30) })).toBe("NOT_HANDED_OVER");
    expect(handoverFlag({ ...base, status: "DRAFT", now: at(30) })).toBe("NOT_HANDED_OVER");
  });
  it("does not flag a unit with no patients, or when the first date is unset or after the shift", () => {
    expect(handoverFlag({ ...base, status: null, hadPatients: false, now: at(60) })).toBe(null);
    expect(handoverFlag({ ...base, status: null, handoverFirstDate: null, now: at(60) })).toBe(null);
    expect(handoverFlag({ ...base, status: null, handoverFirstDate: "2026-12-19", now: at(60) })).toBe(null);
    expect(handoverFlag({ ...base, status: null, handoverFirstDate: "2026-12-18", now: at(60) })).toBe("NOT_HANDED_OVER");
    expect(handoverFlag({ ...base, status: null, handoverFirstDate: "garbage", now: at(60) })).toBe(null);
  });
  it("looks back 3 days", () => {
    const now = "2026-12-18T10:00:00Z";
    const shifts = flagShifts(now);
    expect(shifts).toHaveLength(9);
    expect(shifts[0].end > "2026-12-15T10:00:00.000Z").toBe(true);
    expect(shifts.at(-1).end <= now).toBe(true);
    expect(lookbackFromDate(now)).toBe("2026-12-15");
  });
});

describe("accepting and notes", () => {
  it("refuses the submitter and any note author, by staff id", () => {
    expect(acceptRefusal({ staffId: "a", submittedBy: "a", noteAuthorIds: [] })).toBe("SUBMITTER");
    expect(acceptRefusal({ staffId: "b", submittedBy: "a", noteAuthorIds: ["c", "b"] })).toBe("NOTE_AUTHOR");
    expect(acceptRefusal({ staffId: "d", submittedBy: "a", noteAuthorIds: ["c", "b"] })).toBe(null);
    expect(acceptRefusal({ staffId: null, submittedBy: null, noteAuthorIds: [] })).toBe(null);
  });
  it("lists the patients with no note in bed order", () => {
    expect(missingNotes(["a1", "a2", "a3"], ["a2"])).toEqual(["a1", "a3"]);
    expect(missingNotes([], [])).toEqual([]);
  });
});

describe("initials", () => {
  it("takes the first letter of each word", () => {
    expect(initialsOf("Zakir Singh Yadav")).toBe("ZSY");
    expect(initialsOf("  kavita   rani naidu ")).toBe("KRN");
    expect(initialsOf("Renu")).toBe("R");
    expect(initialsOf("Dr. A. K. Rawat")).toBe("DAKR");
  });
  it("handles scripts, marks and junk without leaking the name", () => {
    expect(initialsOf("राम कुमार")).toBe("रक");
    expect(initialsOf("O'Neil de la Cruz")).toBe("ODLC");
    expect(initialsOf("A B C D E F G")).toBe("ABCDE");
    for (const v of ["", "   ", "12 34", null, undefined, 7]) expect(initialsOf(v)).toBe("?");
    expect(initialsOf("Zakir Singh Yadav")).not.toContain("akir");
  });
});
