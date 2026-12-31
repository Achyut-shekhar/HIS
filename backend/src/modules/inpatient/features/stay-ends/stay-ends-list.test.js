// The Stay ends page and the Discharges board's other ways a stay ends (slice 25, E11, E14): every LAMA, death and absconding with its steps, scoped per reader, the MS
// acknowledgement, the views and filters, and a LAMA recorded and not yet left listed on the board with Patient left for the nurse of the unit. Synthetic data.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { IP, backdateArrival, cashWardPatient, careWorld, key } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let ms;
let records;
let witness;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  records = await loginAs(ctx, { roles: ["medical_records"] });
  witness = (await ownerExec("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [w.resident.user?.id ?? w.resident.userId])).rows[0].id;
}, 300_000);
afterAll(async () => {
  await ctx.close();
});

const ok = (res, status = 201) => {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
async function patient() {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, 0.1);
  ctx.clock.set(new Date());
  return admission;
}
const lama = (a) =>
  w.doctor.browser.post(
    `${IP}/admissions/${a.id}/lama`,
    {
      counsellingDone: true, counselledById: null, risksExplained: "Explained that leaving now risks worsening of the infection and need for ventilation.", reasonCategory: "FINANCIAL",
      reasonText: "Family cannot stay", formSignedBy: "RELATIVE", patientUnableToSign: false, signerName: "Test Relative", signerRelation: "SON", witnessStaffId: witness,
      formSignedAt: new Date().toISOString(), paperFormNo: null,
    },
    key(),
  );
const abscond = (a) =>
  w.nurseA.browser.post(
    `${IP}/admissions/${a.id}/absconding`,
    {
      noticedAt: new Date().toISOString(), lastSeenAt: new Date(Date.now() - 600_000).toISOString(), searchDone: "Searched the ward, canteen and gate with security.",
      msInformedAt: new Date().toISOString(), relativesInformed: false, relativeName: null, relativeRelation: null, relativeInformedAt: null, securityInformed: true,
      policeInformed: false, policeStation: null, policeReference: null, policeNotInformedReason: "Not a medico-legal case; family to inform",
    },
    key(),
  );
const die = (a) =>
  w.doctor.browser.post(
    `${IP}/admissions/${a.id}/death`,
    {
      timeOfDeath: new Date().toISOString(), resuscitationAttempted: false, resuscitationNote: null, medicoLegal: false, medicoLegalNote: null,
      cause: { immediate: { text: "Septic shock", interval: "2 days" }, antecedentB: null, antecedentC: null, otherConditions: null, mannerOfDeath: "NATURAL" },
    },
    key(),
  );
const rowOf = async (login, id, path = "/stay-ends") => (await login.browser.get(`${IP}${path}`)).body.rows?.find((r) => r.endRecordId === id);

