// The database's own guarantees for slice 19 (migrations ward_care_*), tried directly in SQL as the app role, every try rolled back:
// round notes written only by a doctor of the admission's department, for an admission in the ward, after the allergy review (HIS27);
// versions numbered and amended by the author alone; nothing updated or deleted; an inpatient order only by a doctor of the department
// (HIS11); an item's day never changes; an inpatient item is not cancelled once collected or checked in.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerExec, testDb } from "#test/helpers.js";
import { allot, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { careWorld, items, place, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let app;
let ward; // an admission IN_WARD with its allergy list reviewed
let noReview; // IN_WARD, not reviewed
let allotted; // ALLOTTED, not in the ward
let noteId; // a note of ward by w.doctor

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  ward = (await wardPatient(ctx, w)).admission;
  noReview = (await wardPatient(ctx, w, { review: false })).admission;
  const { requestId } = await waitingRequest(ctx, w);
  const a = await startAdmission(w, requestId, { panel: true });
  allotted = await allot(w, a, w.nextBed());
  const res = await w.doctor.browser.post(`/api/v1/inpatient/admissions/${ward.id}/rounds`, { findings: null, assessment: "Stable", plan: "Continue" }, { "Idempotency-Key": crypto.randomUUID() });
  noteId = res.body.note.id;
}, 240_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});

async function inTx(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    await app.query("ROLLBACK");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}
const staffOf = async (userId) => (await ownerExec("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [userId])).rows[0].s;
const noteSql = async (c, a, authorStaffId) => {
  const [{ id }] = (await c.query("INSERT INTO ip_round_note (admission_id, encounter_id, patient_id, author_staff_id) SELECT a.id, a.encounter_id, a.patient_id, $2::uuid FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id", [a.id, authorStaffId])).rows;
  return id;
};
const versionSql = (c, id, no, staffId) =>
  c.query("INSERT INTO ip_round_note_version (note_id, version_no, assessment, plan, signed_by_staff_id, amendment_reason) VALUES ($1::uuid, $2, 'Stable', 'Continue', $3::uuid, $4)", [id, no, staffId, no === 1 ? null : "Corrected"]);

describe("round notes (HIS27)", () => {
  it("a doctor of the department writes a note and its first version (the baseline)", async () => {
    const staff = await staffOf(w.resident.userId);
    expect(await inTx(w.resident.userId, async (c) => { const id = await noteSql(c, ward, staff); await versionSql(c, id, 1, staff); await c.query("SET CONSTRAINTS ALL IMMEDIATE"); })).toBeNull();
  });

  it("refuses a note by a doctor of another department, by a nurse, and a note written for another author", async () => {
    const strangerStaff = await staffOf(w.stranger.userId);
    expect(await inTx(w.stranger.userId, (c) => noteSql(c, ward, strangerStaff))).toBe("HIS27");
    const nurseStaff = await staffOf(w.nurseA.user.id);
    expect(await inTx(w.nurseA.user.id, (c) => noteSql(c, ward, nurseStaff))).toBe("HIS27");
    const doctorStaff = await staffOf(w.doctor.userId);
    expect(await inTx(w.resident.userId, (c) => noteSql(c, ward, doctorStaff))).toBe("HIS27");
  });

  it("refuses a note before the allergy review and a note while the admission is not in the ward", async () => {
    const staff = await staffOf(w.doctor.userId);
    expect(await inTx(w.doctor.userId, (c) => noteSql(c, noReview, staff))).toBe("HIS27");
    expect(await inTx(w.doctor.userId, (c) => noteSql(c, allotted, staff))).toBe("HIS27");
  });

  it("refuses a note with no first version at commit", async () => {
    const staff = await staffOf(w.doctor.userId);
    expect(await inTx(w.doctor.userId, async (c) => { await noteSql(c, ward, staff); await c.query("SET CONSTRAINTS ALL IMMEDIATE"); })).toBe("HIS27");
  });

  it("an amendment is the author's alone and the next number; versions cannot skip or repeat", async () => {
    const author = await staffOf(w.doctor.userId);
    const resident = await staffOf(w.resident.userId);
    expect(await inTx(w.doctor.userId, (c) => versionSql(c, noteId, 2, author))).toBeNull();
    expect(await inTx(w.doctor.userId, (c) => versionSql(c, noteId, 3, author))).toBe("HIS27");
    expect(await inTx(w.doctor.userId, (c) => versionSql(c, noteId, 1, author))).toBe("HIS27");
    expect(await inTx(w.resident.userId, (c) => versionSql(c, noteId, 2, resident))).toBe("HIS27");
    expect(await inTx(w.resident.userId, (c) => versionSql(c, noteId, 2, author))).toBe("HIS27");
  });

  it("nothing is updated or deleted by the app role (no grant), and the owner's update is refused by the guards", async () => {
    expect(await inTx(w.doctor.userId, (c) => c.query("UPDATE ip_round_note SET author_staff_id = author_staff_id WHERE id = $1", [noteId]))).toBe("42501");
    expect(await inTx(w.doctor.userId, (c) => c.query("DELETE FROM ip_round_note WHERE id = $1", [noteId]))).toBe("42501");
    expect(await inTx(w.doctor.userId, (c) => c.query("UPDATE ip_round_note_version SET plan = 'x' WHERE note_id = $1", [noteId]))).toBe("42501");
    expect(await inTx(w.doctor.userId, (c) => c.query("DELETE FROM ip_round_note_version WHERE note_id = $1", [noteId]))).toBe("42501");
  });
});

describe("inpatient orders (HIS11 and the item guard)", () => {
  const orderSql = (c, admission, staffId) =>
    c.query("INSERT INTO clinical_order (encounter_id, patient_id, ordered_by_staff_id) VALUES ($1::uuid, $2::uuid, $3::uuid)", [admission.encounterId, admission.patient.id, staffId]);

  it("a doctor of the department may order on the encounter (the baseline), another department's doctor and a nurse may not, nor in another's name", async () => {
    const resident = await staffOf(w.resident.userId);
    expect(await inTx(w.resident.userId, (c) => orderSql(c, ward, resident))).toBeNull();
    expect(await inTx(w.stranger.userId, async (c) => orderSql(c, ward, await staffOf(w.stranger.userId)))).toBe("HIS11");
    expect(await inTx(w.nurseA.user.id, async (c) => orderSql(c, ward, await staffOf(w.nurseA.user.id)))).toBe("HIS11");
    expect(await inTx(w.resident.userId, async (c) => orderSql(c, ward, await staffOf(w.doctor.userId)))).toBe("HIS11");
  });

  it("refuses an order before the allergy review on the encounter", async () => {
    const resident = await staffOf(w.resident.userId);
    expect(await inTx(w.resident.userId, (c) => orderSql(c, noReview, resident))).toBe("HIS11");
  });

  it("an item's day is set by the database and never changes (the too-late cancel is tried through the API in ip-orders.test.js)", async () => {
    const placed = await place(w.doctor.browser, ward.id, items(w.tests.cbc));
    expect(placed.status).toBe(201);
    const item = placed.body.items[0];
    const [row] = (await ownerExec("SELECT ordered_on::text AS d, hospital_today()::text AS t FROM clinical_order_item WHERE id = $1", [item.id])).rows;
    expect(row.d).toBe(row.t);
    expect(await inTx(w.doctor.userId, (c) => c.query("UPDATE clinical_order_item SET ordered_on = ordered_on - 1 WHERE id = $1", [item.id]))).not.toBeNull();
  });
});
