// The database's own guarantees for slice 7 (migrations visit_outcome and
// visit_outcome_first_version), tried directly in SQL as the app role: an
// outcome, a referral and an admission request written only by the visit's own
// doctor while the visit is in consultation; the outcome frozen once the visit
// is finished; links only to the visit's own open referral or waiting request;
// follow-up dates; a request that moves once; a visit made from a referral for
// its patient and department; append-only grants (HIS16, HIS11).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOpdDepartment, consultVisit, doctorIn, opdWorld, openSession, signVisitNote } from "#test/opd-fixtures.js";
import { createTestContext, createService, loginAs, ownerClient, testDb } from "#test/helpers.js";

let ctx;
let w;
let owner;
let app;
let other; // another department's doctor
let otherDept;
let deskId;

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  w = await opdWorld(ctx);
  otherDept = await createOpdDepartment(ctx.prisma);
  await createService(ctx.prisma, { category: "CONSULTATION", departmentId: otherDept.id, name: "Other consultation" });
  other = await doctorIn(ctx, otherDept.id);
  deskId = (await loginAs(ctx, { roles: ["admission_desk"] })).user.id;
  expect((await openSession(w.cashier.browser)).status).toBe(201);
});

afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

async function inTx(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const value = await fn(app);
    await app.query("COMMIT");
    return { value, error: null };
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return { value: undefined, error: { code: e.code, message: e.message } };
  }
}
const q = async (c, sql, params = []) => (await c.query(sql, params)).rows;
const code = async (userId, fn) => (await inTx(userId, fn)).error?.code ?? null;
const sql = (userId, text, params = []) => code(userId, (c) => c.query(text, params));
const ok = async (userId, fn) => {
  const r = await inTx(userId, fn);
  if (r.error) throw new Error(`${r.error.code} ${r.error.message}`);
  return r.value;
};

const outcome = (c, v, over = {}) => {
  const cols = { encounter_id: v.visit.id, patient_id: v.patient.id, kind: "NONE", decided_by_staff_id: v.doctor.staffId, ...over };
  const names = Object.keys(cols);
  return q(c, `INSERT INTO visit_outcome (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text AS id`, Object.values(cols)).then((r) => r[0].id);
};
const referral = (c, v, over = {}) => {
  const cols = { patient_id: v.patient.id, from_encounter_id: v.visit.id, to_department_id: otherDept.id, reason: "Cardiology opinion", ...over };
  const names = Object.keys(cols);
  return q(c, `INSERT INTO opd_referral (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text AS id`, Object.values(cols)).then((r) => r[0].id);
};
const request = (c, v, over = {}) => {
  const cols = { patient_id: v.patient.id, source_encounter_id: v.visit.id, department_id: otherDept.id, consultant_staff_id: other.staffId, ward_type: "GENERAL", urgency: "ROUTINE", diagnosis_text: "Pneumonia query", ...over };
  const names = Object.keys(cols);
  return q(c, `INSERT INTO admission_request (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text AS id`, Object.values(cols)).then((r) => r[0].id);
};
const today = async () => (await q(owner, "SELECT hospital_today()::text AS d"))[0].d;
const doc = (v) => v.doctor.userId;

