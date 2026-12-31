// Demo OPD prescriptions for his_dev (spec slice 6, section 6). Only the demo
// seed (demo-seed.js) calls this, after the orders seed. Everything goes
// through the real services as the demo users, so every guard and audit row is
// the real one. Four visits for today, each with a different adult patient (30+,
// without a visit today: the doctor takes one
// visit per patient per day):
//   1 a clean prescription (paracetamol, cetirizine) plus a drug with no dose rule (metformin: "No dose rule")
//   2 a penicillin allergy and amoxicillin, signed with the doctor's reason (allergy override)
//   3 paracetamol above the single-dose limit, signed with a reason (dose override)
//   4 an ibuprofen prescription signed and then cancelled with a reason
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { currentSession, openSession } from "#modules/billing/index.js";
import { addAllergy, patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { reviewAllergies } from "../features/consultation/consultation.service.js";
import { cancelPrescription, signPrescription } from "../features/prescriptions/prescriptions.service.js";
import { stepVisit } from "../features/queue/queue.service.js";
import { payVisit } from "../features/visits/payment.service.js";
import { createVisit } from "../features/visits/visits.service.js";

const DOCTOR = "EMP-1003";
const CONSULTATION = "CONS-GEN";
const VISIT_COUNT = 4;

/** Seeds the prescriptions. Returns { skipped: true } when prescriptions already exist, else { skipped: false, visits, prescriptions, lines }. */
export async function seedDemoPrescriptions(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  if ((await prisma.prescription.count()) > 0) return { skipped: true };

  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const clerk = await userOf("kavita.rawat");
  const cashier = await userOf("rohit.bisht");
  const doctor = await userOf("anil.joshi");
  const doctorStaff = await prisma.staff.findUnique({ where: { employeeNo: DOCTOR }, select: { id: true } });
  const department = await prisma.department.findUnique({ where: { code: "MEDICINE" }, select: { id: true } });
  const service = await prisma.billableService.findUnique({ where: { code: CONSULTATION }, select: { id: true } });
  const drugs = new Map((await prisma.drugItem.findMany({ select: { id: true, code: true } })).map((d) => [d.code, d.id]));
  if (!doctorStaff || !department || !service || drugs.size === 0) {
    throw new Error("seedDemoPrescriptions: the demo staff, services and formulary must be seeded first");
  }
  // Adult patients without a visit today (a visit of the doctor per patient per day).
  const patients = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND p.birth_date <= (${today}::date - interval '30 years')
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
     ORDER BY p.uhid LIMIT ${VISIT_COUNT}`;
  if (patients.length < VISIT_COUNT) throw new Error("seedDemoPrescriptions: the demo patients must be seeded first");

  const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
  if (!(await currentSession(prisma, cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: cashier, idem: idem("billing.cashier_session_open", body), body, today });
  }

  async function consult(patientId) {
    const body = { departmentId: department.id, doctorStaffId: doctorStaff.id, serviceId: service.id, visitType: "NEW", payer: { kind: "CASH" } };
    const created = await createVisit({ prisma, ctx: clerk, idem: idem("opd.visit_create", { patientId, ...body }), patientId, body, now: at, today, withAmount: true });
    let visit = created.visit;
    if (visit.status === "REGISTERED") {
      const pay = { mode: "CASH", reference: null, expectedAmountPaise: visit.fee.amountPaise };
      visit = (await payVisit({ prisma, ctx: cashier, idem: idem("opd.visit_payment", { visitId: visit.id, ...pay }), visitId: visit.id, body: pay, today, withAmount: true })).visit;
    }
    visit = await stepVisit({ prisma, ctx: doctor, step: "call", staffId: doctorStaff.id, id: visit.id, body: { version: visit.version }, today, withAmount: false });
    const snapshot = await patientAllergySnapshot(prisma, patientId);
    let digest = snapshot.listDigest;
    if (snapshot.state === "UNKNOWN") digest = (await recordNoneKnown({ prisma, ctx: doctor, patientId, body: { version: 0 } })).listDigest;
    const review = { listDigest: digest };
    await reviewAllergies({ prisma, ctx: doctor, idem: idem("opd.allergy_review", { visitId: visit.id, ...review }), visitId: visit.id, staffId: doctorStaff.id, body: review });
    return visit;
  }

  const line = (code, over) => ({
    itemId: drugs.get(code),
    dose: 1,
    doseUnit: "TABLET",
    route: "ORAL",
    frequency: "TDS",
    durationDays: 3,
    instructions: null,
    allergyOverrideReason: null,
    doseOverrideReason: null,
    ...over,
  });
  const sign = async (visit, lines) => {
    const body = { lines };
    const out = await signPrescription({ prisma, ctx: doctor, idem: idem("opd.sign_prescription", { visitId: visit.id, ...body }), visitId: visit.id, staffId: doctorStaff.id, body, today });
    return out.prescription;
  };

  let prescriptions = 0;
  let lines = 0;
  const done = (rx) => {
    prescriptions += 1;
    lines += rx.lines.length;
    return rx;
  };

  const v1 = await consult(patients[0].id);
  done(await sign(v1, [line("PARA-500", { instructions: "After food" }), line("CET-10", { frequency: "HS" }), line("MET-500", { frequency: "BD", durationDays: 30 })]));

  // A penicillin allergy on the list: amoxicillin matches it.
  const allergy = { substance: "Penicillin", reaction: "Rash", severity: "MODERATE" };
  await addAllergy({ prisma, ctx: doctor, idem: idem("patients.add_allergy", { patientId: patients[1].id, ...allergy }), patientId: patients[1].id, body: allergy });
  const v2 = await consult(patients[1].id);
  done(await sign(v2, [line("AMOX-500", { doseUnit: "CAPSULE", allergyOverrideReason: "Tolerated amoxicillin in 2024; patient counselled" })]));

  const v3 = await consult(patients[2].id);
  done(await sign(v3, [line("PARA-500", { dose: 3, frequency: "BD", doseOverrideReason: "Severe pain; daily total reviewed" })]));

  const v4 = await consult(patients[3].id);
  const rx4 = done(await sign(v4, [line("IBU-400")]));
  await cancelPrescription({ prisma, ctx: doctor, id: rx4.id, staffId: doctorStaff.id, body: { reason: "Patient has gastritis: switched drug", version: rx4.version } });

  return { skipped: false, visits: VISIT_COUNT, prescriptions, lines };
}
