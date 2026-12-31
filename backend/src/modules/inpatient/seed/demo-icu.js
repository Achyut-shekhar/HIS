// The ICU stay's demo cases for his_dev (slice 23, I11). Only the demo seed (src/demo-seed.js) calls this, after the ICU doctor (girish.negi), the ICU nurse
// (lalita.rawat), the ward nurse of the medical ward (geeta.juyal), the ward admissions and their back-dated stays. Devices go through the real service as the
// people the workflow names (the nurse, the ICU doctor, the ward nurse); the past hourly entries cannot (the live rules allow two hours), so they are planted as the
// database owner (plantIcu: the guards off for the inserts, the table checks and the pairing check on), which needs env.MIGRATION_DATABASE_URL. Every case is skipped on
// its own, with a reason, when its patient is not in the right bed or it is already there, so a second run, and a run on an already seeded his_dev, add nothing.
// All times are relative to the run.
//
//   ICU-A  E (the emergency case, in the ICU): the ventilator (endotracheal tube, put in in the emergency department 26 hours ago), a central line (right internal
//          jugular, put in 25 hours ago in the unit by the ICU doctor: before the last midnight at any seed hour, so yesterday's
//          census counts it; at 20 hours a seed after 20:00 put it in after midnight, decision 0042) and a urinary catheter; hourly entries for the last six hours, the last one 30 minutes ago.
//   ICU-B  R6 (the urgent OPD admission, in the ICU): a urinary catheter only; the last hourly entry 2.5 hours ago, so "Hourly chart overdue" shows.
//   ICU-C  E again: an earlier central line (left subclavian) removed yesterday (no longer needed), and one hourly entry entered in error, with its reason.
//   ICU-D  N6 (the medical ward): a urinary catheter on the ward; it shows on Devices and counts on the medical ward's device days.
// The device days of the censuses the census seed already took are not recomputed: they carry device counts from the next midnight census on (a "Run again" of an
// older day counts the devices recorded as they were at that day's instant).
import { randomUUID } from "node:crypto";
import { deviceInsertRequest } from "@his/shared/contracts/icu";
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { scoreObservation } from "@his/shared/ews-rules";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { DEMO_ADMISSION_REQUESTS } from "./demo-requests.js";
import { DEVICE_SCOPE, insertDevice } from "../features/devices/devices.service.js";
import { plantIcu } from "../features/icu-chart/icu.plant.js";
import { loadScale } from "../features/nursing/scale.js";

const USERS = { girish: "girish.negi", lalita: "lalita.rawat", geeta: "geeta.juyal" };
const MIN = 60_000;
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

