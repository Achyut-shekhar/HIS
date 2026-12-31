// Staffing norms, rosters and my shifts (slice 30, Hospital HR 3): who keeps and who reads which roster, the Monday and the 8 weeks, who can be rostered, no double booking
// (across rosters and under two racing writes), warnings, copy last week, shortfalls acknowledged to publish and to amend, a unit's nurses reading its published roster,
// my shifts, guessed ids. The raw-SQL guards are tried in test/workforce-roster-db.test.js.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { addShifts, deptWorld, HR, key, makeRoster, monday, newStaff, nurseLogin, rosterWorld, setNorm, staffIdOf, unitWithBeds } from "#test/roster-fixtures.js";

let ctx;
let w; // { ns, hod1, hod2, hrm, ms, dept1, dept2 }
beforeAll(async () => {
  ctx = await createTestContext();
  w = await rosterWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx.close();
});

const get = (who, path) => who.browser.get(`${HR}${path}`);
const post = (who, path, body, idem = true) => who.browser.post(`${HR}${path}`, body, idem ? key() : undefined);
const day = (weekStart, n) => addDays(weekStart, n);

describe("staffing norms", () => {
  it("lets the nursing superintendent set a unit's norm and shows the required staff from its active beds, with history", async () => {
    const unit = await unitWithBeds(ctx, { beds: 6 });
    const wk = monday(1);
    const a = await post(w.ns, "/staffing-norms", { unitId: unit.id, shift: "MORNING", patientsPerStaff: 4, minimumStaff: 1, validFrom: wk });
    expect(a.status).toBe(201);
    expect(a.body.norm).toMatchObject({ shift: "MORNING", patientsPerStaff: 4, minimumStaff: 1, validFrom: wk, required: 2 }); // ceil(6 / 4)
    const b = await post(w.ns, "/staffing-norms", { unitId: unit.id, shift: "MORNING", patientsPerStaff: null, minimumStaff: 5, validFrom: day(wk, 3) });
    expect(b.status).toBe(201);
    const early = await get(w.ns, `/staffing-norms?unitId=${unit.id}&asOf=${day(wk, 1)}`);
    expect(early.status).toBe(200);
    expect(early.body.activeBeds).toBe(6);
    expect(early.body.norms.find((n) => n.shift === "MORNING")).toMatchObject({ required: 2 });
    const later = await get(w.ns, `/staffing-norms?unitId=${unit.id}&asOf=${day(wk, 4)}`);
    expect(later.body.norms.find((n) => n.shift === "MORNING")).toMatchObject({ minimumStaff: 5, required: 5 });
    expect(later.body.history.map((n) => n.minimumStaff)).toEqual([5, 1]); // newest first, both kept
    expect(later.body.youCan.set).toBe(true);
  });

  it("is refused to everyone who does not keep the scope, and a made-up id is a 404", async () => {
    const { dept1, hod1, hod2 } = await deptWorld(ctx);
    const unit = await unitWithBeds(ctx, { beds: 2 });
    const body = { unitId: unit.id, shift: "NIGHT", patientsPerStaff: null, minimumStaff: 1, validFrom: monday(1) };
    expect((await post(hod1, "/staffing-norms", body)).status).toBe(403); // a head of department keeps departments, not units
    expect((await post(w.hrm, "/staffing-norms", body)).status).toBe(403); // no hr.staffing_norm.set at all
    const deptBody = { departmentId: dept1.id, shift: "GENERAL", patientsPerStaff: null, minimumStaff: 2, validFrom: monday(1) };
    expect((await post(hod2, "/staffing-norms", deptBody)).status).toBe(403); // another department
    expect((await post(w.ns, "/staffing-norms", deptBody)).status).toBe(403); // the nursing superintendent keeps units only
    expect((await post(hod1, "/staffing-norms", deptBody)).status).toBe(201); // their own department
    expect((await post(w.ns, "/staffing-norms", { ...body, unitId: "0b0a7f4e-3c1d-4a9e-8f10-111111111111" })).status).toBe(404);
  });

  it("refuses a unit norm for the GENERAL shift and a norm with neither a ratio nor a minimum (422)", async () => {
    const unit = await unitWithBeds(ctx, { beds: 2 });
    const base = { unitId: unit.id, patientsPerStaff: null, minimumStaff: 1, validFrom: monday(1) };
    expect((await post(w.ns, "/staffing-norms", { ...base, shift: "GENERAL" })).status).toBe(422);
    expect((await post(w.ns, "/staffing-norms", { ...base, shift: "MORNING", minimumStaff: 0 })).status).toBe(422);
  });
});

