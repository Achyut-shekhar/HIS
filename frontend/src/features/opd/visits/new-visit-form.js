// The New OPD visit form, without rendering: its empty state, what a change
// of department clears, the checks before sending (the shared contract, as
// the server checks it, plus "is it one of the department's options"), the
// request body, and the server's field errors mapped onto the form. Pure.
//
// Front office never chooses or sees a price: the body names the department,
// doctor, consultation, visit type and payer, and the server prices it.
import { createVisitRequest } from "@his/shared/contracts/opd";
import { MAX_REFERENCE_LENGTH } from "@his/shared/billing-limits";

export const PANEL_REFERENCE_MAX = MAX_REFERENCE_LENGTH;

export const EMPTY_VISIT_FORM = Object.freeze({
  departmentId: "",
  doctorStaffId: "",
  serviceId: "",
  visitType: "",
  payerKind: "CASH",
  priceListId: "",
  reference: "",
});

/** The form's fields, in the order the screen shows them (the first with an error takes focus). */
export const VISIT_FIELDS = Object.freeze(["departmentId", "doctorStaffId", "visitType", "serviceId", "payerKind", "priceListId", "reference"]);

/**
 * The form after choosing department `departmentId`: the doctor,
 * consultation and panel belong to a department, so they are cleared.
 */
export function withDepartment(values, departmentId) {
  if (values.departmentId === departmentId) return values;
  return { ...values, departmentId, doctorStaffId: "", serviceId: "", priceListId: "" };
}

/**
 * What the department's options choose by themselves: the only doctor, the
 * only consultation, the only panel. Never overrides a choice already made.
 */
export function withSingleChoices(values, options) {
  if (!options) return values;
  const next = { ...values };
  if (next.doctorStaffId === "" && options.doctors?.length === 1) next.doctorStaffId = options.doctors[0].staffId;
  if (next.serviceId === "" && options.services?.length === 1) next.serviceId = options.services[0].id;
  if (next.priceListId === "" && options.panels?.length === 1) next.priceListId = options.panels[0].id;
  return next;
}

/** The body as the form holds it, before the contract normalises it. */
function rawBody(values) {
  return {
    departmentId: values.departmentId,
    doctorStaffId: values.doctorStaffId,
    serviceId: values.serviceId,
    visitType: values.visitType,
    payer: values.payerKind === "PANEL" ? { kind: "PANEL", priceListId: values.priceListId, reference: values.reference } : { kind: "CASH" },
  };
}

// The server and the contract name fields by their place in the body ("payer.reference").
const BODY_FIELD = Object.freeze({
  departmentId: "departmentId",
  doctorStaffId: "doctorStaffId",
  serviceId: "serviceId",
  visitType: "visitType",
  payer: "payerKind",
  "payer.kind": "payerKind",
  "payer.priceListId": "priceListId",
  "payer.reference": "reference",
});

/** A 422's errors ([{ field, message }]) as { form field: message }; fields the form does not have are left out. */
export function serverVisitErrors(errors = []) {
  const out = {};
  for (const e of errors) {
    const field = BODY_FIELD[e?.field];
    if (field && out[field] === undefined) out[field] = e.message;
  }
  return out;
}

/**
 * The form checked: { body } to send (normalised by the shared contract), or
 * { errors: { field: message } }. With the department's `options`, a doctor,
 * consultation or panel must be one of them.
 */
export function checkVisitForm(values, options = null) {
  const parsed = createVisitRequest.safeParse(rawBody(values));
  const errors = parsed.success ? {} : serverVisitErrors(parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
  if (options) {
    if (!errors.doctorStaffId && !options.doctors.some((d) => d.staffId === values.doctorStaffId)) errors.doctorStaffId = "Choose a doctor of this department";
    if (!errors.serviceId && !options.services.some((s) => s.id === values.serviceId)) errors.serviceId = "Choose a consultation of this department";
    if (values.payerKind === "PANEL" && !errors.priceListId && !options.panels.some((p) => p.id === values.priceListId)) {
      errors.priceListId = "Choose one of the panels listed";
    }
  }
  return Object.keys(errors).length > 0 ? { errors } : { body: parsed.data };
}

/** The first field, in screen order, with an error; null when none. */
export function firstVisitError(errors) {
  return VISIT_FIELDS.find((f) => errors[f]) ?? null;
}

/**
 * The patient's last visit to `departmentId` that was not cancelled, from
 * GET /opd/patients/:id/visits ({ visits, lastVisits }): { serviceDate,
 * visitId }, or null. lastVisits reaches further back than the 90 days of
 * visits; the visits are the fallback.
 */
export function lastVisitTo(history, departmentId) {
  if (!history || !departmentId) return null;
  const last = (history.lastVisits ?? []).find((l) => l.department?.id === departmentId);
  if (last) return { serviceDate: last.serviceDate, visitId: last.visitId ?? null };
  const visit = (history.visits ?? []).find((v) => v.department?.id === departmentId && v.status !== "CANCELLED");
  return visit ? { serviceDate: visit.serviceDate, visitId: visit.id } : null;
}
