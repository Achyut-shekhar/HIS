// The New arrival form, without rendering: what was typed, the checks before sending, and the request body. Pure:
// `today` is the hospital date. The server checks all of it again; it builds an unknown patient's name, works out the
// consultation charge and never asks for payment.
//
// Three kinds of arrival: a KNOWN patient (chosen by search, which starts an emergency visit for them), a NEW patient
// (name, age or birth date, sex, optional mobile) and an UNKNOWN patient (sex and an estimated age only).
import { registerCaseRequest } from "@his/shared/contracts/emergency";
import { MAX_UNKNOWN_AGE_YEARS } from "@his/shared/emergency-rules";
import { parseAgeOrDob } from "../../patients/index.js";

export const ARRIVAL_KINDS = Object.freeze([
  Object.freeze({ value: "EXISTING", label: "Known patient" }),
  Object.freeze({ value: "NEW", label: "New patient" }),
  Object.freeze({ value: "UNKNOWN", label: "Unknown patient" }),
]);

export const EMPTY_ARRIVAL = Object.freeze({
  kind: "EXISTING",
  patient: null, // the chosen known patient: { id, uhid, fullName, ... }
  fullName: "",
  sex: "",
  birthText: "",
  mobile: "",
  unknownSex: "",
  unknownAge: "",
  arrivalMode: "",
  broughtByName: "",
  broughtByPhone: "",
  broughtByRelation: "",
  chiefComplaint: "",
  payerKind: "CASH",
  priceListId: "",
  reference: "",
});

/** The form field a request error path belongs to. */
const FIELD_OF = Object.freeze({
  "patient.patientId": "patient",
  "patient.fullName": "fullName",
  "patient.sex": "sex",
  "patient.birth": "birthText",
  "patient.mobile": "mobile",
  "patient.ageYears": "unknownAge",
  arrivalMode: "arrivalMode",
  "broughtBy.name": "broughtByName",
  "broughtBy.phone": "broughtByPhone",
  "broughtBy.relation": "broughtByRelation",
  chiefComplaint: "chiefComplaint",
  "payer.priceListId": "priceListId",
  "payer.reference": "reference",
});

const fieldOf = (path, kind) => {
  const key = Array.isArray(path) ? path.join(".") : String(path ?? "");
  if (kind === "UNKNOWN" && key === "patient.sex") return "unknownSex";
  return FIELD_OF[key] ?? FIELD_OF[key.split(".").slice(0, 2).join(".")] ?? null;
};

/** { errors: { field: message }, other: [message] } from a 422's errors ([{ field, message }]). */
export function serverArrivalErrors(list = [], kind = "NEW") {
  const errors = {};
  const other = [];
  for (const e of list) {
    const f = fieldOf(e.field ?? e.path, kind);
    if (f === null) other.push(e.message);
    else if (!(f in errors)) errors[f] = e.message;
  }
  return { errors, other };
}

function patientPart(values, today, errors) {
  if (values.kind === "EXISTING") {
    if (!values.patient?.id) errors.patient = "Search for the patient and choose them";
    return { kind: "EXISTING", patientId: values.patient?.id };
  }
  if (values.kind === "NEW") {
    const birth = parseAgeOrDob(values.birthText, today);
    if (!birth.ok) errors.birthText = birth.message;
    return { kind: "NEW", fullName: values.fullName, sex: values.sex || undefined, birth: birth.ok ? birth.birth : undefined, mobile: values.mobile.trim() === "" ? null : values.mobile };
  }
  const age = values.unknownAge.trim() === "" ? undefined : Number(values.unknownAge);
  if (age === undefined || !Number.isInteger(age) || age < 0 || age > MAX_UNKNOWN_AGE_YEARS) errors.unknownAge = `Enter the estimated age in years, 0 to ${MAX_UNKNOWN_AGE_YEARS}`;
  return { kind: "UNKNOWN", sex: values.unknownSex || undefined, ageYears: age };
}

/** { body } to send to POST /ed/cases, or { errors: { field: message } }. */
export function checkArrival(values, today) {
  const errors = {};
  const patient = patientPart(values, today, errors);
  const named = [values.broughtByName, values.broughtByPhone, values.broughtByRelation].some((v) => v.trim() !== "");
  const input = {
    patient,
    arrivalMode: values.arrivalMode || undefined,
    broughtBy: named ? { name: values.broughtByName.trim() === "" ? null : values.broughtByName, phone: values.broughtByPhone.trim() === "" ? null : values.broughtByPhone, relation: values.broughtByRelation.trim() === "" ? null : values.broughtByRelation } : null,
    chiefComplaint: values.chiefComplaint.trim() === "" ? null : values.chiefComplaint,
    payer: values.payerKind === "PANEL" ? { kind: "PANEL", priceListId: values.priceListId || undefined, reference: values.reference } : { kind: "CASH" },
  };
  const parsed = registerCaseRequest.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const f = fieldOf(issue.path, values.kind) ?? "form";
      if (!(f in errors)) errors[f] = issue.message;
    }
  }
  return Object.keys(errors).length > 0 ? { errors } : { body: parsed.data };
}

/** The first field with an error, in screen order. */
export const ARRIVAL_FIELD_ORDER = Object.freeze([
  "patient",
  "fullName",
  "sex",
  "birthText",
  "mobile",
  "unknownSex",
  "unknownAge",
  "arrivalMode",
  "broughtByName",
  "broughtByPhone",
  "broughtByRelation",
  "chiefComplaint",
  "priceListId",
  "reference",
]);
export const firstArrivalError = (errors) => ARRIVAL_FIELD_ORDER.find((f) => errors[f]) ?? null;
