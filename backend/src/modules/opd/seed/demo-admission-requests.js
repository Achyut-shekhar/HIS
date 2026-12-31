// More admission requests for the demo (slice 16): the inpatient wards need a waiting request for every admission case of the
// workflows document (Admission 2-8). Only the demo seed (src/demo-seed.js) calls this, after the emergency cases and before the
// inpatient seed. The same real services as seedDemoOutcomes: the clerk registers each visit, the cashier takes the fee, the doctor
// consults, signs the note, records an admission outcome and finishes. Each request carries its own note; nothing is added when the
// first of them is already there.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { currentSession, openSession } from "#modules/billing/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { DEMO_ADMISSION_REQUESTS } from "#modules/inpatient/index.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { reviewAllergies, saveDraft, signNote } from "../features/consultation/consultation.service.js";
import { putOutcome } from "../features/outcome/outcome.service.js";
import { stepVisit } from "../features/queue/queue.service.js";
import { payVisit } from "../features/visits/payment.service.js";
import { createVisit } from "../features/visits/visits.service.js";

const CONSULTATION = "CONS-GEN";

/** Seeds them. Returns { skipped: true } or { skipped: false, requests: [{ key, requestId, patientId }] }. */
export async function seedDemoAdmissionRequests(prisma, { now = () => new Date(), requests: wanted = DEMO_ADMISSION_REQUESTS, soft = false } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM admission_request WHERE note = ${wanted[0].note}`;
  if (n > 0) return { skipped: true };

  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const clerk = await userOf("kavita.rawat");
  const cashier = await userOf("rohit.bisht");
  const doctor = await userOf("anil.joshi");
  const doctorStaff = await prisma.staff.findUnique({ where: { employeeNo: "EMP-1003" }, select: { id: true } });
  const service = await prisma.billableService.findUnique({ where: { code: CONSULTATION }, select: { id: true } });
  const medicine = await prisma.department.findUnique({ where: { code: "MEDICINE" }, select: { id: true } });
  const departments = new Map((await prisma.department.findMany({ select: { id: true, code: true } })).map((d) => [d.code, d.id]));
  const staff = new Map((await prisma.staff.findMany({ select: { id: true, employeeNo: true } })).map((s) => [s.employeeNo, s.id]));
  if (!doctorStaff || !service || !medicine) throw new Error("seedDemoAdmissionRequests: the demo staff, services and departments must be seeded first");

  const patients = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND NOT p.is_unknown AND p.birth_date <= (${today}::date - interval '30 years')
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
       AND NOT EXISTS (SELECT 1 FROM admission_request r WHERE r.patient_id = p.id)
       AND NOT EXISTS (SELECT 1 FROM opd_appointment ap WHERE ap.patient_id = p.id) -- the appointment cases (4.15) hold the top UHIDs: a visit made here would make their check-in refuse
     ORDER BY p.uhid DESC LIMIT ${wanted.length}`;
  if (patients.length < wanted.length) {
    if (soft) return { skipped: true, reason: "NOT_ENOUGH_PATIENTS" };
    throw new Error(`seedDemoAdmissionRequests: ${wanted.length} demo patients without a visit today are needed`);
  }

  const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
  if (!(await currentSession(prisma, cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: cashier, idem: idem("billing.cashier_session_open", body), body, today });
  }

  const requests = [];
  for (const [i, r] of wanted.entries()) {
    const patientId = patients[i].id;
    const body = { departmentId: medicine.id, doctorStaffId: doctorStaff.id, serviceId: service.id, visitType: "NEW", payer: { kind: "CASH" } };
    let visit = (await createVisit({ prisma, ctx: clerk, idem: idem("opd.visit_create", { patientId, ...body }), patientId, body, now: at, today, withAmount: true })).visit;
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
      body: { complaints: "Unwell for several days", history: null, examination: null, advice: null, diagnoses: [{ code: "J06.9", qualifier: null, isPrincipal: true }], version: 0 },
    });
    await signNote({ prisma, ctx: doctor, visitId: visit.id, staffId: doctorStaff.id, body: { version: draft.note.version, amendmentReason: null } });
    const outcome = {
      kind: "ADMISSION",
      version: 0,
      note: null,
      admission: {
        departmentId: departments.get(r.department),
        consultantStaffId: staff.get(r.consultant),
        wardType: r.wardType,
        urgency: r.urgency,
        diagnosisCode: r.code,
        diagnosisText: r.code ? null : r.text,
        note: r.note,
      },
    };
    await putOutcome({ prisma, ctx: doctor, visitId: visit.id, staffId: doctorStaff.id, body: outcome, now: at });
    await stepVisit({ prisma, ctx: doctor, step: "finish", staffId: doctorStaff.id, id: visit.id, body: { version: visit.version }, today, withAmount: false });
    const [req] = await prisma.$queryRaw`SELECT id::text AS id FROM admission_request WHERE patient_id = ${patientId}::uuid AND status = 'REQUESTED'`;
    requests.push({ key: r.key, requestId: req.id, patientId });
  }
  return { skipped: false, requests };
}
