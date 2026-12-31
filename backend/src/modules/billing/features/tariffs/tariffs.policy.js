// Pure rules for showing tariff rows. A row is a price over [validFrom, validTo)
// (validTo null = open-ended); validTo = validFrom is a future price cancelled
// before it started.

export const TARIFF_STATE = Object.freeze({ CURRENT: "CURRENT", FUTURE: "FUTURE", ENDED: "ENDED", CANCELLED: "CANCELLED" });

/**
 * The state of a row ({ validFrom, validTo } as YYYY-MM-DD, validTo null when
 * open) on hospital date `today`: CANCELLED when validTo = validFrom, FUTURE
 * when it starts after today, ENDED when it ended on or before today, else CURRENT.
 */
export function classifyTariff(row, today) {
  if (row.validTo !== null && row.validTo === row.validFrom) return TARIFF_STATE.CANCELLED;
  if (row.validFrom > today) return TARIFF_STATE.FUTURE;
  if (row.validTo !== null && row.validTo <= today) return TARIFF_STATE.ENDED;
  return TARIFF_STATE.CURRENT;
}
