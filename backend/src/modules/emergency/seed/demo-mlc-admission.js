// The emergency case behind the demo's medico-legal death SE-D (slice 25, E13). A new patient (not one of A to M of the emergency seed) is registered, triaged, taken,
// marked MLC (a road accident, police told) and admitted: the admission request that results waits on the admission desk's list, and the inpatient seed
// (seedDemoStayEnds) admits it, so the admission's source is an emergency case marked MLC. Everything goes through the real services as the people the workflow names.
// Re-runs add nothing: the request is found by its note.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { reviewAllergies, saveDraft, signNote } from "#modules/opd/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { registerCase } from "../features/cases/cases.service.js";
import { recordDisposition } from "../features/disposition/disposition.service.js";
import { markMlc } from "../features/mlc/mlc.service.js";
import { takeCase } from "../features/treatment/treatment.service.js";
import { triage } from "../features/triage/triage.service.js";

const ALL = Object.freeze({ all: true, units: new Set() });
const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
/** The note of the admission request the case raises (the inpatient seed finds it by this). */
export const DEMO_MLC_REQUEST_NOTE = "Road traffic collision, head injury under observation; the police have been told";

/** One emergency case marked MLC and admitted: the patient, what was seen, the medico-legal details and the admission's diagnosis code. */
export const DEMO_MLC_CASE = Object.freeze({
  patientName: "Harish Chandra Pant",
  age: 58,
  complaint: "Road accident, head injury",
  triageComplaint: "Road accident with head injury, drowsy",
  diagnosisCode: "R50.9",
  admitReason: "Head injury needs observation and a CT scan",
  note: DEMO_MLC_REQUEST_NOTE,
  details: {
    historyAsTold: "Knocked down by a motorcycle on the Rajpur road; brought by the ambulance crew with the police at the scene.",
    injuriesNoted: "Contusion over the right parietal region, abrasions on the right forearm, drowsy but opens eyes to voice.",
    policeStation: "Thana Rajpur, Dehradun",
    officerName: "Sub-Inspector Ravi Negi",
    gdEntryNo: "GD 0731",
  },
});

/** The second case (slice 26, MR-D): a motorcycle rider thrown on the bypass road, an injury admission that is later discharged. */
export const DEMO_MLC_RECORDS_CASE = Object.freeze({
  patientName: "Prakash Chandra Bisht",
  age: 41,
  complaint: "Road accident, fell from a motorcycle, head and left arm injury",
  triageComplaint: "Motorcycle rider thrown on the bypass road, bleeding scalp wound, left arm pain",
  diagnosisCode: "S06.0",
  admitReason: "Head injury with a scalp wound; observation for 48 hours",
  note: "Motorcycle rider thrown on the bypass road; scalp wound and left forearm injury, observation advised; the police have been told",
  details: {
    historyAsTold: "Rider says a car cut across him on the bypass road and he was thrown off; brought by passers-by; the police reached the hospital.",
    injuriesNoted: "Lacerated wound of the scalp, swelling and tenderness of the left forearm, alert and oriented.",
    policeStation: "Thana Patel Nagar, Dehradun",
    officerName: "Sub-Inspector Anita Rana",
    gdEntryNo: "GD 0845",
  },
});

/** Returns { skipped: true, reason } or { skipped: false, encounterId, patientId }. */
export async function seedDemoMlcAdmission(prisma, { now = () => new Date(), spec = DEMO_MLC_CASE } = {}) {
  try {
    return await run(prisma, { now, spec });
  } catch (err) {
    if (err?.code && err?.extra) throw new Error(`seedDemoMlcAdmission stopped: ${err.status} ${err.code} ${err.title} ${JSON.stringify(err.extra.errors ?? [])}`, { cause: err });
    throw err;
  }
}

