// Demo patients for his_dev: 200 synthetic people, so search, the duplicate
// review and the patient page have something to show. Only the demo seed
// (scripts/seed-demo.js) calls this, after assertDemoDatabase.
//
// What is planted:
// - 20 near-duplicate pairs: one person registered twice, written two ways,
//   in 5 kinds (below). A clerk who registers a third copy, or searches for
//   one, sees both. 16 pairs score LIKELY against each other and 4 POSSIBLE.
// - 10 families sharing one phone: father, mother (W/o the father) and 0-2
//   children (S/o or D/o the father), so a mobile search lists the family.
// - the rest are unrelated people: adults and children, some ages typed as
//   an age (estimated), some without a mobile, some with an old hospital number.
//
// How they are written: every patient is parsed with the API's own contract
// (registerPatientRequest), checked with the same rules (prepareRegistration)
// and stored by the registration code (createPatientRecord: a CSPRNG UHID
// with a Verhoeff check digit, then the patient, then its old number), as the
// system user, while holding the registration lock. The duplicate gate is
// deliberately not applied: the pairs are meant to be duplicates.
//
// Synthetic only: names come from the lists in synthetic.js, mobiles are random
// 9xxxxxxxxx numbers (nothing ever texts them outside production), addresses
// are "House n, Ward m" in real towns with their main PIN codes.
import { registerPatientRequest } from "@his/shared/contracts/patients";
import { addDays, ageOn, birthDateFromAge, hospitalDate, isDateOnly } from "@his/shared/dates";
import { lockByName } from "#platform/db/locks.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { BAND } from "../features/duplicate-check/duplicate-check.policy.js";
import { createPatientRecord, prepareRegistration, REGISTER_LOCK, REGISTER_LOCK_TIMEOUT } from "../features/registration/registration.service.js";
import { cryptoRandom, FEMALE_NAMES, FOLD_GROUPS, MALE_NAMES, MIDDLE_NAMES, pick, pickInt, randomDate, SURNAMES, syntheticMobile } from "./synthetic.js";

export const DEMO_PATIENT_COUNT = 200;
export const DEMO_DUPLICATE_PAIRS = 20;
export const DEMO_FAMILIES = 10;
/** The demo seed writes everything in one transaction: all 200 patients, or none. */
export const DEMO_SEED_TIMEOUT_MS = 120_000;

/**
 * The kinds of planted pair, and the band the second record gets against the
 * first (duplicate-check.policy.js; demo-patients.test.js checks each one).
 */
export const DEMO_PAIR_KINDS = Object.freeze({
  spelling_same_mobile: BAND.LIKELY, // a folded spelling (Laxmi/Lakshmi); same mobile; age typed instead of the date
  kumar_kr_same_father: BAND.LIKELY, // "Kumar" written "Kr."; same father; same date of birth; a new mobile
  reordered_same_dob: BAND.LIKELY, // words in another order; same date of birth; a new mobile
  day_month_swapped: BAND.LIKELY, // day and month of the date of birth swapped; same mobile
  spelling_new_mobile: BAND.POSSIBLE, // a folded spelling; age typed; a new mobile; nothing else in common
});
const PAIR_KIND_LIST = Object.freeze(Object.keys(DEMO_PAIR_KINDS));

// Towns of the hospital's region with their main PIN codes (public postal data).
const PLACES = Object.freeze([
  ["Dehradun", "248001"],
  ["Rishikesh", "249201"],
  ["Haridwar", "249401"],
  ["Roorkee", "247667"],
  ["Mussoorie", "248179"],
  ["Vikasnagar", "248198"],
  ["Doiwala", "248140"],
  ["Haldwani", "263139"],
  ["Rudrapur", "263153"],
  ["Kotdwar", "246149"],
]);

// Spellings his_name_key folds together, by the kind of word they replace.
const FOLDS = Object.freeze({
  FEMALE: FOLD_GROUPS.filter((g) => FEMALE_NAMES.includes(g[0])),
  MALE: FOLD_GROUPS.filter((g) => MALE_NAMES.includes(g[0])),
  SURNAME: FOLD_GROUPS.filter((g) => SURNAMES.includes(g[0])),
});

