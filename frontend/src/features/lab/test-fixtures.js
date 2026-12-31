// Synthetic laboratory data for frontend tests: made-up names and numbers,
// never real people. Shapes are exactly what the API answers (the header
// comment of shared/src/contracts/lab.js), not what a screen would find handy.
import { UHID, uuid } from "../opd/test-fixtures.js";

export { UHID, uuid };
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const PHLEBOTOMIST = Object.freeze(["lab.sample.collect"]);
export const TECHNICIAN = Object.freeze([
  "lab.sample.collect",
  "lab.sample.receive",
  "lab.worklist.read",
  "lab.result.enter",
  "lab.result.verify",
  "lab.report.read",
  "lab.critical.record",
]);
export const PATHOLOGIST = Object.freeze(["lab.worklist.read", "lab.report.read", "lab.report.release", "lab.report.amend", "lab.critical.record", "lab.critical.oversee"]);
export const SUPERINTENDENT = Object.freeze(["lab.report.read", "lab.critical.oversee"]);
export const DOCTOR_LAB = Object.freeze(["lab.report.read"]);
export const NURSE_LAB = Object.freeze(["lab.status.read"]);

export const ENCOUNTER_ID = uuid("f1");
export const ITEM_ID = uuid("e1");
export const SAMPLE_ID = uuid("a5");
export const CRITICAL_ID = uuid("c7");

export const PATIENT = Object.freeze({ id: uuid("61"), uhid: UHID, fullName: "Qwertyu Asdfghj", sex: "FEMALE", ageText: "40 y", ageEstimated: false });
export const PERSON_TECH = Object.freeze({ staffId: uuid("b1"), fullName: "Kz Technician" });
export const PERSON_PATH = Object.freeze({ staffId: uuid("b2"), fullName: "Dr Zp Pathologist" });
export const DOCTOR = Object.freeze({ fullName: "Dr Zqone Kxw" });

/** A test on the collection list. */
export const collectionTest = (over = {}) => ({
  orderItemId: uuid("e1"),
  name: "Zq complete blood count",
  container: "EDTA",
  priority: "ROUTINE",
  state: "READY",
  recollectReason: null,
  ...over,
});

/** A visit on the collection list (POST /lab/collection/search). */
export const collectionVisit = (over = {}) => ({
  encounterId: ENCOUNTER_ID,
  visitNo: "1234567897",
  serviceDate: "2026-12-17",
  patient: PATIENT,
  doctor: DOCTOR,
  tests: [collectionTest()],
  ...over,
});

export const COLLECTED_SAMPLE = Object.freeze({
  id: SAMPLE_ID,
  sampleNo: "SM-2627-000001",
  container: "EDTA",
  status: "COLLECTED",
  collectedAt: "2026-12-17T04:30:00.000Z",
  collectedBy: PERSON_TECH,
  idConfirmedBy: PERSON_TECH,
  idConfirmedAt: "2026-12-17T04:30:00.000Z",
  tests: [{ orderItemId: ITEM_ID, name: "Zq complete blood count" }],
});

export const LABEL = Object.freeze({
  sampleNo: "SM-2627-000001",
  barcodeValue: "SM-2627-000001",
  container: "EDTA",
  containerLabel: "EDTA (lavender)",
  patient: { fullName: PATIENT.fullName, uhid: UHID, ageText: "40 y", sex: "FEMALE" },
  tests: ["Zq complete blood count"],
  collectedAt: "2026-12-17T04:30:00.000Z",
  urgent: false,
});

export const RECEIVED_SAMPLE = Object.freeze({
  id: SAMPLE_ID,
  version: 1,
  sampleNo: "SM-2627-000001",
  status: "RECEIVED",
  receivedAt: "2026-12-17T04:40:00.000Z",
  receivedBy: PERSON_TECH,
  patient: PATIENT,
  tests: ["Zq complete blood count"],
});

