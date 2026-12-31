// The operation theatre's demo cases for his_dev (slice 22, O12). Only the demo seed (src/demo-seed.js) calls this, after the staff (rajesh.nautiyal, priya.semwal,
// anil.joshi, vivek.ghildiyal, rajni.maithani), the OT services with their prices (seedDemoOtServices), the OT store's items and stock (seedDemoOtStock) and the
// ward admissions (N6, N7 and N9, found by the note of their admission request, as the other ward seeds do). Everything goes through the real services as the
// people the workflow names: the surgeon books and records the consent, the anaesthetist records the pre-anaesthetic check and the anaesthesia record, the OT
// nurse checks in with the wristband, enters the times, completes the checklist, records the items and closes. Every case is skipped on its own when its admission
// is not in the ward or it is already there (a booking of the admission with the case's procedure text), so a second run, and a run on an already seeded
// his_dev, add nothing. All times are relative to the run.
//
//   OT-A  N9 (Orthopaedic ward, Dr Rajesh Nautiyal, fracture of the thigh bone): open reduction and internal fixation of the right femur today in OT-1, the check
//         (FIT) by vivek.ghildiyal and the consent recorded: CONFIRMED.
//   OT-B  N6 (Medical ward, Dr Priya Semwal): wound debridement tomorrow in OT-1, the consent recorded, no pre-anaesthetic check yet: BOOKED, in the anaesthetist's list.
//   OT-C  N9: the same patient's left femur, closed yesterday in OT-2 with all three checklist phases, both records signed, the consumables and a plate with its
//         screws (each with its serial), and the three OT charges on the admission's account.
//   OT-D  N7 (Medical ward, Dr Anil Joshi, panel patient): a wound debridement in progress in OT-2 with the sign-in and the time-out done and the sign-out not
//         done: Close case is refused and lists what is missing.
//   OT-E  N9: an implant removal booked for the day after tomorrow and cancelled by the surgeon with its reason.
// Only one patient of the demo wards is an orthopaedic patient (N9), so OT-A and OT-C are his right and left femur (a fall with both thighs broken). The past
// of OT-C (closed yesterday) and of OT-D (started over an hour ago) is planted as the database owner (plantOtPast): the booking, the case and its records are made
// through the services with times as late as the rules allow, then moved back in time; without the owner connection (env.MIGRATION_DATABASE_URL) those two cases
// are skipped and the result says why. The three OT charges of OT-C and the charges of its items are dated the day of the run (the charge rules date them so).
import { randomUUID } from "node:crypto";
import {
  checkInRequest,
  closeCaseRequest,
  completeChecklistPhaseRequest,
  createBookingRequest,
  createPacRequest,
  procedureConsentRequest,
  recordItemUseRequest,
  saveAnaesthesiaRecordRequest,
  saveOperationNoteRequest,
  setCaseTimesRequest,
  signRecordRequest,
} from "@his/shared/contracts/ot";
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { CHECKLIST_ITEMS } from "@his/shared/ot-rules";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { DEMO_ADMISSION_REQUESTS } from "./demo-requests.js";
import * as booking from "../features/ot-booking/ot-booking.service.js";
import * as otCase from "../features/ot-case/ot-case.service.js";
import * as itemsService from "../features/ot-items/ot-items.service.js";
import { plantOtPast } from "../features/ot-case/ot.plant.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const KEYS = ["N6", "N7", "N9"];
const USERS = { rajesh: "rajesh.nautiyal", priya: "priya.semwal", anil: "anil.joshi", vivek: "vivek.ghildiyal", rajni: "rajni.maithani" };
const MIN = 60_000;
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const ceilMinute = (ms) => Math.ceil(ms / MIN) * MIN;

const PROCEDURES = Object.freeze({
  ORIF: "OT-PROC-ORIF-FEMUR",
  REMOVAL: "OT-PROC-IMPLANT-REMOVAL",
  DEBRIDEMENT: "OT-PROC-DEBRIDEMENT",
});
const TEXT = Object.freeze({
  A: "Open reduction and internal fixation, right femur, locking plate",
  B: "Debridement of a non-healing ulcer, left foot",
  C: "Open reduction and internal fixation, left femur, locking plate",
  D: "Debridement of an infected wound, right leg",
  E: "Removal of an old plate, right forearm",
});