const givenNames = (sex) => (sex === "MALE" ? MALE_NAMES : sex === "FEMALE" ? FEMALE_NAMES : [...MALE_NAMES, ...FEMALE_NAMES]);
const middleNames = (sex) => (sex === "FEMALE" ? MIDDLE_NAMES.FEMALE : MIDDLE_NAMES.MALE);
const join = (words) => words.filter(Boolean).join(" ");
const nameOf = (w, order = ["given", "middle", "surname"]) => join(order.map((k) => w[k]));
/** Given, middle and surname; a middle name equal to the surname ("Singh Singh") is left out. */
const nameWords = (given, middle, surname) => join([given, middle === surname ? null : middle, surname]);
const maleName = (r, surname) => nameWords(pick(r, MALE_NAMES), pickInt(r, 3) === 0 ? pick(r, MIDDLE_NAMES.MALE) : null, surname);
const femaleName = (r, surname) => nameWords(pick(r, FEMALE_NAMES), pickInt(r, 2) === 0 ? pick(r, MIDDLE_NAMES.FEMALE) : null, surname);

/** A birth date for someone aged minYears..maxYears (whole years) on `today`. */
const bornAged = (r, today, minYears, maxYears) =>
  randomDate(r, addDays(birthDateFromAge(today, { years: maxYears + 1 }), 1), birthDateFromAge(today, { years: minYears }));

const asDate = (date) => ({ kind: "DATE", date });
/** The birth as a clerk types an age: years (and months under 5); a date for babies under a month. */
function asAge(date, today) {
  const { years, months } = ageOn(date, today);
  if (years === 0 && months === 0) return asDate(date);
  return { kind: "AGE", years, months: years < 5 ? months : 0, days: 0 };
}

function place(r) {
  const [cityOrVillage, pinCode] = pick(r, PLACES);
  return { addressLine: `House ${1 + pickInt(r, 400)}, Ward ${1 + pickInt(r, 30)}`, cityOrVillage, pinCode };
}

const NO_PLACE = Object.freeze({ addressLine: null, cityOrVillage: null, pinCode: null });

function patient({ fullName, sex, birth, mobile = null, relative = null, relativePhone = null, email = null, where = NO_PLACE, legacyMrn = null }) {
  return { fullName, sex, birth, mobile, noMobile: mobile === null, relative, relativePhone, email, ...where, legacyMrn };
}

function newMobile(r, not) {
  for (;;) {
    const m = syntheticMobile(r, "9");
    if (m !== not) return m;
  }
}

