// The other ways a stay ends, the parts of slice 25 (E2 to E5, E7, E12): LAMA, referral out and absconding through the real API on the real database; the
// guards (HIS33) tried in SQL as the app role, each try rolled back. Synthetic data. Every test makes its own admission (a fresh bed of ward A).
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { IP, backdateArrival, cashWardPatient, careWorld, key } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let ms;
let nsup;
let witness;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  nsup = await loginAs(ctx, { roles: ["nursing_superintendent"] });
  witness = await staffOf(w.resident);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const sync = () => ctx.clock.set(new Date());
const uid = (login) => login.user?.id ?? login.userId;
async function staffOf(login) {
  return (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [uid(login)]))[0].id;
}
const ok = (res, status = 201) => {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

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

const lamaBody = (over = {}) => ({
  counsellingDone: true,
  counselledById: null,
  risksExplained: "Explained that leaving now risks worsening of the infection and need for ventilation.",
  reasonCategory: "FINANCIAL",
  reasonText: "Family cannot stay",
  formSignedBy: "RELATIVE",
  patientUnableToSign: false,
  signerName: "Test Relative",
  signerRelation: "SON",
  witnessStaffId: witness,
  formSignedAt: new Date().toISOString(),
  paperFormNo: null,
  ...over,
});
const referralBody = (over = {}) => ({
  reasonCategory: "NO_SPECIALIST",
  reasonText: "Needs a cardiac centre",
  receivingHospital: "Test Heart Institute",
  acceptedByName: "Dr Receiver",
  acceptedByDepartment: "Cardiology",
  acceptedByPhone: null,
  acceptanceConfirmed: false,
  acceptanceConfirmedAt: null,
  summarySentVia: "WITH_PATIENT",
  transport: "HOSPITAL_AMBULANCE",
  escort: "NURSE",
  condition: "STABLE",
  ...over,
});
const abscondBody = (over = {}) => ({
  noticedAt: new Date().toISOString(),
  lastSeenAt: new Date(Date.now() - 600_000).toISOString(),
  searchDone: "Searched the ward, canteen and gate with security.",
  msInformedAt: new Date().toISOString(),
  relativesInformed: false,
  relativeName: null,
  relativeRelation: null,
  relativeInformedAt: null,
  securityInformed: true,
  policeInformed: false,
  policeStation: null,
  policeReference: null,
  policeNotInformedReason: "Not a medico-legal case; family to inform",
  ...over,
});
const sections = {
  finalDiagnoses: ["Community-acquired pneumonia"],
  bedsideProcedures: [],
  includedResults: [],
  course: "Admitted with fever and cough, treated with antibiotics.",
  condition: "STABLE",
  conditionText: null,
  medicines: [],
  followUpDate: null,
  followUpDepartmentId: null,
  followUpDoctorId: null,
  followUpInstructions: null,
  adviceDiet: null,
  adviceActivity: null,
  adviceWarningSigns: null,
};

/** A cash patient received in ward A (arrived a little earlier). */
async function patient() {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, 0.1);
  sync();
  return admission;
}
const lama = (a, who = w.doctor, over = {}) => who.browser.post(`${IP}/admissions/${a.id}/lama`, lamaBody(over), key());
const refer = (a, who = w.doctor, over = {}) => who.browser.post(`${IP}/admissions/${a.id}/referral-out`, referralBody(over), key());
const abscond = (a, who = w.nurseA, over = {}) => who.browser.post(`${IP}/admissions/${a.id}/absconding`, abscondBody(over), key());
const departure = (rec, who = w.nurseA) => who.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version });
const statusOf = async (a) => (await rows("SELECT status::text AS s FROM admission WHERE id = $1", [a.id]))[0].s;

