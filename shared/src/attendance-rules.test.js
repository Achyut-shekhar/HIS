import { describe, expect, it } from "vitest";
import {
  ABSENT_AFTER_MINUTES,
  attendanceOf,
  LATE_AFTER_MINUTES,
  LEFT_EARLY_MINUTES,
  matchPunches,
  parseHospitalTime,
  parsePunchCsv,
  PUNCH_FILE_MAX_BYTES,
  PUNCH_FILE_MAX_ROWS,
  PUNCH_REFUSALS,
  PUNCH_REFUSAL_LABELS,
  PUNCH_WINDOW_AFTER_MINUTES,
  PUNCH_WINDOW_BEFORE_MINUTES,
  punchProblem,
  punchWindow,
} from "./attendance-rules.js";
import { rosterShiftBounds } from "./roster-rules.js";

const MIN = 60_000;
const at = (iso, minutes) => new Date(Date.parse(iso) + minutes * MIN).toISOString();
const morning = rosterShiftBounds({ date: "2026-12-22", shift: "MORNING" }); // 02:30Z to 08:30Z
const entry = (extra = {}) => ({ id: "e1", staffId: "s1", startsAt: morning.start, endsAt: morning.end, status: "ON_DUTY", ...extra });

describe("the hospital's numbers", () => {
  it("are WF6 to WF8", () => {
    expect([LATE_AFTER_MINUTES, ABSENT_AFTER_MINUTES, LEFT_EARLY_MINUTES, PUNCH_WINDOW_BEFORE_MINUTES, PUNCH_WINDOW_AFTER_MINUTES]).toEqual([15, 30, 15, 120, 240]);
    expect(PUNCH_FILE_MAX_BYTES).toBe(2 * 1024 * 1024);
    expect(PUNCH_FILE_MAX_ROWS).toBe(20_000);
  });
  it("every refusal has words", () => {
    for (const r of PUNCH_REFUSALS) expect(PUNCH_REFUSAL_LABELS[r], r).toMatch(/\w/);
  });
});

describe("hospital time", () => {
  it("reads minutes or seconds, a space or a T, as IST", () => {
    expect(parseHospitalTime("2026-12-22 08:00")).toBe("2026-12-22T02:30:00.000Z");
    expect(parseHospitalTime("2026-12-22 08:00:30")).toBe("2026-12-22T02:30:30.000Z");
    expect(parseHospitalTime("2026-12-22T08:00")).toBe("2026-12-22T02:30:00.000Z");
    expect(parseHospitalTime(" 2026-12-22 00:00 ")).toBe("2026-12-21T18:30:00.000Z");
    expect(parseHospitalTime("2026-12-22 23:59:59")).toBe("2026-12-22T18:29:59.000Z");
  });
  it("refuses anything else", () => {
    for (const bad of ["", "2026-12-22", "22/12/2026 08:00", "2026-12-22 24:00", "2026-12-22 08:60", "2026-12-22 08:00:60", "2026-02-30 08:00", "2026-12-22 8:00", "2026-12-22 08:00Z", "2026-12-22 08:00+05:30", null, undefined, 5, {}]) {
      expect(parseHospitalTime(bad), String(bad)).toBeNull();
    }
  });
});