describe("making a roster", () => {
  it("makes an empty draft once per key, answers a repeat the same, and refuses a second roster for the week (409 roster_exists)", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const k = key();
    const a = await w.ns.browser.post(`${HR}/rosters`, { unitId: unit.id, weekStart: wk }, k);
    expect(a.status).toBe(201);
    expect(a.body.roster).toMatchObject({ status: "DRAFT", weekStart: wk, version: 0, entries: [], scope: { kind: "UNIT", id: unit.id }, youCan: { write: true, publish: true, amend: false } });
    const again = await w.ns.browser.post(`${HR}/rosters`, { unitId: unit.id, weekStart: wk }, k);
    expect(again.status).toBe(201);
    expect(again.body.roster.id).toBe(a.body.roster.id);
    const second = await post(w.ns, "/rosters", { unitId: unit.id, weekStart: wk });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ code: "roster_exists", rosterId: a.body.roster.id });
    expect((await w.ns.browser.post(`${HR}/rosters`, { unitId: unit.id, weekStart: wk })).status).toBe(400); // no Idempotency-Key
  });

  it("accepts this week and 8 weeks ahead, refuses the week before, 9 weeks ahead and a day that is not a Monday", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const fine = [monday(0), monday(8)];
    for (const wk of fine) expect((await post(w.ns, "/rosters", { unitId: unit.id, weekStart: wk })).status).toBe(201);
    for (const wk of [monday(-1), monday(9)]) {
      const res = await post(w.ns, "/rosters", { unitId: unit.id, weekStart: wk });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("roster_week_not_allowed");
    }
    expect((await post(w.ns, "/rosters", { unitId: unit.id, weekStart: day(monday(1), 1) })).status).toBe(422); // a Tuesday: the contract refuses it
  });

  it("lets only the keeper make it: another department's head, a head for a unit and the HR manager are refused; a guessed unit is a 404", async () => {
    const { dept1, hod1, hod2 } = await deptWorld(ctx);
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(2);
    expect((await post(hod1, "/rosters", { unitId: unit.id, weekStart: wk })).status).toBe(403);
    expect((await post(w.hrm, "/rosters", { departmentId: dept1.id, weekStart: wk })).status).toBe(403); // no hr.roster.write
    expect((await post(hod2, "/rosters", { departmentId: dept1.id, weekStart: wk })).status).toBe(403); // another department
    expect((await post(w.ns, "/rosters", { departmentId: dept1.id, weekStart: wk })).status).toBe(403);
    expect((await post(hod1, "/rosters", { departmentId: dept1.id, weekStart: wk })).status).toBe(201);
    expect((await post(w.ns, "/rosters", { unitId: "0b0a7f4e-3c1d-4a9e-8f10-222222222222", weekStart: wk })).status).toBe(404);
  });
});