describe("visit_outcome (HIS16)", () => {
  it("is written only by the visit's own doctor, while the visit is in consultation, for its patient; version starts at 1", async () => {
    const v = await consultVisit(ctx, w);
    const stranger = await consultVisit(ctx, w);
    expect(await code(other.userId, (c) => outcome(c, v))).toBe("HIS16");
    expect(await code(w.frontOffice.user.id, (c) => outcome(c, v))).toBe("HIS16");
    expect(await code(doc(v), (c) => outcome(c, v, { patient_id: stranger.patient.id }))).toBe("HIS16");
    const id = await ok(doc(v), (c) => outcome(c, v));
    expect((await q(owner, "SELECT version, kind::text, decided_by_staff_id::text AS by FROM visit_outcome WHERE id = $1", [id]))[0]).toEqual({ version: 1, kind: "NONE", by: v.doctor.staffId });
    expect(await code(doc(v), (c) => outcome(c, v))).toBe("23505"); // one per visit
  });

  it("the kind fixes the fields (CHECK); a follow-up is after the visit's day and within 365 days; links are the visit's own", async () => {
    const v = await consultVisit(ctx, w);
    const d = await today();
    const day = (n) => q(owner, "SELECT ($1::date + $2::int)::text AS d", [d, n]).then((r) => r[0].d);
    const days = { 3: await day(3), 365: await day(365), 366: await day(366) };
    expect(await code(doc(v), (c) => outcome(c, v, { kind: "FOLLOW_UP" }))).toBe("23514");
    expect(await code(doc(v), (c) => outcome(c, v, { kind: "NONE", follow_up_date: days[3] }))).toBe("23514");
    expect(await code(doc(v), (c) => outcome(c, v, { kind: "FOLLOW_UP", follow_up_date: d }))).toBe("HIS16");
    expect(await code(doc(v), (c) => outcome(c, v, { kind: "FOLLOW_UP", follow_up_date: days[366] }))).toBe("HIS16");
    const id = await ok(doc(v), (c) => outcome(c, v, { kind: "FOLLOW_UP", follow_up_date: days[365] }));
    // a referral of another visit, and a missing one, cannot be linked
    const o = await consultVisit(ctx, w);
    const foreign = await ok(doc(o), (c) => referral(c, o));
    expect(await sql(doc(v), "UPDATE visit_outcome SET kind = 'REFERRAL', follow_up_date = NULL, referral_id = $2, version = 2 WHERE id = $1", [id, foreign])).toBe("HIS16");
    const own = await ok(doc(v), (c) => referral(c, v));
    expect(await sql(doc(v), "UPDATE visit_outcome SET kind = 'REFERRAL', follow_up_date = NULL, referral_id = $2, version = 2 WHERE id = $1", [id, own])).toBeNull();
    // the version moves by one; what it belongs to never changes
    expect(await sql(doc(v), "UPDATE visit_outcome SET note = 'abc', version = 9 WHERE id = $1", [id])).toBe("HIS16");
    expect(await sql(doc(v), "UPDATE visit_outcome SET encounter_id = $2 WHERE id = $1", [id, o.visit.id])).toBe("42501");
  });

  it("is frozen once the visit is finished, and finishing needs it (HIS11)", async () => {
    const v = await consultVisit(ctx, w);
    await signVisitNote(v.doctor.browser, v.visit);
    expect(await sql(doc(v), "UPDATE encounter SET status = 'COMPLETED', version = version + 1 WHERE id = $1", [v.visit.id])).toBe("HIS11");
    const id = await ok(doc(v), (c) => outcome(c, v));
    expect(await sql(doc(v), "UPDATE encounter SET status = 'COMPLETED', version = version + 1 WHERE id = $1", [v.visit.id])).toBeNull();
    expect(await sql(doc(v), "UPDATE visit_outcome SET note = 'later', version = 2 WHERE id = $1", [id])).toBe("HIS16");
    expect(await code(doc(v), (c) => referral(c, v))).toBe("HIS16");
    expect(await code(doc(v), (c) => request(c, v))).toBe("HIS16");
  });

  it("gives the app no DELETE and no other UPDATE", async () => {
    const v = await consultVisit(ctx, w);
    const id = await ok(doc(v), (c) => outcome(c, v));
    expect(await sql(doc(v), "DELETE FROM visit_outcome WHERE id = $1", [id])).toBe("42501");
    expect(await sql(doc(v), "UPDATE visit_outcome SET decided_by_staff_id = $2 WHERE id = $1", [id, other.staffId])).toBe("42501");
  });
});

