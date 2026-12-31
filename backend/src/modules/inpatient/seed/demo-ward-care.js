// Demo ward care for his_dev (slice 19, W13). Only the demo seed (src/demo-seed.js) calls this, after the admissions (seedDemoInpatient) and
// the censuses (seedDemoCensus, which gives the demo stays their back-dated arrival). It works on the demo admissions already in the ward
// (the N6, N7 and N9 cases of slice 16, found by the note of their admission request); if one is not IN_WARD it says so and skips.
//
//   N6 (Dr Priya Semwal, cash): round notes yesterday and today, today's amended; a temperature-only entry (score not calculated), a late entry,
//      a MEDIUM reviewed by the doctor (no flag), an observation entered in error; intake and output yesterday and today with one entry in
//      error; a pressure-sore reassessment today; an inpatient blood count (collected and released) and a chest X-ray (booked).
//   N7 (Dr Anil Joshi, TPA panel): LOW, then MEDIUM, then HIGH over about 10 hours, the latest HIGH with no review (Needs review); a note
//      yesterday and none today (Not seen today once it is past 12:00); a pressure-sore reassessment due; an urgent test still to collect and a
//      test cancelled with a reason.
//   N9 (Dr Rajesh Nautiyal, Orthopaedics): a note today; the last observation nine hours old (overdue); a fall reassessment today at HIGH.
//
// Notes, observations, intake and output and reassessments are written in the past, so they are planted as the database owner (the guards of
// those tables allow only "now"; see plantRoundNote and plantNursing): without the owner connection (env MIGRATION_DATABASE_URL) that part is
// skipped and the result says why. The orders go through the real services as the doctors; the lab and radiology steps on them are the lab's
// and radiology's own demo seeds (seedDemoWardLab, seedDemoWardRadiology), driven by the `orders` this returns.
// Re-runs add nothing: nothing is planted when any round note or observation exists, and no order is placed when any inpatient order exists.
import { randomUUID } from "node:crypto";
import { scoreObservation } from "@his/shared/ews-rules";
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { patientAllergySnapshot, recordNoneKnown } from "#modules/patients/index.js";
import { DEMO_ADMISSION_REQUESTS } from "./demo-requests.js";
import { plantNursing } from "../features/nursing/nursing.plant.js";
import { loadScale } from "../features/nursing/scale.js";
import { plantRoundNote } from "../features/rounds/rounds.plant.js";
import { cancelItem, placeOrders, PLACE_ORDERS_SCOPE } from "../features/ip-orders/ip-orders.service.js";
import { reviewAllergies, ALLERGY_REVIEW_SCOPE } from "../features/rounds/rounds.service.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const KEYS = ["N6", "N7", "N9"];
const USERS = { nurse: "pushpa.bisht", priya: "priya.semwal", anil: "anil.joshi", rajesh: "rajesh.nautiyal" };

// Whole observations scoring to a known band (the same shapes the tests use): ZERO 0, LOW 1, LOW_MEDIUM 3 (one parameter), MEDIUM 5, HIGH 8.
const FULL = { respiratoryRate: 16, spo2: 97, onOxygen: false, systolicBp: 125, diastolicBp: 80, pulse: 70, temperatureTenths: 370, consciousness: "ALERT", painScore: null, note: null };
export const OBS_SHAPES = Object.freeze({
  ZERO: FULL,
  LOW: { ...FULL, pulse: 95 },
  MEDIUM: { ...FULL, respiratoryRate: 22, spo2: 93, pulse: 95 },
  HIGH: { ...FULL, respiratoryRate: 26, spo2: 90, onOxygen: true, pulse: 112, painScore: 6 },
});

/** The three demo admissions IN_WARD: Map key -> { id, admissionNo, encounterId, patientId, wardArrivedAt, consultant }. */
async function findAdmissions(db) {
  const rows = await db.$queryRaw`
    SELECT a.id::text AS id, a.admission_no AS "admissionNo", a.encounter_id::text AS "encounterId", a.patient_id::text AS "patientId",
           a.ward_arrived_at AS "wardArrivedAt", r.note, a.status::text AS status
      FROM admission a JOIN admission_request r ON r.id = a.admission_request_id
     WHERE r.note = ANY(${DEMO_ADMISSION_REQUESTS.filter((q) => KEYS.includes(q.key)).map((q) => q.note)}::text[])`;
  const byNote = new Map(rows.map((r) => [r.note, r]));
  return new Map(KEYS.map((k) => [k, byNote.get(DEMO_ADMISSION_REQUESTS.find((q) => q.key === k).note) ?? null]));
}

export async function seedDemoWardCare(prisma, { now = () => new Date(), env = {}, opd } = {}) {
  if (!opd) throw new TypeError("seedDemoWardCare needs the opd functions: seedDemoWardCare(prisma, { opd })");
  const at = now();
  const today = hospitalDate(at);
  const admissions = await findAdmissions(prisma);
  if (KEYS.some((k) => admissions.get(k)?.status !== "IN_WARD")) return { skipped: true, reason: "NO_ADMISSIONS_IN_WARD", planted: { skipped: true }, orders: [] };

  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at));
    people[key] = { userId: u.id, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms } };
  }

  const planted = await plant(prisma, { at, today, admissions, people, url: env.MIGRATION_DATABASE_URL });
  const orders = await placeOrdersFor(prisma, { at, admissions, people, opd });
  return { skipped: false, planted, orders };
}

