// Gap-free counters (receipt numbers per financial year, OPD tokens per
// doctor per day): the next value of a (series, period), handed out inside
// the caller's transaction:
//   const n = await nextInSeries(tx, { series: "billing.receipt", period: "2627" });
//
// One statement, INSERT ... ON CONFLICT DO UPDATE ... RETURNING, on
// number_series_counter: the first call of a period writes 1, each later one
// adds 1. The row stays locked until the caller's transaction ends, so a
// second caller waits for it; if the caller rolls back, its value was never
// handed out and the next caller gets it. So no value is skipped or given
// twice. A trigger (number_series_counter_guard, HIS13) refuses any other
// change of a counter. The engine stays generic; the database ties two
// series to their records (number_series_counter_used, HIS13, at commit): a
// billing.receipt or opd.token.<staff id> value commits only together with
// the receipt or visit that carries it, and those tables' guards accept only
// the value the counter stands at in the writing transaction.
//
// - Only inside withTx (refused otherwise: outside a transaction the value
//   would be committed at once, and a failure after it would leave a gap).
// - The row lock is held to commit: take the counter last, after every other
//   lock and check of the transaction, so the wait it causes is short. Waits
//   are bounded by the transaction's lock_timeout (55P03 -> 503 try_again).
// - The period is the caller's (a financial year label, a hospital date):
//   the counter does not know about time.

const SERIES = /^[a-z][a-z0-9_.:-]{0,59}$/; // the table's CHECK
const PERIOD = /^[0-9A-Za-z][0-9A-Za-z_-]{0,19}$/;

/** The next value (1, 2, 3, ...) of `series` in `period`, as a number. */
export async function nextInSeries(tx, { series, period } = {}) {
  if (typeof series !== "string" || !SERIES.test(series)) {
    throw new TypeError("nextInSeries needs a lower-case series name such as 'billing.receipt'");
  }
  if (typeof period !== "string" || !PERIOD.test(period)) {
    throw new TypeError("nextInSeries needs a period such as '2627' or '2026-12-16'");
  }
  const rows = await tx.$queryRaw`
    INSERT INTO number_series_counter (series, period, last_value)
    SELECT ${series}, ${period}, 1
     WHERE coalesce(current_setting('app.user_id', true), '') <> ''
    ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1
    RETURNING last_value::text AS value`;
  if (rows.length !== 1) {
    throw new Error("nextInSeries must run inside withTx: outside a transaction a failure after it would leave a gap");
  }
  const value = Number(rows[0].value);
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError("The counter is out of range");
  return value;
}