describe("shifts on a draft", () => {
  it("adds shifts with the bounds of each shift, refuses a repeat and takes shifts off with the version", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const nurse = await newStaff(ctx);
    const wk = monday(1);
    let r = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const night = { staffId: nurse.id, date: day(wk, 2), shift: "NIGHT" };
    const added = await post(w.ns, `/rosters/${r.id}/entries`, { version: r.version, entries: [night, { ...night, shift: "MORNING" }] });
    expect(added.status).toBe(200);
    r = added.body.roster;
    expect(r.entries).toHaveLength(2);
    const n = r.entries.find((e) => e.shift === "NIGHT");
    // 20:00 IST on the date = 14:30Z; it ends at 08:00 IST the next day = 02:30Z
    expect(n.startsAt).toBe(`${day(wk, 2)}T14:30:00.000Z`);
    expect(n.endsAt).toBe(`${day(wk, 3)}T02:30:00.000Z`);
    expect(n).toMatchObject({ status: "ON_DUTY", source: "PLANNED", staff: { id: nurse.id } });
    expect(r.version).toBeGreaterThan(0);
    // a stale version is 409 conflict
    const stale = await post(w.ns, `/rosters/${r.id}/entries`, { version: 0, entries: [{ ...night, date: day(wk, 5) }] });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("conflict");
    // the same shift again is a double booking
    const twice = await post(w.ns, `/rosters/${r.id}/entries`, { version: r.version, entries: [night] });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("double_booked");
    const off = await post(w.ns, `/rosters/${r.id}/entries/remove`, { version: r.version, entryIds: [n.id] }, false);
    expect(off.status).toBe(200);
    expect(off.body.roster.entries.map((e) => e.shift)).toEqual(["MORNING"]);
    // and the shift can be rostered again once it is off
    const back = await post(w.ns, `/rosters/${r.id}/entries`, { version: off.body.roster.version, entries: [night] });
    expect(back.status).toBe(200);
  });

  it("refuses a person rostered after their last working date, while EXITED or SUSPENDED, a doctor on a unit roster, another department, and a date outside the week", async () => {
    const { dept1, hod1, dept2 } = await deptWorld(ctx);
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const r = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const leaving = await newStaff(ctx, { lastWorkingDate: day(wk, 2), status: "NOTICE" });
    const exited = await newStaff(ctx, { status: "EXITED", lastWorkingDate: day(wk, -10) });
    const suspended = await newStaff(ctx, { status: "SUSPENDED" });
    const doctor = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: dept1.id });
    const entries = [
      { staffId: leaving.id, date: day(wk, 2), shift: "MORNING" }, // 0: the last day: fine
      { staffId: leaving.id, date: day(wk, 3), shift: "MORNING" }, // 1: after the last working date
      { staffId: exited.id, date: day(wk, 1), shift: "MORNING" }, // 2
      { staffId: suspended.id, date: day(wk, 1), shift: "EVENING" }, // 3
      { staffId: doctor.id, date: day(wk, 1), shift: "MORNING" }, // 4: not a nursing designation
      { staffId: leaving.id, date: day(wk, 9), shift: "MORNING" }, // 5: outside the week
    ];
    const res = await post(w.ns, `/rosters/${r.id}/entries`, { version: r.version, entries });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("not_rosterable");
    expect(res.body.entries).toEqual([
      { index: 1, reason: "AFTER_LAST_WORKING_DAY" },
      { index: 2, reason: "NOT_ACTIVE" },
      { index: 3, reason: "NOT_ACTIVE" },
      { index: 4, reason: "NOT_A_NURSE" },
      { index: 5, reason: "OUTSIDE_WEEK" },
    ]);
    // nothing was added, and the department roster takes the doctor but not the nurse of another department
    expect((await get(w.ns, `/rosters/${r.id}`)).body.roster.entries).toEqual([]);
    const dr = await makeRoster(hod1, { departmentId: dept1.id }, wk);
    const other = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: dept2.id });
    const ok = await post(hod1, `/rosters/${dr.id}/entries`, { version: dr.version, entries: [{ staffId: doctor.id, date: day(wk, 1), shift: "GENERAL" }] });
    expect(ok.status).toBe(200);
    const bad = await post(hod1, `/rosters/${dr.id}/entries`, { version: ok.body.roster.version, entries: [{ staffId: other.id, date: day(wk, 1), shift: "GENERAL" }] });
    expect(bad.body).toMatchObject({ code: "not_rosterable", entries: [{ index: 0, reason: "WRONG_DEPARTMENT" }] });
  });

  it("refuses the GENERAL shift on a unit roster (SHIFT_NOT_ALLOWED) and takes it on a department roster", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const r = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const nurse = await newStaff(ctx);
    const res = await post(w.ns, `/rosters/${r.id}/entries`, { version: r.version, entries: [{ staffId: nurse.id, date: day(wk, 1), shift: "GENERAL" }] });
    expect(res.body).toMatchObject({ code: "not_rosterable", entries: [{ index: 0, reason: "SHIFT_NOT_ALLOWED" }] });
  });

  it("books nobody twice across two rosters, and under two racing writes exactly one wins", async () => {
    const { dept1, hod1 } = await deptWorld(ctx);
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const nurse = await newStaff(ctx, { departmentId: dept1.id }); // a nurse of dept1 can be on the unit's roster and on dept1's
    const ur = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const dr = await makeRoster(hod1, { departmentId: dept1.id }, wk);
    const first = await post(w.ns, `/rosters/${ur.id}/entries`, { version: ur.version, entries: [{ staffId: nurse.id, date: day(wk, 1), shift: "MORNING" }] });
    expect(first.status).toBe(200);
    // an overlapping shift on the other roster (GENERAL 09:00-17:00 overlaps MORNING 08:00-14:00)
    const clash = await post(hod1, `/rosters/${dr.id}/entries`, { version: dr.version, entries: [{ staffId: nurse.id, date: day(wk, 1), shift: "GENERAL" }] });
    expect(clash.status).toBe(409);
    expect(clash.body).toMatchObject({ code: "double_booked", entries: [{ index: 0, staffId: nurse.id, date: day(wk, 1), shift: "GENERAL" }] });
    // a shift that only touches (EVENING starts at 14:00 when MORNING ends) is not a clash
    const touch = await post(hod1, `/rosters/${dr.id}/entries`, { version: dr.version, entries: [{ staffId: nurse.id, date: day(wk, 1), shift: "EVENING" }] });
    expect(touch.status).toBe(200);
    // the race: the same person, overlapping shifts, two rosters, two people writing at once
    const racer = await newStaff(ctx, { departmentId: dept1.id });
    const ur2 = (await get(w.ns, `/rosters/${ur.id}`)).body.roster;
    const dr2 = (await get(hod1, `/rosters/${dr.id}`)).body.roster;
    const [a, b] = await Promise.all([
      post(w.ns, `/rosters/${ur.id}/entries`, { version: ur2.version, entries: [{ staffId: racer.id, date: day(wk, 3), shift: "MORNING" }] }),
      post(hod1, `/rosters/${dr.id}/entries`, { version: dr2.version, entries: [{ staffId: racer.id, date: day(wk, 3), shift: "GENERAL" }] }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = [a, b].find((r) => r.status === 409);
    expect(loser.body.code).toBe("double_booked");
    // MORNING (08:00 to 14:00) and GENERAL (09:00 to 17:00) overlap: whichever write won, one shift stands and no overlap remains
    const rows = (await ownerExec(
      "SELECT count(*)::int AS n FROM hr_roster_entry a JOIN hr_roster_entry b ON a.staff_id = b.staff_id AND a.id < b.id AND tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at) WHERE a.staff_id = $1::uuid AND a.status = 'ON_DUTY' AND b.status = 'ON_DUTY' AND a.removed_at IS NULL AND b.removed_at IS NULL",
      [racer.id],
    )).rows;
    expect(rows[0].n).toBe(0);
  });

  it("answers warnings and never refuses: under 8 hours of rest, over 48 hours, and a registration that is not current", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const r = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const a = await newStaff(ctx);
    const entries = [
      { staffId: a.id, date: day(wk, 0), shift: "NIGHT" }, // 20:00 to 08:00
      { staffId: a.id, date: day(wk, 1), shift: "MORNING" }, // 08:00 the same morning: 0 hours of rest
      ...[2, 3, 4].map((n) => ({ staffId: a.id, date: day(wk, n), shift: "NIGHT" })), // 12 + 6 + 36 = 54 hours, more than 48
    ];
    const res = await post(w.ns, `/rosters/${r.id}/entries`, { version: r.version, entries });
    expect(res.status).toBe(200);
    const kinds = res.body.roster.warnings.map((x) => x.kind);
    expect(kinds).toContain("REST_UNDER_8H");
    expect(kinds).toContain("OVER_48H");
    expect(kinds).toContain("REGISTRATION_NOT_CURRENT"); // a staff nurse with no verified nursing registration
    expect(res.body.roster.warnings.find((x) => x.kind === "OVER_48H")).toMatchObject({ staffId: a.id, hours: 54 });
  });
});

