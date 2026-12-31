// Attendance against the roster with the app's clock moved to the shifts (slice 30, Hospital HR 4, spec E4). The rosters are made for next week while the clock is real (a roster may only be
// made from this hospital week), then the clock is set to the shift's own time, so nothing here depends on the real date, the weekday or the hour. Covered: late at exactly 15 minutes and
// absent at exactly 30, the punch window's edges, LEFT_EARLY at 15 minutes, a NIGHT shift's punches after midnight, back-to-back shifts sharing punches (the rule of the shared module
// compared with what the API answers from SQL), manual marks by the keeper and HR (never oneself, never someone outside the scope), who reads which scope, paging, and the Staff this shift card.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { attendanceOf, matchPunches, parseHospitalTime } from "@his/shared/attendance-rules";
import { rosterShiftBounds } from "@his/shared/roster-rules";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { addShifts, HR, key, makeRoster, monday, newStaff, rosterWorld, setNorm, staffIdOf, unitWithBeds } from "#test/roster-fixtures.js";

const LONG = 30 * 86_400;
let ctx;
let w;
const wk = monday(1);
const DEPT1_NAME = () => `Retire ${w.dept1.code}`;
const D = addDays(wk, 1); // the Tuesday of next week
const ist = (date, hm) => parseHospitalTime(`${date} ${hm}`);
async function clockAt(date, hm) {
  ctx.clock.set(ist(date, hm));
  await resetRateLimits(ctx.prisma);
}
const post = (who, path, body, idem = true) => who.browser.post(`${HR}${path}`, body, idem ? key() : undefined);
const get = (who, path) => who.browser.get(`${HR}${path}`);
const employeeNo = async (staffId) => (await ownerExec("SELECT employee_no FROM staff WHERE id = $1::uuid", [staffId])).rows[0].employee_no;
const publish = async (who, roster) => {
  const res = await post(who, `/rosters/${roster.id}/publish`, { version: roster.version, acknowledgements: [] }, false);
  if (res.status !== 200) throw new Error(`publish ${res.status} ${res.body?.code}`);
  return res.body.roster;
};
/** Imports punches { staff, date, hm } as the HR manager (the clock must be after every punch). */
async function importPunches(punches, name = "punches.csv") {
  const lines = [];
  for (const p of punches) lines.push(`${await employeeNo(p.staff.id)},${p.date} ${p.hm},DEV1`);
  const res = await post(w.hrm, "/attendance/imports", { fileName: name, csv: lines.join("\n") });
  expect(res.status).toBe(201);
  expect(res.body.import.refused).toBe(0);
  return res.body.import;
}
/** Every row of a search (all pages). */
async function rowsOf(who, body) {
  const out = [];
  let cursor;
  for (let i = 0; i < 20; i++) {
    const res = await post(who, "/attendance/search", { ...body, ...(cursor ? { cursor } : {}) }, false);
    expect(res.status).toBe(200);
    out.push(...res.body.rows);
    cursor = res.body.nextCursor;
    if (!cursor) return out;
  }
  throw new Error("too many pages");
}
const rowOf = (rows, staff, shift) => rows.find((r) => r.staff.id === staff.id && (!shift || r.shift === shift));

let unit;

let A, B, C, E, F, G, N, M, BB; // people (see the cases)
let dept1;
let hod1;
let hod2;


beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: LONG, SESSION_IDLE_SEC: LONG, SESSION_MAX_SEC: LONG } });
  w = await rosterWorld(ctx);
  ({ dept1, hod1, hod2 } = { dept1: w.dept1, hod1: w.hod1, hod2: w.hod2 });
  unit = await unitWithBeds(ctx, { beds: 0 });
  [A, B, C, E, F, G, N, M, BB] = await Promise.all(Array.from({ length: 9 }, () => newStaff(ctx)));
  let r = await makeRoster(w.ns, { unitId: unit.id }, wk);
  const D1 = addDays(D, 1);
  const D2 = addDays(D, 2);
  r = await addShifts(w.ns, r, [
    ...[A, B, C, E, F, G].map((s) => ({ staffId: s.id, date: D, shift: "MORNING" })),
    { staffId: N.id, date: D, shift: "NIGHT" },
    { staffId: M.id, date: D, shift: "NIGHT" },
    { staffId: M.id, date: D1, shift: "MORNING" },
    { staffId: BB.id, date: D2, shift: "MORNING" },
    { staffId: BB.id, date: D2, shift: "EVENING" },
  ]);
  await publish(w.ns, r);
  await setNorm(w.ns, { unitId: unit.id }, { shift: "MORNING", minimumStaff: 2, validFrom: wk }); // after publishing: the card shows what is required
  // The punches, imported at a clock after all of them.
  await clockAt(addDays(D, 3), "12:00");
  await importPunches([
    { staff: A, date: D, hm: "08:15:00" },
    { staff: B, date: D, hm: "08:15:01" },
    { staff: E, date: D, hm: "05:59:59" },
    { staff: E, date: D, hm: "06:00:00" },
    { staff: E, date: D, hm: "18:00:00" },
    { staff: E, date: D, hm: "18:00:01" },
    { staff: F, date: D, hm: "08:00:00" },
    { staff: F, date: D, hm: "13:44:59" }, // 15:01 before the end: left early
    { staff: G, date: D, hm: "08:00:00" },
    { staff: G, date: D, hm: "13:45:00" }, // exactly 15:00 before the end: not early
    { staff: N, date: D, hm: "19:50" },
    { staff: N, date: D1, hm: "08:10" },
    { staff: M, date: D, hm: "20:05" },
    { staff: M, date: D1, hm: "01:00" },
    { staff: M, date: D1, hm: "07:50" },
    { staff: M, date: D1, hm: "09:00" },
    { staff: M, date: D1, hm: "13:50" },
    { staff: BB, date: D2, hm: "08:05" },
    { staff: BB, date: D2, hm: "13:50" },
    { staff: BB, date: D2, hm: "14:10" },
    { staff: BB, date: D2, hm: "19:55" },
  ]);
}, 180_000);
afterAll(async () => {
  await ctx?.close();
});

describe("late and absent at exactly 15 and 30 minutes", () => {
  it("is PRESENT at 15:00 after the start and LATE at 15:01; ABSENT at exactly 30:00 with no punch and NOT_YET a second earlier", async () => {
    await clockAt(D, "08:30:00");
    let rows = await rowsOf(w.ns, { unitId: unit.id, from: D, to: D });
    expect(rowOf(rows, A).status).toBe("PRESENT");
    expect(rowOf(rows, B).status).toBe("LATE");
    expect(rowOf(rows, C).status).toBe("ABSENT");
    expect(rowOf(rows, A)).toMatchObject({ inAt: ist(D, "08:15:00"), outAt: null, minutes: null, hours: null, leftEarly: false });
    await clockAt(D, "08:29:59");
    rows = await rowsOf(w.ns, { unitId: unit.id, from: D, to: D });
    expect(rowOf(rows, C).status).toBe("NOT_YET");
    const absent = await rowsOf(w.ns, { unitId: unit.id, from: D, to: D, filter: "ABSENT" });
    expect(absent.map((r) => r.staff.id)).not.toContain(C.id);
    await clockAt(D, "08:30:00");
    const late = await rowsOf(w.ns, { unitId: unit.id, from: D, to: D, filter: "LATE" });
    expect(late.map((r) => r.staff.id)).toEqual([B.id]);
    const absent2 = await rowsOf(w.ns, { unitId: unit.id, from: D, to: D, filter: "ABSENT" });
    expect(absent2.map((r) => r.staff.id)).toEqual([C.id]);
  });

  it("takes both edges of the punch window (2 hours before the start, 4 hours after the end) and nothing a second outside", async () => {
    await clockAt(D, "20:00");
    const rows = await rowsOf(w.ns, { unitId: unit.id, from: D, to: D });
    expect(rowOf(rows, E, "MORNING")).toMatchObject({ status: "PRESENT", inAt: ist(D, "06:00:00"), outAt: ist(D, "18:00:00"), minutes: 720, hours: 12, leftEarly: false });
  });

  it("marks LEFT_EARLY when the out is more than 15 minutes before the end, not at exactly 15", async () => {
    await clockAt(D, "20:00");
    const rows = await rowsOf(w.ns, { unitId: unit.id, from: D, to: D });
    expect(rowOf(rows, F, "MORNING")).toMatchObject({ status: "PRESENT", leftEarly: true });
    expect(rowOf(rows, G, "MORNING")).toMatchObject({ status: "PRESENT", leftEarly: false });
  });
});

