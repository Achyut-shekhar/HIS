// Attendance (Phase 2 slice 30, Hospital HR 4), pure: reading the devices' punch file, matching punches to the roster, and the status of a rostered
// shift. Nothing here reads the clock: callers pass `now`. Instants are Date objects or ISO strings (UTC); every function that returns an instant
// returns an ISO string. The numbers are the hospital's decisions WF6 to WF8, named once below; the SQL of the backend that needs them mirrors them
// exactly and a test proves both agree.
//
// A rostered shift is { id, staffId, startsAt, endsAt, status: "ON_DUTY" | "ON_LEAVE" }; a punch is { staffId, at } (the instant).
import { addDays, isDateOnly, startOfHospitalDay } from "./dates.js";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

// ---- The hospital's numbers (WF6 to WF8)
/** WF6: in more than 15 minutes after the shift starts is LATE; exactly 15 minutes is still PRESENT. */
export const LATE_AFTER_MINUTES = 15;
/** WF7: no punch 30 minutes after the shift starts is ABSENT; exactly 30 minutes is ABSENT. Before that: NOT_YET. */
export const ABSENT_AFTER_MINUTES = 30;
/** The LEFT_EARLY mark: the last punch is more than 15 minutes before the shift ends (exactly 15 is not early). */
export const LEFT_EARLY_MINUTES = 15;
/** WF8: the punch window of a shift runs from 2 hours before its start to 4 hours after its end, both edges inside. */
export const PUNCH_WINDOW_BEFORE_MINUTES = 120;
export const PUNCH_WINDOW_AFTER_MINUTES = 240;
/** A punch file: at most 2 MB (bytes) and 20,000 data rows; a punch older than 62 days is refused. */
export const PUNCH_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const PUNCH_FILE_MAX_ROWS = 20_000;
export const PUNCH_MAX_AGE_DAYS = 62;
/** A row longer than this is refused (a real row is about 40 characters). */
export const PUNCH_ROW_MAX_CHARS = 200;

export const ATTENDANCE_STATUSES = Object.freeze(["ON_LEAVE", "PRESENT", "LATE", "ABSENT", "NOT_YET"]);
export const ATTENDANCE_STATUS_LABELS = Object.freeze({ ON_LEAVE: "On leave", PRESENT: "Present", LATE: "Late", ABSENT: "Absent", NOT_YET: "Not yet in" });
export const ATTENDANCE_FILTERS = Object.freeze(["ALL", "ABSENT", "LATE"]);
export const PUNCH_SOURCES = Object.freeze(["DEVICE_FILE", "MANUAL"]);

const ms = (v, what = "instant") => {
  const t = v instanceof Date ? v.getTime() : typeof v === "string" ? Date.parse(v) : NaN;
  if (!Number.isFinite(t)) throw new TypeError(`${what} must be a valid instant`);
  return t;
};
const iso = (t) => new Date(t).toISOString();

// ---- Reading the punch file
const TIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
/**
 * Hospital-time text ("YYYY-MM-DD HH:MM" or "YYYY-MM-DD HH:MM:SS", a "T" for the space is allowed) to an ISO instant, or null for anything else
 * (a real date, hours below 24, minutes and seconds below 60). Hospital time has no daylight saving.
 */
export function parseHospitalTime(text) {
  const m = typeof text === "string" ? TIME.exec(text.trim()) : null;
  if (!m || !isDateOnly(m[1])) return null;
  const h = Number(m[2]);
  const min = Number(m[3]);
  const s = m[4] === undefined ? 0 : Number(m[4]);
  if (h > 23 || min > 59 || s > 59) return null;
  return iso(startOfHospitalDay(m[1]).getTime() + h * 60 * MIN + min * MIN + s * 1000);
}

/** Why a row of the file is refused. The first four are found while reading; the others by the server against its records. */
export const PUNCH_REFUSALS = Object.freeze(["BAD_ROW", "ROW_TOO_LONG", "MISSING_FIELD", "BAD_EMPLOYEE_NUMBER", "BAD_TIME", "BAD_DEVICE", "UNKNOWN_EMPLOYEE", "IN_THE_FUTURE", "TOO_OLD", "AFTER_LAST_WORKING_DAY", "OWN_PUNCH"]);
export const PUNCH_REFUSAL_LABELS = Object.freeze({
  BAD_ROW: "The row could not be read (check the commas and quotes)",
  ROW_TOO_LONG: "The row is too long",
  MISSING_FIELD: "The row needs an employee number and a date and time",
  BAD_EMPLOYEE_NUMBER: "Not an employee number (letters, digits and hyphens only)",
  BAD_TIME: "The date and time is not YYYY-MM-DD HH:MM",
  BAD_DEVICE: "The device code has characters other than letters, digits, hyphen and underscore",
  UNKNOWN_EMPLOYEE: "No staff member has this employee number",
  IN_THE_FUTURE: "The time is in the future",
  TOO_OLD: "The punch is older than 62 days",
  AFTER_LAST_WORKING_DAY: "The punch is after the staff member's last working date",
  OWN_PUNCH: "The punch is for the person importing the file: nobody marks their own attendance",
});
export const PUNCH_FILE_ERRORS = Object.freeze(["TOO_LARGE", "TOO_MANY_ROWS"]);

