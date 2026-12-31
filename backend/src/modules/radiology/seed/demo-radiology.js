// Demo radiology cases for his_dev (spec slice 12, Seed). Only the demo seed (demo-seed.js) calls this, after the OPD, billing and lab
// seeds. Everything goes through the real services as the person the workflow names (the doctor orders with a clinical question, the
// cashier takes the money, the radiology desk books, the radiographer checks in and performs, the radiologist reports), so every guard
// and audit row is the real one. Seventeen visits for today, each a different patient without a visit today. Times are hospital time
// today (a booking in the past is allowed: the seed runs at any hour):
//   1 X-ray chest waiting for payment            2 X-ray knee (URGENT) paid, to be booked    3 ultrasound abdomen paid, to be booked
//   4 CT head booked 17:00 today                 5 MRI spine booked tomorrow 10:00
//   6 X-ray chest booked then cancelled with a reason (back on the to-book list)
//   7 checked in (X-ray)                         8 in progress (X-ray knee)                  9 finished, no report (ultrasound)
//  10 a draft report (CT head)                  11 released, normal (X-ray)                 12 released critical, told and closed (CT head)
//  13 released critical, still open (CT head)   14 amended report, version 2 (ultrasound)
//  15 contrast CT blocked: no creatinine in 30 days (checked in, consent recorded, start refused)
//  16 contrast CT with a creatinine released today by the lab, consent, started
//  17 a "did not come" booking, only when the clock is past its slot (else left out and reported)
// Also: downtime on Ultrasound 1 this afternoon (14:00 to 17:00).
import { randomUUID } from "node:crypto";
import { PROBLEM } from "@his/shared/problems";
import { addDays, hospitalDate } from "@his/shared/dates";
import { seedDemoContrastService } from "#modules/billing/index.js";
import { seedDemoLabCreatinine } from "#modules/lab/index.js";
import { demoClinic } from "#modules/opd/index.js";
import { HttpProblem } from "#platform/http/problem.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { book, cancel, noShow } from "../features/booking/booking.service.js";
import { communicate } from "../features/critical/critical.service.js";
import { createDowntime, DOWNTIME_SCOPE, getMachines } from "../features/machines/machines.service.js";
import { amend, release, saveDraft } from "../features/reporting/reporting.service.js";
import { checkIn, finishStudy, recordConsent, startStudy } from "../features/studies/studies.service.js";
import { seedRadiologyMasters } from "./radiology-masters.js";

const CASES = 17;
const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const QUESTION = "Persistent symptoms for two weeks, to rule out a structural cause";

