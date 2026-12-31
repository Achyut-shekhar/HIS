// Reopening a closed medical record (slice 26, E7, E14): the approval kind records.chart_reopen. Proposed by the officer with a reason, decided by the medical superintendent with a
// recent re-authentication, never by the maker; one proposal at a time; a stale proposal is refused at decision time; REOPENED lifts the lock; closing again is a new closure; a close
// and a reopening decision racing leave a consistent record. Synthetic data; each test makes its own stay.
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, resetRateLimits, testDb } from "#test/helpers.js";
import { APPROVALS, RECORDS, closeStay, decide, endedLama, ensureIcd10, key, ok, recordsWorld, rows } from "#test/records-fixtures.js";

let ctx;
let r;
const REASON = "A signed report was filed in the wrong stay and must be moved";

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  r = await recordsWorld(ctx);
  await ensureIcd10("J18.9", "Pneumonia, unspecified");
}, 300_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const propose = (a, body, who = r.officer, headers = key()) => who.browser.post(`${RECORDS}/charts/${a.id}/reopen`, body, headers);
const chart = async (a) => ok(await r.officer.browser.get(`${RECORDS}/charts/${a.id}`)).chart;
const closedStay = async () => {
  const { admission } = await endedLama(ctx, r);
  return { admission, closed: await closeStay(r, admission) };
};

describe("proposing a reopening", () => {
  it("is for a closed record only, by a records officer, with a reason of 20 characters or more", async () => {
    const { admission: open } = await endedLama(ctx, r);
    const c0 = await chart(open);
    expect(c0.youCan.proposeReopen).toBe(false);
    const notClosed = await propose(open, { reason: REASON, version: c0.chart.version });
    expect(notClosed.status).toBe(409);
    expect(notClosed.body.code).toBe("record_not_closed");

    const { admission, closed } = await closedStay();
    expect(closed.youCan.proposeReopen).toBe(true);
    expect((await propose(admission, { reason: "too short", version: closed.chart.version })).status).toBe(422);
    expect((await propose(admission, { reason: REASON, version: closed.chart.version }, r.ms)).status).toBe(403); // the superintendent decides, never proposes
    expect((await propose(admission, { reason: REASON, version: closed.chart.version }, r.w.doctor)).status).toBe(403);
    expect((await propose(admission, { reason: REASON, version: closed.chart.version + 5 })).status).toBe(409); // a stale version
    expect((await propose(admission, { reason: REASON, version: closed.chart.version, extra: true })).status).toBe(422); // strict body
    const noKey = await r.officer.browser.post(`${RECORDS}/charts/${admission.id}/reopen`, { reason: REASON, version: closed.chart.version }, {});
    expect(noKey.status).toBe(400);
  });

  it("makes one pending request, shown on the record; a second proposal is refused; a replay with the same key answers the same request", async () => {
    const { admission, closed } = await closedStay();
    const k = key();
    const first = await propose(admission, { reason: REASON, version: closed.chart.version }, r.officer, k);
    expect(first.status).toBe(201);
    expect(first.body.approvalRequest).toMatchObject({ kind: "records.chart_reopen", status: "PENDING" });
    const id = first.body.approvalRequest.id;
    const replay = await propose(admission, { reason: REASON, version: closed.chart.version }, r.officer, k);
    expect(replay.status).toBe(201);
    expect(replay.body.approvalRequest.id).toBe(id);
    const dup = await propose(admission, { reason: "Another reason that is long enough", version: closed.chart.version });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("record_reopen_pending");
    expect(dup.body.approvalRequestId).toBe(id);
    const view = await chart(admission);
    expect(view.reopenPending).toMatchObject({ approvalRequestId: id, reason: REASON });
    expect(view.youCan.proposeReopen).toBe(false);
    // the detail the approver sees
    const detail = (await r.ms.browser.get(`${APPROVALS}/${id}`)).body.request;
    expect(detail.detail).toMatchObject({ admissionId: admission.id, closureNo: 1, reason: REASON, stale: null });
    expect(detail.detail.patient).toMatchObject({ id: admission.patient.id });
    expect(JSON.stringify(detail.summary)).not.toMatch(/[0-9]{10}/);
  });
});