const EMPLOYEE_NO = /^[A-Za-z0-9][A-Za-z0-9-]{1,31}$/;
const DEVICE_CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const HEADER_TIME_WORD = /date|time/i;

/** One line into fields: commas separate; a field may be in double quotes (a doubled quote inside is one quote). null when the quoting is broken. */
function splitLine(line) {
  const fields = [];
  let i = 0;
  for (;;) {
    if (line[i] === '"') {
      let value = "";
      i++;
      for (;;) {
        if (i >= line.length) return null; // never closed
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        value += line[i++];
      }
      while (line[i] === " " || line[i] === "\t") i++;
      if (i < line.length && line[i] !== ",") return null; // text after the closing quote
      fields.push(value);
    } else {
      const end = line.indexOf(",", i);
      const raw = end === -1 ? line.slice(i) : line.slice(i, end);
      if (raw.includes('"')) return null; // a quote inside an unquoted field
      fields.push(raw);
      i = end === -1 ? line.length : end;
    }
    if (i >= line.length) break;
    i++; // the comma; a trailing comma leaves one empty last field
  }
  return fields;
}

/**
 * Reads the text of a punch file: columns employee number, date and time in hospital time, device code (the device code may be left out); a header
 * row is optional (the first row is a header when its second cell mentions "date" or "time" and is not itself a time); the text may start with a
 * byte-order mark; lines end in LF, CRLF or CR; blank lines are skipped; a cell may be quoted. Returns
 *   { error: null, rows: [{ line, employeeNo, at, deviceCode }], refused: [{ line, reason }], rowCount }
 * where `line` counts from 1 including the header and blank lines, `employeeNo` and `deviceCode` are upper-cased ("" when no device), `at` is the
 * ISO instant, and every refused row names one of PUNCH_REFUSALS found here. A file over 2 MB (bytes) answers error "TOO_LARGE", more than 20,000
 * data rows "TOO_MANY_ROWS"; both come with no rows at all (nothing of such a file is read). Cells are never evaluated: an employee number or device
 * code that starts with =, +, - or @ (a spreadsheet formula) fails its pattern and is refused.
 */
export function parsePunchCsv(text) {
  const empty = (error) => ({ error, rows: [], refused: [], rowCount: 0 });
  if (typeof text !== "string") throw new TypeError("expected the file's text");
  if (text.length > PUNCH_FILE_MAX_BYTES || new TextEncoder().encode(text).length > PUNCH_FILE_MAX_BYTES) return empty("TOO_LARGE");
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = body.split(/\r\n|\n|\r/);
  const rows = [];
  const refused = [];
  let rowCount = 0;
  let first = true;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (line.trim() === "") continue;
    const lineNo = n + 1;
    if (first) {
      first = false;
      if (line.length <= PUNCH_ROW_MAX_CHARS) {
        const f = splitLine(line);
        if (f && f.length >= 2 && HEADER_TIME_WORD.test(f[1]) && parseHospitalTime(f[1]) === null) continue; // the header row
      }
    }
    rowCount++;
    if (rowCount > PUNCH_FILE_MAX_ROWS) return empty("TOO_MANY_ROWS");
    if (line.length > PUNCH_ROW_MAX_CHARS) {
      refused.push({ line: lineNo, reason: "ROW_TOO_LONG" });
      continue;
    }
    const f = splitLine(line);
    if (!f) {
      refused.push({ line: lineNo, reason: "BAD_ROW" });
      continue;
    }
    if (f.length > 3) {
      refused.push({ line: lineNo, reason: "BAD_ROW" });
      continue;
    }
    const [emp = "", when = "", device = ""] = f.map((c) => c.trim());
    if (emp === "" || when === "") {
      refused.push({ line: lineNo, reason: "MISSING_FIELD" });
      continue;
    }
    if (!EMPLOYEE_NO.test(emp)) {
      refused.push({ line: lineNo, reason: "BAD_EMPLOYEE_NUMBER" });
      continue;
    }
    const at = parseHospitalTime(when);
    if (at === null) {
      refused.push({ line: lineNo, reason: "BAD_TIME" });
      continue;
    }
    if (device !== "" && !DEVICE_CODE.test(device)) {
      refused.push({ line: lineNo, reason: "BAD_DEVICE" });
      continue;
    }
    rows.push({ line: lineNo, employeeNo: emp.toUpperCase(), at, deviceCode: device.toUpperCase() });
  }
  return { error: null, rows, refused, rowCount };
}

/**
 * The last instant a punch is accepted for someone whose last working date is given: 12:00 IST on the day after it. A shift belongs to the day it starts, so the
 * NIGHT shift of the last working date ends at 08:00 the next morning and its out-punch (up to 4 hours after the end, WF8) must still be accepted. The SQL of
 * hr_attendance_punch_guard mirrors this.
 */
