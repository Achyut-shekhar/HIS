// The OT forms as requests (pure): what the typed boxes stand for. The server's schema checks every body again, and the
// screens run the same shared schema before sending. Times are typed in hospital time and sent with their offset.
import { hospitalLocalNow, localToInstant } from "../inpatient/times.js";

export const hospitalToday = (now = new Date()) => hospitalLocalNow(now).slice(0, 10);

/** A hospital date and a "HH:MM" time as an instant (UTC, with the hospital's offset); "" when either is not real. */
export const slotInstant = (date, time) => (/^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) ? localToInstant(`${date}T${time}`) : "");

/** "HH:MM" hospital time of an instant. */
export function hhmm(iso) {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? "" : hospitalLocalNow(t).slice(11, 16);
}

/** Whether [start, start + durationMin] lies inside one free slot ({ startAt, endAt }). */
export function fitsSlot(startIso, durationMin, slots) {
  const start = new Date(startIso).getTime();
  const end = start + durationMin * 60_000;
  return slots.some((s) => start >= new Date(s.startAt).getTime() && end <= new Date(s.endAt).getTime());
}

const whole = (text) => (/^\d+$/.test(String(text).trim()) ? Number(text) : Number.NaN);
const textOrNull = (t) => (t.trim() ? t.trim() : null);

export const EMPTY_BOOKING = Object.freeze({
  procedureServiceId: "",
  procedureText: "",
  side: "",
  surgeonStaffId: "",
  assistantText: "",
  anaesthetistStaffId: "",
  plannedAnaesthesia: "",
  theatreId: "",
  date: "",
  time: "",
  duration: "60",
  implants: [],
  implantsNote: "",
  notes: "",
});

/** The Book OT form as the request. NaN or "" marks what is not filled in (the schema refuses it). */
export function bookingBody(f) {
  return {
    procedureServiceId: f.procedureServiceId,
    procedureText: f.procedureText.trim(),
    side: f.side,
    surgeonStaffId: f.surgeonStaffId,
    assistantText: textOrNull(f.assistantText),
    anaesthetistStaffId: f.anaesthetistStaffId || null,
    plannedAnaesthesia: f.plannedAnaesthesia || null,
    theatreId: f.theatreId,
    startAt: slotInstant(f.date, f.time),
    durationMin: whole(f.duration),
    implantsNeeded: f.implants.map((i) => ({ itemId: i.itemId, quantity: whole(i.quantity) })),
    implantsNote: textOrNull(f.implantsNote),
    notes: textOrNull(f.notes),
  };
}

export const EMPTY_PAC = Object.freeze({
  asaClass: "",
  emergency: false,
  mallampati: "",
  airwayNotes: "",
  history: "",
  investigations: "",
  fitness: "",
  conditions: "",
  fastingAdvice: "",
  plannedAnaesthesia: "",
});

/** The pre-anaesthetic check form as the request. */
export function pacBody(f) {
  return {
    asaClass: f.asaClass,
    emergency: f.emergency,
    mallampati: f.mallampati === "" ? Number.NaN : Number(f.mallampati),
    airwayNotes: textOrNull(f.airwayNotes),
    history: f.history.trim(),
    investigations: textOrNull(f.investigations),
    fitness: f.fitness,
    conditions: textOrNull(f.conditions),
    fastingAdvice: textOrNull(f.fastingAdvice),
    plannedAnaesthesia: f.plannedAnaesthesia,
  };
}

export const EMPTY_CONSENT = () => ({ formNo: "", signerKind: "PATIENT", name: "", relationship: "", phone: "", language: "ENGLISH", signedAt: hospitalLocalNow(), anaesthesiaIncluded: true });

/** The procedure consent form as the request. */
export function consentBody(f) {
  const signer = f.signerKind === "PATIENT" ? { kind: "PATIENT" } : { kind: "RELATIVE", name: f.name.trim(), relationship: f.relationship.trim(), phone: f.phone.trim() };
  return { formNo: f.formNo.trim(), signer, language: f.language, signedAt: localToInstant(f.signedAt), anaesthesiaIncluded: f.anaesthesiaIncluded };
}

/** The reschedule form as the request. */
export function rescheduleBody(f, version) {
  return { version, theatreId: f.theatreId, startAt: slotInstant(f.date, f.time), durationMin: whole(f.duration), reason: f.reason.trim() };
}

/** The first whole minute at or after an instant, as "HH:MM": a free slot's start offered as a start time. */
export const hhmmCeil = (iso) => {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? "" : hhmm(new Date(Math.ceil(t / 60_000) * 60_000).toISOString());
};
