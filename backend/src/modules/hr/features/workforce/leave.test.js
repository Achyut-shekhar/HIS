// Leave through the API (slice 30, Hospital HR 5; spec E5): asking for oneself and HR recording for someone, overlapping leave refused, the cover options, the decider of WF14 (the
// nursing superintendent for a nurse, the head of the person's department for others, the HR manager for staff with neither; never the person), approving applying the leave to the rosters
// in the same transaction with the covers checked again, withdraw, cancel, and the privacy of the reason (WF16). The dates are next week's, relative to the real clock.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createTestContext, loginAs } from "#test/helpers.js";
import { ownStaffId } from "./roster.service.js";
import { addShifts, decide, entryOf, HR, key, makeRoster, monday, newStaff, nurseLogin, personLogin, publishedRoster, rosterOf } from "#test/leave-fixtures.js";
import { rosterWorld, staffIdOf, unitWithBeds } from "#test/roster-fixtures.js";

let ctx;
let w; // { ns, hod1, hod2, hrm, ms, dept1, dept2 }
let hrExec;
let hrm2;
const wk = monday(1);
const day = (n) => addDays(wk, n);
const today = () => hospitalDate(new Date());
const REASON = () => `private reason ${Math.random().toString(36).slice(2, 10)}`;

beforeAll(async () => {
  ctx = await createTestContext();
  w = await rosterWorld(ctx);
  [hrExec, hrm2] = await Promise.all([loginAs(ctx, { roles: ["hr_executive"] }), loginAs(ctx, { roles: ["hr_manager"] })]);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

/** A published roster of a new ward next week with the given nurses on MORNING shifts on the given days: { unit, roster, nurses }. */
async function ward(people, days = [1, 2]) {
  return publishedRoster(ctx, w.ns, people.flatMap((p) => days.map((d) => ({ staffId: p.staffId ?? p.id, day: d, shift: "MORNING" }))));
}
const askLeave = (who, over = {}) => who.browser.post(`${HR}/me/leave`, { type: "CASUAL", from: day(1), to: day(2), reason: null, covers: [], ...over }, key());
const asks = async (who, over) => {
  const r = await askLeave(who, over);
  if (r.status !== 201) throw new Error(`askLeave ${r.status} ${r.body?.code}`);
  return r.body;
};

describe("asking for leave", () => {
  it("a nurse asks for herself: WAITING, her shifts inside the dates listed, the approval summary holds the name and dates only", async () => {
    const nurse = await nurseLogin(ctx);
    const { roster } = await ward([nurse]);
    const reason = REASON();
    const res = await askLeave(nurse, { type: "SICK", reason });
    expect(res.status).toBe(201);
    const { leave, approvalRequest } = res.body;
    expect(leave.status).toBe("WAITING");
    expect(leave.reason).toBe(reason);
    expect(leave.shifts.map((s) => s.date)).toEqual([day(1), day(2)]);
    expect(leave.shifts.every((s) => s.rosterId === roster.id && s.cover === null)).toBe(true);
    expect(leave.uncoveredCount).toBe(2);
    expect(approvalRequest.kind).toBe("hr.leave");
    expect(approvalRequest.title).toBe("Leave");
    expect(approvalRequest.summary).not.toMatch(/sick|private/i);
    expect(approvalRequest.summary).toContain(day(1));
  });

  it("never takes a staff id from the request (strict), and a login with no staff record is refused", async () => {
    const nurse = await nurseLogin(ctx);
    expect((await askLeave(nurse, { staffId: crypto.randomUUID() })).status).toBe(422);
    // a login is never without a staff record (the login needs one); the service still refuses a session that has none
    expect(() => ownStaffId({ staffId: null })).toThrowError(expect.objectContaining({ status: 403, code: "no_staff_record" }));
  });

  it("refuses overlapping leave (409 leave_overlaps), a day-range that ends before it starts, and a start before today for casual leave", async () => {
    const nurse = await nurseLogin(ctx);
    await ward([nurse]);
    const first = await asks(nurse);
    const overlap = await askLeave(nurse, { from: day(2), to: day(4) });
    expect(overlap.status).toBe(409);
    expect(overlap.body.code).toBe("leave_overlaps");
    expect(overlap.body.leaveId).toBe(first.leave.id);
    expect((await askLeave(nurse, { from: day(5), to: day(4) })).status).toBe(422);
    const early = await askLeave(nurse, { from: addDays(today(), -1), to: addDays(today(), 1) });
    expect(early.status).toBe(422);
    expect(early.body.code).toBe("leave_dates_not_allowed");
    expect(early.body.reason).toBe("TOO_EARLY");
    expect((await askLeave(nurse, { from: day(5), to: addDays(day(5), 200) })).status).toBe(422);
  });

  it("offers cover options: free colleagues of the same roster, never the person, nobody on duty at that time", async () => {
    const [nurse, busy] = [await nurseLogin(ctx), await newStaff(ctx)];
    const free = await newStaff(ctx, { name: `AAAA Free ${crypto.randomUUID().slice(0, 6)}` }); // sorts first: a page of options is the first 50 by name
    await ward([nurse, busy], [1]);
    const res = await nurse.browser.post(`${HR}/me/leave/cover-options`, { from: day(1), to: day(3) });
    expect(res.status).toBe(200);
    expect(res.body.staff.id).toBe(nurse.staffId);
    expect(res.body.shifts).toHaveLength(1);
    const ids = res.body.shifts[0].options.map((o) => o.id);
    expect(ids).toContain(free.id);
    expect(ids).not.toContain(busy.id); // on duty at the same time
    expect(ids).not.toContain(nurse.staffId);
    expect(res.body.shifts[0].published).toBe(true);
  });

  it("a named cover must be free now (409 cover_unavailable) and the shift must be the person's own (404 for a guessed id)", async () => {
    const [nurse, other] = [await nurseLogin(ctx), await nurseLogin(ctx)];
    const free = await newStaff(ctx);
    const { roster } = await ward([nurse, other], [1]);
    const mine = entryOf(await rosterOf(w.ns, roster.id), nurse.staffId, day(1), "MORNING").id;
    const theirs = entryOf(await rosterOf(w.ns, roster.id), other.staffId, day(1), "MORNING").id;
    const busy = await askLeave(nurse, { from: day(1), to: day(1), covers: [{ entryId: mine, coverStaffId: other.staffId }] });
    expect(busy.status).toBe(409);
    expect(busy.body.code).toBe("cover_unavailable");
    expect(busy.body.shifts).toEqual([mine]);
    expect((await askLeave(nurse, { from: day(1), to: day(1), covers: [{ entryId: theirs, coverStaffId: free.id }] })).status).toBe(404);
    expect((await askLeave(nurse, { from: day(1), to: day(1), covers: [{ entryId: crypto.randomUUID(), coverStaffId: free.id }] })).status).toBe(404);
    expect((await askLeave(nurse, { from: day(1), to: day(1), covers: [{ entryId: mine, coverStaffId: nurse.staffId }] })).status).toBe(409);
    expect((await askLeave(nurse, { from: day(1), to: day(1), covers: [{ entryId: mine, coverStaffId: free.id }] })).status).toBe(201);
  });

  it("HR records leave for someone without a login; the maker is HR, the decider is chosen as for anyone", async () => {
    const person = await newStaff(ctx); // a nurse with no login
    await ward([person]);
    const res = await hrExec.browser.post(`${HR}/leave`, { staffId: person.id, type: "EARNED", from: day(1), to: day(2), reason: null, covers: [] }, key());
    expect(res.status).toBe(201);
    expect(res.body.leave.requestedByYou).toBe(true);
    expect(res.body.leave.staff.id).toBe(person.id);
    const ok = await decide(w.ns, res.body.approvalRequest.id); // a nurse: the nursing superintendent decides
    expect(ok.status).toBe(200);
    const nobody = await newStaff(ctx);
    const self = await hrExec.browser.post(`${HR}/leave`, { staffId: await staffIdOf(hrExec.user.id), type: "CASUAL", from: day(1), to: day(2), reason: null, covers: [] }, key());
    expect(self.status).toBe(403);
    expect((await w.ns.browser.post(`${HR}/leave`, { staffId: nobody.id, type: "CASUAL", from: day(1), to: day(2), reason: null, covers: [] }, key())).status).toBe(403); // no hr.leave.record
  });
});

/** `other` tries to approve with the payload hash the decider `decider` is shown (the approvals detail is not open to an approver who does not decide, WF-P1): the response. */
async function attempt(other, decider, id) {
  const detail = await decider.browser.get(`/api/v1/approvals/${id}`);
  return other.browser.post(`/api/v1/approvals/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
}

describe("who decides (WF14) and never the person", () => {
  it("a nurse's leave: only the nursing superintendent; not the HR manager, not a head of department", async () => {
    const nurse = await nurseLogin(ctx);
    await ward([nurse]);
    const { approvalRequest } = await asks(nurse);
    const inbox = await w.hod1.browser.get(`${APPROVALS_INBOX}`);
    const row = inbox.body.data?.find((r) => r.id === approvalRequest.id);
    if (row) expect(row.canDecide).toBe(false); // listed to every approver, but the buttons are hidden
    for (const other of [w.hrm, w.hod1, w.hod2]) {
      const res = await attempt(other, w.ns, approvalRequest.id);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("forbidden");
    }
    expect((await decide(w.hod1, approvalRequest.id, "reject")).status).toBe(403);
    expect((await decide(w.ns, approvalRequest.id)).status).toBe(200);
  });

  it("a doctor's leave: only the head of THEIR department (another department's head is refused), then the leave is APPROVED", async () => {
    const doctor = await personLogin(ctx, { departmentId: w.dept1.id });
    const { approvalRequest, leave } = await asks(doctor);
    expect((await attempt(w.hod2, w.hod1, approvalRequest.id)).status).toBe(403);
    expect((await attempt(w.ns, w.hod1, approvalRequest.id)).status).toBe(403);
    expect((await attempt(w.hrm, w.hod1, approvalRequest.id)).status).toBe(403);
    const ok = await decide(w.hod1, approvalRequest.id);
    expect(ok.status).toBe(200);
    const mine = await doctor.browser.get(`${HR}/me/leave`);
    const got = mine.body.leave.find((l) => l.id === leave.id);
    expect(got.status).toBe("APPROVED");
    expect(got.decidedByName).toBeTruthy();
  });

  it("a person with neither a nursing designation nor a department: the HR manager decides; the person who is the HR manager cannot decide their own (403 self_change_forbidden)", async () => {
    const plain = await personLogin(ctx, { designationCode: "MEDICAL_OFFICER", departmentId: null });
    const { approvalRequest } = await asks(plain);
    expect((await attempt(w.ns, w.hrm, approvalRequest.id)).status).toBe(403);
    expect((await decide(w.hrm, approvalRequest.id)).status).toBe(200);
    // HR records leave for an HR manager: the person is the only one of themself, so the other HR manager decides, never they
    const hrmStaff = await staffIdOf(w.hrm.user.id);
    const rec = await hrExec.browser.post(`${HR}/leave`, { staffId: hrmStaff, type: "CASUAL", from: day(3), to: day(4), reason: null, covers: [] }, key());
    expect(rec.status).toBe(201);
    const own = await decide(w.hrm, rec.body.approvalRequest.id);
    expect(own.status).toBe(403);
    expect(own.body.code).toBe("self_change_forbidden");
    expect((await decide(hrm2, rec.body.approvalRequest.id)).status).toBe(200);
  });

  it("the reviewing page: the buttons show only for the decider", async () => {
    const nurse = await nurseLogin(ctx);
    await ward([nurse]);
    const { approvalRequest } = await asks(nurse);
    const forNs = await w.ns.browser.get(`/api/v1/approvals/${approvalRequest.id}`);
    expect(forNs.body.request.canDecide).toBe(true);
    // WF-P1: a head of department who does not decide a nurse's leave cannot open it at all (404), the person and HR still can
    const forHod = await w.hod1.browser.get(`/api/v1/approvals/${approvalRequest.id}`);
    expect(forHod.status).toBe(404);
    expect(forHod.body.request?.detail).toBeUndefined();
    const forHr = await w.hrm.browser.get(`/api/v1/approvals/${approvalRequest.id}`);
    expect(forHr.status).toBe(200);
    expect(forHr.body.request.canDecide).toBe(false);
    expect((await nurse.browser.get(`/api/v1/approvals/${approvalRequest.id}`)).status).toBe(200);
    await decide(nurse, approvalRequest.id, "withdraw");
  });
});

const APPROVALS_INBOX = "/api/v1/approvals/inbox";

describe("approving applies the leave to the rosters in the same transaction", () => {
  it("the shifts inside the dates go ON_LEAVE, each named cover gets a COVER entry, and a shift without a cover shows as a shortfall after publishing", async () => {
    const nurse = await nurseLogin(ctx);
    const cover = await newStaff(ctx);
    const { unit, roster } = await ward([nurse], [1, 2]);
    await w.ns.browser.post(`${HR}/staffing-norms`, { unitId: unit.id, shift: "MORNING", patientsPerStaff: null, minimumStaff: 1, validFrom: addDays(today(), -1) }, key());
    const before = await rosterOf(w.ns, roster.id);
    const e1 = entryOf(before, nurse.staffId, day(1), "MORNING").id;
    const { approvalRequest, leave } = await asks(nurse, { covers: [{ entryId: e1, coverStaffId: cover.id }] });
    expect(leave.shifts.find((s) => s.entryId === e1).cover.id).toBe(cover.id);
    expect(leave.uncoveredCount).toBe(1);
    const ok = await decide(w.ns, approvalRequest.id);
    expect(ok.status).toBe(200);
    const after = await rosterOf(w.ns, roster.id);
    expect(entryOf(after, nurse.staffId, day(1), "MORNING")).toMatchObject({ status: "ON_LEAVE", leaveId: leave.id });
    expect(entryOf(after, nurse.staffId, day(2), "MORNING")).toMatchObject({ status: "ON_LEAVE" });
    expect(entryOf(after, cover.id, day(1), "MORNING")).toMatchObject({ status: "ON_DUTY", source: "COVER", leaveId: leave.id });
    expect(entryOf(after, cover.id, day(2), "MORNING")).toBeUndefined();
    const short = after.shortfalls.filter((s) => s.date === day(2) && s.shift === "MORNING");
    expect(short).toHaveLength(1);
    expect(short[0].afterPublishing).toBe(true);
    expect(after.shortfalls.some((s) => s.date === day(1) && s.shift === "MORNING")).toBe(false); // covered
    // the nurse is on leave for the days: she cannot be rostered there (an amendment adding her back is refused)
    const add = await w.ns.browser.post(`${HR}/rosters/${roster.id}/amend`, { version: after.version, reason: "Put her back on", add: [{ staffId: nurse.staffId, date: day(1), shift: "EVENING" }], remove: [], acknowledgements: [] }, key());
    expect(add.status).toBe(409);
    expect(add.body.code).toBe("not_rosterable");
    expect(add.body.entries[0].reason).toBe("ON_LEAVE");
  });

  it("a cover approved for two leaves racing: exactly one wins, the other stays PENDING marked 'cover_unavailable'", async () => {
    const [n1, n2] = [await nurseLogin(ctx), await nurseLogin(ctx)];
    const cover = await newStaff(ctx);
    const { roster } = await ward([n1, n2], [1]);
    const r = await rosterOf(w.ns, roster.id);
    const [e1, e2] = [entryOf(r, n1.staffId, day(1), "MORNING").id, entryOf(r, n2.staffId, day(1), "MORNING").id];
    const a = await asks(n1, { from: day(1), to: day(1), covers: [{ entryId: e1, coverStaffId: cover.id }] });
    const b = await asks(n2, { from: day(1), to: day(1), covers: [{ entryId: e2, coverStaffId: cover.id }] }); // both free at the time they were asked
    const [ra, rb] = await Promise.all([decide(w.ns, a.approvalRequest.id), decide(w.ns, b.approvalRequest.id)]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const loser = ra.status === 409 ? a : b;
    expect((ra.status === 409 ? ra : rb).body.code).toBe("cover_unavailable");
    const state = await w.ns.browser.get(`/api/v1/approvals/${loser.approvalRequest.id}`);
    expect(state.body.request.status).toBe("PENDING");
    expect(state.body.request.blockedBy).toBe("cover_unavailable");
    expect(state.body.request.detail.cannotApprove).toBe("cover_unavailable");
    const after = await rosterOf(w.ns, roster.id);
    expect(after.entries.filter((e) => e.staff.id === cover.id && e.status === "ON_DUTY")).toHaveLength(1);
    // the loser's person is still on duty (the refused approval rolled back with its decision)
    const loserNurse = loser === a ? n1 : n2;
    expect(entryOf(after, loserNurse.staffId, day(1), "MORNING").status).toBe("ON_DUTY");
    expect((await decide(loserNurse, loser.approvalRequest.id, "withdraw")).status).toBe(200);
  });

  it("a leave approved after its cover was rostered elsewhere is refused (409 cover_unavailable); rejecting it leaves nothing changed", async () => {
    const nurse = await nurseLogin(ctx);
    const cover = await newStaff(ctx);
    const { roster } = await ward([nurse], [1]);
    const e1 = entryOf(await rosterOf(w.ns, roster.id), nurse.staffId, day(1), "MORNING").id;
    const { approvalRequest, leave } = await asks(nurse, { from: day(1), to: day(1), covers: [{ entryId: e1, coverStaffId: cover.id }] });
    await ward([cover], [1]); // the cover is now on another ward's roster at the same time
    const res = await decide(w.ns, approvalRequest.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("cover_unavailable");
    expect(res.body.shifts).toEqual([e1]);
    expect((await nurse.browser.get(`${HR}/me/leave`)).body.leave.find((l) => l.id === leave.id).status).toBe("WAITING");
    expect((await decide(w.ns, approvalRequest.id, "reject")).status).toBe(200);
    expect((await nurse.browser.get(`${HR}/me/leave`)).body.leave.find((l) => l.id === leave.id).status).toBe("REJECTED");
    expect(entryOf(await rosterOf(w.ns, roster.id), nurse.staffId, day(1), "MORNING").status).toBe("ON_DUTY");
  });

  it("a named cover whose shift has been taken off the roster is dropped; the approval goes through", async () => {
    const nurse = await nurseLogin(ctx);
    const cover = await newStaff(ctx);
    const { roster } = await ward([nurse], [1]);
    const r = await rosterOf(w.ns, roster.id);
    const e1 = entryOf(r, nurse.staffId, day(1), "MORNING").id;
    const { approvalRequest } = await asks(nurse, { from: day(1), to: day(1), covers: [{ entryId: e1, coverStaffId: cover.id }] });
    const amend = await w.ns.browser.post(`${HR}/rosters/${roster.id}/amend`, { version: r.version, reason: "Not needed that day", add: [], remove: [e1], acknowledgements: [] }, key());
    expect(amend.status).toBe(200);
    expect((await decide(w.ns, approvalRequest.id)).status).toBe(200);
    const after = await rosterOf(w.ns, roster.id);
    expect(after.entries.some((e) => e.staff.id === cover.id)).toBe(false);
  });

  it("a shift on a DRAFT roster inside the leave goes on leave too, and the cover is added to the draft", async () => {
    const nurse = await nurseLogin(ctx);
    const cover = await newStaff(ctx);
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const draft = await makeRoster(w.ns, { unitId: unit.id }, monday(2));
    const filled = await addShifts(w.ns, draft, [{ staffId: nurse.staffId, date: addDays(monday(2), 1), shift: "NIGHT" }]);
    const e = filled.entries[0].id;
    const { approvalRequest } = await asks(nurse, { from: addDays(monday(2), 1), to: addDays(monday(2), 1), covers: [{ entryId: e, coverStaffId: cover.id }] });
    expect((await decide(w.ns, approvalRequest.id)).status).toBe(200);
    const after = await rosterOf(w.ns, draft.id);
    expect(after.status).toBe("DRAFT");
    expect(after.entries.find((x) => x.staff.id === nurse.staffId).status).toBe("ON_LEAVE");
    expect(after.entries.find((x) => x.staff.id === cover.id)).toMatchObject({ source: "COVER", status: "ON_DUTY", shift: "NIGHT" });
  });
});

describe("withdraw and cancel", () => {
  it("the person withdraws a waiting leave through the engine: WITHDRAWN, nobody else may; a rejected or withdrawn leave cannot be cancelled", async () => {
    const nurse = await nurseLogin(ctx);
    await ward([nurse]);
    const { approvalRequest, leave } = await asks(nurse);
    expect((await decide(w.ns, approvalRequest.id, "withdraw")).status).toBe(403); // only the maker
    expect((await decide(nurse, approvalRequest.id, "withdraw")).status).toBe(200);
    expect((await nurse.browser.get(`${HR}/me/leave`)).body.leave.find((l) => l.id === leave.id).status).toBe("WITHDRAWN");
    const cancel = await hrm2.browser.post(`${HR}/leave/${leave.id}/cancel`, { reason: "Changed their mind" });
    expect(cancel.status).toBe(409);
    expect(cancel.body.code).toBe("leave_not_cancellable");
    // the dates are free again
    expect((await askLeave(nurse)).status).toBe(201);
  });

  it("HR cancels an approved leave before its first day with a reason: CANCELLED, the shifts are NOT restored; the person cannot cancel their own, and a leave that has begun cannot be cancelled", async () => {
    const nurse = await nurseLogin(ctx);
    const { roster } = await ward([nurse]);
    const { approvalRequest, leave } = await asks(nurse);
    expect((await decide(w.ns, approvalRequest.id)).status).toBe(200);
    expect((await nurse.browser.post(`${HR}/leave/${leave.id}/cancel`, { reason: "I changed my mind" })).status).toBe(403);
    const res = await hrm2.browser.post(`${HR}/leave/${leave.id}/cancel`, { reason: "Needed on the ward" });
    expect(res.status).toBe(200);
    expect(res.body.leave.status).toBe("CANCELLED");
    expect(res.body.leave.cancelReason).toBe("Needed on the ward");
    expect(entryOf(await rosterOf(w.ns, roster.id), nurse.staffId, day(1), "MORNING").status).toBe("ON_LEAVE"); // WF11
    expect((await hrm2.browser.post(`${HR}/leave/${leave.id}/cancel`, { reason: "Again please" })).body.code).toBe("leave_not_cancellable");
  });
});

describe("the reason of a leave is seen only by the person, HR and the decider (WF16)", () => {
  it("is absent for everyone else, on lists, rosters, the card and attendance", async () => {
    const [nurse, colleague] = [await nurseLogin(ctx), await nurseLogin(ctx)];
    const { unit, roster } = await ward([nurse, colleague]);
    const reason = REASON();
    const { leave, approvalRequest } = await asks(nurse, { reason });
    const seen = (res) => JSON.stringify(res.body).includes(reason);
    // those who may see it
    expect((await nurse.browser.get(`${HR}/leave/${leave.id}`)).body.leave.reason).toBe(reason);
    expect((await hrExec.browser.get(`${HR}/leave/${leave.id}`)).body.leave.reason).toBe(reason);
    expect((await w.ns.browser.get(`${HR}/leave/${leave.id}`)).body.leave.reason).toBe(reason); // the decider
    // the Review: the decider sees it; another approver (an head of department) sees the leave but not the reason
    expect(seen(await w.ns.browser.get(`/api/v1/approvals/${approvalRequest.id}`))).toBe(true);
    expect(seen(await w.hod1.browser.get(`/api/v1/approvals/${approvalRequest.id}`))).toBe(false);
    expect(seen(await w.hod1.browser.get(APPROVALS_INBOX))).toBe(false);
    // everyone else: 404 or absent
    expect((await colleague.browser.get(`${HR}/leave/${leave.id}`)).status).toBe(404);
    expect((await w.hod1.browser.get(`${HR}/leave/${leave.id}`)).status).toBe(404);
    expect((await w.ms.browser.get(`${HR}/leave/${leave.id}`)).status).toBe(404);
    expect(seen(await colleague.browser.get(`${HR}/me/leave`))).toBe(false);
    expect(seen(await w.hod1.browser.post(`${HR}/leave/search`, {}))).toBe(false);
    // approved: it is on the roster, the card and attendance, but without the reason
    expect((await decide(w.ns, approvalRequest.id)).status).toBe(200);
    expect(seen(await w.ns.browser.get(`${HR}/rosters/${roster.id}`))).toBe(false);
    expect(seen(await w.hrm.browser.get(`${HR}/rosters/${roster.id}`))).toBe(false);
    expect(seen(await colleague.browser.get(`${HR}/rosters/${roster.id}`))).toBe(false);
    expect(seen(await w.ns.browser.get(`${HR}/units/${unit.id}/shift-staff`))).toBe(false);
    expect(seen(await w.hrm.browser.post(`${HR}/attendance/search`, { unitId: unit.id, from: day(0), to: day(6), filter: "ALL" }))).toBe(false);
    expect(seen(await w.hrm.browser.post(`${HR}/leave/search`, { staffId: nurse.staffId }))).toBe(true); // HR
    expect(seen(await w.ns.browser.post(`${HR}/leave/search`, { staffId: nurse.staffId }))).toBe(true); // the decider
    expect(seen(await w.hod1.browser.post(`${HR}/leave/search`, { staffId: nurse.staffId }))).toBe(false);
    // the audit log and the reports hold no reason (checked in the database test); the log of the request holds none either
  });

  it("the leave search shows each reader only the people they decide for, keep or read as HR", async () => {
    const nurse = await nurseLogin(ctx);
    const doctor = await personLogin(ctx, { departmentId: w.dept1.id });
    await ward([nurse]);
    const ln = (await asks(nurse)).leave.id;
    const ld = (await asks(doctor)).leave.id;
    const idsOf = async (who, body = {}) => {
      const out = [];
      let cursor;
      do {
        const res = await who.browser.post(`${HR}/leave/search`, { ...body, ...(cursor ? { cursor } : {}) });
        expect(res.status).toBe(200);
        out.push(...res.body.leave.map((l) => l.id));
        cursor = res.body.nextCursor ?? undefined;
      } while (cursor);
      return out;
    };
    const ns = await idsOf(w.ns, { status: "WAITING" });
    expect(ns).toContain(ln);
    expect(ns).not.toContain(ld);
    const hod1 = await idsOf(w.hod1, { status: "WAITING" });
    expect(hod1).toContain(ld);
    expect(hod1).not.toContain(ln);
    const hr = await idsOf(w.hrm, { status: "WAITING" });
    expect(hr).toEqual(expect.arrayContaining([ln, ld]));
    expect((await nurse.browser.post(`${HR}/leave/search`, {})).status).toBe(403);
    expect((await w.hod2.browser.post(`${HR}/leave/search`, {})).body.leave.some((l) => l.id === ld)).toBe(false);
  });
});

describe("guessed ids", () => {
  it("an unknown or somebody else's leave or swap is a 404; cancelling an unknown leave is 404", async () => {
    const nurse = await nurseLogin(ctx);
    const random = crypto.randomUUID();
    expect((await nurse.browser.get(`${HR}/leave/${random}`)).status).toBe(404);
    expect((await hrm2.browser.get(`${HR}/leave/${random}`)).status).toBe(404);
    expect((await hrm2.browser.post(`${HR}/leave/${random}/cancel`, { reason: "No such leave" })).status).toBe(404);
    expect((await nurse.browser.post(`${HR}/swaps/${random}/agree`, {})).status).toBe(404);
    expect((await nurse.browser.post(`${HR}/swaps/${random}/decline`, {})).status).toBe(404);
    expect((await nurse.browser.post(`${HR}/swaps/${random}/withdraw`, {})).status).toBe(404);
    expect((await nurse.browser.get(`${HR}/leave/not-a-uuid`)).status).toBe(422);
  });
});
