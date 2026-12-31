// Day close reads and its one write (table billing_day_close; trigger billing_day_close_guard recomputes every total).
// Money is selected as text; the totals of a day come from the receipts and paid refunds of the sessions whose
// business date it is (a session's date is the hospital date it opened; receipts and refunds are only written in a
// session of today, so a receipt's session is its day).
import { toDbDate } from "#platform/db/dates.js";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";
import { fromDbSignedPaise } from "../../internal/signed-paise.js";

/** The sessions of a business date, oldest first: [{ id, counterName, cashierName, status, openingFloatPaise, expectedCashPaise, countedCashPaise, differenceReason }]. */
export async function sessionsOfDate(db, date) {
  const rows = await db.$queryRaw`
    SELECT s.id::text AS id, s.counter_name AS "counterName", u.display_name AS "cashierName", s.status::text AS status,
           s.opening_float_paise::text AS "openingFloat", s.expected_cash_paise::text AS expected, s.counted_cash_paise::text AS counted,
           s.difference_reason AS "differenceReason"
      FROM cashier_session s JOIN app_user u ON u.id = s.cashier_user_id
     WHERE s.business_date = ${date}::date
     ORDER BY s.opened_at, s.id`;
  return rows.map((r) => ({
    id: r.id,
    counterName: r.counterName,
    cashierName: r.cashierName,
    status: r.status,
    openingFloatPaise: fromDbPaise(r.openingFloat),
    expectedCashPaise: r.expected === null ? null : fromDbSignedPaise(r.expected),
    countedCashPaise: r.counted === null ? null : fromDbPaise(r.counted),
    differenceReason: r.differenceReason ?? null,
  }));
}

/**
 * What the date's sessions, receipts and paid refunds add up to:
 * { receipts: { MODE: { count, amountPaise } }, refunds: { MODE: ... }, expectedCashPaise, countedCashPaise }. The
 * expected and counted cash are the CLOSED sessions' (an open one has neither yet).
 */
export async function totalsOfDate(db, date) {
  const money = await db.$queryRaw`
    SELECT 'RECEIPT' AS kind, x.mode::text AS mode, count(*)::int AS n, sum(x.amount_paise)::text AS amount
      FROM receipt x JOIN cashier_session s ON s.id = x.cashier_session_id WHERE s.business_date = ${date}::date GROUP BY x.mode
    UNION ALL
    SELECT 'REFUND', x.mode::text, count(*)::int, sum(x.amount_paise)::text
      FROM billing_refund x JOIN cashier_session s ON s.id = x.cashier_session_id
     WHERE s.business_date = ${date}::date AND x.status = 'PAID' GROUP BY x.mode`;
  const [cash] = await db.$queryRaw`
    SELECT coalesce(sum(expected_cash_paise), 0)::text AS expected, coalesce(sum(counted_cash_paise), 0)::text AS counted
      FROM cashier_session WHERE business_date = ${date}::date AND status = 'CLOSED'`;
  const zero = () => Object.fromEntries(["CASH", "CARD", "UPI"].map((m) => [m, { count: 0, amountPaise: 0 }]));
  const out = { receipts: zero(), refunds: zero(), expectedCashPaise: fromDbSignedPaise(cash.expected), countedCashPaise: fromDbPaise(cash.counted) };
  for (const r of money) (r.kind === "RECEIPT" ? out.receipts : out.refunds)[r.mode] = { count: r.n, amountPaise: fromDbPaise(r.amount) };
  return out;
}

const CLOSE_COLUMNS = `d.id::text AS id, d.business_date::text AS "businessDate", d.closed_at AS "closedAt", u.display_name AS "closedBy",
  d.session_count AS "sessionCount", d.receipt_count AS "receiptCount", d.refund_count AS "refundCount",
  d.receipt_cash_paise::text AS "rCash", d.receipt_card_paise::text AS "rCard", d.receipt_upi_paise::text AS "rUpi",
  d.refund_cash_paise::text AS "fCash", d.refund_card_paise::text AS "fCard", d.refund_upi_paise::text AS "fUpi",
  d.expected_cash_paise::text AS expected, d.counted_cash_paise::text AS counted, d.card_settled_paise::text AS "cardSettled",
  d.upi_settled_paise::text AS "upiSettled", d.cash_diff_paise::text AS "cashDiff", d.card_diff_paise::text AS "cardDiff",
  d.upi_diff_paise::text AS "upiDiff", d.reason`;

