// Labelled pairs for measuring the duplicate scorer (§4.6a): 150 pairs that
// are the same person written two ways, and 150 pairs of different people
// who look alike (spouses, parent and child, siblings and twins, strangers
// with common names, near names). Built from a seeded PRNG (mulberry32, seed
// 20261213) and the synthetic name lists, so every run measures the same
// pairs. Synthetic only: no pair describes a real patient.
//
// A pair is { label: "SAME" | "DIFFERENT", kind, a, b, changes }:
//   a: the stored patient; b: the new registration;
//   each a person { fullName, sex, birthDate, birthDateEstimated, mobile, relativeName, pinCode };
//   changes: for SAME pairs, how b was written differently (for failure analysis).
import { ageOn, birthDateFromAge } from "@his/shared/dates";
import {
  FEMALE_NAMES,
  MALE_NAMES,
  MIDDLE_NAMES,
  mulberry32,
  NEAR_NAMES,
  pick,
  pickInt,
  randomDate,
  SURNAMES,
  syntheticMobile,
  TWIN_NAMES,
} from "../../../seed/synthetic.js";

export const LABELLED_PAIRS_SEED = 20261213;
/** Ages in the fixture are counted on this day, so the pairs never change. */
export const LABELLED_PAIRS_TODAY = "2026-12-13";

// Fold groups by role, so a variant replaces a word of the same kind.
const GIVEN_FOLDS = Object.freeze({
  FEMALE: [["Lakshmi", "Laxmi"], ["Phoolwati", "Fulwati"], ["Pooja", "Puja"], ["Sita", "Seetha"], ["Kavita", "Kavitha"]],
  MALE: [
    ["Srinivas", "Sreenivasa", "Shreenivasa"],
    ["Mohammed", "Muhammad", "Mohd"],
    ["Deepak", "Dipak"],
    ["Vijay", "Vijai"],
    ["Vishwanath", "Viswanath"],
    ["Zakir", "Jakir"],
    ["Gaurav", "Gourav"],
  ],
});
const SURNAME_FOLDS = [["Gupta", "Guptha"], ["Hussain", "Husain"], ["Choudhary", "Chaudhari"], ["Sharma", "Sarma"], ["Srivastava", "Shrivastava"], ["Bhatt", "Bhat"]];

// Common names, for strangers who share one.
const COMMON = Object.freeze({
  MALE: ["Ramesh", "Suresh", "Rajesh", "Mukesh", "Sanjay", "Vijay"],
  FEMALE: ["Sunita", "Anita", "Pooja", "Priya", "Rekha", "Geeta"],
  SURNAMES: ["Kumar", "Sharma", "Singh", "Verma", "Yadav"],
});

const SAME_COUNT = 150;
const DIFFERENT_KINDS = Object.freeze({ spouses: 30, parent_child: 30, siblings: 20, twins: 10, strangers: 30, near_names: 30 });

const givenNames = (sex) => (sex === "MALE" ? MALE_NAMES : FEMALE_NAMES);
const shuffle = (r, list) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = pickInt(r, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};
const pinCode = (r) => `${1 + pickInt(r, 9)}${String(pickInt(r, 100_000)).padStart(5, "0")}`;
const birthAged = (r, minYears, maxYears) =>
  randomDate(r, birthDateFromAge(LABELLED_PAIRS_TODAY, { years: maxYears + 1 }), birthDateFromAge(LABELLED_PAIRS_TODAY, { years: minYears }));
const yearsOld = (birthDate) => ageOn(birthDate, LABELLED_PAIRS_TODAY).years;
const fullName = (words) => words.filter(Boolean).join(" ");
const maleName = (r) => fullName([pick(r, MALE_NAMES), pickInt(r, 2) ? pick(r, MIDDLE_NAMES.MALE) : null, pick(r, SURNAMES)]);

