// Appointment views and the small pure rules around them. A view is built in one place for every route that
// answers with an appointment; phones appear only in the search and the reminder list.
import { appointmentDayState, appointmentToRebook } from "@his/shared/appointment-rules";
import { isDateOnly } from "@his/shared/dates";
import { mobileNumber } from "@his/shared/contracts/patients";
import { parseUhid } from "@his/shared/uhid";
import { patientOf, tokenOf } from "../../internal/visit-view.js";

const iso = (d) => (d ? d.toISOString() : null);

const doctorOf = (r) => ({ staffId: r.doctorStaffId, fullName: r.doctorName });
const departmentOf = (r) => ({ id: r.departmentId, name: r.departmentName });
/** { id, uhid, fullName } of the patient (the record that stays after a merge), or null. */
const personOf = (r) => (r.patientId === null ? null : { id: r.patientId, uhid: r.uhid, fullName: r.patientName });
/** { name } of a caller not yet registered (no phone), or null once a patient is linked. */
const callerOf = (r) => (r.patientId === null && r.contactName !== null ? { name: r.contactName } : null);

/**
 * The booked appointments of today or later that their doctors' schedules no longer offer: a Set of appointment ids.
 * `rows` are appointment rows; `facts` is Map doctor id -> { sessions, unavailable } (as scheduleFacts gives).
 */
export function toRebookIds(rows, facts, today) {
  const out = new Set();
  for (const r of rows) {
    if (appointmentToRebook({ status: r.status, date: r.date, slotStart: r.slotStart }, facts.get(r.doctorStaffId) ?? { sessions: [], unavailable: [] }, today)) out.add(r.id);
  }
  return out;
}

/** The full appointment view (spec A9). `toRebook` is the computed flag. */
export function toAppointmentView(r, { today, toRebook }) {
  return {
    id: r.id,
    appointmentNo: r.appointmentNo,
    status: r.status,
    version: r.version,
    date: r.date,
    slotStart: r.slotStart,
    slotEnd: endOf(r.slotStart, r.slotMinutes),
    seat: r.seat,
    doctor: doctorOf(r),
    department: departmentOf(r),
    patient: r.patientId === null ? null : patientOf(r, today),
    caller: callerOf(r),
    source: r.source,
    sourceVisitNo: r.sourceVisitNo ?? null,
    referral: r.referralId ? { id: r.referralId } : null,
    dayState: appointmentDayState(r.date, today),
    toRebook,
    reminder: r.reminderOutcome ? { outcome: r.reminderOutcome, remindedAt: iso(r.remindedAt), remindedBy: { fullName: r.remindedByName } } : null,
    cancel: r.cancelKind
      ? { kind: r.cancelKind, reason: r.cancelReason, cancelledAt: iso(r.cancelledAt), cancelledBy: { fullName: r.cancelledByName } }
      : null,
    rescheduledFrom: r.rescheduledFromId ? { id: r.rescheduledFromId, appointmentNo: r.rescheduledFromNo } : null,
    rescheduledTo: r.rescheduledToId ? { id: r.rescheduledToId, appointmentNo: r.rescheduledToNo } : null,
    visit: r.encounterId ? { id: r.encounterId, visitNo: r.visitNo, token: tokenOf(r) } : null,
    createdAt: iso(r.createdAt),
    createdBy: { fullName: r.createdByName },
  };
}

/** "HH:MM" + minutes -> "HH:MM". */
export function endOf(start, minutes) {
  const [h, m] = start.split(":").map(Number);
  const t = h * 60 + m + minutes;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** A row of the search and the to-rebook list. Phones only when `withPhone` (the search). */
export function toAppointmentRow(r, { today, toRebook, withPhone = false }) {
  const row = {
    id: r.id,
    appointmentNo: r.appointmentNo,
    status: r.status,
    date: r.date,
    slotStart: r.slotStart,
    doctor: doctorOf(r),
    department: departmentOf(r),
    patient: personOf(r),
    caller: callerOf(r),
    source: r.source,
    dayState: appointmentDayState(r.date, today),
    toRebook,
  };
  if (withPhone) {
    row.caller = r.patientId === null && r.contactName !== null ? { name: r.contactName, phone: r.contactPhone } : null;
    row.patientPhone = r.patientId === null ? null : r.patientPhone ?? null;
  }
  return row;
}

/** A row of the reminder list: the phone to call (the patient's, or the caller's). */
export function toReminderRow(r) {
  return {
    id: r.id,
    appointmentNo: r.appointmentNo,
    version: r.version,
    slotStart: r.slotStart,
    doctor: doctorOf(r),
    department: departmentOf(r),
    patientName: r.patientId === null ? r.contactName : r.patientName,
    uhid: r.patientId === null ? null : r.uhid,
    phone: r.patientId === null ? r.contactPhone : r.patientPhone ?? null,
    reminder: r.reminderOutcome ? { outcome: r.reminderOutcome, remindedAt: iso(r.remindedAt) } : null,
  };
}

/** A row of the doctor's own list: no phone. */
export function toMineRow(r, today) {
  return {
    id: r.id,
    appointmentNo: r.appointmentNo,
    date: r.date,
    slotStart: r.slotStart,
    status: r.status,
    source: r.source,
    patient: personOf(r),
    caller: callerOf(r),
    dayState: appointmentDayState(r.date, today),
  };
}

/** A taken seat of the day grid. */
export function toSeat(r, { today, toRebook }) {
  return {
    seat: r.seat,
    appointmentId: r.id,
    appointmentNo: r.appointmentNo,
    status: r.status,
    source: r.source,
    patient: personOf(r),
    caller: callerOf(r),
    dayState: appointmentDayState(r.date, today),
    toRebook,
    reminderOutcome: r.reminderOutcome ?? null,
  };
}

const NUMBER = /^[1-9]\d{8}$/;

/**
 * What a search box holds: { by: "NUMBER" | "UHID" | "PHONE", value } or null. An appointment number is 9 digits
 * (8 and a check digit), a UHID 11, a phone 10 (the patients module's rule).
 */
export function classifySearch(q) {
  const compact = q.replace(/[\s-]/g, "");
  if (NUMBER.test(compact)) return { by: "NUMBER", value: compact };
  const uhid = parseUhid(q);
  if (uhid !== null) return { by: "UHID", value: uhid };
  const phone = mobileNumber.safeParse(q);
  return phone.success ? { by: "PHONE", value: phone.data } : null;
}

const CURSOR = /^(\d{4}-\d{2}-\d{2})\|(\d{2}:\d{2})\|([0-9a-f-]{36})$/;
/** The cursor of the search list: where the last row of a page was (opaque to the client). */
export const encodeSearchCursor = (date, slot, id) => Buffer.from(`${date}|${slot}|${id}`).toString("base64url");
/** { date, slot, id } from a cursor this server made, or null. */
export function decodeSearchCursor(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(text)) return null;
  const m = CURSOR.exec(Buffer.from(text, "base64url").toString("utf8"));
  return m && isDateOnly(m[1]) ? { date: m[1], slot: m[2], id: m[3] } : null;
}
