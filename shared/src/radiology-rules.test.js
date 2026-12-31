import { describe, expect, it } from "vitest";
import {
  bookedText, bookingHours, canMoveBooking, checkBookingTime, contrastKidneyCheck, freeIntervals, isCriticalOverdue, isPacsTemplate,
  pacsViewerUrl, rangesOverlap, slotEnd,
} from "./radiology-rules.js";

// 18 Dec 2026 hospital time is UTC+5:30: 08:00 IST = 02:30Z. "now" is 10:00 IST on 17 Dec.
const NOW = new Date("2026-12-17T04:30:00Z");
const at = (iso) => checkBookingTime(iso, 20, NOW);

describe("checkBookingTime", () => {
  it("starts from 08:00 inclusive until 20:00 exclusive, hospital time", () => {
    expect(at("2026-12-18T07:59:59+05:30")).toEqual({ ok: false, reason: "outside_hours" });
    expect(at("2026-12-18T07:59:00+05:30").reason).toBe("outside_hours");
    expect(at("2026-12-18T08:00:00+05:30").ok).toBe(true);
    expect(at("2026-12-18T19:59:00+05:30").ok).toBe(true);
    expect(at("2026-12-18T19:59:59+05:30").ok).toBe(true);
    expect(at("2026-12-18T20:00:00+05:30").reason).toBe("outside_hours");
  });
  it("reads the same instants in UTC (02:30Z is 08:00 IST)", () => {
    expect(at("2026-12-18T02:29:59Z").reason).toBe("outside_hours");
    expect(at("2026-12-18T02:30:00Z").ok).toBe(true);
    expect(at("2026-12-18T14:29:59Z").ok).toBe(true);
    expect(at("2026-12-18T14:30:00Z").reason).toBe("outside_hours");
  });
  it("uses the hospital day at the UTC edge (18:29:59Z is 23:59:59 IST, 18:30:00Z is the next day)", () => {
    expect(at("2026-12-17T18:29:59Z").reason).toBe("outside_hours");
    expect(at("2026-12-17T18:30:00Z").reason).toBe("outside_hours"); // 00:00 on 18 Dec, before opening
    // "today" flips at 18:30Z: 08:00 IST on 17 Dec is today at 18:29:59Z but in the past a second later.
    expect(checkBookingTime("2026-12-17T02:30:00Z", 20, new Date("2026-12-17T18:29:59Z")).ok).toBe(true);
    expect(checkBookingTime("2026-12-17T02:30:00Z", 20, new Date("2026-12-17T18:30:00Z")).reason).toBe("in_the_past");
  });
  it("allows today (even earlier than now) up to 30 days ahead", () => {
    expect(at("2026-12-17T08:00:00+05:30").ok).toBe(true);
    expect(at("2026-12-16T10:00:00+05:30").reason).toBe("in_the_past");
    expect(at("2027-01-16T10:00:00+05:30").ok).toBe(true);
    expect(at("2027-01-17T10:00:00+05:30").reason).toBe("too_far");
  });
  it("refuses a slot that crosses midnight and bad input", () => {
    expect(checkBookingTime("2026-12-18T19:59:00+05:30", 240, NOW).ok).toBe(true); // ends 23:59, the longest slot cannot cross midnight; the check is a backstop
    expect(checkBookingTime("2026-12-18T19:59:00+05:30", 120, NOW).ok).toBe(true);
    expect(checkBookingTime("nonsense", 20, NOW).reason).toBe("bad_time");
    expect(checkBookingTime("2026-12-18T10:00:00+05:30", 0, NOW).reason).toBe("bad_time");
    expect(checkBookingTime("2026-12-18T10:00:00+05:30", 241, NOW).reason).toBe("bad_time");
    expect(checkBookingTime("2026-12-18T10:00:00+05:30", 20.5, NOW).reason).toBe("bad_time");
  });
  it("returns the slot end", () => {
    expect(at("2026-12-18T10:20:00+05:30").endsAt.toISOString()).toBe("2026-12-18T05:10:00.000Z");
    expect(slotEnd("2026-12-18T04:50:00Z", 40).toISOString()).toBe("2026-12-18T05:30:00.000Z");
  });
});

describe("free time and overlap", () => {
  it("hospital hours of a date", () => {
    const h = bookingHours("2026-12-18");
    expect(h.opensAt.toISOString()).toBe("2026-12-18T02:30:00.000Z");
    expect(h.closesAt.toISOString()).toBe("2026-12-18T14:30:00.000Z");
  });
  it("lists the gaps around bookings and downtime, merging overlaps", () => {
    const free = freeIntervals("2026-12-18", [
      { startsAt: "2026-12-18T04:30:00Z", endsAt: "2026-12-18T05:00:00Z" },
      { startsAt: "2026-12-18T04:45:00Z", endsAt: "2026-12-18T06:00:00Z" },
      { startsAt: "2026-12-17T00:00:00Z", endsAt: "2026-12-18T02:30:00Z" },
    ]).map((f) => [f.startsAt.toISOString(), f.endsAt.toISOString()]);
    expect(free).toEqual([["2026-12-18T02:30:00.000Z", "2026-12-18T04:30:00.000Z"], ["2026-12-18T06:00:00.000Z", "2026-12-18T14:30:00.000Z"]]);
    expect(freeIntervals("2026-12-18", [{ startsAt: "2026-12-18T00:00:00Z", endsAt: "2026-12-18T20:00:00Z" }])).toEqual([]);
  });
  it("overlap is half-open", () => {
    expect(rangesOverlap("2026-12-18T04:00:00Z", "2026-12-18T04:20:00Z", "2026-12-18T04:20:00Z", "2026-12-18T04:40:00Z")).toBe(false);
    expect(rangesOverlap("2026-12-18T04:00:00Z", "2026-12-18T04:20:01Z", "2026-12-18T04:20:00Z", "2026-12-18T04:40:00Z")).toBe(true);
  });
});

