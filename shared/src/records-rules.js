// Pure rules of the medical records department (Phase 2 slice 26, docs/decisions/0030-medical-records.md): chart statuses, the
// completeness items, ICD-10 coding ranges, release requesters and legal bases, retention dates, the 7-day turnaround. Shared by the API
// and the web app; no clock is read here (callers pass `today` / `now`). Dates are YYYY-MM-DD hospital dates (./dates.js).
import { addYears, ageOn, daysBetween, hospitalDate, isDateOnly } from "./dates.js";
import { ADMISSION_END_KINDS } from "./discharge-rules.js";
import { ID_LAST4_PATTERN, ID_PROOF_TYPES } from "./stay-end-rules.js";

export { ADMISSION_END_KINDS, ID_PROOF_TYPES };

const freeze = (o) => Object.freeze(o);

// ---- Charts
export const CHART_STATUSES = freeze(["OPEN", "CLOSED", "REOPENED"]);
/** What a stay shows before the officer first acts on it (no mrd_chart row yet). */
export const CHART_NOT_STARTED = "NOT_STARTED";
export const CHART_STATUS_LABELS = freeze({ NOT_STARTED: "Not started", OPEN: "Open", CLOSED: "Closed", REOPENED: "Reopened" });
export const CHART_EVENT_KINDS = freeze(["CLOSED", "REOPENED"]);
export const CHART_TABS = freeze(["TO_DO", "READY", "CLOSED", "CHANGED", "DUE_REVIEW"]);
export const CHART_TAB_LABELS = freeze({ TO_DO: "To do", READY: "Ready to close", CLOSED: "Closed", CHANGED: "Changed after closure", DUE_REVIEW: "Due for review" });
export const CHARTS_REFRESH_SECONDS = 60;
export const END_KIND_LABELS = freeze({ DISCHARGED: "Discharged", LAMA: "Left against medical advice", DEATH: "Death", REFERRED: "Referred out", ABSCONDED: "Absconded" });

// ---- Turnaround (MR3): closed within 7 days of the end; later ones are overdue.
export const OVERDUE_AFTER_DAYS = 7;

/** Whole hospital days from the end (an instant or a date) to `today`; never negative. */
export function daysSinceEnd(endedAt, today) {
  const ended = isDateOnly(endedAt) ? endedAt : hospitalDate(new Date(endedAt));
  return Math.max(0, daysBetween(ended, today));
}

/** Overdue means MORE than 7 hospital days since the end and not closed: day 7 is still on time, day 8 is overdue. */
export function chartOverdue({ endedAt, today, closed }) {
  return !closed && daysSinceEnd(endedAt, today) > OVERDUE_AFTER_DAYS;
}

// ---- Completeness (E3)
export const ITEM_STATUSES = freeze(["ok", "missing"]);
export const ITEM_OWNERS = freeze(["DOCTOR", "NURSE", "OT_TEAM", "MS", "RECORDS"]);
export const ITEM_OWNER_LABELS = freeze({ DOCTOR: "Doctor", NURSE: "Nursing", OT_TEAM: "Operation theatre team", MS: "Medical superintendent", RECORDS: "Medical records" });