/** The vitals of the ventilated patient of ICU-A, newest first (index 0 is 30 minutes ago): sedated, settling; FiO2 weaned from 60 to 45 per cent. */
const A_SERIES = Object.freeze([
  { minutes: 30, vitals: { respiratoryRate: 16, spo2: 97, onOxygen: true, systolicBp: 118, diastolicBp: 66, pulse: 92, temperatureTenths: 372, consciousness: "VOICE" }, icu: { cvpCmH2o: 9, gcsEye: 2, gcsVerbal: "T", gcsMotor: 4, rass: -2, ventMode: "SIMV", fio2: 45, peep: 8, setRate: 14, tidalVolumeMl: 450, peakPressure: 22, glucoseMgDl: 138 }, fluids: [{ direction: "IN", route: "IV", volumeMl: 100 }, { direction: "OUT", route: "URINE", volumeMl: 60 }] },
  { minutes: 90, vitals: { respiratoryRate: 17, spo2: 96, onOxygen: true, systolicBp: 112, diastolicBp: 64, pulse: 96, temperatureTenths: 374, consciousness: "VOICE" }, icu: { cvpCmH2o: 8, gcsEye: 2, gcsVerbal: "T", gcsMotor: 4, rass: -2, ventMode: "SIMV", fio2: 50, peep: 8, setRate: 14, tidalVolumeMl: 450, peakPressure: 24, glucoseMgDl: 146 }, fluids: [{ direction: "IN", route: "IV", volumeMl: 100 }, { direction: "OUT", route: "URINE", volumeMl: 45 }] },
  { minutes: 150, vitals: { respiratoryRate: 18, spo2: 95, onOxygen: true, systolicBp: 108, diastolicBp: 62, pulse: 98, temperatureTenths: 376, consciousness: "VOICE" }, icu: { cvpCmH2o: 8, gcsEye: 2, gcsVerbal: "T", gcsMotor: 4, rass: -3, ventMode: "SIMV", fio2: 50, peep: 8, setRate: 14, tidalVolumeMl: 450, peakPressure: 24, glucoseMgDl: 152 }, fluids: [{ direction: "IN", route: "IV", volumeMl: 100 }, { direction: "OUT", route: "URINE", volumeMl: 50 }] },
  { minutes: 210, vitals: { respiratoryRate: 18, spo2: 94, onOxygen: true, systolicBp: 104, diastolicBp: 60, pulse: 102, temperatureTenths: 378, consciousness: "VOICE" }, icu: { cvpCmH2o: 7, gcsEye: 2, gcsVerbal: "T", gcsMotor: 4, rass: -3, ventMode: "VC", fio2: 60, peep: 10, setRate: 14, tidalVolumeMl: 450, peakPressure: 26, glucoseMgDl: 161 }, fluids: [{ direction: "IN", route: "IV", volumeMl: 150 }, { direction: "OUT", route: "URINE", volumeMl: 40 }] },
  { minutes: 270, vitals: { respiratoryRate: 20, spo2: 93, onOxygen: true, systolicBp: 100, diastolicBp: 58, pulse: 106, temperatureTenths: 379, consciousness: "PAIN" }, icu: { cvpCmH2o: 7, gcsEye: 2, gcsVerbal: "T", gcsMotor: 3, rass: -3, ventMode: "VC", fio2: 60, peep: 10, setRate: 14, tidalVolumeMl: 450, peakPressure: 27, glucoseMgDl: 170 }, fluids: [{ direction: "IN", route: "IV", volumeMl: 150 }] },
  { minutes: 330, vitals: { respiratoryRate: 20, spo2: 92, onOxygen: true, systolicBp: 98, diastolicBp: 56, pulse: 108, temperatureTenths: 380, consciousness: "PAIN" }, icu: { cvpCmH2o: 6, gcsEye: 1, gcsVerbal: "T", gcsMotor: 3, rass: -4, ventMode: "VC", fio2: 60, peep: 10, setRate: 14, tidalVolumeMl: 450, peakPressure: 28, glucoseMgDl: 178 }, fluids: [{ direction: "IN", route: "IV", volumeMl: 150 }, { direction: "OUT", route: "URINE", volumeMl: 35 }] },
]);
const A_INFUSIONS = Object.freeze(["Noradrenaline 6 mL/h", "Midazolam 4 mg/h", "Fentanyl 50 mcg/h"]);

/** The stable OPD patient of ICU-B, not ventilated: charted 2.5 and 4.5 hours ago. */
const B_SERIES = Object.freeze([
  { minutes: 150, vitals: { respiratoryRate: 20, spo2: 95, onOxygen: true, systolicBp: 128, diastolicBp: 76, pulse: 84, temperatureTenths: 368, consciousness: "ALERT" }, icu: { cvpCmH2o: 6, gcsEye: 4, gcsVerbal: 5, gcsMotor: 6, pupilLeftMm: 3, pupilLeftReaction: "BRISK", pupilRightMm: 3, pupilRightReaction: "BRISK", rass: 0, fio2: 35, glucoseMgDl: 124 }, fluids: [{ direction: "IN", route: "ORAL", volumeMl: 200 }, { direction: "OUT", route: "URINE", volumeMl: 150 }] },
  { minutes: 270, vitals: { respiratoryRate: 22, spo2: 94, onOxygen: true, systolicBp: 132, diastolicBp: 80, pulse: 88, temperatureTenths: 369, consciousness: "ALERT" }, icu: { cvpCmH2o: 6, gcsEye: 4, gcsVerbal: 5, gcsMotor: 6, rass: 0, fio2: 40, glucoseMgDl: 131 }, fluids: [{ direction: "IN", route: "IV", volumeMl: 100 }] },
]);

/** Where the two ICU patients are: the E and R6 admissions in the unit "ICU" (the emergency one and the OPD one), and N6 in the ward (by its request's note). */
async function findPatients(db) {
  const icu = await db.$queryRaw`
    SELECT a.id::text AS id, a.status::text AS status, a.is_emergency AS "isEmergency", un.kind::text AS kind, un.code AS "unitCode"
      FROM admission a JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL JOIN bed b ON b.id = st.bed_id JOIN unit un ON un.id = b.unit_id
     WHERE a.status = 'IN_WARD' AND un.code = 'ICU' ORDER BY a.admission_no`;
  const [n6] = await db.$queryRaw`
    SELECT a.id::text AS id, a.status::text AS status, un.kind::text AS kind, un.code AS "unitCode"
      FROM admission a JOIN admission_request r ON r.id = a.admission_request_id
      LEFT JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL LEFT JOIN bed b ON b.id = st.bed_id LEFT JOIN unit un ON un.id = b.unit_id
     WHERE r.note = ${DEMO_ADMISSION_REQUESTS.find((q) => q.key === "N6").note}`;
  return { E: icu.find((a) => a.isEmergency) ?? null, R6: icu.find((a) => !a.isEmergency) ?? null, N6: n6 ?? null };
}