export function lastPunchTime(lastWorkingDate) {
  return iso(startOfHospitalDay(addDays(lastWorkingDate, 1)).getTime() + 12 * 60 * MIN);
}

/**
 * The server-side check of one punch instant: "IN_THE_FUTURE" (after `now`), "TOO_OLD" (more than 62 days before `now`), "AFTER_LAST_WORKING_DAY"
 * (after lastPunchTime of the staff member's last working date, `lastWorkingDate` a YYYY-MM-DD or null), else null. Used for file rows and
 * manual marks alike.
 */
export function punchProblem(at, now, lastWorkingDate = null) {
  const t = ms(at, "punch");
  const n = ms(now, "now");
  if (t > n) return "IN_THE_FUTURE";
  if (t < n - PUNCH_MAX_AGE_DAYS * DAY) return "TOO_OLD";
  if (lastWorkingDate && t > Date.parse(lastPunchTime(lastWorkingDate))) return "AFTER_LAST_WORKING_DAY";
  return null;
}

// ---- Matching punches to the roster
/** The punch window of a rostered shift: { from, to } (ISO), 2 hours before its start to 4 hours after its end, both edges inside. */
export function punchWindow(entry) {
  return { from: iso(ms(entry.startsAt, "start") - PUNCH_WINDOW_BEFORE_MINUTES * MIN), to: iso(ms(entry.endsAt, "end") + PUNCH_WINDOW_AFTER_MINUTES * MIN) };
}

/**
 * Gives each ON_DUTY shift its punches. For one person the shifts are taken oldest start first (then by id); each takes EVERY punch of that
 * person inside its window that no earlier shift of theirs has taken, so two back-to-back shifts never count one punch twice: the earlier shift
 * keeps the punches both windows cover. ON_LEAVE shifts take none. Returns a Map of shift id -> the punches' instants (ISO), oldest first.
 */
export function matchPunches(entries, punches) {
  const byStaff = new Map();
  for (const p of punches ?? []) (byStaff.get(p.staffId) ?? byStaff.set(p.staffId, []).get(p.staffId)).push({ t: ms(p.at, "punch"), taken: false });
  for (const list of byStaff.values()) list.sort((a, b) => a.t - b.t);
  const out = new Map();
  const duty = (entries ?? []).filter((e) => e.status === "ON_DUTY").map((e) => ({ e, s: ms(e.startsAt, "start") }));
  duty.sort((a, b) => a.s - b.s || (a.e.id < b.e.id ? -1 : a.e.id > b.e.id ? 1 : 0));
  for (const { e } of duty) {
    const w = punchWindow(e);
    const from = Date.parse(w.from);
    const to = Date.parse(w.to);
    const mine = [];
    for (const p of byStaff.get(e.staffId) ?? []) {
      if (!p.taken && p.t >= from && p.t <= to) {
        p.taken = true;
        mine.push(iso(p.t));
      }
    }
    out.set(e.id, mine);
  }
  for (const e of entries ?? []) if (!out.has(e.id)) out.set(e.id, []);
  return out;
}

/**
 * The attendance of one rostered shift from its matched punches (oldest first): { status, leftEarly, inAt, outAt, minutes, hours }.
 *  - ON_LEAVE shifts are ON_LEAVE.
 *  - With punches, the first is in and the last is out (out is null with a single punch). In at most 15 minutes after the start is PRESENT
 *    (earlier is too), later is LATE.
 *  - With none: ABSENT from 30 minutes after the start (the shift's own end does not matter), NOT_YET before.
 *  - leftEarly: out is more than 15 minutes before the end.
 *  - minutes and hours (hours to two decimals) between in and out; null without both.
 */
export function attendanceOf(entry, matched, now) {
  const blank = { leftEarly: false, inAt: null, outAt: null, minutes: null, hours: null };
  if (entry.status === "ON_LEAVE") return { status: "ON_LEAVE", ...blank };
  const start = ms(entry.startsAt, "start");
  const end = ms(entry.endsAt, "end");
  const list = [...(matched ?? [])].map((p) => ms(p, "punch")).sort((a, b) => a - b);
  if (list.length === 0) return { status: ms(now, "now") >= start + ABSENT_AFTER_MINUTES * MIN ? "ABSENT" : "NOT_YET", ...blank };
  const inT = list[0];
  const outT = list.length > 1 ? list[list.length - 1] : null;
  const minutes = outT === null ? null : Math.round((outT - inT) / MIN);
  return {
    status: inT - start <= LATE_AFTER_MINUTES * MIN ? "PRESENT" : "LATE",
    leftEarly: outT !== null && end - outT > LEFT_EARLY_MINUTES * MIN,
    inAt: iso(inT),
    outAt: outT === null ? null : iso(outT),
    minutes,
    hours: minutes === null ? null : Math.round((minutes / 60) * 100) / 100,
  };
}
