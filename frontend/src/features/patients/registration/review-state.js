// The duplicate review (the modal after a 409), as a pure reducer.
//
// The server decides who is a candidate and enforces the gate; this only
// collects the clerk's decisions and never lets the screen send a register
// the server would refuse anyway:
// - LIKELY cards each need a decision: "Different person" with a reason
//   (OTHER needs a note of at least 3 characters).
// - SAME_IDENTIFIER cards (the old hospital number belongs to someone else)
//   can never be overridden: only Open, or remove the number from the form.
// - POSSIBLE cards need no decision; registering marks them seen.
// - Enter on a card means "Open this patient: same person", the safe default.
import { resolveBirth } from "@his/shared/patient-rules";
import { formatAge, formatDate, maskMobile, relationLine, SEX_LABEL } from "../format.js";

export const BAND = Object.freeze({ SAME_IDENTIFIER: "SAME_IDENTIFIER", LIKELY: "LIKELY", POSSIBLE: "POSSIBLE" });

/** Keys 1-5 after N, in this order. */
export const DIFFERENT_REASONS = Object.freeze([
  Object.freeze({ key: "1", reason: "DIFFERENT_RELATIVE", label: "Father's or husband's name is different" }),
  Object.freeze({ key: "2", reason: "DIFFERENT_BIRTH_DATE", label: "Date of birth is different" }),
  Object.freeze({ key: "3", reason: "FAMILY_MEMBER", label: "A family member (shares the phone or address)" }),
  Object.freeze({ key: "4", reason: "TWIN", label: "A twin" }),
  Object.freeze({ key: "5", reason: "OTHER", label: "Other reason (write a note)" }),
]);
const REASONS = new Set(DIFFERENT_REASONS.map((r) => r.reason));
export const NOTE_MIN_LENGTH = 3;
export const NOTE_MAX_LENGTH = 200;

/** The scorer's reason codes, in words. */
export const REASON_WORDS = Object.freeze({
  same_identifier: "Same old hospital number",
  same_name: "Same name",
  similar_name: "Similar name",
  same_birth_date: "Same date of birth",
  birth_date_swapped: "Day and month of birth swapped",
  birth_close: "Age close",
  birth_near: "Age near",
  birth_far: "Age far apart",
  same_sex: "Same sex",
  different_sex: "Different sex",
  same_mobile: "Same mobile",
  same_relative: "Same father's or husband's name",
  different_relative: "Different father's or husband's name",
  same_pin: "Same PIN code",
});

/** A reason code in words (unknown codes as they are, with underscores as spaces). */
export function reasonWords(code) {
  return REASON_WORDS[code] ?? String(code).replace(/_/g, " ");
}

function bandOf(state, id) {
  return state.candidates.find((c) => c.patient.id === id)?.band ?? null;
}

/**
 * The review for a 409's candidates. With `previous`, decisions about LIKELY
 * candidates that are still listed are kept (a resubmit that found one more).
 */
export function initReview(candidates, previous = null) {
  const list = Object.freeze([...(candidates ?? [])]);
  const decisions = {};
  if (previous) {
    for (const c of list) {
      const d = previous.decisions[c.patient.id];
      if (d && c.band === BAND.LIKELY) decisions[c.patient.id] = d;
    }
  }
  return Object.freeze({ candidates: list, decisions: Object.freeze(decisions), choosing: null });
}

function withDecisions(state, decisions, choosing = state.choosing) {
  return Object.freeze({ ...state, decisions: Object.freeze(decisions), choosing });
}

/**
 * Actions: { type: "init", candidates, keep }, { type: "different", id },
 * { type: "reason", id, reason }, { type: "note", id, note },
 * { type: "undo", id }, { type: "cancel" }. Anything that would decide a
 * card that is not LIKELY is ignored.
 */
export function reviewReducer(state, action) {
  switch (action.type) {
    case "init":
      return initReview(action.candidates, action.keep ? state : null);
    case "different":
      return bandOf(state, action.id) === BAND.LIKELY ? Object.freeze({ ...state, choosing: action.id }) : state;
    case "reason": {
      if (bandOf(state, action.id) !== BAND.LIKELY || !REASONS.has(action.reason)) return state;
      const note = state.decisions[action.id]?.note ?? "";
      return withDecisions(
        state,
        { ...state.decisions, [action.id]: Object.freeze({ reason: action.reason, note }) },
        action.reason === "OTHER" ? action.id : null,
      );
    }
    case "note": {
      const d = state.decisions[action.id];
      if (!d) return state;
      const note = String(action.note ?? "").slice(0, NOTE_MAX_LENGTH);
      return withDecisions(state, { ...state.decisions, [action.id]: Object.freeze({ ...d, note }) });
    }
    case "undo": {
      const rest = { ...state.decisions };
      delete rest[action.id];
      return withDecisions(state, rest, null);
    }
    case "cancel":
      return state.choosing === null ? state : Object.freeze({ ...state, choosing: null });
    default:
      return state;
  }
}

export const candidatesIn = (state, band) => state.candidates.filter((c) => c.band === band);

/** A LIKELY card's decision is complete: a reason, and a note of at least 3 characters for OTHER. */
export function isDecided(state, id) {
  const d = state.decisions[id];
  if (!d || !REASONS.has(d.reason)) return false;
  return d.reason !== "OTHER" || d.note.trim().length >= NOTE_MIN_LENGTH;
}