/** id -> { label, owner, only: end kinds it applies to (null: all stays), needs: "OT" | "MLC" | null, manual: true when the officer ticks it }. */
export const COMPLETENESS_ITEMS = freeze({
  GENERAL_CONSENT: freeze({ label: "General consent recorded", owner: "NURSE", only: null, needs: null, manual: false }),
  NURSING_ASSESSMENT: freeze({ label: "Initial nursing assessment recorded", owner: "NURSE", only: null, needs: null, manual: false }),
  ROUND_NOTE_SIGNED: freeze({ label: "At least one signed doctor's round note", owner: "DOCTOR", only: null, needs: null, manual: false }),
  NO_UNSIGNED_DRAFTS: freeze({ label: "No unsigned drafts left on the stay", owner: "DOCTOR", only: null, needs: null, manual: false }),
  ORDERS_RESOLVED: freeze({ label: "Every lab and radiology order resolved (report verified or order cancelled)", owner: "DOCTOR", only: null, needs: null, manual: false }),
  OT_CHECKLIST: freeze({ label: "Operation theatre checklist complete", owner: "OT_TEAM", only: null, needs: "OT", manual: false }),
  OT_NOTE_SIGNED: freeze({ label: "Operation note signed", owner: "OT_TEAM", only: null, needs: "OT", manual: false }),
  OT_CONSENT: freeze({ label: "Procedure consent recorded", owner: "OT_TEAM", only: null, needs: "OT", manual: false }),
  DISCHARGE_SUMMARY_SIGNED: freeze({ label: "Discharge summary signed", owner: "DOCTOR", only: ["DISCHARGED"], needs: null, manual: false }),
  LAMA_RECORD: freeze({ label: "LAMA record complete (form signed, witness)", owner: "NURSE", only: ["LAMA"], needs: null, manual: false }),
  PATIENT_LEFT: freeze({ label: "Patient left recorded", owner: "NURSE", only: ["LAMA"], needs: null, manual: false }),
  REFERRAL_SUMMARY_SIGNED: freeze({ label: "Referral summary signed", owner: "DOCTOR", only: ["REFERRED"], needs: null, manual: false }),
  REFERRAL_LETTER: freeze({ label: "Referral letter on file", owner: "DOCTOR", only: ["REFERRED"], needs: null, manual: false }),
  DEATH_CERTIFICATE_SIGNED: freeze({ label: "Death certificate signed", owner: "DOCTOR", only: ["DEATH"], needs: null, manual: false }),
  DEATH_SUMMARY_SIGNED: freeze({ label: "Death summary signed", owner: "DOCTOR", only: ["DEATH"], needs: null, manual: false }),
  RELATIVES_INFORMED: freeze({ label: "Relatives informed (or no relative known)", owner: "NURSE", only: ["DEATH"], needs: null, manual: false }),
  BODY_HANDED_OVER: freeze({ label: "Body handed over", owner: "NURSE", only: ["DEATH"], needs: null, manual: false }),
  REGISTRAR_REPORT: freeze({ label: "Registrar report recorded", owner: "RECORDS", only: ["DEATH"], needs: null, manual: false }),
  MS_ACKNOWLEDGED: freeze({ label: "Medical superintendent's acknowledgement", owner: "MS", only: ["ABSCONDED"], needs: null, manual: false }),
  MLC_REGISTER_COMPLETE: freeze({ label: "Medico-legal register entry complete", owner: "DOCTOR", only: null, needs: "MLC", manual: false }),
  FILE_RECEIVED: freeze({ label: "Physical file received", owner: "RECORDS", only: null, needs: null, manual: true }),
  PAPER_FILED: freeze({ label: "Paper pages filed", owner: "RECORDS", only: null, needs: null, manual: true }),
});
export const COMPLETENESS_ITEM_IDS = freeze(Object.keys(COMPLETENESS_ITEMS));
export const MANUAL_ITEM_IDS = freeze(COMPLETENESS_ITEM_IDS.filter((id) => COMPLETENESS_ITEMS[id].manual));
/** The items the officer may accept as missing: every item (E3, MR4); the coding is not an item and can never be accepted. */
export const ACCEPTABLE_ITEM_IDS = COMPLETENESS_ITEM_IDS;
export const ACCEPT_REASON_MIN = 20;
export const ACCEPT_REASON_MAX = 500;
export const ACCEPT_ONLY_RECORDS_TEXT = "Only medical records can accept this as missing";

/** The item ids that apply to a stay: { endKind, medicoLegal, hasOtCases }, in the order of COMPLETENESS_ITEM_IDS. */
export function applicableItemIds({ endKind, medicoLegal = false, hasOtCases = false }) {
  if (!ADMISSION_END_KINDS.includes(endKind)) throw new TypeError("unknown end kind");
  return COMPLETENESS_ITEM_IDS.filter((id) => {
    const it = COMPLETENESS_ITEMS[id];
    if (it.only && !it.only.includes(endKind)) return false;
    if (it.needs === "OT") return hasOtCases;
    if (it.needs === "MLC") return medicoLegal;
    return true;
  });
}

/** An item is settled when it is ok or accepted as missing. */
export const itemResolved = (item) => item.status === "ok" || Boolean(item.accepted);

/** Which clinicians' list an owner's items belong to (E4, MR19). */
export function deficiencyAudience(owner) {
  if (owner === "DOCTOR" || owner === "OT_TEAM") return "DOCTOR";
  if (owner === "NURSE") return "NURSING";
  return null;
}

