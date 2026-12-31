import { describe, expect, it } from "vitest";
import {
  attendanceMakesCompletion,
  attendanceOpen,
  attendanceWindow,
  bookingProblem,
  currentThreshold,
  daysLeft,
  daysLeftLabel,
  alertNeedsAcknowledgement,
  sessionBookable,
  sessionLengthOk,
  sessionTransitionAllowed,
  thresholdCrossingDate,
  thresholdsCrossed,
  thresholdsToRaise,
  trainingDueStatus,
  validUntilFor,
} from "./training-rules.js";

describe("validUntilFor", () => {
  it("is the completion date plus the months, minus one day", () => {
    expect(validUntilFor("2026-12-22", 24)).toBe("2028-12-21");
    expect(validUntilFor("2026-01-01", 12)).toBe("2026-12-31");
    expect(validUntilFor("2026-12-22", 1)).toBe("2027-01-21");
  });
  it("can end on 29 February", () => {
    expect(validUntilFor("2023-03-01", 12)).toBe("2024-02-29");
    expect(validUntilFor("2020-03-01", 48)).toBe("2024-02-29");
  });
  it("clamps a missing day to the month end before taking the day off (as PostgreSQL does)", () => {
    expect(validUntilFor("2024-02-29", 12)).toBe("2025-02-27");
    expect(validUntilFor("2026-08-31", 6)).toBe("2027-02-27");
    expect(validUntilFor("2026-01-31", 1)).toBe("2026-02-27");
  });
  it("is null for a course that never expires, and refuses nonsense", () => {
    expect(validUntilFor("2026-12-22", null)).toBeNull();
    for (const m of [0, -1, 121, 1.5, NaN, "12"]) expect(() => validUntilFor("2026-12-22", m), String(m)).toThrow();
    expect(() => validUntilFor("2026-02-30", 12)).toThrow();
  });
});

describe("trainingDueStatus", () => {
  const today = "2026-12-22";
  it("never done is DUE; no expiry is CURRENT", () => {
    expect(trainingDueStatus({ hasCompletion: false }, today)).toBe("DUE");
    expect(trainingDueStatus({ hasCompletion: true, latestValidUntil: null }, today)).toBe("CURRENT");
  });
  it("a certificate expiring in exactly 30 days is EXPIRING, in 31 days CURRENT, today still valid, yesterday EXPIRED", () => {
    expect(trainingDueStatus({ hasCompletion: true, latestValidUntil: "2027-01-21" }, today)).toBe("EXPIRING");
    expect(trainingDueStatus({ hasCompletion: true, latestValidUntil: "2027-01-22" }, today)).toBe("CURRENT");
    expect(trainingDueStatus({ hasCompletion: true, latestValidUntil: today }, today)).toBe("EXPIRING");
    expect(trainingDueStatus({ hasCompletion: true, latestValidUntil: "2026-12-21" }, today)).toBe("EXPIRED");
  });
  it("works across a leap day and a year end", () => {
    expect(trainingDueStatus({ hasCompletion: true, latestValidUntil: "2024-02-29" }, "2024-03-01")).toBe("EXPIRED");
    expect(trainingDueStatus({ hasCompletion: true, latestValidUntil: "2024-02-29" }, "2024-01-30")).toBe("EXPIRING");
    expect(trainingDueStatus({ hasCompletion: true, latestValidUntil: "2027-01-31" }, "2026-12-31")).toBe("CURRENT");
  });
  it("refuses a bad today", () => {
    expect(() => trainingDueStatus({ hasCompletion: true, latestValidUntil: null }, "2026-13-01")).toThrow();
  });
  it("daysLeft", () => {
    expect(daysLeft("2026-12-25", "2026-12-22")).toBe(3);
    expect(daysLeft("2026-12-20", "2026-12-22")).toBe(-2);
    expect(daysLeft(null, "2026-12-22")).toBeNull();
  });
});

