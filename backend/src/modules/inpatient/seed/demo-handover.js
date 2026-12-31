// Demo nursing handover and diet for his_dev (slice 21, H12). Only the demo seed (src/demo-seed.js) calls this, after the medicines
// (seedDemoMedication) and the staff of the slice (seedDemoHandoverStaff). It works on the demo admissions in the ward (N6, N7 and N9, found by the
// note of their admission request; the ICU's patients by their bed) and the medical ward and the ICU. Every case is skipped on its own when its
// admission or unit is not in the expected state or already has rows, so a second run, and a run on an already seeded his_dev, add nothing.
// S0 is the shift in progress, S-1 the one before, and so on (shared/shifts.js); every time below is relative to the run.
//
//   HO1  Medical ward, S-3: handed over by pushpa.bisht, accepted by geeta.juyal, one addendum.
//   HO2  Medical ward, S-2: handed over by pushpa.bisht, not accepted: flagged NOT_ACCEPTED.
//   HO3  ICU, S0: a draft in progress by lalita.rawat with a note for the first patient (the second still to write).
//   DT-A N6: Soft, diabetic, low salt, vegetarian, by the ward nurse (pushpa.bisht).
//   DT-B N7: an earlier Normal order (five hours ago) replaced by the dietician (meena.thapliyal): Normal, high protein, non-vegetarian, 2000 kcal, 80 g.
//   DT-C N9: nil by mouth "For surgery" that ended two hours ago: "Diet to confirm".
//   DT-D the ICU's patients keep no diet order: "No diet order".
//   And a kitchen acknowledgement (jagdish.bijalwan) three hours before the run, so the orders written after it show New.
// The notes, the addendum and the acceptance of HO1 and HO2, the age of the earlier diet orders and the acknowledgement are in the past, so they are
// planted as the database owner (plantHandover, plantDiet; the guards allow only "now"); without the owner connection (env.MIGRATION_DATABASE_URL)
// those parts are skipped and the result says why. The ICU draft and the diet orders go through the real services as the nurses and the dietician.
// handover_first_date is not set here: the demo script switches it on to show NOT_HANDED_OVER.
import { randomUUID } from "node:crypto";
import { dietOrderRequest, saveHandoverNoteRequest } from "@his/shared/contracts/handover-diet";
import { NO_DIET_ORDER_TEXT } from "@his/shared/diet-rules";
import { previousShift, shiftKeyOf } from "@his/shared/shifts";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { DEMO_ADMISSION_REQUESTS } from "./demo-requests.js";
import { ORDER_SCOPE, orderDiet } from "../features/diet/diet.service.js";
import { plantDiet } from "../features/diet/diet.plant.js";
import { saveNote } from "../features/handover/handover.service.js";
import { plantHandover } from "../features/handover/handover.plant.js";
import { scoreSummaries } from "../features/nursing/flags.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const KEYS = ["N6", "N7", "N9"];
const USERS = { pushpa: "pushpa.bisht", geeta: "geeta.juyal", lalita: "lalita.rawat", meena: "meena.thapliyal", jagdish: "jagdish.bijalwan" };
const MIN = 60_000;
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();

// What the outgoing nurse wrote, by case (any other patient in the ward gets the plain note).
const NOTES = {
  N6: { situation: "Breathless on walking to the bathroom, comfortable at rest on room air", background: "Day 3 for monitoring of breathlessness on exertion", assessment: "Saturation stable at 96 to 97 percent, afebrile", recommendation: "Continue observations every 4 hours; encourage deep breathing; doctor to review on the morning round" },
  N7: { situation: "Low oxygen saturation, on oxygen by mask", background: "Panel patient admitted urgently with low saturation at rest", assessment: "Score has been rising through the shift; wheeze on both sides", recommendation: "Repeat observations every hour and call the doctor if the score goes up again; keep nil by mouth until reviewed" },
};
const PLAIN = { situation: "Stable through the shift, no complaints", background: null, assessment: null, recommendation: "Continue the plan" };

async function findAdmissions(db) {
  const rows = await db.$queryRaw`
    SELECT a.id::text AS id, a.patient_id::text AS "patientId", r.note, a.status::text AS status
      FROM admission a JOIN admission_request r ON r.id = a.admission_request_id
     WHERE r.note = ANY(${DEMO_ADMISSION_REQUESTS.filter((q) => KEYS.includes(q.key)).map((q) => q.note)}::text[])`;
  const byNote = new Map(rows.map((r) => [r.note, r]));
  return new Map(KEYS.map((k) => [k, byNote.get(DEMO_ADMISSION_REQUESTS.find((q) => q.key === k).note) ?? null]));
}