// ---- ICD-10 ranges (MR7, MR8). A category is the letter and two digits of a code; the comparison is on the category.
export const INJURY_RANGE = freeze({ from: "S00", to: "T98" });
export const EXTERNAL_CAUSE_RANGE = freeze({ from: "V01", to: "Y98" });
export const MAX_SECONDARY_DIAGNOSES = 20;
export const MAX_PROCEDURES = 20;
export const ICD10_PATTERN = /^[A-Z][0-9]{2}(?:\.[0-9]{1,2})?$/;

export const icd10Category = (code) => String(code).slice(0, 3).toUpperCase();
export function icd10InRange(code, range) {
  if (typeof code !== "string" || !ICD10_PATTERN.test(code.toUpperCase())) return false;
  const c = icd10Category(code);
  return c >= range.from && c <= range.to;
}
export const isInjuryCode = (code) => icd10InRange(code, INJURY_RANGE);
export const isExternalCauseCode = (code) => icd10InRange(code, EXTERNAL_CAUSE_RANGE);

/** Whether any coded diagnosis (principal or secondary) is an injury or poisoning, so an external cause is required. */
export function needsExternalCause({ principal = null, secondary = [] }) {
  return [principal, ...secondary].some((c) => c && isInjuryCode(c));
}

export const CODING_PROBLEM_TEXT = freeze({
  PRINCIPAL_MISSING: "Choose the principal diagnosis",
  PRINCIPAL_REPEATED: "The principal diagnosis cannot also be a secondary diagnosis",
  SECONDARY_REPEATED: "A secondary diagnosis is listed twice",
  SECONDARY_TOO_MANY: `At most ${MAX_SECONDARY_DIAGNOSES} secondary diagnoses`,
  EXTERNAL_CAUSE_MISSING: "An injury or poisoning (S00 to T98) needs an external cause (V01 to Y98)",
  EXTERNAL_CAUSE_RANGE: "The external cause must be a code from V01 to Y98",
  UNDERLYING_MISSING: "A death needs the underlying cause of death coded",
  UNDERLYING_ON_SURVIVOR: "The underlying cause of death is coded for a death only",
  PROCEDURES_TOO_MANY: `At most ${MAX_PROCEDURES} procedures`,
  PROCEDURE_REPEATED: "A procedure is listed twice for the same day",
});

/**
 * What stops a coding being closed (or saved, for the structural problems). `coding`: { principal, secondary, externalCause,
 * underlyingCause, procedures: [{ code, doneOn }] }. Returns [{ code, text }]; empty when fine. `forClose` adds the missing-part problems
 * (a draft may leave them out).
 */
export function codingProblems(coding, { endKind, forClose = false } = {}) {
  const { principal = null, secondary = [], externalCause = null, underlyingCause = null, procedures = [] } = coding;
  const out = [];
  const add = (code) => out.push({ code, text: CODING_PROBLEM_TEXT[code] });
  if (forClose && !principal) add("PRINCIPAL_MISSING");
  if (secondary.length > MAX_SECONDARY_DIAGNOSES) add("SECONDARY_TOO_MANY");
  if (principal && secondary.includes(principal)) add("PRINCIPAL_REPEATED");
  if (new Set(secondary).size !== secondary.length) add("SECONDARY_REPEATED");
  if (externalCause && !isExternalCauseCode(externalCause)) add("EXTERNAL_CAUSE_RANGE");
  if (forClose && !externalCause && needsExternalCause({ principal, secondary })) add("EXTERNAL_CAUSE_MISSING");
  if (endKind === "DEATH" && forClose && !underlyingCause) add("UNDERLYING_MISSING");
  if (endKind && endKind !== "DEATH" && underlyingCause) add("UNDERLYING_ON_SURVIVOR");
  if (procedures.length > MAX_PROCEDURES) add("PROCEDURES_TOO_MANY");
  if (new Set(procedures.map((p) => `${p.code}|${p.doneOn}`)).size !== procedures.length) add("PROCEDURE_REPEATED");
  return out;
}

