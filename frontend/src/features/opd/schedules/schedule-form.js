// The schedule forms, without rendering: the checks before sending (the shared
// contract, as the server checks it) and the server's field errors mapped onto
// the forms. Pure.
import { addSessionRequest, addUnavailableRequest, endSessionRequest, impactRequest } from "@his/shared/contracts/appointments";

const FIELD = Object.freeze({
  doctorStaffId: "doctorStaffId",
  departmentId: "departmentId",
  weekday: "weekday",
  start: "start",
  end: "end",
  slotMinutes: "slotMinutes",
  perSlot: "perSlot",
  validFrom: "validFrom",
  date: "date",
  from: "from",
  to: "to",
  reason: "reason",
  lastDate: "lastDate",
  sessionId: "lastDate",
  version: "lastDate",
});

/** A 422's errors ([{ field, message }]) as { form field: message }. */
export function serverFormErrors(errors = []) {
  const out = {};
  for (const e of errors) {
    const field = FIELD[e?.field];
    if (field && out[field] === undefined) out[field] = e.message;
  }
  return out;
}

const issuesOf = (parsed) => serverFormErrors(parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));

const wholeNumber = (raw) => (/^\d{1,3}$/.test(String(raw).trim()) ? Number(raw) : String(raw));

export const EMPTY_SESSION = Object.freeze({ departmentId: "", doctorStaffId: "", weekday: "", start: "09:00", end: "13:00", slotMinutes: "15", perSlot: "1", validFrom: "" });

/** The Add a session form checked: { body } or { errors }. */
export function checkSession(v) {
  const parsed = addSessionRequest.safeParse({
    doctorStaffId: v.doctorStaffId,
    departmentId: v.departmentId,
    weekday: v.weekday === "" ? "" : Number(v.weekday),
    start: v.start,
    end: v.end,
    slotMinutes: wholeNumber(v.slotMinutes),
    perSlot: wholeNumber(v.perSlot),
    validFrom: v.validFrom,
  });
  return parsed.success ? { body: parsed.data } : { errors: issuesOf(parsed) };
}

export const EMPTY_UNAVAILABLE = Object.freeze({ departmentId: "", doctorStaffId: "", date: "", wholeDay: true, from: "", to: "", reason: "" });

/** The unavailability form checked: { body } or { errors }. A whole day sends no times. */
export function checkUnavailable(v) {
  const raw = { doctorStaffId: v.doctorStaffId, date: v.date, reason: v.reason };
  if (!v.wholeDay) {
    raw.from = v.from;
    raw.to = v.to;
  }
  const parsed = addUnavailableRequest.safeParse(raw);
  return parsed.success ? { body: parsed.data } : { errors: issuesOf(parsed) };
}

/** The dry-run body for an unavailability already checked. */
export function impactOfUnavailable(body) {
  const raw = { kind: "UNAVAILABLE", doctorStaffId: body.doctorStaffId, date: body.date };
  if (body.from) {
    raw.from = body.from;
    raw.to = body.to;
  }
  return impactRequest.parse(raw);
}

/** The End session form checked: { body: { lastDate, version }, impact } or { errors }. */
export function checkEnd({ lastDate, version, sessionId }) {
  const parsed = endSessionRequest.safeParse({ lastDate, version });
  if (!parsed.success) return { errors: issuesOf(parsed) };
  const dry = impactRequest.safeParse({ kind: "END_SESSION", sessionId, lastDate });
  if (!dry.success) return { errors: issuesOf(dry) };
  return { body: parsed.data, impact: dry.data };
}
