import { describe, expect, it } from "vitest";
import { ageText, formatDay, formatInstant, formatTime } from "./when.js";

describe("when", () => {
  it("shows a hospital date as day, month and year", () => {
    expect(formatDay("2026-12-14")).toBe("14 Dec 2026");
    expect(formatDay("2027-01-01")).toBe("1 Jan 2027");
    expect(formatDay("2026-02-30")).toBe("");
    expect(formatDay("14/12/2026")).toBe("");
    expect(formatDay(null)).toBe("");
  });

  it("shows an instant in hospital time", () => {
    expect(formatInstant("2026-12-14T04:35:00.000Z")).toBe("14 Dec 2026, 10:05");
    expect(formatInstant("2026-12-14T20:00:00.000Z")).toBe("15 Dec 2026, 01:30"); // after midnight in the hospital
    expect(formatInstant("not a time")).toBe("");
    expect(formatTime("2026-12-14T04:35:00.000Z")).toBe("10:05");
    expect(formatTime("2026-12-14T20:00:00.000Z")).toBe("01:30");
    expect(formatTime(null)).toBe("");
  });

  it("says how long ago", () => {
    const now = new Date("2026-12-14T12:00:00.000Z");
    expect(ageText("2026-12-14T11:59:30.000Z", now)).toBe("just now");
    expect(ageText("2026-12-14T11:59:00.000Z", now)).toBe("1 minute");
    expect(ageText("2026-12-14T10:00:00.000Z", now)).toBe("2 hours");
    expect(ageText("2026-12-11T12:00:00.000Z", now)).toBe("3 days");
  });
});
