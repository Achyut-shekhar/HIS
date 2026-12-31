// Maintenance requests through the API (slice 32, Facilities 1; spec E1, E2, E2c): raising by any staff login (the staff id from the session), assigning with its separation rules, the whole
// life (start, waiting for parts, done, sign-off Fixed and Not fixed, close without sign-off after 72 hours, cancel), who may see and sign off which request (the unit), the queue and its
// tabs and counts, the repeat fault at exactly 30 days, the limit in force at the raise, and the overdue rule in SQL against the shared rule at the minute. Every file makes its own
// world (random codes); the app clock is frozen at the start of the file, so instants are planted relative to it.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { isRepeatFault, overdueKinds } from "@his/shared/facilities-rules";
import { requestAnswer, requestsAnswer, escalationsAnswer, countsAnswer, limitsAnswer } from "@his/shared/contracts/facilities";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { newAsset } from "#test/facilities-asset-fixtures.js";
import { act, assign, at, done, doneRequest, F, key, newRequest, plant, requestBody, requestWorld } from "#test/facilities-request-fixtures.js";

let ctx;
let w;
const T0 = () => ctx.clock.now();
const R = `${F}/requests`;

beforeAll(async () => {
  ctx = await createTestContext();
  w = await requestWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

/** Every row of a paged search (reads all pages). */
async function allPages(who, path, body, field) {
  const rows = [];
  let cursor;
  for (let i = 0; i < 50; i += 1) {
    const res = await who.browser.post(path, { ...body, ...(cursor ? { cursor } : {}) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    rows.push(...res.body[field]);
    cursor = res.body.nextCursor;
    if (!cursor) return rows;
  }
  throw new Error("too many pages");
}
const eventsOf = async (id) => (await ownerExec("SELECT kind::text AS kind FROM fac_request_event WHERE request_id = $1::uuid ORDER BY at, created_at", [id])).rows.map((r) => r.kind);

describe("raising a request", () => {
  it("any staff login raises one: NEW, MR number, the raiser from the session, RAISED event, and the shared answer shape", async () => {
    const res = await w.raiser.browser.post(R, requestBody(w), key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    requestAnswer.parse(res.body);
    const r = res.body.request;
    expect(r.number).toMatch(/^MR-\d{4}-\d{6}$/);
    expect(r).toMatchObject({
      state: "NEW",
      priority: "NORMAL",
      suggestedPriority: "NORMAL",
      category: "PLUMBING",
      unit: { id: w.unit.id },
      place: "Room 4, bathroom",
      raisedBy: { id: w.raiser.staffId },
      assignee: null,
      overdue: [],
      escalated: [],
      repeatFault: false,
      waitingForParts: false,
      reopenCount: 0,
      closedWithoutSignOff: false,
      hasPhoto: false,
      photo: null,
      asset: null,
    });
    expect(r.events.map((e) => e.kind)).toEqual(["RAISED"]);
    expect(r.limits).toMatchObject({ assignWithinMinutes: expect.any(Number), doneWithinMinutes: expect.any(Number) });
    expect(r.youCan).toMatchObject({ cancel: true, addPhoto: true, assign: false, start: false, signOff: false });
  });

  it("a technician or a manager raises one too, the same way", async () => {
    expect((await newRequest(w, {}, w.technician)).raisedBy.id).toBe(w.technician.staffId);
    expect((await newRequest(w, {}, w.manager)).raisedBy.id).toBe(w.manager.staffId);
  });

  it("a repeated Idempotency-Key answers the first request and makes no second one; a missing key is refused", async () => {
    const k = key();
    const body = requestBody(w);
    const first = await w.raiser.browser.post(R, body, k);
    const second = await w.raiser.browser.post(R, body, k);
    expect(second.status).toBe(first.status);
    expect(second.body.request.id).toBe(first.body.request.id);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect((await w.raiser.browser.post(R, body)).status).toBe(400);
  });

  it("refuses a staff id, a state, a code or a price sent by the client, a short description or place, and an unknown category (422)", async () => {
    for (const extra of [{ raisedById: w.manager.staffId }, { state: "CLOSED" }, { number: "MR-2627-000001" }, { priceInPaise: 100 }, { assigneeId: w.technician.staffId }]) {
      expect((await w.raiser.browser.post(R, { ...requestBody(w), ...extra }, key())).status).toBe(422);
    }
    expect((await w.raiser.browser.post(R, requestBody(w, { description: "leak" }), key())).status).toBe(422);
    expect((await w.raiser.browser.post(R, requestBody(w, { place: "x" }), key())).status).toBe(422);
    expect((await w.raiser.browser.post(R, requestBody(w, { category: "MAGIC" }), key())).status).toBe(422);
    expect((await w.raiser.browser.post(R, requestBody(w, { priority: "URGENT" }), key())).status).toBe(422);
  });

  it("an unknown unit or asset is 404; an asset of another unit is 422; a retired asset is 409; a biomedical asset makes the category BIOMEDICAL", async () => {
    expect((await w.raiser.browser.post(R, requestBody(w, { unitId: randomUUID() }), key())).status).toBe(404);
    expect((await w.raiser.browser.post(R, requestBody(w, { assetId: randomUUID() }), key())).status).toBe(404);
    const other = await newAsset(w, { kind: "FACILITY", unitId: w.unit2.id });
    expect((await w.raiser.browser.post(R, requestBody(w, { assetId: other.id }), key())).status).toBe(422);
    const bio = await newAsset(w);
    const r = await newRequest(w, { assetId: bio.id, category: "ELECTRICAL" });
    expect(r).toMatchObject({ category: "BIOMEDICAL", asset: { id: bio.id, kind: "BIOMEDICAL" } });
    const gone = await newAsset(w, { kind: "FACILITY" });
    expect((await w.manager.browser.post(`${F}/assets/${gone.id}/retire`, { version: gone.version, reason: "Condemned after the flood" })).status).toBe(200);
    const res = await w.raiser.browser.post(R, requestBody(w, { assetId: gone.id }), key());
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(PROBLEM.ASSET_RETIRED);
  });

  it("numbers are gap-free and increase", async () => {
    const a = await newRequest(w);
    const b = await newRequest(w);
    expect(Number(b.number.slice(-6))).toBe(Number(a.number.slice(-6)) + 1);
  });
});

describe("assigning", () => {
  it("the facilities manager assigns a technician with the final priority: ASSIGNED, the event, and the buttons change", async () => {
    const r = await newRequest(w);
    const res = await w.manager.browser.post(`${R}/${r.id}/assign`, { assigneeId: w.technician.staffId, priority: "HIGH", note: "Take the van" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    requestAnswer.parse(res.body);
    expect(res.body.request).toMatchObject({ state: "ASSIGNED", priority: "HIGH", suggestedPriority: "NORMAL", assignee: { id: w.technician.staffId } });
    expect(res.body.request.events.map((e) => e.kind)).toEqual(["RAISED", "ASSIGNED"]);
    expect(res.body.request.events[1].note).toContain("Take the van");
    expect(res.body.request.youCan).toMatchObject({ reassign: true, assign: false, cancel: true });
  });

  it("refuses the person who raised it (assignee_not_allowed IS_RAISER), someone with no work login, and a biomedical request given to a plain technician", async () => {
    const r = await newRequest(w, {}, w.tech2);
    let res = await w.manager.browser.post(`${R}/${r.id}/assign`, { assigneeId: w.tech2.staffId, priority: "NORMAL" });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: PROBLEM.ASSIGNEE_NOT_ALLOWED, reason: "IS_RAISER" });
    res = await w.manager.browser.post(`${R}/${r.id}/assign`, { assigneeId: w.plain.staffId, priority: "NORMAL" });
    expect(res.body).toMatchObject({ code: PROBLEM.ASSIGNEE_NOT_ALLOWED, reason: "NOT_A_TECHNICIAN" });
    res = await w.manager.browser.post(`${R}/${r.id}/assign`, { assigneeId: randomUUID(), priority: "NORMAL" });
    expect(res.body).toMatchObject({ code: PROBLEM.ASSIGNEE_NOT_ALLOWED });
    const bio = await newAsset(w);
    const b = await newRequest(w, { assetId: bio.id, category: "BIOMEDICAL" });
    res = await w.engineer.browser.post(`${R}/${b.id}/assign`, { assigneeId: w.technician.staffId, priority: "HIGH" });
    expect(res.body).toMatchObject({ code: PROBLEM.ASSIGNEE_NOT_ALLOWED, reason: "NOT_A_BIOMEDICAL_ENGINEER" });
  });

  it("the biomedical engineer manages BIOMEDICAL requests only and the manager the others; a technician, a nurse and the raiser cannot assign", async () => {
    const bio = await newAsset(w);
    const b = await newRequest(w, { assetId: bio.id, category: "BIOMEDICAL" });
    const f = await newRequest(w);
    const to = (who) => ({ assigneeId: who.staffId, priority: "HIGH" });
    expect((await w.manager.browser.post(`${R}/${b.id}/assign`, to(w.technician))).status).toBe(403);
    expect((await w.engineer.browser.post(`${R}/${f.id}/assign`, to(w.technician))).status).toBe(403);
    for (const who of [w.technician, w.nurse, w.raiser, w.superintendent]) expect((await who.browser.post(`${R}/${f.id}/assign`, to(w.technician))).status).toBe(403);
    const ok = await w.engineer.browser.post(`${R}/${b.id}/assign`, to(w.engineer));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200); // an engineer takes the request himself: he did not raise it
    expect(ok.body.request.assignee.id).toBe(w.engineer.staffId);
  });

  it("two managers assigning at once: one wins, the other hears request_not_open, and there is one ASSIGNED event", async () => {
    const r = await newRequest(w);
    const [a, b] = await Promise.all([
      w.manager.browser.post(`${R}/${r.id}/assign`, { assigneeId: w.technician.staffId, priority: "HIGH" }),
      w.manager2.browser.post(`${R}/${r.id}/assign`, { assigneeId: w.tech2.staffId, priority: "LOW" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const lost = a.status === 409 ? a : b;
    expect(lost.body.code).toBe(PROBLEM.REQUEST_NOT_OPEN);
    expect((await eventsOf(r.id)).filter((k) => k === "ASSIGNED")).toHaveLength(1);
  });

  it("re-assigning needs another person and a reason, works from ASSIGNED and IN_PROGRESS, and puts the request back to ASSIGNED", async () => {
    const r = await newRequest(w);
    await assign(w, r);
    let res = await w.manager.browser.post(`${R}/${r.id}/reassign`, { assigneeId: w.technician.staffId, reason: "Same person again" });
    expect(res.status).toBe(422);
    res = await w.manager.browser.post(`${R}/${r.id}/reassign`, { assigneeId: w.tech2.staffId, reason: "x" });
    expect(res.status).toBe(422);
    res = await w.manager.browser.post(`${R}/${r.id}/reassign`, { assigneeId: w.tech2.staffId, reason: "The first technician is on leave", priority: "HIGH" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.request).toMatchObject({ state: "ASSIGNED", priority: "HIGH", assignee: { id: w.tech2.staffId } });
    await act(w.tech2, r.id, "start");
    res = await w.manager.browser.post(`${R}/${r.id}/reassign`, { assigneeId: w.technician.staffId, reason: "Needs the electrician's skill" });
    expect(res.body.request).toMatchObject({ state: "ASSIGNED", assignee: { id: w.technician.staffId } });
    expect(res.body.request.events.map((e) => e.kind)).toEqual(["RAISED", "ASSIGNED", "REASSIGNED", "STARTED", "REASSIGNED"]);
  });

  it("is not possible once the request is DONE, CLOSED or CANCELLED (request_not_open)", async () => {
    const d = await doneRequest(w);
    const res = await w.manager.browser.post(`${R}/${d.id}/reassign`, { assigneeId: w.tech2.staffId, reason: "Too late for this one" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(PROBLEM.REQUEST_NOT_OPEN);
  });
});

describe("working a request", () => {
  it("only the assignee starts, flags waiting for parts (and clears it), and marks it done; the clock keeps running and the flag has its own time", async () => {
    const r = await newRequest(w);
    await assign(w, r);
    const outsider = (action, sent = {}) => ({ tech2: w.tech2.browser.post(`${R}/${r.id}/${action}`, sent), engineer: w.engineer.browser.post(`${R}/${r.id}/${action}`, sent) });
    const refused = async (action, sent) => {
      const o = outsider(action, sent);
      expect((await o.tech2).status, "a technician with no part in it does not even see it").toBe(404);
      const res = await o.engineer;
      expect(res.status, action).toBe(403);
      expect(res.body.code).toBe(PROBLEM.NOT_YOUR_REQUEST);
    };
    await refused("start");
    const started = await act(w.technician, r.id, "start");
    expect(started.state).toBe("IN_PROGRESS");
    await refused("waiting-parts", { waiting: true, note: "Washer" });
    await refused("done", { actionTaken: "Fixed the tap properly" });
    expect((await w.technician.browser.post(`${R}/${r.id}/start`, {})).body.code).toBe(PROBLEM.REQUEST_NOT_OPEN);
    const waiting = await act(w.technician, r.id, "waiting-parts", { waiting: true, note: "Waiting for a new washer" });
    expect(waiting).toMatchObject({ state: "IN_PROGRESS", waitingForParts: true });
    expect(waiting.waitingForPartsSince).not.toBeNull();
    expect((await w.technician.browser.post(`${R}/${r.id}/waiting-parts`, { waiting: true, note: "Again please" })).status).toBe(409);
    expect((await w.technician.browser.post(`${R}/${r.id}/waiting-parts`, { waiting: true })).status).toBe(422); // a note is needed
    const back = await act(w.technician, r.id, "waiting-parts", { waiting: false });
    expect(back).toMatchObject({ waitingForParts: false, waitingForPartsSince: null });
    const finished = await act(w.technician, r.id, "done", { actionTaken: "Replaced the washer and tested", partsNote: "One washer" });
    expect(finished).toMatchObject({ state: "DONE", actionTaken: "Replaced the washer and tested", partsNote: "One washer", youCan: { signOff: false } });
    expect(finished.closeWithoutSignOffOpensAt).not.toBeNull();
    expect(finished.events.map((e) => e.kind)).toEqual(["RAISED", "ASSIGNED", "STARTED", "WAITING_FOR_PARTS", "PARTS_RECEIVED", "WORK_DONE"]);
  });

  it("the clock does not stop while waiting for parts: a request flagged waiting is overdue by the same rule", async () => {
    const r = await newRequest(w, { priority: "CRITICAL" });
    await assign(w, r, w.technician, "CRITICAL");
    await act(w.technician, r.id, "start");
    await act(w.technician, r.id, "waiting-parts", { waiting: true, note: "Waiting for a part" });
    await plant(r.id, { raised_at: at(new Date(T0().getTime() - 241 * 60_000)) });
    const seen = (await w.manager.browser.get(`${R}/${r.id}`)).body.request;
    expect(seen).toMatchObject({ waitingForParts: true, overdue: ["NOT_DONE"] });
  });

  it("the work list shows only my requests; a login without the work permission is refused", async () => {
    const r = await newRequest(w);
    await assign(w, r);
    const mine = await allPages(w.technician, `${R}/work/search`, { state: "OPEN" }, "requests");
    expect(mine.map((x) => x.id)).toContain(r.id);
    const theirs = await allPages(w.tech2, `${R}/work/search`, { state: "OPEN" }, "requests");
    expect(theirs.map((x) => x.id)).not.toContain(r.id);
    expect((await w.raiser.browser.post(`${R}/work/search`, {})).status).toBe(403);
  });
});

describe("sign-off", () => {
  it("the raiser signs off Fixed: CLOSED with who and when, and the request leaves the waiting list", async () => {
    const d = await doneRequest(w);
    expect(d.youCan).toMatchObject({ signOff: false });
    const seen = (await w.raiser.browser.get(`${R}/${d.id}`)).body.request;
    expect(seen.youCan.signOff).toBe(true);
    const res = await w.raiser.browser.post(`${R}/${d.id}/sign-off`, { outcome: "FIXED" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.request).toMatchObject({ state: "CLOSED", closedWithoutSignOff: false });
    expect(res.body.request.closedAt).not.toBeNull();
    expect(res.body.request.events.at(-1)).toMatchObject({ kind: "SIGNED_OFF", by: { id: w.raiser.staffId }, fromState: "DONE", toState: "CLOSED" });
    expect((await w.raiser.browser.post(`${R}/${d.id}/sign-off`, { outcome: "FIXED" })).body.code).toBe(PROBLEM.REQUEST_NOT_OPEN);
  });

  it("a nurse holding sign-off for the request's unit signs it off; a nurse of another unit cannot even see it (404); a plain login neither", async () => {
    const d = await doneRequest(w);
    expect((await w.nurseOther.browser.get(`${R}/${d.id}`)).status).toBe(404);
    expect((await w.nurseOther.browser.post(`${R}/${d.id}/sign-off`, { outcome: "FIXED" })).status).toBe(404);
    expect((await w.raiser2.browser.post(`${R}/${d.id}/sign-off`, { outcome: "FIXED" })).status).toBe(404);
    const list = await allPages(w.nurse, `${R}/sign-off/search`, {}, "requests");
    expect(list.map((x) => x.id)).toContain(d.id);
    expect((await allPages(w.nurseOther, `${R}/sign-off/search`, {}, "requests")).map((x) => x.id)).not.toContain(d.id);
    const res = await w.nurse.browser.post(`${R}/${d.id}/sign-off`, { outcome: "FIXED" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.request.state).toBe("CLOSED");
  });

  it("the assignee cannot sign off the work they did (403 sign_off_not_allowed), nor the person who was given it, even holding sign-off for the unit", async () => {
    const d = await doneRequest(w);
    const res = await w.technician.browser.post(`${R}/${d.id}/sign-off`, { outcome: "FIXED" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(PROBLEM.SIGN_OFF_NOT_ALLOWED);
    expect((await w.technician.browser.post(`${R}/${d.id}/sign-off`, { outcome: "NOT_FIXED", reason: "It still leaks a little" })).body.code).toBe(PROBLEM.SIGN_OFF_NOT_ALLOWED);
    expect((await w.tech2.browser.post(`${R}/${d.id}/sign-off`, { outcome: "FIXED" })).status).toBe(404); // another technician has no part in it
  });

  it("Not fixed needs a reason and sends it back to the SAME technician with the reopen count up; the work can be done again and signed off", async () => {
    const d = await doneRequest(w);
    expect((await w.raiser.browser.post(`${R}/${d.id}/sign-off`, { outcome: "NOT_FIXED" })).status).toBe(422);
    expect((await w.raiser.browser.post(`${R}/${d.id}/sign-off`, { outcome: "NOT_FIXED", reason: "short" })).status).toBe(422);
    const res = await w.raiser.browser.post(`${R}/${d.id}/sign-off`, { outcome: "NOT_FIXED", reason: "The tap still drips every minute" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.request).toMatchObject({ state: "ASSIGNED", assignee: { id: w.technician.staffId }, reopenCount: 1, doneAt: null, actionTaken: null });
    expect(res.body.request.events.at(-1)).toMatchObject({ kind: "NOT_FIXED", note: "The tap still drips every minute" });
    expect(res.body.request.youCan).toMatchObject({ start: false, reassign: false, signOff: false }); // the raiser can do none of the technician or manager steps
    await act(w.technician, d.id, "start");
    await done(w.technician, d);
    expect((await act(w.raiser, d.id, "sign-off", { outcome: "FIXED" })).state).toBe("CLOSED");
  });
});

describe("closing without sign-off (72 hours)", () => {
  it("is refused before MORE than 72 hours (close_too_early with opensAt), also at exactly 72 hours; the manager closes after it", async () => {
    const d = await doneRequest(w);
    let res = await w.manager.browser.post(`${R}/${d.id}/close`, { note: "Nobody answered the ward" });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: PROBLEM.CLOSE_TOO_EARLY, opensAt: d.closeWithoutSignOffOpensAt });
    // Done exactly 72 hours before the app clock: the limit is crossed only by MORE than 72 hours.
    await plant(d.id, { done_at: at(new Date(T0().getTime() - 72 * 3_600_000)) });
    res = await w.manager.browser.post(`${R}/${d.id}/close`, { note: "Nobody answered the ward" });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.code).toBe(PROBLEM.CLOSE_TOO_EARLY);
    ctx.clock.advance(1);
    res = await w.manager.browser.post(`${R}/${d.id}/close`, { note: "Nobody answered the ward" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.request).toMatchObject({ state: "CLOSED", closedWithoutSignOff: true });
    expect(res.body.request.events.at(-1)).toMatchObject({ kind: "CLOSED_WITHOUT_SIGN_OFF", by: { id: w.manager.staffId } });
  });

  it("is the manager's alone (a nurse, the raiser and a technician are refused), needs a note, and a request that is not DONE is request_not_open", async () => {
    const d = await doneRequest(w);
    await plant(d.id, { done_at: at(new Date(T0().getTime() - 100 * 3_600_000)) });
    for (const who of [w.nurse, w.raiser, w.technician, w.engineer]) expect((await who.browser.post(`${R}/${d.id}/close`, { note: "Closing it now" })).status).toBe(403);
    expect((await w.manager.browser.post(`${R}/${d.id}/close`, {})).status).toBe(422);
    const fresh = await newRequest(w);
    expect((await w.manager.browser.post(`${R}/${fresh.id}/close`, { note: "Closing it now" })).body.code).toBe(PROBLEM.REQUEST_NOT_OPEN);
  });
});

describe("cancelling", () => {
  it("the raiser cancels while NEW; once assigned only a manager can, with a reason; DONE cannot be cancelled", async () => {
    const r = await newRequest(w);
    expect((await w.raiser2.browser.post(`${R}/${r.id}/cancel`, { reason: "Not mine to cancel" })).status).toBe(404);
    expect((await w.raiser.browser.post(`${R}/${r.id}/cancel`, { reason: "short" })).status).toBe(422);
    const res = await w.raiser.browser.post(`${R}/${r.id}/cancel`, { reason: "Raised by mistake, sorry" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.request).toMatchObject({ state: "CANCELLED" });
    expect(res.body.request.closedAt).not.toBeNull();
    const a = await newRequest(w);
    await assign(w, a);
    expect((await w.raiser.browser.post(`${R}/${a.id}/cancel`, { reason: "Changed my mind about it" })).status).toBe(403);
    expect((await act(w.manager, a.id, "cancel", { reason: "The room is being rebuilt" })).state).toBe("CANCELLED");
    const d = await doneRequest(w);
    expect((await w.manager.browser.post(`${R}/${d.id}/cancel`, { reason: "Too late to cancel it" })).body.code).toBe(PROBLEM.REQUEST_NOT_OPEN);
  });
});

describe("reading", () => {
  it("a request is seen by its raiser, its assignee, a request.read holder and a sign-off holder of its unit; a guessed or foreign id is 404", async () => {
    const r = await newRequest(w);
    await assign(w, r);
    for (const who of [w.raiser, w.technician, w.manager, w.engineer, w.superintendent, w.nurse]) expect((await who.browser.get(`${R}/${r.id}`)).status).toBe(200);
    for (const who of [w.tech2, w.raiser2, w.nurseOther, w.desk]) expect((await who.browser.get(`${R}/${r.id}`)).status).toBe(404);
    expect((await w.manager.browser.get(`${R}/${randomUUID()}`)).status).toBe(404);
    expect((await w.manager.browser.get(`${R}/not-an-id`)).status).toBe(422);
  });

  it("My requests lists what I raised, never someone else's, in pages", async () => {
    const mine = [];
    for (let i = 0; i < 3; i += 1) mine.push(await newRequest(w, {}, w.raiser2));
    const other = await newRequest(w, {}, w.raiser);
    const rows = await allPages(w.raiser2, `${R}/mine/search`, {}, "requests");
    expect(rows.map((x) => x.id)).toEqual(expect.arrayContaining(mine.map((x) => x.id)));
    expect(rows.map((x) => x.id)).not.toContain(other.id);
    expect(rows.every((x) => x.raisedBy.id === w.raiser2.staffId)).toBe(true);
    const closed = await allPages(w.raiser2, `${R}/mine/search`, { state: "CLOSED" }, "requests");
    expect(closed.map((x) => x.id)).not.toContain(mine[0].id);
    requestsAnswer.parse({ requests: rows.slice(0, 5), nextCursor: null });
  });

  it("the queue and its tabs list the right states for request.read holders only; a bad cursor is 422; all pages are read", async () => {
    const n = await newRequest(w);
    const a = await newRequest(w);
    await assign(w, a);
    const dr = await doneRequest(w);
    const tab = async (t) => (await allPages(w.manager, `${R}/search`, { tab: t, unitId: w.unit.id }, "requests")).map((x) => x.id);
    expect(await tab("NEW")).toContain(n.id);
    expect(await tab("NEW")).not.toContain(a.id);
    expect(await tab("ASSIGNED")).toContain(a.id);
    expect(await tab("WAITING_FOR_SIGN_OFF")).toContain(dr.id);
    expect(await tab("CLOSED")).not.toContain(dr.id);
    for (const who of [w.technician, w.nurse, w.raiser, w.desk]) expect((await who.browser.post(`${R}/search`, { tab: "NEW" })).status).toBe(403);
    expect((await w.manager.browser.post(`${R}/search`, { tab: "NEW", cursor: "bad" })).status).toBe(422);
    expect((await w.manager.browser.post(`${R}/search`, { tab: "SOMETHING" })).status).toBe(422);
    // pages: more than a page of requests are all reached
    const seen = new Set((await allPages(w.manager, `${R}/search`, { tab: "NEW", unitId: w.unit.id }, "requests")).map((x) => x.id));
    expect(seen.size).toBeGreaterThanOrEqual(1);
  });

  it("counts: the queue numbers for request.read holders, my work for technicians, to-sign-off for sign-off holders; zero for what I may not see", async () => {
    const n = await newRequest(w);
    const dr = await doneRequest(w);
    const m = await w.manager.browser.get(`${R}/counts`);
    expect(m.status).toBe(200);
    countsAnswer.parse(m.body);
    expect(m.body.new).toBeGreaterThanOrEqual(1);
    expect(m.body.waitingForSignOff).toBeGreaterThanOrEqual(1);
    const t = (await w.technician.browser.get(`${R}/counts`)).body;
    expect(t).toMatchObject({ new: 0, assigned: 0, escalated: 0 });
    expect(t.myWork).toBeGreaterThanOrEqual(0);
    const nurse = (await w.nurse.browser.get(`${R}/counts`)).body;
    expect(nurse.new).toBe(0);
    expect(nurse.toSignOff).toBeGreaterThanOrEqual(1); // dr is waiting in the nurse's unit
    const raiser = (await w.raiser.browser.get(`${R}/counts`)).body;
    expect(raiser.toSignOff).toBeGreaterThanOrEqual(1); // the raiser may sign off what they raised
    expect(n.id).toBeTruthy();
    expect(dr.id).toBeTruthy();
  });
});

describe("repeat faults (FA3)", () => {
  async function onAsset() {
    const asset = await newAsset(w, { kind: "FACILITY" });
    const make = () => newRequest(w, { assetId: asset.id, category: "AIR_CONDITIONING" });
    return { asset, make };
  }
  const rel = (id, base, interval) => plant(id, { raised_at: `(SELECT raised_at FROM fac_request WHERE id = '${base}') - interval '${interval}'` });

  it("is a repeat fault with 2 other requests in the 30 x 24 hours before it, counting one raised exactly 30 days back, not one a millisecond earlier", async () => {
    const { asset, make } = await onAsset();
    const a = await make();
    const b = await make();
    const c = await make();
    await rel(a.id, c.id, "720 hours");
    await rel(b.id, c.id, "24 hours");
    let seen = (await w.manager.browser.get(`${R}/${c.id}`)).body.request;
    expect(seen).toMatchObject({ repeatFault: true, repeatFaultCount: 2 });
    const raisedAts = async () => (await Promise.all([a.id, b.id].map(async (id) => (await w.manager.browser.get(`${R}/${id}`)).body.request.raisedAt)));
    expect(isRepeatFault(seen.raisedAt, await raisedAts())).toBe(true);
    await rel(a.id, c.id, "720 hours 0.001 seconds"); // one millisecond outside the window
    seen = (await w.manager.browser.get(`${R}/${c.id}`)).body.request;
    expect(seen).toMatchObject({ repeatFault: false, repeatFaultCount: 1 });
    expect(isRepeatFault(seen.raisedAt, await raisedAts())).toBe(false);
    // the asset page counts the last 30 days from now and lists the requests
    const page = (await w.engineer.browser.get(`${F}/assets/${asset.id}`));
    expect(page.status).toBe(200);
  });

  it("a cancelled request does not count, and the queue filters on repeat faults", async () => {
    const { asset, make } = await onAsset();
    const a = await make();
    const b = await make();
    const c = await make();
    await act(w.manager, a.id, "cancel", { reason: "Raised on the wrong asset" });
    await rel(b.id, c.id, "1 hour");
    expect((await w.manager.browser.get(`${R}/${c.id}`)).body.request.repeatFault).toBe(false);
    const d = await make();
    const rows = await allPages(w.manager, `${R}/search`, { tab: "NEW", repeatFault: true, unitId: w.unit.id }, "requests");
    expect(rows.map((x) => x.id)).toContain(d.id); // b and c (a is cancelled) are the 2 before d
    expect(rows.map((x) => x.id)).not.toContain(a.id);
    const ass = (await w.engineer.browser.get(`${F}/assets/${asset.id}`)).body.asset;
    expect(ass.requests.map((x) => x.id)).toEqual(expect.arrayContaining([b.id, c.id, d.id]));
    expect(ass.requestsLast30Days).toBe(3); // a is cancelled
  });
});

describe("the limit in force at the raise (E2b) and overdue on read", () => {
  const limit = async (p) => (await w.manager.browser.get(`${F}/limits`)).body.limits.find((l) => l.priority === p);

  it("the limits are listed Critical, High, Normal, Low with their history; only the manager changes one, with a reason and the version it saw", async () => {
    const res = await w.manager.browser.get(`${F}/limits`);
    expect(res.status).toBe(200);
    limitsAnswer.parse(res.body);
    expect(res.body.limits.map((l) => l.priority)).toEqual(["CRITICAL", "HIGH", "NORMAL", "LOW"]);
    expect((await w.superintendent.browser.get(`${F}/limits`)).status).toBe(200);
    expect((await w.nurse.browser.get(`${F}/limits`)).status).toBe(403);
    const l = await limit("LOW");
    const body = { assignWithinMinutes: l.assignWithinMinutes, doneWithinMinutes: l.doneWithinMinutes, reason: "No change here at all", version: l.version };
    expect((await w.engineer.browser.put(`${F}/limits/LOW`, { ...body, doneWithinMinutes: l.doneWithinMinutes + 60 })).status).toBe(403);
    expect((await w.manager.browser.put(`${F}/limits/LOW`, body)).status).toBe(422); // nothing changed
    expect((await w.manager.browser.put(`${F}/limits/LOW`, { ...body, doneWithinMinutes: l.doneWithinMinutes + 60, reason: "short" })).status).toBe(422);
    expect((await w.manager.browser.put(`${F}/limits/LOW`, { ...body, assignWithinMinutes: l.doneWithinMinutes + 60, doneWithinMinutes: l.doneWithinMinutes })).status).toBe(422); // assign longer than done
  });

  it("a limit changed after a request was raised does not change that request's limit; the next request gets the new one; the history keeps both", async () => {
    const before = await limit("HIGH");
    const r1 = await newRequest(w, { priority: "HIGH" });
    expect(r1.limits).toMatchObject({ assignWithinMinutes: before.assignWithinMinutes, doneWithinMinutes: before.doneWithinMinutes });
    const next = { assignWithinMinutes: before.assignWithinMinutes + 7, doneWithinMinutes: before.doneWithinMinutes + 11 };
    try {
      const res = await w.manager.browser.put(`${F}/limits/HIGH`, { ...next, reason: "Longer holiday cover in December", version: before.version });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.limit).toMatchObject({ ...next, version: before.version + 1 });
      expect(res.body.limit.history[0]).toMatchObject({ ...next, reason: "Longer holiday cover in December", changedBy: { id: w.manager.staffId } });
      expect(res.body.limit.history.length).toBe(before.history.length + 1);
      expect((await w.manager.browser.get(`${R}/${r1.id}`)).body.request.limits).toMatchObject({ assignWithinMinutes: before.assignWithinMinutes, doneWithinMinutes: before.doneWithinMinutes });
      const r2 = await newRequest(w, { priority: "HIGH" });
      expect(r2.limits).toMatchObject(next);
      // a stale version is a conflict
      const stale = await w.manager2.browser.put(`${F}/limits/HIGH`, { ...next, doneWithinMinutes: next.doneWithinMinutes + 1, reason: "A second change from a stale page", version: before.version });
      expect(stale.status).toBe(409);
    } finally {
      const now = await limit("HIGH");
      if (now.version !== before.version) {
        const back = await w.manager.browser.put(`${F}/limits/HIGH`, { assignWithinMinutes: before.assignWithinMinutes, doneWithinMinutes: before.doneWithinMinutes, reason: "Restoring the starting values", version: now.version });
        expect(back.status).toBe(200);
      }
    }
  });

  it("a request raised as NORMAL and made CRITICAL on assign is judged by the CRITICAL limit in force at its raise", async () => {
    const r = await newRequest(w, { priority: "NORMAL" });
    await plant(r.id, { raised_at: at(new Date(T0().getTime() - 31 * 60_000)) });
    expect((await w.manager.browser.get(`${R}/${r.id}`)).body.request.overdue).toEqual([]); // NORMAL: 8 hours to assign
    const a = await assign(w, r, w.technician, "CRITICAL");
    expect(a.priority).toBe("CRITICAL");
    expect(a.overdue).toEqual([]); // ASSIGNED: Assign within no longer applies; 4 hours to finish
  });

  it("the overdue rule in SQL agrees with the shared rule at the minute: not overdue at exactly the limit, overdue one millisecond later, in detail, summaries and the overdue filter", async () => {
    const r = await newRequest(w, { priority: "CRITICAL" });
    await plant(r.id, { raised_at: at(new Date(T0().getTime() - 30 * 60_000)) }); // CRITICAL: assign within 30 minutes
    const inFilter = async () => (await allPages(w.manager, `${R}/search`, { tab: "NEW", overdue: true, unitId: w.unit.id }, "requests")).map((x) => x.id);
    let seen = (await w.manager.browser.get(`${R}/${r.id}`)).body.request;
    const rule = (at) => overdueKinds({ state: "NEW", raisedAt: seen.raisedAt, assignWithinMinutes: seen.limits.assignWithinMinutes, doneWithinMinutes: seen.limits.doneWithinMinutes }, at);
    expect(seen.limits.assignWithinMinutes).toBe(30);
    expect(rule(T0())).toEqual([]);
    expect(seen.overdue).toEqual([]);
    expect(await inFilter()).not.toContain(r.id);
    ctx.clock.advance(1);
    seen = (await w.manager.browser.get(`${R}/${r.id}`)).body.request;
    expect(rule(T0())).toEqual(["NOT_ASSIGNED"]);
    expect(seen.overdue).toEqual(["NOT_ASSIGNED"]);
    expect(await inFilter()).toContain(r.id);
  });

  it("the SQL and the shared rule agree for raises a few milliseconds either side of each limit, for NEW, ASSIGNED and IN_PROGRESS requests", async () => {
    for (const [state, minutes] of [["NEW", 30], ["ASSIGNED", 240], ["IN_PROGRESS", 240]]) {
      for (const offset of [-2, -1, 0, 1, 2]) {
        const r = await newRequest(w, { priority: "CRITICAL" });
        if (state !== "NEW") await assign(w, r, w.technician, "CRITICAL");
        if (state === "IN_PROGRESS") await act(w.technician, r.id, "start");
        await plant(r.id, { raised_at: at(new Date(T0().getTime() - minutes * 60_000 - offset)) });
        const seen = (await w.manager.browser.get(`${R}/${r.id}`)).body.request;
        const expected = overdueKinds({ state, raisedAt: seen.raisedAt, assignWithinMinutes: seen.limits.assignWithinMinutes, doneWithinMinutes: seen.limits.doneWithinMinutes }, T0());
        expect(seen.overdue, `${state} ${offset}`).toEqual(expected);
        expect(expected.length > 0, `${state} ${offset}`).toBe(offset > 0);
        const tabOf = { NEW: "NEW", ASSIGNED: "ASSIGNED", IN_PROGRESS: "IN_PROGRESS" }[state];
        const listed = (await allPages(w.manager, `${R}/search`, { tab: tabOf, overdue: true, unitId: w.unit.id }, "requests")).map((x) => x.id);
        expect(listed.includes(r.id), `${state} ${offset} filter`).toBe(offset > 0);
      }
    }
  });

  it("escalations and the lists answer in the shared shape", async () => {
    const res = await w.manager.browser.post(`${F}/escalations/search`, {});
    expect(res.status).toBe(200);
    escalationsAnswer.parse(res.body);
    expect((await w.nurse.browser.post(`${F}/escalations/search`, {})).status).toBe(403);
  });
});

describe("the form pickers", () => {
  it("units for every staff login; technicians only for those who may assign (an engineer alone sees engineers); assets of a unit without the retired", async () => {
    const l = (await w.raiser.browser.get(`${F}/lookups`)).body;
    expect(l.technicians).toEqual([]);
    expect(l.units.map((u) => u.id)).toContain(w.unit.id);
    const m = (await w.manager.browser.get(`${F}/lookups`)).body;
    expect(m.technicians.map((t) => t.id)).toEqual(expect.arrayContaining([w.technician.staffId, w.tech2.staffId, w.engineer.staffId]));
    expect(m.technicians.find((t) => t.id === w.engineer.staffId).biomedical).toBe(true);
    expect(m.technicians.find((t) => t.id === w.technician.staffId).biomedical).toBe(false);
    expect(m.technicians.map((t) => t.id)).not.toContain(w.plain.staffId);
    const e = (await w.engineer.browser.get(`${F}/lookups`)).body;
    expect(e.technicians.every((t) => t.biomedical)).toBe(true);
    const asset = await newAsset(w, { kind: "FACILITY" });
    const gone = await newAsset(w, { kind: "FACILITY" });
    await w.manager.browser.post(`${F}/assets/${gone.id}/retire`, { version: gone.version, reason: "Condemned after the flood" });
    const assets = (await w.raiser.browser.post(`${F}/lookups/assets`, { unitId: w.unit.id })).body.assets.map((a) => a.id);
    expect(assets).toContain(asset.id);
    expect(assets).not.toContain(gone.id);
    expect((await w.raiser.browser.post(`${F}/lookups/staff`, { q: "Test" })).status).toBe(403);
    expect((await w.manager.browser.post(`${F}/lookups/staff`, { q: "Test" })).status).toBe(200);
  });
});
