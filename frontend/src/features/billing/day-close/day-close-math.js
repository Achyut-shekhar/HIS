// The day-close numbers, without rendering. All amounts are integer paise.
// What the system says was taken in a mode is its receipts less its refunds;
// the terminal's settlement total is compared with that. Pure.
import { PAYMENT_MODES } from "@his/shared/contracts/billing";

/** [{ mode, count, amountPaise }] for Cash, Card and UPI in that order from the server's rows (none: 0). */
export function byMode(rows) {
  const given = new Map((rows ?? []).map((r) => [r.mode, r]));
  return PAYMENT_MODES.map((mode) => ({ mode, count: given.has(mode) ? (given.get(mode).count ?? null) : 0, amountPaise: given.get(mode)?.amountPaise ?? 0 }));
}

/** What the system holds for a mode: receipts less refunds, in paise (may be negative). */
export function netOf(mode, receipts, refunds) {
  const taken = byMode(receipts).find((r) => r.mode === mode).amountPaise;
  const paidOut = byMode(refunds).find((r) => r.mode === mode).amountPaise;
  return taken - paidOut;
}

/**
 * The three differences of a day, each counted/settled minus expected, or null
 * while that figure is not known yet: { cash, card, upi, any } (any: some
 * known one is not 0, so a reason is needed).
 */
export function dayDifferences({ receipts, refunds, expectedCashPaise, countedCashPaise, cardSettledPaise, upiSettledPaise }) {
  const known = (a, b) => (Number.isSafeInteger(a) && Number.isSafeInteger(b) ? a - b : null);
  const cash = known(countedCashPaise, expectedCashPaise);
  const card = known(cardSettledPaise, netOf("CARD", receipts, refunds));
  const upi = known(upiSettledPaise, netOf("UPI", receipts, refunds));
  return { cash, card, upi, any: [cash, card, upi].some((d) => d !== null && d !== 0) };
}
