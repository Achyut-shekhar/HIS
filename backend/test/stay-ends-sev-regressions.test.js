// Slice 25 verifier findings SEV-1..SEV-7, each failing on the code before the fixes. SEV-2 runs with a small backlog here (SEV_BULK=480 reproduces the 503).
// Adversarial probes of the slice 25 probe fixes (severify). Synthetic data only.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { SETTING_KEYS, setSetting } from "#platform/settings/index.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits } from "#test/helpers.js";
import { createStaffRecord, reauth } from "#test/admin-fixtures.js";
import { bookBody, postBook, weeklySessions } from "#test/appointments-fixtures.js";
import { createPatient } from "#test/opd-fixtures.js";
import { pharmacyWorld } from "#test/pharmacy-fixtures.js";
import { BILLING, IP, backdateArrival, cashWardPatient, careWorld, key } from "#test/ward-care-fixtures.js";
import { inWard } from "#test/inpatient-fixtures.js";
import { ensureBeds } from "#modules/inpatient/index.js";

const APPROVALS = "/api/v1/approvals";
const HOUR = 3_600_000;

let ctx;
let w;
let ph;
let exec;
let head;
let ms;
let records;
let records2;
let coordinator;
let witness;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "silent" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ph = (await pharmacyWorld(ctx)).pharmacist;
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  head = await loginAs(ctx, { roles: ["billing_head"] });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  records = await loginAs(ctx, { roles: ["medical_records"] });
  records2 = await loginAs(ctx, { roles: ["medical_records"] });
  coordinator = await loginAs(ctx, { roles: ["opd_coordinator"] });
  witness = (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [w.resident.user?.id ?? w.resident.userId]))[0].id;
  await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, "2026-11-01"));
  await weeklySessions(coordinator.browser, w.o, hospitalDate(new Date()));
}, 300_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

async function rows(sql, params = []) {
  return (await ownerExec(sql, params)).rows;
}
const sleep = (n) => new Promise((r) => setTimeout(r, n));
const sync = () => ctx.clock.set(new Date());
const ok = (res, status = 201) => {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const deathBody = (over = {}) => ({
  timeOfDeath: new Date().toISOString(),
  resuscitationAttempted: false,
  resuscitationNote: null,
  cause: { immediate: { text: "Septic shock", interval: "2 days" }, antecedentB: { text: "Pneumonia", interval: "5 days" }, antecedentC: null, otherConditions: null, mannerOfDeath: "NATURAL" },
  medicoLegal: false,
  medicoLegalNote: null,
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
async function patient(hours = 0.1) {
  const { admission, patient: p } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, hours);
  sync();
  return { ...admission, patientRow: p };
}
const patientOf = async (a) => (await rows("SELECT patient_id::text AS id FROM admission WHERE id = $1", [a.id]))[0].id;
const die = (a, who = w.doctor, over = {}) => who.browser.post(`${IP}/admissions/${a.id}/death`, deathBody(over), key());
async function approveAsHead(id) {
  expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
  const hash = (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
  return head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: hash });
}
async function mergeInto(survivorId, mergedId) {
  const preview = ok(await records.browser.post("/api/v1/patients/merge-preview", { survivorId, mergedId }), 200).preview;
  const versionOf = async (id) => (await rows("SELECT version FROM patient WHERE id = $1", [id]))[0].version;
  const p = ok(
    await records.browser.post(
      "/api/v1/patients/merges",
      {
        survivorId,
        mergedId,
        survivorVersion: await versionOf(survivorId),
        mergedVersion: await versionOf(mergedId),
        reason: "Same person, registered twice",
        acknowledgedWarnings: preview.clashes.filter((c) => !c.blocking).map((c) => c.code),
      },
      key(),
    ),
  );
  const hash = (await records2.browser.get(`${APPROVALS}/${p.requestId}`)).body.request.payloadHash;
  return records2.browser.post(`${APPROVALS}/${p.requestId}/approve`, { expectedPayloadHash: hash });
}

describe("SEV-1 (SE-M2 half left open): a refund approved while the patient was alive, paid after the death", () => {
  it("is not paid without the named relative it is paid to", async () => {
    const a = await patient();
    ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/discharge-advice`, { expectedDepartureAt: new Date(Date.now() + 3 * HOUR).toISOString(), note: null }, key()));
    ok(await ph.browser.post(`${IP}/admissions/${a.id}/discharge-clearances/pharmacy`, {}, key()));
    const bill = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final`, {}, key())).bill;
    const req = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, note: null }, key()));
    expect(req.refunds.length).toBeGreaterThan(0);
    for (const r of req.approvalRequests) expect((await approveAsHead(r.id)).status).toBe(200); // approved while the patient is alive: right
    ok(await die(a)); // the patient dies before the cashier pays
    const paid = [];
    for (const r of req.refunds) paid.push(await w.o.cashier.browser.post(`${BILLING}/refunds/${r.id}/pay`, { version: 1, mode: "CASH", reference: null }, key()));
    const paidToNobody = await rows(
      `SELECT f.id::text AS id FROM billing_refund f JOIN receipt r ON r.id = f.receipt_id JOIN admission x ON x.encounter_id = r.encounter_id
        WHERE x.id = $1::uuid AND f.final_bill_id IS NOT NULL AND f.payee_name IS NULL AND f.status = 'PAID'`,
      [a.id],
    );
    expect(paidToNobody, `pay answered ${paid.map((p) => p.status).join(",")}: a refund paid after the death with no payee`).toEqual([]);
  }, 180_000);
});

