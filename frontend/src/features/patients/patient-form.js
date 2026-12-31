// The patient form's model, shared by registration and edit. Pure: `today`
// is the hospital date. The form keeps what was typed as strings; reading it
// runs the same checks as the API, in the same order: the age-or-DOB reader,
// the shared zod contract (patientFields), then registrationRuleErrors.
import { PATIENT_SEX, patientFields, RELATIONS } from "@his/shared/contracts/patients";
import { birthDateFromAge, isDateOnly } from "@his/shared/dates";
import { registrationRuleErrors } from "@his/shared/patient-rules";
import { formatDate, formatMobile, RELATION_LABEL, relationLine, SEX_LABEL, toDayMonthYear } from "./format.js";
import { parseAgeOrDob } from "./registration/age-or-dob.js";

/** The form's fields, in screen order (Enter moves through them in this order). */
export const EMPTY_FORM = Object.freeze({
  fullName: "",
  sex: "",
  birthText: "",
  mobile: "",
  noMobile: false,
  relation: "",
  relativeName: "",
  relativePhone: "",
  email: "",
  pinCode: "",
  addressLine: "",
  cityOrVillage: "",
  legacyMrn: "",
});
export const FORM_FIELDS = Object.freeze(Object.keys(EMPTY_FORM));
/** Edit-only fields, after the patient's. */
export const EDIT_FIELDS = Object.freeze([...FORM_FIELDS.filter((f) => f !== "legacyMrn"), "reason", "note"]);

const TEXT_FIELDS = FORM_FIELDS.filter((f) => typeof EMPTY_FORM[f] === "string");
const MOBILE_OR_NONE = "Enter a mobile number or tick 'No mobile'"; // the contract's words

/** Form values from a draft (carried over from search, or kept by Esc). Unknown keys and odd values are dropped. */
export function formFromDraft(draft) {
  const values = { ...EMPTY_FORM };
  if (!draft || typeof draft !== "object") return values;
  for (const f of TEXT_FIELDS) if (typeof draft[f] === "string") values[f] = draft[f].slice(0, 200);
  if (!PATIENT_SEX.includes(values.sex)) values.sex = "";
  if (!RELATIONS.includes(values.relation)) values.relation = "";
  values.noMobile = draft.noMobile === true;
  return values;
}

/** True when nothing has been typed (Esc keeps no draft then). */
export function isBlankForm(values) {
  return TEXT_FIELDS.every((f) => String(values[f] ?? "").trim() === "") && !values.noMobile;
}

/** Form values for editing a PatientDetail. The birth shows as its date, day first. */
export function formFromPatient(p) {
  return {
    ...EMPTY_FORM,
    fullName: p.fullName ?? "",
    sex: p.sex ?? "",
    birthText: toDayMonthYear(p.birthDate),
    mobile: p.mobile ?? "",
    noMobile: !p.mobile,
    relation: p.relative?.relation ?? "",
    relativeName: p.relative?.name ?? "",
    relativePhone: p.relativePhone ?? "",
    email: p.email ?? "",
    pinCode: p.pinCode ?? "",
    addressLine: p.addressLine ?? "",
    cityOrVillage: p.cityOrVillage ?? "",
  };
}

/**
 * The form field an error path belongs to: "patient.birth.date" and "birth"
 * -> "birthText", "changes.relative.name" -> "relativeName",
 * "relative" -> "relation". null for paths with no field (shown as a message).
 */
export function formFieldFor(path) {
  const p = String(path ?? "").replace(/^(?:patient|changes)\./, "");
  const head = p.split(".")[0];
  if (head === "birth") return "birthText";
  if (p === "relative.name") return "relativeName";
  if (head === "relative") return "relation";
  if (head === "reason" || head === "note") return head;
  return FORM_FIELDS.includes(head) ? head : null;
}

/** { field: message } from a list of { field|path, message }, the first message per field; the rest in `other`. */
export function mapErrors(list) {
  const fields = {};
  const other = [];
  for (const e of list ?? []) {
    const path = Array.isArray(e.path) ? e.path.join(".") : e.field;
    const f = formFieldFor(path);
    if (f === null) other.push(e.message);
    else if (!(f in fields)) fields[f] = e.message;
  }
  return { fields, other };
}

/** The first field with an error, in screen order (edit fields included). */
export function firstErrorField(errors) {
  return EDIT_FIELDS.concat("legacyMrn").find((f) => errors[f]) ?? null;
}

/**
 * Reads the form: { patient, birth, errors }. `patient` is the parsed
 * patientFields (what the API receives), or null when any field has an
 * error. `birth` is the age-or-DOB reading. Without the old hospital
 * number field (edit), legacyMrn is left out.
 */