describe("deciding a reopening", () => {
  it("is the superintendent's: the officer cannot, the maker cannot, and a refusal leaves the record closed", async () => {
    const { admission, closed } = await closedStay();
    const id = ok(await propose(admission, { reason: REASON, version: closed.chart.version }), 201).approvalRequest.id;
    expect((await decide(r.officer, id)).status).toBe(403); // an officer holds no right to reopen
    const reject = await decide(r.ms, id, "reject", "The report can be filed in the right stay without reopening");
    expect(reject.status, JSON.stringify(reject.body)).toBe(200);
    expect((await chart(admission)).chart.status).toBe("CLOSED");
    // a new proposal is allowed after a refusal
    const again = await propose(admission, { reason: REASON, version: closed.chart.version });
    expect(again.status).toBe(201);
  });

  it("a person holding both roles cannot decide their own proposal (maker = checker)", async () => {
    const both = await loginAs(ctx, { roles: ["medical_records", "medical_superintendent"] });
    const { admission, closed } = await closedStay();
    const id = ok(await propose(admission, { reason: REASON, version: closed.chart.version }, both), 201).approvalRequest.id;
    const own = await decide(both, id);
    expect(own.status).toBe(403);
    expect((await chart(admission)).chart.status).toBe("CLOSED");
  });

  it("approving reopens the record in the approver's transaction: REOPENED, a REOPENED event with the request, the lock lifted, the coding kept as a draft", async () => {
    const { admission, closed } = await closedStay();
    const id = ok(await propose(admission, { reason: REASON, version: closed.chart.version }), 201).approvalRequest.id;
    const dec = await decide(r.ms, id);
    expect(dec.status, JSON.stringify(dec.body)).toBe(200);
    const view = await chart(admission);
    expect(view.chart).toMatchObject({ status: "REOPENED", closureNo: 1 });
    expect(view.history.map((h) => [h.kind, h.closureNo])).toEqual([["CLOSED", 1], ["REOPENED", 1]]);
    expect(view.history[1]).toMatchObject({ reason: REASON, approvalRequestId: id });
    expect(view.coding.principal.code).toBe("J18.9");
    expect(view.reopenPending).toBeNull();
    expect(view.youCan).toMatchObject({ saveCoding: true, acceptMissing: true, proposeReopen: false });
    // the lock is lifted: coding saves, the file is received again
    const saved = await r.officer.browser.put(`${RECORDS}/charts/${admission.id}/coding`, { principal: "J18.9", secondary: [], externalCause: null, underlyingCause: null, procedures: [], version: view.chart.version });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    // the request is decided and cannot be decided twice
    const twice = await decide(r.ms, id);
    expect(twice.status).toBe(409);
  });

  it("closing again is a new closure (closure_no 2, retention recomputed); a later reopening needs a new proposal", async () => {
    const { admission, closed } = await closedStay();
    const id = ok(await propose(admission, { reason: REASON, version: closed.chart.version }), 201).approvalRequest.id;
    ok(await decide(r.ms, id));
    const reopened = await chart(admission);
    const again = ok(await r.officer.browser.post(`${RECORDS}/charts/${admission.id}/close`, { version: reopened.chart.version }, {})).chart;
    expect(again.chart).toMatchObject({ status: "CLOSED", closureNo: 2 });
    expect(again.chart.retainUntil).toBeTruthy();
    expect(again.history.map((h) => [h.kind, h.closureNo])).toEqual([["CLOSED", 1], ["REOPENED", 1], ["CLOSED", 2]]);
    expect(again.youCan.proposeReopen).toBe(true);
    const next = await propose(admission, { reason: "A second reason that is long enough", version: again.chart.version });
    expect(next.status).toBe(201);
  });

  it("a stale proposal (the record is no longer closed at that closing) is refused at decision time", async () => {
    const { admission, closed } = await closedStay();
    const id = ok(await propose(admission, { reason: REASON, version: closed.chart.version }), 201).approvalRequest.id;
    // make the record REOPENED behind the engine's back, as the owner with the guards off (one test at a time on this worker's database)
    const owner = new pg.Client({ connectionString: testDb().ownerUrl });
    await owner.connect();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
      await owner.query("ALTER TABLE mrd_chart DISABLE TRIGGER mrd_chart_guard");
      await owner.query("ALTER TABLE mrd_chart DISABLE TRIGGER mrd_chart_reopen_guard");
      await owner.query("UPDATE mrd_chart SET status = 'REOPENED', version = version + 1 WHERE admission_id = $1", [admission.id]);
      await owner.query("ALTER TABLE mrd_chart ENABLE TRIGGER mrd_chart_guard");
      await owner.query("ALTER TABLE mrd_chart ENABLE TRIGGER mrd_chart_reopen_guard");
      await owner.query("COMMIT");
    } finally {
      await owner.end();
    }
    const inbox = await r.ms.browser.get(`${APPROVALS}/${id}`);
    expect(inbox.body.request.blockedBy).toBe("record_changed");
    const dec = await decide(r.ms, id);
    expect(dec.status).toBe(409);
    expect(dec.body.code).toBe("record_not_closed");
    expect((await rows("SELECT status FROM approval_request WHERE id = $1", [id]))[0].status).toBe("PENDING"); // the decision rolled back with the refusal
  });

  it("raw SQL as the app role cannot reopen a record without an approved decision", async () => {
    const { admission } = await closedStay();
    const app = new pg.Client({ connectionString: testDb().appUrl });
    await app.connect();
    try {
      for (const who of [r.officer, r.ms]) {
        await app.query("BEGIN");
        await app.query("SELECT set_config('app.user_id', $1, true)", [who.user?.id ?? who.userId]);
        let code = null;
        try {
          await app.query("UPDATE mrd_chart SET status = 'REOPENED', version = version + 1 WHERE admission_id = $1", [admission.id]);
        } catch (e) {
          code = e.code;
        }
        await app.query("ROLLBACK");
        expect(code).toBe("HIS34");
      }
    } finally {
      await app.end();
    }
  });
});