describe("SEV-3 (SE-C7 mirror): the kept record is the deceased one, the merged record has a future appointment", () => {
  it("leaves the family of a deceased patient no future booked appointment", async () => {
    const today = hospitalDate(new Date());
    const a = await patient();
    const deadId = await patientOf(a);
    ok(await die(a));
    const other = await createPatient(ctx.prisma);
    ok(await postBook(coordinator.browser, bookBody(w.o, addDays(today, 2), "11:00", { patientId: other.id })));
    const merged = await mergeInto(deadId, other.id);
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    const booked = await rows(
      "SELECT count(*)::int AS n FROM opd_appointment WHERE patient_id = ANY(patient_family_ids($1::uuid)) AND status = 'BOOKED' AND date >= $2::date",
      [deadId, today],
    );
    expect(await rows("SELECT deceased_at FROM patient WHERE id = $1", [deadId]).then((r) => r[0].deceased_at)).not.toBeNull();
    expect(booked[0].n, "a future appointment stays booked for a patient marked deceased").toBe(0);
  }, 180_000);
});

describe("SEV-5 (SE-M4 FOR SHARE): a reschedule of the patient's appointment while the death is recorded", () => {
  it("neither request ends in a deadlock (503 try_again), and nothing stays booked", async () => {
    const today = hospitalDate(new Date());
    const a = await patient();
    const patientId = await patientOf(a);
    const appt = ok(await postBook(coordinator.browser, bookBody(w.o, addDays(today, 3), "09:30", { patientId }))).appointment;
    const tag = randomUUID().replace(/-/g, "").slice(0, 12);
    const lockKey = 880_000_000 + Math.floor(Math.random() * 1_000_000);
    const fn = `probe_hold_${tag}`;
    const trigger = `zz_probe_hold_${tag}`;
    await ownerExec(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(${lockKey}); RETURN NEW; END $$`);
    await ownerExec(
      `CREATE TRIGGER ${trigger} BEFORE UPDATE ON opd_appointment FOR EACH ROW WHEN (NEW.patient_id = '${patientId}'::uuid AND NEW.cancel_kind::text = 'RESCHEDULED') EXECUTE FUNCTION ${fn}()`,
    );
    const holder = await ownerClient();
    const probe = await ownerClient();
    const q = async (sql, params = []) => (await probe.query(sql, params)).rows;
    let moved;
    let died;
    try {
      await holder.query("SELECT pg_advisory_lock($1::bigint)", [lockKey]);
      const reschedule = coordinator.browser.post(
        `/api/v1/opd/appointments/${appt.id}/reschedule`,
        { date: addDays(today, 4), slotStart: "10:00", reason: "Patient asked for another day", version: appt.version },
        { "Idempotency-Key": randomUUID() },
      );
      reschedule.then(() => {}, () => {});
      let waiting = 0;
      for (let i = 0; i < 200 && waiting === 0; i += 1) {
        const [{ n }] = await q("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND objid = $1::oid", [lockKey]);
        waiting = n;
        if (n === 0) await sleep(5);
      }
      expect(waiting, "the reschedule holds the appointment row").toBe(1);
      const death = die(a);
      death.then(() => {}, () => {});
      death.then(() => {}, () => {});
      let blocked = 0;
      for (let i = 0; i < 400 && blocked === 0; i += 1) {
        const [{ n }] = await q("SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND locktype IN ('transactionid', 'tuple')");
        blocked = n;
        if (n === 0) await sleep(5);
      }
      expect(blocked, "the death waits for the appointment row").toBeGreaterThan(0);
      await holder.query("SELECT pg_advisory_unlock($1::bigint)", [lockKey]);
      [moved, died] = await Promise.all([reschedule, death]);
    } finally {
      await holder.end();
      await probe.end();
      await ownerExec(`DROP TRIGGER IF EXISTS ${trigger} ON opd_appointment`);
      await ownerExec(`DROP FUNCTION IF EXISTS ${fn}()`);
    }
    const statuses = { reschedule: `${moved.status} ${moved.body?.code ?? ""}`, death: `${died.status} ${died.body?.code ?? ""}` };
    expect([moved.status, died.status], JSON.stringify(statuses)).not.toContain(503);
  }, 120_000);
});

describe("SEV-2 (SE-C6 withTx and SE-A13 prefilter): the Stay ends page once its backlog reaches a few hundred records", () => {
  it("still answers the hospital-wide reader", async () => {
    const n = Number(process.env.SEV_BULK || 60);
    const tag = randomUUID().slice(0, 5).toUpperCase();
    await ensureBeds(ctx.prisma, [{ unitId: w.wardA.id, bedClass: "GENERAL", codes: Array.from({ length: n }, (_, i) => `${tag}-B${i + 1}`) }]);
    const beds = (await rows("SELECT b.id::text AS id FROM bed b WHERE b.unit_id = $1 AND b.code LIKE $2 ORDER BY b.code", [w.wardA.id, `${tag}-B%`])).map((r) => r.id);
    const [{ c: before }] = await rows("SELECT count(*)::int AS c FROM ip_end_record WHERE status IN ('RECORDED', 'ENDED')");
    for (let i = 0; i < n - before; i += 1) {
      const { admission } = await inWard(ctx, w, beds[i]);
      await backdateArrival(admission, 0.5);
      sync();
      ok(await w.nurseA.browser.post(`${IP}/admissions/${admission.id}/absconding`, abscondBody(), key()));
    }
    const res = await ms.browser.get(`${IP}/stay-ends?view=RECENT`);
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  }, 900_000);
});

describe("SEV-6 (SE-A1, SE-A8): the witness and review-owner pickers in a hospital with more than 500 serving staff", () => {
  it("still offer every serving member of staff the server accepts", async () => {
    for (let i = 0; i < 500; i += 1) await createStaffRecord(ctx.prisma, { fullName: `Aaaa Probe ${String(i).padStart(3, "0")}` });
    const late = await createStaffRecord(ctx.prisma, { fullName: "Zubin Probe Witness" }); // serving: the LAMA and handover guards accept it
    const witnesses = ok(await w.nurseA.browser.get(`${IP}/stay-end-staff?q=Zubin`), 200).staff.map((x) => x.staffId);
    const owners = ok(await ms.browser.get("/api/v1/quality/review-owners?q=Zubin"), 200).staff.map((x) => x.staffId);
    expect({ witnessListed: witnesses.includes(late.id), ownerListed: owners.includes(late.id) }).toEqual({ witnessListed: true, ownerListed: true });
  }, 300_000);
});

describe("SEV-4 (SE-C2 follow-up, left open by the fixer): a merge reversed after the death was voided", () => {
  it("does not bring back a living patient marked Deceased by the voided death", async () => {
    const a = await patient();
    const deadId = await patientOf(a);
    const { endRecord } = ok(await die(a));
    const kept = await createPatient(ctx.prisma);
    expect((await mergeInto(kept.id, deadId)).status).toBe(200);
    const proposed = ok(await w.doctor.browser.post(`${IP}/end-records/${endRecord.id}/death-void`, { version: endRecord.version, reason: "Recorded on the wrong patient by mistake" }, key()));
    expect((await reauth(ctx, ms.browser, ms.user)).status).toBe(204);
    const detail = (await ms.browser.get(`${APPROVALS}/${proposed.approvalRequest.id}`)).body.request;
    ok(await ms.browser.post(`${APPROVALS}/${proposed.approvalRequest.id}/approve`, { expectedPayloadHash: detail.payloadHash }), 200);
    const [{ id: mergeId }] = await rows("SELECT id::text AS id FROM patient_merge WHERE merged_id = $1::uuid", [deadId]);
    const rev = ok(await records.browser.post(`/api/v1/patients/merges/${mergeId}/reversal`, { reason: "Merged in error: two different people" }, key()));
    const hash = (await records2.browser.get(`${APPROVALS}/${rev.requestId}`)).body.request.payloadHash;
    ok(await records2.browser.post(`${APPROVALS}/${rev.requestId}/approve`, { expectedPayloadHash: hash }), 200);
    const [p] = await rows("SELECT status::text AS status, deceased_at FROM patient WHERE id = $1::uuid", [deadId]);
    expect(p.status).toBe("ACTIVE");
    expect(p.deceased_at, "the reactivated record is still marked Deceased by a death that was voided").toBeNull();
  }, 180_000);
});

describe("SEV-7 (SE-C3): a review whose LAMA patient has not left yet", () => {
  it("does not offer Close when the server refuses it", async () => {
    const a = await patient();
    const lamaBody = {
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
    };
    const { endRecord } = ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/lama`, lamaBody, key()));
    const [{ id }] = await rows("SELECT id::text AS id FROM case_review WHERE end_record_id = $1", [endRecord.id]);
    const r = ok(await ms.browser.get(`/api/v1/quality/reviews/${id}`), 200).review;
    const closed = await ms.browser.post(`/api/v1/quality/reviews/${id}/close`, {
      version: r.version,
      meetingDate: hospitalDate(new Date()),
      attendees: "Medical superintendent, quality team",
      findings: "Reviewed the case notes and the counselling record in the committee meeting.",
      deathClassification: null,
      lamaMainReason: "FINANCIAL",
      lamaPreventable: false,
      referralAppropriate: null,
      referralGap: null,
      actions: [],
    });
    expect({ youCanClose: r.youCan.close, closeStatus: closed.status }).not.toEqual({ youCanClose: true, closeStatus: 409 });
  }, 120_000);
});
