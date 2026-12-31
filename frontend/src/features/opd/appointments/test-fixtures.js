// Synthetic appointment data for frontend tests: made-up names and numbers.
// Shapes are the API's (documented in shared/src/contracts/appointments.js).
import { hospitalDate } from "@his/shared/dates";
import { DR_ONE, MEDICINE, PATIENT_ID, UHID, uuid } from "../test-fixtures.js";

export const APPT_ID = uuid("a9");
export const TODAY = hospitalDate();
export const APPOINTMENT_CODES = Object.freeze([
  "patients.patient.read",
  "patients.patient.register",
  "opd.visit.read",
  "opd.visit.create",
  "opd.appointment.read",
  "opd.appointment.book",
  "opd.appointment.cancel",
  "opd.appointment.checkin",
]);

export const PATIENT = Object.freeze({ id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj", sex: "FEMALE", ageText: "40 y" });

/** An appointment view (GET /opd/appointments/:id): booked for today at 10:30 for the registered patient, unless overridden. */
export function appointmentView(overrides = {}) {
  return {
    id: APPT_ID,
    appointmentNo: "123456782",
    status: "BOOKED",
    version: 0,
    date: TODAY,
    slotStart: "10:30",
    slotEnd: "10:45",
    seat: 1,
    doctor: { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName },
    department: { id: MEDICINE.id, name: MEDICINE.name },
    patient: PATIENT,
    caller: null,
    source: "COUNTER",
    sourceVisitNo: null,
    referral: null,
    dayState: "TODAY",
    toRebook: false,
    reminder: null,
    cancel: null,
    rescheduledFrom: null,
    rescheduledTo: null,
    visit: null,
    createdAt: "2026-12-16T04:30:00.000Z",
    createdBy: { fullName: "Test Clerk" },
    ...overrides,
  };
}

/** A caller (not registered yet) booking. */
export const callerAppointment = (overrides = {}) => appointmentView({ patient: null, caller: { name: "Asdfgh Qwerty" }, source: "PHONE", ...overrides });

/** A day grid with a 10:30 slot of two places (one taken), a full 10:45 slot and a 09:00 slot that has passed. */
export function dayGrid(date = TODAY, seats = []) {
  const doctor = { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName };
  const department = { id: MEDICINE.id, name: MEDICINE.name };
  return {
    date,
    slots: [
      { doctor, department, start: "09:00", end: "09:15", capacity: 1, bookable: false, seats: [] },
      { doctor, department, start: "10:30", end: "10:45", capacity: 2, bookable: true, seats },
      {
        doctor,
        department,
        start: "10:45",
        end: "11:00",
        capacity: 1,
        bookable: true,
        seats: [
          {
            seat: 1,
            appointmentId: uuid("a8"),
            appointmentNo: "223456783",
            status: "BOOKED",
            source: "PHONE",
            patient: null,
            caller: { name: "Zxcvb Nmlkj" },
            dayState: "TODAY",
            toRebook: false,
            reminderOutcome: null,
          },
        ],
      },
    ],
  };
}

export const takenSeat = (overrides = {}) => ({
  seat: 1,
  appointmentId: APPT_ID,
  appointmentNo: "123456782",
  status: "BOOKED",
  source: "COUNTER",
  patient: { id: PATIENT.id, uhid: PATIENT.uhid, fullName: PATIENT.fullName },
  caller: null,
  dayState: "TODAY",
  toRebook: false,
  reminderOutcome: "REACHED",
  ...overrides,
});

/** An AppointmentRow (search and to-rebook answers). */
export function appointmentRow(overrides = {}) {
  return {
    id: APPT_ID,
    appointmentNo: "123456782",
    status: "BOOKED",
    date: TODAY,
    slotStart: "10:30",
    doctor: { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName },
    department: { id: MEDICINE.id, name: MEDICINE.name },
    patient: { id: PATIENT.id, uhid: PATIENT.uhid, fullName: PATIENT.fullName },
    caller: null,
    patientPhone: null,
    source: "COUNTER",
    dayState: "TODAY",
    toRebook: false,
    ...overrides,
  };
}
