// The OPD of today for his_dev, as the workflows document's Front office and OPD 3-4 names it: three doctors in two
// departments (Dr Anil Joshi and Dr Priya Semwal in Medicine, Dr Rajesh Nautiyal in Orthopaedics) and every kind of visit
// the front office, the cashier and the doctors' queues show. Only the demo seed (demo-seed.js) calls this, after the
// extra staff (the two doctors), the extra billing stages (Orthopaedics consultations and the four panels) and the other
// OPD seeds. Everything goes through the real services as the people the workflow names (the front office registers the
// visit, the cashier takes the fee, the doctors call in and finish), so every guard and audit row is the real one.
//
//   Dr Anil Joshi (Medicine)
//     1 cash, new, paid in cash, token                    -> waiting
//     2 cash, new, fee not yet paid                       -> waiting at the cashier, no token
//     3 cash, follow-up, paid by UPI                      -> waiting
//     4 cash, free follow-up (Rs 0)                       -> token at once
//     5 cash, new, paid by card                           -> in consultation
//     6 cash, new, paid in cash, note and outcome signed  -> finished
//   Dr Priya Semwal (Medicine)
//     1 cash, new, paid in cash                           -> waiting
//     2 insurer panel (Himgiri General Insurance), reference
//     3 TPA panel (Alaknanda Health TPA), reference
//     4 the evening consultation, which has no price for her: a charge exception, the visit goes ahead
//     5 cash, follow-up, for the patient of Dr Anil Joshi's first visit (the form shows "Last visit to this department")
//     6 cash, new, cancelled before payment, with its reason
//   Dr Rajesh Nautiyal (Orthopaedics)
//     1 cash, new, paid in cash                           -> waiting
//     2 corporate panel (Rajpur Engineering Works), reference
//     3 state scheme panel (Devbhoomi Arogya Yojana), reference
//     4 cash, new, paid by UPI, note and outcome signed   -> finished
//     5 cash, follow-up, paid by card                     -> in consultation
// The cashier's session is open today with a cash, a card and a UPI receipt (the card and UPI ones with references).
// An earlier day's finished visits cannot be planted: the database stamps the receipt, the call-in and the tariff dates
// with its own clock (see demo-left-open.js), so only today has visits.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { currentSession, openSession } from "#modules/billing/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { reviewAllergies, saveDraft, signNote } from "../features/consultation/consultation.service.js";
import { putOutcome } from "../features/outcome/outcome.service.js";
import { stepVisit } from "../features/queue/queue.service.js";
import { payVisit } from "../features/visits/payment.service.js";
import { cancelVisit, createVisit } from "../features/visits/visits.service.js";

const PATIENTS_NEEDED = 16;

