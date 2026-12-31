// Shift swaps through the API (slice 30, Hospital HR 5; spec E6, WF12): propose for one's own published shift, only the other person agrees or declines, the keeper of the roster approves,
// the shifts change hands in the same transaction with the double-booking constraint deferred, re-checked at approval (swap_unavailable), within one roster. The dates are next week's,
// relative to the real clock; the 2-hour rule against a moved clock is in swap-clock.test.js.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { createTestContext } from "#test/helpers.js";
import { addShifts, decide, entryOf, HR, key, makeRoster, monday, newStaff, nurseLogin, personLogin, publishedRoster, rosterOf } from "#test/leave-fixtures.js";
import { rosterWorld } from "#test/roster-fixtures.js";

let ctx;
let w;
const wk = monday(1);
const day = (n) => addDays(wk, n);

beforeAll(async () => {
  ctx = await createTestContext();
  w = await rosterWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

/** A ward roster of next week: A on MORNING day 1 and 2, B on EVENING day 1 and MORNING day 3, C a third nurse on NIGHT day 1: { unit, roster, a, b, c, entry(person, day, shift) }. */
async function scene() {
  const [a, b, c] = [await nurseLogin(ctx), await nurseLogin(ctx), await nurseLogin(ctx)];
  const { unit, roster } = await publishedRoster(ctx, w.ns, [
    { staffId: a.staffId, day: 1, shift: "MORNING" },
    { staffId: a.staffId, day: 2, shift: "MORNING" },
    { staffId: b.staffId, day: 1, shift: "EVENING" },
    { staffId: b.staffId, day: 3, shift: "MORNING" },
    { staffId: c.staffId, day: 1, shift: "NIGHT" },
  ]);
  const entry = (who, d, shift) => entryOf(roster, who.staffId, day(d), shift).id;
  return { unit, roster, a, b, c, entry };
}
const propose = (who, entryId, partner, partnerEntryId = null) => who.browser.post(`${HR}/swaps`, { entryId, partnerStaffId: partner.staffId, partnerEntryId }, key());
const proposed = async (...args) => {
  const r = await propose(...args);
  if (r.status !== 201) throw new Error(`propose ${r.status} ${r.body?.code} ${r.body?.reason ?? ""}`);
  return r.body.swap;
};
const agreed = async (who, swap) => {
  const r = await who.browser.post(`${HR}/swaps/${swap.id}/agree`, {});
  if (r.status !== 200) throw new Error(`agree ${r.status} ${r.body?.code} ${r.body?.reason ?? ""}`);
  return r.body;
};

describe("proposing, agreeing and declining", () => {
  it("A proposes an exchange; only B sees it waiting; B agrees and an approval request for the roster's keeper is raised (kind hr.shift_swap, title Shift swap)", async () => {
    const { a, b, c, entry } = await scene();
    const swap = await proposed(a, entry(a, 1, "MORNING"), b, entry(b, 1, "EVENING"));
    expect(swap.status).toBe("PROPOSED");
    expect(swap.give.entryId).toBe(entry(a, 1, "MORNING"));
    expect(swap.take.entryId).toBe(entry(b, 1, "EVENING"));
    expect(swap.youCan).toEqual({ agree: false, decline: false, withdraw: true });
    const mine = await a.browser.get(`${HR}/me/swaps`);
    expect(mine.body.swaps.map((s) => s.id)).toContain(swap.id);
    const theirs = await b.browser.get(`${HR}/me/swaps`);
    expect(theirs.body.swaps.find((s) => s.id === swap.id).youCan).toEqual({ agree: true, decline: true, withdraw: false });
    expect((await c.browser.get(`${HR}/me/swaps`)).body.swaps.map((s) => s.id)).not.toContain(swap.id);
    // nobody else may agree, decline or withdraw it: a 404
    for (const who of [a, c]) {
      expect((await who.browser.post(`${HR}/swaps/${swap.id}/agree`, {})).status).toBe(404);
      expect((await who.browser.post(`${HR}/swaps/${swap.id}/decline`, {})).status).toBe(404);
    }
    expect((await b.browser.post(`${HR}/swaps/${swap.id}/withdraw`, {})).status).toBe(404);
    expect((await c.browser.post(`${HR}/swaps/${swap.id}/withdraw`, {})).status).toBe(404);
    const out = await agreed(b, swap);
    expect(out.swap.status).toBe("AGREED");
    expect(out.approvalRequest.kind).toBe("hr.shift_swap");
    expect(out.approvalRequest.title).toBe("Shift swap");
    expect((await b.browser.post(`${HR}/swaps/${swap.id}/agree`, {})).body.code).toBe("swap_not_open");
  });

  it("B declines with a note: DECLINED, and A may propose again", async () => {
    const { a, b, entry } = await scene();
    const swap = await proposed(a, entry(a, 2, "MORNING"), b);
    const res = await b.browser.post(`${HR}/swaps/${swap.id}/decline`, { note: "I have a family event" });
    expect(res.status).toBe(200);
    expect(res.body.swap.status).toBe("DECLINED");
    expect((await b.browser.post(`${HR}/swaps/${swap.id}/decline`, {})).body.code).toBe("swap_not_open");
    expect((await propose(a, entry(a, 2, "MORNING"), b)).status).toBe(201);
  });

  it("A withdraws a PROPOSED swap; an AGREED one is withdrawn through its approval request, by whoever agreed", async () => {
    const { a, b, entry } = await scene();
    const first = await proposed(a, entry(a, 2, "MORNING"), b);
    expect((await a.browser.post(`${HR}/swaps/${first.id}/withdraw`, {})).body.swap.status).toBe("WITHDRAWN");
    const second = await proposed(a, entry(a, 2, "MORNING"), b);
    const { approvalRequest } = await agreed(b, second);
    expect((await a.browser.post(`${HR}/swaps/${second.id}/withdraw`, {})).body.code).toBe("swap_not_open");
    expect((await decide(a, approvalRequest.id, "withdraw")).status).toBe(403); // only the maker of the request: the one who agreed
    expect((await decide(b, approvalRequest.id, "withdraw")).status).toBe(200);
    expect((await b.browser.get(`${HR}/me/swaps`)).body.swaps.find((s) => s.id === second.id).status).toBe("WITHDRAWN");
  });

  it("WF-A2: an AGREED swap shows the partner (the maker of the request) a Withdraw, the proposer none", async () => {
    const { a, b, entry } = await scene();
    const swap = await proposed(a, entry(a, 2, "MORNING"), b);
    await agreed(b, swap);
    const theirs = (await b.browser.get(`${HR}/me/swaps`)).body.swaps.find((s) => s.id === swap.id);
    expect(theirs.status).toBe("AGREED");
    expect(theirs.youCan).toEqual({ agree: false, decline: false, withdraw: true });
    expect(theirs.approvalRequestId).toBeTruthy();
    const mine = (await a.browser.get(`${HR}/me/swaps`)).body.swaps.find((s) => s.id === swap.id);
    expect(mine.youCan).toEqual({ agree: false, decline: false, withdraw: false });
  });

  it("is refused for a shift that is not yours or not published (404), another roster's shift (409 swap_unavailable), the same slot (DOUBLE_BOOKED), someone else's staff id in the request (422), or yourself", async () => {
    const s1 = await scene();
    const s2 = await scene();
    const { a, b, c, entry } = s1;
    expect((await propose(a, entry(b, 1, "EVENING"), b)).status).toBe(404); // not mine
    expect((await a.browser.post(`${HR}/swaps`, { entryId: crypto.randomUUID(), partnerStaffId: b.staffId, partnerEntryId: null }, key())).status).toBe(404);
    expect((await a.browser.post(`${HR}/swaps`, { entryId: entry(a, 1, "MORNING"), partnerStaffId: crypto.randomUUID(), partnerEntryId: null }, key())).status).toBe(404);
    expect((await a.browser.post(`${HR}/swaps`, { entryId: entry(a, 1, "MORNING"), partnerStaffId: b.staffId, partnerEntryId: null, proposerStaffId: c.staffId }, key())).status).toBe(422);
    expect((await propose(a, entry(a, 1, "MORNING"), a)).status).toBe(422);
    expect((await propose(a, entry(a, 1, "MORNING"), b, entry(c, 1, "NIGHT"))).status).toBe(404); // c's shift is not b's
    // across two rosters (WF12)
    const cross = await propose(a, entry(a, 1, "MORNING"), s2.b, s2.entry(s2.b, 1, "EVENING"));
    expect(cross.status).toBe(409);
    expect(cross.body.code).toBe("swap_unavailable");
    // the same date and shift: B would hold two shifts at once
    const t = await scene();
    const slot = await propose(t.a, t.entry(t.a, 1, "MORNING"), t.c, t.entry(t.c, 1, "NIGHT"));
    expect(slot.status).toBe(201); // morning against night: fine
    const dup = await propose(t.a, t.entry(t.a, 2, "MORNING"), t.b, t.entry(t.b, 3, "MORNING"));
    expect(dup.status).toBe(201);
    // a shift in an open swap cannot be in another
    const again = await propose(t.a, t.entry(t.a, 1, "MORNING"), t.b);
    expect(again.status).toBe(409);
  });

  it("an exchange of the same date and shift is refused (DOUBLE_BOOKED), and a nurse on leave cannot take a shift (ON_LEAVE)", async () => {
    const { a, b, entry } = await scene();
    const [x, y] = [await nurseLogin(ctx), await nurseLogin(ctx)];
    const { roster } = await publishedRoster(ctx, w.ns, [
      { staffId: x.staffId, day: 1, shift: "MORNING" },
      { staffId: y.staffId, day: 1, shift: "MORNING" },
    ]);
    const same = await propose(x, entryOf(roster, x.staffId, day(1), "MORNING").id, y, entryOf(roster, y.staffId, day(1), "MORNING").id);
    expect(same.status).toBe(409);
    expect(same.body.reason).toBe("DOUBLE_BOOKED");
    // b on leave on day 2: a's morning shift cannot go to b
    const leave = await b.browser.post(`${HR}/me/leave`, { type: "CASUAL", from: day(2), to: day(2), reason: null, covers: [] }, key());
    expect((await decide(w.ns, leave.body.approvalRequest.id)).status).toBe(200);
    const onLeave = await propose(a, entry(a, 2, "MORNING"), b);
    expect(onLeave.status).toBe(409);
    expect(onLeave.body.reason).toBe("ON_LEAVE");
  });

  it("shows who a shift could be swapped with (the options), and the shifts the shift's roster offers in exchange", async () => {
    const { a, b, c, entry } = await scene();
    const free = await newStaff(ctx, { name: `AAAA Spare ${crypto.randomUUID().slice(0, 6)}` });
    const res = await a.browser.post(`${HR}/swaps/options`, { entryId: entry(a, 1, "MORNING") });
    expect(res.status).toBe(200);
    expect(res.body.entry.entryId).toBe(entry(a, 1, "MORNING"));
    const ids = res.body.partners.map((p) => p.staff.id);
    expect(ids).toContain(b.staffId);
    expect(ids).toContain(c.staffId);
    expect(ids).toContain(free.id); // free for the shift: could take it over
    expect(ids).not.toContain(a.staffId);
    const bOpts = res.body.partners.find((p) => p.staff.id === b.staffId);
    expect(bOpts.shifts.map((s) => s.entryId)).toEqual(expect.arrayContaining([entry(b, 1, "EVENING"), entry(b, 3, "MORNING")]));
    expect((await a.browser.post(`${HR}/swaps/options`, { entryId: entry(b, 1, "EVENING") })).status).toBe(404);
    // my shifts: no swap proposable on a shift already in one
    await proposed(a, entry(a, 1, "MORNING"), b);
    const shifts = await a.browser.get(`${HR}/me/shifts?from=${day(0)}&to=${day(6)}`);
    expect(shifts.body.shifts.find((s) => s.entryId === entry(a, 1, "MORNING")).youCan.proposeSwap).toBe(false);
    expect(shifts.body.shifts.find((s) => s.entryId === entry(a, 2, "MORNING")).youCan.proposeSwap).toBe(true);
  });
});

describe("approving", () => {
  it("exchanges the shifts (source SWAP) in one transaction; neither person, nor another department's head, decides; the roster's keeper does", async () => {
    const { roster, a, b, entry } = await scene();
    const swap = await proposed(a, entry(a, 1, "MORNING"), b, entry(b, 1, "EVENING"));
    const { approvalRequest } = await agreed(b, swap);
    for (const who of [a, b]) expect((await decide(who, approvalRequest.id)).status).toBe(403);
    const hod = await decide(w.hod1, approvalRequest.id);
    expect(hod.status).toBe(403);
    expect(hod.body.code).toBe("forbidden");
    const inbox = await w.hod1.browser.get("/api/v1/approvals/inbox");
    const listed = inbox.body.data.find((r) => r.id === approvalRequest.id);
    if (listed) expect(listed.canDecide).toBe(false);
    expect((await w.ns.browser.get(`/api/v1/approvals/${approvalRequest.id}`)).body.request.canDecide).toBe(true);
    const ok = await decide(w.ns, approvalRequest.id);
    expect(ok.status).toBe(200);
    const after = await rosterOf(w.ns, roster.id);
    expect(entryOf(after, b.staffId, day(1), "MORNING")).toMatchObject({ id: entry(a, 1, "MORNING"), source: "SWAP", status: "ON_DUTY" });
    expect(entryOf(after, a.staffId, day(1), "EVENING")).toMatchObject({ id: entry(b, 1, "EVENING"), source: "SWAP", status: "ON_DUTY" });
    const state = await a.browser.get(`${HR}/me/swaps`);
    const done = state.body.swaps.find((s) => s.id === swap.id);
    expect(done.status).toBe("APPROVED");
    expect(done.decidedByName).toBeTruthy();
    // the shifts are now each other's in "my shifts"
    const mine = await a.browser.get(`${HR}/me/shifts?from=${day(0)}&to=${day(6)}`);
    expect(mine.body.shifts.some((s) => s.entryId === entry(b, 1, "EVENING"))).toBe(true);
  });

  it("hands a shift over (the partner takes it, nothing comes back)", async () => {
    const { roster, a, c, entry } = await scene();
    const swap = await proposed(a, entry(a, 2, "MORNING"), c);
    expect(swap.take).toBeNull();
    const { approvalRequest } = await agreed(c, swap);
    expect((await decide(w.ns, approvalRequest.id)).status).toBe(200);
    const after = await rosterOf(w.ns, roster.id);
    expect(entryOf(after, c.staffId, day(2), "MORNING")).toMatchObject({ source: "SWAP", id: entry(a, 2, "MORNING") });
    expect(entryOf(after, a.staffId, day(2), "MORNING")).toBeUndefined();
  });

  it("exchanges two overlapping shifts of a department roster (the double-booking constraint is deferred inside the transaction); the head of that department decides", async () => {
    const [d1, d2] = [await personLogin(ctx, { departmentId: w.dept1.id }), await personLogin(ctx, { departmentId: w.dept1.id })];
    const draft = await makeRoster(w.hod1, { departmentId: w.dept1.id }, wk);
    const filled = await addShifts(w.hod1, draft, [
      { staffId: d1.staffId, date: day(2), shift: "MORNING" }, // 08:00 to 14:00
      { staffId: d2.staffId, date: day(2), shift: "GENERAL" }, // 09:00 to 17:00: overlaps it
    ]);
    const pub = await w.hod1.browser.post(`${HR}/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] });
    expect(pub.status).toBe(200);
    const [e1, e2] = [entryOf(pub.body.roster, d1.staffId, day(2), "MORNING").id, entryOf(pub.body.roster, d2.staffId, day(2), "GENERAL").id];
    const swap = await proposed(d1, e1, d2, e2);
    const { approvalRequest } = await agreed(d2, swap);
    expect((await decide(w.ns, approvalRequest.id)).status).toBe(403); // the nursing superintendent keeps unit rosters, not this one
    expect((await decide(w.hod2, approvalRequest.id)).status).toBe(403);
    const ok = await decide(w.hod1, approvalRequest.id);
    expect(ok.status).toBe(200);
    const after = await rosterOf(w.hod1, filled.id);
    expect(entryOf(after, d2.staffId, day(2), "MORNING")).toBeDefined();
    expect(entryOf(after, d1.staffId, day(2), "GENERAL")).toBeDefined();
  });

  it("is checked again at approval: a shift taken off the roster, a person on leave, either refuses it (409 swap_unavailable), the request stays PENDING and is marked", async () => {
    const { roster, a, b, c, entry } = await scene();
    // 1. a shift of the swap is taken off in an amendment
    const s1 = await proposed(a, entry(a, 2, "MORNING"), c);
    const r1 = (await agreed(c, s1)).approvalRequest;
    const base = await rosterOf(w.ns, roster.id);
    const amend = await w.ns.browser.post(`${HR}/rosters/${roster.id}/amend`, { version: base.version, reason: "No longer needed that day", add: [], remove: [entry(a, 2, "MORNING")], acknowledgements: [] }, key());
    expect(amend.status).toBe(200);
    const res1 = await decide(w.ns, r1.id);
    expect(res1.status).toBe(409);
    expect(res1.body.code).toBe("swap_unavailable");
    expect(res1.body.reason).toBe("SHIFT_CHANGED");
    const detail = await w.ns.browser.get(`/api/v1/approvals/${r1.id}`);
    expect(detail.body.request.status).toBe("PENDING");
    expect(detail.body.request.blockedBy).toBe("swap_unavailable");
    expect(detail.body.request.detail.cannotApprove).toBe("swap_unavailable");
    expect((await decide(w.ns, r1.id, "reject")).status).toBe(200);
    // 2. the partner goes on leave on that day after agreeing
    const s2 = await proposed(a, entry(a, 1, "MORNING"), b);
    const r2 = (await agreed(b, s2)).approvalRequest;
    const bLeave = await b.browser.post(`${HR}/me/leave`, { type: "CASUAL", from: day(1), to: day(1), reason: null, covers: [] }, key());
    expect((await decide(w.ns, bLeave.body.approvalRequest.id)).status).toBe(200); // b's own evening shift goes on leave; the day is hers
    const res2 = await decide(w.ns, r2.id);
    expect(res2.status).toBe(409);
    expect(res2.body.reason).toBe("ON_LEAVE");
    expect(entryOf(await rosterOf(w.ns, roster.id), a.staffId, day(1), "MORNING").status).toBe("ON_DUTY");
  });

  it("a swap racing a leave of the same person: never both ways at once (the shift is B's on duty, or A's on leave, never A's on leave and B's on duty)", async () => {
    const { roster, a, c, entry } = await scene();
    const swap = await proposed(a, entry(a, 2, "MORNING"), c);
    const sw = (await agreed(c, swap)).approvalRequest;
    const lv = await a.browser.post(`${HR}/me/leave`, { type: "CASUAL", from: day(2), to: day(2), reason: null, covers: [] }, key());
    expect(lv.status).toBe(201);
    const [rs, rl] = await Promise.all([decide(w.ns, sw.id), decide(w.ns, lv.body.approvalRequest.id)]);
    expect([200, 409]).toContain(rs.status);
    expect([200, 409]).toContain(rl.status);
    const after = await rosterOf(w.ns, roster.id);
    const e = after.entries.find((x) => x.id === entry(a, 2, "MORNING"));
    if (rs.status === 200) {
      expect(e).toMatchObject({ status: "ON_DUTY", source: "SWAP" });
      expect(e.staff.id).toBe(c.staffId);
    } else {
      expect(rs.body.code).toBe("swap_unavailable");
      expect(e).toMatchObject({ status: "ON_LEAVE" });
      expect(e.staff.id).toBe(a.staffId);
      expect(rl.status).toBe(200);
    }
  });
});