// ---- Near-duplicate pairs: `a` registered first, `b` the same person again.
function plantPair(r, today, kind) {
  const sex = kind === "kumar_kr_same_father" ? "MALE" : pickInt(r, 2) ? "MALE" : "FEMALE";
  const w = { given: pick(r, givenNames(sex)), middle: pickInt(r, 2) ? pick(r, middleNames(sex)) : null, surname: pick(r, SURNAMES) };
  if (w.middle === w.surname) w.middle = null;
  const bw = { ...w };
  const born = bornAged(r, today, 20, 75);
  const mobile = syntheticMobile(r, "9");
  const where = place(r);
  const spelling = kind === "spelling_same_mobile" || kind === "spelling_new_mobile";
  if (spelling) {
    // One word written two ways that his_name_key folds together.
    const folds = pickInt(r, 2) ? FOLDS[sex] : FOLDS.SURNAME;
    const g = pick(r, folds);
    const key = folds === FOLDS.SURNAME ? "surname" : "given";
    w[key] = g[0];
    bw[key] = g[1 + pickInt(r, g.length - 1)];
    if (w.middle === w.surname) w.middle = bw.middle = null;
  }
  const father = { relation: "FATHER", name: maleName(r, w.surname) };

  switch (kind) {
    case "spelling_same_mobile":
    case "spelling_new_mobile": {
      const same = kind === "spelling_same_mobile";
      return [
        patient({ fullName: nameOf(w), sex, birth: asDate(born), mobile, relative: father, where }),
        // The second clerk typed an age and got no relative's name; only the
        // first kind kept the phone (and the town).
        patient({
          fullName: nameOf(bw),
          sex,
          birth: asAge(born, today),
          mobile: same ? mobile : newMobile(r, mobile),
          where: same ? where : NO_PLACE,
        }),
      ];
    }
    case "kumar_kr_same_father":
      w.middle = "Kumar";
      bw.middle = "Kr.";
      return [
        patient({ fullName: nameOf(w), sex, birth: asDate(born), mobile, relative: father, where }),
        patient({ fullName: nameOf(bw), sex, birth: asDate(born), mobile: newMobile(r, mobile), relative: { ...father }, where }),
      ];
    case "reordered_same_dob": {
      // Another order of the same words: never the original one.
      let order = pickInt(r, 2) ? ["surname", "given", "middle"] : ["given", "surname", "middle"];
      if (!w.middle) order = ["surname", "given"];
      return [
        patient({ fullName: nameOf(w), sex, birth: asDate(born), mobile, relative: father, where }),
        patient({ fullName: nameOf(bw, order), sex, birth: asDate(born), mobile: newMobile(r, mobile) }),
      ];
    }
    case "day_month_swapped": {
      // Day and month both 1-12 and different, so both readings are real dates.
      const year = Number(born.slice(0, 4));
      const month = 1 + pickInt(r, 12);
      let day = 1 + pickInt(r, 11);
      if (day >= month) day += 1;
      const two = (n) => String(n).padStart(2, "0");
      return [
        patient({ fullName: nameOf(w), sex, birth: asDate(`${year}-${two(month)}-${two(day)}`), mobile, relative: father, where }),
        patient({ fullName: nameOf(bw), sex, birth: asDate(`${year}-${two(day)}-${two(month)}`), mobile, where }),
      ];
    }
    default:
      throw new Error(`unknown pair kind ${kind}`);
  }
}

// ---- Families sharing one phone: father, mother and `children` children.
function plantFamily(r, today, children) {
  const surname = pick(r, SURNAMES);
  const mobile = syntheticMobile(r, "9");
  const where = place(r);
  const fatherName = maleName(r, surname);
  const fatherBorn = bornAged(r, today, 32, 62);
  const fatherAge = ageOn(fatherBorn, today).years;
  const members = [
    {
      role: "father",
      patient: patient({
        fullName: fatherName,
        sex: "MALE",
        birth: pickInt(r, 3) ? asDate(fatherBorn) : asAge(fatherBorn, today),
        mobile,
        relative: pickInt(r, 2) ? { relation: "FATHER", name: maleName(r, surname) } : null,
        where,
      }),
    },
  ];
  const motherBorn = bornAged(r, today, Math.max(28, fatherAge - 8), Math.max(28, fatherAge - 1));
  members.push({
    role: "mother",
    patient: patient({
      fullName: femaleName(r, surname),
      sex: "FEMALE",
      birth: pickInt(r, 3) ? asDate(motherBorn) : asAge(motherBorn, today),
      mobile,
      relative: { relation: "HUSBAND", name: fatherName },
      where,
    }),
  });
  for (let c = 0; c < children; c++) {
    const sex = pickInt(r, 2) ? "MALE" : "FEMALE";
    const born = bornAged(r, today, 1, 17);
    members.push({
      role: "child",
      patient: patient({
        fullName: sex === "MALE" ? maleName(r, surname) : femaleName(r, surname),
        sex,
        birth: pickInt(r, 2) ? asDate(born) : asAge(born, today),
        mobile,
        relative: { relation: "FATHER", name: fatherName },
        where,
      }),
    });
  }
  return members;
}