function person(r, { sex = pickInt(r, 2) ? "MALE" : "FEMALE", minYears = 18, maxYears = 80 } = {}) {
  const words = { given: pick(r, givenNames(sex)), middle: pickInt(r, 2) ? pick(r, MIDDLE_NAMES[sex]) : null, surname: pick(r, SURNAMES) };
  return {
    words,
    sex,
    birthDate: birthAged(r, minYears, maxYears),
    birthDateEstimated: false,
    mobile: syntheticMobile(r, "9"),
    relativeName: maleName(r),
    pinCode: pickInt(r, 10) < 7 ? pinCode(r) : null,
  };
}

const finish = ({ words, order, ...p }) => ({ ...p, fullName: fullName((order ?? ["given", "middle", "surname"]).map((k) => words[k])) });

// ---- SAME: one person, written a second time with 1-3 of these changes.
const SAME_CHANGES = {
  fold_variant(r, a, b) {
    if (pickInt(r, 2)) {
      const g = pick(r, GIVEN_FOLDS[a.sex]);
      a.words.given = g[0];
      b.words.given = g[1 + pickInt(r, g.length - 1)];
    } else {
      const g = pick(r, SURNAME_FOLDS);
      a.words.surname = g[0];
      b.words.surname = g[1 + pickInt(r, g.length - 1)];
    }
  },
  kumar_kr(r, a, b) {
    // "Kr." stands for Kumar (men) or Kumari (women); the fold knows only Kumar.
    a.words.middle = a.sex === "MALE" ? "Kumar" : "Kumari";
    b.words.middle = "Kr.";
  },
  reordered(r, a, b) {
    b.order = shuffle(r, ["given", "middle", "surname"]);
    if (b.order.join() === "given,middle,surname") b.order = ["surname", "given", "middle"];
  },
  dropped_middle(r, a, b) {
    a.words.middle ??= pick(r, MIDDLE_NAMES[a.sex]);
    b.words.middle = null;
  },
  birth(r, a, b) {
    const [, m, d] = a.birthDate.split("-");
    if (pickInt(r, 3) === 0 && Number(d) <= 12 && d !== m) {
      b.birthDate = `${a.birthDate.slice(0, 4)}-${d}-${m}`; // day and month swapped
      b.changes.push("day_month_swap");
    } else {
      const years = Math.max(1, yearsOld(a.birthDate) + pickInt(r, 5) - 2); // an age within 2 years of the truth
      b.birthDate = birthDateFromAge(LABELLED_PAIRS_TODAY, { years });
      b.birthDateEstimated = true;
      b.changes.push("estimated_age");
    }
  },
};

function samePair(r) {
  const a = person(r);
  const b = { ...a, words: { ...a.words }, changes: [] };
  const chosen = shuffle(r, Object.keys(SAME_CHANGES)).slice(0, 1 + pickInt(r, 3));
  for (const c of chosen) {
    SAME_CHANGES[c](r, a, b);
    if (c !== "birth") b.changes.push(c);
  }
  // Every change above sets both sides; a dropped middle name stays dropped.
  if (chosen.includes("dropped_middle")) b.words.middle = null;
  if (pickInt(r, 2)) {
    b.mobile = syntheticMobile(r, "9");
    b.changes.push("new_mobile");
  }
  if (pickInt(r, 2)) {
    if (pickInt(r, 2)) b.relativeName = null;
    else a.relativeName = null;
    b.changes.push("relative_missing");
  }
  if (pickInt(r, 10) === 0) {
    b.words = { ...b.words, given: `${b.words.given[0]}`, middle: b.words.middle ? b.words.middle[0] : null };
    b.changes.push("initials_only");
  }
  const changes = b.changes;
  delete b.changes;
  return { label: "SAME", kind: "same", a: finish(a), b: finish(b), changes };
}

