// The booking, reschedule, cancel and check-in forms, without rendering: the
// checks before sending (the shared contract, as the server checks it), the
// request bodies and the server's field errors mapped onto the forms. Pure.
//
// Nothing here carries a price: check-in names the consultation and the payer,
// and the server prices it from the tariff.
import {
  bookAppointmentRequest,
  cancelAppointmentRequest,
  checkInRequest,
  reminderRequest,
  rescheduleAppointmentRequest,
} from "@his/shared/contracts/appointments";
import { serverVisitErrors } from "../visits/new-visit-form.js";

const FIELD = Object.freeze({
  patientId: "patientId",
  "caller.name": "name",
  "caller.phone": "phone",
  caller: "name",
  source: "source",
  sourceEncounterId: "source",
  referralId: "source",
  date: "date",
  slotStart: "slotStart",
  doctorStaffId: "doctorStaffId",
  reason: "reason",
  reasonKind: "reasonKind",
  version: "version",
});

/** A 422's errors ([{ field, message }]) as { form field: message }, for the booking, reschedule and cancel forms. */
export function serverFormErrors(errors = []) {
  const out = {};
  for (const e of errors) {
    const field = FIELD[e?.field];
    if (field && out[field] === undefined) out[field] = e.message;
  }
  return out;
}

const issuesOf = (parsed) => serverFormErrors(parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));

/**
 * The booking form checked. `slot` is { doctorStaffId, departmentId, date, slotStart };
 * `who` is { mode: "REGISTERED" | "CALLER", patientId, name, phone }; `source` one of
 * the sources; `links` { sourceEncounterId, referralId } for a follow-up or referral.
 * Returns { body } (normalised by the contract) or { errors }.
 */
export function checkBooking({ slot, who, source, links = {} }) {
  const raw = { ...slot, source };
  if (who.mode === "CALLER") raw.caller = { name: who.name, phone: who.phone };
  else if (who.patientId) raw.patientId = who.patientId;
  if (source === "FOLLOW_UP" && links.sourceEncounterId) raw.sourceEncounterId = links.sourceEncounterId;
  if (source === "REFERRAL" && links.referralId) raw.referralId = links.referralId;
  const parsed = bookAppointmentRequest.safeParse(raw);
  if (parsed.success) return { body: parsed.data };
  const errors = issuesOf(parsed);
  // Neither a patient nor a caller: say it on the patient field.
  if (who.mode !== "CALLER" && !who.patientId) errors.patientId = "Find the patient first, or choose Not registered yet";
  return { errors };
}

export function checkReschedule({ date, slotStart, doctorStaffId, reason, version }) {
  const raw = { date, slotStart, reason, version };
  if (doctorStaffId) raw.doctorStaffId = doctorStaffId;
  const parsed = rescheduleAppointmentRequest.safeParse(raw);
  return parsed.success ? { body: parsed.data } : { errors: issuesOf(parsed) };
}

export function checkCancel({ reasonKind, reason, version }) {
  const parsed = cancelAppointmentRequest.safeParse({ reasonKind, reason, version });
  return parsed.success ? { body: parsed.data } : { errors: issuesOf(parsed) };
}

export function checkReminder({ outcome, version }) {
  const parsed = reminderRequest.safeParse({ outcome, version });
  return parsed.success ? { body: parsed.data } : { errors: issuesOf(parsed) };
}

export const EMPTY_CHECK_IN = Object.freeze({ serviceId: "", visitType: "", payerKind: "CASH", priceListId: "", reference: "" });

/** What the appointment and the department's options choose by themselves: the follow-up type for a follow-up booking, the only consultation and panel. */
export function checkInDefaults(appointment, options) {
  const values = { ...EMPTY_CHECK_IN, visitType: appointment?.source === "FOLLOW_UP" ? "FOLLOW_UP" : "NEW" };
  if (options?.services?.length === 1) values.serviceId = options.services[0].id;
  if (options?.panels?.length === 1) values.priceListId = options.panels[0].id;
  return values;
}

/** The check-in form with the only consultation and panel chosen when the options have just one. */
export function withOnlyChoices(values, options) {
  if (!options) return values;
  const next = { ...values };
  if (next.serviceId === "" && options.services?.length === 1) next.serviceId = options.services[0].id;
  if (next.priceListId === "" && options.panels?.length === 1) next.priceListId = options.panels[0].id;
  return next;
}

/**
 * The check-in form checked: { body } or { errors }. `patientId` is the patient chosen on the
 * page (needed when the appointment has none), `version` the appointment's. The department's
 * `options` (when read) say whether the consultation and panel are its own.
 */
export function checkCheckIn(values, { patientId, version, options = null }) {
  const raw = {
    serviceId: values.serviceId,
    visitType: values.visitType,
    payer: values.payerKind === "PANEL" ? { kind: "PANEL", priceListId: values.priceListId, reference: values.reference } : { kind: "CASH" },
    version,
  };
  if (patientId) raw.patientId = patientId;
  const parsed = checkInRequest.safeParse(raw);
  const errors = parsed.success
    ? {}
    : serverVisitErrors(parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
  if (options) {
    if (!errors.serviceId && !options.services.some((s) => s.id === values.serviceId)) errors.serviceId = "Choose a consultation of this department";
    if (values.payerKind === "PANEL" && !errors.priceListId && !options.panels.some((p) => p.id === values.priceListId)) {
      errors.priceListId = "Choose one of the panels listed";
    }
  }
  return Object.keys(errors).length > 0 ? { errors } : { body: parsed.data };
}

/** The first of these fields, in screen order, that has an error; null when none. */
export const firstError = (errors, order) => order.find((f) => errors[f]) ?? null;