export function readPatientForm(values, today, { withLegacyMrn = true } = {}) {
  const errors = {};
  const birth = parseAgeOrDob(values.birthText, today);
  if (!birth.ok) errors.birthText = birth.message;
  const hasRelative = values.relation !== "" || values.relativeName.trim() !== "";
  const input = {
    fullName: values.fullName,
    sex: values.sex === "" ? undefined : values.sex,
    birth: birth.ok ? birth.birth : undefined,
    mobile: values.noMobile ? null : values.mobile,
    noMobile: values.noMobile,
    relative: hasRelative ? { relation: values.relation === "" ? undefined : values.relation, name: values.relativeName } : null,
    relativePhone: values.relativePhone,
    email: values.email,
    addressLine: values.addressLine,
    cityOrVillage: values.cityOrVillage,
    pinCode: values.pinCode,
    legacyMrn: withLegacyMrn ? values.legacyMrn : null,
  };
  const parsed = patientFields.safeParse(input);
  if (!parsed.success) {
    const { fields } = mapErrors(parsed.error.issues);
    for (const [f, m] of Object.entries(fields)) if (!(f in errors)) errors[f] = m;
    // The contract's "mobile or No mobile" rule is on the whole object, which
    // zod checks only once every field is valid: say it now, with its words,
    // so the clerk sees every problem at once.
    if (!values.noMobile && String(values.mobile ?? "").trim() === "" && !("mobile" in errors)) errors.mobile = MOBILE_OR_NONE;
  } else if (Object.keys(errors).length === 0) {
    for (const [f, m] of Object.entries(mapErrors(registrationRuleErrors(parsed.data, today)).fields)) errors[f] = m;
  }
  const ok = Object.keys(errors).length === 0;
  return { patient: ok ? parsed.data : null, birth, errors };
}

// ---- Edits: only what this user changed is sent.
//
// An edit is made on one version of the record (`base`). The fields this user
// changed are the form fields that no longer hold what formFromPatient(base)
// put there; only those are sent. After a 409 the form is rebased on the
// record as saved now: the user's own changes stay, every other field takes
// the fresh value, so saving again cannot quietly undo someone else's edit.

const normText = (s) => String(s ?? "").trim().replace(/\s+/g, " ");
function sameRelative(a, b) {
  const x = a ?? null;
  const y = b ?? null;
  if (x === null || y === null) return x === y;
  return x.relation === y.relation && x.name === y.name;
}

/** The PATCH field (a key of `changes`) each edit-form field feeds. */
const CHANGE_FIELD_OF = Object.freeze({
  fullName: "fullName",
  sex: "sex",
  birthText: "birth",
  mobile: "mobile",
  noMobile: "mobile",
  relation: "relative",
  relativeName: "relative",
  relativePhone: "relativePhone",
  email: "email",
  pinCode: "pinCode",
  addressLine: "addressLine",
  cityOrVillage: "cityOrVillage",
});
const EDIT_FORM_FIELDS = Object.freeze(Object.keys(CHANGE_FIELD_OF));
/** The PATCH fields, in screen order. */
const CHANGE_FIELDS = Object.freeze([...new Set(Object.values(CHANGE_FIELD_OF))]);

const sameFormValue = (a, b) => (typeof a === "boolean" || typeof b === "boolean" ? a === b : normText(a) === normText(b));

/**
 * The form fields this user changed: those that no longer hold what
 * formFromPatient(record) put there (spaces at the ends, or doubled inside,
 * do not count). `record` is the PatientDetail the edit is made on.
 */
export function editedFormFields(values, record) {
  const from = formFromPatient(record);
  return EDIT_FORM_FIELDS.filter((f) => !sameFormValue(values[f], from[f]));
}

/** The PATCH fields that those form fields feed, in screen order. */
export function editedChangeFields(values, record) {
  const touched = new Set(editedFormFields(values, record).map((f) => CHANGE_FIELD_OF[f]));
  return CHANGE_FIELDS.filter((k) => touched.has(k));
}

/** True when the age-or-DOB field no longer holds what the record showed. */
export function birthTouched(values, base) {
  return normText(values.birthText) !== normText(formFromPatient(base).birthText);
}

/**
 * The `changes` of a PATCH: the parsed form's fields that differ from `base`
 * (the PatientDetail being edited). The birth is sent only when the field was
 * changed and now means something else (a new date, an age, or an exact date
 * for an estimated one).
 */
export function patientChanges(parsed, base, { birthWasTouched }) {
  const changes = {};
  if (parsed.fullName !== base.fullName) changes.fullName = parsed.fullName;
  if (parsed.sex !== base.sex) changes.sex = parsed.sex;
  if (birthWasTouched) {
    const b = parsed.birth;
    if (b.kind === "AGE" || b.date !== base.birthDate || base.birthDateEstimated) changes.birth = b;
  }
  if ((parsed.mobile ?? null) !== (base.mobile ?? null)) changes.mobile = parsed.mobile ?? null;
  if (!sameRelative(parsed.relative, base.relative)) changes.relative = parsed.relative ?? null;
  for (const k of ["relativePhone", "email", "addressLine", "cityOrVillage", "pinCode"]) {
    if ((parsed[k] ?? null) !== (base[k] ?? null)) changes[k] = parsed[k] ?? null;
  }
  return changes;
}