describe("shortfalls", () => {
  /** A unit with a norm for the last day of next week's MORNING only (required 1) and a draft roster for that week. */
  async function oneShortfall() {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    await setNorm(w.ns, { unitId: unit.id }, { shift: "MORNING", minimumStaff: 1, validFrom: day(wk, 6) });
    const roster = await makeRoster(w.ns, { unitId: unit.id }, wk);
    return { unit, wk, roster, sunday: day(wk, 6) };
  }

  it("refuses to publish with one shortfall unacknowledged, lists it, and publishes once it is acknowledged with a note of 10 characters", async () => {
    const { roster, sunday } = await oneShortfall();
    expect(roster.shortfalls).toEqual([{ date: sunday, shift: "MORNING", required: 1, rostered: 0, acknowledged: false, note: null, afterPublishing: false }]);
    const refused = await post(w.ns, `/rosters/${roster.id}/publish`, { version: roster.version, acknowledgements: [] }, false);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "roster_shortfall", shortfalls: [{ date: sunday, shift: "MORNING", required: 1, rostered: 0 }] });
    const shortNote = await post(w.ns, `/rosters/${roster.id}/publish`, { version: roster.version, acknowledgements: [{ date: sunday, shift: "MORNING", note: "short" }] }, false);
    expect(shortNote.status).toBe(422); // the contract: at least 10 characters
    const ok = await post(w.ns, `/rosters/${roster.id}/publish`, { version: roster.version, acknowledgements: [{ date: sunday, shift: "MORNING", note: "Locum arranged by phone" }] }, false);
    expect(ok.status).toBe(200);
    expect(ok.body.roster).toMatchObject({ status: "PUBLISHED", youCan: { publish: false, amend: true } });
    expect(ok.body.roster.publishedAt).not.toBeNull();
    expect(ok.body.roster.shortfalls).toEqual([{ date: sunday, shift: "MORNING", required: 1, rostered: 0, acknowledged: true, note: "Locum arranged by phone", afterPublishing: false }]);
    expect(ok.body.roster.acknowledgements[0]).toMatchObject({ date: sunday, shift: "MORNING", note: "Locum arranged by phone" });
    // a published roster is not a draft any more
    const nurse = await newStaff(ctx);
    const late = await post(w.ns, `/rosters/${roster.id}/entries`, { version: ok.body.roster.version, entries: [{ staffId: nurse.id, date: sunday, shift: "MORNING" }] });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("roster_not_draft");
  });

  it("publishes with no acknowledgement when nothing is short, and only the keeper publishes", async () => {
    const { hod1 } = await deptWorld(ctx);
    const { roster, sunday } = await oneShortfall();
    const nurse = await newStaff(ctx);
    const filled = await addShifts(w.ns, roster, [{ staffId: nurse.id, date: sunday, shift: "MORNING" }]);
    expect((await post(hod1, `/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] }, false)).status).toBe(403);
    expect((await post(w.hrm, `/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] }, false)).status).toBe(403);
    expect((await post(w.ns, `/rosters/${filled.id}/publish`, { version: filled.version - 1, acknowledgements: [] }, false)).status).toBe(409);
    const ok = await post(w.ns, `/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] }, false);
    expect(ok.status).toBe(200);
    expect(ok.body.roster.shortfalls).toEqual([]);
  });

  it("refuses an amendment that creates a shortfall until it is acknowledged, and marks the one a published roster gains", async () => {
    const { roster, sunday } = await oneShortfall();
    const nurse = await newStaff(ctx);
    const filled = await addShifts(w.ns, roster, [{ staffId: nurse.id, date: sunday, shift: "MORNING" }]);
    const published = (await post(w.ns, `/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] }, false)).body.roster;
    const entryId = published.entries[0].id;
    const amend = (over) => post(w.ns, `/rosters/${published.id}/amend`, { version: published.version, reason: "Nurse is unwell today", add: [], remove: [entryId], acknowledgements: [], ...over });
    const refused = await amend({});
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "roster_shortfall", shortfalls: [{ date: sunday, shift: "MORNING", required: 1, rostered: 0 }] });
    expect((await get(w.ns, `/rosters/${published.id}`)).body.roster.entries).toHaveLength(1); // rolled back
    expect((await amend({ reason: "short" })).status).toBe(422);
    const ok = await amend({ acknowledgements: [{ date: sunday, shift: "MORNING", note: "Cover from the pool is coming" }] });
    expect(ok.status).toBe(200);
    expect(ok.body.roster.entries).toEqual([]);
    expect(ok.body.roster.shortfalls[0]).toMatchObject({ acknowledged: true, afterPublishing: false });
    // adding someone back is an AMENDED shift
    const again = await post(w.ns, `/rosters/${published.id}/amend`, { version: ok.body.roster.version, reason: "Replacement found for the morning", add: [{ staffId: nurse.id, date: sunday, shift: "MORNING" }], remove: [], acknowledgements: [] });
    expect(again.status).toBe(200);
    expect(again.body.roster.entries[0]).toMatchObject({ source: "AMENDED", status: "ON_DUTY" });
    expect(again.body.roster.shortfalls).toEqual([]);
  });

  it("lets a head of department amend only their own department's roster", async () => {
    const { dept1, hod1, hod2 } = await deptWorld(ctx);
    const wk = monday(1);
    const doctor = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: dept1.id });
    const dr = await makeRoster(hod1, { departmentId: dept1.id }, wk);
    const filled = await addShifts(hod1, dr, [{ staffId: doctor.id, date: day(wk, 1), shift: "GENERAL" }]);
    const published = (await post(hod1, `/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] }, false)).body.roster;
    const body = { version: published.version, reason: "Change on the head's request", add: [], remove: [published.entries[0].id], acknowledgements: [] };
    expect((await post(hod2, `/rosters/${published.id}/amend`, body)).status).toBe(403);
    expect((await post(w.ns, `/rosters/${published.id}/amend`, body)).status).toBe(403);
    expect((await post(hod1, `/rosters/${published.id}/amend`, body)).status).toBe(200);
  });
});

describe("copy last week", () => {
  it("copies the ON_DUTY shifts of people still rosterable a week on and skips the rest", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(0);
    const next = monday(1);
    const [stays, leaves] = await Promise.all([newStaff(ctx), newStaff(ctx)]);
    const first = await makeRoster(w.ns, { unitId: unit.id }, wk);
    await addShifts(w.ns, first, [
      { staffId: stays.id, date: day(wk, 0), shift: "MORNING" },
      { staffId: stays.id, date: day(wk, 1), shift: "NIGHT" },
      { staffId: leaves.id, date: day(wk, 0), shift: "EVENING" },
    ]);
    await ownerExec("UPDATE staff SET status = 'SUSPENDED' WHERE id = $1::uuid", [leaves.id]);
    const empty = await makeRoster(w.ns, { unitId: unit.id }, next);
    const res = await post(w.ns, `/rosters/${empty.id}/copy-from-previous`, { version: empty.version });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ copied: 2, skipped: 1 });
    expect(res.body.roster.entries.map((e) => `${e.date}|${e.shift}`)).toEqual([`${day(next, 0)}|MORNING`, `${day(next, 1)}|NIGHT`]);
    // into a roster that already has shifts: refused
    const full = (await get(w.ns, `/rosters/${empty.id}`)).body.roster;
    const refused = await post(w.ns, `/rosters/${empty.id}/copy-from-previous`, { version: full.version });
    expect(refused.status).toBe(409);
  });
});

describe("who reads which roster", () => {
  it("shows a unit's nurses the published roster of their own unit only, never a draft, never another unit's, and never lets them write", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const other = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const nurseOfUnit = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
    const nurseOfOther = await loginAs(ctx, { roles: ["ward_nurse"], unitId: other.id });
    const rostered = await newStaff(ctx);
    const draft = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const filled = await addShifts(w.ns, draft, [{ staffId: rostered.id, date: day(wk, 1), shift: "MORNING" }]);
    const otherRoster = await makeRoster(w.ns, { unitId: other.id }, wk);
    // the draft is invisible to the nurse (404, like an unknown id)
    expect((await get(nurseOfUnit, `/rosters/${draft.id}`)).status).toBe(404);
    expect((await get(nurseOfUnit, `/rosters?unitId=${unit.id}`)).body.rosters).toEqual([]);
    await post(w.ns, `/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] }, false);
    await post(w.ns, `/rosters/${otherRoster.id}/publish`, { version: otherRoster.version, acknowledgements: [] }, false);
    const seen = await get(nurseOfUnit, `/rosters/${draft.id}`);
    expect(seen.status).toBe(200);
    expect(seen.body.roster.entries).toHaveLength(1);
    expect(seen.body.roster.warnings).toEqual([]); // warnings are for the keeper and the readers of everything
    expect(seen.body.roster.youCan).toMatchObject({ write: false, publish: false, amend: false });
    const list = await get(nurseOfUnit, "/rosters");
    expect(list.body.rosters.map((r) => r.id)).toEqual([draft.id]);
    // another unit's published roster: refused to this nurse (404), and this nurse's roster is refused to the other
    expect((await get(nurseOfUnit, `/rosters/${otherRoster.id}`)).status).toBe(404);
    expect((await get(nurseOfOther, `/rosters/${draft.id}`)).status).toBe(404);
    // a nurse never writes
    expect((await post(nurseOfUnit, "/rosters", { unitId: unit.id, weekStart: monday(2) })).status).toBe(403);
    expect((await post(nurseOfUnit, `/rosters/${draft.id}/publish`, { version: 99, acknowledgements: [] }, false)).status).toBe(403);
    expect((await get(nurseOfUnit, `/rosters/${draft.id}/candidates`)).status).toBe(403);
    // WF-A8: the norms are for the keepers and the full readers, not a nurse (the roster's own coverage shows the target)
    expect((await get(nurseOfUnit, `/staffing-norms?unitId=${unit.id}`)).status).toBe(404);
    expect((await get(nurseOfUnit, `/staffing-norms?unitId=${other.id}`)).status).toBe(404);
    expect((await get(w.ns, `/staffing-norms?unitId=${unit.id}`)).status).toBe(200);
  });

  it("WF-A1: a hospital-wide emergency nurse reads the published roster of the emergency unit, sees it in the scopes and gets its Staff this shift card; a ward is still out of reach", async () => {
    const ed = await unitWithBeds(ctx, { kind: "EMERGENCY", beds: 0 });
    const ward = await unitWithBeds(ctx, { beds: 0 });
    const nurse = await newStaff(ctx);
    const wk = monday(1);
    const draft = await addShifts(w.ns, await makeRoster(w.ns, { unitId: ed.id }, wk), [{ staffId: nurse.id, date: wk, shift: "MORNING" }]);
    const wardRoster = await makeRoster(w.ns, { unitId: ward.id }, wk);
    const edNurse = await loginAs(ctx, { roles: ["emergency_nurse"] }); // granted hospital-wide, as the demo's
    expect((await get(edNurse, `/rosters/${draft.id}`)).status).toBe(404); // a draft: not yet
    expect((await post(w.ns, `/rosters/${draft.id}/publish`, { version: draft.version, acknowledgements: [] })).status).toBe(200);
    expect((await get(edNurse, `/rosters/${draft.id}`)).status).toBe(200);
    const scopes = (await get(edNurse, "/roster-scopes")).body.scopes;
    expect(scopes.map((s) => s.id)).toContain(ed.id);
    expect(scopes.map((s) => s.id)).not.toContain(ward.id);
    expect((await get(edNurse, `/rosters/${wardRoster.id}`)).status).toBe(404);
    expect((await get(edNurse, `/units/${ed.id}/shift-staff`)).status).toBe(200);
    expect((await get(edNurse, `/units/${ward.id}/shift-staff`)).status).toBe(404);
  });

  it("WF-A3: the scopes say which ones the attendance page may search: a head of department only their own department, the HR manager all", async () => {
    const { dept1, hod1, dept2 } = await deptWorld(ctx);
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const hod = (await get(hod1, "/roster-scopes")).body.scopes;
    expect(hod.find((s) => s.id === unit.id)?.canReadAttendance).toBe(false);
    expect(hod.find((s) => s.id === dept2.id)?.canReadAttendance).toBe(false);
    expect(hod.find((s) => s.id === dept1.id)?.canReadAttendance).toBe(true);
    const hr = (await get(w.hrm, "/roster-scopes")).body.scopes;
    expect(hr.find((s) => s.id === unit.id)?.canReadAttendance).toBe(true);
    expect(hr.find((s) => s.id === dept2.id)?.canReadAttendance).toBe(true);
    const nsScopes = (await get(w.ns, "/roster-scopes")).body.scopes;
    expect(nsScopes.find((s) => s.id === unit.id)?.canReadAttendance).toBe(true);
    expect(nsScopes.find((s) => s.id === dept1.id)?.canReadAttendance).toBe(false);
  });

  it("shows a hospital-wide OPD nurse no ward roster, and the HR manager and the medical superintendent every roster, drafts included, read-only", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const draft = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const opdNurse = await loginAs(ctx, { roles: ["opd_nurse"] });
    expect((await get(opdNurse, `/rosters/${draft.id}`)).status).toBe(404);
    for (const who of [w.hrm, w.ms]) {
      const res = await get(who, `/rosters/${draft.id}`);
      expect(res.status).toBe(200);
      expect(res.body.roster.youCan.write).toBe(false);
      expect((await post(who, `/rosters/${draft.id}/entries`, { version: draft.version, entries: [{ staffId: "0b0a7f4e-3c1d-4a9e-8f10-333333333333", date: wk, shift: "MORNING" }] })).status).toBe(403);
    }
  });

  it("limits a head of department to their department's rosters when the grant is on a unit only, and a guessed roster id is a 404", async () => {
    const { dept1, hod1 } = await deptWorld(ctx);
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const unitRoster = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const deptRoster = await makeRoster(hod1, { departmentId: dept1.id }, wk);
    // a head of department granted on one unit (as the demo's emergency head is) keeps the department of their own staff record
    const unitHead = await loginAs(ctx, { roles: ["head_of_department"], unitId: unit.id, departmentId: dept1.id });
    expect((await get(unitHead, `/rosters/${deptRoster.id}`)).status).toBe(200);
    expect((await get(unitHead, `/rosters/${deptRoster.id}`)).body.roster.youCan.write).toBe(true);
    expect((await get(unitHead, `/rosters/${unitRoster.id}`)).status).toBe(404); // a draft unit roster: not a nurse of it and not a keeper of units
    expect((await get(unitHead, "/rosters/0b0a7f4e-3c1d-4a9e-8f10-444444444444")).status).toBe(404);
    expect((await get(unitHead, "/rosters/not-a-uuid")).status).toBe(422);
    const made = await post(unitHead, "/rosters", { departmentId: dept1.id, weekStart: monday(3) });
    expect(made.status).toBe(201);
  });

  it("lists the scopes the caller may see with what they keep", async () => {
    const { dept1, hod1, dept2 } = await deptWorld(ctx);
    const unit = await unitWithBeds(ctx, { beds: 3 });
    const ns = await get(w.ns, "/roster-scopes");
    const mine = ns.body.scopes.find((s) => s.id === unit.id);
    expect(mine).toMatchObject({ kind: "UNIT", unitKind: "WARD", activeBeds: 3, canWrite: true, canSetNorms: true });
    const hod = await get(hod1, "/roster-scopes");
    expect(hod.body.scopes.find((s) => s.id === dept1.id)).toMatchObject({ kind: "DEPARTMENT", canWrite: true });
    expect(hod.body.scopes.find((s) => s.id === dept2.id)).toMatchObject({ canWrite: false, canSetNorms: false });
    const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
    const seen = (await get(nurse, "/roster-scopes")).body.scopes;
    expect(seen.map((s) => s.id)).toEqual([unit.id]);
    expect(seen[0]).toMatchObject({ canWrite: false, canSetNorms: false });
    const plain = await loginAs(ctx, { roles: ["front_office"] });
    expect((await get(plain, "/roster-scopes")).status).toBe(403);
  });

  it("pages the rosters, latest week first, filtered by unit", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    for (const n of [0, 1, 2]) await makeRoster(w.ns, { unitId: unit.id }, monday(n));
    const res = await get(w.ns, `/rosters?unitId=${unit.id}`);
    expect(res.body.rosters.map((r) => r.weekStart)).toEqual([monday(2), monday(1), monday(0)]);
    expect(res.body.nextCursor).toBeNull();
    expect((await get(w.ns, `/rosters?unitId=${unit.id}&cursor=garbage`)).status).toBe(422);
    const published = await get(w.ns, `/rosters?unitId=${unit.id}&status=PUBLISHED`);
    expect(published.body.rosters).toEqual([]);
  });
});

