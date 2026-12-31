// Critical potassium values for the alert cases of slice 34 (E7, AL-A, AL-B, AL-D). Only the demo seed (src/demo-seed.js, through the quality module's seed) calls this. Each case is a real visit
// (the front office, the cashier, the doctor, the phlebotomist, the technician through the real services); the technician's verification opens the critical value and its alert, raised in the same
// transaction at the instant the case names (`raiseAt`: the verification service takes the instant for the alert only, so a past instant needs no planting). A case that asks for it is then acknowledged
// by the ordering doctor, which settles its alert. Every case is found again by its potassium value (a value no other seed uses), so a second run adds nothing.
import { hospitalDate } from "@his/shared/dates";
import { randomUUID } from "node:crypto";
import { demoClinic } from "#modules/opd/index.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { acknowledge } from "../features/critical/critical.service.js";
import { collect } from "../features/collection/collection.service.js";
import { receive } from "../features/receiving/receiving.service.js";
import { saveResult, verify } from "../features/results/results.service.js";
import { LAB_DEMO_DEFINITIONS } from "./lab-masters.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

/**
 * `cases`: [{ key, value, raiseAt: Date, acknowledge: boolean }]. Returns { skipped: true, reason } or { cases: { key: { outcome: "created" | "kept" | "skipped: why", entryId } }, encounterIds } (the visits made).
 */
export async function seedDemoLabCriticals(prisma, { now = () => new Date(), cases }) {
  const today = hospitalDate(now());
  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    return u ? { userId: u.id, sessionId: null, requestId: null, staffId: u.staffId } : null;
  };
  const phlebotomist = await userOf("suresh.kunwar");
  const technician = await userOf("kiran.mamgain");
  const doctor = await userOf("anil.joshi");
  if (!phlebotomist || !technician || !doctor) return { skipped: true, reason: "NO_LAB_STAFF" };
  const [kft] = await prisma.$queryRaw`SELECT 1 AS ok FROM billable_service WHERE code = 'LAB-KFT'`;
  if (!kft) return { skipped: true, reason: "NO_KFT_TEST" };
  const out = {};
  const encounterIds = [];
  let clinic = null;
  for (const spec of cases) {
    const found = await prisma.$queryRaw`
      SELECT id::text AS id FROM lab_critical_entry
       WHERE parameter_code = 'K' AND ordering_doctor_staff_id = ${doctor.staffId}::uuid AND value_text ~ ${`^${spec.value.replace(".", "\\.")}( |$)`} LIMIT 1`;
    if (found.length > 0) {
      out[spec.key] = { outcome: "kept", entryId: found[0].id };
      continue;
    }
    // No patient with an appointment either: the appointment cases (4.15) hold the highest UHIDs, and a visit made here with Dr Anil Joshi would
    // make their check-in refuse ("already has a visit with this doctor today").
    const [patient] = await prisma.$queryRaw`
      SELECT p.id::text AS id FROM patient p
       WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND p.sex IN ('MALE', 'FEMALE') AND p.birth_date <= (${today}::date - interval '30 years')
         AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
         AND NOT EXISTS (SELECT 1 FROM opd_appointment a WHERE a.patient_id = p.id)
       ORDER BY p.uhid DESC LIMIT 1`;
    if (!patient) {
      out[spec.key] = { outcome: "skipped: NO_PATIENT_WITHOUT_A_VISIT_TODAY", entryId: null };
      continue;
    }
    clinic ??= await demoClinic(prisma, { now });
    const visit = await clinic.consult("anil", patient.id);
    encounterIds.push(visit.id);
    const items = await clinic.order("anil", visit, [{ code: "LAB-KFT" }]);
    const item = items[0];
    await clinic.payItems(visit, [item.id]);
    await clinic.conclude("anil", visit);
    const cbody = { idChecked: true, containers: [{ container: LAB_DEMO_DEFINITIONS["LAB-KFT"].container, orderItemIds: [item.id] }] };
    const sampled = await collect({ prisma, ctx: phlebotomist, idem: idem("lab.collect", { visitId: visit.id, ...cbody }), encounterId: visit.id, body: cbody, today });
    await receive({ prisma, ctx: technician, sampleNo: sampled.samples[0].sampleNo, today });
    const values = { UREA: "38", CREAT: "1.0", K: spec.value, NA: "138" };
    const saved = await saveResult({ prisma, ctx: technician, orderItemId: item.id, body: { version: 0, values: Object.entries(values).map(([parameter, value]) => ({ parameter, value })) }, today });
    const verified = await verify({ prisma, ctx: technician, orderItemId: item.id, body: { version: saved.test.version }, now: spec.raiseAt, today });
    const entryId = verified.critical?.id ?? null;
    if (entryId === null) {
      out[spec.key] = { outcome: "skipped: NO_CRITICAL_VALUE_OPENED", entryId: null };
      continue;
    }
    if (spec.acknowledge) await acknowledge({ prisma, ctx: doctor, id: entryId, staffId: doctor.staffId, now: now(), today });
    out[spec.key] = { outcome: "created", entryId };
  }
  return { skipped: false, cases: out, encounterIds };
}
