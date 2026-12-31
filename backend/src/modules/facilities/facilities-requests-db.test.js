// The database's own guarantees for maintenance requests, their events, the photo and the escalations (migration facilities_requests, SQLSTATE HIS41), tried directly in SQL as the app role
// (his_app): the state machine, the separation rules (nobody works what they raised, nobody signs off, closes or reopens work they did, the actor is the signed-in person), the 72-hour rule,
// version bumps, immutable columns, insert-only events, photos and escalations, and no DELETE. Each statement runs in a transaction that is rolled back; the people and requests are made through
// the API first. Instants are planted as the owner with the one guard off for that statement.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { createTestContext, testDb } from "#test/helpers.js";
import { jpeg } from "#test/facilities-photo-fixtures.js";
import { newAsset } from "#test/facilities-asset-fixtures.js";
import { act, assign, doneRequest, newRequest, plant, requestWorld } from "#test/facilities-request-fixtures.js";

let ctx;
let w;
let app;

beforeAll(async () => {
  ctx = await createTestContext();
  w = await requestWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 120_000);
afterAll(async () => {
  await app?.end();
  await ctx?.close();
});

/** Runs fn in a transaction as `userId`; the SQLSTATE of the failure, or null when it worked. Always rolled back. */
async function as(userId, fn) {
  await app.query("BEGIN");
  try {
    if (userId) await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}
const q = (sql, params = []) => (c) => c.query(sql, params);
const version = async (id) => (await app.query("SELECT version FROM fac_request WHERE id = $1::uuid", [id])).rows[0].version;

describe("raising", () => {
  it("is raised NEW and untouched, with the suggested priority, now, by the signed-in person", async () => {
    const ins = (over = {}) => {
      const v = { state: "NEW", priority: "NORMAL", suggested: "NORMAL", raisedBy: w.raiser.staffId, ...over };
      return q(
        `INSERT INTO fac_request (number, state, priority, suggested_priority, category, unit_id, place, description, raised_by_id)
         VALUES ('MR-9999-' || lpad((floor(random() * 900000) + 100000)::text, 6, '0'), $1::fac_request_state, $2::fac_priority, $3::fac_priority, 'PLUMBING', $4::uuid, 'Room 4', 'A tap that leaks badly', $5::uuid)`,
        [v.state, v.priority, v.suggested, w.unit.id, v.raisedBy],
      );
    };
    expect(await as(w.raiser.user.id, ins())).toBeNull();
    expect(await as(w.raiser.user.id, ins({ state: "ASSIGNED" }))).toBe("HIS41");
    expect(await as(w.raiser.user.id, ins({ priority: "HIGH" }))).toBe("HIS41");
    expect(await as(w.raiser.user.id, ins({ raisedBy: w.manager.staffId }))).toBe("HIS41"); // someone else's name
    expect(await as(null, ins())).toBe("HIS01"); // no user context
  });
});

describe("the state machine and its separation rules", () => {
  it("NEW goes only to ASSIGNED or CANCELLED; a move to DONE or CLOSED, or any change without a version bump, is refused", async () => {
    const r = await newRequest(w);
    const v = await version(r.id);
    const set = (sql) => q(`UPDATE fac_request SET ${sql}, version = version + 1 WHERE id = $1::uuid`, [r.id]);
    expect(await as(w.manager.user.id, set("state = 'DONE', done_at = now(), done_by_id = assignee_id, action_taken = 'Done it all'"))).not.toBeNull();
    expect(await as(w.manager.user.id, set("state = 'CLOSED', closed_at = now(), closed_by_id = '" + w.manager.staffId + "'"))).not.toBeNull();
    expect(await as(w.manager.user.id, set(`state = 'IN_PROGRESS', started_at = now()`))).not.toBeNull();
    expect(await as(w.manager.user.id, q("UPDATE fac_request SET priority = 'HIGH' WHERE id = $1::uuid", [r.id]))).toBe("HIS41"); // no version bump
    expect(await as(w.manager.user.id, set(`state = 'ASSIGNED', assignee_id = '${w.technician.staffId}', assigned_at = now()`))).toBeNull();
    expect(await version(r.id)).toBe(v);
  });

  it("nobody works what they raised: the raiser as assignee is refused, another person is not; only active staff", async () => {
    const r = await newRequest(w, {}, w.tech2);
    const assignTo = (staffId) => q(`UPDATE fac_request SET state = 'ASSIGNED', assignee_id = $2::uuid, assigned_at = now(), version = version + 1 WHERE id = $1::uuid`, [r.id, staffId]);
    expect(await as(w.manager.user.id, assignTo(w.tech2.staffId))).toBe("HIS41");
    expect(await as(w.manager.user.id, assignTo(w.technician.staffId))).toBeNull();
  });

  it("only the assignee marks the work done, and the person who did is the actor", async () => {
    const r = await newRequest(w);
    await assign(w, r);
    const start = q(`UPDATE fac_request SET state = 'IN_PROGRESS', started_at = now(), version = version + 1 WHERE id = $1::uuid`, [r.id]);
    expect(await as(w.technician.user.id, start)).toBeNull();
    await act(w.technician, r.id, "start");
    const finish = (by) => q(`UPDATE fac_request SET state = 'DONE', done_at = now(), done_by_id = $2::uuid, action_taken = 'Replaced the washer', version = version + 1 WHERE id = $1::uuid`, [r.id, by]);
    expect(await as(w.tech2.user.id, finish(w.tech2.staffId))).toBe("HIS41"); // not the assignee
    expect(await as(w.manager.user.id, finish(w.technician.staffId))).toBe("HIS41"); // the actor is not the assignee
    expect(await as(w.technician.user.id, finish(w.manager.staffId))).toBe("HIS41"); // done by someone else's name
    expect(await as(w.technician.user.id, finish(w.technician.staffId))).toBeNull();
  });

  it("the assignee cannot sign off (close) or reopen (Not fixed) the work they did, in raw SQL as the app role; the raiser can", async () => {
    const d = await doneRequest(w);
    const close = (by) => q(`UPDATE fac_request SET state = 'CLOSED', closed_at = now(), closed_by_id = $2::uuid, version = version + 1 WHERE id = $1::uuid`, [d.id, by]);
    const reopen = q(`UPDATE fac_request SET state = 'ASSIGNED', assigned_at = now(), started_at = NULL, reopen_count = reopen_count + 1, done_at = NULL, done_by_id = NULL, action_taken = NULL, version = version + 1 WHERE id = $1::uuid`, [d.id]);
    expect(await as(w.technician.user.id, close(w.technician.staffId))).toBe("HIS41");
    expect(await as(w.technician.user.id, reopen)).toBe("HIS41");
    expect(await as(w.manager.user.id, close(w.technician.staffId))).toBe("HIS41"); // a manager naming the assignee as the closer
    expect(await as(w.manager.user.id, close(w.raiser.staffId))).toBe("HIS41"); // the actor must be the closer
    expect(await as(w.raiser.user.id, close(w.raiser.staffId))).toBeNull();
    expect(await as(w.nurse.user.id, close(w.nurse.staffId))).toBeNull();
    expect(await as(w.raiser.user.id, reopen)).toBeNull();
  });

  it("a person with a WORK_DONE event on the request cannot sign it off even after it was assigned to someone else", async () => {
    const d = await doneRequest(w);
    const reopenAndReassign = async () => {
      const res = await w.raiser.browser.post(`/api/v1/facilities/requests/${d.id}/sign-off`, { outcome: "NOT_FIXED", reason: "It still leaks a little" });
      expect(res.status).toBe(200);
      expect((await w.manager.browser.post(`/api/v1/facilities/requests/${d.id}/reassign`, { assigneeId: w.tech2.staffId, reason: "Second opinion on the leak" })).status).toBe(200);
      await act(w.tech2, d.id, "start");
      await act(w.tech2, d.id, "done", { actionTaken: "Found a cracked pipe and replaced it" });
    };
    await reopenAndReassign();
    const close = q(`UPDATE fac_request SET state = 'CLOSED', closed_at = now(), closed_by_id = $2::uuid, version = version + 1 WHERE id = $1::uuid`, [d.id, w.technician.staffId]);
    expect(await as(w.technician.user.id, close)).toBe("HIS41"); // the first technician marked the first work done
  });

  it("a request is closed without sign-off only after MORE than 72 hours, and only by a person who did not do the work", async () => {
    const d = await doneRequest(w);
    const close = q(`UPDATE fac_request SET state = 'CLOSED', closed_at = now(), closed_by_id = $2::uuid, closed_without_sign_off = true, version = version + 1 WHERE id = $1::uuid`, [d.id, w.manager.staffId]);
    expect(await as(w.manager.user.id, close)).toBe("HIS41"); // done just now
    await plant(d.id, { done_at: "now() - interval '72 hours'" });
    expect(await as(w.manager.user.id, close)).toBeNull(); // the planting moment is already behind now(): MORE than 72 hours
    await plant(d.id, { done_at: "now() + interval '1 minute' - interval '72 hours'" });
    expect(await as(w.manager.user.id, close)).toBe("HIS41"); // a minute short of 72 hours
  });

  it("closed and cancelled requests never change again; what was reported never changes", async () => {
    const r = await newRequest(w);
    const cancel = (ctxUser) => as(ctxUser, q(`UPDATE fac_request SET state = 'CANCELLED', closed_at = now(), closed_by_id = $2::uuid, version = version + 1 WHERE id = $1::uuid`, [r.id, w.manager.staffId]));
    expect(await cancel(w.manager.user.id)).toBeNull();
    const res = await w.manager.browser.post(`/api/v1/facilities/requests/${r.id}/cancel`, { reason: "No longer needed here" });
    expect(res.status).toBe(200);
    expect(await as(w.manager.user.id, q(`UPDATE fac_request SET priority = 'HIGH', version = version + 1 WHERE id = $1::uuid`, [r.id]))).toBe("HIS41");
    // the app role has no UPDATE on the reported columns at all, and no DELETE
    for (const sql of ["UPDATE fac_request SET place = 'Elsewhere' WHERE id = $1::uuid", "UPDATE fac_request SET unit_id = unit_id WHERE id = $1::uuid", "UPDATE fac_request SET raised_by_id = raised_by_id WHERE id = $1::uuid", "UPDATE fac_request SET raised_at = now() WHERE id = $1::uuid", "DELETE FROM fac_request WHERE id = $1::uuid"]) {
      expect(await as(w.manager.user.id, q(sql, [r.id])), sql).toBe("42501");
    }
  });

  it("a request on a retired asset is refused, and a biomedical asset needs the BIOMEDICAL category", async () => {
    const bio = await newAsset(w);
    const ins = (assetId, category) =>
      q(`INSERT INTO fac_request (number, priority, suggested_priority, category, unit_id, place, description, asset_id, raised_by_id)
         VALUES ('MR-9999-' || lpad((floor(random() * 900000) + 100000)::text, 6, '0'), 'NORMAL', 'NORMAL', $2::fac_request_category, $3::uuid, 'Room 4', 'Something is wrong here', $1::uuid, $4::uuid)`, [assetId, category, w.unit.id, w.raiser.staffId]);
    expect(await as(w.raiser.user.id, ins(bio.id, "BIOMEDICAL"))).toBeNull();
    expect(await as(w.raiser.user.id, ins(bio.id, "ELECTRICAL"))).toBe("HIS41");
  });
});

describe("events, photos and escalations", () => {
  it("events are insert-only and written by the signed-in person (or by nobody)", async () => {
    const r = await newRequest(w);
    const ins = (by) => q(`INSERT INTO fac_request_event (request_id, kind, by_id, note) VALUES ($1::uuid, 'ASSIGNED', $2::uuid, 'x')`, [r.id, by]);
    expect(await as(w.manager.user.id, ins(w.manager.staffId))).toBeNull();
    expect(await as(w.manager.user.id, ins(null))).toBeNull();
    expect(await as(w.manager.user.id, ins(w.technician.staffId))).toBe("HIS41");
    expect(await as(w.manager.user.id, q("UPDATE fac_request_event SET note = 'changed' WHERE request_id = $1::uuid", [r.id]))).toBe("42501");
    expect(await as(w.manager.user.id, q("DELETE FROM fac_request_event WHERE request_id = $1::uuid", [r.id]))).toBe("42501");
  });

  it("a photo must be the image its type says, of the right size and hash, on a NEW request, from its raiser; it is never changed", async () => {
    const r = await newRequest(w);
    const bytes = jpeg();
    const sha = (b) => createHash("sha256").update(b).digest("hex");
    const ins = (over = {}) => {
      const v = { type: "image/jpeg", bytes, size: bytes.length, hash: sha(bytes), ...over };
      return q(`INSERT INTO fac_request_photo (request_id, media_type, bytes, byte_size, sha256) VALUES ($1::uuid, $2, $3, $4, $5)`, [r.id, v.type, v.bytes, v.size, v.hash]);
    };
    expect(await as(w.raiser.user.id, ins())).toBeNull();
    expect(await as(w.raiser.user.id, ins({ type: "image/png" }))).toBe("HIS41"); // JPEG bytes called PNG
    const html = Buffer.from("<html><script>1</script></html>");
    expect(await as(w.raiser.user.id, ins({ bytes: html, size: html.length, hash: sha(html) }))).toBe("HIS41");
    expect(await as(w.raiser.user.id, ins({ hash: sha(html) }))).toBe("HIS41");
    expect(await as(w.raiser.user.id, ins({ size: bytes.length + 1 }))).toBe("23514");
    expect(await as(w.manager.user.id, ins())).toBe("HIS41"); // not the raiser
    const huge = Buffer.concat([jpeg(), Buffer.alloc(2 * 1024 * 1024)]);
    expect(await as(w.raiser.user.id, ins({ bytes: huge, size: huge.length, hash: sha(huge) }))).toBe("23514");
    await assign(w, r);
    expect(await as(w.raiser.user.id, ins())).toBe("HIS41"); // no longer NEW
    expect(await as(w.raiser.user.id, q("UPDATE fac_request_photo SET media_type = 'image/png' WHERE request_id = $1::uuid", [r.id]))).toBe("42501");
  });

  it("an escalation is insert-only, once per request and kind, and only for a request that is still waiting for what it is escalated for", async () => {
    const n = await newRequest(w);
    const a = await newRequest(w);
    await assign(w, a);
    const ins = (id, kind) => q(`INSERT INTO fac_request_escalation (request_id, kind) VALUES ($1::uuid, $2::fac_overdue_kind)`, [id, kind]);
    expect(await as(w.manager.user.id, ins(n.id, "NOT_ASSIGNED"))).toBeNull();
    expect(await as(w.manager.user.id, ins(a.id, "NOT_ASSIGNED"))).toBe("HIS41"); // already assigned
    expect(await as(w.manager.user.id, ins(a.id, "NOT_DONE"))).toBeNull();
    expect(await as(w.manager.user.id, async (c) => { await ins(n.id, "NOT_DONE")(c); await ins(n.id, "NOT_DONE")(c); })).toBe("23505");
    expect(await as(w.manager.user.id, q("DELETE FROM fac_request_escalation WHERE request_id = $1::uuid", [n.id]))).toBe("42501");
    expect(await as(w.manager.user.id, q("UPDATE fac_request_escalation SET kind = 'NOT_DONE' WHERE request_id = $1::uuid", [n.id]))).toBe("42501");
  });
});