describe("the punch file", () => {
  it("reads rows with and without a header, a quoted cell, CRLF or LF", () => {
    const withHeader = 'Employee,Date and time,Device\r\nE001,2026-12-22 08:02,D1\r\n"E002","2026-12-22 08:30:15","d2"\r\n';
    const r = parsePunchCsv(withHeader);
    expect(r.error).toBeNull();
    expect(r.refused).toEqual([]);
    expect(r.rows).toEqual([
      { line: 2, employeeNo: "E001", at: "2026-12-22T02:32:00.000Z", deviceCode: "D1" },
      { line: 3, employeeNo: "E002", at: "2026-12-22T03:00:15.000Z", deviceCode: "D2" },
    ]);
    expect(r.rowCount).toBe(2);
    expect(parsePunchCsv("E001,2026-12-22 08:02,D1\nE002,2026-12-22 08:30,D1").rows.map((x) => x.line)).toEqual([1, 2]);
    expect(parsePunchCsv("E001,2026-12-22 08:02,D1\rE002,2026-12-22 08:30,D1").rows.map((x) => x.line)).toEqual([1, 2]);
  });
  it("ignores a byte-order mark, blank lines and a missing device code, and keeps line numbers", () => {
    const r = parsePunchCsv("\uFEFFemployee_no,punch_time\n\nE001,2026-12-22 08:02\n   \nE002,2026-12-22 08:03,\n");
    expect(r.rows).toEqual([
      { line: 3, employeeNo: "E001", at: "2026-12-22T02:32:00.000Z", deviceCode: "" },
      { line: 5, employeeNo: "E002", at: "2026-12-22T02:33:00.000Z", deviceCode: "" },
    ]);
  });
  it("a BOM before a first row with no header still reads that row", () => {
    expect(parsePunchCsv("\uFEFFE001,2026-12-22 08:02,D1").rows).toHaveLength(1);
  });
  it("a doubled quote and a comma inside quotes stay in the cell", () => {
    const r = parsePunchCsv('E001,2026-12-22 08:02,"D,1"\nE002,"2026-12-22 08:02","D""1"');
    expect(r.rows).toEqual([]);
    expect(r.refused.map((x) => x.reason)).toEqual(["BAD_DEVICE", "BAD_DEVICE"]); // neither is a device code, and neither was evaluated
  });
  it("refuses a formula-looking cell instead of passing it on", () => {
    const r = parsePunchCsv('=CMD("calc"),2026-12-22 08:02,D1\n+E001,2026-12-22 08:02,D1\n-E001,2026-12-22 08:02,D1\n@SUM(1),2026-12-22 08:02,D1\nE001,2026-12-22 08:02,=D1\nE001,2026-12-22 08:02,@D1\nE001,2026-12-22 08:02,D1');
    expect(r.refused.map((x) => [x.line, x.reason])).toEqual([[1, "BAD_ROW"], [2, "BAD_EMPLOYEE_NUMBER"], [3, "BAD_EMPLOYEE_NUMBER"], [4, "BAD_EMPLOYEE_NUMBER"], [5, "BAD_DEVICE"], [6, "BAD_DEVICE"]]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].line).toBe(7);
  });
  it("names each reason and keeps the good rows", () => {
    const text = ["E001,2026-12-22 08:02,D1", "E002", ",2026-12-22 08:02", "E003,yesterday", "E 004,2026-12-22 08:02", "E005,2026-12-22 08:02,D 1", 'E006,"2026-12-22 08:02', 'E007,"x"y', "E008,2026-12-22 08:02,D1,extra", "E009,2026-12-22 08:02,D1"].join("\n");
    const r = parsePunchCsv(text);
    expect(r.refused.map((x) => [x.line, x.reason])).toEqual([
      [2, "MISSING_FIELD"],
      [3, "MISSING_FIELD"],
      [4, "BAD_TIME"],
      [5, "BAD_EMPLOYEE_NUMBER"],
      [6, "BAD_DEVICE"],
      [7, "BAD_ROW"],
      [8, "BAD_ROW"],
      [9, "BAD_ROW"],
    ]);
    expect(r.rows.map((x) => x.employeeNo)).toEqual(["E001", "E009"]);
    expect(r.rowCount).toBe(10);
  });
  it("a row too long is refused as too long", () => {
    const long = `E001,2026-12-22 08:02,${"D".repeat(300)}`;
    expect(parsePunchCsv(`${long}\nE002,2026-12-22 08:02,D1`)).toMatchObject({ refused: [{ line: 1, reason: "ROW_TOO_LONG" }], rows: [{ line: 2 }] });
    const edge = `E001,2026-12-22 08:02,${"D".repeat(200 - "E001,2026-12-22 08:02,".length)}`;
    expect(edge.length).toBe(200);
    expect(parsePunchCsv(edge).refused).toEqual([{ line: 1, reason: "BAD_DEVICE" }]); // 200 characters is allowed by length, but the device code is over 32
  });
  it("20,000 rows are read, 20,001 are refused whole", () => {
    const row = (i) => `E001,2026-12-22 08:${String(i % 60).padStart(2, "0")},D1`;
    const make = (n) => Array.from({ length: n }, (_, i) => row(i)).join("\n");
    const ok = parsePunchCsv(make(20_000));
    expect(ok.error).toBeNull();
    expect(ok.rows).toHaveLength(20_000);
    const over = parsePunchCsv(make(20_001));
    expect(over).toEqual({ error: "TOO_MANY_ROWS", rows: [], refused: [], rowCount: 0 });
    // a header and blank lines do not count
    expect(parsePunchCsv(`employee,time\n\n${make(20_000)}\n\n`).error).toBeNull();
  });
  it("a file over 2 MB is refused whole, counted in bytes", () => {
    expect(parsePunchCsv("a".repeat(PUNCH_FILE_MAX_BYTES + 1)).error).toBe("TOO_LARGE");
    expect(parsePunchCsv("ä".repeat(PUNCH_FILE_MAX_BYTES / 2 + 1)).error).toBe("TOO_LARGE"); // two bytes each
    expect(parsePunchCsv(`${"\n".repeat(PUNCH_FILE_MAX_BYTES - 1)}x`).error).toBeNull(); // exactly 2 MB
  });
  it("an empty file or only a header gives no rows and no error", () => {
    expect(parsePunchCsv("")).toEqual({ error: null, rows: [], refused: [], rowCount: 0 });
    expect(parsePunchCsv("employee,time,device\n").rowCount).toBe(0);
    expect(() => parsePunchCsv(null)).toThrow(TypeError);
  });
  it("a first row with a bad time is a refused row, not a header", () => {
    expect(parsePunchCsv("E001,tomorrow\nE002,2026-12-22 08:00").refused).toEqual([{ line: 1, reason: "BAD_TIME" }]);
  });
});