describe("a close racing a reopening decision", () => {
  it("leaves one consistent record: the reopening applies, and a close that comes after it is a new closure", async () => {
    const { admission, closed } = await closedStay();
    const id = ok(await propose(admission, { reason: REASON, version: closed.chart.version }), 201).approvalRequest.id;
    const detail = (await r.ms.browser.get(`${APPROVALS}/${id}`)).body.request;
    const [dec, close] = await Promise.all([
      r.ms.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: detail.payloadHash }),
      r.officer.browser.post(`${RECORDS}/charts/${admission.id}/close`, { version: closed.chart.version }, {}),
    ]);
    expect(dec.status, JSON.stringify(dec.body)).toBe(200);
    expect([200, 409]).toContain(close.status); // 409 record_closed when the close came first, 409 conflict when the version moved, 200 when it followed the reopening with the new version
    const events = await rows("SELECT e.kind, e.closure_no FROM mrd_chart_event e JOIN mrd_chart c ON c.id = e.chart_id WHERE c.admission_id = $1", [admission.id]);
    const final = (await rows("SELECT status, closure_no FROM mrd_chart WHERE admission_id = $1", [admission.id]))[0];
    expect(final.status).toBe(close.status === 200 ? "CLOSED" : "REOPENED");
    expect(final.closure_no).toBe(close.status === 200 ? 2 : 1);
    expect(events.length).toBe(close.status === 200 ? 3 : 2);
  });
});
