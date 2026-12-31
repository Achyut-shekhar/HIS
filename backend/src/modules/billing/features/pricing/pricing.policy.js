// Price resolution, the pure rule (spec section 3.5): which in-force row
// prices one service for one price list, and for whom.
//
//   1. In the asked list: the row for the asked doctor (when one is asked),
//      then the generic row (no doctor).
//   2. Only when the list falls back to cash (fallback_to_cash) and is not
//      CASH itself: the same two in the CASH list.
//   3. Otherwise NO_TARIFF: NOT_IN_LIST when no fallback was tried,
//      NOT_IN_LIST_OR_CASH when it was. A missing price never blocks care:
//      slice 3 records a charge exception instead.
// A doctor-specific row is never used for another doctor or for "no doctor".
// Zero is a price. Active flags are not read: validity dates govern (Open
// question 10). Two rows for one key on one day break the invariant the
// exclusion constraint guarantees: that throws.

/** How a PRICED result was found. */
export const PRICE_BASIS = Object.freeze({ LIST_DOCTOR: "LIST_DOCTOR", LIST: "LIST", CASH_DOCTOR: "CASH_DOCTOR", CASH: "CASH" });
/** Why a NO_TARIFF result has no price. */
export const NO_TARIFF_REASON = Object.freeze({ NOT_IN_LIST: "NOT_IN_LIST", NOT_IN_LIST_OR_CASH: "NOT_IN_LIST_OR_CASH" });

const lower = (id) => (id === null || id === undefined ? null : String(id).toLowerCase());

/** The one row of `rows` in `listId` for `doctorId` (null: the generic row), or null. Throws on two. */
function rowFor(rows, listId, doctorId) {
  const found = rows.filter((r) => lower(r.priceListId) === listId && lower(r.doctorId) === doctorId);
  if (found.length > 1) throw new Error("pickTariff: two prices for one key on one day (the exclusion constraint forbids it)");
  return found[0] ?? null;
}

/**
 * Picks the price of one service. `rows`: the service's rows in force on the
 * date, [{ id, priceListId, doctorId, amountPaise }] (amounts in paise, as
 * numbers); `priceListId` the asked list, `cashListId` the CASH list,
 * `fallbackToCash` the asked list's flag, `doctorId` the asked doctor or null.
 * Returns { status: "PRICED", amountPaise, tariffId, priceListId, basis } or
 * { status: "NO_TARIFF", reason }.
 */
export function pickTariff({ rows, priceListId, cashListId, fallbackToCash, doctorId = null }) {
  if (!Array.isArray(rows)) throw new TypeError("pickTariff: rows is the service's rows in force");
  const list = lower(priceListId);
  const cash = lower(cashListId);
  const doctor = lower(doctorId);
  const priced = (row, basis) => ({ status: "PRICED", amountPaise: row.amountPaise, tariffId: row.id, priceListId: row.priceListId, basis });

  // Both lookups in a list run before either answers, so two rows for one key always throw.
  const inList = { doctor: doctor === null ? null : rowFor(rows, list, doctor), generic: rowFor(rows, list, null) };
  if (inList.doctor) return priced(inList.doctor, PRICE_BASIS.LIST_DOCTOR);
  if (inList.generic) return priced(inList.generic, PRICE_BASIS.LIST);

  if (fallbackToCash === true && list !== cash) {
    const inCash = { doctor: doctor === null ? null : rowFor(rows, cash, doctor), generic: rowFor(rows, cash, null) };
    if (inCash.doctor) return priced(inCash.doctor, PRICE_BASIS.CASH_DOCTOR);
    if (inCash.generic) return priced(inCash.generic, PRICE_BASIS.CASH);
    return { status: "NO_TARIFF", reason: NO_TARIFF_REASON.NOT_IN_LIST_OR_CASH };
  }
  return { status: "NO_TARIFF", reason: NO_TARIFF_REASON.NOT_IN_LIST };
}