describe("contrastKidneyCheck", () => {
  const now = new Date("2026-12-17T06:00:00Z");
  it("passes at or below 1.5 mg/dL", () => {
    expect(contrastKidneyCheck({ value: "1.5", at: "2026-12-10T05:00:00Z" }, now)).toEqual({ status: "OK", ok: true, daysAgo: 7 });
    expect(contrastKidneyCheck({ value: "0.9", at: now }, now).ok).toBe(true);
  });
  it("fails above 1.5 exactly, with no rounding", () => {
    expect(contrastKidneyCheck({ value: "1.5001", at: now }, now).status).toBe("CREATININE_HIGH");
    expect(contrastKidneyCheck({ value: "1.51", at: now }, now).ok).toBe(false);
  });
  it("counts 30 hospital days, not 31", () => {
    expect(contrastKidneyCheck({ value: "1.0", at: "2026-11-17T06:00:00Z" }, now).ok).toBe(true); // 30 days
    expect(contrastKidneyCheck({ value: "1.0", at: "2026-11-16T06:00:00Z" }, now).status).toBe("NO_CREATININE"); // 31 days
  });
  it("uses the hospital day: 18:30Z is already the next day", () => {
    // 17 Nov 18:29:59Z is 17 Nov 23:59:59 IST; 18:30:00Z is 18 Nov IST.
    expect(contrastKidneyCheck({ value: "1.0", at: "2026-11-17T18:29:59Z" }, new Date("2026-12-17T18:29:59Z")).ok).toBe(true); // 30 days
    expect(contrastKidneyCheck({ value: "1.0", at: "2026-11-17T18:29:59Z" }, new Date("2026-12-17T18:30:00Z")).ok).toBe(false); // 31 days
    expect(contrastKidneyCheck({ value: "1.0", at: "2026-11-17T18:30:00Z" }, new Date("2026-12-17T18:30:00Z")).ok).toBe(true); // 30 days
  });
  it("treats none, a future date and non-decimals as no creatinine", () => {
    expect(contrastKidneyCheck(null, now).status).toBe("NO_CREATININE");
    expect(contrastKidneyCheck({ value: "1.0", at: "2026-12-20T00:00:00Z" }, now).status).toBe("NO_CREATININE");
    for (const v of ["abc", "", "1,2", "1e2", null]) expect(contrastKidneyCheck({ value: v, at: now }, now).status).toBe("NO_CREATININE");
  });
});

describe("words, transitions, overdue", () => {
  it("builds the booked text in hospital time", () => {
    expect(bookedText("2026-12-18T04:50:00Z", "CT scanner")).toBe("Booked for 18 Dec, 10:20 (CT scanner)");
    expect(bookedText("2026-12-17T18:30:00Z", "MRI 1.5 T")).toBe("Booked for 18 Dec, 00:00 (MRI 1.5 T)");
  });
  it("knows the allowed moves", () => {
    expect(canMoveBooking("BOOKED", "CHECKED_IN")).toBe(true);
    expect(canMoveBooking("STARTED", "CANCELLED")).toBe(false);
    expect(canMoveBooking("FINISHED", "STARTED")).toBe(false);
    expect(canMoveBooking("CANCELLED", "BOOKED")).toBe(false);
    expect(canMoveBooking("BOOKED", "STARTED")).toBe(false);
    expect(canMoveBooking("nonsense", "BOOKED")).toBe(false);
  });
  it("reuses the lab's 30-minute overdue", () => {
    const opened = "2026-12-17T04:00:00Z";
    expect(isCriticalOverdue(opened, "2026-12-17T04:29:59Z")).toBe(false);
    expect(isCriticalOverdue(opened, "2026-12-17T04:30:00Z")).toBe(true);
    expect(isCriticalOverdue(opened, "2026-12-17T05:30:00Z", "2026-12-17T04:10:00Z")).toBe(false);
  });
});

describe("PACS viewer template", () => {
  const t = "https://pacs.example.org/viewer?acc={accession}";
  it("accepts only https URLs containing {accession}", () => {
    expect(isPacsTemplate(t)).toBe(true);
    const bad = ["http://pacs.example.org/?a={accession}", "https://pacs.example.org/", "javascript:alert({accession})", "ftp://x/{accession}", "//x/{accession}", "", null, undefined, 5,
      "https://user:pw@pacs.example.org/{accession}", "https://{accession}", "https:///{accession}", `https://x.org/${"a".repeat(500)}{accession}`];
    for (const b of bad) expect(isPacsTemplate(b), String(b)).toBe(false);
  });
  it("builds the link with the accession URL-encoded, and refuses a malformed accession", () => {
    expect(pacsViewerUrl(t, "RD-2627-000001")).toBe("https://pacs.example.org/viewer?acc=RD-2627-000001");
    expect(pacsViewerUrl("https://p.org/{accession}/x/{accession}", "RD-2627-000042")).toBe("https://p.org/RD-2627-000042/x/RD-2627-000042");
    for (const a of ["RD-2627-1", "x&y=1", "RD-2627-000001/../..", "../etc", "", null]) expect(pacsViewerUrl(t, a)).toBeNull();
    expect(pacsViewerUrl("http://x/{accession}", "RD-2627-000001")).toBeNull();
  });
});
