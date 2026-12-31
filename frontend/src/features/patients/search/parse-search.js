// The single search box: "UHID, mobile, #old number, or name + age (+ sex)".
// parseSearchInput reads what was typed as one POST /patients/search request,
// or as a message that sends nothing. Pure: `today` is the hospital date.
//
// | Typed                                        | Read as                                          |
// | #...                                         | old hospital number                              |
// | 11 digits starting 1-9                       | UHID, check digit verified here first            |
// | 10 digits starting 6-9; or 0, +91, 91, 0091  | mobile                                           |
// |   and 10 such digits                         |                                                  |
// | 10 digits starting 1-5                       | "A UHID has 11 digits"                           |
// | 12 other digits                              | "Aadhaar is not used to find patients"           |
// | anything else                                | name words, then an age or date, then m/f/o      |
//
// Spaces and hyphens inside numbers are ignored ("4821 9937 010").
// Every result also carries `draft`: what Alt+N takes to a new registration.
import { formatUhid, isValidUhid } from "@his/shared/uhid";
import { parseAgeOrDob } from "../registration/age-or-dob.js";
import { formatMobile, SEPARATOR, SEX_LABEL } from "../format.js";

export const SEARCH_PLACEHOLDER = "UHID, mobile, #old number, or name + age (+ sex)";
export const ADD_AGE_MESSAGE = "Add the age, e.g. laxmi devi 40";
export const BAD_CHECK_DIGIT_MESSAGE = "One digit is wrong; check the card";

const SEX_TOKENS = Object.freeze({ m: "MALE", male: "MALE", f: "FEMALE", female: "FEMALE", o: "OTHER", other: "OTHER" });
const NUMBERISH = /^\+?[\d\s-]+$/;
const AGE_PART = /^\d+[ymd]$/;

const NO_DRAFT = Object.freeze({});
const empty = Object.freeze({ kind: "empty", draft: NO_DRAFT });
const refuse = (message, draft = NO_DRAFT) => Object.freeze({ kind: "error", message, draft });
const search = (request, reading, draft = NO_DRAFT) => Object.freeze({ kind: "search", request: Object.freeze(request), reading, draft });

function mobile(tenDigits) {
  return search({ by: "mobile", mobile: tenDigits }, `Mobile ${formatMobile(tenDigits)}`, { mobile: tenDigits });
}

const isMobileBody = (s) => /^[6-9]\d{9}$/.test(s);

function parseNumber(raw) {
  const plus = raw.startsWith("+");
  const digits = raw.replace(/\D/g, "");
  if (plus) {
    if (digits.length === 12 && digits.startsWith("91") && isMobileBody(digits.slice(2))) return mobile(digits.slice(2));
    return refuse("A mobile number is +91 and 10 digits starting with 6, 7, 8 or 9");
  }
  if (digits.length === 11 && /^[1-9]/.test(digits)) {
    if (!isValidUhid(digits)) return refuse(BAD_CHECK_DIGIT_MESSAGE);
    return search({ by: "uhid", uhid: digits }, `UHID ${formatUhid(digits)}`);
  }
  if (digits.length === 10 && isMobileBody(digits)) return mobile(digits);
  if (digits.length === 11 && digits.startsWith("0") && isMobileBody(digits.slice(1))) return mobile(digits.slice(1));
  if (digits.length === 12 && digits.startsWith("91") && isMobileBody(digits.slice(2))) return mobile(digits.slice(2));
  if (digits.length === 14 && digits.startsWith("0091") && isMobileBody(digits.slice(4))) return mobile(digits.slice(4));
  if (digits.length === 10 && /^[1-5]/.test(digits)) return refuse("A UHID has 11 digits");
  if (digits.length === 12) return refuse("Aadhaar is not used to find patients");
  if (digits.length === 11) return refuse("A UHID does not start with 0");
  if (digits.length === 10) return refuse("A mobile number has 10 digits starting with 6, 7, 8 or 9");
  return refuse("Enter 11 digits for a UHID or 10 for a mobile number");
}

function parseLegacyMrn(raw) {
  const value = raw.slice(1).replace(/\s+/g, "");
  if (value === "") return refuse("Type the old hospital number after #");
  return search({ by: "legacyMrn", legacyMrn: value }, `Old hospital number ${value.toUpperCase()}`, { legacyMrn: value });
}

function parseNameAndAge(raw, today) {
  const tokens = raw.split(/\s+/);
  // The age is the first word after the name that starts with a digit.
  const ageAt = tokens.findIndex((t, i) => i > 0 && /^\d/.test(t));
  if (/^\d/.test(tokens[0])) return refuse("Put the name first, then the age, e.g. laxmi devi 40");
  if (ageAt === -1) return refuse(ADD_AGE_MESSAGE, { fullName: raw });

  const name = tokens.slice(0, ageAt).join(" ");
  // "1y 6m" may be typed as two words.
  let ageText = tokens[ageAt];
  let next = ageAt + 1;
  while (next < tokens.length && AGE_PART.test(tokens[next].toLowerCase()) && /[ymd]$/i.test(ageText)) {
    ageText += tokens[next];
    next += 1;
  }
  const birth = parseAgeOrDob(ageText, today);
  const draft = { fullName: name, birthText: ageText };
  if (!birth.ok) return refuse(birth.message, draft);

  let sex;
  if (next < tokens.length) {
    sex = SEX_TOKENS[tokens[next].toLowerCase()];
    if (!sex || next + 1 < tokens.length) return refuse("After the age, type only m, f or o for the sex", draft);
  }
  const request = sex ? { by: "name", name, birth: birth.birth, sex } : { by: "name", name, birth: birth.birth };
  const reading = [`Name "${name}"`, birth.reading, sex ? SEX_LABEL[sex] : "any sex"].join(SEPARATOR);
  return search(request, reading, sex ? { ...draft, sex } : draft);
}

/**
 * { kind: "empty" } | { kind: "error", message, draft } |
 * { kind: "search", request, reading, draft }. A "search" request still goes
 * through the shared contract before it is sent.
 */
export function parseSearchInput(text, today) {
  const raw = String(text ?? "").trim();
  if (raw === "") return empty;
  if (raw.startsWith("#")) return parseLegacyMrn(raw);
  if (NUMBERISH.test(raw)) return parseNumber(raw);
  return parseNameAndAge(raw, today);
}
