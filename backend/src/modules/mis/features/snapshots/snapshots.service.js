// Freezing a day's numbers and recounting the days before it (slice 36, E5). Counting is "as of" from timestamped records, so counting the same date again gives the same answer unless a record was
// entered or changed later: that is a restatement. The frozen value never changes. A repeat of the same run changes nothing.
import { MEASURE_CODES, isNewRestatement, recountDates } from "@his/shared/mis-rules";
import { hospitalDate } from "@his/shared/dates";
import * as repo from "./snapshots.repo.js";

/** A measure's count as a whole number or null: a definition may answer null (its source is not ready), a number or a bigint. Anything else is a bug in the definition. */
async function countOf(def, db, date) {
  const v = await def.count(db, { date });
  if (v === null || v === undefined) return null;
  const n = typeof v === "bigint" ? Number(v) : v;
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(`measure ${def.code} counted ${String(v)}: a count is a whole number from 0 or null`);
  return n;
}

/**
 * Freezes the measures of `date` that have no frozen value yet. `db` reads (the client); `runTx(fn)` writes in a short system transaction. A measure with no definition is skipped and logged as
 * "not registered" (nothing is frozen for it). Returns { frozen: how many values were written, notRegistered }.
 */
export async function freezeDate({ db, runTx, registry, date, now, logger }) {
  const have = new Set((await repo.frozenBetween(db, date, date)).map((r) => r.code));
  const counted = [];
  let notRegistered = 0;
  for (const code of MEASURE_CODES) {
    if (have.has(code)) continue;
    const def = registry.get(code);
    if (!def) {
      notRegistered += 1;
      logger?.warn({ measure: code }, "daily measure not registered: not frozen");
      continue;
    }
    counted.push({ code, value: await countOf(def, db, date) });
  }
  if (counted.length === 0) return { frozen: 0, notRegistered };
  const frozen = await runTx(async (tx) => {
    let n = 0;
    for (const c of counted) if (await repo.insertFrozen(tx, { date, code: c.code, value: c.value, at: now })) n += 1;
    return n;
  });
  return { frozen, notRegistered };
}

/**
 * Counts again the RECOUNT_DAYS dates before `key` that have frozen values and writes a restatement for each measure whose new value differs from the frozen one and from the latest restatement of that
 * date and measure (a difference is reported once, and again only if it changes). A null frozen value later found to be a number is one too. A value that goes back to the frozen one is not reported.
 * Returns { examined, restated }.
 */
export async function recountBefore({ db, runTx, registry, key, now, logger }) {
  const dates = recountDates(key);
  const frozen = await repo.frozenBetween(db, dates[0], dates[dates.length - 1]);
  const latest = await repo.latestRestatements(db, dates);
  const foundOn = hospitalDate(now);
  const found = [];
  let examined = 0;
  for (const f of frozen) {
    const def = registry.get(f.code);
    if (!def) continue; // not registered: nothing to count again with
    examined += 1;
    const value = await countOf(def, db, f.date);
    const known = latest.has(`${f.date}|${f.code}`) ? latest.get(`${f.date}|${f.code}`) : undefined;
    if (isNewRestatement(f.value, value, known)) found.push({ date: f.date, code: f.code, frozenValue: f.value, newValue: value, foundOn });
  }
  if (found.length === 0) return { examined, restated: 0 };
  const restated = await runTx(async (tx) => {
    let n = 0;
    for (const r of found) if (await repo.insertRestatement(tx, r)) n += 1;
    return n;
  });
  logger?.info({ restated }, "daily numbers restated");
  return { examined, restated };
}

/** The frozen values from `from` to `to` (both days inclusive), for the digest's average. */
export const frozenBetween = (db, from, to) => repo.frozenBetween(db, from, to);

/** The restatements found on days after `from` up to `to`, for the digest. */
export const restatementsFoundBetween = (db, from, to) => repo.restatementsFoundBetween(db, from, to);
