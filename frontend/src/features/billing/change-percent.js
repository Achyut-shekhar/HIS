// The size of a price change, for the approver: computed from paise with
// integer maths only (BigInt), never a float, and shown to one decimal.

/**
 * The change from `oldPaise` to `newPaise` in tenths of a percent, rounded
 * half away from zero: 100000 -> 125050 gives 251 (25.1 %). Null when there
 * is no old price, or it is 0 (no percentage of nothing), or no new one.
 */
export function changeTenths(oldPaise, newPaise) {
  if (!Number.isSafeInteger(oldPaise) || !Number.isSafeInteger(newPaise) || oldPaise <= 0 || newPaise < 0) return null;
  const diff = BigInt(newPaise) - BigInt(oldPaise);
  const old = BigInt(oldPaise);
  const magnitude = diff < 0n ? -diff : diff;
  const tenths = (magnitude * 2000n + old) / (2n * old); // round(|diff| * 1000 / old), half up
  return Number(diff < 0n ? -tenths : tenths);
}

/** "+25.1%", "-50.0%", "0.0%"; "" for null. */
export function formatChange(tenths) {
  if (tenths === null || tenths === undefined) return "";
  const sign = tenths > 0 ? "+" : tenths < 0 ? "-" : "";
  const abs = Math.abs(tenths);
  return `${sign}${Math.trunc(abs / 10)}.${abs % 10}%`;
}