// ---- The past (needs the owner connection)
async function plant(prisma, { at, today, admissions, people, url }) {
  const [{ n }] = await prisma.$queryRaw`SELECT ((SELECT count(*) FROM ip_round_note) + (SELECT count(*) FROM ip_observation) + (SELECT count(*) FROM ip_fluid_entry) + (SELECT count(*) FROM ip_risk_assessment))::int AS n`;
  if (n > 0) return { skipped: true, reason: "ALREADY_THERE" };
  if (!url) return { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const yesterdayStart = startOfHospitalDay(addDays(today, -1));
  if (KEYS.some((k) => new Date(admissions.get(k).wardArrivedAt) > yesterdayStart)) return { skipped: true, reason: "ARRIVED_TOO_RECENTLY" };

  const ago = (minutes) => new Date(at.getTime() - minutes * 60_000).toISOString();
  const istYesterday = (hhmm) => `${addDays(today, -1)}T${hhmm}:00+05:30`;
  // A note "this morning": 09:20, or halfway between midnight and now when the seed runs earlier than that, so it is always today's.
  const dayStart = startOfHospitalDay(today).getTime();
  const earlyToday = (minutesAfterStart) => new Date(dayStart + Math.min(minutesAfterStart * 60_000, Math.floor((at.getTime() - dayStart) / 2))).toISOString();
  const scale = await loadScale(prisma);
  const adm = (k) => admissions.get(k).id;

  // Round notes (planted one by one: each is its own transaction in plantRoundNote).
  const note = (k, who, signedAt, assessment, plan, amendments = []) =>
    plantRoundNote({ url, admissionId: adm(k), authorUserId: people[who].userId, signedAt, assessment, plan, amendments, findings: null });
  await note("N6", "priya", istYesterday("10:30"), "Breathless on exertion, chest clear, saturation 94 percent on air.", "Continue oral antibiotics; repeat blood count tomorrow; physiotherapy.");
  const todayNote = earlyToday(9 * 60 + 20);
  await note("N6", "priya", todayNote, "Less breathless; saturation 95 percent on air. Pulse settling after the fever.", "Chest X-ray today; continue antibiotics; review the blood count when it is released.", [
    { signedAt: earlyToday(11 * 60), assessment: "Less breathless; saturation 95 percent on air. Pulse settling after the fever.", plan: "Chest X-ray tomorrow morning; continue antibiotics; review the blood count when it is released.", reason: "The chest X-ray is booked for tomorrow, not today" },
  ]);
  await note("N7", "anil", istYesterday("11:10"), "Low oxygen saturation at rest, 90 percent; on 2 litres by nasal cannula.", "Oxygen to keep saturation above 94; repeat observations hourly; chest X-ray.");
  await note("N9", "rajesh", earlyToday(8 * 60 + 45), "Thigh fracture, pain controlled, neurovascularly intact.", "Fixation the day after tomorrow; keep nil by mouth after midnight that day; continue traction.");

  // Observations, intake and output, reassessments.
  const ops = [];
  const obs = (k, minutesAgo, band, { recordedAfter = 3, values = null, error = null, review = null } = {}) => {
    const v = values ?? OBS_SHAPES[band];
    const observedAt = ago(minutesAgo);
    ops.push({
      type: "observation", admissionId: adm(k), userId: people.nurse.userId, observedAt, recordedAt: ago(minutesAgo - recordedAfter), values: v,
      score: scoreObservation(v, scale), scaleVersionId: scale.id,
      ...(error ? { error: { at: ago(minutesAgo - error.after), reason: error.reason, userId: people.nurse.userId } } : {}),
      ...(review ? { review: { at: ago(minutesAgo - review.after), note: review.note, userId: people[review.by].userId } } : {}),
    });
  };
  // N6: a temperature-only entry (not scored), LOW, a MEDIUM entered 50 minutes late and reviewed, an entry made on the wrong patient, two more MEDIUM.
  obs("N6", 420, null, { values: { temperatureTenths: 388, note: "Fever at the evening round" } });
  obs("N6", 360, "LOW");
  obs("N6", 240, "MEDIUM", { recordedAfter: 50, review: { by: "priya", after: 70, note: "Seen, fluids started, repeat in 1 hour" } });
  obs("N6", 150, "HIGH", { values: OBS_SHAPES.HIGH, error: { after: 12, reason: "Entered on the wrong patient's chart" } });
  obs("N6", 110, "MEDIUM");
  obs("N6", 45, "MEDIUM");
  // N7: LOW, LOW, MEDIUM, MEDIUM, then HIGH twenty minutes ago and nobody has reviewed it.
  obs("N7", 600, "LOW");
  obs("N7", 420, "LOW");
  obs("N7", 300, "MEDIUM");
  obs("N7", 150, "MEDIUM");
  obs("N7", 20, "HIGH");
  // N9: the last scored observation is nine hours old (LOW: due after six hours, so overdue).
  obs("N9", 700, "ZERO");
  obs("N9", 540, "LOW");

  const fluid = (k, observedAt, direction, route, volumeMl, { note = null, error = null } = {}) =>
    ops.push({ type: "fluid", admissionId: adm(k), userId: people.nurse.userId, observedAt, recordedAt: new Date(new Date(observedAt).getTime() + 4 * 60_000).toISOString(), direction, route, volumeMl, note,
      ...(error ? { error: { at: new Date(new Date(observedAt).getTime() + 30 * 60_000).toISOString(), reason: error, userId: people.nurse.userId } } : {}) });
  fluid("N6", istYesterday("08:30"), "IN", "ORAL", 600);
  fluid("N6", istYesterday("10:00"), "IN", "IV", 1000, { note: "Normal saline" });
  fluid("N6", istYesterday("12:30"), "OUT", "URINE", 700);
  fluid("N6", istYesterday("15:00"), "IN", "ORAL", 500);
  fluid("N6", istYesterday("17:30"), "OUT", "URINE", 650);
  fluid("N6", ago(200), "IN", "IV", 500, { note: "Normal saline" });
  fluid("N6", ago(160), "IN", "ORAL", 300);
  fluid("N6", ago(120), "OUT", "URINE", 400);
  fluid("N6", ago(70), "OUT", "URINE", 2000, { error: "Measured in the wrong patient's bottle" });
  fluid("N7", istYesterday("14:00"), "IN", "IV", 750);
  fluid("N7", ago(90), "IN", "ORAL", 200);

  const risk = (k, kind, level, assessedAt, { score = null, note = null } = {}) => ops.push({ type: "risk", admissionId: adm(k), userId: people.nurse.userId, kind, level, score, note, assessedAt });
  risk("N9", "FALL", "HIGH", ago(130), { score: 62, note: "Morse fall scale; bed rail up, call bell within reach" });
  risk("N6", "PRESSURE", "LOW", ago(180), { score: 19, note: "Braden scale" });
  const count = await plantNursing({ url, ops });
  return { skipped: false, notes: 4, rows: count };
}

// ---- The orders (the real services)
async function placeOrdersFor(prisma, { at, admissions, people, opd }) {
  const [{ n }] = await prisma.$queryRaw`
    SELECT count(*)::int AS n FROM clinical_order_item i JOIN encounter e ON e.id = i.encounter_id WHERE e.type = 'IPD'`;
  if (n > 0) return [];
  const services = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM billable_service WHERE code IN ('LAB-CBC', 'LAB-CRP', 'LAB-ESR', 'RAD-XR-CHEST')`).map((s) => [s.code, s.id]));
  if (services.size < 4) return [];
  const out = [];
  const reviewedBy = async (who, a) => {
    let snap = await patientAllergySnapshot(prisma, a.patientId);
    if (snap.state === "UNKNOWN") snap = await recordNoneKnown({ prisma, ctx: who.ctx, patientId: a.patientId, body: { version: 0 } });
    const body = { listDigest: snap.listDigest };
    await reviewAllergies({ prisma, ctx: who.ctx, idem: idem(ALLERGY_REVIEW_SCOPE, { id: a.id, ...body }), caller: who.caller, id: a.id, body, opd });
  };
  const order = async (key, who, lines) => {
    const a = admissions.get(key);
    await reviewedBy(who, a);
    const body = { items: lines.map((l) => ({ serviceId: services.get(l.code), priority: l.priority ?? "ROUTINE", note: l.note ?? null })) };
    const res = await placeOrders({ prisma, ctx: who.ctx, idem: idem(PLACE_ORDERS_SCOPE, { id: a.id, ...body }), caller: who.caller, id: a.id, body, now: at, opd });
    return lines.map((l) => {
      const item = res.orders.items.find((i) => i.service.code === l.code);
      return { key, admissionNo: a.admissionNo, admissionId: a.id, encounterId: a.encounterId, code: l.code, itemId: item.id, version: item.version, plan: l.plan };
    });
  };
  out.push(...(await order("N6", people.priya, [{ code: "LAB-CBC", plan: "RELEASE" }, { code: "RAD-XR-CHEST", plan: "BOOK", note: "Breathless on exertion; ?consolidation, please compare with the earlier film" }])));
  const n7 = await order("N7", people.anil, [{ code: "LAB-CRP", priority: "URGENT", plan: "LEAVE" }, { code: "LAB-ESR", plan: "CANCEL" }]);
  out.push(...n7);
  const esr = n7.find((o) => o.code === "LAB-ESR");
  const body = { reason: "Not needed: the CRP answers the question", version: esr.version };
  await cancelItem({ prisma, ctx: people.anil.ctx, caller: people.anil.caller, itemId: esr.itemId, body, opd });
  return out;
}