// Consumables and implants of OT-C (the serial numbers are the makers' own labels on the packs) and the consumables of OT-D.
const ITEMS_C = Object.freeze([
  { code: "SUT-PGA-20", units: 3 },
  { code: "GLV-SURG-7", units: 6 },
  { code: "GAUZE-10X10", units: 20 },
  { code: "CANN-18G", units: 1 },
  { code: "LCP-8H", units: 1, serialNo: "LCP8-26-0417" },
  { code: "SCR-C45-36", units: 1, serialNo: "CS4536-26-1101" },
  { code: "SCR-C45-36", units: 1, serialNo: "CS4536-26-1102" },
  { code: "SCR-C45-36", units: 1, serialNo: "CS4536-26-1103" },
  { code: "SCR-C45-36", units: 1, serialNo: "CS4536-26-1104" },
]);
const ITEMS_D = Object.freeze([
  { code: "SUT-PGA-20", units: 2 },
  { code: "GLV-SURG-7", units: 4 },
  { code: "GAUZE-10X10", units: 10 },
]);

// The safety answers: the item's first allowed answer that needs no reason, except these (no known allergy, no difficult airway, no blood-loss risk, no equipment problem).
const NO_ANSWER = new Set(["KNOWN_ALLERGY", "DIFFICULT_AIRWAY", "BLOOD_LOSS_RISK", "EQUIPMENT_PROBLEMS"]);
const phaseBody = (phase) =>
  completeChecklistPhaseRequest.parse({
    phase,
    items: CHECKLIST_ITEMS.filter((i) => i.phase === phase).map((i) => ({ code: i.code, answer: NO_ANSWER.has(i.code) ? "NO" : i.answers.find((a) => !i.reasonOn.includes(a)), reason: null })),
  });

async function findAdmissions(db) {
  const rows = await db.$queryRaw`
    SELECT a.id::text AS id, a.patient_id::text AS "patientId", r.note, a.status::text AS status, p.uhid
      FROM admission a JOIN admission_request r ON r.id = a.admission_request_id JOIN patient p ON p.id = a.patient_id
     WHERE r.note = ANY(${DEMO_ADMISSION_REQUESTS.filter((q) => KEYS.includes(q.key)).map((q) => q.note)}::text[])`;
  const byNote = new Map(rows.map((r) => [r.note, r]));
  return new Map(KEYS.map((k) => [k, byNote.get(DEMO_ADMISSION_REQUESTS.find((q) => q.key === k).note) ?? null]));
}

