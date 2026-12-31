// Synthetic ICU data for frontend tests: made-up names, shaped as the API answers (the header of shared/src/contracts/icu.js).
// The fakes in the tests answer only the paths of that header (CONTRACT_PATHS says which); the requests are checked against the shared schemas.
import { gcsTotal, deviceLabel, meanArterialPressure } from "@his/shared/contracts/icu";
import { ADMISSION_ID, NURSE, UNIT_ID, score, uuid } from "../chart/chart-fixtures.js";

export { ADMISSION_ID, NURSE, UNIT_ID, score, uuid };
export const AT = `/inpatient/admissions/${ADMISSION_ID}`;
export const ICU = `${AT}/icu`;
export const DEVICES = `${AT}/devices`;
export const WINDOW = Object.freeze({ from: "2026-12-18T05:00:00.000Z", to: "2026-12-19T05:00:00.000Z" });
export const ICU_UNIT = Object.freeze({ id: uuid("c1"), name: "Intensive care unit" });

export const ICU_NURSE_CODES = Object.freeze(["inpatient.chart.read", "inpatient.observation.record", "inpatient.admission.read", "inpatient.ward.care", "inpatient.icu.chart.record", "inpatient.device.record"]);
export const VIEWER_CODES = Object.freeze(["inpatient.chart.read", "inpatient.admission.read", "inpatient.ward.care"]);

/** The paths the ICU tab may call (the header of shared/src/contracts/icu.js, plus the chart's own reads). */
export const CONTRACT_PATHS = Object.freeze([
  new RegExp(`^${AT}/(chart|observations)$`), // the chart and its default tab's own reads
  new RegExp(`^${AT}/icu(\\?to=[^&]+)?$`),
  new RegExp(`^${AT}/icu-entries$`),
  /^\/inpatient\/icu-entries\/[0-9a-f-]{36}\/entered-in-error$/,
  new RegExp(`^${AT}/devices$`),
  /^\/inpatient\/devices\/[0-9a-f-]{36}\/remove$/,
  /^\/inpatient\/devices\/[0-9a-f-]{36}\/entered-in-error$/,
]);

export const entry = (over = {}) => {
  const base = {
    id: uuid("e1"),
    version: 0,
    observedAt: "2026-12-19T04:00:00.000Z",
    recordedAt: "2026-12-19T04:05:00.000Z",
    recordedBy: NURSE,
    late: false,
    status: "ACTIVE",
    enteredInError: null,
    respiratoryRate: 18,
    spo2: 96,
    onOxygen: true,
    systolicBp: 100,
    diastolicBp: 60,
    pulse: 88,
    temperatureTenths: 372,
    consciousness: "ALERT",
    painScore: null,
    cvpCmH2o: 8,
    rass: -1,
    glucoseMgDl: 140,
    infusions: ["Noradrenaline 6 mL/h"],
    note: null,
    fluids: [],
    score: score(),
    ...over,
  };
  // The computed parts follow the shared rules, as the server stores them.
  base.meanArterialPressure ??= meanArterialPressure(base.systolicBp, base.diastolicBp);
  if (base.gcs === undefined) {
    const g = gcsTotal({ gcsEye: 3, gcsVerbal: "T", gcsMotor: 5 });
    base.gcs = { eye: 3, verbal: "T", motor: 5, total: g.total, intubated: g.intubated, text: g.text };
  }
  base.pupils ??= { leftMm: 3, leftReaction: "BRISK", rightMm: 3, rightReaction: "BRISK" };
  base.vent ??= { mode: "VC", fio2: 40, peep: 5, setRate: 14, tidalVolumeMl: 450, peakPressure: 24 };
  return base;
};

export function flowsheet(over = {}) {
  return {
    admissionId: ADMISSION_ID,
    ...WINDOW,
    inIcuBed: true,
    hasEntries: true,
    unit: ICU_UNIT,
    entries: [entry()],
    hasEarlier: false,
    hourly: { dueAt: "2026-12-19T05:00:00.000Z", overdue: false, overdueSince: null, lastEntryAt: "2026-12-19T04:00:00.000Z" },
    scale: { version: 1, status: "PROVISIONAL", provisional: true, name: "NEWS2-based default" },
    youCan: { record: true },
    ...over,
  };
}

export const device = (over = {}) => {
  const d = {
    id: uuid("d1"),
    version: 0,
    admissionId: ADMISSION_ID,
    kind: "VENTILATOR",
    detail: "ENDOTRACHEAL_TUBE",
    side: null,
    insertedAt: "2026-12-17T05:00:00.000Z",
    insertedWhere: "THIS_UNIT",
    insertedBy: NURSE,
    recordedBy: NURSE,
    recordedAt: "2026-12-17T05:10:00.000Z",
    lateRecord: false,
    note: null,
    status: "IN_PLACE",
    removedAt: null,
    removalReason: null,
    removalReasonNote: null,
    removedBy: null,
    enteredInError: null,
    dayNow: 3,
    youCan: { remove: true, enteredInError: true },
    ...over,
  };
  d.label = deviceLabel(d);
  return d;
};

export const devicesAnswer = (list, over = {}) => ({ admissionId: ADMISSION_ID, devices: list, youCan: { record: true }, unit: ICU_UNIT, ...over });
