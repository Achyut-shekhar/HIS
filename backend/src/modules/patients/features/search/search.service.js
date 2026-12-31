// Finding patients (§5.1): by UHID, old hospital number, mobile, or name with
// an age or date of birth. Every search is a lookup of other people's
// records, so:
// - it costs a lookup point (the route's limiter), and a number search that
//   finds nothing costs numberMissExtra more, which bounds guessing;
// - it writes one record_lookup row in the same transaction as the read: the
//   mode and the ids shown, never what was typed. If the log cannot be
//   written, nothing is returned.
// Everything that can be refused without reading patients (a bad date, a
// name made only of titles, a name that folds to one letter) is refused in
// prepareSearch, before the limiter, so a typo costs no point and writes no log.
import { resolveBirth } from "@his/shared/patient-rules";
import { recordLookup } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { problems } from "#platform/http/problem.js";
import { birthWindow } from "../../internal/birth-window.js";
import { loadSummaries } from "../../internal/patient-view.js";
import * as repo from "./search.repo.js";

/** The name search's birth window: 2 years either side, or 10% of the age if wider. */
export const NAME_SEARCH_BIRTH_WINDOW = Object.freeze({ minYears: 2, pct: 0.1 });

/** The lookup log's mode for each kind of search. */
export const SEARCH_LOG_MODE = Object.freeze({ uhid: "uhid", legacyMrn: "legacy_mrn", mobile: "mobile", name: "name" });

/** Searches by a number: a miss costs extra points (guessing numbers is what the limit is for). */
export const NUMBER_SEARCHES = Object.freeze(["uhid", "legacyMrn", "mobile"]);

const refuse = (field, message) => problems.validation([{ field, message }]);

/** The shortest word of a folded name key that a name search may rest on. */
export const MIN_KEY_WORD_LENGTH = 2;

/**
 * True when the folded name key (his_name_key's output: words joined by one
 * space) has a word of at least MIN_KEY_WORD_LENGTH letters. The contract's
 * "one 2-letter word" rule sees only the typed text, and the fold can shorten
 * a word to one letter ("aa", "Mr aa", "bh", "sh", "ee", "Ma" all do). A
 * one-letter key word-matches a large share of all names, so such a search
 * would list strangers by age alone.
 */
export function keyHasFullWord(key) {
  return key.split(" ").some((word) => word.length >= MIN_KEY_WORD_LENGTH);
}

/**
 * Turns a parsed patientSearchRequest into a search plan, or throws 422
 * validation_failed. For a name search it resolves the birth window around
 * the given age or date, and asks the database for the name key (pure: it
 * reads no patient). `db` is the client: no transaction is needed.
 */
export async function prepareSearch(db, query, today) {
  switch (query.by) {
    case "uhid":
      return Object.freeze({ by: "uhid", uhid: query.uhid });
    case "legacyMrn":
      return Object.freeze({ by: "legacyMrn", legacyMrn: query.legacyMrn });
    case "mobile":
      return Object.freeze({ by: "mobile", mobile: query.mobile });
    case "name": {
      const { birthDate } = resolveBirth(query.birth, today);
      if (birthDate > today) throw refuse("birth.date", "Date of birth cannot be in the future");
      const key = await repo.nameKey(db, query.name);
      if (key === "") throw refuse("name", "Enter a name, not only titles such as Mr or Smt");
      if (!keyHasFullWord(key)) throw refuse("name", "Enter more of the name: this is too short to search by");
      const { lo, hi } = birthWindow(birthDate, today, NAME_SEARCH_BIRTH_WINDOW);
      return Object.freeze({ by: "name", key, lo, hi, sex: query.sex ?? null });
    }
    default:
      throw new TypeError("prepareSearch needs a parsed patientSearchRequest"); // the contract allows no other: a bug
  }
}

function find(tx, plan) {
  switch (plan.by) {
    case "uhid":
      return repo.byUhid(tx, plan.uhid);
    case "legacyMrn":
      return repo.byLegacyMrn(tx, plan.legacyMrn);
    case "mobile":
      return repo.byMobile(tx, plan.mobile);
    case "name":
      return repo.byName(tx, plan);
    default:
      throw new TypeError("unknown search plan");
  }
}

/**
 * Runs a plan from prepareSearch: { data: PatientSummary[] (at most
 * SEARCH_LIMIT), truncated }. Logs the lookup in the same transaction; then,
 * for a number search that found nothing, takes the miss's extra points.
 * `ctx` is requestContext(req, res).
 */
export async function searchPatients({ prisma, ctx, plan, lookupLimit }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    const found = await find(tx, plan);
    const shown = found.slice(0, repo.SEARCH_LIMIT);
    const summaries = await loadSummaries(tx, shown.map((h) => h.id));
    // A merged record's UHID finds its survivor: the hit says which number was typed (PM5).
    const typed = new Map(shown.map((h) => [h.id, h.foundByMergedUhid]));
    const data = summaries.map((p) => ({ ...p, foundByMergedUhid: typed.get(p.id) ?? null }));
    await recordLookup(tx, ctx, { subject: "patient", mode: SEARCH_LOG_MODE[plan.by], ids: data.map((p) => p.id) });
    return { data, truncated: found.length > repo.SEARCH_LIMIT };
  });
  // After the commit: the miss is logged even if the counters cannot be reached
  // (then this throws, and the user sees an error instead of the empty list).
  if (out.data.length === 0 && NUMBER_SEARCHES.includes(plan.by)) await lookupLimit.penalise(ctx);
  return out;
}
