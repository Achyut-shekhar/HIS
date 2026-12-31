// Ward care fixtures (slice 19): the inpatient world plus a resident and a stranger doctor, heads of department, an orderable lab
// test and imaging study, and admissions received in the ward on a panel (no deposit) or on cash (with a deposit).
import { randomUUID } from "node:crypto";
import { approvedTariffs, loginAs, ownerClient, ownerExec } from "./helpers.js";
import { labWorld } from "./lab-fixtures.js";
import { ensureBeds } from "#modules/inpatient/index.js";
import { IP, allot, key, receive, ipWorld, startAdmission, waitingRequest } from "./inpatient-fixtures.js";
import { createOpdDepartment, doctorIn } from "./opd-fixtures.js";

export { IP, key };
export const BILLING = "/api/v1/billing";

/** ipWorld and: resident (a second doctor of the department), stranger (a doctor of another department), hod / hodOther, lw (lab world), tests (lab services by key). */
export async function careWorld(ctx) {
  const w = await ipWorld(ctx);
  const otherDepartment = await createOpdDepartment(ctx.prisma);
  // Lab tests that are set up (a Laboratory service with no definition cannot be ordered), priced on cash by the lab world and on the panel here.
  const lw = await labWorld(ctx, w.o, { only: ["cbc", "esr", "fbs", "tsh"] });
  await approvedTariffs(
    ctx,
    Object.values(lw.services).map((t) => ({ priceListCode: w.o.panel.code, serviceCode: t.code, amountPaise: 24_000 })),
  );
  // Many more general beds in ward A: every patient of a test gets a fresh one (nextBed).
  const tag = randomUUID().slice(0, 5).toUpperCase();
  await ensureBeds(ctx.prisma, [{ unitId: w.wardA.id, bedClass: "GENERAL", codes: Array.from({ length: 60 }, (_, i) => `${tag}-W${i + 1}`) }]);
  const spare = (await ownerExec("SELECT b.id::text AS id FROM bed b WHERE b.unit_id = $1 AND b.code LIKE $2 ORDER BY b.code", [w.wardA.id, `${tag}-W%`])).rows.map((r) => r.id);
  return {
    ...w,
    nextBed: () => {
      const id = spare.shift();
      if (!id) throw new Error("careWorld: out of spare beds");
      return id;
    },
    otherDepartment,
    resident: await doctorIn(ctx, w.o.department.id),
    stranger: await doctorIn(ctx, otherDepartment.id),
    hod: await loginAs(ctx, { roles: ["head_of_department"], departmentId: w.o.department.id }),
    hodOther: await loginAs(ctx, { roles: ["head_of_department"], departmentId: otherDepartment.id }),
    lw,
    tests: lw.services,
  };
}

/** Marks the allergy list of the admission's patient reviewed on its encounter, as `browser` (a doctor of the department). */
export async function reviewAdmission(browser, admission) {
  const patientId = admission.patient.id;
  const g = await browser.get(`/api/v1/patients/${patientId}/allergies?visitId=${admission.encounterId}`);
  let digest = g.body.listDigest;
  if (g.body.state === "UNKNOWN") {
    const nk = await browser.post(`/api/v1/patients/${patientId}/allergies/none-known`, { version: g.body.version });
    digest = nk.body.allergies.listDigest;
  }
  const rev = await browser.post(`${IP}/admissions/${admission.id}/allergy-review`, { listDigest: digest }, key());
  if (rev.status !== 201) throw new Error(`reviewAdmission -> ${rev.status} ${JSON.stringify(rev.body)}`);
  return rev.body.review;
}

/** A panel admission received in a fresh bed of ward A: { admission, patient }, the allergy list reviewed by the consultant. */
export async function wardPatient(ctx, w, { review = true } = {}) {
  const { requestId, patient } = await waitingRequest(ctx, w);
  const a = await startAdmission(w, requestId, { panel: true });
  const allotted = await allot(w, a, w.nextBed());
  const out = await receive(w.nurseA, allotted);
  if (review) await reviewAdmission(w.doctor.browser, out.admission);
  return { admission: out.admission, patient };
}

/** A cash admission with a deposit, received in a fresh bed of ward A: { admission, patient }, the allergy list reviewed. */
export async function cashWardPatient(ctx, w) {
  const { requestId, patient } = await waitingRequest(ctx, w);
  const a = await startAdmission(w, requestId, { panel: false });
  const dep = await w.o.cashier.browser.post(`${BILLING}/deposits`, { admissionId: a.id, amountPaise: 900_000, mode: "CASH", reference: null }, key());
  if (dep.status !== 201) throw new Error(`cashWardPatient deposit -> ${dep.status} ${JSON.stringify(dep.body)}`);
  const allotted = await allot(w, a, w.nextBed());
  const out = await receive(w.nurseA, allotted);
  await reviewAdmission(w.doctor.browser, out.admission);
  return { admission: out.admission, patient };
}

export const items = (...services) => ({ items: services.map((s) => ({ serviceId: s.id, priority: "ROUTINE", note: null })) });
export const place = (browser, admissionId, body, headers = key()) => browser.post(`${IP}/admissions/${admissionId}/orders`, body, headers);

/**
 * Moves the times of an IN_WARD admission (and its open bed stay) back by `hours`, as the database owner with the two admission guards
 * off, so a test can write observations taken "an hour ago" without their being before the patient reached the ward. Only the history of
 * the admission changes; everything the test then writes goes through the real API and guards.
 */
export async function backdateArrival(admission, hours) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await c.query("ALTER TABLE admission DISABLE TRIGGER admission_guard");
    await c.query("ALTER TABLE bed_stay DISABLE TRIGGER bed_stay_guard");
    const h = `${Number(hours)} hours`;
    await c.query("UPDATE admission SET started_at = started_at - $2::interval, allotted_at = allotted_at - $2::interval, ward_arrived_at = ward_arrived_at - $2::interval WHERE id = $1::uuid", [admission.id, h]);
    await c.query("UPDATE bed_stay SET started_at = started_at - $2::interval WHERE admission_id = $1::uuid AND ended_at IS NULL", [admission.id, h]);
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await c.query("ALTER TABLE bed_stay ENABLE TRIGGER bed_stay_guard");
    await c.query("ALTER TABLE admission ENABLE TRIGGER admission_guard");
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}
