// Small helpers the lab features share (pure; unit tests in lab-common.test.js).
import { ageText } from "@his/shared/patient-rules";
import { fromScaled, toScaled } from "@his/shared/lab-rules";
import { problems } from "#platform/http/problem.js";

export const iso = (d) => (d ? d.toISOString() : null);
export const day = (d) => (d ? d.toISOString().slice(0, 10) : null);

/** A numeric column read as text ("13.0000") as a decimal string without trailing zeros ("13"); null stays null. */
export const decimal = (text) => (text === null || text === undefined ? null : fromScaled(toScaled(String(text))));

/** { staffId, fullName } for a person the lab screens name, or null when there is no one. */
export const person = (staffId, fullName) => (fullName === null || fullName === undefined ? null : { staffId: staffId ?? null, fullName });

/** The patient as the lab screens show them: { id, uhid, fullName, sex, ageText, ageEstimated }. */
export const patientBrief = (r, today) => ({
  id: r.patientId,
  uhid: r.uhid,
  fullName: r.patientName,
  sex: r.sex,
  ageText: ageText(r.birthDate, today, { estimated: r.birthDateEstimated === true }),
  ageEstimated: r.birthDateEstimated === true,
});

/** A range as the screens print it: { low, high, text } with decimal strings, or null when there is none. */
export function rangeView(range) {
  if (!range) return null;
  const low = decimal(range.low ?? null);
  const high = decimal(range.high ?? null);
  const text = low !== null && high !== null ? `${low} to ${high}` : low !== null ? `at least ${low}` : high !== null ? `up to ${high}` : "";
  return { low, high, text };
}

/** Page size of the lab lists. */
export const LAB_PAGE = 50;

/** A list cursor is the number of rows already shown ("o50"): a list is short and live, so a plain offset will do. */
export const encodeOffset = (n) => `o${n}`;
export function decodeOffset(cursor) {
  if (cursor === undefined || cursor === null) return 0;
  const m = /^o(\d{1,6})$/.exec(cursor);
  if (!m) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  return Number(m[1]);
}

/** { rows, nextCursor } from LAB_PAGE + 1 fetched rows starting at `offset`. */
export function pageOf(rows, offset) {
  const more = rows.length > LAB_PAGE;
  return { rows: more ? rows.slice(0, LAB_PAGE) : rows, nextCursor: more ? encodeOffset(offset + LAB_PAGE) : null };
}

/** Whether `req.auth` holds one of these permissions hospital-wide. */
export const holdsAny = (auth, ...codes) => codes.some((code) => auth?.permissions?.get(code)?.all === true);