describe("a NIGHT shift across midnight and back-to-back shifts (the shared rule and the SQL agree)", () => {
  const expectedFor = (entries, punches, now) => {
    const matched = matchPunches(entries, punches);
    return new Map(entries.map((e) => [e.id, attendanceOf(e, matched.get(e.id), now)]));
  };
  const entry = (id, staffId, date, shift) => ({ id, staffId, ...rosterShiftBounds({ date, shift }), startsAt: rosterShiftBounds({ date, shift }).start, endsAt: rosterShiftBounds({ date, shift }).end, status: "ON_DUTY" });

  it("counts a night's punches after midnight to the night that began the day before, and gives them to no later shift that an earlier one takes them from", async () => {
    const D1 = addDays(D, 1);
    const now = ist(addDays(D, 3), "12:00");
    await clockAt(addDays(D, 3), "12:00");
    const rows = await rowsOf(w.ns, { unitId: unit.id, from: D, to: D1 });
    expect(rowOf(rows, N, "NIGHT")).toMatchObject({ date: D, status: "PRESENT", inAt: ist(D, "19:50"), outAt: ist(D1, "08:10"), minutes: 740, hours: 12.33, leftEarly: false });
    // M: the night takes 20:05, 01:00, 07:50 and 09:00 (all in its window, and it starts first); the morning of D1 is left with 13:50 alone.
    expect(rowOf(rows, M, "NIGHT")).toMatchObject({ date: D, status: "PRESENT", inAt: ist(D, "20:05"), outAt: ist(D1, "09:00") });
    expect(rowOf(rows, M, "MORNING")).toMatchObject({ date: D1, status: "LATE", inAt: ist(D1, "13:50"), outAt: null });
    // The entry belongs to its start date: the night of D is not found by a search of D1 alone.
    const onlyD1 = await rowsOf(w.ns, { unitId: unit.id, from: D1, to: D1 });
    expect(rowOf(onlyD1, N)).toBeUndefined();
    expect(rowOf(onlyD1, M, "MORNING")).toBeTruthy();
    // The same answers from the pure rule.
    const entries = [entry("n", N.id, D, "NIGHT"), entry("mn", M.id, D, "NIGHT"), entry("mm", M.id, D1, "MORNING")];
    const punches = [
      [N, D, "19:50"], [N, D1, "08:10"], [M, D, "20:05"], [M, D1, "01:00"], [M, D1, "07:50"], [M, D1, "09:00"], [M, D1, "13:50"],
    ].map(([s, d, hm]) => ({ staffId: s.id, at: ist(d, hm) }));
    const want = expectedFor(entries, punches, now);
    expect(want.get("n")).toMatchObject({ status: "PRESENT", inAt: ist(D, "19:50"), outAt: ist(D1, "08:10") });
    expect(want.get("mm")).toMatchObject({ status: "LATE", inAt: ist(D1, "13:50"), outAt: null });
  });

  it("gives back-to-back shifts one punch each, the earlier shift keeping what both windows cover", async () => {
    const D2 = addDays(D, 2);
    const now = ist(addDays(D, 3), "12:00");
    await clockAt(addDays(D, 3), "12:00");
    const rows = await rowsOf(w.ns, { unitId: unit.id, from: D2, to: D2 });
    const morning = rowOf(rows, BB, "MORNING");
    const evening = rowOf(rows, BB, "EVENING");
    expect(morning).toMatchObject({ status: "PRESENT", inAt: ist(D2, "08:05"), outAt: ist(D2, "14:10"), leftEarly: false });
    expect(evening).toMatchObject({ status: "LATE", inAt: ist(D2, "19:55"), outAt: null });
    const entries = [entry("bm", BB.id, D2, "MORNING"), entry("be", BB.id, D2, "EVENING")];
    const punches = ["08:05", "13:50", "14:10", "19:55"].map((hm) => ({ staffId: BB.id, at: ist(D2, hm) }));
    const want = expectedFor(entries, punches, now);
    for (const [id, row] of [["bm", morning], ["be", evening]]) {
      expect(want.get(id)).toMatchObject({ status: row.status, inAt: row.inAt, outAt: row.outAt, minutes: row.minutes, leftEarly: row.leftEarly });
    }
  });
});

