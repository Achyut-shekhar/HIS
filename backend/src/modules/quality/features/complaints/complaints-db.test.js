// The complaint guard (HIS43) tried directly in SQL as the application role, the way a bug or a bypass of the API would: the guard refuses what the service refuses first. Synthetic data.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDepartment, createTestContext, loginAs, ownerExec, testDb } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";

const CP = "/api/v1/quality/complaints";
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
let ctx;
let app;
let deptA;
let deptB;
let headA;
let headB;
let front;
let quality;

/** Runs SQL as the app role acting as `login` (inside a transaction that is committed, or rolled back by the throw). */
async function appAs(login, sql, params = []) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [login.user.id]);
    const out = await app.query(sql, params);
    await app.query("COMMIT");
    return out;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    throw e;
  }
}
const refused = (p) => expect(p).rejects.toMatchObject({ code: "HIS43" });
async function made(over = {}) {
  const res = await front.browser.post(
    CP,
    { departmentId: deptA.id, category: "NURSING", receivedVia: "IN_PERSON", text: "The nurse was rude at the night round.", wantsContact: true, ...over },
    { "Idempotency-Key": randomUUID() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.complaint.id;
}

beforeAll(async () => {
  ctx = await createTestContext();
  [deptA, deptB] = [await createDepartment(ctx.prisma), await createDepartment(ctx.prisma)];
  headA = await loginAs(ctx, { roles: ["head_of_department"], departmentId: deptA.id });
  headB = await loginAs(ctx, { roles: ["head_of_department"], departmentId: deptB.id });
  front = await loginAs(ctx, { roles: ["front_office"] });
  quality = await loginAs(ctx, { roles: ["quality_team"] });
  for (const who of [headA, headB, front, quality]) who.staffId = await staffIdOf(who.user.id);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx?.close();
});

describe("the complaint guard", () => {
  it("a head cannot change the due date or the department, and cannot reply to another department's complaint", async () => {
    const id = await made();
    await refused(appAs(headA, "UPDATE qa_complaint SET reply_due_on = reply_due_on + 1, version = version + 1 WHERE id = $1::uuid", [id]));
    await refused(appAs(headA, "UPDATE qa_complaint SET department_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [id, deptB.id]));
    await refused(
      appAs(headB, "UPDATE qa_complaint SET status = 'REPLIED', version = version + 1, replied_by_staff_id = $2::uuid, reply_method = 'PHONE', reply_text = 'A reply from the wrong head.', replied_at = now() WHERE id = $1::uuid", [id, headB.staffId]),
    );
    // its own head may
    await appAs(headA, "UPDATE qa_complaint SET status = 'REPLIED', version = version + 1, replied_by_staff_id = $2::uuid, reply_method = 'PHONE', reply_text = 'A reply from the right head.', replied_at = now() WHERE id = $1::uuid", [id, headA.staffId]);
    expect((await rows("SELECT status FROM qa_complaint WHERE id = $1::uuid", [id]))[0].status).toBe("REPLIED");
  });

  it("a due date more than 30 days after it was received is refused, as is closing before the reply when contact was wanted", async () => {
    const id = await made();
    await refused(appAs(quality, "UPDATE qa_complaint SET reply_due_on = received_on + 31, version = version + 1 WHERE id = $1::uuid", [id]));
    await appAs(quality, "UPDATE qa_complaint SET reply_due_on = received_on + 30, version = version + 1 WHERE id = $1::uuid", [id]);
    await refused(
      appAs(headA, "UPDATE qa_complaint SET status = 'CLOSED', version = version + 2, closed_by_staff_id = $2::uuid, outcome = 'UPHELD', close_note = 'Closing at once.', closed_at = now() WHERE id = $1::uuid", [id, headA.staffId]),
    );
  });

  it("the timeline is insert-only, and a complaint is never deleted", async () => {
    const id = await made();
    await expect(appAs(quality, "UPDATE qa_complaint_event SET note = 'changed' WHERE complaint_id = $1::uuid", [id])).rejects.toMatchObject({ code: "42501" }); // no UPDATE grant at all
    await expect(appAs(quality, "DELETE FROM qa_complaint WHERE id = $1::uuid", [id])).rejects.toMatchObject({ code: "42501" });
  });

  it("the events of one transaction are in the order they were written", async () => {
    const id = await made();
    const kinds = (await rows("SELECT kind FROM qa_complaint_event WHERE complaint_id = $1::uuid ORDER BY at", [id])).map((e) => e.kind);
    expect(kinds).toEqual(["RECEIVED", "ALERT_RAISED"]);
  });
});
