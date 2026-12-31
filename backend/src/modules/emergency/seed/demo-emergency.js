// Demo emergency cases for his_dev (slice 14, E7). Only the demo seed (src/demo-seed.js) calls this, last, after the OPD,
// lab, pharmacy and billing seeds and the emergency staff. Everything goes through the real services as the named people
// (the desk registers, the nurse triages and charts medicines, the doctor takes the case, writes and signs, marks MLC and
// records the disposition, the phlebotomist collects, the pharmacist dispenses), so every guard and audit row is the real one.
// Arrival times are set at registration (the seed's own argument; the API never takes one); every other time is the
// database's clock, so a case that was "taken" is taken at the moment the seed runs.
//
//   A  unknown man (about 35) by the 108 ambulance: RED, with Dr Nitin Bahuguna, MLC (road accident, police told), an urgent
//      CBC collected before it is paid
//   B  YELLOW, waiting for a doctor past its 30-minute target          C  GREEN, triaged, waiting
//   D  an arrival not yet triaged (a new patient)
//   E  RED, admitted to the ICU: the request is on the admission desk's list
//   F  GREEN, sent home and handed over: medicines given (one not given), and a take-home dispense handed over unpaid
//   G  sent to OPD with its referral, handed over               H  LAMA, dues outstanding, handed over
//   I  brought dead (a new patient), handed over                J  referred out, handed over
//   K  arrived yesterday at 23:40, still with Dr Divya Chamoli (also RED, with an MLC of her own: a burn)
//   L  a formerly unknown patient, identified (no other record) and waiting for the doctor
//   M  an unknown woman who the desk found already has a UHID: the UHID is noted on the case, and the merge is proposed from it (slice 15)
// Re-runs add nothing: nothing is added when any emergency case exists.
import { randomUUID } from "node:crypto";
import { identifyPatientRequest } from "@his/shared/contracts/patients";
import { recordVitalsRequest } from "@his/shared/contracts/clinical";
import { addDays, hospitalDate } from "@his/shared/dates";
import { currentSession, openSession } from "#modules/billing/index.js";
import { collectSamples } from "#modules/lab/index.js";
import { reviewAllergies, saveDraft, signNote, placeOrders, signPrescription } from "#modules/opd/index.js";
import { identifyPatient, patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { createDispense, handOver as handOverMedicines } from "#modules/pharmacy/index.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { registerCase } from "../features/cases/cases.service.js";
import { recordDisposition } from "../features/disposition/disposition.service.js";
import { handOver } from "../features/handover/handover.service.js";
import { markMlc } from "../features/mlc/mlc.service.js";
import { recordMedication } from "../features/medication/medication.service.js";
import { takeCase } from "../features/treatment/treatment.service.js";
import { triage } from "../features/triage/triage.service.js";
import { noteExistingRecord } from "../features/cases/note-record.js";

const ALL = Object.freeze({ all: true, units: new Set() });
const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const minutes = (n) => n * 60_000;

/** Seeds the cases. Returns { skipped: true } when a case exists, else { skipped: false, cases: [{ key, encounterId, state }] }. */
export async function seedDemoEmergency(prisma, { now = () => new Date() } = {}) {
  try {
    return await run(prisma, { now });
  } catch (err) {
    // Say which step stopped the seed (codes and field names only, never a value).
    if (err?.code && err?.extra) throw new Error(`seedDemoEmergency stopped: ${err.status} ${err.code} ${err.title} ${JSON.stringify(err.extra.errors ?? [])}`, { cause: err });
    throw err;
  }
}

async function run(prisma, { now }) {
  const at = now();
  const today = hospitalDate(at);
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM ed_case`;
  if (n > 0) return { skipped: true };

  const people = {};
  for (const [key, username] of Object.entries({
    desk: "himani.pokhriyal", nurse: "bhawna.kandwal", nurse2: "rekha.aswal", nitin: "nitin.bahuguna", divya: "divya.chamoli",
    pharmacist: "neha.negi", phlebotomist: "suresh.kunwar", cashier: "rohit.bisht", front: "kavita.rawat",
  })) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    people[key] = { ctx: { userId: u.id, sessionId: null, requestId: null }, staffId: u.staffId };
  }
  const medicine = await prisma.department.findUnique({ where: { code: "MEDICINE" }, select: { id: true } });
  const [anil, priya] = await Promise.all(["EMP-1003", "EMP-1012"].map((e) => prisma.staff.findUnique({ where: { employeeNo: e }, select: { id: true } })));
  const serviceIds = new Map((await prisma.billableService.findMany({ select: { id: true, code: true } })).map((s) => [s.code, s.id]));
  const drugs = new Map((await prisma.drugItem.findMany({ select: { id: true, code: true } })).map((d) => [d.code, d.id]));
  if (!medicine || !anil || !priya || !serviceIds.has("LAB-CBC") || drugs.size === 0) throw new Error("seedDemoEmergency: the demo departments, doctors, services and formulary must be seeded first");

  // The one diagnosis the hospital's demo list lacks for a patient brought dead (title as in the WHO ICD-10 browser; check it before real use).
  await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.icd10Code.upsert({ where: { code: "I46.9" }, create: { code: "I46.9", title: "Cardiac arrest, unspecified", active: true }, update: {}, select: { code: true } }));

  if (!(await currentSession(prisma, people.cashier.ctx.userId)).session) {
    const body = { counterName: "Counter 1", openingFloatPaise: 100_000 };
    await openSession({ prisma, ctx: people.cashier.ctx, idem: idem("billing.cashier_session_open", body), body, today });
  }

  // Known patients: adults with no emergency case, taken from the end of the register so the first patients stay free for the OPD demos.
  const known = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND NOT p.is_unknown AND p.sex IN ('MALE', 'FEMALE') AND p.birth_date <= (${today}::date - interval '18 years')
       AND NOT EXISTS (SELECT 1 FROM ed_case c WHERE c.patient_id = p.id)
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
     ORDER BY p.uhid DESC LIMIT 9`;
  if (known.length < 9) throw new Error("seedDemoEmergency: nine demo patients without a visit today are needed");
  const [pB, pC, pE, pF, pG, pH, pJ, pK, pM] = known.map((k) => k.id);

  const startOfDay = new Date(`${today}T00:00:00+05:30`).getTime();
  // Times are counted back from the database's clock (in a test run inside one transaction that is the transaction's start).
  const [{ t: dbNow }] = await prisma.$queryRaw`SELECT now() AS t`;
  const base = Math.min(at.getTime(), new Date(dbNow).getTime());
  const ago = (min) => new Date(Math.max(base - minutes(min), startOfDay + minutes(1)));
  const cases = [];
  const versionOf = async (id) => (await prisma.$queryRaw`SELECT version FROM ed_case WHERE encounter_id = ${id}::uuid`)[0].version;

  // ---- the steps, each as the person the workflow names
  async function arrive(key, patient, { arrivedAt, mode = "WALK_IN", complaint = null, broughtBy = null }) {
    const body = { patient, arrivalMode: mode, broughtBy, chiefComplaint: complaint, payer: { kind: "CASH" } };
    const out = await registerCase({ prisma, ctx: people.desk.ctx, idem: idem("ed.case_register", body), body, scope: ALL, now: at, today, arrivedAt });
    cases.push({ key, encounterId: out.case.encounterId, patientId: out.case.patient.id });
    return { id: out.case.encounterId, patientId: out.case.patient.id };
  }
  async function triaged(c, category, complaint, vitals = null, nurse = "nurse") {
    const body = { version: await versionOf(c.id), category, chiefComplaint: complaint, vitals: vitals ? recordVitalsRequest.parse(vitals) : null };
    const who = people[nurse];
    await triage({ prisma, ctx: who.ctx, idem: idem("ed.triage", { id: c.id, ...body }), encounterId: c.id, body, scope: ALL, now: at, today, staffId: who.staffId });
  }
  async function take(c, doctor) {
    const who = people[doctor];
    await takeCase({ prisma, ctx: who.ctx, encounterId: c.id, body: { version: await versionOf(c.id), reason: null }, scope: ALL, now: at, today, staffId: who.staffId });
  }
  async function reviewed(c, doctor, { none = true } = {}) {
    const who = people[doctor];
    let snap = await patientAllergySnapshot(prisma, c.patientId);
    // The app asks for an allergy list before orders and prescriptions, so a patient who cannot say is recorded as "no known allergies".
    if (snap.state === "UNKNOWN" && none) snap = await recordNoneKnown({ prisma, ctx: who.ctx, patientId: c.patientId, body: { version: 0 } });
    const body = { listDigest: snap.listDigest };
    await reviewAllergies({ prisma, ctx: who.ctx, idem: idem("opd.allergy_review", { id: c.id, ...body }), visitId: c.id, staffId: who.staffId, body });
  }
  async function signed(c, doctor, complaints, code = "R50.9") {
    const who = people[doctor];
    const draft = await saveDraft({
      prisma, ctx: who.ctx, visitId: c.id, staffId: who.staffId,
      body: { complaints, history: null, examination: null, advice: null, diagnoses: code ? [{ code, qualifier: null, isPrincipal: true }] : [], version: 0 },
    });
    await signNote({ prisma, ctx: who.ctx, visitId: c.id, staffId: who.staffId, body: { version: draft.note.version, amendmentReason: null } });
  }
  async function ordered(c, doctor, codes, priority = "URGENT") {
    const who = people[doctor];
    const body = { items: codes.map((code) => ({ serviceId: serviceIds.get(code), priority })) };
    const out = await placeOrders({ prisma, ctx: who.ctx, idem: idem("opd.place_orders", { id: c.id, ...body }), visitId: c.id, staffId: who.staffId, body, today, withAmount: false });
    return out.orders.items.filter((i) => codes.includes(i.service.code)).map((i) => ({ id: i.id, code: i.service.code }));
  }
  async function prescribed(c, doctor, lines) {
    const who = people[doctor];
    const body = {
      lines: lines.map(([code, over]) => ({ itemId: drugs.get(code), dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "TDS", durationDays: 3, instructions: null, allergyOverrideReason: null, doseOverrideReason: null, ...over })),
    };
    const out = await signPrescription({ prisma, ctx: who.ctx, idem: idem("opd.sign_prescription", { id: c.id, ...body }), visitId: c.id, staffId: who.staffId, body, today });
    const rows = await prisma.$queryRaw`SELECT l.id::text AS id, i.code FROM prescription_line l JOIN drug_item i ON i.id = l.item_id WHERE l.prescription_id = ${out.prescription.id}::uuid`;
    return { id: out.prescription.id, lines: new Map(rows.map((r) => [r.code, r.id])) };
  }
  async function charted(c, nurse, body) {
    const who = people[nurse];
    await recordMedication({ prisma, ctx: who.ctx, idem: idem("ed.medication", { id: c.id, ...body }), encounterId: c.id, body: { givenAt: null, ...body }, scope: ALL, now: at, today, staffId: who.staffId });
  }
  async function marked(c, doctor, details) {
    const who = people[doctor];
    const body = { details };
    await markMlc({ prisma, ctx: who.ctx, idem: idem("ed.mlc_mark", { id: c.id, ...body }), encounterId: c.id, body, scope: ALL, now: at, today, staffId: who.staffId });
  }
  async function disposed(c, doctor, body) {
    const who = people[doctor];
    const full = { version: await versionOf(c.id), ...body };
    await recordDisposition({ prisma, ctx: who.ctx, idem: idem("ed.disposition", { id: c.id, ...full }), encounterId: c.id, body: full, scope: ALL, now: at, today, staffId: who.staffId });
  }
  async function departed(c, nurse, { note = null, lamaFormSigned = false } = {}) {
    const who = people[nurse];
    const body = { version: await versionOf(c.id), departedAt: null, note, lamaFormSigned };
    await handOver({ prisma, ctx: who.ctx, idem: idem("ed.handover", { id: c.id, ...body }), encounterId: c.id, body, scope: ALL, now: at, today, staffId: who.staffId });
  }

  // A. The unknown man from the 108 ambulance.
  const a = await arrive("A", { kind: "UNKNOWN", sex: "MALE", ageYears: 35 }, { arrivedAt: ago(55), mode: "AMBULANCE", complaint: "Road accident, head injury, drowsy", broughtBy: { name: "108 ambulance crew", phone: null, relation: "Ambulance" } });
  await triaged(a, "RED", "Road accident with head injury, drowsy", { pulse: 118, systolic: 92, diastolic: 58, spo2: 91, temperature: { value: 36.4, unit: "C" } });
  await take(a, "nitin");
  await reviewed(a, "nitin");
  const [cbc] = await ordered(a, "nitin", ["LAB-CBC"]);
  await collectSamples({ prisma, ctx: people.phlebotomist.ctx, idem: idem("lab.collect", { id: a.id }), encounterId: a.id, body: { idChecked: true, containers: [{ container: "EDTA", orderItemIds: [cbc.id] }] }, today });
  await marked(a, "nitin", {
    nature: "ROAD_TRAFFIC",
    historyAsTold: "Found beside the road near Haridwar Road by a passer-by; not able to give his name; the ambulance crew say a motorcycle hit him.",
    injuriesNoted: "Contusion over the left temporal region, abrasions on the left forearm and knee, drowsy but opens eyes to voice.",
    policeStation: "Thana Raipur, Dehradun",
    intimatedAt: ago(40).toISOString(),
    intimationMode: "PHONE",
    officerName: "Sub-Inspector Mahipal Rawat",
    gdEntryNo: "GD 0412",
    broughtByPolice: false,
  });

  // B. A known patient, YELLOW, waiting for a doctor past the 30-minute target. C. GREEN, triaged, waiting.
  const b = await arrive("B", { kind: "EXISTING", patientId: pB }, { arrivedAt: ago(50), complaint: "Chest pain for two hours" });
  await triaged(b, "YELLOW", "Chest pain for two hours, sweating", { pulse: 102, systolic: 146, diastolic: 92, spo2: 96 }, "nurse2");
  const c = await arrive("C", { kind: "EXISTING", patientId: pC }, { arrivedAt: ago(20), complaint: "Cut on the hand" });
  await triaged(c, "GREEN", "Cut on the right hand while cutting wood", null, "nurse2");

  // D. An arrival not yet triaged: a new patient.
  await arrive("D", { kind: "NEW", fullName: "Mohan Singh Negi", sex: "MALE", birth: { kind: "AGE", years: 62, months: 0, days: 0 }, mobile: null }, { arrivedAt: ago(5), mode: "WALK_IN", complaint: "Breathless", broughtBy: { name: "Sunita Negi", phone: null, relation: "Wife" } });

  // E. RED, admitted to the ICU: the admission desk's list has it.
  const e = await arrive("E", { kind: "EXISTING", patientId: pE }, { arrivedAt: ago(150), mode: "REFERRED_IN", complaint: "Severe breathlessness" });
  await triaged(e, "RED", "Severe breathlessness, oxygen saturation low", { pulse: 124, systolic: 100, diastolic: 64, spo2: 82 });
  await take(e, "divya");
  await reviewed(e, "divya");
  await signed(e, "divya", "Severe breathlessness with fever for three days", "J18.9");
  await disposed(e, "divya", {
    kind: "ADMIT",
    reason: "Needs ventilator support and monitoring",
    admission: { departmentId: medicine.id, consultantStaffId: anil.id, wardType: "ICU", urgency: "URGENT", diagnosisCode: "J18.9", diagnosisText: null, note: "On oxygen by mask; family told" },
  });

  // F. GREEN, home: medicines given (one not given), a take-home dispense handed over unpaid.
  const f = await arrive("F", { kind: "EXISTING", patientId: pF }, { arrivedAt: ago(110), complaint: "Fever and body ache" });
  await triaged(f, "GREEN", "Fever and body ache for two days", { pulse: 96, temperature: { value: 38.6, unit: "C" } });
  await take(f, "nitin");
  await reviewed(f, "nitin");
  await signed(f, "nitin", "Fever and body ache for two days", "R50.9");
  const rx = await prescribed(f, "nitin", [["PARA-500", { instructions: "After food" }], ["CET-10", { frequency: "HS" }]]);
  await charted(f, "nurse", { outcome: "GIVEN", prescriptionLineId: rx.lines.get("PARA-500"), doseGiven: "500 mg", route: "ORAL" });
  await charted(f, "nurse", { outcome: "NOT_GIVEN", prescriptionLineId: rx.lines.get("CET-10"), notGivenReason: "Patient drowsy after the fever came down; held for the doctor" });
  const dispense = (await createDispense({ prisma, ctx: people.pharmacist.ctx, idem: idem("pharmacy.dispense", { id: rx.id }), id: rx.id, body: { lines: [{ prescriptionLineId: rx.lines.get("PARA-500"), quantity: 9 }, { prescriptionLineId: rx.lines.get("CET-10"), quantity: 3 }] }, today })).dispense;
  await handOverMedicines({ prisma, ctx: people.pharmacist.ctx, id: dispense.id, body: { version: (await prisma.dispense.findUnique({ where: { id: dispense.id }, select: { version: true } })).version }, today });
  await disposed(f, "nitin", { kind: "HOME", reason: "Fever settled; advised fluids and review in OPD if it returns" });
  await departed(f, "nurse", { note: "Went home with her son" });

  // G. Sent to OPD with a referral.
  const g = await arrive("G", { kind: "EXISTING", patientId: pG }, { arrivedAt: ago(100), complaint: "Knee pain after a fall" });
  await triaged(g, "GREEN", "Knee pain after a fall at home", null);
  await take(g, "divya");
  await reviewed(g, "divya");
  await signed(g, "divya", "Knee pain after a fall at home", "M54.5");
  await disposed(g, "divya", { kind: "OPD", reason: "No fracture suspected; needs a review of the knee", referral: { departmentId: medicine.id, doctorStaffId: priya.id } });
  await departed(g, "nurse2");

  // H. LAMA, dues outstanding (the fee is unpaid).
  const h = await arrive("H", { kind: "EXISTING", patientId: pH }, { arrivedAt: ago(130), complaint: "Abdominal pain" });
  await triaged(h, "YELLOW", "Severe abdominal pain", { pulse: 104, systolic: 130, diastolic: 84 });
  await take(h, "nitin");
  await reviewed(h, "nitin");
  await signed(h, "nitin", "Severe abdominal pain with vomiting", "R10.4");
  await disposed(h, "nitin", { kind: "LAMA", reason: "Family wishes to take the patient to another city; risks explained", signedByName: "Bharat Singh Rawat", signedByRelation: "FATHER", witnessStaffId: people.nurse.staffId });
  await departed(h, "nurse", { note: "Left with the family", lamaFormSigned: true });

  // I. Brought dead: a new patient.
  const i = await arrive("I", { kind: "NEW", fullName: "Ramesh Chandra Bhatt", sex: "MALE", birth: { kind: "AGE", years: 71, months: 0, days: 0 }, mobile: null }, { arrivedAt: ago(90), mode: "AMBULANCE", complaint: "Found unresponsive at home", broughtBy: { name: "Girish Bhatt", phone: null, relation: "Son" } });
  await take(i, "divya");
  await reviewed(i, "divya");
  await signed(i, "divya", "Brought unresponsive; no pulse or breath sounds on arrival", "I46.9");
  await disposed(i, "divya", { kind: "DEATH", reason: "Declared dead on arrival", deathAt: ago(85).toISOString(), deathCause: "Cardio-respiratory arrest, brought dead", broughtDead: true });
  await departed(i, "nurse2", { note: "Body handed to the family with the doctor's note" });

  // J. Referred out.
  const j = await arrive("J", { kind: "EXISTING", patientId: pJ }, { arrivedAt: ago(70), mode: "POLICE", complaint: "Fall from a height" });
  await triaged(j, "RED", "Fall from a height, back pain, cannot move the legs", { pulse: 110, systolic: 118, diastolic: 76, spo2: 97 });
  await take(j, "nitin");
  await reviewed(j, "nitin");
  await signed(j, "nitin", "Fall from a height with back pain and weak legs", "M54.5");
  await disposed(j, "nitin", { kind: "REFERRED_OUT", reason: "Needs a spine surgeon not available here", referredTo: "Super-speciality hospital, Dehradun (spine surgery)", transport: "HOSPITAL_AMBULANCE" });
  await departed(j, "nurse");

  // K. Arrived yesterday at 23:40 and still with Dr Divya Chamoli.
  const k = await arrive("K", { kind: "EXISTING", patientId: pK }, { arrivedAt: new Date(`${addDays(today, -1)}T23:40:00+05:30`), mode: "AMBULANCE", complaint: "Burns on the arms" });
  await triaged(k, "RED", "Burns on both arms from a kitchen fire", { pulse: 112, systolic: 124, diastolic: 80 }, "nurse2");
  await take(k, "divya");
  await reviewed(k, "divya");
  await marked(k, "divya", {
    nature: "BURNS",
    historyAsTold: "Says the cooking gas cylinder caught fire at home about 23:15; no one else hurt.",
    injuriesNoted: "Superficial and partial-thickness burns on both forearms, about 12 percent of the body surface.",
    policeStation: "Thana Patel Nagar, Dehradun",
    intimatedAt: ago(10).toISOString(),
    intimationMode: "IN_PERSON",
    officerName: null,
    gdEntryNo: null,
    broughtByPolice: false,
  });

  // L. A formerly unknown patient, now identified.
  const l = await arrive("L", { kind: "UNKNOWN", sex: "FEMALE", ageYears: 28 }, { arrivedAt: ago(35), mode: "WALK_IN", complaint: "Fainted at the bus stand" });
  await triaged(l, "GREEN", "Fainted at the bus stand, now awake", { pulse: 88, systolic: 104, diastolic: 66 });
  const version = (await prisma.patient.findUniqueOrThrow({ where: { id: l.patientId }, select: { version: true } })).version;
  const identify = identifyPatientRequest.parse({
    kind: "NO_OTHER_RECORD",
    version,
    patient: { fullName: "Kavya Joshi", sex: "FEMALE", birth: { kind: "AGE", years: 28, months: 0, days: 0 }, mobile: null, noMobile: true, relative: null, relativePhone: null, email: null, addressLine: null, cityOrVillage: "Dehradun", pinCode: null, legacyMrn: null },
  });
  await identifyPatient({ prisma, ctx: people.desk.ctx, idem: idem("patients.identify", { id: l.patientId, ...identify }), id: l.patientId, body: identify, today, noteExistingRecord });

  // M. An unknown woman whose existing UHID the desk found: noted on the case, ready for the merge (the merge seed proposes it).
  const m = await arrive("M", { kind: "UNKNOWN", sex: "FEMALE", ageYears: 45 }, { arrivedAt: ago(20), mode: "WALK_IN", complaint: "Giddy and confused, brought in by a passer-by" });
  await triaged(m, "YELLOW", "Giddy and confused", { pulse: 96, systolic: 150, diastolic: 92 });
  const existing = await prisma.patient.findUniqueOrThrow({ where: { id: pM }, select: { uhid: true } });
  const mVersion = (await prisma.patient.findUniqueOrThrow({ where: { id: m.patientId }, select: { version: true } })).version;
  const noted = identifyPatientRequest.parse({ kind: "HAS_RECORD", version: mVersion, existingUhid: existing.uhid });
  await identifyPatient({ prisma, ctx: people.desk.ctx, idem: idem("patients.identify", { id: m.patientId, ...noted }), id: m.patientId, body: noted, today, noteExistingRecord });

  return { skipped: false, cases: cases.map((x) => ({ key: x.key, encounterId: x.encounterId })) };
}
