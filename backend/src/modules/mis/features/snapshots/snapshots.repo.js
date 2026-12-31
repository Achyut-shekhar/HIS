// The SQL of the frozen daily numbers and the restatements (slice 36, E5). Frozen values are inserted once and never change (HIS44 if anything tries); a restatement is inserted once per (date, measure, day found).
// Values are BIGINT (money in paise): read back as Numbers (safe: a count or an amount of paise stays far below 2^53).

const num = (v) => (v === null || v === undefined ? null : Number(v));

/** The frozen values of the dates from..to: [{ date, code, value }]. */
export async function frozenBetween(db, from, to) {
  const rows = await db.$queryRaw`
    SELECT to_char(date, 'YYYY-MM-DD') AS date, measure_code AS code, value FROM mis_daily_value WHERE date BETWEEN ${from}::date AND ${to}::date ORDER BY date, measure_code`;
  return rows.map((r) => ({ date: r.date, code: r.code, value: num(r.value) }));
}

/** Freezes one value; false when the date and measure already have one (a repeat changes nothing). */
export async function insertFrozen(tx, { date, code, value, at }) {
  const n = await tx.$executeRaw`
    INSERT INTO mis_daily_value (date, measure_code, value, frozen_at) VALUES (${date}::date, ${code}, ${value}::bigint, ${at}::timestamptz) ON CONFLICT (date, measure_code) DO NOTHING`;
  return n === 1;
}

/** The latest restatement of each (date, measure) among the dates: Map "date|code" -> new value (null is a value). */
export async function latestRestatements(db, dates) {
  if (dates.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT DISTINCT ON (date, measure_code) to_char(date, 'YYYY-MM-DD') AS date, measure_code AS code, new_value AS "newValue"
      FROM mis_restatement WHERE date = ANY(${dates}::date[]) ORDER BY date, measure_code, found_on DESC, created_at DESC, id`;
  return new Map(rows.map((r) => [`${r.date}|${r.code}`, num(r.newValue)]));
}

/** Writes a restatement; false when the same one was written today already. */
export async function insertRestatement(tx, { date, code, frozenValue, newValue, foundOn }) {
  const n = await tx.$executeRaw`
    INSERT INTO mis_restatement (date, measure_code, frozen_value, new_value, found_on)
    VALUES (${date}::date, ${code}, ${frozenValue}::bigint, ${newValue}::bigint, ${foundOn}::date) ON CONFLICT (date, measure_code, found_on) DO NOTHING`;
  return n === 1;
}

const RESTATEMENT = `to_char(date, 'YYYY-MM-DD') AS date, measure_code AS code, frozen_value AS "frozenValue", new_value AS "newValue", to_char(found_on, 'YYYY-MM-DD') AS "foundOn"`;
const toRestatement = (r) => ({ date: r.date, code: r.code, frozenValue: num(r.frozenValue), newValue: num(r.newValue), foundOn: r.foundOn });

/** Restatements of the dates from..to (any day found), oldest date first. */
export async function restatementsOfDates(db, from, to) {
  const rows = await db.$queryRawUnsafe(`SELECT ${RESTATEMENT} FROM mis_restatement WHERE date BETWEEN $1::date AND $2::date ORDER BY date, measure_code, found_on`, from, to);
  return rows.map(toRestatement);
}

/** Restatements found after `after` and up to `upTo` (both hospital dates), oldest date first: what a digest reports since the previous one. */
export async function restatementsFoundBetween(db, after, upTo) {
  const rows = await db.$queryRawUnsafe(`SELECT ${RESTATEMENT} FROM mis_restatement WHERE found_on > $1::date AND found_on <= $2::date ORDER BY date, measure_code, found_on`, after, upTo);
  return rows.map(toRestatement);
}

/** The date a mis job's catch-up starts from: the day rule version 1 was first written (the platform seed), or null when it has not been. */
export async function firstDate(db) {
  const [row] = await db.$queryRaw`SELECT to_char(public.hospital_date(min(created_at)), 'YYYY-MM-DD') AS d FROM mis_red_flag_rule_version`;
  return row?.d ?? null;
}