/** Seeds the cases. Returns { skipped: true } when a booking exists, else { skipped: false, masters, contrastService, visits, encounterIds (including the lab visit of case 16), noShow, reason }. */
export async function seedDemoRadiology(prisma, { now = () => new Date() } = {}) {
  const contrastService = await seedDemoContrastService(prisma, { now });
  const masters = await seedRadiologyMasters(prisma, { now });
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM rad_booking`;
  if (n > 0) return { skipped: true };

  const at = () => now();
  const today = hospitalDate(at());
  const tomorrow = addDays(today, 1);
  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const desk = await userOf("lalit.badoni");
  const radiographer = await userOf("hemant.pundir");
  const radiologist = await userOf("ritu.kothiyal");
  const clinic = await demoClinic(prisma, { now });

  const patients = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND p.sex IN ('MALE', 'FEMALE') AND p.birth_date <= (${today}::date - interval '30 years')
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
     ORDER BY p.uhid LIMIT ${CASES}`;
  if (patients.length < CASES) throw new Error(`seedDemoRadiology: ${CASES} demo patients without a visit today are needed`);
  const encounterIds = [];
  let taken = 0;
  const next = () => patients[taken++].id;

  const machines = new Map((await getMachines(prisma)).machines.map((m) => [m.code, m]));
  const machineOf = (code) => {
    const m = machines.get(code);
    if (!m) throw new Error(`seedDemoRadiology: the machine ${code} is missing`);
    return m.id;
  };
  const stamp = (date, hhmm) => `${date}T${hhmm}:00+05:30`;

  /** A visit with one imaging order (a clinical question), paid unless `pay` is false; the visit finished. { visit, item }. */
  async function ordered(who, patientId, code, { priority = "ROUTINE", pay = true } = {}) {
    const visit = await clinic.consult(who, patientId);
    encounterIds.push(visit.id);
    const [item] = await clinic.order(who, visit, [{ code, priority, note: QUESTION }]);
    if (pay) await clinic.payItems(visit, [item.id]);
    await clinic.conclude(who, visit);
    return { visit, item };
  }
  const booked = async ({ item }, machine, date, hhmm) => {
    const body = { orderItemId: item.id, machineId: machineOf(machine), startsAt: stamp(date, hhmm) };
    return (await book({ prisma, ctx: desk, idem: idem("radiology.booking_create", body), body, now: at(), today })).booking;
  };
  const step = async (fn, booking, extra = {}) => (await fn({ prisma, ctx: radiographer, id: booking.id, body: { version: booking.version, ...extra }, now: at(), today })).booking;
  const arrive = (b) => step(checkIn, b, { idChecked: true });
  const performed = async (b) => step(finishStudy, await step(startStudy, await arrive(b)));
  const text = (impression) => ({ technique: "As per the protocol.", findings: "No acute abnormality is seen in the region imaged.", impression });
  const drafted = async (b, body) => {
    const out = await saveDraft({ prisma, ctx: radiologist, id: b.id, body: { version: 0, critical: false, ...body }, today });
    return out.draft;
  };
  // alertAt: the instant the critical finding's alert is raised at (slice 34: the open finding is raised 100 minutes back, so the alert case AL-C can be escalated by the job at past clocks); real clock when absent.
  const released = async (b, body, alertAt = undefined) => {
    const d = await drafted(b, body);
    return release({ prisma, ctx: radiologist, idem: idem("radiology.report_release", { id: b.id, version: d.version }), id: b.id, body: { version: d.version }, now: alertAt, today });
  };
  const told = (entryId) => {
    const body = { toName: "Dr Anil Joshi", toRole: "Ordering doctor", how: "PHONE", readBack: true };
    return communicate({ prisma, ctx: radiologist, idem: idem("radiology.critical_communication", { id: entryId, ...body }), id: entryId, body, now: at(), today });
  };
  const criticalText = (impression) => ({ ...text(impression), critical: true });

  // 1 waiting for payment
  await ordered("anil", next(), "RAD-XR-CHEST", { pay: false });
  // 2 to be booked, urgent; 3 to be booked
  await ordered("anil", next(), "RAD-XR-KNEE", { priority: "URGENT" });
  await ordered("priya", next(), "RAD-USG-ABD");
  // 4 booked for later today; 5 booked tomorrow
  await booked(await ordered("anil", next(), "RAD-CT-HEAD"), "CT-1", today, "17:00");
  await booked(await ordered("priya", next(), "RAD-MRI-SPINE"), "MRI-1", tomorrow, "10:00");
  // 6 booked, then cancelled with a reason
  {
    const b = await booked(await ordered("anil", next(), "RAD-XR-CHEST"), "XR-1", today, "15:00");
    await cancel({ prisma, ctx: desk, id: b.id, body: { version: b.version, reason: "The patient asked to come another day" }, today });
  }
  // Downtime on Ultrasound 1 this afternoon (no booking sits in it)
  {
    const body = { from: stamp(today, "14:00"), to: stamp(today, "17:00"), reason: "Probe calibration by the engineer" };
    await createDowntime({ prisma, ctx: desk, idem: idem(DOWNTIME_SCOPE, { machineId: machineOf("USG-1"), ...body }), machineId: machineOf("USG-1"), body });
  }
  // 7 checked in
  await arrive(await booked(await ordered("anil", next(), "RAD-XR-CHEST"), "XR-1", today, "10:00"));
  // 8 in progress
  await step(startStudy, await arrive(await booked(await ordered("priya", next(), "RAD-XR-KNEE"), "XR-1", today, "10:10")));
  // 9 finished, no report
  await performed(await booked(await ordered("anil", next(), "RAD-USG-ABD"), "USG-1", today, "09:00"));
  // 10 a draft
  await drafted(await performed(await booked(await ordered("priya", next(), "RAD-CT-HEAD"), "CT-1", today, "08:00")), text("Normal study (draft, not yet released)."));
  // 11 released, normal
  await released(await performed(await booked(await ordered("anil", next(), "RAD-XR-CHEST"), "XR-1", today, "08:10")), text("Normal chest radiograph."));
  // 12 released critical, told and closed
  {
    const out = await released(await performed(await booked(await ordered("anil", next(), "RAD-CT-HEAD"), "CT-1", today, "08:20")), criticalText("Acute intracranial haemorrhage. Urgent clinical correlation."));
    await told(out.critical.id);
  }
  // 13 released critical, still open (turns Overdue 30 minutes after seeding)
  await released(await performed(await booked(await ordered("anil", next(), "RAD-CT-HEAD"), "CT-1", today, "08:40")), criticalText("Large acute subdural collection with midline shift. Urgent review needed."), new Date(at().getTime() - 100 * 60_000));
  // 14 amended: version 2 with a reason
  {
    const b = await performed(await booked(await ordered("priya", next(), "RAD-USG-ABD"), "USG-1", today, "09:20"));
    const out = await released(b, text("Normal abdominal ultrasound."));
    const body = { version: out.report.versionNo, reason: "An incidental finding added after a second review", critical: false, ...text("Mild fatty change of the liver. Otherwise normal.") };
    await amend({ prisma, ctx: radiologist, idem: idem("radiology.report_amend", { id: b.id, ...body }), id: b.id, body, today });
  }
  // 15 contrast CT without a creatinine in 30 days: consent recorded, the start is refused
  {
    const b = await arrive(await booked(await ordered("anil", next(), "RAD-CT-ABD-C"), "CT-1", today, "11:00"));
    await step(recordConsent, b);
    const current = await prisma.$queryRaw`SELECT version FROM rad_booking WHERE id = ${b.id}::uuid`;
    try {
      await step(startStudy, { id: b.id, version: current[0].version });
      throw new Error("seedDemoRadiology: a contrast study without a creatinine must not start");
    } catch (e) {
      if (!(e instanceof HttpProblem) || e.code !== PROBLEM.CONTRAST_CHECK_FAILED) throw e;
    }
  }
  // 16 contrast CT with a creatinine the lab released today: consent, started
  {
    const patientId = next();
    encounterIds.push((await seedDemoLabCreatinine(prisma, { clinic, who: "priya", patientId, creatinine: "1.0", now })).id);
    const b = await arrive(await booked(await ordered("anil", patientId, "RAD-CT-ABD-C"), "CT-1", today, "11:20"));
    await step(startStudy, await step(recordConsent, b));
  }
  // 17 did not come: only once the slot (08:00 to 08:10) has ended; the radiology desk marks it
  let missed = false;
  const noShowEnd = new Date(stamp(today, "08:10")).getTime();
  const second = await ordered("priya", next(), "RAD-XR-CHEST");
  if (at().getTime() >= noShowEnd) {
    const b = await booked(second, "XR-1", today, "08:00");
    await noShow({ prisma, ctx: desk, id: b.id, body: { version: b.version }, now: at(), today });
    missed = true;
  }
  return {
    skipped: false,
    masters,
    contrastService,
    visits: taken,
    encounterIds,
    noShow: missed,
    reason: missed ? null : "The slot (08:00 to 08:10) has not ended yet, so the did-not-come case is left to be marked by hand",
  };
}