/**
 * What a save sends: patientChanges limited to the fields this user changed
 * (editedChangeFields). `values` is the form, `parsed` its reading
 * (readPatientForm(...).patient), `base` the record the edit is made on.
 */
export function editChanges(values, parsed, base) {
  const mine = new Set(editedChangeFields(values, base));
  const all = patientChanges(parsed, base, { birthWasTouched: mine.has("birth") });
  return Object.fromEntries(Object.entries(all).filter(([k]) => mine.has(k)));
}

/**
 * After a 409: the form for `fresh` (the record as saved now) with this
 * user's changes on top. Each form field the user changed from `before` (the
 * record the edit was made on) keeps what they typed; every other field takes
 * the fresh value. Pure, so it can run as a state updater.
 */
export function rebaseForm(values, before, fresh) {
  const next = formFromPatient(fresh);
  for (const f of editedFormFields(values, before)) next[f] = values[f];
  return next;
}

function savedBirthMatches(birth, fresh, today) {
  if (birth.kind === "DATE") return fresh.birthDate === birth.date && fresh.birthDateEstimated === false;
  return fresh.birthDateEstimated === true && isDateOnly(today) && fresh.birthDate === birthDateFromAge(today, birth);
}

/** True when the record (fresh from the server) already holds every change that was sent. */
export function sameAsSaved(changes, fresh, today) {
  return Object.entries(changes).every(([k, v]) => {
    if (k === "birth") return savedBirthMatches(v, fresh, today);
    if (k === "relative") return sameRelative(v, fresh.relative);
    return (v ?? null) === (fresh[k] ?? null);
  });
}

const FIELD_LABELS = Object.freeze({
  fullName: "Full name",
  sex: "Sex",
  birth: "Age or date of birth",
  mobile: "Mobile",
  relative: "Relative",
  relativePhone: "Relative's phone",
  email: "Email",
  addressLine: "Address line",
  cityOrVillage: "City or village",
  pinCode: "PIN code",
});

function showBirth(birth) {
  if (birth.kind === "DATE") return formatDate(birth.date);
  return `${birth.years} y ${birth.months} m ${birth.days} d (estimated)`;
}

/** True when two records hold the same value for PATCH field `k`. */
function sameStored(k, a, b) {
  if (k === "birth") return a.birthDate === b.birthDate && a.birthDateEstimated === b.birthDateEstimated;
  if (k === "relative") return sameRelative(a.relative, b.relative);
  return (a[k] ?? null) === (b[k] ?? null);
}

/** PATCH field `k` of a record, as shown. */
function storedText(k, p) {
  switch (k) {
    case "birth":
      return `${formatDate(p.birthDate)}${p.birthDateEstimated ? " (estimated)" : ""}`;
    case "sex":
      return SEX_LABEL[p.sex] ?? "";
    case "relative":
      return p.relative ? relationLine(p.sex, p.relative) : "None";
    case "mobile":
      return p.mobile ? formatMobile(p.mobile) : "No mobile";
    case "relativePhone":
      return p.relativePhone ? formatMobile(p.relativePhone) : "";
    default:
      return p[k] ?? "";
  }
}

/** PATCH field `k` as the form holds it now, as shown. */
function typedText(k, values, sexForLabel, today) {
  switch (k) {
    case "birth": {
      const read = isDateOnly(today) ? parseAgeOrDob(values.birthText, today) : { ok: false };
      return read.ok ? showBirth(read.birth) : normText(values.birthText);
    }
    case "sex":
      return SEX_LABEL[values.sex] ?? "";
    case "relative": {
      const name = normText(values.relativeName);
      if (values.relation === "" && name === "") return "None";
      return relationLine(values.sex || sexForLabel, { relation: values.relation, name }) || (RELATION_LABEL[values.relation] ?? "");
    }
    case "mobile":
      return values.noMobile ? "No mobile" : formatMobile(normText(values.mobile));
    case "relativePhone":
      return formatMobile(normText(values.relativePhone));
    default:
      return normText(values[k]);
  }
}

/**
 * After a 409 and a reload: one row of { label, theirs, yours } for each
 * field that both this user and someone else changed. `before` is the record
 * the edit was made on, `fresh` the record as saved now (the form's new
 * base), `values` the form: "theirs" is what is saved now, "yours" what the
 * form holds, and will be saved.
 */
export function conflictRows(values, before, fresh, today) {
  const mine = new Set(editedChangeFields(values, fresh));
  return CHANGE_FIELDS.filter((k) => mine.has(k) && !sameStored(k, before, fresh)).map((k) => ({
    label: FIELD_LABELS[k],
    theirs: storedText(k, fresh),
    yours: typedText(k, values, fresh.sex, today),
  }));
}