// ---- Releases (E9, MR13 to MR17)
export const REQUESTER_KINDS = freeze(["PATIENT", "RELATIVE", "LEGAL_REPRESENTATIVE", "INSURER", "POLICE", "COURT", "OTHER_HOSPITAL"]);
export const REQUESTER_KIND_LABELS = freeze({
  PATIENT: "The patient", RELATIVE: "A relative", LEGAL_REPRESENTATIVE: "Legal representative or guardian", INSURER: "Insurer or TPA",
  POLICE: "Police", COURT: "Court", OTHER_HOSPITAL: "Another hospital",
});
export const LEGAL_BASES = freeze(["PATIENT_REQUEST", "PATIENT_CONSENT", "LEGAL_HEIR", "GUARDIAN_OR_REPRESENTATIVE", "POLICE_REQUISITION", "COURT_ORDER"]);
export const LEGAL_BASIS_LABELS = freeze({
  PATIENT_REQUEST: "The patient asked in person", PATIENT_CONSENT: "The patient's written consent", LEGAL_HEIR: "Legal heir of a deceased patient",
  GUARDIAN_OR_REPRESENTATIVE: "Parent, guardian or court-appointed representative", POLICE_REQUISITION: "Police requisition", COURT_ORDER: "Court order",
});
/** The legal bases each requester may use. LEGAL_HEIR only when the patient has died (see requesterBases). */
export const BASES_BY_REQUESTER = freeze({
  PATIENT: freeze(["PATIENT_REQUEST"]),
  RELATIVE: freeze(["PATIENT_CONSENT", "LEGAL_HEIR"]),
  LEGAL_REPRESENTATIVE: freeze(["GUARDIAN_OR_REPRESENTATIVE"]),
  INSURER: freeze(["PATIENT_CONSENT", "LEGAL_HEIR"]),
  POLICE: freeze(["POLICE_REQUISITION"]),
  COURT: freeze(["COURT_ORDER"]),
  OTHER_HOSPITAL: freeze(["PATIENT_CONSENT", "LEGAL_HEIR"]),
});
/** The bases open to a requester for this patient: LEGAL_HEIR only for a deceased patient, PATIENT_CONSENT only for a living one. */
export function requesterBases(requesterKind, { patientDeceased = false } = {}) {
  const all = BASES_BY_REQUESTER[requesterKind] ?? [];
  return all.filter((b) => (b === "LEGAL_HEIR" ? patientDeceased : b === "PATIENT_CONSENT" ? !patientDeceased : true));
}

/** Evidence fields a basis needs: key -> label. `reference` is a document or order number, `date` its date, `authority` the station or court, `officer` the officer. */
export const BASIS_EVIDENCE = freeze({
  PATIENT_REQUEST: freeze({}),
  PATIENT_CONSENT: freeze({ reference: "Consent reference", date: "Consent date" }),
  LEGAL_HEIR: freeze({ reference: "Legal heir document reference" }),
  GUARDIAN_OR_REPRESENTATIVE: freeze({ reference: "Document reference" }),
  POLICE_REQUISITION: freeze({ reference: "Requisition number", date: "Requisition date", authority: "Police station", officer: "Officer" }),
  COURT_ORDER: freeze({ reference: "Order number", date: "Order date", authority: "Court" }),
});
export const EVIDENCE_KEYS = freeze(["reference", "date", "authority", "officer"]);
export const EVIDENCE_TEXT_MAX = 120;
/** Requesters whose name and relation are needed. */
export const RELATION_REQUESTERS = freeze(["RELATIVE", "LEGAL_REPRESENTATIVE"]);
/** Requesters who come in person with an ID proof (MR15: the kind and the last 4 characters only). */
export const ID_PROOF_REQUESTERS = freeze(["PATIENT", "RELATIVE", "LEGAL_REPRESENTATIVE"]);

/** The last 4 characters of an ID proof: letters and digits; an Aadhaar's are digits. */
export function idLast4Valid(type, last4) {
  if (!ID_PROOF_TYPES.includes(type) || typeof last4 !== "string" || !ID_LAST4_PATTERN.test(last4)) return false;
  return type === "AADHAAR" ? /^[0-9]{4}$/.test(last4) : true;
}

export const DOCUMENT_KINDS = freeze(["DISCHARGE_SUMMARY", "LAB_REPORTS", "RADIOLOGY_REPORTS", "OPERATION_NOTES", "DEATH_CERTIFICATE_COPY", "REFERRAL_LETTER", "LAMA_FORM", "FULL_FILE"]);
export const DOCUMENT_KIND_LABELS = freeze({
  DISCHARGE_SUMMARY: "Discharge summary", LAB_REPORTS: "Lab reports", RADIOLOGY_REPORTS: "Radiology reports", OPERATION_NOTES: "Operation notes",
  DEATH_CERTIFICATE_COPY: "Death certificate copy", REFERRAL_LETTER: "Referral letter", LAMA_FORM: "LAMA form", FULL_FILE: "The full file",
});
/** Which documents exist for which end kind (the rest are refused for that stay). */
export const DOCUMENT_END_KINDS = freeze({ DEATH_CERTIFICATE_COPY: ["DEATH"], REFERRAL_LETTER: ["REFERRED"], LAMA_FORM: ["LAMA"] });
export const documentAllowedFor = (document, endKind) => !DOCUMENT_END_KINDS[document] || DOCUMENT_END_KINDS[document].includes(endKind);