describe("a punch's time", () => {
  const now = "2026-12-22T10:00:00.000Z";
  it("is refused in the future, older than 62 days, or after the last working day", () => {
    expect(punchProblem("2026-12-22T10:00:00.000Z", now)).toBeNull(); // now itself
    expect(punchProblem("2026-12-22T10:00:00.001Z", now)).toBe("IN_THE_FUTURE");
    expect(punchProblem("2026-10-21T10:00:00.000Z", now)).toBeNull(); // exactly 62 days
    expect(punchProblem("2026-10-21T09:59:59.999Z", now)).toBe("TOO_OLD");
    expect(punchProblem("2026-12-22T06:30:00.001Z", now, "2026-12-21")).toBe("AFTER_LAST_WORKING_DAY"); // 12:00:00.001 IST on the 22nd
    expect(punchProblem("2026-12-22T06:30:00.000Z", now, "2026-12-21")).toBeNull(); // 12:00 IST on the 22nd: the out-punch of a NIGHT shift of the last day
    expect(punchProblem("2026-12-21T18:30:00.000Z", now, "2026-12-21")).toBeNull(); // 00:00 IST on the 22nd
    expect(punchProblem("2026-12-22T09:00:00.000Z", now, null)).toBeNull();
  });
});

describe("the punch window", () => {
  it("runs from 2 hours before the start to 4 hours after the end", () => {
    expect(punchWindow(entry())).toEqual({ from: at(morning.start, -120), to: at(morning.end, 240) });
  });
  it("a punch exactly at either edge is inside, a millisecond outside is not", () => {
    const w = punchWindow(entry());
    const m = (p) => matchPunches([entry()], [{ staffId: "s1", at: p }]).get("e1");
    expect(m(w.from)).toEqual([w.from]);
    expect(m(w.to)).toEqual([w.to]);
    expect(m(new Date(Date.parse(w.from) - 1))).toEqual([]);
    expect(m(new Date(Date.parse(w.to) + 1))).toEqual([]);
  });
});

describe("matching punches", () => {
  it("gives a shift every punch of its person in the window, oldest first, and no one else's", () => {
    const m = matchPunches([entry()], [{ staffId: "s1", at: at(morning.end, 5) }, { staffId: "s1", at: at(morning.start, -3) }, { staffId: "s2", at: at(morning.start, 1) }]);
    expect(m.get("e1")).toEqual([at(morning.start, -3), at(morning.end, 5)]);
  });
  it("two back-to-back shifts never share a punch: the earlier takes what both windows cover", () => {
    const evening = rosterShiftBounds({ date: "2026-12-22", shift: "EVENING" });
    const e1 = entry();
    const e2 = { id: "e2", staffId: "s1", startsAt: evening.start, endsAt: evening.end, status: "ON_DUTY" };
    const punches = [
      { staffId: "s1", at: at(morning.start, 2) }, // 08:02 IST: morning only
      { staffId: "s1", at: at(morning.end, 3) }, // 14:03 IST: in both windows, the morning takes it
      { staffId: "s1", at: at(evening.end, 4) }, // 20:04 IST: the evening only
    ];
    for (const order of [[e1, e2], [e2, e1]]) {
      const m = matchPunches(order, punches);
      expect(m.get("e1")).toEqual([punches[0].at, punches[1].at]);
      expect(m.get("e2")).toEqual([punches[2].at]);
    }
    expect(m2(matchPunches([e1, e2], punches))).toBe(3); // every punch used once
  });
  it("ON_LEAVE shifts take no punch", () => {
    const m = matchPunches([entry({ status: "ON_LEAVE" })], [{ staffId: "s1", at: at(morning.start, 1) }]);
    expect(m.get("e1")).toEqual([]);
  });
  it("punches may be Date objects", () => {
    expect(matchPunches([entry()], [{ staffId: "s1", at: new Date(Date.parse(morning.start)) }]).get("e1")).toEqual([morning.start]);
  });
  it("a NIGHT shift across midnight takes punches on both sides", () => {
    const night = rosterShiftBounds({ date: "2026-12-31", shift: "NIGHT" });
    const n = { id: "n", staffId: "s1", startsAt: night.start, endsAt: night.end, status: "ON_DUTY" };
    const ps = [{ staffId: "s1", at: at(night.start, 10) }, { staffId: "s1", at: at(night.end, -5) }];
    expect(matchPunches([n], ps).get("n")).toEqual([ps[0].at, ps[1].at]);
  });
});
const m2 = (map) => [...map.values()].reduce((n, l) => n + l.length, 0);