// ---- DIFFERENT: people who look alike.
const DIFFERENT = {
  spouses(r) {
    const husband = person(r, { sex: "MALE", minYears: 25, maxYears: 70 });
    const wife = person(r, { sex: "FEMALE", minYears: 18, maxYears: 70 });
    wife.words.surname = husband.words.surname;
    wife.birthDate = randomDate(r, husband.birthDate, birthDateFromAge(LABELLED_PAIRS_TODAY, { years: Math.max(18, yearsOld(husband.birthDate) - 8) }));
    wife.mobile = husband.mobile;
    wife.pinCode = husband.pinCode;
    wife.relativeName = finish(husband).fullName; // W/o
    return [husband, wife];
  },
  parent_child(r) {
    const parent = person(r, { minYears: 40, maxYears: 75 });
    const child = person(r, { minYears: 1, maxYears: yearsOld(parent.birthDate) - 18 });
    child.words.surname = parent.words.surname;
    child.mobile = parent.mobile;
    child.pinCode = parent.pinCode;
    child.relativeName = finish(parent).fullName; // S/o, D/o
    return [parent, child];
  },
  siblings(r) {
    const first = person(r, { minYears: 5, maxYears: 60 });
    const second = person(r, { minYears: 5, maxYears: 60 });
    second.words.surname = first.words.surname;
    const gap = 1 + pickInt(r, 8);
    second.birthDate = birthDateFromAge(LABELLED_PAIRS_TODAY, { years: Math.max(1, yearsOld(first.birthDate) - gap), days: pickInt(r, 300) });
    if (second.words.given === first.words.given) second.words.given = pick(r, givenNames(second.sex).filter((n) => n !== first.words.given));
    second.mobile = first.mobile;
    second.pinCode = first.pinCode;
    second.relativeName = first.relativeName; // the same father
    return [first, second];
  },
  twins(r) {
    const [x, y, sex] = pick(r, TWIN_NAMES);
    const first = person(r, { sex, minYears: 1, maxYears: 50 });
    const second = { ...first, words: { ...first.words } };
    first.words.given = x;
    second.words.given = y;
    return [first, second];
  },
  strangers(r) {
    const sex = pickInt(r, 2) ? "MALE" : "FEMALE";
    const first = person(r, { sex, minYears: 20, maxYears: 70 });
    const second = person(r, { sex, minYears: 20, maxYears: 70 });
    first.words = { given: pick(r, COMMON[sex]), middle: null, surname: pick(r, COMMON.SURNAMES) };
    second.words = { ...first.words };
    second.birthDate = randomDate(r, birthDateFromAge(first.birthDate, { years: 1 }), first.birthDate);
    if (pickInt(r, 2)) {
      second.birthDateEstimated = true;
      second.birthDate = birthDateFromAge(LABELLED_PAIRS_TODAY, { years: yearsOld(first.birthDate) });
    }
    return [first, second];
  },
  near_names(r) {
    const [x, y, sex] = pick(r, NEAR_NAMES);
    const first = person(r, { sex, minYears: 20, maxYears: 70 });
    const second = person(r, { sex, minYears: 20, maxYears: 70 });
    first.words.given = x;
    second.words.given = y;
    if (pickInt(r, 2)) second.words.surname = first.words.surname;
    second.birthDate = randomDate(r, birthDateFromAge(first.birthDate, { years: 3 }), first.birthDate);
    return [first, second];
  },
};

/** The 300 labelled pairs, the same on every call. */
export function labelledPairs() {
  const r = mulberry32(LABELLED_PAIRS_SEED);
  const pairs = [];
  for (let i = 0; i < SAME_COUNT; i++) pairs.push(samePair(r));
  for (const [kind, count] of Object.entries(DIFFERENT_KINDS)) {
    for (let i = 0; i < count; i++) {
      const [a, b] = DIFFERENT[kind](r);
      pairs.push({ label: "DIFFERENT", kind, a: finish(a), b: finish(b), changes: [] });
    }
  }
  return pairs;
}
