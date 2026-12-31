// Billing limits: the ones the contracts and screens share (re-exported from
// shared/src/billing-limits.js, so a rule is written once) and the server-only
// values. Code constants until the settings engine exists.
import { MAX_EFFECTIVE_AHEAD_DAYS, MAX_FORM_LINES } from "@his/shared/billing-limits";

export const BILLING_LIMITS = Object.freeze({
  /** Lines in one change proposed through a form. */
  maxFormLines: MAX_FORM_LINES,
  /** A tariff change starts today .. today + this many days. */
  maxEffectiveAheadDays: MAX_EFFECTIVE_AHEAD_DAYS,
  /** The transaction budget of a proposal or an approval of up to 1,000 lines. */
  bulkTxTimeoutMs: 15_000,
  /** A new price at least this many times the old one (or the old one at least this many times the new) is flagged. Whole number. */
  largeChangeRatio: 2,
  /** Services per page of GET /billing/services. */
  servicesPage: 50,
  /** Ended and cancelled rows shown per price list on a service's price history. */
  pastRowsPerList: 200,
  /** Rows GET /billing/price-lists/:id/tariffs returns at most. */
  listTariffsMax: 10_000,
});

export { MAX_EFFECTIVE_AHEAD_DAYS, MAX_FORM_LINES };
