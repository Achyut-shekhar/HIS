// Demo visit outcomes for his_dev (spec slice 7, section 6). Only the demo seed
// (demo-seed.js) calls this, after the prescriptions seed. Everything goes
// through the real services as the demo users (the clerk registers the visit,
// the cashier takes the fee, the doctor consults, signs the note, records the
// outcome and finishes, the admission desk handles requests), so every guard
// and audit row is the real one. Eight finished visits for today, each with a
// different adult patient without a visit today:
//   1 no follow-up needed
//   2 a follow-up tomorrow         3 a follow-up in a week
//   4 a referral to Cardiology (OPEN: the demo has no cardiologist, so no visit is made from it)
//   5 an admission request waiting (routine)   6 an admission request waiting (urgent)
//   7 an admission request the desk recorded as admitted outside the portal (with an IP number)
//   8 an admission request the desk cancelled (the patient declined)
// A follow-up "due today" cannot be planted: a follow-up is after the visit's
// day, and the database stamps today as the day a visit is called in. A visited
// referral needs a second demo doctor in another department with a consultation.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { currentSession, openSession } from "#modules/billing/index.js";
import { cancelRequest, markAdmitted } from "#modules/inpatient/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { reviewAllergies, saveDraft, signNote } from "../features/consultation/consultation.service.js";
import { putOutcome } from "../features/outcome/outcome.service.js";
import { stepVisit } from "../features/queue/queue.service.js";
import { payVisit } from "../features/visits/payment.service.js";
import { createVisit } from "../features/visits/visits.service.js";

const DOCTOR = "EMP-1003";
const CONSULTATION = "CONS-GEN";
const VISIT_COUNT = 8;
const REFERRAL_DEPARTMENT = { code: "CARDIOLOGY", name: "Cardiology" };

/** Seeds the outcomes. Returns { skipped: true } when outcomes already exist, else { skipped: false, visits, followUps, referrals, admissionRequests }. */
export async function seedDemoOutcomes(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  if ((await prisma.visitOutcome.count()) > 0) return { skipped: true };

  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const clerk = await userOf("kavita.rawat");
  const cashier = await userOf("rohit.bisht");
  const doctor = await userOf("anil.joshi");
  const desk = await userOf("manoj.rautela");
  const doctorStaff = await prisma.staff.findUnique({ where: { employeeNo: DOCTOR }, select: { id: true } });
  const department = await prisma.department.findUnique({ where: { code: "MEDICINE" }, select: { id: true } });
  const service = await prisma.billableService.findUnique({ where: { code: CONSULTATION }, select: { id: true } });
  if (!doctorStaff || !department || !service) throw new Error("seedDemoOutcomes: the demo staff, services and departments must be seeded first");
  // A department to refer to (platform data, written as the system user like the demo billing departments).
  await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.department.upsert({ where: { code: REFERRAL_DEPARTMENT.code }, create: REFERRAL_DEPARTMENT, update: {}, select: { id: true } }));
  const cardiology = await prisma.department.findUniqueOrThrow({ where: { code: REFERRAL_DEPARTMENT.code }, select: { id: true } });

  const patients = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND p.birth_date <= (${today}::date - interval '30 years')
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
     ORDER BY p.uhid LIMIT ${VISIT_COUNT}`;
  if (patients.length < VISIT_COUNT) throw new Error("seedDemoOutcomes: the demo patients must be seeded first");

  const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
  if (!(await currentSession(prisma, cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: cashier, idem: idem("billing.cashier_session_open", body), body, today });
  }

  /** A visit with the doctor: registered, fee taken, called in, allergies reviewed, note signed. */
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
    const draft = await saveDraft({
      prisma,
      ctx: doctor,
      visitId: visit.id,
      staffId: doctorStaff.id,
      body: { complaints: "Review of symptoms", history: null, examination: null, advice: null, diagnoses: [{ code: "J06.9", qualifier: null, isPrincipal: true }], version: 0 },
    });
    await signNote({ prisma, ctx: doctor, visitId: visit.id, staffId: doctorStaff.id, body: { version: draft.note.version, amendmentReason: null } });
    return visit;
  }

  /** Records the outcome and finishes the visit; the visit as finished. */
  async function conclude(patientId, outcome) {
    const visit = await consult(patientId);
    await putOutcome({ prisma, ctx: doctor, visitId: visit.id, staffId: doctorStaff.id, body: { version: 0, note: null, ...outcome }, now: at });
    await stepVisit({ prisma, ctx: doctor, step: "finish", staffId: doctorStaff.id, id: visit.id, body: { version: visit.version }, today, withAmount: false });
    return visit;
  }
  const admission = (over) => ({
    kind: "ADMISSION",
    admission: { departmentId: department.id, consultantStaffId: doctorStaff.id, wardType: "GENERAL", urgency: "ROUTINE", diagnosisCode: "J18.9", diagnosisText: null, note: null, ...over },
  });

  await conclude(patients[0].id, { kind: "NONE" });
  await conclude(patients[1].id, { kind: "FOLLOW_UP", followUpDate: addDays(today, 1) });
  await conclude(patients[2].id, { kind: "FOLLOW_UP", followUpDate: addDays(today, 7) });
  await conclude(patients[3].id, { kind: "REFERRAL", referral: { departmentId: cardiology.id, doctorStaffId: null, reason: "Chest discomfort on exertion: cardiology opinion" } });
  await conclude(patients[4].id, admission({ wardType: "GENERAL", note: "Observation and IV antibiotics" }));
  await conclude(patients[5].id, admission({ wardType: "ICU", urgency: "URGENT", diagnosisCode: null, diagnosisText: "Suspected sepsis, needs monitoring" }));
  await conclude(patients[6].id, admission({ wardType: "PRIVATE" }));
  await conclude(patients[7].id, admission({ wardType: "SEMI_PRIVATE", diagnosisCode: "A97.0" }));

  // The admission desk handles the last two on the current process.
  const byPatient = new Map((await prisma.$queryRaw`SELECT id::text AS id, patient_id::text AS "patientId", version FROM admission_request WHERE patient_id = ANY(${[patients[6].id, patients[7].id]}::uuid[])`).map((r) => [r.patientId, r]));
  const admitted = byPatient.get(patients[6].id);
  await markAdmitted({ prisma, ctx: desk, id: admitted.id, body: { version: admitted.version, externalIpNumber: "IP-2026-0001" }, now: at, today });
  const declined = byPatient.get(patients[7].id);
  await cancelRequest({ prisma, ctx: desk, id: declined.id, body: { version: declined.version, reason: "Patient declined admission" }, now: at, today });

  return { skipped: false, visits: VISIT_COUNT, followUps: 2, referrals: 1, admissionRequests: 4 };
}
