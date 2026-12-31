// The punch-file import (slice 30, Hospital HR 4, spec E4): the same file twice adds 0, two imports racing add each punch once, hostile and odd CSV end to end, the size limits (413),
// refused rows by line number and reason only, who may import, and no personal data in the logs. Every time in a file is a date text relative to today, so nothing here depends on the
// hour or the weekday. Marking by hand, the search and the card are tried with a moved clock in attendance-clock.test.js.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PUNCH_FILE_MAX_ROWS } from "@his/shared/attendance-rules";
import { createLogger } from "../../../../logger.js";
import { createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { HR, key, newStaff } from "#test/roster-fixtures.js";

let ctx;
let hrm;
let lines;
const today = hospitalDate(new Date());
const day = (n) => addDays(today, n);

beforeAll(async () => {
  lines = [];
  ctx = await createTestContext({ logger: createLogger({ LOG_LEVEL: "trace" }, { write: (l) => lines.push(JSON.parse(l)) }) });
  hrm = await loginAs(ctx, { roles: ["hr_manager"] });
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

const empNo = async (s) => (await ownerExec("SELECT employee_no FROM staff WHERE id = $1::uuid", [s.id])).rows[0].employee_no;
const send = (who, body, k = key()) => who.browser.post(`${HR}/attendance/imports`, body, k);
const countPunches = async (staff) => (await ownerExec("SELECT count(*)::int AS n FROM hr_attendance_punch WHERE staff_id = $1::uuid", [staff.id])).rows[0].n;

describe("importing a punch file", () => {
  it("adds each punch once: the same file again adds 0 and says so, and the list keeps the file name and counts (never the file)", async () => {
    const s = await newStaff(ctx);
    const no = await empNo(s);
    const csv = ["Employee,Date and time,Device", `${no},${day(-2)} 08:00,DOOR-1`, `${no},${day(-2)} 14:05:30,DOOR-1`, `${no},${day(-1)} 07:58,DOOR-2`].join("\n");
    const name = `march-${randomUUID().slice(0, 6)}.csv`;
    const first = await send(hrm, { fileName: name, csv });
    expect(first.status).toBe(201);
    expect(first.body.import).toMatchObject({ fileName: name, added: 3, alreadyThere: 0, refused: 0, refusedRows: [], refusedRowsShown: 0 });
    const second = await send(hrm, { fileName: name, csv });
    expect(second.status).toBe(201);
    expect(second.body.import).toMatchObject({ added: 0, alreadyThere: 3, refused: 0 });
    expect(await countPunches(s)).toBe(3);
    const list = await hrm.browser.get(`${HR}/attendance/imports`);
    expect(list.status).toBe(200);
    expect(list.body.imports.filter((i) => i.fileName === name).map((i) => [i.added, i.alreadyThere])).toEqual([[0, 3], [3, 0]]); // newest first
    expect(JSON.stringify(list.body)).not.toContain(no);
  });

  it("answers a repeated Idempotency-Key with the same import and adds nothing", async () => {
    const s = await newStaff(ctx);
    const csv = `${await empNo(s)},${day(-3)} 09:00,D1`;
    const k = key();
    const a = await send(hrm, { fileName: "once.csv", csv }, k);
    const b = await send(hrm, { fileName: "once.csv", csv }, k);
    expect(b.body.import.id).toBe(a.body.import.id);
    expect(b.body.import.added).toBe(1);
    expect(await countPunches(s)).toBe(1);
  });

  it("adds each punch once when two imports of one file race", async () => {
    const people = await Promise.all(Array.from({ length: 6 }, () => newStaff(ctx)));
    const rows = [];
    for (const [i, s] of people.entries()) for (let m = 0; m < 5; m++) rows.push(`${await empNo(s)},${day(-4)} 0${i + 1}:${10 + m}:00,RACE`);
    const csv = rows.join("\n");
    const [a, b] = await Promise.all([send(hrm, { fileName: "race.csv", csv }), send(hrm, { fileName: "race.csv", csv })]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.import.added + b.body.import.added).toBe(30);
    expect(a.body.import.alreadyThere + b.body.import.alreadyThere).toBe(30);
    expect(Math.min(a.body.import.added, b.body.import.added)).toBe(0);
    for (const s of people) expect(await countPunches(s)).toBe(5);
  });

  it("reads a byte-order mark, CRLF, a header, quotes, blank lines, a missing device and lower-case numbers, and refuses the rest by line number and reason", async () => {
    const s = await newStaff(ctx);
    const gone = await newStaff(ctx, { lastWorkingDate: day(-3) });
    const no = await empNo(s);
    const goneNo = await empNo(gone);
    const text = [
      "\uFEFFEmployee number,Date and time,Device", // 1 header
      `${no.toLowerCase()},${day(-2)} 08:00,dev-1`, // 2 added (upper-cased device)
      "", // 3 blank
      `"${no}","${day(-2)} 09:00",`, // 4 quoted, no device: added
      `${no},${day(-2)} 08:00,DEV-1`, // 5 the same punch as line 2 (device is case-folded): already there
      `=CMD|' /C calc'!A0,${day(-2)} 10:00,D1`, // 6 a spreadsheet formula: not an employee number
      `${no},${day(-2)} 10:00,"DEV-1`, // 7 an open quote
      `NOSUCH-99,${day(-2)} 10:00,D1`, // 8 unknown employee
      `${no},not a time,D1`, // 9
      `${no},${day(2)} 10:00,D1`, // 10 in the future
      `${no},${day(-70)} 10:00,D1`, // 11 older than 62 days
      `${goneNo},${day(-1)} 09:00,D1`, // 12 after the last working date
      `${goneNo},${day(-3)} 09:00,D1`, // 13 on the last working date: added
      `${no},${day(-2)} 11:00,D 1`, // 14 a bad device code
      `${no}`, // 15 missing time
      `${no},${day(-2)} 12:00,D1,extra`, // 16 too many cells
      `${no},${day(-2)} 13:00,${"X".repeat(300)}`, // 17 too long
    ].join("\r\n");
    const res = await send(hrm, { fileName: "odd.csv", csv: text });
    expect(res.status).toBe(201);
    const refused = Object.fromEntries(res.body.import.refusedRows.map((r) => [r.line, r.reason]));
    expect(refused).toEqual({ 6: "BAD_EMPLOYEE_NUMBER", 7: "BAD_ROW", 8: "UNKNOWN_EMPLOYEE", 9: "BAD_TIME", 10: "IN_THE_FUTURE", 11: "TOO_OLD", 12: "AFTER_LAST_WORKING_DAY", 14: "BAD_DEVICE", 15: "MISSING_FIELD", 16: "BAD_ROW", 17: "ROW_TOO_LONG" });
    expect(res.body.import).toMatchObject({ added: 3, alreadyThere: 1, refused: 11, refusedRowsShown: 11 });
    expect(JSON.stringify(res.body)).not.toContain("calc"); // never the row's text
    expect(await countPunches(s)).toBe(2);
    expect(await countPunches(gone)).toBe(1);
  });

  it("answers 413 punch_file_too_large for more than 20,000 rows and for a text over 2 MB, reading nothing of either; over 6 MB is a plain 413", async () => {
    const s = await newStaff(ctx);
    const no = await empNo(s);
    const many = Array.from({ length: PUNCH_FILE_MAX_ROWS + 1 }, (_, i) => `${no},${day(-5)} 08:${String(i % 60).padStart(2, "0")}:${String(Math.floor(i / 60) % 60).padStart(2, "0")},D1`).join("\n");
    const rows = await send(hrm, { fileName: "many.csv", csv: many });
    expect(rows.status).toBe(413);
    expect(rows.body).toMatchObject({ code: "punch_file_too_large", reason: "TOO_MANY_ROWS", limit: PUNCH_FILE_MAX_ROWS });
    const big = await send(hrm, { fileName: "big.csv", csv: `${no},${day(-5)} 08:00,D1\n${"x".repeat(3 * 1024 * 1024)}` });
    expect(big.status).toBe(413);
    expect(big.body).toMatchObject({ code: "punch_file_too_large", reason: "TOO_LARGE" });
    const huge = await send(hrm, { fileName: "huge.csv", csv: "x".repeat(7 * 1024 * 1024) });
    expect(huge.status).toBe(413);
    expect(await countPunches(s)).toBe(0);
    // A file of exactly 20,000 rows is fine.
    const exact = Array.from({ length: PUNCH_FILE_MAX_ROWS }, (_, i) => `${no},${day(-6)} ${String(Math.floor(i / 3600) % 24).padStart(2, "0")}:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")},D1`).join("\n");
    const ok = await send(hrm, { fileName: "exact.csv", csv: exact });
    expect(ok.status).toBe(201);
    expect(ok.body.import.added + ok.body.import.alreadyThere + ok.body.import.refused).toBe(PUNCH_FILE_MAX_ROWS);
  }, 120_000);

  it("needs a name and some text (422), a key (400), the import permission (403), and shows HR executives the same screen", async () => {
    expect((await send(hrm, { fileName: "", csv: "x" })).status).toBe(422);
    expect((await send(hrm, { fileName: "a.csv", csv: "" })).status).toBe(422);
    expect((await send(hrm, { fileName: "a.csv", csv: "x", extra: 1 })).status).toBe(422);
    expect((await hrm.browser.post(`${HR}/attendance/imports`, { fileName: "a.csv", csv: "x" })).status).toBe(400);
    const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: (await ownerExec("SELECT id FROM unit LIMIT 1")).rows[0].id });
    expect((await send(nurse, { fileName: "a.csv", csv: "x" })).status).toBe(403);
    expect((await nurse.browser.get(`${HR}/attendance/imports`)).status).toBe(403);
    const exec = await loginAs(ctx, { roles: ["hr_executive"] });
    expect((await send(exec, { fileName: "exec.csv", csv: "NOSUCH-1,2026-01-01 08:00" })).status).toBe(201);
  });
});

describe("logs", () => {
  it("hold no employee number, file name, file text, time or reason from an import or a manual punch", async () => {
    const s = await newStaff(ctx);
    const no = await empNo(s);
    const secretName = `secret-${randomUUID().slice(0, 8)}.csv`;
    await send(hrm, { fileName: secretName, csv: `${no},${day(-2)} 08:00:07,SECRETDEV\nZZTOP-12345,${day(-2)} 08:00,D1` });
    const staffId = (await ownerExec("SELECT id FROM staff WHERE id = $1::uuid", [s.id])).rows[0].id;
    const reason = `private reason ${randomUUID().slice(0, 8)}`;
    const manual = await hrm.browser.post(`${HR}/attendance/punches`, { staffId, punchedAt: `${day(-1)}T04:00:00.000Z`, reason }, key());
    expect(manual.status).toBe(201);
    await send(hrm, { fileName: secretName, csv: "x" }); // a refused-only file
    const text = lines.map((l) => JSON.stringify(l)).join("\n");
    for (const needle of [no, secretName, "SECRETDEV", "ZZTOP-12345", reason, "08:00:07"]) expect(text).not.toContain(needle);
  });
});
