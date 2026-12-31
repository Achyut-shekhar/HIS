// The OT case forms as requests (pure): what the typed boxes stand for. The server's schema checks every body again, and the
// screens run the same shared schema before sending. Times are typed in hospital time and sent with their offset.
import { CASE_TIME_FIELDS, checklistItems } from "@his/shared/contracts/ot";
import { hospitalLocalNow, localToInstant } from "../inpatient/times.js";

const textOrNull = (t) => (typeof t === "string" && t.trim() ? t.trim() : null);
const whole = (t) => (/^\d+$/.test(String(t).trim()) ? Number(t) : Number.NaN);

/** An instant as a datetime-local value in hospital time ("" for none). */
export const instantToLocal = (iso) => (iso ? hospitalLocalNow(new Date(iso)) : "");

// ---- Times
/** The time boxes as typed values from the case's times. */
export const timesFields = (case_) => ({
  ...Object.fromEntries(CASE_TIME_FIELDS.map((f) => [f, instantToLocal(case_.times[f])])),
  outTo: case_.outTo ?? "",
  outToText: case_.outToText ?? "",
});

/** The request for the times that changed from what the case holds; null when nothing changed. */
export function timesBody(case_, fields) {
  const body = { version: case_.version };
  let changed = false;
  for (const f of CASE_TIME_FIELDS) {
    const typed = fields[f];
    if (typed !== instantToLocal(case_.times[f]) && typed !== "") {
      body[f] = localToInstant(typed) || "not a time";
      changed = true;
    }
  }
  if (fields.outTo !== (case_.outTo ?? "") || fields.outToText !== (case_.outToText ?? "")) {
    if (fields.outTo) {
      body.outTo = fields.outTo;
      if (fields.outTo === "OTHER") body.outToText = textOrNull(fields.outToText);
      changed = true;
    }
  }
  return changed ? body : null;
}

// ---- The checklist
/** Blank answers for a phase, or what the phase holds when it is completed: { [code]: { answer, reason } }. */
export function checklistFields(phase, phaseState) {
  const held = new Map((phaseState?.items ?? []).map((i) => [i.code, i]));
  return Object.fromEntries(checklistItems(phase).map((i) => [i.code, { answer: held.get(i.code)?.answer ?? "", reason: held.get(i.code)?.reason ?? "" }]));
}

export function checklistBody(phase, fields) {
  return {
    phase,
    items: checklistItems(phase).map((i) => ({ code: i.code, answer: fields[i.code]?.answer ?? "", reason: textOrNull(fields[i.code]?.reason ?? "") })),
  };
}

// ---- The anaesthesia record and the operation note
export const anaesthesiaFields = (record, booking) => ({
  anaesthesiaType: record?.anaesthesiaType ?? booking.plannedAnaesthesia ?? "",
  asaClass: record?.asaClass ?? booking.pac?.asaClass ?? "",
  airwayDevice: record?.airwayDevice ?? "",
  drugsAndDoses: record?.drugsAndDoses ?? "",
  fluidsAndBlood: record?.fluidsAndBlood ?? "",
  estimatedBloodLossMl: (record?.estimatedBloodLossMl ?? null) === null ? "" : String(record.estimatedBloodLossMl),
  events: record?.events ?? "",
});

export const anaesthesiaBody = (version, f) => ({
  version,
  anaesthesiaType: f.anaesthesiaType,
  asaClass: f.asaClass,
  airwayDevice: textOrNull(f.airwayDevice),
  drugsAndDoses: textOrNull(f.drugsAndDoses),
  fluidsAndBlood: textOrNull(f.fluidsAndBlood),
  estimatedBloodLossMl: f.estimatedBloodLossMl.trim() === "" ? null : whole(f.estimatedBloodLossMl),
  events: textOrNull(f.events),
});

export const noteFields = (note, booking) => ({
  procedureServiceId: note?.procedure?.serviceId ?? booking.procedure.serviceId,
  procedureText: note?.procedureText ?? booking.procedureText,
  side: note?.side ?? booking.side,
  findings: note?.findings ?? "",
  steps: note?.steps ?? "",
  specimens: note?.specimens ?? "",
  estimatedBloodLossMl: (note?.estimatedBloodLossMl ?? null) === null ? "" : String(note.estimatedBloodLossMl),
  complications: note?.complications ?? "",
  postOpInstructions: note?.postOpInstructions ?? "",
});

export const noteBody = (version, f) => ({
  version,
  procedureServiceId: f.procedureServiceId || null,
  procedureText: textOrNull(f.procedureText),
  side: f.side || null,
  findings: textOrNull(f.findings),
  steps: textOrNull(f.steps),
  specimens: textOrNull(f.specimens),
  estimatedBloodLossMl: f.estimatedBloodLossMl.trim() === "" ? null : whole(f.estimatedBloodLossMl),
  complications: textOrNull(f.complications),
  postOpInstructions: textOrNull(f.postOpInstructions),
});

// ---- Items used
export const EMPTY_ITEM = Object.freeze({ batchId: "", units: "1", serialNo: "" });

/** The line to record for a chosen store item. A batch is sent only when the nurse picked one (else the server takes FEFO). */
export function itemBody(item, f) {
  const implant = item.kind === "IMPLANT";
  return {
    itemId: item.itemId,
    batchId: f.batchId || null,
    units: implant ? 1 : whole(f.units),
    serialNo: implant ? textOrNull(f.serialNo) : null,
  };
}