async function run(prisma, { now, spec }) {
  const at = now();
  const today = hospitalDate(at);
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM admission_request WHERE note = ${spec.note}`;
  if (n > 0) return { skipped: true, reason: "ALREADY_THERE" };
  const people = {};
  for (const [key, username] of Object.entries({ desk: "himani.pokhriyal", nurse: "bhawna.kandwal", nitin: "nitin.bahuguna" })) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: "NO_DEMO_USER" };
    people[key] = { ctx: { userId: u.id, sessionId: null, requestId: null }, staffId: u.staffId };
  }
  const medicine = await prisma.department.findUnique({ where: { code: "MEDICINE" }, select: { id: true } });
  const anil = await prisma.staff.findUnique({ where: { employeeNo: "EMP-1003" }, select: { id: true } });
  if (!medicine || !anil) return { skipped: true, reason: "NO_DEMO_DOCTOR" };

  const arrivedAt = new Date(at.getTime() - 3 * 3_600_000);
  const body = {
    patient: { kind: "NEW", fullName: spec.patientName, sex: "MALE", birth: { kind: "AGE", years: spec.age, months: 0, days: 0 }, mobile: null },
    arrivalMode: "AMBULANCE",
    broughtBy: { name: "108 ambulance crew", phone: null, relation: "Ambulance" },
    chiefComplaint: spec.complaint,
    payer: { kind: "CASH" },
  };
  const out = await registerCase({ prisma, ctx: people.desk.ctx, idem: idem("ed.case_register", body), body, scope: ALL, now: at, today, arrivedAt });
  const c = { id: out.case.encounterId, patientId: out.case.patient.id };
  const versionOf = async () => (await prisma.$queryRaw`SELECT version FROM ed_case WHERE encounter_id = ${c.id}::uuid`)[0].version;
  const triageBody = { version: await versionOf(), category: "RED", chiefComplaint: spec.triageComplaint, vitals: { pulse: 108, systolic: 138, diastolic: 86, spo2: 94, temperature: { value: 36.8, unit: "C" } } };
  await triage({ prisma, ctx: people.nurse.ctx, idem: idem("ed.triage", { id: c.id, ...triageBody }), encounterId: c.id, body: triageBody, scope: ALL, now: at, today, staffId: people.nurse.staffId });
  await takeCase({ prisma, ctx: people.nitin.ctx, encounterId: c.id, body: { version: await versionOf(), reason: null }, scope: ALL, now: at, today, staffId: people.nitin.staffId });
  let snap = await patientAllergySnapshot(prisma, c.patientId);
  if (snap.state === "UNKNOWN") snap = await recordNoneKnown({ prisma, ctx: people.nitin.ctx, patientId: c.patientId, body: { version: 0 } });
  const review = { listDigest: snap.listDigest };
  await reviewAllergies({ prisma, ctx: people.nitin.ctx, idem: idem("opd.allergy_review", { id: c.id, ...review }), visitId: c.id, staffId: people.nitin.staffId, body: review });
  const draft = await saveDraft({
    prisma, ctx: people.nitin.ctx, visitId: c.id, staffId: people.nitin.staffId,
    body: { complaints: spec.triageComplaint, history: null, examination: null, advice: null, diagnoses: [{ code: spec.diagnosisCode, qualifier: null, isPrincipal: true }], version: 0 },
  });
  await signNote({ prisma, ctx: people.nitin.ctx, visitId: c.id, staffId: people.nitin.staffId, body: { version: draft.note.version, amendmentReason: null } });
  const mlc = {
    details: {
      nature: "ROAD_TRAFFIC",
      ...spec.details,
      intimatedAt: new Date(at.getTime() - 2 * 3_600_000).toISOString(),
      intimationMode: "PHONE",
      broughtByPolice: false,
    },
  };
  await markMlc({ prisma, ctx: people.nitin.ctx, idem: idem("ed.mlc_mark", { id: c.id, ...mlc }), encounterId: c.id, body: mlc, scope: ALL, now: at, today, staffId: people.nitin.staffId });
  const disposition = {
    version: await versionOf(),
    kind: "ADMIT",
    reason: spec.admitReason,
    admission: { departmentId: medicine.id, consultantStaffId: anil.id, wardType: "GENERAL", urgency: "URGENT", diagnosisCode: spec.diagnosisCode, diagnosisText: null, note: spec.note },
  };
  await recordDisposition({ prisma, ctx: people.nitin.ctx, idem: idem("ed.disposition", { id: c.id, ...disposition }), encounterId: c.id, body: disposition, scope: ALL, now: at, today, staffId: people.nitin.staffId });
  return { skipped: false, encounterId: c.id, patientId: c.patientId };
}