export async function seedDemoOt(prisma, { now = () => new Date(), env = {} } = {}) {
  const at = now();
  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: `MISSING_LOGIN_${username}` };
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at));
    people[key] = { userId: u.id, staffId: u.staffId, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms } };
  }
  const url = env.MIGRATION_DATABASE_URL ?? null;
  const [oneTheatre, twoTheatre] = await Promise.all(["OT-1", "OT-2"].map((code) => prisma.otTheatre.findUnique({ where: { code }, select: { id: true } })));
  const services = new Map((await prisma.billableService.findMany({ where: { code: { in: Object.values(PROCEDURES) } }, select: { id: true, code: true } })).map((s) => [s.code, s.id]));
  const items = new Map((await prisma.drugItem.findMany({ where: { code: { in: [...ITEMS_C, ...ITEMS_D].map((i) => i.code) } }, select: { id: true, code: true } })).map((i) => [i.code, i.id]));
  const implants = ["LCP-8H", "SCR-C45-36"].map((code) => items.get(code));
  if (!oneTheatre || !twoTheatre || services.size < Object.keys(PROCEDURES).length || implants.some((id) => !id)) return { skipped: true, reason: "NO_OT_MASTERS" };
  const admissions = await findAdmissions(prisma);
  const result = { skipped: false, cases: {}, planted: { skipped: url === null, reason: url === null ? "NO_OWNER_CONNECTION" : "DONE" } };
  const today = hospitalDate(at);
  const base = { prisma, now: at, items: itemsService.otItems };

  // A case is skipped when its admission is not in the ward, or the booking of its procedure text is already there.
  async function gate(key, admission, text) {
    if (!admission || admission.status !== "IN_WARD") return { skip: { skipped: true, reason: admission ? "NOT_IN_WARD" : "NO_ADMISSION" } };
    const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM ot_booking WHERE admission_id = ${admission.id}::uuid AND procedure_text = ${text}`;
    return n > 0 ? { skip: { skipped: true, reason: "ALREADY_THERE" } } : { skip: null };
  }
  const book = async (admission, who, text, procedure, over) =>
    (
      await booking.createBooking({
        ...base,
        ctx: who.ctx,
        caller: who.caller,
        idem: idem(booking.CREATE_BOOKING_SCOPE, { id: admission.id, text }),
        id: admission.id,
        body: createBookingRequest.parse({
          procedureServiceId: services.get(procedure),
          procedureText: text,
          side: "NOT_APPLICABLE",
          surgeonStaffId: who.staffId,
          assistantText: null,
          anaesthetistStaffId: people.vivek.staffId,
          plannedAnaesthesia: "SPINAL",
          durationMin: 90,
          implantsNeeded: [],
          implantsNote: null,
          notes: null,
          ...over,
        }),
      })
    ).booking;
  const pac = (b, over = {}) =>
    booking.recordPac({
      ...base,
      ctx: people.vivek.ctx,
      caller: people.vivek.caller,
      idem: idem(booking.PAC_SCOPE, { id: b.id }),
      id: b.id,
      body: createPacRequest.parse({
        asaClass: "II",
        emergency: false,
        mallampati: 2,
        airwayNotes: null,
        history: "No previous anaesthetic problems; controlled blood pressure",
        investigations: "Haemoglobin, blood sugar and ECG reviewed",
        fitness: "FIT",
        conditions: null,
        fastingAdvice: "Nil by mouth from 22:00 the night before",
        plannedAnaesthesia: "SPINAL",
        ...over,
      }),
    });
  const consent = (b, who, formNo) =>
    booking.recordConsent({
      ...base,
      ctx: who.ctx,
      caller: who.caller,
      idem: idem(booking.CONSENT_SCOPE, { id: b.id }),
      id: b.id,
      body: procedureConsentRequest.parse({ formNo, signer: { kind: "PATIENT" }, language: "HINDI", signedAt: iso(at.getTime() - 30 * MIN), anaesthesiaIncluded: true }),
    });

  // ---- OT-A: confirmed, today
  {
    const text = TEXT.A;
    const g = await gate("A", admissions.get("N9"), text);
    if (g.skip) result.cases.a = g.skip;
    else {
      let start = ceilMinute(at.getTime() + 2 * HOUR);
      if (hospitalDate(new Date(start)) !== today) start = ceilMinute(at.getTime() + 25 * MIN);
      const b = await book(admissions.get("N9"), people.rajesh, text, PROCEDURES.ORIF, {
        side: "RIGHT",
        theatreId: oneTheatre.id,
        startAt: iso(start),
        durationMin: 120,
        implantsNeeded: [{ itemId: items.get("LCP-8H"), quantity: 1 }, { itemId: items.get("SCR-C45-36"), quantity: 4 }],
        implantsNote: "Plate and screws of the same make; a spare 10-hole plate on request",
        assistantText: "Dr Sameer Kandari",
      });
      await pac(b);
      const done = (await consent(b, people.rajesh, "OT-PC-2026-0411")).booking;
      result.cases.a = { skipped: false, bookingId: done.id, status: done.status, startAt: done.startAt };
    }
  }

  // ---- OT-B: waiting for its pre-anaesthetic check, tomorrow
  {
    const text = TEXT.B;
    const g = await gate("B", admissions.get("N6"), text);
    if (g.skip) result.cases.b = g.skip;
    else {
      const start = Date.parse(startOfHospitalDay(addDays(today, 1)).toISOString()) + 10 * HOUR;
      const b = await book(admissions.get("N6"), people.priya, text, PROCEDURES.DEBRIDEMENT, { side: "LEFT", theatreId: oneTheatre.id, startAt: iso(start), durationMin: 60, plannedAnaesthesia: "LOCAL", notes: "Diabetic foot; dressing by the ward nurse until the operation" });
      const done = (await consent(b, people.priya, "OT-PC-2026-0412")).booking;
      result.cases.b = { skipped: false, bookingId: done.id, status: done.status, startAt: done.startAt };
    }
  }

  // ---- OT-E: a cancelled booking
  {
    const text = TEXT.E;
    const g = await gate("E", admissions.get("N9"), text);
    if (g.skip) result.cases.e = g.skip;
    else {
      const start = Date.parse(startOfHospitalDay(addDays(today, 2)).toISOString()) + 14 * HOUR;
      const b = await book(admissions.get("N9"), people.rajesh, text, PROCEDURES.REMOVAL, { side: "RIGHT", theatreId: oneTheatre.id, startAt: iso(start), durationMin: 60, plannedAnaesthesia: "REGIONAL_BLOCK" });
      const out = await booking.cancelBooking({ ...base, ctx: people.rajesh.ctx, caller: people.rajesh.caller, id: b.id, body: { version: b.version, reason: "The surgery list for the day was changed; to be booked again after the fixation heals" } });
      result.cases.e = { skipped: false, bookingId: b.id, status: out.booking.status };
    }
  }

  // ---- The case runs (OT-C and OT-D): through the services at the OT nurse's desk, then back in time
  const run = async ({ admission, who, text, procedure, over, formNo, planned, times, phases, itemLines, records, close, back }) => {
    const b = await book(admission, who, text, procedure, over);
    await pac(b, { plannedAnaesthesia: planned });
    await consent(b, who, formNo);
    const nurse = { ...base, ctx: people.rajni.ctx, caller: people.rajni.caller };
    let c = (
      await otCase.checkIn({ ...nurse, idem: idem(otCase.CHECK_IN_SCOPE, { id: b.id }), id: b.id, body: checkInRequest.parse({ wristbandCode: admission.uhid }) })
    ).case;
    const t = (ms) => iso(at.getTime() - ms * MIN);
    // never earlier than the minute the phase was completed (O6, OT-F7)
    const after = (ms, name) => iso(Math.max(at.getTime() - ms * MIN, Math.floor(Date.parse(c.checklist.phases.find((p) => p.phase === name).completedAt) / MIN) * MIN));
    const put = async (fields) => {
      c = (await otCase.setTimes({ ...nurse, id: c.id, body: setCaseTimesRequest.parse({ version: c.version, ...fields }) })).case;
    };
    const phase = async (p) => {
      c = (await otCase.completePhase({ ...nurse, id: c.id, body: phaseBody(p) })).case;
    };
    await put({ inOtAt: t(times.in) });
    await phase("SIGN_IN");
    await put({ anaesthesiaStartAt: t(times.anaesthesiaStart) });
    await phase("TIME_OUT");
    await put({ incisionAt: after(times.incision, "TIME_OUT") });
    for (const line of itemLines) {
      await itemsService.recordItem({
        ...nurse,
        idem: idem(itemsService.ITEM_USE_SCOPE, { id: c.id, code: line.code }),
        id: c.id,
        body: recordItemUseRequest.parse({ itemId: items.get(line.code), batchId: null, units: line.units, serialNo: line.serialNo ?? null }),
      });
    }
    if (phases === 3) {
      await put({ closureAt: after(times.closure, "TIME_OUT"), anaesthesiaEndAt: after(times.anaesthesiaEnd, "TIME_OUT") });
      await phase("SIGN_OUT");
      await put({ outOtAt: after(times.out, "SIGN_OUT"), outTo: "WARD" });
    }
    if (records) {
      const an = { ...base, ctx: people.vivek.ctx, caller: people.vivek.caller, id: c.id };
      c = (await otCase.saveAnaesthesia({ ...an, body: saveAnaesthesiaRecordRequest.parse({ version: 0, anaesthesiaType: "SPINAL", asaClass: "II", airwayDevice: null, drugsAndDoses: "Bupivacaine heavy 15 mg intrathecal; ondansetron 4 mg IV", fluidsAndBlood: "Ringer lactate 1000 ml", estimatedBloodLossMl: 350, events: "Stable throughout; no complications" }) })).case;
      c = (await otCase.signAnaesthesia({ ...an, body: signRecordRequest.parse({ version: c.anaesthesiaRecord.version }) })).case;
      const sg = { ...base, ctx: who.ctx, caller: who.caller, id: c.id };
      c = (
        await otCase.saveNote({
          ...sg,
          body: saveOperationNoteRequest.parse({
            version: 0,
            procedureServiceId: services.get(procedure),
            procedureText: text,
            side: over.side ?? "NOT_APPLICABLE",
            findings: "Comminuted fracture of the shaft of the femur, no neurovascular injury",
            steps: "Supine on the fracture table. Lateral approach. Fracture reduced under the image intensifier and fixed with a locking plate and cortical screws. Wound closed in layers over a drain.",
            specimens: null,
            estimatedBloodLossMl: 350,
            complications: null,
            postOpInstructions: "Non weight bearing for six weeks; check X-ray at two weeks; drain out at 48 hours",
          }),
        })
      ).case;
      c = (await otCase.signNote({ ...sg, body: signRecordRequest.parse({ version: c.operationNote.version }) })).case;
    }
    if (close) c = (await otCase.closeCase({ ...nurse, idem: idem(otCase.CLOSE_SCOPE, { id: c.id }), id: c.id, body: closeCaseRequest.parse({ version: c.version }) })).case;
    await plantOtPast({ url, ops: [{ userId: people.rajni.userId, bookingId: b.id, bookingBackSec: back.booking, caseId: c.id, caseBackSec: back.case }] });
    return { skipped: false, bookingId: b.id, caseId: c.id, status: c.status, closeMissing: c.closeMissing.map((m) => m.code) };
  };

  // OT-C: the left femur of N9, closed yesterday
  {
    const g = await gate("C", admissions.get("N9"), TEXT.C);
    if (g.skip) result.cases.c = g.skip;
    else if (url === null) result.cases.c = { skipped: true, reason: "NO_OWNER_CONNECTION" };
    else {
      result.cases.c = await run({
        admission: admissions.get("N9"),
        who: people.rajesh,
        text: TEXT.C,
        procedure: PROCEDURES.ORIF,
        over: { side: "LEFT", theatreId: twoTheatre.id, startAt: iso(ceilMinute(at.getTime() + 10 * MIN)), durationMin: 120, implantsNeeded: [{ itemId: items.get("LCP-8H"), quantity: 1 }, { itemId: items.get("SCR-C45-36"), quantity: 4 }] },
        formNo: "OT-PC-2026-0409",
        planned: "SPINAL",
        times: { in: 100, anaesthesiaStart: 95, incision: 85, closure: 35, anaesthesiaEnd: 30, out: 25 },
        phases: 3,
        itemLines: ITEMS_C,
        records: true,
        close: true,
        back: { booking: 24 * 3600, case: 24 * 3600 },
      });
    }
  }

  // OT-D: a wound debridement in progress for N7, the sign-out still to do
  {
    const g = await gate("D", admissions.get("N7"), TEXT.D);
    if (g.skip) result.cases.d = g.skip;
    else if (url === null) result.cases.d = { skipped: true, reason: "NO_OWNER_CONNECTION" };
    else {
      result.cases.d = await run({
        admission: admissions.get("N7"),
        who: people.anil,
        text: TEXT.D,
        procedure: PROCEDURES.DEBRIDEMENT,
        over: { side: "RIGHT", theatreId: twoTheatre.id, startAt: iso(ceilMinute(at.getTime() + 8 * MIN)), durationMin: 90, plannedAnaesthesia: "LOCAL" },
        formNo: "OT-PC-2026-0410",
        planned: "LOCAL",
        times: { in: 70, anaesthesiaStart: 65, incision: 50 },
        phases: 2,
        itemLines: ITEMS_D,
        records: false,
        close: false,
        back: { booking: 80 * 60, case: 0 },
      });
    }
  }
  return result;
}