describe("manual marking", () => {
  it("lets the nursing superintendent mark a person on a roster they keep, shows it, and refuses oneself and people outside the scope", async () => {
    await clockAt(D, "08:30:00");
    const stranger = await newStaff(ctx);
    const body = { staffId: C.id, punchedAt: ist(D, "08:20"), reason: "Device was down at the door" };
    const k = key();
    const made = await w.ns.browser.post(`${HR}/attendance/punches`, body, k);
    expect(made.status).toBe(201);
    expect(made.body.punch).toMatchObject({ staffId: C.id, source: "MANUAL", punchedAt: ist(D, "08:20"), reason: "Device was down at the door" });
    const again = await w.ns.browser.post(`${HR}/attendance/punches`, body, k);
    expect(again.body.punch.id).toBe(made.body.punch.id); // the same key: the same punch
    const rows = await rowsOf(w.ns, { unitId: unit.id, from: D, to: D });
    expect(rowOf(rows, C, "MORNING")).toMatchObject({ status: "LATE", markedByHand: true, canMark: true, inAt: ist(D, "08:20") });
    // Oneself, in the service (the database guard is tried in test/workforce-attendance-db.test.js).
    const own = await post(w.hrm, "/attendance/punches", { staffId: await staffIdOf(w.hrm.user.id), punchedAt: ist(D, "08:10"), reason: "Forgot to punch" });
    expect(own.status).toBe(403);
    expect(own.body.code).toBe("own_attendance");
    expect((await post(w.ns, "/attendance/punches", { staffId: await staffIdOf(w.ns.user.id), punchedAt: ist(D, "08:10"), reason: "Forgot to punch" })).body.code).toBe("own_attendance");
    // A keeper marks only people on their rosters: someone on no roster is a 404 to the superintendent, fine for HR.
    expect((await post(w.ns, "/attendance/punches", { staffId: stranger.id, punchedAt: ist(D, "08:10"), reason: "Not on the roster" })).status).toBe(404);
    expect((await post(w.hrm, "/attendance/punches", { staffId: stranger.id, punchedAt: ist(D, "08:10"), reason: "HR marks anyone" })).status).toBe(201);
    expect((await post(w.hrm, "/attendance/punches", { staffId: "0b0a7f4e-3c1d-4a9e-8f10-333333333333", punchedAt: ist(D, "08:10"), reason: "Nobody has this id" })).status).toBe(404);
    // A ward nurse may not mark at all.
    const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
    expect((await post(nurse, "/attendance/punches", { staffId: C.id, punchedAt: ist(D, "08:10"), reason: "I am a nurse" })).status).toBe(403);
  });

  it("refuses a time in the future, older than 62 days, or after the last working date (422 punch_not_allowed)", async () => {
    await clockAt(D, "08:30:00");
    const gone = await newStaff(ctx, { lastWorkingDate: addDays(D, -5) });
    const reasonOf = async (staffId, punchedAt) => {
      const res = await post(w.hrm, "/attendance/punches", { staffId, punchedAt, reason: "Checking the time rules" });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("punch_not_allowed");
      return res.body.reason;
    };
    expect(await reasonOf(A.id, ist(D, "08:31"))).toBe("IN_THE_FUTURE");
    expect(await reasonOf(A.id, ist(addDays(D, -70), "10:00"))).toBe("TOO_OLD");
    expect(await reasonOf(gone.id, ist(addDays(D, -2), "10:00"))).toBe("AFTER_LAST_WORKING_DAY");
    expect((await post(w.hrm, "/attendance/punches", { staffId: gone.id, punchedAt: ist(addDays(D, -5), "10:00"), reason: "Their last day" })).status).toBe(201);
  });

  it("lets a head of department mark a person on their own department's roster and no one else's", async () => {
    const doc = await newStaff(ctx, { departmentId: dept1.id });
    let r = await makeRoster(hod1, { departmentId: dept1.id }, monday(2));
    const day = addDays(monday(2), 1);
    r = await addShifts(hod1, r, [{ staffId: doc.id, date: day, shift: "GENERAL" }]);
    await publish(hod1, r);
    await clockAt(day, "10:00");
    const body = { staffId: doc.id, punchedAt: ist(day, "09:20"), reason: "Came in by the side door" };
    expect((await post(hod2, "/attendance/punches", body)).status).toBe(404);
    expect((await post(hod1, "/attendance/punches", body)).status).toBe(201);
    const rows = await rowsOf(hod1, { departmentId: dept1.id, from: day, to: day });
    expect(rowOf(rows, doc)).toMatchObject({ status: "LATE", markedByHand: true, canMark: true, shift: "GENERAL" });
  });
});