describe("my shifts", () => {
  it("shows a person their own published shifts only, taking the staff id from the session", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const me = await nurseLogin(ctx);
    const them = await newStaff(ctx);
    const r = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const filled = await addShifts(w.ns, r, [
      { staffId: me.staffId, date: day(wk, 2), shift: "EVENING" },
      { staffId: them.id, date: day(wk, 2), shift: "MORNING" },
    ]);
    const before = await get(me, `/me/shifts?from=${wk}&to=${day(wk, 6)}`);
    expect(before.status).toBe(200);
    expect(before.body.shifts).toEqual([]); // a draft is not published
    await post(w.ns, `/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] }, false);
    const res = await get(me, `/me/shifts?from=${wk}&to=${day(wk, 6)}`);
    expect(res.body.staff.id).toBe(me.staffId);
    expect(res.body.shifts).toHaveLength(1);
    expect(res.body.shifts[0]).toMatchObject({ rosterId: r.id, date: day(wk, 2), shift: "EVENING", status: "ON_DUTY", source: "PLANNED", youCan: { proposeSwap: true } });
    // nothing in the request names a person: a staffId parameter is a 422
    expect((await get(me, `/me/shifts?from=${wk}&to=${day(wk, 6)}&staffId=${them.id}`)).status).toBe(422);
    expect((await get(me, `/me/shifts?from=${wk}`)).status).toBe(422);
    expect((await get(me, `/me/shifts?from=${wk}&to=${day(wk, 70)}`)).status).toBe(422);
    const other = await get(await nurseLogin(ctx), `/me/shifts?from=${wk}&to=${day(wk, 6)}`);
    expect(other.body.shifts).toEqual([]);
  });

  it("never carries a reason on a roster entry (no reason field at all)", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const nurse = await newStaff(ctx);
    const r = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const filled = await addShifts(w.ns, r, [{ staffId: nurse.id, date: day(wk, 1), shift: "MORNING" }]);
    expect(Object.keys(filled.entries[0]).sort()).toEqual(["date", "endsAt", "id", "leaveId", "note", "shift", "source", "staff", "startsAt", "status"]);
    expect(JSON.stringify(filled)).not.toMatch(/reason/i);
    expect(await staffIdOf((await loginAs(ctx, { roles: [] })).user.id)).toBeTruthy();
  });
});

describe("candidates", () => {
  it("lists the rosterable staff of the scope for its keeper only", async () => {
    const { dept1, hod1, hod2 } = await deptWorld(ctx);
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const wk = monday(1);
    const nurse = await newStaff(ctx, { name: "Candidate Nurse Alpha" });
    const gone = await newStaff(ctx, { name: "Candidate Nurse Gone", status: "EXITED", lastWorkingDate: day(wk, -30) });
    const doctor = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: dept1.id, name: "Candidate Doctor Beta" });
    const r = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const res = await get(w.ns, `/rosters/${r.id}/candidates`);
    const ids = res.body.staff.map((s) => s.id);
    expect(ids).toContain(nurse.id);
    expect(ids).not.toContain(gone.id);
    expect(ids).not.toContain(doctor.id);
    const dr = await makeRoster(hod1, { departmentId: dept1.id }, wk);
    const dres = await get(hod1, `/rosters/${dr.id}/candidates`);
    expect(dres.body.staff.map((s) => s.id)).toContain(doctor.id); // the department's own staff (the head's record too), not the nurse of no department
    expect(dres.body.staff.map((s) => s.id)).not.toContain(nurse.id);
    expect((await get(hod2, `/rosters/${dr.id}/candidates`)).status).toBe(403);
  });
});
