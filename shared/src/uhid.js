// UHID: the patient's hospital number. 10 random digits and 1 Verhoeff check
// digit, shown as "4821 9937 010". Random, so numbers reveal nothing about
// patient volumes or order; digits only, so they can be read over the phone.
// The check digit (verhoeff.js) catches every single-digit typo and every swap
// of two neighbouring digits, so a mistyped UHID is refused before any lookup.
// The first digit is never 0, so the number survives being typed into a
// spreadsheet or a numeric field. The API always carries the 11 bare digits.
// A UHID is a label, never proof of identity.
import { isVerhoeffValid, verhoeffCheckDigit } from "./verhoeff.js";

export const UHID_BODY_LENGTH = 10;
export const UHID_LENGTH = UHID_BODY_LENGTH + 1;

const UHID_SHAPE = /^[1-9]\d{10}$/; // ASCII digits only

/** "4821 9937 010" or "4821-9937-010" -> "48219937010": removes whitespace and hyphens. Non-strings give null. */
export function normaliseUhid(input) {
  return typeof input === "string" ? input.replace(/[\s-]/g, "") : null;
}

/** True for 11 bare digits, the first 1-9, with a correct check digit. Does not normalise. */
export function isValidUhid(uhid) {
  return typeof uhid === "string" && UHID_SHAPE.test(uhid) && isVerhoeffValid(uhid);
}

/** Normalises, then validates: the bare 11 digits, or null when it is not a valid UHID. */
export function parseUhid(input) {
  const compact = normaliseUhid(input);
  return isValidUhid(compact) ? compact : null;
}

/**
 * "48219937010" -> "4821 9937 010" (for screens and printed labels). Anything
 * that is not 11 digits after normalising is returned as given (as a string),
 * so a screen never fails on an unexpected value.
 */
export function formatUhid(uhid) {
  const compact = normaliseUhid(uhid);
  if (compact === null || !/^\d{11}$/.test(compact)) return uhid === null || uhid === undefined ? "" : String(uhid);
  return `${compact.slice(0, 4)} ${compact.slice(4, 8)} ${compact.slice(8)}`;
}

/**
 * A well-formed random UHID, for tests and fixtures. `randomInt(max)` must
 * return a uniform integer in [0, max). The server never issues UHIDs with
 * this: registration uses issueRandomNumber (backend platform/numbering), which
 * draws from node:crypto and redraws while the number is taken.
 */
export function makeUhid(randomInt) {
  let body = String(1 + randomInt(9));
  while (body.length < UHID_BODY_LENGTH) body += String(randomInt(10));
  return body + verhoeffCheckDigit(body);
}
