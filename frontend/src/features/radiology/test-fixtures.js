// Synthetic radiology data for frontend tests: made-up names and numbers, never
// real people. Shapes are exactly what the API answers (the header comment of
// shared/src/contracts/radiology.js), not what a screen would find handy.
import { UHID, uuid } from "../opd/test-fixtures.js";

export { UHID, uuid };
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const DESK = Object.freeze(["radiology.booking.manage", "radiology.calendar.read", "radiology.machine.manage"]);
export const RADIOGRAPHER = Object.freeze(["radiology.study.perform", "radiology.calendar.read", "radiology.report.read"]);
export const RADIOLOGIST = Object.freeze(["radiology.report.write", "radiology.report.read", "radiology.calendar.read", "radiology.critical.record"]);
export const SUPERINTENDENT = Object.freeze(["radiology.report.read", "lab.critical.oversee"]);
export const DOCTOR_RADIOLOGY = Object.freeze(["radiology.report.read"]);
export const NURSE_RADIOLOGY = Object.freeze(["radiology.status.read"]);

export const ENCOUNTER_ID = uuid("f1");
export const ITEM_ID = uuid("e1");
export const BOOKING_ID = uuid("b1");
export const MACHINE_ID = uuid("d1");
export const CRITICAL_ID = uuid("c7");

export const PATIENT = Object.freeze({ id: uuid("61"), uhid: UHID, fullName: "Qwertyu Asdfghj", sex: "FEMALE", ageText: "40 y", ageEstimated: false });
export const PERSON_RADIOGRAPHER = Object.freeze({ staffId: uuid("b3"), fullName: "Kz Radiographer" });
export const PERSON_RADIOLOGIST = Object.freeze({ staffId: uuid("b4"), fullName: "Dr Zp Radiologist" });
export const DOCTOR = Object.freeze({ fullName: "Dr Zqone Kxw" });

/** A machine (GET /radiology/machines -> { machines }). */
export const machine = (over = {}) => ({ id: MACHINE_ID, version: 1, code: "CT-1", name: "Zq CT scanner", modality: "CT", active: true, ...over });

/** A downtime row. */
export const downtime = (over = {}) => ({
  id: uuid("d9"),
  version: 1,
  machineId: MACHINE_ID,
  from: "2026-12-17T08:30:00.000Z",
  to: "2026-12-17T12:30:00.000Z",
  reason: "Tube replacement",
  endedAt: null,
  createdBy: PERSON_RADIOGRAPHER,
  ...over,
});

/** A row of POST /radiology/to-book/search. */
export const toBookItem = (over = {}) => ({
  orderItemId: ITEM_ID,
  encounterId: ENCOUNTER_ID,
  visitNo: "1234567897",
  serviceDate: "2026-12-17",
  serviceName: "Zq CT head",
  modality: "CT",
  slotMinutes: 20,
  usesContrast: false,
  clinicalQuestion: "Headache for two weeks, rule out a mass",
  priority: "ROUTINE",
  patient: PATIENT,
  doctor: DOCTOR,
  state: "READY",
  contrast: null,
  cancelledBooking: null,
  ...over,
});

/** A booking cell on the calendar. */
export const bookingCell = (over = {}) => ({
  id: BOOKING_ID,
  version: 1,
  accession: "RD-2627-000001",
  status: "BOOKED",
  startsAt: "2026-12-17T04:30:00.000Z",
  endsAt: "2026-12-17T04:50:00.000Z",
  studyName: "Zq CT head",
  modality: "CT",
  orderCancelled: false,
  patient: PATIENT,
  ...over,
});

/** POST /radiology/calendar -> { date, hours, machines }. */
export const calendarAnswer = (over = {}) => ({
  date: "2026-12-17",
  hours: { opensAt: "2026-12-17T02:30:00.000Z", closesAt: "2026-12-17T14:30:00.000Z" },
  machines: [
    {
      machine: machine(),
      bookings: [bookingCell()],
      downtime: [downtime()],
      free: [
        { startsAt: "2026-12-17T02:30:00.000Z", endsAt: "2026-12-17T04:30:00.000Z" },
        { startsAt: "2026-12-17T04:50:00.000Z", endsAt: "2026-12-17T08:30:00.000Z" },
      ],
      machineMinutes: 80,
    },
  ],
  ...over,
});

/** A Booking (the answer of a booking, a step or a cancel). */
export const booking = (over = {}) => ({
  id: BOOKING_ID,
  version: 1,
  accession: "RD-2627-000001",
  status: "BOOKED",
  orderItemId: ITEM_ID,
  encounterId: ENCOUNTER_ID,
  machine: { id: MACHINE_ID, code: "CT-1", name: "Zq CT scanner", modality: "CT" },
  startsAt: "2026-12-18T04:50:00.000Z",
  endsAt: "2026-12-18T05:10:00.000Z",
  studyName: "Zq CT head",
  modality: "CT",
  usesContrast: false,
  slotMinutes: 20,
  clinicalQuestion: "Headache for two weeks, rule out a mass",
  cancelReason: null,
  orderCancelled: false,
  idConfirmedAt: null,
  idConfirmedBy: null,
  consentAt: null,
  consentBy: null,
  startedAt: null,
  finishedAt: null,
  patient: PATIENT,
  doctor: DOCTOR,
  ...over,
});

