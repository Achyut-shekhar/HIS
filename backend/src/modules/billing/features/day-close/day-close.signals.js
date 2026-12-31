// Red flag billing.day_close_pending (slice 36, E2): cash days not closed after the threshold, and recent closed days whose totals did not match.
// A day "not closed" is a business date with at least one cashier session and no billing_day_close row, more than `threshold` days before today (the
// day close itself is possible from the next day). A closed day "not matched" is one stored with a cash, card or UPI difference: the database requires a
// reason for it (billing_day_close_reason), so no close is ever without an explanation; the flag keeps such a day on the list for DIFFERENCE_WINDOW_DAYS
// days after its date so the president sees that the money did not match. Items carry the date and the modes only: no patient, no reason text, no amount.
import { addDays } from "@his/shared/dates";

export const DAY_CLOSE_PENDING = "billing.day_close_pending";
/** How many days after its date a day closed with a difference stays on the red flag. */
export const DIFFERENCE_WINDOW_DAYS = 7;
const LINK = "day_close";

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Cashier days with no day close, dated before `cutoff` (exclusive): oldest first. */
async function unclosedDays(db, cutoff) {
  return db.$queryRaw`
    SELECT s.business_date::text AS "date", count(*)::int AS sessions, (count(*) FILTER (WHERE s.status = 'OPEN'))::int AS "openSessions"
      FROM cashier_session s
     WHERE s.business_date < ${cutoff}::date AND NOT EXISTS (SELECT 1 FROM billing_day_close d WHERE d.business_date = s.business_date)
     GROUP BY s.business_date ORDER BY s.business_date`;
}

/** Day closes from `from` (inclusive) with a non-zero difference: the largest total difference first, then the newest date. */
async function mismatchedCloses(db, from) {
  return db.$queryRaw`
    SELECT d.id::text AS id, d.business_date::text AS "date", d.cash_diff_paise <> 0 AS cash, d.card_diff_paise <> 0 AS card, d.upi_diff_paise <> 0 AS upi
      FROM billing_day_close d
     WHERE d.business_date >= ${from}::date AND (d.cash_diff_paise <> 0 OR d.card_diff_paise <> 0 OR d.upi_diff_paise <> 0)
     ORDER BY (abs(d.cash_diff_paise) + abs(d.card_diff_paise) + abs(d.upi_diff_paise)) DESC, d.business_date DESC, d.id`;
}

export const dayClosePendingSignal = () => ({
  code: DAY_CLOSE_PENDING,
  async evaluate(db, { today, threshold }) {
    const [open, mismatched] = await Promise.all([unclosedDays(db, addDays(today, -threshold)), mismatchedCloses(db, addDays(today, -DIFFERENCE_WINDOW_DAYS))]);
    const items = [
      ...open.map((r) => ({
        ref: `Cash day ${r.date}`,
        label: `Not closed: ${plural(r.sessions, "cashier session", "cashier sessions")}${r.openSessions > 0 ? `, ${r.openSessions} still open` : ""}`,
        ownerStaffId: null,
        since: r.date,
        linkKey: LINK,
        linkId: null,
      })),
      ...mismatched.map((r) => {
        const modes = [r.cash && "cash", r.card && "card", r.upi && "UPI"].filter(Boolean).join(", ");
        return { ref: `Day close ${r.date}`, label: `Closed with a difference in ${modes}`, ownerStaffId: null, since: r.date, linkKey: LINK, linkId: null };
      }),
    ];
    return { count: items.length, items: items.slice(0, 50) };
  },
});