describe("who reads which attendance", () => {
  it("shows each reader their scope only: HR everything, the superintendent unit rosters, a head of department their department; a nurse nothing", async () => {
    const day = addDays(monday(2), 1);
    await clockAt(day, "12:00");
    const [hrAll, hodRows, nsAll] = [
      await rowsOf(w.hrm, { from: day, to: day }),
      await rowsOf(hod1, { from: day, to: day }),
      await rowsOf(w.ns, { from: day, to: day }),
    ];
    const dept = hrAll.filter((r) => r.rosterId && r.scopeName === DEPT1_NAME());
    expect(dept.length).toBeGreaterThan(0);
    expect(hodRows.length).toBeGreaterThan(0);
    expect(hodRows.every((r) => r.scopeName === DEPT1_NAME())).toBe(true);
    expect(nsAll.some((r) => r.scopeName === DEPT1_NAME())).toBe(false);
    const hod2Rows = await rowsOf(hod2, { from: day, to: day });
    expect(hod2Rows.some((r) => r.scopeName === DEPT1_NAME())).toBe(false);
    // A scope outside reach is a 404; a nurse has no attendance permission at all; a range over 31 days is a 422.
    expect((await post(hod2, "/attendance/search", { departmentId: dept1.id, from: day, to: day }, false)).status).toBe(404);
    expect((await post(hod1, "/attendance/search", { unitId: unit.id, from: day, to: day }, false)).status).toBe(404);
    expect((await post(w.ns, "/attendance/search", { departmentId: dept1.id, from: day, to: day }, false)).status).toBe(404);
    const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
    expect((await post(nurse, "/attendance/search", { from: day, to: day }, false)).status).toBe(403);
    expect((await post(w.hrm, "/attendance/search", { from: day, to: addDays(day, 31) }, false)).status).toBe(422);
  });

  it("pages in keyset order without repeats or gaps", async () => {
    const dept = await loginAs(ctx, { roles: ["head_of_department"], departmentId: w.dept2.id });
    const staff = await Promise.all(Array.from({ length: 105 }, () => newStaff(ctx, { departmentId: w.dept2.id })));
    let r = await makeRoster(dept, { departmentId: w.dept2.id }, monday(3));
    const day = addDays(monday(3), 2);
    r = await addShifts(dept, r, staff.map((s) => ({ staffId: s.id, date: day, shift: "GENERAL" })));
    await publish(dept, r);
    await clockAt(day, "12:00");
    const first = await post(dept, "/attendance/search", { departmentId: w.dept2.id, from: day, to: day }, false);
    expect(first.body.rows).toHaveLength(100);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await post(dept, "/attendance/search", { departmentId: w.dept2.id, from: day, to: day, cursor: first.body.nextCursor }, false);
    expect(second.body.rows).toHaveLength(5);
    expect(second.body.nextCursor).toBeNull();
    const ids = [...first.body.rows, ...second.body.rows].map((x) => x.entryId);
    expect(new Set(ids).size).toBe(105);
    expect((await post(dept, "/attendance/search", { departmentId: w.dept2.id, from: day, to: day, cursor: "not-a-cursor" }, false)).status).toBe(422);
  });
});