export async function seedDemoIcu(prisma, { now = () => new Date(), env = {} } = {}) {
  const at = now();
  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: `MISSING_LOGIN_${username}` };
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at));
    people[key] = { userId: u.id, staffId: u.staffId, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms } };
  }
  const url = env.MIGRATION_DATABASE_URL ?? null;
  const found = await findPatients(prisma);
  const scale = await loadScale(prisma);
  const today = hospitalDate(at);
  const yesterdayAt = (hours) => Date.parse(startOfHospitalDay(addDays(today, -1)).toISOString()) + hours * HOUR; // yesterday, hours into the hospital day
  const ago = (minutes) => at.getTime() - minutes * MIN;
  const result = { skipped: false, cases: {}, planted: { skipped: url === null, reason: url === null ? "NO_OWNER_CONNECTION" : "DONE" }, deviceDays: { skipped: true, reason: "FROM_NEXT_CENSUS" } };

  const count = async (text) => (await prisma.$queryRawUnsafe(text))[0].n;
  const hasDevice = (id, where = "") => count(`SELECT count(*)::int AS n FROM ip_device_episode WHERE admission_id = '${id}'::uuid ${where}`);
  const hasEntries = (id, where = "") => count(`SELECT count(*)::int AS n FROM ip_observation WHERE admission_id = '${id}'::uuid AND icu_entry ${where}`);
  const inIcu = (p) => (!p ? "NO_ADMISSION" : p.status !== "IN_WARD" ? "NOT_IN_WARD" : p.kind !== "ICU" ? "NOT_IN_ICU_BED" : null);

  const device = async (admission, who, shape, over) => {
    const body = deviceInsertRequest.parse({ side: null, insertedByStaffId: null, note: null, ...shape, ...over });
    return (await insertDevice({ prisma, ctx: who.ctx, caller: who.caller, idem: idem(DEVICE_SCOPE, { id: admission.id, ...body }), id: admission.id, body, now: at })).device;
  };
  const entryOps = (admission, series, nurse, infusions) =>
    series.map((s) => ({
      type: "entry",
      admissionId: admission.id,
      userId: nurse.userId,
      observedAt: iso(ago(s.minutes)),
      recordedAt: iso(ago(s.minutes - 2)),
      values: s.vitals,
      icu: { ...s.icu, infusions: infusions ?? [] },
      fluids: s.fluids,
      score: scoreObservation(s.vitals, scale),
      scaleVersionId: scale.id,
    }));
  const plant = (ops) => plantIcu({ url, ops });

  // ---- ICU-A: the ventilated patient of the emergency case
  {
    const why = inIcu(found.E);
    if (why) result.cases.a = { skipped: true, reason: why };
    else {
      const a = { devices: null, entries: null };
      if ((await hasDevice(found.E.id, "AND status <> 'ENTERED_IN_ERROR' AND kind = 'VENTILATOR'")) > 0) a.devices = { skipped: true, reason: "ALREADY_THERE" };
      else {
        const vent = await device(found.E, people.lalita, { kind: "VENTILATOR", detail: "ENDOTRACHEAL_TUBE" }, { insertedAt: iso(ago(26 * 60)), insertedWhere: "EMERGENCY" });
        const line = await device(found.E, people.girish, { kind: "CENTRAL_LINE", detail: "INTERNAL_JUGULAR", side: "RIGHT" }, { insertedAt: iso(ago(25 * 60)), insertedWhere: "THIS_UNIT", insertedByStaffId: people.girish.staffId });
        const cath = await device(found.E, people.lalita, { kind: "URINARY_CATHETER", detail: "URETHRAL" }, { insertedAt: iso(ago(25 * 60)), insertedWhere: "THIS_UNIT", insertedByStaffId: people.lalita.staffId });
        a.devices = { skipped: false, ventilatorId: vent.id, centralLineId: line.id, catheterId: cath.id };
      }
      if (url === null) a.entries = { skipped: true, reason: "NO_OWNER_CONNECTION" };
      else if ((await hasEntries(found.E.id)) > 0) a.entries = { skipped: true, reason: "ALREADY_THERE" };
      else {
        await plant(entryOps(found.E, A_SERIES, people.lalita, A_INFUSIONS));
        a.entries = { skipped: false, count: A_SERIES.length };
      }
      result.cases.a = { skipped: false, ...a };
    }
  }

  // ---- ICU-B: the OPD patient, overdue
  {
    const why = inIcu(found.R6);
    if (why) result.cases.b = { skipped: true, reason: why };
    else {
      const b = { devices: null, entries: null };
      if ((await hasDevice(found.R6.id, "AND status <> 'ENTERED_IN_ERROR'")) > 0) b.devices = { skipped: true, reason: "ALREADY_THERE" };
      else {
        const cath = await device(found.R6, people.lalita, { kind: "URINARY_CATHETER", detail: "URETHRAL" }, { insertedAt: iso(ago(20 * 60)), insertedWhere: "THIS_UNIT", insertedByStaffId: people.lalita.staffId });
        b.devices = { skipped: false, catheterId: cath.id };
      }
      if (url === null) b.entries = { skipped: true, reason: "NO_OWNER_CONNECTION" };
      else if ((await hasEntries(found.R6.id)) > 0) b.entries = { skipped: true, reason: "ALREADY_THERE" };
      else {
        await plant(entryOps(found.R6, B_SERIES, people.lalita, ["Normal saline 75 mL/h"]));
        b.entries = { skipped: false, count: B_SERIES.length };
      }
      result.cases.b = { skipped: false, ...b };
    }
  }

  // ---- ICU-C: a central line taken out yesterday and an entry entered in error (the patient of ICU-A)
  {
    const why = inIcu(found.E);
    if (why) result.cases.c = { skipped: true, reason: why };
    else if (url === null) result.cases.c = { skipped: true, reason: "NO_OWNER_CONNECTION" };
    else if ((await hasDevice(found.E.id, "AND kind = 'CENTRAL_LINE' AND status = 'REMOVED'")) > 0 || (await hasEntries(found.E.id, "AND status = 'ENTERED_IN_ERROR'")) > 0) result.cases.c = { skipped: true, reason: "ALREADY_THERE" };
    else {
      const wrong = { minutes: 60, vitals: { respiratoryRate: 24, spo2: 91, onOxygen: true, systolicBp: 86, diastolicBp: 48, pulse: 128, temperatureTenths: 391, consciousness: "PAIN" }, icu: { cvpCmH2o: 3, gcsEye: 1, gcsVerbal: "T", gcsMotor: 2, rass: -4, ventMode: "VC", fio2: 80, peep: 12, glucoseMgDl: 62 }, fluids: [] };
      await plant([
        {
          type: "device",
          admissionId: found.E.id,
          userId: people.girish.userId,
          kind: "CENTRAL_LINE",
          detail: "SUBCLAVIAN",
          side: "LEFT",
          insertedAt: iso(yesterdayAt(-14)), // the day before yesterday, 10:00
          insertedWhere: "THIS_UNIT",
          insertedByStaffId: people.girish.staffId,
          recordedAt: iso(yesterdayAt(-13)),
          removed: { at: iso(yesterdayAt(14)), reason: "NO_LONGER_NEEDED", userId: people.lalita.userId },
        },
        {
          ...entryOps(found.E, [wrong], people.lalita, [])[0],
          error: { at: iso(ago(40)), reason: "Entered on the wrong patient's chart", userId: people.lalita.userId },
        },
      ]);
      result.cases.c = { skipped: false, removedLine: true, enteredInError: true };
    }
  }

  // ---- ICU-D: a catheter on a ward patient
  {
    const n6 = found.N6;
    if (!n6) result.cases.d = { skipped: true, reason: "NO_ADMISSION" };
    else if (n6.status !== "IN_WARD") result.cases.d = { skipped: true, reason: "NOT_IN_WARD" };
    else if ((await hasDevice(n6.id, "AND status <> 'ENTERED_IN_ERROR'")) > 0) result.cases.d = { skipped: true, reason: "ALREADY_THERE" };
    else {
      const cath = await device(n6, people.geeta, { kind: "URINARY_CATHETER", detail: "URETHRAL" }, { insertedAt: iso(ago(18 * 60)), insertedWhere: "THIS_UNIT", insertedByStaffId: people.geeta.staffId });
      result.cases.d = { skipped: false, catheterId: cath.id };
    }
  }
  return result;
}
