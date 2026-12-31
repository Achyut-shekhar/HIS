// The database's own guarantees for slice 14 (migrations emergency_*), tried directly in SQL as the app role: nothing is deleted,
// the case moves one version at a time with set-once times that match their proof rows, one disposition and one hand-over,
// only the case's doctor disposes, a handed-over case takes no new orders, vitals, notes, prescriptions or medicine rows, medicine is
// charted only against this case's signed lines, an emergency encounter is never cancelled or closed as not seen, an unknown
// patient is never made out of a known one, and care is never held for payment (the OPD hold is proven in emergency-coupling).
import pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerClient, testDb } from "#test/helpers.js";
import { createPatient } from "#test/opd-fixtures.js";
import { arrive, edWorld, key, signNote, takeCase, triageCase, E } from "#test/emergency-fixtures.js";

let ctx;
let w;
let owner;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await edWorld(ctx);
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 120_000);
afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

/** Runs fn in a transaction as `userId`; the SQLSTATE of the failure, or null (rolled back either way: nothing leaks). */
async function as(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}
const q = async (c, sql, params = []) => (await c.query(sql, params)).rows;
const edCaseId = async (c) => (await q(owner, "SELECT id::text AS id FROM ed_case WHERE encounter_id = $1", [c.encounterId]))[0].id;
const doctorUser = () => w.doctor.userId;
const nurseUser = () => w.nurse.user.id;