describe("the Staff this shift card", () => {
  it("lists the unit's current shift with each person's status, to the unit's nurses and the superintendent, and a nurse of another unit gets a 404", async () => {
    await clockAt(D, "08:30:00");
    const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
    const other = await unitWithBeds(ctx, { beds: 0 });
    const otherNurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: other.id });
    const res = await get(nurse, `/units/${unit.id}/shift-staff`);
    expect(res.status).toBe(200);
    const { card } = res.body;
    expect(card).toMatchObject({ unit: { id: unit.id }, date: D, shift: "MORNING", startsAt: ist(D, "08:00"), endsAt: ist(D, "14:00"), rosterPublished: true, required: 2 });
    const byId = new Map(card.staff.map((s) => [s.staffId, s]));
    expect(byId.get(A.id).status).toBe("PRESENT");
    expect(byId.get(B.id).status).toBe("LATE");
    expect(byId.get(A.id).inAt).toBe(ist(D, "08:15:00"));
    expect(card.absentCount).toBeGreaterThanOrEqual(0);
    for (const s of card.staff) expect(Object.keys(s).sort()).toEqual(["designation", "fullName", "inAt", "staffId", "status"]); // no reason, no leave detail
    expect((await get(w.ns, `/units/${unit.id}/shift-staff`)).status).toBe(200);
    expect((await get(otherNurse, `/units/${unit.id}/shift-staff`)).status).toBe(404);
    expect((await get(hod1, `/units/${unit.id}/shift-staff`)).status).toBe(404);
    const empty = await get(otherNurse, `/units/${other.id}/shift-staff`);
    expect(empty.body.card).toMatchObject({ rosterPublished: false, staff: [], absentCount: 0 });
    expect((await get(nurse, "/units/0b0a7f4e-3c1d-4a9e-8f10-444444444444/shift-staff")).status).toBe(404);
    expect((await get(nurse, "/units/not-an-id/shift-staff")).status).toBe(422);
  });

  it("is the night that began the day before at 01:00, dated by its start", async () => {
    const D1 = addDays(D, 1);
    await clockAt(D1, "01:00");
    const res = await get(w.ns, `/units/${unit.id}/shift-staff`);
    expect(res.status).toBe(200);
    expect(res.body.card).toMatchObject({ date: D, shift: "NIGHT", startsAt: ist(D, "20:00"), endsAt: ist(D1, "08:00"), rosterPublished: true });
    expect(res.body.card.staff.map((s) => s.staffId).sort()).toEqual([N.id, M.id].sort());
    expect(res.body.card.staff.find((s) => s.staffId === M.id).status).toBe("PRESENT");
  });

  it("lets a hospital-wide OPD nurse read the card of an OPD unit only", async () => {
    const opd = await unitWithBeds(ctx, { kind: "OPD", beds: 0 });
    const opdNurse = await loginAs(ctx, { roles: ["opd_nurse"] });
    expect((await get(opdNurse, `/units/${opd.id}/shift-staff`)).status).toBe(200);
    expect((await get(opdNurse, `/units/${unit.id}/shift-staff`)).status).toBe(404);
  });
});
