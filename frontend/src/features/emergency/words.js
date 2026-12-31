// What the emergency screens say, in plain words: arrival modes, triage categories, case states, dispositions, the
// medico-legal enums and the API's refusals. A code without words here is never shown raw.
import {
  ARRIVAL_MODES,
  CASE_STATE_LABELS,
  DISPOSITION_LABELS,
  DUES_STATUSES,
  INTIMATION_MODES,
  LAMA_SIGNER_RELATIONS,
  MEDICATION_ROUTES,
  MLC_NATURES,
  TRANSPORTS,
} from "@his/shared/emergency-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../shared/errors.js";

export const ARRIVAL_MODE_WORDS = Object.freeze({ WALK_IN: "Walk-in", AMBULANCE: "Ambulance", POLICE: "Brought by police", REFERRED_IN: "Referred in" });
export const arrivalModeWords = (m) => ARRIVAL_MODE_WORDS[m] ?? "Unknown";
export const ARRIVAL_MODE_OPTIONS = ARRIVAL_MODES.map((value) => ({ value, label: ARRIVAL_MODE_WORDS[value] }));

/** The scale's own names are "Immediate", "Urgent" and "Standard"; these are the colours and the fallback names. */
export const CATEGORY_COLOR = Object.freeze({ RED: "red", YELLOW: "yellow", GREEN: "green" });
export const CATEGORY_NAME = Object.freeze({ RED: "Red", YELLOW: "Yellow", GREEN: "Green" });
/** "Red: Immediate" (the scale's name when the server sent it). */
export const categoryWords = (category, name = null) => (category ? (name ? `${CATEGORY_NAME[category]}: ${name}` : CATEGORY_NAME[category]) : "Not triaged");

export const caseStateWords = (state) => CASE_STATE_LABELS[state] ?? "Unknown";
export const dispositionWords = (kind) => DISPOSITION_LABELS[kind] ?? "Unknown";
/** "Disposed: Admit" for a disposed case; the state's words otherwise. */
export const boardStateWords = (row) => (row.state === "DISPOSED" && row.dispositionKind ? `${caseStateWords(row.state)}: ${dispositionWords(row.dispositionKind)}` : caseStateWords(row.state));
export const STATE_COLOR = Object.freeze({ WAITING_FOR_TRIAGE: "gray", WAITING_FOR_DOCTOR: "orange", WITH_DOCTOR: "blue", DISPOSED: "grape", HANDED_OVER: "green" });

export const DUES_STATUS_WORDS = Object.freeze({ SETTLED: "Nothing unpaid", OUTSTANDING: "Unpaid", PANEL: "Billed to the panel" });
export const duesWords = (s) => DUES_STATUS_WORDS[s] ?? "Unknown";
for (const s of DUES_STATUSES) if (!(s in DUES_STATUS_WORDS)) throw new Error(`no words for dues status ${s}`);

export const MLC_NATURE_WORDS = Object.freeze({
  ROAD_TRAFFIC: "Road traffic accident",
  ASSAULT: "Assault",
  BURNS: "Burns",
  POISONING: "Poisoning",
  FALL: "Fall",
  HANGING: "Hanging",
  SEXUAL_ASSAULT: "Sexual assault",
  ANIMAL_BITE: "Animal bite",
  OTHER: "Other",
});
export const mlcNatureWords = (n) => MLC_NATURE_WORDS[n] ?? "Unknown";
export const MLC_NATURE_OPTIONS = MLC_NATURES.map((value) => ({ value, label: MLC_NATURE_WORDS[value] }));

export const INTIMATION_WORDS = Object.freeze({ PHONE: "By phone", IN_PERSON: "In person", WRITTEN: "In writing" });
export const intimationWords = (m) => INTIMATION_WORDS[m] ?? "Unknown";
export const INTIMATION_OPTIONS = INTIMATION_MODES.map((value) => ({ value, label: INTIMATION_WORDS[value] }));