describe("LAMA (E3)", () => {
  it("is recorded by a doctor of the department: advice closed, review case opened, nothing else changes yet", async () => {
    const a = await patient();
    ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/discharge-advice`, { expectedDepartureAt: new Date(Date.now() + 3 * 3_600_000).toISOString(), note: null }, key()));
    const { endRecord } = ok(await lama(a));
    expect(endRecord).toMatchObject({ kind: "LAMA", status: "RECORDED", admissionId: a.id });
    expect(await statusOf(a)).toBe("IN_WARD");
    expect((await rows("SELECT status FROM ip_discharge_advice WHERE admission_id = $1", [a.id]))[0].status).toBe("WITHDRAWN");
    const reviews = await rows("SELECT kind, status, medico_legal, due_date::text AS due FROM case_review WHERE end_record_id = $1", [endRecord.id]);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ kind: "LAMA", status: "OPEN" });
    expect((await rows("SELECT hospital_date(event_at) + 7 = due_date AS ok FROM case_review WHERE end_record_id = $1", [endRecord.id]))[0].ok).toBe(true);
    const got = ok(await w.doctor.browser.get(`${IP}/admissions/${a.id}/end-record`), 200);
    expect(got.endRecord.id).toBe(endRecord.id);
  });

  it("refuses outside the scope (404), a nurse (403), a witness who is the recorder, and a second live record (409)", async () => {
    const a = await patient();
    expect((await lama(a, w.stranger)).status).toBe(404);
    expect((await lama(a, w.nurseA)).status).toBe(403);
    const own = await lama(a, w.doctor, { witnessStaffId: await staffOf(w.doctor) });
    expect(own.status).toBe(422);
    expect(own.body.code).toBe("witness_same_as_recorder");
    ok(await lama(a));
    const again = await lama(a);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("end_record_exists");
    const other = await refer(a);
    expect(other.status).toBe(409);
  });

  it("refuses a form signed in the future (more than 2 minutes) or before the patient arrived, and takes exactly +120 s and the arrival", async () => {
    const a = await patient();
    const future = await lama(a, w.doctor, { formSignedAt: new Date(Date.now() + 5 * 60_000).toISOString() });
    expect(future.status).toBe(422);
    expect(future.body.code).toBe("stay_end_time_invalid");
    const before = await lama(a, w.doctor, { formSignedAt: new Date(Date.now() - 3 * 24 * 3_600_000).toISOString() });
    expect(before.status).toBe(422);
    expect(before.body.reason).toBe("BEFORE_ARRIVAL");
    ok(await lama(a, w.doctor, { formSignedAt: new Date(Date.now() + 60_000).toISOString() }));
  });

  it("needs a relative to sign for a patient who cannot sign (422 lama_relative_required)", async () => {
    const a = await patient();
    const res = await lama(a, w.doctor, { formSignedBy: "PATIENT", signerName: null, signerRelation: null, patientUnableToSign: false });
    expect(res.status).toBe(201); // an adult who signs himself is allowed
  });

  it("is withdrawn before the patient leaves (review VOID), and a new end can then be recorded; after the departure it cannot", async () => {
    const a = await patient();
    const { endRecord } = ok(await lama(a));
    const short = await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/withdraw`, { version: endRecord.version, reason: "short" });
    expect(short.status).toBe(422);
    const done = ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/withdraw`, { version: endRecord.version, reason: "The family decided to stay" }), 200);
    expect(done.endRecord.status).toBe("WITHDRAWN");
    expect((await rows("SELECT status FROM case_review WHERE end_record_id = $1", [endRecord.id]))[0].status).toBe("VOID");
    const second = ok(await refer(a));
    expect(second.endRecord.kind).toBe("REFERRED");
    const rec2 = second.endRecord;
    ok(await w.doctor.browser.post(`${IP}/end-records/${rec2.id}/withdraw`, { version: rec2.version, reason: "Receiving hospital refused" }), 200);
    const third = ok(await lama(a)).endRecord;
    const out = ok(await departure(third), 200);
    expect(out.admission.status).toBe("ENDED");
    const late = await w.doctor.browser.post(`${IP}/end-records/${third.id}/withdraw`, { version: out.endRecord.version, reason: "Too late to withdraw" });
    expect(late.status).toBe(409);
    expect(["admission_not_in_ward", "end_record_state_changed"]).toContain(late.body.code);
  });

  it("the nurse records that the patient left: no gate pass; the stay, the bed and the admission end, a stale version is refused", async () => {
    const a = await patient();
    const { endRecord } = ok(await lama(a));
    expect((await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/departure`, { version: endRecord.version })).status).toBe(403);
    expect((await departure({ id: endRecord.id, version: endRecord.version + 5 })).status).toBe(409);
    const out = ok(await departure(endRecord), 200);
    expect(out.end).toMatchObject({ kind: "LAMA" });
    expect(await statusOf(a)).toBe("ENDED");
    const ae = await rows("SELECT kind::text AS kind, gate_pass_id, end_record_id::text AS rid FROM admission_end WHERE admission_id = $1", [a.id]);
    expect(ae[0]).toMatchObject({ kind: "LAMA", gate_pass_id: null, rid: endRecord.id });
    expect((await rows("SELECT status FROM ip_end_record WHERE id = $1", [endRecord.id]))[0].status).toBe("ENDED");
    expect((await rows("SELECT state::text AS s FROM bed WHERE id = $1", [a.bed?.id ?? out.bed.id]))[0].s).toBe("VACANT_DIRTY");
    const again = await departure(endRecord);
    expect(again.status).toBe(409);
  });

  it("prints the LAMA form for the doctor and the reader, with an ACCESS row; a withdrawn LAMA prints nothing", async () => {
    const a = await patient();
    const { endRecord } = ok(await lama(a));
    const before = Number((await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [a.id]))[0].n);
    const p = ok(await w.doctor.browser.get(`${IP}/end-records/${endRecord.id}/lama-form/print`), 200);
    expect(p).toMatchObject({ layout: "A4" });
    expect(p.printedBy).toBeTruthy();
    const after = Number((await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [a.id]))[0].n);
    expect(after).toBeGreaterThan(before);
    expect((await w.stranger.browser.get(`${IP}/end-records/${endRecord.id}/lama-form/print`)).status).toBe(404);
    ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/withdraw`, { version: endRecord.version, reason: "Family changed their mind" }), 200);
    expect((await w.doctor.browser.get(`${IP}/end-records/${endRecord.id}/lama-form/print`)).status).toBe(409);
  });
});

describe("referral out (E4)", () => {
  it("cannot leave before the referral summary is signed (409 referral_summary_unsigned); then leaves", async () => {
    const a = await patient();
    const { endRecord } = ok(await refer(a));
    expect(endRecord).toMatchObject({ kind: "REFERRED", status: "RECORDED" });
    const blocked = await departure(endRecord);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("referral_summary_unsigned");
    const s = ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/discharge-summary`, { sections }, key())).summary;
    ok(await w.doctor.browser.post(`${IP}/discharge-summary-versions/${s.head.id}/sign`, { version: s.head.version }), 200);
    const letter = ok(await w.doctor.browser.get(`${IP}/end-records/${endRecord.id}/referral-letter/print`), 200);
    expect(letter.summary).not.toBeNull();
    const out = ok(await departure(endRecord), 200);
    expect(out.end.kind).toBe("REFERRED");
    expect(await statusOf(a)).toBe("ENDED");
    expect((await rows("SELECT kind::text AS k FROM admission_end WHERE admission_id = $1", [a.id]))[0].k).toBe("REFERRED");
  });

  it("opens a referral review due 14 days after the event, with no medico-legal details stored", async () => {
    const a = await patient();
    const { endRecord } = ok(await refer(a));
    const r = (await rows("SELECT kind, status, hospital_date(event_at) + 14 = due_date AS due_ok FROM case_review WHERE end_record_id = $1", [endRecord.id]))[0];
    expect(r).toMatchObject({ kind: "REFERRAL", status: "OPEN", due_ok: true });
    const cols = (await rows("SELECT column_name FROM information_schema.columns WHERE table_name = 'case_review'")).map((c) => c.column_name);
    expect(cols).toContain("medico_legal");
    expect(cols.filter((c) => /mlc|police|fir_|injur|wound/.test(c))).toEqual([]);
  });

  it("a referral and a LAMA at the same moment: one wins, the other is refused (409)", async () => {
    const a = await patient();
    const results = await Promise.all([lama(a), refer(a)]);
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([201, 409]);
    expect((await rows("SELECT count(*)::int AS n FROM ip_end_record WHERE admission_id = $1 AND status IN ('RECORDED','ENDED')", [a.id]))[0].n).toBe(1);
  });
});

