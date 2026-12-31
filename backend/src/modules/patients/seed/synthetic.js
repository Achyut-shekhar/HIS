// Synthetic people, for tests, the duplicate-scorer fixtures and (later) the
// demo seed. Never real patients: common Indian given names and surnames from
// the lists below, combined at random, or random letter strings. Synthetic
// mobiles start with 6 in tests and 9 in the demo seed; nothing ever texts them.
//
// Two sources of randomness:
// - cryptoRandom (the default): test patients that never resemble each other,
//   so tests cannot become each other's duplicate candidates;
// - mulberry32(seed): a repeatable sequence, for fixtures that must be the
//   same on every run (the labelled pairs that measure the scorer).
import { randomInt } from "node:crypto";
import { addDays, isDateOnly } from "@his/shared/dates";

/** A repeatable PRNG: mulberry32(seed)() gives the same floats in [0, 1) for the same seed. */
export function mulberry32(seed) {
  if (!Number.isSafeInteger(seed)) throw new TypeError("mulberry32 needs a whole-number seed");
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SCALE = 2 ** 47; // randomInt needs a range below 2^48
/** Floats in [0, 1) from node:crypto. */
export const cryptoRandom = () => randomInt(SCALE) / SCALE;

/** A whole number in [0, n) from a [0, 1) source. */
export function pickInt(random, n) {
  if (!Number.isSafeInteger(n) || n < 1) throw new TypeError("pickInt needs n >= 1");
  const r = random();
  if (typeof r !== "number" || !(r >= 0 && r < 1)) throw new RangeError("the random source must return a number in [0, 1)");
  return Math.floor(r * n);
}

export const pick = (random, list) => list[pickInt(random, list.length)];

// ---- Name lists (given names by sex, middle names, surnames).
export const FEMALE_NAMES = Object.freeze([
  "Sunita", "Anita", "Kavita", "Kavya", "Sita", "Gita", "Pooja", "Priya", "Neha", "Rekha", "Asha", "Usha",
  "Meena", "Seema", "Lakshmi", "Radha", "Geeta", "Savitri", "Shanti", "Kamla", "Pushpa", "Phoolwati",
  "Saroj", "Nirmala", "Sarita", "Anjali", "Divya", "Shalini", "Swati", "Rani", "Manju", "Renu", "Shabnam",
  "Farzana", "Nasreen", "Ayesha", "Fatima", "Harpreet", "Gurpreet", "Bhavna", "Jyoti", "Komal", "Mamta",
  "Nisha", "Poonam", "Preeti", "Rashmi", "Sapna", "Suman", "Vandana",
]);
export const MALE_NAMES = Object.freeze([
  "Ramesh", "Rajesh", "Suresh", "Mahesh", "Dinesh", "Anil", "Sunil", "Vijay", "Ajay", "Sanjay", "Deepak",
  "Rakesh", "Mukesh", "Rohit", "Mohit", "Amit", "Sumit", "Gaurav", "Vikas", "Manoj", "Pankaj", "Arun",
  "Varun", "Ravi", "Srinivas", "Vishwanath", "Zakir", "Irfan", "Rafi", "Imran", "Salim", "Harish",
  "Girish", "Naveen", "Praveen", "Chetan", "Ketan", "Ashok", "Alok", "Prakash", "Gopal", "Mohan",
  "Sohan", "Bhupendra", "Devendra", "Jitendra", "Narendra", "Lokesh", "Yogesh", "Umesh",
]);
export const MIDDLE_NAMES = Object.freeze({ MALE: Object.freeze(["Kumar", "Prasad", "Lal", "Chand", "Singh"]), FEMALE: Object.freeze(["Devi", "Kumari", "Rani"]) });
export const SURNAMES = Object.freeze([
  "Sharma", "Verma", "Gupta", "Singh", "Yadav", "Chauhan", "Rawat", "Negi", "Bisht", "Joshi", "Pandey",
  "Mishra", "Tiwari", "Shukla", "Srivastava", "Choudhary", "Bhatt", "Agarwal", "Jain", "Patel", "Shah",
  "Reddy", "Rao", "Naidu", "Iyer", "Nair", "Menon", "Pillai", "Das", "Ghosh", "Banerjee", "Mukherjee",
  "Khan", "Ansari", "Qureshi", "Hussain", "Siddiqui", "Thakur", "Rana", "Kaur", "Saxena", "Kapoor",
  "Malhotra", "Bhandari", "Dhyani", "Nautiyal", "Semwal", "Uniyal", "Kandpal", "Pant",
]);

/**
 * Spellings of one name that his_name_key folds together (§4.1). The first of
 * each group appears in the lists above or is a common spelling; the others
 * are what another clerk might type.
 */
export const FOLD_GROUPS = Object.freeze(
  [
    ["Lakshmi", "Laxmi"],
    ["Srinivas", "Sreenivasa", "Shreenivasa"],
    ["Gupta", "Guptha"],
    ["Mohammed", "Muhammad", "Mohd"],
    ["Phoolwati", "Fulwati"],
    ["Pooja", "Puja"],
    ["Deepak", "Dipak"],
    ["Vijay", "Vijai"],
    ["Sita", "Seetha"],
    ["Vishwanath", "Viswanath"],
    ["Zakir", "Jakir"],
    ["Hussain", "Husain"],
    ["Choudhary", "Chaudhari"],
    ["Gaurav", "Gourav"],
    ["Sharma", "Sarma"],
    ["Srivastava", "Shrivastava"],
    ["Bhatt", "Bhat"],
    ["Kavita", "Kavitha"],
  ].map((g) => Object.freeze(g)),
);

/** Different people whose names differ by a letter or two (§4.6 near names). */
export const NEAR_NAMES = Object.freeze(
  [
    ["Anil", "Sunil", "MALE"],
    ["Ramesh", "Rajesh", "MALE"],
    ["Sita", "Gita", "FEMALE"],
    ["Kavita", "Kavya", "FEMALE"],
    ["Mahesh", "Suresh", "MALE"],
    ["Rakesh", "Mukesh", "MALE"],
  ].map((g) => Object.freeze(g)),
);

/** Rhyming names twins are often given. */
export const TWIN_NAMES = Object.freeze(
  [
    ["Rohit", "Mohit", "MALE"],
    ["Amit", "Sumit", "MALE"],
    ["Lav", "Kush", "MALE"],
    ["Ram", "Shyam", "MALE"],
    ["Sita", "Gita", "FEMALE"],
    ["Anjali", "Pranjali", "FEMALE"],
    ["Riya", "Siya", "FEMALE"],
  ].map((g) => Object.freeze(g)),
);

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

/** A random word of 6-9 letters, capitalised: no real name, no fold-group spelling. */
export function randomToken(random = cryptoRandom) {
  const n = 6 + pickInt(random, 4);
  let s = "";
  while (s.length < n) s += LETTERS[pickInt(random, 26)];
  return s[0].toUpperCase() + s.slice(1);
}

/** Three random tokens: a name nobody else in the test database has. */
export const randomName = (random = cryptoRandom) => `${randomToken(random)} ${randomToken(random)} ${randomToken(random)}`;

/** A synthetic 10-digit mobile starting with `first` (6 in tests, 9 in the demo seed). */
export function syntheticMobile(random = cryptoRandom, first = "6") {
  if (!/^[6-9]$/.test(first)) throw new TypeError("a mobile starts with 6, 7, 8 or 9");
  let s = first;
  while (s.length < 10) s += String(pickInt(random, 10));
  return s;
}

/** A random date in [from, to] (YYYY-MM-DD, inclusive). */
export function randomDate(random, from, to) {
  if (!isDateOnly(from) || !isDateOnly(to) || from > to) throw new TypeError("randomDate needs from <= to, as YYYY-MM-DD");
  const span = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  return addDays(from, pickInt(random, span + 1));
}

/**
 * A registration request's `patient` (patientFields as the API receives it):
 * three random 6-9 letter words, an adult's date of birth, a random 6xxxxxxxxx
 * mobile, and nothing else. `overrides` replace fields as given.
 */
export function syntheticPatient(overrides = {}, { random = cryptoRandom } = {}) {
  return {
    fullName: randomName(random),
    sex: pickInt(random, 2) === 0 ? "FEMALE" : "MALE",
    birth: { kind: "DATE", date: randomDate(random, "1950-01-01", "2000-12-31") },
    mobile: syntheticMobile(random),
    noMobile: false,
    relative: null,
    addressLine: null,
    cityOrVillage: null,
    pinCode: null,
    legacyMrn: null,
    ...overrides,
  };
}