export const SLIP = Object.freeze({
  hospitalName: "GEIMS",
  accession: "RD-2627-000001",
  patient: { fullName: PATIENT.fullName, uhid: UHID, ageText: "40 y", sex: "FEMALE" },
  studyName: "Zq CT head",
  modality: "CT",
  machineName: "Zq CT scanner",
  startsAt: "2026-12-18T04:50:00.000Z",
  endsAt: "2026-12-18T05:10:00.000Z",
  preparation: "Fast for 6 hours before the scan",
  usesContrast: false,
  printedAt: "2026-12-17T05:00:00.000Z",
});

/** A row of POST /radiology/today/search. */
export const todayStudy = (over = {}) => ({
  bookingId: BOOKING_ID,
  version: 1,
  accession: "RD-2627-000001",
  status: "BOOKED",
  startsAt: "2026-12-17T04:50:00.000Z",
  endsAt: "2026-12-17T05:10:00.000Z",
  studyName: "Zq CT head",
  modality: "CT",
  usesContrast: false,
  machine: { id: MACHINE_ID, code: "CT-1", name: "Zq CT scanner" },
  patient: PATIENT,
  clinicalQuestion: "Headache for two weeks, rule out a mass",
  priority: "ROUTINE",
  idConfirmed: false,
  consentRecorded: false,
  orderCancelled: false,
  contrast: null,
  ...over,
});

/** A row of POST /radiology/reporting/search. */
export const reportingStudy = (over = {}) => ({
  bookingId: BOOKING_ID,
  version: 0, // no draft row yet: the template is shown (templateFilled)
  accession: "RD-2627-000001",
  studyName: "Zq CT head",
  modality: "CT",
  patient: PATIENT,
  doctor: DOCTOR,
  finishedAt: "2026-12-17T05:30:00.000Z",
  hasDraft: false,
  critical: false,
  releasedAt: null,
  latestVersionNo: null,
  priority: "ROUTINE",
  ...over,
});

/** GET /radiology/studies/:bookingId/report-draft -> { draft }. */
export const draft = (over = {}) => ({
  bookingId: BOOKING_ID,
  version: 0, // no draft row yet: the template is shown (templateFilled)
  accession: "RD-2627-000001",
  studyName: "Zq CT head",
  modality: "CT",
  clinicalQuestion: "Headache for two weeks, rule out a mass",
  patient: PATIENT,
  technique: "Axial plain CT of the head.",
  findings: "Template findings.",
  impression: "Template impression.",
  critical: false,
  templateFilled: true,
  savedAt: null,
  savedBy: null,
  released: false,
  versions: [],
  ...over,
});

/** A ReportView (GET /radiology/studies/:bookingId/report, and `released` on the doctor's card). */
export const reportView = (over = {}) => ({
  versionNo: 1,
  latestVersionNo: 1,
  amended: false,
  amendReason: null,
  releasedAt: "2026-12-17T06:10:00.000Z",
  hospitalName: "GEIMS",
  accession: "RD-2627-000001",
  patient: PATIENT,
  studyName: "Zq CT head",
  modality: "CT",
  clinicalQuestion: "Headache for two weeks, rule out a mass",
  technique: "Axial plain CT of the head.",
  findings: "No intracranial mass. Ventricles are normal.",
  impression: "Normal CT head.",
  critical: false,
  doctor: DOCTOR,
  performedAt: "2026-12-17T05:10:00.000Z",
  releasedBy: PERSON_RADIOLOGIST,
  versions: [{ versionNo: 1, releasedAt: "2026-12-17T06:10:00.000Z", amendReason: null }],
  ...over,
});

/** A row of the doctor's card (GET /radiology/visits/:encounterId/imaging -> { visitId, studies }). */
export const cardStudy = (over = {}) => ({
  orderItemId: ITEM_ID,
  name: "Zq CT head",
  modality: "CT",
  usesContrast: false,
  status: "TO_BE_BOOKED",
  statusText: "To be booked",
  booking: null,
  accession: null,
  contrast: null,
  released: null,
  criticalPending: false,
  critical: null,
  pacsUrl: null,
  pacsSearchText: null,
  ...over,
});

/** A radiology critical entry (POST /radiology/critical/search -> { entries }). */
export const criticalEntry = (over = {}) => ({
  id: CRITICAL_ID,
  source: "RADIOLOGY",
  status: "open",
  openedAt: "2026-12-17T06:10:00.000Z",
  ageMinutes: 10,
  testName: "Zq CT head",
  parameter: null,
  value: null,
  flag: null,
  patient: PATIENT,
  doctor: { staffId: uuid("a1"), fullName: "Dr Zqone Kxw" },
  verifiedBy: PERSON_RADIOLOGIST,
  closedAt: null,
  closedHow: null,
  recipient: null,
  bookingId: BOOKING_ID,
  ...over,
});