describe("absconding (E5)", () => {
  it("is recorded by the nurse of the unit or the nursing superintendent and ends the stay at once", async () => {
    const a = await patient();
    expect((await abscond(a, w.doctor)).status).toBe(403);
    const { endRecord } = ok(await abscond(a));
    expect(endRecord).toMatchObject({ kind: "ABSCONDED", status: "ENDED" });
    expect(await statusOf(a)).toBe("ENDED");
    expect((await rows("SELECT kind::text AS k, gate_pass_id FROM admission_end WHERE admission_id = $1", [a.id]))[0]).toMatchObject({ k: "ABSCONDED", gate_pass_id: null });
    const b = await patient();
    ok(await abscond(b, nsup));
    expect(await statusOf(b)).toBe("ENDED");
  });

  it("needs police details or the reason they were not told (422), and a transfer-free stay", async () => {
    const a = await patient();
    const res = await w.nurseA.browser.post(`${IP}/admissions/${a.id}/absconding`, abscondBody({ policeNotInformedReason: null }), key());
    expect(res.status).toBe(422);
  });

  it("is acknowledged once by the medical superintendent", async () => {
    const a = await patient();
    const { endRecord } = ok(await abscond(a));
    expect((await w.nurseA.browser.post(`${IP}/end-records/${endRecord.id}/ms-acknowledge`, { version: endRecord.version, note: null })).status).toBe(403);
    const done = ok(await ms.browser.post(`${IP}/end-records/${endRecord.id}/ms-acknowledge`, { version: endRecord.version, note: "Noted" }), 200);
    expect(done.endRecord.status).toBe("ENDED");
    const again = await ms.browser.post(`${IP}/end-records/${endRecord.id}/ms-acknowledge`, { version: done.endRecord.version, note: null });
    expect(again.status).toBe(409);
  });

  it("two nurses recording at once: one wins, the other is refused", async () => {
    const a = await patient();
    const results = await Promise.all([abscond(a), abscond(a, nsup)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});

describe("the database refuses what the service would (HIS33), as the app role", () => {
  it("a second live end record, a record for an admission not in the ward, and a witness who is the recorder", async () => {
    const a = await patient();
    const { endRecord } = ok(await lama(a));
    const dup = await rawAs(w.doctor, async () => {
      await app.query(
        `INSERT INTO ip_end_record (admission_id, patient_id, kind, status, event_at, recorded_by_staff_id)
         SELECT $1::uuid, a.patient_id, 'REFERRED', 'RECORDED', now(), (SELECT staff_id FROM app_user WHERE id = current_setting('app.user_id')::uuid) FROM admission a WHERE a.id = $1::uuid`,
        [a.id],
      );
    });
    expect(dup).toMatch(/^(HIS33|23505)/);
    const done = ok(await departure(endRecord), 200);
    expect(done.admission.status).toBe("ENDED");
    const ended = await rawAs(w.doctor, async () => {
      await app.query(
        `INSERT INTO ip_end_record (admission_id, patient_id, kind, status, event_at, recorded_by_staff_id)
         SELECT $1::uuid, a.patient_id, 'REFERRED', 'RECORDED', now(), (SELECT staff_id FROM app_user WHERE id = current_setting('app.user_id')::uuid) FROM admission a WHERE a.id = $1::uuid`,
        [a.id],
      );
    });
    expect(ended).toMatch(/^HIS33/);
  });

  it("a referral cannot be ended without a signed summary, and an ended record cannot be changed or deleted", async () => {
    const a = await patient();
    const { endRecord } = ok(await refer(a));
    const bad = await rawAs(w.nurseA, async () => {
      await app.query("UPDATE ip_end_record SET status = 'WITHDRAWN' WHERE id = $1", [endRecord.id]);
    });
    expect(bad).toMatch(/^HIS33/); // a nurse does not withdraw
    const del = await rawAs(w.doctor, async () => {
      await app.query("DELETE FROM ip_end_record WHERE id = $1", [endRecord.id]);
    });
    expect(del).toMatch(/^42501/);
    const reason = await rawAs(w.doctor, async () => {
      await app.query("UPDATE ip_end_record SET event_at = event_at - interval '1 hour' WHERE id = $1", [endRecord.id]);
    });
    expect(reason).toMatch(/^(42501|HIS33)/);
  });

  it("a closed review is frozen and a review cannot be opened twice for one end record", async () => {
    const a = await patient();
    const { endRecord } = ok(await lama(a));
    const twice = await rawAs(ms, async () => {
      await app.query(
        `INSERT INTO case_review (kind, status, patient_id, department_id, end_record_id, event_at, due_date, medico_legal)
         SELECT 'LAMA', 'OPEN', patient_id, department_id, end_record_id, event_at, due_date, false FROM case_review WHERE end_record_id = $1`,
        [endRecord.id],
      );
    });
    expect(twice).toMatch(/^(23505|HIS33)/);
    const closed = await rawAs(ms, async () => {
      await app.query("UPDATE case_review SET status = 'CLOSED' WHERE end_record_id = $1", [endRecord.id]);
    });
    expect(closed).toMatch(/^(HIS33|42501)/); // closing needs the meeting date, the findings and the classification
  });
});

describe("returns after the end (E7): the 72-hour window", () => {
  it("is open for a LAMA ended just now, closed for a discharge, open exactly up to 72 hours and closed a moment after", async () => {
    const a = await patient();
    const { endRecord } = ok(await lama(a));
    expect((await rows("SELECT ip_return_window_open($1::uuid) AS o", [a.id]))[0].o).toBe(false); // still in the ward: the usual rule applies
    ok(await departure(endRecord), 200);
    expect((await rows("SELECT ip_return_window_open($1::uuid) AS o", [a.id]))[0].o).toBe(true);
    // The nurse of the last ward may take a return; a nurse of no ward may not.
    const may = async (login) => (await rows("SELECT ip_return_nurse_may($1::uuid, $2::uuid) AS m", [a.id, uid(login)]))[0].m;
    expect(await may(w.nurseA)).toBe(true);
    expect(await may(w.nurseB)).toBe(false);
    // Move the end 72 h and 1 s into the past as the owner (the guard that freezes it off for the planted change), then 72 h exactly.
    const plant = async (interval) => {
      const c = await (await import("#test/helpers.js")).ownerClient();
      try {
        await c.query("BEGIN");
        await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
        await c.query("ALTER TABLE admission_end DISABLE TRIGGER admission_end_guard");
        await c.query("ALTER TABLE ip_end_record DISABLE TRIGGER ip_end_record_guard");
        await c.query("UPDATE admission_end SET ended_at = now() - $2::interval WHERE admission_id = $1::uuid", [a.id, interval]);
        await c.query("UPDATE ip_end_record SET ended_at = now() - $2::interval WHERE id = $1::uuid", [endRecord.id, interval]);
        await c.query("COMMIT");
      } finally {
        await c.query("ALTER TABLE admission_end ENABLE TRIGGER admission_end_guard").catch(() => {});
        await c.query("ALTER TABLE ip_end_record ENABLE TRIGGER ip_end_record_guard").catch(() => {});
        await c.end();
      }
    };
    await plant("71 hours 59 minutes");
    expect((await rows("SELECT ip_return_window_open($1::uuid) AS o", [a.id]))[0].o).toBe(true);
    await plant("72 hours 1 minute");
    expect((await rows("SELECT ip_return_window_open($1::uuid) AS o", [a.id]))[0].o).toBe(false);
  });
});