const toClose = (r) => ({
  id: r.id,
  businessDate: r.businessDate,
  closedAt: r.closedAt.toISOString(),
  closedBy: r.closedBy,
  sessionCount: r.sessionCount,
  receiptCount: r.receiptCount,
  refundCount: r.refundCount,
  stored: {
    receipts: {
      CASH: { amountPaise: fromDbPaise(r.rCash) },
      CARD: { amountPaise: fromDbPaise(r.rCard) },
      UPI: { amountPaise: fromDbPaise(r.rUpi) },
    },
    refunds: {
      CASH: { amountPaise: fromDbPaise(r.fCash) },
      CARD: { amountPaise: fromDbPaise(r.fCard) },
      UPI: { amountPaise: fromDbPaise(r.fUpi) },
    },
    expectedCashPaise: fromDbSignedPaise(r.expected),
    countedCashPaise: fromDbPaise(r.counted),
    receiptCount: r.receiptCount,
    refundCount: r.refundCount,
  },
  settled: { cardPaise: fromDbPaise(r.cardSettled), upiPaise: fromDbPaise(r.upiSettled) },
  differences: { cashPaise: fromDbSignedPaise(r.cashDiff), cardPaise: fromDbSignedPaise(r.cardDiff), upiPaise: fromDbSignedPaise(r.upiDiff) },
  reason: r.reason ?? null,
});

/** The closed day of a date, or null (see toClose: `stored` feeds dayTotals; counts per mode are not stored, only the day's). */
export async function closeOfDate(db, date) {
  const [r] = await db.$queryRawUnsafe(
    `SELECT ${CLOSE_COLUMNS} FROM billing_day_close d JOIN app_user u ON u.id = d.created_by_id WHERE d.business_date = $1::date`,
    date,
  );
  return r ? toClose(r) : null;
}

/** Closed days, newest date first, after the date `before` (exclusive) when given: at most `limit` rows. */
export async function listCloses(db, { before, limit }) {
  const rows = await db.$queryRawUnsafe(
    `SELECT ${CLOSE_COLUMNS} FROM billing_day_close d JOIN app_user u ON u.id = d.created_by_id
      WHERE ($1::date IS NULL OR d.business_date < $1::date) ORDER BY d.business_date DESC LIMIT $2`,
    before,
    limit,
  );
  return rows.map(toClose);
}

/** Writes the close (the guard recomputes and refuses any total that is not the database's); its id. */
export async function insertClose(tx, c) {
  const row = await tx.billingDayClose.create({
    data: {
      businessDate: toDbDate(c.businessDate),
      sessionCount: c.sessionCount,
      receiptCount: c.receiptCount,
      refundCount: c.refundCount,
      receiptCashPaise: toDbPaise(c.receipts.CASH),
      receiptCardPaise: toDbPaise(c.receipts.CARD),
      receiptUpiPaise: toDbPaise(c.receipts.UPI),
      refundCashPaise: toDbPaise(c.refunds.CASH),
      refundCardPaise: toDbPaise(c.refunds.CARD),
      refundUpiPaise: toDbPaise(c.refunds.UPI),
      expectedCashPaise: BigInt(c.expectedCashPaise),
      countedCashPaise: toDbPaise(c.countedCashPaise),
      cardSettledPaise: toDbPaise(c.cardSettledPaise),
      upiSettledPaise: toDbPaise(c.upiSettledPaise),
      cashDiffPaise: BigInt(c.differences.cashPaise),
      cardDiffPaise: BigInt(c.differences.cardPaise),
      upiDiffPaise: BigInt(c.differences.upiPaise),
      reason: c.reason,
    },
    select: { id: true },
  });
  return row.id;
}

/**
 * The CSV rows of a day: its receipts (by time) then its paid refunds (by time): { type, number, businessDate, timeIst,
 * counter, mode, reference, amountPaise, receiptNo, reason, kind }. `kind` is the receipt's kind (CHARGES or DEPOSIT); for a refund, the kind of the receipt it refunds. Never a patient, a note or a user.
 */
export async function exportRows(db, date) {
  const rows = await db.$queryRaw`
    SELECT 'RECEIPT' AS type, r.receipt_no AS number, s.business_date::text AS "businessDate",
           to_char(r.created_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI:SS') AS "timeIst", s.counter_name AS counter, r.mode::text AS mode,
           r.reference, r.amount_paise::text AS amount, NULL::text AS "receiptNo", NULL::text AS reason, r.kind::text AS kind, r.created_at AS at, 0 AS ord
      FROM receipt r JOIN cashier_session s ON s.id = r.cashier_session_id WHERE s.business_date = ${date}::date
    UNION ALL
    SELECT 'REFUND', f.refund_no, s.business_date::text,
           to_char(f.paid_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI:SS'), s.counter_name, f.mode::text,
           f.reference, f.amount_paise::text, rc.receipt_no, rr.name, rc.kind::text, f.paid_at, 1
      FROM billing_refund f
      JOIN cashier_session s ON s.id = f.cashier_session_id
      JOIN receipt rc ON rc.id = f.receipt_id
      JOIN billing_refund_reason rr ON rr.code = f.reason_code
     WHERE s.business_date = ${date}::date AND f.status = 'PAID'
     ORDER BY ord, at, number`;
  return rows.map((r) => ({ ...r, reference: r.reference ?? null, amountPaise: fromDbPaise(r.amount) }));
}
