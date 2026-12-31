// The quality module's core (slice 25, E9, E12): the review case opened with a LAMA record, the guards (HIS33) tried in SQL as the app role with every try
// rolled back, and the due date across midnight in Asia/Kolkata. Synthetic data.
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec, testDb } from "#test/helpers.js";
import { IP, backdateArrival, cashWardPatient, careWorld, key } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let ms;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx.close();
});

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const uid = (login) => login.user?.id ?? login.userId;
async function rawAs(login, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [uid(login)]);
    await fn();
    return null;
  } catch (e) {
    return `${e.code} ${e.message}`;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}

async function lamaCase({ left = false } = {}) {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, 0.1);
  ctx.clock.set(new Date());
  const witness = (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [uid(w.resident)]))[0].id;
  const res = await w.doctor.browser.post(
    `${IP}/admissions/${admission.id}/lama`,
    {
      counsellingDone: true, counselledById: null, risksExplained: "Explained the risks of leaving against advice in detail.", reasonCategory: "FINANCIAL", reasonText: "Cost",
      formSignedBy: "RELATIVE", patientUnableToSign: false, signerName: "Test Relative", signerRelation: "SON", witnessStaffId: witness, formSignedAt: new Date().toISOString(), paperFormNo: null,
    },
    key(),
  );
  if (res.status !== 201) throw new Error(`lama ${res.status} ${JSON.stringify(res.body)}`);
  if (left) {
    const out = await w.nurseA.browser.post(`${IP}/end-records/${res.body.endRecord.id}/departure`, { version: res.body.endRecord.version });
    if (out.status !== 200) throw new Error(`departure ${out.status} ${JSON.stringify(out.body)}`);
  }
  return res.body.endRecord;
}
const findings = "The family left for cost reasons; counselling was done and the risks were explained.";

describe("the review guards (HIS33)", () => {
  it("a review is closed with the meeting date, findings of 30 characters and the kind's classification, and is frozen afterwards", async () => {
    const rec = await lamaCase({ left: true });
    const id = (await rows("SELECT id::text AS id FROM case_review WHERE end_record_id = $1", [rec.id]))[0].id;
    const close = (set, params = []) => app.query(`UPDATE case_review SET version = version + 1, ${set} WHERE id = $1`, [id, ...params]);
    expect(await rawAs(ms, () => close("status = 'CLOSED', findings = 'short', meeting_date = hospital_today(), lama_main_reason = 'FINANCIAL', lama_preventable = true"))).toMatch(/^HIS33/);
    expect(await rawAs(ms, () => close(`status = 'CLOSED', findings = '${findings}', meeting_date = hospital_today() + 1, lama_main_reason = 'FINANCIAL', lama_preventable = true`))).toMatch(/^HIS33/);
    expect(await rawAs(ms, () => close(`status = 'CLOSED', findings = '${findings}', meeting_date = hospital_today()`))).toMatch(/^HIS33/); // no classification
    expect(await rawAs(w.nurseA, () => close(`status = 'CLOSED', findings = '${findings}', meeting_date = hospital_today(), lama_main_reason = 'FINANCIAL', lama_preventable = true`))).toMatch(/^(HIS33|42501)/);
    expect(await rawAs(ms, () => close(`status = 'CLOSED', findings = '${findings}', meeting_date = hospital_today(), lama_main_reason = 'FINANCIAL', lama_preventable = true`))).toBeNull();
    // Really close it (as the medical superintendent, committed) and try to change it.
    await app.query("BEGIN");
    await app.query("SELECT set_config('app.user_id', $1, true)", [uid(ms)]);
    await close(`status = 'CLOSED', findings = '${findings}', meeting_date = hospital_today(), lama_main_reason = 'FINANCIAL', lama_preventable = true`);
    await app.query("COMMIT");
    const [r] = await rows("SELECT status, closed_late, closed_by_staff_id IS NOT NULL AS by FROM case_review WHERE id = $1", [id]);
    expect(r).toMatchObject({ status: "CLOSED", closed_late: false, by: true });
    expect(await rawAs(ms, () => close("findings = 'changed after the close, which is not allowed at all'"))).toMatch(/^HIS33/);
    expect(await rawAs(ms, () => app.query("UPDATE case_review SET kind = 'DEATH' WHERE id = $1", [id]))).toMatch(/^(HIS33|42501)/);
    expect(await rawAs(ms, () => app.query("DELETE FROM case_review WHERE id = $1", [id]))).toMatch(/^42501/);
  });

  it("the due date is 7 days (LAMA, death) or 14 days (referral) from the hospital date of the event: 23:59:59 IST and 00:00:00 IST differ by a day", async () => {
    const [{ a, b, c }] = await rows(
      `SELECT (hospital_date(timestamptz '2026-12-14 18:29:59+00') + 7)::text AS a, (hospital_date(timestamptz '2026-12-14 18:30:00+00') + 7)::text AS b,
              (hospital_date(timestamptz '2026-12-14 18:30:00+00') + 14)::text AS c`,
    );
    expect([a, b, c]).toEqual(["2026-12-21", "2026-12-22", "2026-12-29"]);
  });

  it("a case is opened only for a record of the same patient, department and time, and never by a hand-written insert for another kind", async () => {
    const rec = await lamaCase();
    const bad = await rawAs(ms, () =>
      app.query(
        `INSERT INTO case_review (kind, status, patient_id, department_id, end_record_id, event_at, due_date, medico_legal)
         SELECT 'DEATH', 'OPEN', patient_id, department_id, end_record_id, event_at, due_date, false FROM case_review WHERE end_record_id = $1`,
        [rec.id],
      ),
    );
    expect(bad).toMatch(/^(HIS33|23505)/);
  });
});
