// Demo OPD dispenses for his_dev (spec slice 8, section 6). Only the demo seed (demo-seed.js) calls this,
// after the prescriptions and the demo stock. Everything goes through the real services as the demo users:
//   1 the clean prescription (the metformin line has no stock): prepared, due at the cashier, one line bounced
//   2 the amoxicillin prescription: prepared, then cancelled with a reason (stock back, charges reversed)
//   3 the high-dose paracetamol prescription: paid at the cashier and handed over
//   4 a new cash visit with cefixime (Schedule H1): paid and handed over, with its H1 register row
//   5 a new TPA panel visit: handed over with nothing to pay at the counter
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { currentSession, openSession } from "#modules/billing/index.js";
import { cancelDispense, createDispense, handOver, payDispense } from "#modules/pharmacy/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { reviewAllergies } from "../features/consultation/consultation.service.js";
import { signPrescription } from "../features/prescriptions/prescriptions.service.js";
import { stepVisit } from "../features/queue/queue.service.js";
import { payVisit } from "../features/visits/payment.service.js";
import { createVisit } from "../features/visits/visits.service.js";

const DOCTOR = "EMP-1003";
const CONSULTATION = "CONS-GEN";
const TPA = "TPA-ALAKNANDA";

/** Seeds the dispenses. Returns { skipped: true } when a dispense exists, else { skipped: false, dispenses }. */
export async function seedDemoDispenses(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  if ((await prisma.dispense.count()) > 0) return { skipped: true };

  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const [clerk, cashier, doctor, pharmacist] = [await userOf("kavita.rawat"), await userOf("rohit.bisht"), await userOf("anil.joshi"), await userOf("neha.negi")];
  const doctorStaff = await prisma.staff.findUnique({ where: { employeeNo: DOCTOR }, select: { id: true } });
  const department = await prisma.department.findUnique({ where: { code: "MEDICINE" }, select: { id: true } });
  const service = await prisma.billableService.findUnique({ where: { code: CONSULTATION }, select: { id: true } });
  const tpa = await prisma.priceList.findUnique({ where: { code: TPA }, select: { id: true } });
  const drugs = new Map((await prisma.drugItem.findMany({ select: { id: true, code: true } })).map((d) => [d.code, d.id]));
  if (!doctorStaff || !department || !service || !tpa || drugs.size === 0) throw new Error("seedDemoDispenses: the demo staff, services, panels and formulary must be seeded first");

  const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
  if (!(await currentSession(prisma, cashier.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: cashier, idem: idem("billing.cashier_session_open", body), body, today });
  }

  /** A signed prescription today that has a line of this drug (and, when given, this dose): its id and line ids by drug code. */
  async function findRx(code, dose = null) {
    const [rx] = await prisma.$queryRaw`
      SELECT p.id::text AS id FROM prescription p
       WHERE p.status = 'SIGNED' AND p.signed_at::date >= ${today}::date - 1
         AND EXISTS (SELECT 1 FROM prescription_line l JOIN drug_item i ON i.id = l.item_id
                      WHERE l.prescription_id = p.id AND i.code = ${code} AND (${dose}::numeric IS NULL OR l.dose = ${dose}::numeric))
         AND NOT EXISTS (SELECT 1 FROM dispense d WHERE d.prescription_id = p.id)
       ORDER BY p.signed_at LIMIT 1`;
    if (!rx) throw new Error(`seedDemoDispenses: no signed demo prescription with ${code}: run the demo seed from the start`);
    return { id: rx.id, lines: await lineIds(rx.id) };
  }
  async function lineIds(prescriptionId) {
    const rows = await prisma.$queryRaw`
      SELECT l.id::text AS id, i.code FROM prescription_line l JOIN drug_item i ON i.id = l.item_id WHERE l.prescription_id = ${prescriptionId}::uuid`;
    return new Map(rows.map((r) => [r.code, r.id]));
  }

  const dispense = async (rx, lines) => {
    const body = { lines: lines.map(([code, what]) => ({ prescriptionLineId: rx.lines.get(code), ...what })) };
    return (await createDispense({ prisma, ctx: pharmacist, idem: idem("pharmacy.dispense", { id: rx.id, ...body }), id: rx.id, body, today })).dispense;
  };
  const pay = async (d) => {
    const body = { mode: "CASH", reference: null, expectedAmountPaise: d.payment.amountPaise };
    await payDispense({ prisma, ctx: cashier, idem: idem("pharmacy.medicine_payment", { id: d.id, ...body }), id: d.id, body, today });
  };
  const hand = async (d) => {
    const fresh = await prisma.dispense.findUnique({ where: { id: d.id }, select: { version: true } });
    await handOver({ prisma, ctx: pharmacist, id: d.id, body: { version: fresh.version }, today });
  };

  // 1-3: the prescriptions the e-prescription seed made.
  const rx1 = await findRx("MET-500");
  await dispense(rx1, [["PARA-500", { quantity: 15 }], ["CET-10", { quantity: 3 }], ["MET-500", { bounce: { reason: "OUT_OF_STOCK", note: "Next delivery on Monday" } }]]);
  const rx2 = await findRx("AMOX-500");
  const d2 = await dispense(rx2, [["AMOX-500", { quantity: 9 }]]);
  await cancelDispense({ prisma, ctx: pharmacist, id: d2.id, body: { version: d2.version, reason: "Patient did not collect the medicines" }, today });
  const rx3 = await findRx("PARA-500", 3);
  const d3 = await dispense(rx3, [["PARA-500", { quantity: 12 }]]);
  await pay(d3);
  await hand(d3);

  // 4-5: new visits with their own prescriptions.
  const patients = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND p.birth_date <= (${today}::date - interval '30 years')
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
     ORDER BY p.uhid LIMIT 2`;
  if (patients.length < 2) throw new Error("seedDemoDispenses: the demo patients must be seeded first");
  async function consult(patientId, payer) {
    const body = { departmentId: department.id, doctorStaffId: doctorStaff.id, serviceId: service.id, visitType: "NEW", payer };
    const created = await createVisit({ prisma, ctx: clerk, idem: idem("opd.visit_create", { patientId, ...body }), patientId, body, now: at, today, withAmount: true });
    let visit = created.visit;
    if (visit.status === "REGISTERED") {
      const p = { mode: "CASH", reference: null, expectedAmountPaise: visit.fee.amountPaise };
      visit = (await payVisit({ prisma, ctx: cashier, idem: idem("opd.visit_payment", { visitId: visit.id, ...p }), visitId: visit.id, body: p, today, withAmount: true })).visit;
    }
    visit = await stepVisit({ prisma, ctx: doctor, step: "call", staffId: doctorStaff.id, id: visit.id, body: { version: visit.version }, today, withAmount: false });
    const snapshot = await patientAllergySnapshot(prisma, patientId);
    let digest = snapshot.listDigest;
    if (snapshot.state === "UNKNOWN") digest = (await recordNoneKnown({ prisma, ctx: doctor, patientId, body: { version: 0 } })).listDigest;
    const review = { listDigest: digest };
    await reviewAllergies({ prisma, ctx: doctor, idem: idem("opd.allergy_review", { visitId: visit.id, ...review }), visitId: visit.id, staffId: doctorStaff.id, body: review });
    return visit;
  }
  const sign = async (visit, code, over) => {
    const body = {
      lines: [{ itemId: drugs.get(code), dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "BD", durationDays: 5, instructions: null, allergyOverrideReason: null, doseOverrideReason: null, ...over }],
    };
    const out = await signPrescription({ prisma, ctx: doctor, idem: idem("opd.sign_prescription", { visitId: visit.id, ...body }), visitId: visit.id, staffId: doctorStaff.id, body, today });
    return { id: out.prescription.id, lines: await lineIds(out.prescription.id) };
  };
  const v4 = await consult(patients[0].id, { kind: "CASH" });
  const rx4 = await sign(v4, "CEFI-200", { instructions: "Complete the course" });
  const d4 = await dispense(rx4, [["CEFI-200", { quantity: 10 }]]);
  await pay(d4);
  await hand(d4);
  const v5 = await consult(patients[1].id, { kind: "PANEL", priceListId: tpa.id, reference: "ALK-CLAIM-0002" });
  const rx5 = await sign(v5, "PARA-500", { frequency: "TDS", durationDays: 3 });
  const d5 = await dispense(rx5, [["PARA-500", { quantity: 9 }]]);
  await hand(d5);
  return { skipped: false, dispenses: 5 };
}