export const RELEASE_STATUSES = freeze(["REQUESTED", "APPROVED", "RELEASED", "REFUSED", "CANCELLED"]);
export const RELEASE_STATUS_LABELS = freeze({ REQUESTED: "Requested", APPROVED: "To release", RELEASED: "Released", REFUSED: "Refused", CANCELLED: "Cancelled" });
export const RELEASE_MODES = freeze(["IN_PERSON", "POST", "EMAIL"]);
export const RELEASE_MODE_LABELS = freeze({ IN_PERSON: "In person", POST: "By post", EMAIL: "By email" });
export const RELEASE_MAX_STAYS = 10;
export const RELEASE_MAX_COPIES = 5000;
export const CANCEL_REASON_MIN = 5;

/** The medical superintendent must decide when any requested stay is medico-legal or the basis is a police requisition or a court order (MR14). */
export function releaseNeedsMs({ anyMedicoLegal = false, legalBasis = null } = {}) {
  return Boolean(anyMedicoLegal) || legalBasis === "POLICE_REQUISITION" || legalBasis === "COURT_ORDER";
}

const EVIDENCE_TEXT = freeze({ reference: "Enter the reference", authority: "Enter the name", officer: "Enter the officer's name" });

/**
 * The problems of a release request's requester, basis and evidence: [{ code, text }]. `request`: { requesterKind, relation, idProof:
 * { type, last4 } | null, legalBasis, evidence: { reference, date, authority, officer } }. `evidence` keys the basis does not use must be null.
 */
export function releaseBasisProblems(request, { patientDeceased = false, today = null } = {}) {
  const { requesterKind, relation = null, idProof = null, legalBasis, evidence = {} } = request;
  const out = [];
  const bad = (code, text) => out.push({ code, text });
  if (!REQUESTER_KINDS.includes(requesterKind)) return [{ code: "REQUESTER_UNKNOWN", text: "Choose who is asking" }];
  if (!requesterBases(requesterKind, { patientDeceased }).includes(legalBasis)) {
    bad("BASIS_NOT_ALLOWED", `${REQUESTER_KIND_LABELS[requesterKind]} cannot be given copies on that basis${patientDeceased ? "" : " for a living patient"}`);
    return out;
  }
  if (RELATION_REQUESTERS.includes(requesterKind) && !relation) bad("RELATION_MISSING", "Enter the relation to the patient");
  if (!RELATION_REQUESTERS.includes(requesterKind) && relation) bad("RELATION_NOT_NEEDED", "A relation is only for a relative or a legal representative");
  if (ID_PROOF_REQUESTERS.includes(requesterKind) && !idProof) bad("ID_PROOF_MISSING", "Enter the ID proof kind and its last 4 characters");
  if (idProof && !idLast4Valid(idProof.type, idProof.last4)) bad("ID_PROOF_INVALID", "The last 4 characters of the ID proof are not valid");
  const needed = BASIS_EVIDENCE[legalBasis];
  for (const key of EVIDENCE_KEYS) {
    const value = evidence[key] ?? null;
    if (key in needed) {
      if (value === null || value === "") bad("EVIDENCE_MISSING", `${needed[key]}: ${key === "date" ? "enter the date" : EVIDENCE_TEXT[key]}`);
      else if (key === "date" && !isDateOnly(value)) bad("EVIDENCE_DATE_INVALID", `${needed[key]} is not a real date`);
      else if (key === "date" && today && value > today) bad("EVIDENCE_DATE_FUTURE", `${needed[key]} cannot be in the future`);
    } else if (value !== null && value !== "") bad("EVIDENCE_NOT_NEEDED", "That detail is not needed for this basis");
  }
  return out;
}

