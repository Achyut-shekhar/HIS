// ICU fixtures (slice 23): the ward-care world plus an ICU-kind unit (its nurse, its ICU doctor, a second ICU unit with its nurse) and a ward
// to step down to. A patient in an ICU bed is a ward patient the department doctor transferred there (a held bed, received by the unit's nurse).
import { randomUUID } from "node:crypto";
import { BED_CLASS_SEED, ensureBeds, seedInpatientReference } from "#modules/inpatient/index.js";
import { approvedTariffs, createService, createUnit, loginAs, ownerExec } from "./helpers.js";
import { IP } from "./inpatient-fixtures.js";
import { backdateArrival, careWorld, key, wardPatient } from "./ward-care-fixtures.js";

export { IP, backdateArrival, key };
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
export const staffOf = async (login) => (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [login.user.id]))[0].id;

/** { w (the care world), icuA, icuB, wardC: each { unit, beds, nurse } (icuA also doctor), icuPatient(), wardPatientIn(), moveTo() }. */
export async function icuWorld(ctx) {
  const w = await careWorld(ctx);
  if ((await rows("SELECT 1 FROM billable_service WHERE code = 'BED-ICU'")).length === 0) {
    const svc = await createService(ctx.prisma, { code: "BED-ICU", category: "ACCOMMODATION", name: "Room ICU" });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: svc.code, amountPaise: 1_200_000 }]);
  }
  await seedInpatientReference(ctx.prisma, { seed: { ICU: BED_CLASS_SEED.ICU } });
  const icuA = { unit: await createUnit(ctx.prisma, { kind: "ICU" }) };
  const icuB = { unit: await createUnit(ctx.prisma, { kind: "ICU" }) };
  const wardC = { unit: await createUnit(ctx.prisma, { kind: "WARD" }) };
  const tag = randomUUID().slice(0, 5).toUpperCase();
  await ensureBeds(ctx.prisma, [
    { unitId: icuA.unit.id, bedClass: "ICU", codes: Array.from({ length: 30 }, (_, i) => `${tag}-IA${i + 1}`) },
    { unitId: icuB.unit.id, bedClass: "ICU", codes: Array.from({ length: 4 }, (_, i) => `${tag}-IB${i + 1}`) },
    { unitId: wardC.unit.id, bedClass: "GENERAL", codes: Array.from({ length: 6 }, (_, i) => `${tag}-WC${i + 1}`) },
  ]);
  for (const x of [icuA, icuB, wardC]) x.beds = (await rows("SELECT id::text AS id FROM bed WHERE unit_id = $1 ORDER BY code", [x.unit.id])).map((r) => r.id);
  icuA.nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: icuA.unit.id });
  icuB.nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: icuB.unit.id });
  wardC.nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: wardC.unit.id });
  icuA.doctor = await loginAs(ctx, { roles: ["icu_doctor"], unitId: icuA.unit.id, departmentId: w.otherDepartment.id });
  icuA.doctor.staffId = await staffOf(icuA.doctor);
  icuA.nurse.staffId = await staffOf(icuA.nurse);
  const next = { icuA: 0, icuB: 0, wardC: 0 };
  const world = { w, icuA, icuB, wardC };

  /** The department doctor moves the admission to a bed of `to` (a held bed, received by `nurse`). */
  world.moveTo = async (admission, to, bedId, nurse, wardType) => {
    const tr = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/transfers`, { wardType, unitId: to.unit.id, reason: "Needs a different level of care", urgency: "ROUTINE" }, key());
    if (tr.status !== 201) throw new Error(`transfer request -> ${tr.status} ${JSON.stringify(tr.body)}`);
    const held = await w.desk.browser.post(`${IP}/transfers/${tr.body.transfer.id}/hold`, { bedId, version: tr.body.transfer.version, classDifferenceReason: "The unit the patient needs" });
    if (held.status !== 200) throw new Error(`transfer hold -> ${held.status} ${JSON.stringify(held.body)}`);
    const recv = await nurse.browser.post(`${IP}/transfers/${tr.body.transfer.id}/receive`, { version: held.body.transfer.version, wristbandChecked: true });
    if (recv.status !== 200) throw new Error(`transfer receive -> ${recv.status} ${JSON.stringify(recv.body)}`);
  };
  /** A patient in a fresh bed of `unit` (icuA or icuB), their arrival and unit stay moved back `hours` (default 5): { admission, patient, bedId }. */
  world.icuPatient = async ({ unit = icuA, hours = 5 } = {}) => {
    const { admission, patient } = await wardPatient(ctx, w);
    const bedId = unit.beds[next[unit === icuA ? "icuA" : "icuB"]++];
    await world.moveTo(admission, unit, bedId, unit.nurse, "ICU");
    await backdateArrival(admission, hours);
    return { admission, patient, bedId };
  };
  /** A patient in a ward A bed (arrival moved back 5 hours). */
  world.ward = async () => {
    const { admission, patient } = await wardPatient(ctx, w);
    await backdateArrival(admission, 5);
    return { admission, patient };
  };
  return world;
}