describe("sessions and attendance", () => {
  const session = { status: "SCHEDULED", startsAt: "2026-12-22T04:00:00.000Z", endsAt: "2026-12-22T08:00:00.000Z" };
  it("the state machine", () => {
    expect(sessionTransitionAllowed("SCHEDULED", "HELD")).toBe(true);
    expect(sessionTransitionAllowed("SCHEDULED", "CANCELLED")).toBe(true);
    for (const from of ["HELD", "CANCELLED"]) for (const to of ["SCHEDULED", "HELD", "CANCELLED"]) expect(sessionTransitionAllowed(from, to)).toBe(false);
    expect(sessionTransitionAllowed("NOPE", "HELD")).toBe(false);
  });
  it("length is positive and at most 12 hours", () => {
    expect(sessionLengthOk("2026-12-22T04:00:00Z", "2026-12-22T16:00:00Z")).toBe(true);
    expect(sessionLengthOk("2026-12-22T04:00:00Z", "2026-12-22T16:00:01Z")).toBe(false);
    expect(sessionLengthOk("2026-12-22T04:00:00Z", "2026-12-22T04:00:00Z")).toBe(false);
    expect(sessionLengthOk("2026-12-22T04:00:00Z", "2026-12-22T03:00:00Z")).toBe(false);
  });
  it("attendance opens at the start and closes 7 x 24 hours after the end, both ends inclusive", () => {
    expect(attendanceWindow(session)).toEqual({ opensAt: "2026-12-22T04:00:00.000Z", closesAt: "2026-12-29T08:00:00.000Z" });
    expect(attendanceOpen(session, "2026-12-22T03:59:59Z")).toBe(false);
    expect(attendanceOpen(session, "2026-12-22T04:00:00Z")).toBe(true);
    expect(attendanceOpen(session, "2026-12-29T08:00:00Z")).toBe(true);
    expect(attendanceOpen(session, new Date("2026-12-29T08:00:01Z"))).toBe(false);
    expect(attendanceOpen({ ...session, status: "CANCELLED" }, "2026-12-23T00:00:00Z")).toBe(false);
    expect(attendanceOpen({ ...session, status: "HELD" }, "2026-12-23T00:00:00Z")).toBe(true);
  });
  it("booking only before the start of a scheduled session", () => {
    expect(sessionBookable(session, "2026-12-22T03:59:59Z")).toBe(true);
    expect(sessionBookable(session, "2026-12-22T04:00:00Z")).toBe(false);
    expect(sessionBookable({ ...session, status: "CANCELLED" }, "2026-12-21T00:00:00Z")).toBe(false);
  });
  it("passing, or attending a course with no result, makes a completion", () => {
    expect(attendanceMakesCompletion("ATTENDED", "PASSED")).toBe(true);
    expect(attendanceMakesCompletion("ATTENDED", null)).toBe(true);
    expect(attendanceMakesCompletion("ATTENDED", "FAILED")).toBe(false);
    expect(attendanceMakesCompletion("ABSENT", null)).toBe(false);
    expect(attendanceMakesCompletion("NOT_MARKED", null)).toBe(false);
  });
  it("booking problems", () => {
    expect(bookingProblem({ status: "ACTIVE", lastWorkingDate: null }, "2026-12-30")).toBeNull();
    expect(bookingProblem({ status: "NOTICE", lastWorkingDate: "2026-12-30" }, "2026-12-30")).toBeNull();
    expect(bookingProblem({ status: "NOTICE", lastWorkingDate: "2026-12-29" }, "2026-12-30")).toBe("LEAVES_BEFORE_SESSION");
    expect(bookingProblem({ status: "SUSPENDED", lastWorkingDate: null }, "2026-12-30")).toBe("NOT_ACTIVE");
    expect(bookingProblem({ status: "EXITED", lastWorkingDate: "2026-12-01" }, "2026-12-30")).toBe("NOT_ACTIVE");
  });
});