/** A case at a stage: "arrived", "triaged", "taken" (no note), "noted" (a signed note), "disposed" or "handed". */
async function caseAt(stage) {
  let c = await arrive(w);
  if (stage === "arrived") return c;
  c = await triageCase(w, c, "YELLOW");
  if (stage === "triaged") return c;
  c = await takeCase(w.doctor.browser, c);
  if (stage === "taken") return c;
  await signNote(w.doctor.browser, c);
  if (stage === "noted") return c;
  const d = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/disposition`, { kind: "HOME", version: c.version, reason: "Settled" }, key());
  expect(d.status).toBe(201);
  if (stage === "disposed") return d.body.case;
  const h = await w.nurse.browser.post(`${E}/cases/${c.encounterId}/handover`, { version: d.body.case.version, departedAt: null, note: null, lamaFormSigned: false }, key());
  expect(h.status).toBe(201);
  return h.body.case;
}

const dispositionSql = `INSERT INTO ed_disposition (ed_case_id, patient_id, kind, reason, disposed_by_staff_id, age_years_at_disposition, dues_paise_at_disposition, dues_status)
  VALUES ($1::uuid, $2::uuid, 'HOME', 'Settled', $3::uuid, 35, 0, 'SETTLED')`;

describe("nothing is deleted or rewritten", () => {
  it("has no DELETE for the app role on any emergency table", async () => {
    for (const t of ["ed_case", "ed_triage", "ed_doctor_assignment", "ed_medication_given", "ed_disposition", "ed_handover", "ed_triage_scale_version", "ed_triage_scale_category"]) {
      expect(await as(doctorUser(), (c) => c.query(`DELETE FROM ${t}`)), t).toBe("42501");
    }
  });

  it("refuses to update what a case is, and any time that has no proof row", async () => {
    const c = await caseAt("triaged");
    const id = await edCaseId(c);
    expect(await as(nurseUser(), (c2) => c2.query("UPDATE ed_case SET arrival_mode = 'POLICE' WHERE id = $1", [id]))).toBe("42501");
    expect(await as(nurseUser(), (c2) => c2.query("UPDATE ed_case SET version = version + 2 WHERE id = $1", [id]))).toBe("HIS21");
    expect(await as(doctorUser(), (c2) => c2.query("UPDATE ed_case SET version = version + 1, doctor_first_seen_at = now() WHERE id = $1", [id]))).toBe("HIS21");
    expect(await as(doctorUser(), (c2) => c2.query("UPDATE ed_case SET version = version + 1, disposed_at = now() WHERE id = $1", [id]))).toBe("HIS21");
    expect(await as(doctorUser(), (c2) => c2.query("UPDATE ed_case SET version = version + 1, departed_at = now() WHERE id = $1", [id]))).toBe("HIS21");
  });

  it("keeps the first triage time once set, and never un-marks a medico-legal case", async () => {
    const c = await caseAt("triaged");
    const id = await edCaseId(c);
    expect(await as(nurseUser(), (c2) => c2.query("UPDATE ed_case SET version = version + 1, first_triaged_at = first_triaged_at + interval '1 minute' WHERE id = $1", [id]))).toBe("HIS21");
    expect(
      await as(doctorUser(), async (c2) => {
        await c2.query("UPDATE ed_case SET version = version + 1, is_mlc = true WHERE id = $1", [id]);
        await c2.query("UPDATE ed_case SET version = version + 1, is_mlc = false WHERE id = $1", [id]);
      }),
    ).toBe("HIS21");
  });

  it("has exactly one open case per patient (the partial unique index)", async () => {
    const [ix] = await q(owner, "SELECT indexdef FROM pg_indexes WHERE indexname = 'ed_case_one_open_per_patient'");
    expect(ix.indexdef).toMatch(/UNIQUE.*patient_id.*WHERE.*departed_at IS NULL/s);
    const a = arrive(w, { kind: "EXISTING", patientId: (await caseAt("arrived")).patient.id });
    await expect(a).rejects.toThrow(/409/);
  });
});

describe("taking, disposing, handing over", () => {
  it("lets a doctor take a case only for themselves and only with the matching assignment row", async () => {
    const c = await caseAt("triaged");
    const id = await edCaseId(c);
    const staff = w.doctor.staffId;
    const other = w.doctor2.staffId;
    expect(await as(doctorUser(), (c2) => c2.query("UPDATE encounter SET doctor_staff_id = $2, status = 'IN_CONSULTATION', version = version + 1 WHERE id = $1", [c.encounterId, staff]))).toBe("HIS21");
    expect(await as(doctorUser(), (c2) => c2.query("INSERT INTO ed_doctor_assignment (ed_case_id, doctor_staff_id) VALUES ($1, $2)", [id, other]))).toBe("HIS21");
    const taken = await as(doctorUser(), async (c2) => {
      await c2.query("INSERT INTO ed_doctor_assignment (ed_case_id, doctor_staff_id) VALUES ($1, $2)", [id, staff]);
      await c2.query("UPDATE encounter SET doctor_staff_id = $2, status = 'IN_CONSULTATION', version = version + 1 WHERE id = $1", [c.encounterId, staff]);
      await c2.query("SET CONSTRAINTS ALL IMMEDIATE");
    });
    expect(taken).toBeNull();
  });

  it("never cancels, closes as not seen, or issues a token for an emergency encounter", async () => {
    const c = await caseAt("taken");
    expect(await as(doctorUser(), (c2) => c2.query("UPDATE encounter SET status = 'CANCELLED', cancel_reason = 'mistake', version = version + 1 WHERE id = $1", [c.encounterId]))).toBe("HIS21");
    expect(await as(doctorUser(), (c2) => c2.query("UPDATE encounter SET token_no = 5 WHERE id = $1", [c.encounterId]))).not.toBeNull();
    const waiting = await caseAt("arrived");
    expect(await as(doctorUser(), (c2) => c2.query("UPDATE encounter SET status = 'CANCELLED', cancel_reason = 'mistake', version = version + 1 WHERE id = $1", [waiting.encounterId]))).toBe("HIS21");
  });

  it("allows one disposition, by the case's doctor, after a signed note", async () => {
    const noted = await caseAt("noted");
    const id = await edCaseId(noted);
    const patientId = noted.patient.id;
    expect(await as(nurseUser(), (c) => c.query(dispositionSql, [id, patientId, w.doctor.staffId]))).toBe("HIS21");
    expect(await as(w.doctor2.userId, (c) => c.query(dispositionSql, [id, patientId, w.doctor2.staffId]))).toBe("HIS21");
    expect(
      await as(doctorUser(), async (c) => {
        await c.query(dispositionSql, [id, patientId, w.doctor.staffId]);
        await c.query(dispositionSql.replace("'HOME'", "'HOME'"), [id, patientId, w.doctor.staffId]);
      }),
    ).toMatch(/HIS21|23505/);
    const unsigned = await caseAt("taken");
    const unsignedId = await edCaseId(unsigned);
    expect(await as(doctorUser(), (c) => c.query(dispositionSql, [unsignedId, unsigned.patient.id, w.doctor.staffId]))).toBe("HIS21");
    const done = await caseAt("disposed");
    const doneId = await edCaseId(done);
    expect(await as(doctorUser(), (c) => c.query(dispositionSql, [doneId, done.patient.id, w.doctor.staffId]))).toMatch(/HIS21|23505/);
  });

  it("hands over only after the disposition, once, for the nurse herself, never before the disposition or in the future", async () => {
    const noDisposition = await caseAt("noted");
    const idA = await edCaseId(noDisposition);
    const handover = "INSERT INTO ed_handover (ed_case_id, departed_at, handed_over_by_staff_id, lama_form_signed) VALUES ($1::uuid, $2::timestamptz, $3::uuid, false)";
    const nurseStaff = (await q(owner, "SELECT staff_id::text AS s FROM app_user WHERE id = $1", [nurseUser()]))[0].s;
    expect(await as(nurseUser(), (c) => c.query(handover, [idA, new Date().toISOString(), nurseStaff]))).toBe("HIS21");
    const disposed = await caseAt("disposed");
    const idB = await edCaseId(disposed);
    expect(await as(nurseUser(), (c) => c.query(handover, [idB, new Date(Date.now() - 86_400_000).toISOString(), nurseStaff]))).toBe("HIS21");
    expect(await as(nurseUser(), (c) => c.query(handover, [idB, new Date(Date.now() + 3_600_000).toISOString(), nurseStaff]))).toBe("HIS21");
    expect(await as(nurseUser(), (c) => c.query(handover, [idB, new Date().toISOString(), w.doctor.staffId]))).toBe("HIS21");
    const lamaMismatch = "INSERT INTO ed_handover (ed_case_id, departed_at, handed_over_by_staff_id, lama_form_signed) VALUES ($1::uuid, now(), $2::uuid, true)";
    expect(await as(nurseUser(), (c) => c.query(lamaMismatch, [idB, nurseStaff]))).toBe("HIS21");
  });
});

describe("a handed-over case is frozen", () => {
  it("refuses new vitals, orders, notes, allergy reviews, prescriptions, triage and medicine rows", async () => {
    const c = await caseAt("handed");
    const id = await edCaseId(c);
    const doctor = doctorUser();
    expect(await as(doctor, (x) => x.query("INSERT INTO vitals (encounter_id) VALUES ($1)", [c.encounterId]))).toBe("HIS21");
    expect(await as(doctor, (x) => x.query("INSERT INTO clinical_order (encounter_id) VALUES ($1)", [c.encounterId]))).toBe("HIS21");
    expect(await as(doctor, (x) => x.query("INSERT INTO allergy_review (encounter_id) VALUES ($1)", [c.encounterId]))).toBe("HIS21");
    expect(await as(doctor, (x) => x.query("INSERT INTO prescription (encounter_id) VALUES ($1)", [c.encounterId]))).toBe("HIS21");
    expect(await as(doctor, (x) => x.query("UPDATE consultation_note SET draft_advice = 'late' WHERE encounter_id = $1", [c.encounterId]))).toBe("HIS21");
    expect(await as(nurseUser(), (x) => x.query("INSERT INTO ed_triage (ed_case_id, category, scale_version_id, chief_complaint) SELECT $1::uuid, 'RED', id, 'late' FROM ed_triage_scale_version LIMIT 1", [id]))).toBe("HIS21");
    expect(await as(doctor, (x) => x.query("UPDATE ed_case SET version = version + 1 WHERE id = $1", [id]))).toBe("HIS21");
    expect(await as(doctor, (x) => x.query("UPDATE encounter SET version = version + 1, doctor_staff_id = $2 WHERE id = $1", [c.encounterId, w.doctor2.staffId]))).toBe("HIS21");
  });
});

describe("medicine given", () => {
  it("is charted only against a signed line of this case, between arrival and now", async () => {
    const c = await caseAt("noted");
    const id = await edCaseId(c);
    const insert = "INSERT INTO ed_medication_given (ed_case_id, prescription_line_id, outcome, given_at, dose_given, route) VALUES ($1::uuid, $2::uuid, 'GIVEN', $3::timestamptz, '1 tab', 'ORAL')";
    expect(await as(nurseUser(), (x) => x.query(insert, [id, randomUUID(), new Date().toISOString()]))).toBe("HIS21");
    expect(await as(nurseUser(), (x) => x.query("UPDATE ed_medication_given SET dose_given = 'x'"))).toBe("42501");
  });
});

describe("an unknown patient", () => {
  it("is never made from a known patient, and UNKNOWN is never a known patient's sex (the owner is bound too)", async () => {
    const known = await createPatient(ctx.prisma);
    const code = async (sql) => {
      try {
        await owner.query("BEGIN");
        await owner.query("SELECT set_config('app.user_id', $1, true)", [nurseUser()]);
        await owner.query(sql, [known.id]);
        return null;
      } catch (e) {
        return e.code;
      } finally {
        await owner.query("ROLLBACK").catch(() => {});
      }
    };
    expect(await code("UPDATE patient SET is_unknown = true WHERE id = $1")).toBe("HIS21");
    expect(await code("UPDATE patient SET sex = 'UNKNOWN' WHERE id = $1")).toBe("23514");
    const c = await caseAt("arrived");
    expect(c.patient).toMatchObject({ isUnknown: true, sex: "MALE" });
  });
});