describe("the Stay ends page", () => {
  it("lists a recorded LAMA, an absconding and a death with their steps, scoped: the department's doctor, the unit's nurse and hospital-wide readers see them, another department and unit do not", async () => {
    const a = await patient();
    const b = await patient();
    const c = await patient();
    const la = ok(await lama(a)).endRecord;
    const ab = ok(await abscond(b)).endRecord;
    const de = ok(await die(c)).endRecord;
    for (const reader of [ms, records, w.doctor, w.nurseA]) {
      const res = await reader.browser.get(`${IP}/stay-ends`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ view: "RECENT", refreshSeconds: 60 });
      for (const rec of [la, ab, de]) expect(res.body.rows.find((r) => r.endRecordId === rec.id), `${rec.kind} for a reader`).toBeDefined();
    }
    for (const nobody of [w.stranger, w.nurseB]) {
      const res = await nobody.browser.get(`${IP}/stay-ends`);
      expect(res.status).toBe(200);
      for (const rec of [la, ab, de]) expect(res.body.rows.find((r) => r.endRecordId === rec.id)).toBeUndefined();
    }
    expect((await w.o.cashier.browser.get(`${IP}/stay-ends`)).status).toBe(200);
    expect((await w.desk.browser.get(`${IP}/stay-ends`)).status).toBe(403);

    const lamaRow = await rowOf(ms, la.id);
    expect(lamaRow).toMatchObject({ kind: "LAMA", status: "RECORDED", openSteps: ["LEFT"], acknowledged: null, registrarDueDate: null, registrarState: null, medicoLegal: false, ipNo: a.admissionNo });
    expect(lamaRow.patient.uhid).toBeTruthy();
    const abRow = await rowOf(ms, ab.id);
    expect(abRow).toMatchObject({ kind: "ABSCONDED", status: "ENDED", acknowledged: false, openSteps: ["MS_ACKNOWLEDGED"], youCan: { acknowledge: true, openRecord: true } });
    expect((await rowOf(records, ab.id)).youCan.acknowledge).toBe(false);
    const deRow = await rowOf(records, de.id);
    expect(deRow).toMatchObject({ kind: "DEATH", status: "RECORDED", registrarState: "DUE" });
    expect(deRow.registrarDueDate).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(deRow.steps.map((s) => s.code)).toEqual(["CERTIFICATE_SIGNED", "SUMMARY_SIGNED", "RELATIVES_INFORMED", "BODY_LEFT_WARD", "BODY_HANDED_OVER", "REGISTRAR_REPORTED"]);
    expect(deRow.steps.find((s) => s.code === "REGISTRAR_REPORTED")).toMatchObject({ done: false, dueDate: deRow.registrarDueDate, overdue: false });
    expect(deRow.openSteps).toHaveLength(6);

    // filters
    const deaths = (await ms.browser.get(`${IP}/stay-ends?kind=DEATH`)).body.rows;
    expect(deaths.every((r) => r.kind === "DEATH")).toBe(true);
    expect(deaths.find((r) => r.endRecordId === de.id)).toBeDefined();
    const inUnit = (await ms.browser.get(`${IP}/stay-ends?unitId=${w.wardB.id}`)).body.rows;
    expect(inUnit.find((r) => r.endRecordId === la.id)).toBeUndefined();
    const dept = (await ms.browser.get(`${IP}/stay-ends?departmentId=${w.otherDepartment.id}`)).body.rows;
    expect(dept.find((r) => r.endRecordId === la.id)).toBeUndefined();
    expect((await ms.browser.get(`${IP}/stay-ends?view=ALL`)).status).toBe(422);
    expect((await ms.browser.get(`${IP}/stay-ends?patientId=${a.id}`)).status).toBe(422);

    // the MS acknowledges: the absconding leaves the Open view and stays in the recent one
    ok(await ms.browser.post(`${IP}/end-records/${ab.id}/ms-acknowledge`, { version: ab.version, note: null }), 200);
    expect(await rowOf(ms, ab.id, "/stay-ends?view=OPEN")).toBeUndefined();
    expect(await rowOf(ms, ab.id)).toMatchObject({ acknowledged: true, openSteps: [] });
    expect(await rowOf(ms, la.id, "/stay-ends?view=OPEN")).toBeDefined();
  });

  it("does not list a withdrawn LAMA", async () => {
    const a = await patient();
    const la = ok(await lama(a)).endRecord;
    ok(await w.doctor.browser.post(`${IP}/end-records/${la.id}/withdraw`, { version: la.version, reason: "The family decided to stay for treatment" }), 200);
    expect(await rowOf(ms, la.id)).toBeUndefined();
  });
});

describe("the Discharges board", () => {
  it("lists a LAMA recorded and not yet left with its kind and Patient left for the unit's nurse only; after the departure it is listed as left today", async () => {
    const a = await patient();
    const la = ok(await lama(a)).endRecord;
    const find = (body) => body.rows.find((r) => r.admissionId === a.id);
    const nurse = find((await w.nurseA.browser.get(`${IP}/discharges`)).body);
    expect(nurse).toMatchObject({ endKind: "LAMA", endRecordId: la.id, youCan: { recordLeft: true, recordDeparture: false } });
    expect(find((await w.nurseB.browser.get(`${IP}/discharges`)).body)).toBeUndefined();
    expect(find((await w.doctor.browser.get(`${IP}/discharges`)).body)).toMatchObject({ endKind: "LAMA", youCan: { recordLeft: false } });
    ok(await w.nurseA.browser.post(`${IP}/end-records/${la.id}/departure`, { version: la.version }), 200);
    const left = find((await w.nurseA.browser.get(`${IP}/discharges?view=LEFT_TODAY`)).body);
    expect(left).toMatchObject({ endKind: "LAMA", youCan: { recordLeft: false } });
    expect(left.left).not.toBeNull();
  });
});
