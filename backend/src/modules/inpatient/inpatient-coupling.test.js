// Where the inpatient encounter meets the rest of the system (slice 16): the OPD routes refuse it, an emergency admission needs no
// deposit, and the patient merge refuses two records that each have an admission in progress.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { edWorld, takenCase, E as ED } from "#test/emergency-fixtures.js";
import { IP, allot, inWard, ipWorld, key, receive, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { ensureBeds } from "#modules/inpatient/index.js";

let ctx;
let w;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await ipWorld(ctx);
}, 180_000);
afterAll(() => ctx.close());

const sqlOf = async (sql, params) => (await ownerExec(sql, params)).rows;
async function newBed() {
  const code = `C${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  await ensureBeds(ctx.prisma, [{ unitId: w.wardA.id, bedClass: "GENERAL", codes: [code] }]);
  return (await sqlOf("SELECT id::text AS id FROM bed WHERE code = $1", [code]))[0].id;
}

describe("the OPD routes do not move an inpatient encounter", () => {
  it("call-in, finish, cancel and not-seen are refused for a waiting and for an in-ward admission", async () => {
    const started = await startAdmission(w, (await waitingRequest(ctx, w)).requestId, { panel: true });
    const ward = await inWard(ctx, w, await newBed());
    for (const a of [started, ward.admission]) {
      const [enc] = await sqlOf("SELECT version, status::text AS status FROM encounter WHERE id = $1", [a.encounterId]);
      const body = { version: enc.version };
      const opd = "/api/v1/opd/visits";
      const results = [
        await w.doctor.browser.post(`${opd}/${a.encounterId}/call`, body, {}),
        await w.doctor.browser.post(`${opd}/${a.encounterId}/finish`, body, {}),
        await w.o.frontOffice.browser.post(`${opd}/${a.encounterId}/cancel`, { ...body, reason: "Wrong patient" }, {}),
        await w.o.frontOffice.browser.post(`${opd}/${a.encounterId}/not-seen`, { ...body, reason: "Left" }, {}),
      ];
      for (const r of results) expect([409, 404, 422], JSON.stringify(r.body)).toContain(r.status);
      const [after] = await sqlOf("SELECT version, status::text AS status FROM encounter WHERE id = $1", [a.encounterId]);
      expect(after).toEqual(enc); // nothing moved
    }
    // and the OPD queues never list it
    const queues = await w.o.frontOffice.browser.get("/api/v1/opd/queues");
    expect(JSON.stringify(queues.body)).not.toContain(started.encounterId);
  });
});

describe("an emergency admission", () => {
  it("is marked, needs no deposit even in cash, and is allotted once the consent is recorded", async () => {
    const e = await edWorld(ctx);
    const taken = await takenCase(e, { kind: "UNKNOWN", sex: "MALE", ageYears: 40 });
    const d = await e.doctor.browser.post(
      `${ED}/cases/${taken.encounterId}/disposition`,
      {
        kind: "ADMIT",
        version: taken.version,
        reason: "Needs monitoring",
        admission: { departmentId: e.o.department.id, consultantStaffId: e.o.doctor.staffId, wardType: "GENERAL", urgency: "URGENT", diagnosisCode: null, diagnosisText: "Chest pain", note: null },
      },
      key(),
    );
    expect(d.status).toBe(201);
    const a = await startAdmission(w, d.body.case.disposition.admissionRequestId);
    expect(a).toMatchObject({ isEmergency: true, payer: { kind: "CASH" } });
    expect(a.deposit.status).toBe("NOT_NEEDED_EMERGENCY");
    expect(a.blockers).toEqual(["CONSENT_REQUIRED"]);
    const allotted = await allot(w, a, await newBed());
    expect(allotted.status).toBe("ALLOTTED");
    expect((await receive(w.nurseA, allotted)).admission.status).toBe("IN_WARD");
  });
});

describe("patient merge", () => {
  it("refuses two records that each have an admission in progress (BOTH_LIVE_ADMISSION) and allows one", async () => {
    const records = await loginAs(ctx, { roles: ["medical_records"] });
    const one = await startAdmission(w, (await waitingRequest(ctx, w)).requestId, { panel: true });
    const two = await startAdmission(w, (await waitingRequest(ctx, w)).requestId, { panel: true });
    const preview = (a, b) => records.browser.post("/api/v1/patients/merge-preview", { survivorId: a.patient.id, mergedId: b.patient.id });
    const both = await preview(one, two);
    expect(both.status).toBe(200);
    expect(both.body.preview.clashes.filter((c) => c.blocking).map((c) => c.code)).toContain("BOTH_LIVE_ADMISSION");
    await w.desk.browser.post(`${IP}/admissions/${two.id}/cancel`, { version: two.version, reason: "Not needed" }, {});
    const oneSide = await preview(one, two);
    expect(oneSide.body.preview.clashes.map((c) => c.code)).not.toContain("BOTH_LIVE_ADMISSION");
  });
});