/** The admissions IN_WARD in a bed of the unit (by code), by bed code: [{ id, patientId, bedCode }]. */
const inBeds = (db, unitCode) => db.$queryRaw`
  SELECT a.id::text AS id, a.patient_id::text AS "patientId", b.code AS "bedCode"
    FROM admission a JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL JOIN bed b ON b.id = st.bed_id JOIN unit u ON u.id = b.unit_id
   WHERE a.status = 'IN_WARD' AND u.code = ${unitCode} ORDER BY b.code`;

export async function seedDemoHandover(prisma, { now = () => new Date(), env = {} } = {}) {
  const at = now();
  const t = at.getTime();
  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: `MISSING_LOGIN_${username}` };
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at));
    people[key] = { userId: u.id, staffId: u.staffId, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms } };
  }
  const url = env.MIGRATION_DATABASE_URL ?? null;
  const unit = async (code) => (await prisma.unit.findUnique({ where: { code }, select: { id: true, name: true } })) ?? null;
  const result = { skipped: false, handover: {}, diet: {}, planted: { skipped: url === null, reason: url === null ? "NO_OWNER_CONNECTION" : "DONE" } };

  // ---- Handover: HO1 and HO2 on the medical ward, HO3 on the ICU
  const med = await unit("WARD-MED");
  const icu = await unit("ICU");
  const [{ n: medHandovers }] = med ? await prisma.$queryRaw`SELECT count(*)::int AS n FROM ip_handover WHERE unit_id = ${med.id}::uuid` : [{ n: 0 }];
  const [{ n: icuHandovers }] = icu ? await prisma.$queryRaw`SELECT count(*)::int AS n FROM ip_handover WHERE unit_id = ${icu.id}::uuid` : [{ n: 0 }];
  const medPatients = med ? await inBeds(prisma, "WARD-MED") : [];
  const icuPatients = icu ? await inBeds(prisma, "ICU") : [];
  const admissions = await findAdmissions(prisma);
  const keyOfAdmission = new Map([...admissions].filter(([, v]) => v).map(([k, v]) => [v.id, k]));

  if (!med || medPatients.length === 0) result.handover.ho12 = { skipped: true, reason: "NO_PATIENTS_IN_WARD" };
  else if (medHandovers > 0) result.handover.ho12 = { skipped: true, reason: "ALREADY_THERE" };
  else if (url === null) result.handover.ho12 = { skipped: true, reason: "NO_OWNER_CONNECTION" };
  else {
    const scores = await scoreSummaries(prisma, medPatients.map((p) => p.id));
    const note = (p, k, over = {}) => {
      const s = scores.get(p.id);
      const text = NOTES[keyOfAdmission.get(p.id)] ?? PLAIN;
      return {
        admissionId: p.id,
        patientId: p.patientId,
        ...text,
        authorStaffIds: [people.pushpa.staffId],
        writtenAt: iso(Date.parse(k.end) - 100 * MIN),
        facts: { ewsScore: s?.band ? s.total : null, ewsBand: s?.band ?? null, missedDoses: 0, dietSummary: NO_DIET_ORDER_TEXT, inWardAtSubmit: true, ...over },
        addenda: [],
      };
    };
    // S-3 and S-2: `previousShift` gives the bounds of the shift before; its date and shift are its key.
    const s3 = previousShift(previousShift(previousShift(shiftKeyOf(at))));
    const s2 = previousShift(previousShift(shiftKeyOf(at)));
    const end = (k) => Date.parse(k.end);
    const ho1Notes = medPatients.map((p) => note(p, s3));
    ho1Notes[0].addenda = [{ text: "The family asked about the discharge plan; told that the doctor will explain on the morning round.", writtenByStaffId: people.geeta.staffId, writtenAt: iso(end(s3) + 3 * HOUR) }];
    const ho2Notes = medPatients.map((p) => note(p, s2, keyOfAdmission.get(p.id) === "N6" ? { missedDoses: 1 } : {}));
    await plantHandover({
      url,
      ops: [
        { userId: people.pushpa.userId, unitId: med.id, key: { date: s3.date, shift: s3.shift }, status: "ACCEPTED", submittedAt: iso(end(s3) - 25 * MIN), submittedByStaffId: people.pushpa.staffId, acceptedAt: iso(end(s3) + 5 * MIN), acceptedByStaffId: people.geeta.staffId, acceptComment: "Received at the bedside", notes: ho1Notes },
        { userId: people.pushpa.userId, unitId: med.id, key: { date: s2.date, shift: s2.shift }, status: "SUBMITTED", submittedAt: iso(end(s2) - 20 * MIN), submittedByStaffId: people.pushpa.staffId, notes: ho2Notes },
      ],
    });
    result.handover.ho12 = { skipped: false, units: 1, shifts: [{ date: s3.date, shift: s3.shift, status: "ACCEPTED" }, { date: s2.date, shift: s2.shift, status: "SUBMITTED" }], notes: ho1Notes.length + ho2Notes.length };
  }

  if (!icu || icuPatients.length === 0) result.handover.ho3 = { skipped: true, reason: "NO_PATIENTS_IN_ICU" };
  else if (icuHandovers > 0) result.handover.ho3 = { skipped: true, reason: "ALREADY_THERE" };
  else {
    const key = shiftKeyOf(at);
    const first = icuPatients[0];
    const body = saveHandoverNoteRequest.parse({
      shiftDate: key.date,
      shift: key.shift,
      version: 0,
      situation: "Settled on the ventilator-free plan, comfortable, on oxygen by mask",
      background: "Urgent admission to the ICU for close monitoring",
      assessment: "Observations stable through the shift",
      recommendation: "Continue hourly observations; the doctor reviews on the round",
    });
    await saveNote({ prisma, ctx: people.lalita.ctx, caller: people.lalita.caller, unitId: icu.id, admissionId: first.id, body, now: at });
    result.handover.ho3 = { skipped: false, shift: { date: key.date, shift: key.shift }, notes: 1, patients: icuPatients.length };
  }

  // ---- Diet
  const dietOf = async (id) => (await prisma.$queryRaw`SELECT count(*)::int AS n FROM ip_diet_order WHERE admission_id = ${id}::uuid`)[0].n;
  const order = async (who, admission, over) => {
    const body = dietOrderRequest.parse({ replacesOrderId: null, dietType: "NORMAL", ...over });
    const out = await orderDiet({ prisma, ctx: who.ctx, idem: idem(ORDER_SCOPE, { id: admission.id, ...body }), caller: who.caller, id: admission.id, body, now: at });
    return out.order;
  };
  const planting = [];
  const usable = async (k) => {
    const a = admissions.get(k);
    if (!a || a.status !== "IN_WARD") return { skipped: true, reason: "NOT_IN_WARD" };
    if ((await dietOf(a.id)) > 0) return { skipped: true, reason: "ALREADY_THERE" };
    return null;
  };
  const A = await usable("N6");
  if (A) result.diet.a = A;
  else {
    const o = await order(people.pushpa, admissions.get("N6"), { dietType: "SOFT", modifiers: ["DIABETIC", "LOW_SALT"], foodPreference: "VEG", instructions: "Small frequent portions" });
    result.diet.a = { skipped: false, words: o.words };
  }
  const B = await usable("N7");
  if (B) result.diet.b = B;
  else {
    const first = await order(people.pushpa, admissions.get("N7"), { dietType: "NORMAL", foodPreference: "NON_VEG" });
    const second = await order(people.meena, admissions.get("N7"), { replacesOrderId: first.id, dietType: "NORMAL", modifiers: ["HIGH_PROTEIN"], foodPreference: "NON_VEG", energyKcal: 2000, proteinG: 80, instructions: "Add an egg at breakfast" });
    planting.push({ type: "order-times", userId: people.pushpa.userId, orderId: first.id, orderedAt: iso(t - 5 * HOUR) });
    result.diet.b = { skipped: false, words: second.words, history: 2 };
  }
  const C = await usable("N9");
  if (C) result.diet.c = C;
  else {
    const o = await order(people.pushpa, admissions.get("N9"), { dietType: "NIL_BY_MOUTH", foodPreference: null, nbmReason: "For surgery", nbmUntil: iso(t + HOUR) });
    planting.push({ type: "order-times", userId: people.pushpa.userId, orderId: o.id, orderedAt: iso(t - 6 * HOUR), nbmUntil: iso(t - 2 * HOUR) });
    result.diet.c = { skipped: false, planted: url !== null };
  }
  result.diet.d = { skipped: false, patients: icuPatients.length, note: "the ICU's patients keep no diet order" };

  const [{ n: acks }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM ip_kitchen_ack`;
  if (acks === 0) planting.push({ type: "ack", userId: people.jagdish.userId, at: iso(t - 3 * HOUR) });
  result.diet.ack = { skipped: acks > 0, reason: acks > 0 ? "ALREADY_THERE" : url === null ? "NO_OWNER_CONNECTION" : "DONE" };
  if (planting.length > 0 && url !== null) await plantDiet({ url, ops: planting });
  return result;
}