// ---- Retention (E8, MR11, MR12)
export const RETENTION_CLASSES = freeze(["MLC", "DEATH", "MINOR", "GENERAL"]);
export const RETENTION_CLASS_LABELS = freeze({ MLC: "Medico-legal", DEATH: "Death", MINOR: "Minor (under 18)", GENERAL: "General (adult stay)" });
export const ADULT_AGE_YEARS = 18;
export const RETENTION_YEARS_MAX = 100;
export const RETENTION_MINOR_AGE_MIN = 18;
export const RETENTION_MINOR_AGE_MAX = 30;
/** Placeholders the MRD must confirm against applicable rules (MR11). */
export const DEFAULT_RETENTION_RULES = freeze([
  freeze({ class: "GENERAL", years: 10, minorUntilAge: null, hold: false }),
  freeze({ class: "MINOR", years: 10, minorUntilAge: 21, hold: false }),
  freeze({ class: "DEATH", years: 10, minorUntilAge: null, hold: false }),
  freeze({ class: "MLC", years: null, minorUntilAge: null, hold: true }),
]);

/** A stay gets the first class that applies, in the order MLC, DEATH, MINOR, GENERAL. `birthDate` and `admittedOn` give the age at admission. */
export function retentionClassFor({ medicoLegal = false, endKind, birthDate = null, admittedOn = null }) {
  if (medicoLegal) return "MLC";
  if (endKind === "DEATH") return "DEATH";
  if (birthDate && admittedOn && ageOn(birthDate, admittedOn).years < ADULT_AGE_YEARS) return "MINOR";
  return "GENERAL";
}

/** Problems with a proposed rule { class, years, minorUntilAge, hold }: [{ code, text }]. */
export function retentionRuleProblems(rule) {
  const out = [];
  const bad = (code, text) => out.push({ code, text });
  if (!RETENTION_CLASSES.includes(rule.class)) return [{ code: "CLASS_UNKNOWN", text: "Choose a class" }];
  if (rule.hold) {
    if (rule.years !== null || rule.minorUntilAge !== null) bad("HOLD_HAS_PERIOD", "A hold has no number of years");
    return out;
  }
  if (!Number.isInteger(rule.years) || rule.years < 1 || rule.years > RETENTION_YEARS_MAX) bad("YEARS_INVALID", `Years after the end: 1 to ${RETENTION_YEARS_MAX}`);
  if (rule.class === "MINOR") {
    if (!Number.isInteger(rule.minorUntilAge) || rule.minorUntilAge < RETENTION_MINOR_AGE_MIN || rule.minorUntilAge > RETENTION_MINOR_AGE_MAX) bad("MINOR_AGE_INVALID", `Keep a minor's record until an age from ${RETENTION_MINOR_AGE_MIN} to ${RETENTION_MINOR_AGE_MAX}`);
  } else if (rule.minorUntilAge !== null) bad("MINOR_AGE_NOT_NEEDED", "An age is only for the minor class");
  return out;
}

/**
 * The rule in force on `onDate`: the one of the class with the latest effective_from not after that date, or null.
 * `rules`: [{ class, effectiveFrom, ... }].
 */
export function ruleInForce(rules, retentionClass, onDate) {
  let best = null;
  for (const r of rules) if (r.class === retentionClass && r.effectiveFrom <= onDate && (!best || r.effectiveFrom > best.effectiveFrom)) best = r;
  return best;
}

/**
 * The retention date of a closed record, or null for a hold. `endedOn` is the hospital date the stay ended. Years run from the end; a minor's
 * record is kept until the birthday at `minorUntilAge` or the years after the end, whichever is later. A 29 February clamps to 28 February in
 * other years (addYears). `birthDate` is needed for the MINOR class.
 */
export function retainUntil({ rule, endedOn, birthDate = null }) {
  if (rule.hold) return null;
  const byYears = addYears(endedOn, rule.years);
  if (rule.class !== "MINOR") return byYears;
  if (!birthDate) throw new TypeError("a minor's retention needs the birth date");
  const byAge = addYears(birthDate, rule.minorUntilAge);
  return byAge > byYears ? byAge : byYears;
}

/** A closed record is due for review once its retention date has passed (never for a hold). Nothing is deleted (MR12). */
export const dueForReview = ({ retainUntil: until, today }) => until !== null && until < today;

// ---- Words
export const RECORD_BLOCKER_TEXT = freeze({
  ITEMS_OPEN: "Some completeness items are missing; fix them or accept them as missing",
  CODING_MISSING: "The coding is not saved",
  NOT_ENDED: "The stay has not ended",
  ALREADY_CLOSED: "The record is closed",
});