/** The note's message, or null. */
export function noteError(state, id) {
  const d = state.decisions[id];
  if (d?.reason !== "OTHER" || d.note.trim().length >= NOTE_MIN_LENGTH) return null;
  return `Write a note of at least ${NOTE_MIN_LENGTH} characters`;
}

/** "Register as new patient" is allowed: no SAME_IDENTIFIER card, and every LIKELY card decided. */
export function canRegister(state) {
  if (candidatesIn(state, BAND.SAME_IDENTIFIER).length > 0) return false;
  return candidatesIn(state, BAND.LIKELY).every((c) => isDecided(state, c.patient.id));
}

/** The decisions to send: duplicateReview.decisions (LIKELY cards only; a note only with OTHER). */
export function reviewDecisions(state) {
  return candidatesIn(state, BAND.LIKELY)
    .filter((c) => isDecided(state, c.patient.id))
    .map((c) => {
      const d = state.decisions[c.patient.id];
      return { candidateId: c.patient.id, reason: d.reason, note: d.reason === "OTHER" ? d.note.trim() : null };
    });
}

/** Where focus goes: the first undecided LIKELY card's id, else "register" when allowed, else the first card's id. */
export function focusTarget(state) {
  const open = candidatesIn(state, BAND.LIKELY).find((c) => !isDecided(state, c.patient.id));
  if (open) return open.patient.id;
  if (canRegister(state)) return "register";
  return state.candidates[0]?.patient.id ?? null;
}

/**
 * What a key pressed on card `id` means: { type: "open", id } (Enter),
 * { type: "close" } (Esc), or a reducer action (N, then 1-5; Esc while
 * choosing a reason), or null.
 */
export function cardKeyAction(state, id, key) {
  const band = bandOf(state, id);
  if (band === null) return null;
  if (key === "Enter") return { type: "open", id };
  if (key === "Escape") return state.choosing === id ? { type: "cancel" } : { type: "close" };
  if (band !== BAND.LIKELY) return null;
  if (key === "n" || key === "N") return { type: "different", id };
  if (state.choosing === id) {
    const pick = DIFFERENT_REASONS.find((r) => r.key === key);
    if (pick) return { type: "reason", id, reason: pick.reason };
  }
  return null;
}

// ---- What the card shows: stored values beside the typed ones.

const norm = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const known = (v) => v !== null && v !== undefined && v !== "";
function compare(typed, stored, same) {
  if (!known(typed) || !known(stored)) return "unknown";
  return same(typed, stored) ? "match" : "differ";
}

function birthText(birthDate, estimated, today) {
  const age = formatAge(birthDate, today, { estimated });
  return estimated ? age : `${formatDate(birthDate)} (${age})`;
}

/**
 * Rows of { label, typed, stored, state } where state is "match", "differ"
 * or "unknown" (one side not recorded). `typed` is the patient that was sent;
 * `candidate` a 409 candidate.
 */
export function comparisonRows(typed, candidate, today) {
  const stored = candidate.patient;
  const t = resolveBirth(typed.birth, today);
  const typedRelative = typed.relative ? relationLine(typed.sex, typed.relative) : "";
  const storedRelative = stored.relative ? relationLine(stored.sex, stored.relative) : "";
  return [
    { label: "Name", typed: typed.fullName, stored: stored.fullName, state: compare(typed.fullName, stored.fullName, (a, b) => norm(a) === norm(b)) },
    {
      label: "Age",
      typed: birthText(t.birthDate, t.estimated, today),
      stored: birthText(stored.birthDate, stored.birthDateEstimated, today),
      state: compare(t.birthDate, stored.birthDate, (a, b) => a === b),
    },
    { label: "Sex", typed: SEX_LABEL[typed.sex] ?? "", stored: SEX_LABEL[stored.sex] ?? "", state: compare(typed.sex, stored.sex, (a, b) => a === b) },
    {
      label: "Mobile",
      typed: maskMobile(typed.mobile ?? ""),
      stored: maskMobile(stored.mobileLast4 ?? ""),
      state: compare(typed.mobile, stored.mobileLast4, (a, b) => a.slice(-4) === b),
    },
    {
      label: "Father or husband",
      typed: typedRelative,
      stored: storedRelative,
      state: compare(typed.relative, stored.relative, (a, b) => a.relation === b.relation && norm(a.name) === norm(b.name)),
    },
    { label: "PIN code", typed: typed.pinCode ?? "", stored: stored.pinCode ?? "", state: compare(typed.pinCode, stored.pinCode, (a, b) => a === b) },
    { label: "City or village", typed: typed.cityOrVillage ?? "", stored: stored.cityOrVillage ?? "", state: compare(typed.cityOrVillage, stored.cityOrVillage, (a, b) => norm(a) === norm(b)) },
  ];
}

/** The question the clerk asks before deciding. */
export function askPrompt(rows) {
  const row = (label) => rows.find((r) => r.label === label);
  if (row("Father or husband")?.state !== "match") return "Ask: father's or husband's name?";
  if (row("Age")?.state !== "match") return "Ask: date of birth?";
  return "Ask: is there an old hospital card or another document?";
}
