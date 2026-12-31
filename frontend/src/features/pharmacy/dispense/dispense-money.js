// The dispense's totals, without rendering. Amounts stay integer paise.
/** The sum of whole-paise amounts (a total, never a price). */
export function sumPaise(amounts) {
  let total = 0;
  for (const a of amounts) {
    if (!Number.isSafeInteger(a) || a < 0) throw new TypeError("sumPaise needs whole paise from 0");
    total += a;
  }
  if (!Number.isSafeInteger(total)) throw new RangeError("sumPaise: the total is too large");
  return total;
}