export const ROUTE_WORDS = Object.freeze({ ORAL: "Oral", IV: "IV", IM: "IM", SC: "SC", SL: "Sublingual", TOPICAL: "Topical", INHALED: "Inhaled", RECTAL: "Rectal", OTHER: "Other" });
export const routeWords = (r) => ROUTE_WORDS[r] ?? "Unknown";
export const ROUTE_OPTIONS = MEDICATION_ROUTES.map((value) => ({ value, label: ROUTE_WORDS[value] }));

export const TRANSPORT_WORDS = Object.freeze({ HOSPITAL_AMBULANCE: "Hospital ambulance", PRIVATE_AMBULANCE: "Private ambulance", OWN_VEHICLE: "Own vehicle", OTHER: "Other" });
export const transportWords = (t) => TRANSPORT_WORDS[t] ?? "Unknown";
export const TRANSPORT_OPTIONS = TRANSPORTS.map((value) => ({ value, label: TRANSPORT_WORDS[value] }));

export const LAMA_RELATION_WORDS = Object.freeze({ SELF: "The patient", FATHER: "Father", MOTHER: "Mother", HUSBAND: "Husband", WIFE: "Wife", GUARDIAN: "Guardian", OTHER: "Other" });
export const lamaRelationWords = (r) => LAMA_RELATION_WORDS[r] ?? "Unknown";
export const LAMA_RELATION_OPTIONS = LAMA_SIGNER_RELATIONS.map((value) => ({ value, label: LAMA_RELATION_WORDS[value] }));

export const SEX_WORDS = Object.freeze({ FEMALE: "Female", MALE: "Male", OTHER: "Other", UNKNOWN: "Unknown" });

/** "waiting 45 min", "1 h 5 min": a whole number of minutes in words. */
export function minutesWords(minutes) {
  const m = Math.max(0, Math.floor(Number(minutes) || 0));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest === 0 ? `${h} h` : `${h} h ${rest} min`;
}

const COMMON = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This is not there, or it is not yours to open. Reload the page.",
  [PROBLEM.CONFLICT]: "Someone else changed this case just now. It has been read again: check it, then try again.",
  [PROBLEM.INVALID_STATE]: "This has moved on (for example another screen recorded the same step). It has been read again.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This was already saved.",
  [PROBLEM.VALIDATION_FAILED]: "Check the form: something was refused.",
  [PROBLEM.ED_CASE_OPEN_EXISTS]: "This patient already has an open emergency case. Open that case instead.",
  [PROBLEM.ED_CASE_CLOSED]: "This case is handed over and closed: nothing about it can change any more.",
  [PROBLEM.ED_NOT_TAKEN]: "No doctor has taken this case yet. A doctor takes the case first.",
  [PROBLEM.ED_NOTE_NOT_SIGNED]: "Sign the consultation note before recording the disposition.",
  [PROBLEM.ED_DISPOSITION_EXISTS]: "This case already has its disposition. It cannot be changed.",
  [PROBLEM.ED_NO_DISPOSITION]: "Record the disposition before the hand-over.",
  [PROBLEM.ED_LINE_NOT_SIGNED]: "A medicine can be charted only from a signed prescription of this case.",
  [PROBLEM.MLC_NOT_OPEN_FOR_YOU]: "Medico-legal details can be written only by the case's current doctor, while the case is open.",
  [PROBLEM.PATIENT_NOT_UNKNOWN]: "This patient is already identified, or is not an unknown patient.",
});

/** The words for a refused emergency action, else the server's own words. */
export function edRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.VALIDATION_FAILED) {
    const first = (err.errors ?? []).map((e) => e?.message).find((m) => typeof m === "string" && m.trim() !== "");
    if (first) return first;
  }
  return COMMON[err.code] ?? describeError(err).message;
}

/** Whether the refusal means the case moved on and the page should read it again. */
export const isStale = (err) =>
  [PROBLEM.CONFLICT, PROBLEM.INVALID_STATE, PROBLEM.ED_CASE_CLOSED, PROBLEM.ED_DISPOSITION_EXISTS, PROBLEM.ED_NOT_TAKEN, PROBLEM.ED_NO_DISPOSITION].includes(err?.code);