// ---- Everyone else: unrelated people.
function plantSingle(r, today, n) {
  const sexRoll = pickInt(r, 100);
  const sex = sexRoll < 2 ? "OTHER" : sexRoll < 51 ? "MALE" : "FEMALE";
  const child = pickInt(r, 100) < 15;
  const born = child ? bornAged(r, today, 0, 17) : bornAged(r, today, 18, 90);
  const age = ageOn(born, today).years;
  const surname = pick(r, SURNAMES);
  const fullName = nameWords(pick(r, givenNames(sex)), pickInt(r, 2) ? pick(r, middleNames(sex)) : null, surname);

  let relative = null;
  if (child) {
    const roll = pickInt(r, 20);
    relative =
      roll < 15
        ? { relation: "FATHER", name: maleName(r, surname) }
        : roll < 19
          ? { relation: "MOTHER", name: femaleName(r, surname) }
          : { relation: "GUARDIAN", name: maleName(r, pick(r, SURNAMES)) };
  } else if (pickInt(r, 10) < 7) {
    if (sex === "FEMALE" && age >= 22 && pickInt(r, 3) > 0) relative = { relation: "HUSBAND", name: maleName(r, surname) };
    else if (sex === "MALE" && age >= 25 && pickInt(r, 5) === 0) relative = { relation: "WIFE", name: femaleName(r, surname) };
    else relative = { relation: "FATHER", name: maleName(r, surname) };
  }

  return patient({
    fullName,
    sex,
    birth: pickInt(r, 3) === 0 ? asAge(born, today) : asDate(born),
    mobile: pickInt(r, 10) === 0 ? null : syntheticMobile(r, "9"),
    relative,
    where: pickInt(r, 7) === 0 ? NO_PLACE : place(r),
    // About 1 in 12 brought an old card; numbered by position, so each is unique.
    legacyMrn: pickInt(r, 12) === 0 ? `OLD/${2010 + pickInt(r, 15)}/${String(n + 1).padStart(5, "0")}` : null,
  });
}

const shuffle = (r, list) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = pickInt(r, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

/** Children in family f (0-based): 0, 1, 2, 0, 1, 2, ... so families have 2 to 4 members. */
export const familyChildren = (f) => f % 3;

/**
 * The demo patients, not yet written: { today, patients: [{ tag, patient }] },
 * where `patient` is a registration request's patient (as the API receives
 * it) and `tag` says what was planted:
 *   { kind: "pair", pair, pairKind, side: "a" | "b" }, { kind: "family", family, role }, { kind: "single" }.
 */
export function planDemoPatients({
  count = DEMO_PATIENT_COUNT,
  pairs = DEMO_DUPLICATE_PAIRS,
  families = DEMO_FAMILIES,
  random = cryptoRandom,
  today = hospitalDate(),
} = {}) {
  for (const [n, what] of [[count, "count"], [pairs, "pairs"], [families, "families"]]) {
    if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(`planDemoPatients: ${what} must be a whole number`);
  }
  if (!isDateOnly(today)) throw new TypeError("planDemoPatients needs today as YYYY-MM-DD");
  let familyMembers = 0;
  for (let f = 0; f < families; f++) familyMembers += 2 + familyChildren(f);
  const singles = count - 2 * pairs - familyMembers;
  if (singles < 0) throw new RangeError(`planDemoPatients: ${pairs} pairs and ${families} families need at least ${count - singles} patients`);

  const planted = [];
  for (let p = 0; p < pairs; p++) {
    const pairKind = PAIR_KIND_LIST[p % PAIR_KIND_LIST.length];
    const [a, b] = plantPair(random, today, pairKind);
    planted.push({ tag: { kind: "pair", pair: p, pairKind, side: "a" }, patient: a });
    planted.push({ tag: { kind: "pair", pair: p, pairKind, side: "b" }, patient: b });
  }
  for (let f = 0; f < families; f++) {
    for (const m of plantFamily(random, today, familyChildren(f))) planted.push({ tag: { kind: "family", family: f, role: m.role }, patient: m.patient });
  }
  for (let n = 0; n < singles; n++) planted.push({ tag: { kind: "single" }, patient: plantSingle(random, today, n) });
  // Registered in a random order, as a real counter would see them.
  return { today, patients: shuffle(random, planted) };
}

/**
 * Parses and checks every planned patient as the API would (contract, then
 * rules) and returns the drafts. Throws on the first that fails, naming the
 * fields only (never the values), before anything is written.
 */
export function demoDrafts(plan) {
  return plan.patients.map(({ patient: p }, i) => {
    const parsed = registerPatientRequest.safeParse({ patient: p });
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((x) => x.path.join(".")))].join(", ");
      throw new Error(`Demo patient ${i + 1} does not pass the registration contract (${fields})`);
    }
    try {
      return prepareRegistration(parsed.data, plan.today).draft;
    } catch (err) {
      const fields = (err.extra?.errors ?? []).map((e) => e.field).join(", ");
      throw new Error(`Demo patient ${i + 1} breaks a registration rule (${fields})`, { cause: err });
    }
  });
}