/** Seeds them. Returns { skipped: true } when the second Medicine doctor already has a visit, else { skipped: false, visits, doctors }. */
export async function seedDemoVisits(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);

  const staffOf = async (employeeNo) => {
    const s = await prisma.staff.findUnique({ where: { employeeNo }, select: { id: true } });
    if (!s) throw new Error(`The demo staff ${employeeNo} is missing: run the demo seed from the start`);
    return s.id;
  };
  const priyaStaffId = await staffOf("EMP-1012");
  if ((await prisma.encounter.count({ where: { doctorStaffId: priyaStaffId } })) > 0) return { skipped: true };

  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const clerk = await userOf("kavita.rawat");
  const cashier = await userOf("rohit.bisht");
  const doctors = {
    anil: { ctx: await userOf("anil.joshi"), staffId: await staffOf("EMP-1003"), department: "MEDICINE" },
    priya: { ctx: await userOf("priya.semwal"), staffId: priyaStaffId, department: "MEDICINE" },
    rajesh: { ctx: await userOf("rajesh.nautiyal"), staffId: await staffOf("EMP-1013"), department: "ORTHOPAEDICS" },
  };
  const departments = new Map((await prisma.department.findMany({ where: { code: { in: ["MEDICINE", "ORTHOPAEDICS"] } }, select: { id: true, code: true } })).map((d) => [d.code, d.id]));
  const serviceCodes = ["CONS-GEN", "CONS-FOLLOWUP", "CONS-FREE-FU", "CONS-EVENING", "CONS-ORTHO", "CONS-ORTHO-FU"];
  const services = new Map((await prisma.billableService.findMany({ where: { code: { in: serviceCodes } }, select: { id: true, code: true } })).map((s) => [s.code, s.id]));
  const panelCodes = ["CORP-RAJPUR", "TPA-ALAKNANDA", "INS-HIMGIRI", "GOVT-DAY"];
  const panels = new Map((await prisma.priceList.findMany({ where: { code: { in: panelCodes } }, select: { id: true, code: true } })).map((p) => [p.code, p.id]));
  if (departments.size !== 2 || serviceCodes.some((c) => !services.has(c)) || panels.size !== 4) {
    throw new Error("seedDemoVisits: the departments, consultations and panels must be seeded first");
  }
  // Patients with no visit today, from the end of the register: the other OPD seeds take theirs from the start.
  const patients = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
     ORDER BY p.uhid DESC LIMIT ${PATIENTS_NEEDED}`;
  if (patients.length < PATIENTS_NEEDED) throw new Error(`seedDemoVisits: ${PATIENTS_NEEDED} demo patients without a visit today are needed`);
  const next = (() => {
    let n = 0;
    return () => patients[n++].id;
  })();

  const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
  // The cashier needs an open session to take money.
  if (!(await currentSession(prisma, cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: cashier, idem: idem("billing.cashier_session_open", body), body, today });
  }

  /** The front office starts a visit. */
  async function start(who, patientId, { service, visitType = "NEW", payer = { kind: "CASH" } }) {
    const d = doctors[who];
    const body = { departmentId: departments.get(d.department), doctorStaffId: d.staffId, serviceId: services.get(service), visitType, payer };
    return (await createVisit({ prisma, ctx: clerk, idem: idem("opd.visit_create", { patientId, ...body }), patientId, body, now: at, today, withAmount: true })).visit;
  }
  /** The cashier takes the fee (cash, or card or UPI with a reference). */
  async function pay(visit, mode = "CASH", reference = null) {
    const body = { mode, reference, expectedAmountPaise: visit.fee.amountPaise };
    return (await payVisit({ prisma, ctx: cashier, idem: idem("opd.visit_payment", { visitId: visit.id, ...body }), visitId: visit.id, body, today, withAmount: true })).visit;
  }
  /** The doctor calls the patient in and reviews the allergies. */
  async function callIn(who, visit, patientId) {
    const d = doctors[who];
    const called = await stepVisit({ prisma, ctx: d.ctx, step: "call", staffId: d.staffId, id: visit.id, body: { version: visit.version }, today, withAmount: false });
    const snapshot = await patientAllergySnapshot(prisma, patientId);
    let digest = snapshot.listDigest;
    if (snapshot.state === "UNKNOWN") digest = (await recordNoneKnown({ prisma, ctx: d.ctx, patientId, body: { version: 0 } })).listDigest;
    const review = { listDigest: digest };
    await reviewAllergies({ prisma, ctx: d.ctx, idem: idem("opd.allergy_review", { visitId: visit.id, ...review }), visitId: visit.id, staffId: d.staffId, body: review });
    return called;
  }
  /** Calls in, signs the note, records the outcome and finishes. */
  async function finish(who, visit, patientId, { complaints, diagnosis }) {
    const d = doctors[who];
    const called = await callIn(who, visit, patientId);
    const draft = await saveDraft({
      prisma,
      ctx: d.ctx,
      visitId: visit.id,
      staffId: d.staffId,
      body: { complaints, history: null, examination: null, advice: null, diagnoses: [{ code: diagnosis, qualifier: null, isPrincipal: true }], version: 0 },
    });
    await signNote({ prisma, ctx: d.ctx, visitId: visit.id, staffId: d.staffId, body: { version: draft.note.version, amendmentReason: null } });
    await putOutcome({ prisma, ctx: d.ctx, visitId: visit.id, staffId: d.staffId, body: { version: 0, note: null, kind: "NONE" }, now: at });
    await stepVisit({ prisma, ctx: d.ctx, step: "finish", staffId: d.staffId, id: visit.id, body: { version: called.version }, today, withAmount: false });
  }

  let visits = 0;
  const count = (v) => {
    visits += 1;
    return v;
  };

  // Dr Anil Joshi
  const anil1Patient = next();
  await pay(count(await start("anil", anil1Patient, { service: "CONS-GEN" })));
  count(await start("anil", next(), { service: "CONS-GEN" })); // left at the cashier
  await pay(count(await start("anil", next(), { service: "CONS-FOLLOWUP", visitType: "FOLLOW_UP" })), "UPI", "UPI-4821937650");
  count(await start("anil", next(), { service: "CONS-FREE-FU", visitType: "FOLLOW_UP" }));
  const anil5Patient = next();
  const anil5 = await pay(count(await start("anil", anil5Patient, { service: "CONS-GEN" })), "CARD", "CARD-SLIP-204318");
  await callIn("anil", anil5, anil5Patient);
  const anil6Patient = next();
  const anil6 = await pay(count(await start("anil", anil6Patient, { service: "CONS-GEN" })));
  await finish("anil", anil6, anil6Patient, { complaints: "Fever for three days", diagnosis: "R50.9" });

  // Dr Priya Semwal
  await pay(count(await start("priya", next(), { service: "CONS-GEN" })));
  count(await start("priya", next(), { service: "CONS-GEN", payer: { kind: "PANEL", priceListId: panels.get("INS-HIMGIRI"), reference: "HGI-POL-558201" } }));
  count(await start("priya", next(), { service: "CONS-GEN", payer: { kind: "PANEL", priceListId: panels.get("TPA-ALAKNANDA"), reference: "ALK-CLAIM-0004" } }));
  count(await start("priya", next(), { service: "CONS-EVENING" })); // no price for her: a charge exception, and the visit goes ahead
  await pay(count(await start("priya", anil6Patient, { service: "CONS-FOLLOWUP", visitType: "FOLLOW_UP" })));
  const cancelled = count(await start("priya", next(), { service: "CONS-GEN" }));
  await cancelVisit({ prisma, ctx: clerk, id: cancelled.id, body: { reason: "Patient chose to see another doctor", version: cancelled.version }, today, withAmount: false });

  // Dr Rajesh Nautiyal
  await pay(count(await start("rajesh", next(), { service: "CONS-ORTHO" })));
  count(await start("rajesh", next(), { service: "CONS-ORTHO", payer: { kind: "PANEL", priceListId: panels.get("CORP-RAJPUR"), reference: "RJP-EMP-0007" } }));
  count(await start("rajesh", next(), { service: "CONS-ORTHO", payer: { kind: "PANEL", priceListId: panels.get("GOVT-DAY"), reference: "DAY-CARD-30412" } }));
  const rajesh4Patient = next();
  const rajesh4 = await pay(count(await start("rajesh", rajesh4Patient, { service: "CONS-ORTHO" })), "UPI", "UPI-5093721846");
  await finish("rajesh", rajesh4, rajesh4Patient, { complaints: "Low back pain for two weeks, worse on bending", diagnosis: "M54.5" });
  const rajesh5Patient = next();
  const rajesh5 = await pay(count(await start("rajesh", rajesh5Patient, { service: "CONS-ORTHO-FU", visitType: "FOLLOW_UP" })), "CARD", "CARD-SLIP-204377");
  await callIn("rajesh", rajesh5, rajesh5Patient);

  return { skipped: false, visits, doctors: 3 };
}