describe("opd_referral (HIS16) and a visit made from it (HIS11)", () => {
  it("is raised only by the visit's own doctor in consultation, to another active department and a serving doctor of it", async () => {
    const v = await consultVisit(ctx, w);
    expect(await code(other.userId, (c) => referral(c, v))).toBe("HIS16");
    expect(await code(doc(v), (c) => referral(c, v, { to_department_id: w.department.id }))).toBe("HIS16"); // its own department
    expect(await code(doc(v), (c) => referral(c, v, { to_doctor_staff_id: v.doctor.staffId }))).toBe("HIS16"); // not a doctor of that department
    expect(await code(doc(v), (c) => referral(c, v, { status: "VISITED" }))).toBe("HIS16");
    const id = await ok(doc(v), (c) => referral(c, v, { to_doctor_staff_id: other.staffId }));
    expect((await q(owner, "SELECT status::text, version FROM opd_referral WHERE id = $1", [id]))[0]).toEqual({ status: "OPEN", version: 0 });
  });

  it("is cancelled once, by the visit's doctor while the visit is in consultation; a visit from it must be the patient's, in its department", async () => {
    const v = await consultVisit(ctx, w);
    const id = await ok(doc(v), (c) => referral(c, v));
    expect(await sql(other.userId, "UPDATE opd_referral SET status = 'CANCELLED', version = 1 WHERE id = $1", [id])).toBe("HIS16");
    expect(await sql(doc(v), "UPDATE opd_referral SET status = 'VISITED', visited_encounter_id = $2, version = 1 WHERE id = $1", [id, v.visit.id])).toBe("HIS16");
    expect(await sql(doc(v), "UPDATE opd_referral SET reason = 'changed' WHERE id = $1", [id])).toBe("42501");
    expect(await sql(doc(v), "UPDATE opd_referral SET status = 'CANCELLED', version = 1 WHERE id = $1", [id])).toBeNull();
    expect(await sql(doc(v), "UPDATE opd_referral SET status = 'CANCELLED', version = 2 WHERE id = $1", [id])).toBe("HIS16");
  });

  it("an encounter carrying a referral is for the referral's patient and department while it is open", async () => {
    const v = await consultVisit(ctx, w);
    const id = await ok(doc(v), (c) => referral(c, v));
    const insertVisit = (patientId, departmentId, doctorId, referralId) =>
      sql(w.frontOffice.user.id,
        `INSERT INTO encounter (visit_no, status, patient_id, department_id, doctor_staff_id, consultation_service_id, visit_type, payer_kind, price_list_id, service_date, referral_id)
         SELECT '1234567897', 'REGISTERED', $1, $2, $3, s.id, 'NEW', 'CASH', (SELECT id FROM price_list WHERE payer_type = 'CASH'), hospital_today(), $4
           FROM billable_service s WHERE s.department_id = $2 AND s.category = 'CONSULTATION' LIMIT 1`,
        [patientId, departmentId, doctorId, referralId]);
    // wrong patient, wrong department: refused by the visit guard (a fully valid row would need its charge too, which the API writes)
    expect(await insertVisit((await consultVisit(ctx, w)).patient.id, otherDept.id, other.staffId, id)).toBe("HIS11");
    expect(await insertVisit(v.patient.id, w.department.id, w.doctor.staffId, id)).toBe("HIS11");
    expect(await sql(w.frontOffice.user.id, "UPDATE encounter SET referral_id = NULL, version = version + 1 WHERE id = $1", [v.visit.id])).toBe("42501");
  });
});

describe("admission_request (HIS16)", () => {
  it("is raised only by the visit's own doctor in consultation, to an active department and a serving consultant of it", async () => {
    const v = await consultVisit(ctx, w);
    expect(await code(other.userId, (c) => request(c, v))).toBe("HIS16");
    expect(await code(doc(v), (c) => request(c, v, { consultant_staff_id: v.doctor.staffId }))).toBe("HIS16"); // a doctor of another department
    expect(await code(doc(v), (c) => request(c, v, { status: "ADMITTED_EXTERNALLY" }))).toBe("HIS16");
    expect(await code(doc(v), (c) => request(c, v, { diagnosis_text: null }))).toBe("23514");
    const id = await ok(doc(v), (c) => request(c, v));
    expect((await q(owner, "SELECT status::text, version, requested_at IS NOT NULL AS stamped FROM admission_request WHERE id = $1", [id]))[0]).toEqual({ status: "REQUESTED", version: 0, stamped: true });
  });

  it("moves once, from REQUESTED, by the desk or the doctor; nothing else changes; the desk's id and time are stamped", async () => {
    const v = await consultVisit(ctx, w);
    const id = await ok(doc(v), (c) => request(c, v));
    expect(await sql(deskId, "UPDATE admission_request SET status = 'ADMITTED_EXTERNALLY', cancel_reason = 'x y z', version = 1 WHERE id = $1", [id])).toBe("23514");
    expect(await sql(deskId, "UPDATE admission_request SET ward_type = 'ICU' WHERE id = $1", [id])).toBe("42501");
    expect(await sql(deskId, "UPDATE admission_request SET status = 'ADMITTED_EXTERNALLY', external_ip_number = 'IP-1', version = 5 WHERE id = $1", [id])).toBe("HIS16");
    expect(await sql(deskId, "UPDATE admission_request SET status = 'ADMITTED_EXTERNALLY', external_ip_number = 'IP-1', version = 1 WHERE id = $1", [id])).toBeNull();
    expect((await q(owner, "SELECT handled_by_id::text AS by, handled_at IS NOT NULL AS at FROM admission_request WHERE id = $1", [id]))[0]).toEqual({ by: deskId, at: true });
    expect(await sql(deskId, "UPDATE admission_request SET status = 'CANCELLED', cancel_reason = 'Declined', version = 2 WHERE id = $1", [id])).toBe("HIS16");
    expect(await sql(deskId, "DELETE FROM admission_request WHERE id = $1", [id])).toBe("42501");
  });
});