describe("the status of a shift", () => {
  const start = morning.start;
  const end = morning.end;
  const e = entry();
  const noon = at(start, 60); // an hour into the shift
  it("is PRESENT up to exactly 15 minutes after the start, LATE after", () => {
    expect(attendanceOf(e, [at(start, 15)], noon)).toMatchObject({ status: "PRESENT", inAt: at(start, 15) });
    expect(attendanceOf(e, [new Date(Date.parse(start) + 15 * MIN + 1)], noon).status).toBe("LATE");
    expect(attendanceOf(e, [at(start, -90)], noon).status).toBe("PRESENT"); // early
    expect(attendanceOf(e, [at(start, 16)], noon).status).toBe("LATE");
  });
  it("is NOT_YET before 30 minutes after the start and ABSENT from exactly 30 with no punch", () => {
    expect(attendanceOf(e, [], at(start, -60)).status).toBe("NOT_YET");
    expect(attendanceOf(e, [], at(start, 29)).status).toBe("NOT_YET");
    expect(attendanceOf(e, [], new Date(Date.parse(start) + 30 * MIN - 1)).status).toBe("NOT_YET");
    expect(attendanceOf(e, [], at(start, 30)).status).toBe("ABSENT");
    expect(attendanceOf(e, [], at(end, 60)).status).toBe("ABSENT");
    expect(attendanceOf(e, undefined, at(start, 31)).status).toBe("ABSENT");
  });
  it("a late punch after 30 minutes is LATE, not absent", () => {
    expect(attendanceOf(e, [at(start, 45)], at(start, 50)).status).toBe("LATE");
  });
  it("ON_LEAVE is ON_LEAVE whatever the punches say", () => {
    expect(attendanceOf(entry({ status: "ON_LEAVE" }), [at(start, 1)], noon)).toEqual({ status: "ON_LEAVE", leftEarly: false, inAt: null, outAt: null, minutes: null, hours: null });
  });
  it("first punch is in, last is out, with the hours between", () => {
    const r = attendanceOf(e, [at(start, 10), at(start, 120), at(end, -1)], at(end, 30));
    expect(r).toEqual({ status: "PRESENT", leftEarly: false, inAt: at(start, 10), outAt: at(end, -1), minutes: 349, hours: 5.82 });
  });
  it("one punch is an in with no out, hours or early mark", () => {
    expect(attendanceOf(e, [at(start, 5)], at(end, 30))).toEqual({ status: "PRESENT", leftEarly: false, inAt: at(start, 5), outAt: null, minutes: null, hours: null });
  });
  it("marks LEFT_EARLY when out is more than 15 minutes before the end, not at exactly 15", () => {
    expect(attendanceOf(e, [at(start, 0), at(end, -15)], at(end, 30)).leftEarly).toBe(false);
    expect(attendanceOf(e, [at(start, 0), new Date(Date.parse(end) - 15 * MIN - 1)], at(end, 30)).leftEarly).toBe(true);
    expect(attendanceOf(e, [at(start, 0), at(end, 10)], at(end, 30)).leftEarly).toBe(false);
  });
  it("a LATE person who left early has both", () => {
    expect(attendanceOf(e, [at(start, 40), at(end, -60)], at(end, 30))).toMatchObject({ status: "LATE", leftEarly: true });
  });
  it("refuses a bad instant", () => {
    expect(() => attendanceOf({ ...e, startsAt: "x" }, [], noon)).toThrow(TypeError);
    expect(() => attendanceOf(e, ["x"], noon)).toThrow(TypeError);
    expect(() => attendanceOf(e, [], "x")).toThrow(TypeError);
  });
});
