// Billing limits the contracts and the screens share. The backend's
// billing.limits.js re-exports them and adds its server-only values.
// (The CSV import's limits come with it in slice 2b.)

/** Lines in one change proposed through a form (tariff or catalogue). */
export const MAX_FORM_LINES = 100;
/** How far ahead a tariff change may start: today .. today + 366 (Open question 9). */
export const MAX_EFFECTIVE_AHEAD_DAYS = 366;

// ---- Cashier sessions and receipts (typo backstops, not business rules; the
// database CHECKs use the same numbers).
/** A cashier session's opening float: at most Rs 10,00,000. */
export const MAX_FLOAT_PAISE = 100_000_000;
/** Counted cash at close, and one receipt's amount: at most Rs 10,00,00,000. */
export const MAX_CASH_PAISE = 10_000_000_000;
/** Characters in a counter name, a card or UPI reference, and a panel reference. */
export const MAX_REFERENCE_LENGTH = 40;