describe("renewal thresholds", () => {
  const until = "2027-03-01";
  it("crossing dates", () => {
    expect(thresholdCrossingDate("D60", until)).toBe("2026-12-31");
    expect(thresholdCrossingDate("D30", until)).toBe("2027-01-30");
    expect(thresholdCrossingDate("D7", until)).toBe("2027-02-22");
    expect(thresholdCrossingDate("EXPIRED", until)).toBe("2027-03-02");
    expect(thresholdCrossingDate("EXPIRED", "2024-02-28")).toBe("2024-02-29");
    expect(() => thresholdCrossingDate("D5", until)).toThrow();
  });
  it("which threshold a days-left value falls in", () => {
    const at = (left) => currentThreshold("REGISTRATION", "2027-06-30", `${new Date(Date.UTC(2027, 5, 30) - left * 86_400_000).toISOString().slice(0, 10)}`);
    expect(at(61)).toBeNull();
    expect(at(60)).toBe("D60");
    expect(at(31)).toBe("D60");
    expect(at(30)).toBe("D30");
    expect(at(8)).toBe("D30");
    expect(at(7)).toBe("D7");
    expect(at(0)).toBe("D7");
    expect(at(-1)).toBe("EXPIRED");
  });
  it("a certificate has only D30 and EXPIRED", () => {
    expect(thresholdsCrossed("CERTIFICATE", "2027-01-21", "2026-12-22")).toEqual(["D30"]);
    expect(currentThreshold("CERTIFICATE", "2027-01-21", "2026-12-22")).toBe("D30");
    expect(thresholdsCrossed("CERTIFICATE", "2027-01-22", "2026-12-22")).toEqual([]);
    expect(thresholdsCrossed("CERTIFICATE", "2026-12-21", "2026-12-22")).toEqual(["D30", "EXPIRED"]);
    expect(() => thresholdsCrossed("OTHER", "2027-01-21", "2026-12-22")).toThrow();
  });
  it("a registration crossing two thresholds in one day raises both when the job missed a night", () => {
    // D30 is crossed on 2027-01-30 and D7 on 2027-02-22: a run on 2027-02-22 whose previous run was 2027-01-29 raises both.
    expect(thresholdsToRaise("REGISTRATION", "2027-03-01", "2027-02-22", ["D60"], "2027-01-29")).toEqual(["D30", "D7"]);
    // the previous run was on the crossing day itself: D30 is not new
    expect(thresholdsToRaise("REGISTRATION", "2027-03-01", "2027-02-22", [], "2027-01-30")).toEqual(["D7"]);
    // already raised ones are skipped
    expect(thresholdsToRaise("REGISTRATION", "2027-03-01", "2027-02-22", ["D30", "D7"], "2027-01-29")).toEqual([]);
    // a subject never seen: only its current threshold, no back-fill
    expect(thresholdsToRaise("REGISTRATION", "2027-03-01", "2027-02-22", [], null)).toEqual(["D7"]);
    expect(thresholdsToRaise("REGISTRATION", "2027-03-01", "2027-03-02", [], null)).toEqual(["EXPIRED"]);
    expect(thresholdsToRaise("REGISTRATION", "2027-03-01", "2026-12-22", [], null)).toEqual([]);
    // a daily run raises one at a time
    expect(thresholdsToRaise("REGISTRATION", "2027-03-01", "2027-01-30", [], "2027-01-29")).toEqual(["D30"]);
  });
  it("only an expired registration needs the medical superintendent's acknowledgement", () => {
    expect(alertNeedsAcknowledgement("REGISTRATION", "EXPIRED")).toBe(true);
    expect(alertNeedsAcknowledgement("REGISTRATION", "D7")).toBe(false);
    expect(alertNeedsAcknowledgement("CERTIFICATE", "EXPIRED")).toBe(false);
  });
  it("days left in words", () => {
    expect(daysLeftLabel(25)).toBe("Expires in 25 days");
    expect(daysLeftLabel(1)).toBe("Expires in 1 day");
    expect(daysLeftLabel(0)).toBe("Expires today");
    expect(daysLeftLabel(-1)).toBe("Expired 1 day ago");
    expect(daysLeftLabel(-3)).toBe("Expired 3 days ago");
    expect(daysLeftLabel(null)).toBe("Does not expire");
  });
});