/** A parameter of a test (GET /lab/tests/:orderItemId). */
export const parameter = (over = {}) => ({
  code: "HB",
  name: "Haemoglobin",
  unit: "g/dL",
  kind: "NUMERIC",
  decimals: 1,
  order: 1,
  range: { low: "12", high: "15.5", text: null },
  critical: { low: "7", high: null },
  value: null,
  flag: null,
  delta: false,
  previousValue: null,
  previousAt: null,
  change: null,
  ...over,
});

/** One test (GET /lab/tests/:orderItemId -> { test }). */
export const labTest = (over = {}) => ({
  orderItemId: ITEM_ID,
  version: 1,
  name: "Zq complete blood count",
  status: "RECEIVED",
  needsPathologist: true,
  priority: "ROUTINE",
  sample: { id: SAMPLE_ID, sampleNo: "SM-2627-000001", container: "EDTA", collectedAt: "2026-12-17T04:30:00.000Z", receivedAt: "2026-12-17T04:40:00.000Z" },
  patient: PATIENT,
  rangeSetVersion: 1,
  provisional: true,
  parameters: [parameter(), parameter({ code: "TLC", name: "Total leucocyte count", unit: "x10^3/uL", order: 2, range: { low: "4", high: "11", text: null }, critical: null })],
  enteredBy: null,
  verifiedBy: null,
  releasedBy: null,
  versions: [],
  ...over,
});

/** A released report (ReportView). */
export const reportView = (over = {}) => ({
  versionNo: 1,
  latestVersionNo: 1,
  amended: false,
  amendReason: null,
  releasedAt: "2026-12-17T05:10:00.000Z",
  hospitalName: "GEIMS",
  patient: PATIENT,
  sampleNo: "SM-2627-000001",
  collectedAt: "2026-12-17T04:30:00.000Z",
  receivedAt: "2026-12-17T04:40:00.000Z",
  testName: "Zq complete blood count",
  rangeSetVersion: 1,
  provisional: true,
  provisionalLine: "Reference ranges are provisional, pending the pathologists' approval",
  parameters: [
    { name: "Haemoglobin", unit: "g/dL", value: "10.2", flag: "LOW", range: { low: "12", high: "15.5", text: null }, delta: true, previousValue: "12.1", previousAt: "2026-12-10" },
    { name: "Total leucocyte count", unit: "x10^3/uL", value: "7.2", flag: "NORMAL", range: { low: "4", high: "11", text: null }, delta: false, previousValue: null, previousAt: null },
  ],
  enteredBy: PERSON_TECH,
  verifiedBy: PERSON_TECH,
  releasedBy: PERSON_PATH,
  versions: [{ versionNo: 1, releasedAt: "2026-12-17T05:10:00.000Z", amendReason: null }],
  ...over,
});

/** A row of the doctor's card (GET /lab/visits/:encounterId/results -> { visitId, tests }). */
export const cardTest = (over = {}) => ({
  orderItemId: ITEM_ID,
  name: "Zq complete blood count",
  status: "IN_THE_LAB",
  statusText: "In the lab",
  sampleRejectedReason: null,
  released: null,
  criticalPending: null,
  critical: null,
  ...over,
});

/** A worklist row. */
export const worklistTest = (over = {}) => ({
  orderItemId: ITEM_ID,
  version: 1,
  name: "Zq complete blood count",
  priority: "ROUTINE",
  sampleNo: "SM-2627-000001",
  container: "EDTA",
  patient: PATIENT,
  doctor: DOCTOR,
  status: "RECEIVED",
  hasCritical: false,
  receivedAt: "2026-12-17T04:40:00.000Z",
  resultedAt: null,
  verifiedAt: null,
  releasedAt: null,
  ...over,
});

/** A critical entry. */
export const criticalEntry = (over = {}) => ({
  id: CRITICAL_ID,
  status: "open",
  openedAt: "2026-12-17T05:00:00.000Z",
  ageMinutes: 10,
  testName: "Zq complete blood count",
  parameter: "Haemoglobin",
  value: "6.1",
  flag: "CRITICAL_LOW",
  patient: PATIENT,
  doctor: { staffId: uuid("a1"), fullName: "Dr Zqone Kxw" },
  verifiedBy: PERSON_TECH,
  closedAt: null,
  closedHow: null,
  recipient: null,
  ...over,
});