/**
 * The allergies planted on the first two standalone patients. Which patient that is depends on the random shuffle, and the other demo seeds pick
 * their case patients by the random UHID order, so any of these can land on a patient the seed then orders medicines for. None may therefore match
 * a medicine the seed orders without an allergy reason (demo-seed-allergies.test.js checks it): penicillin matches only amoxicillin, which the
 * seed orders only with a reason, and aspirin (which stands in for the NSAID intolerance: ibuprofen would match the ibuprofen the seed gives
 * N9 and the OPD seed gives its fourth patient) matches nothing in the formulary.
 */
export const SAMPLE_ALLERGIES = Object.freeze([
  Object.freeze({ substance: "Penicillin", reaction: "Urticaria", severity: "SEVERE" }),
  Object.freeze({ substance: "Aspirin", reaction: "Gastric upset", severity: "MODERATE" }),
]);

/**
 * Writes the planned patients inside the caller's withTx transaction (which
 * must hold REGISTER_LOCK). Returns [{ tag, id, uhid }] in plan order.
 */
export async function insertDemoPatients(tx, plan) {
  const drafts = demoDrafts(plan);
  const out = [];
  for (let i = 0; i < drafts.length; i++) {
    const created = await createPatientRecord(tx, drafts[i]);
    out.push({ tag: plan.patients[i].tag, id: created.id, uhid: created.uhid });
  }
  return out;
}

/**
 * Whether demo patients are already there: any patient created by the system
 * user. Only seeds act as the system user; registrations are stamped with the clerk.
 */
export async function demoPatientsPresent(tx) {
  return (await tx.patient.count({ where: { createdById: SYSTEM_USER_ID } })) > 0;
}

/**
 * Inside a withTx transaction: takes the registration lock (so a second seed,
 * or a registration, waits), then writes the plan unless demo patients exist.
 */
export async function seedPlannedPatients(tx, plan) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${REGISTER_LOCK_TIMEOUT}, true)`;
  await lockByName(tx, REGISTER_LOCK);
  if (await demoPatientsPresent(tx)) return Object.freeze({ created: 0, skipped: true });
  const rows = await insertDemoPatients(tx, plan);
  // Seed sample allergies on the first few standalone patients (spec slice 4, section 6).
  const singles = rows.filter((x) => x.tag.kind === "single");
  if (singles.length >= 3) {
    const [first, second] = SAMPLE_ALLERGIES;
    await tx.patientAllergy.create({ data: { patientId: singles[0].id, ...first } });
    await tx.patientAllergyState.create({ data: { patientId: singles[0].id, state: "HAS_ALLERGIES" } });
    await tx.patientAllergy.create({ data: { patientId: singles[1].id, ...second } });
    await tx.patientAllergyState.create({ data: { patientId: singles[1].id, state: "HAS_ALLERGIES" } });
    await tx.patientAllergyState.create({ data: { patientId: singles[2].id, state: "NONE_KNOWN" } });
  }
  const count = (pred) => rows.filter((x) => pred(x.tag)).length;
  return Object.freeze({
    created: rows.length,
    skipped: false,
    duplicatePairs: count((t) => t.kind === "pair" && t.side === "a"),
    families: new Set(rows.filter((x) => x.tag.kind === "family").map((x) => x.tag.family)).size,
    familyMembers: count((t) => t.kind === "family"),
    singles: count((t) => t.kind === "single"),
  });
}

/**
 * Seeds the demo patients in one transaction as the system user: all of them,
 * or none. A re-run adds nothing once any system-created patient exists.
 */
export async function seedDemoPatients(prisma, opts = {}) {
  const plan = planDemoPatients(opts);
  return withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => seedPlannedPatients(tx, plan), { timeoutMs: DEMO_SEED_TIMEOUT_MS });
}
