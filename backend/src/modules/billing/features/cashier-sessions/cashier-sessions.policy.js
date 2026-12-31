// Cashier session rules (spec slice 3, decision S7), pure.

/**
 * The cash a session should hold: the opening float plus its cash receipts, less the cash refunds it paid out
 * (slice 10a). It can be below zero when more cash was refunded than the session took; the count then differs and
 * needs a reason, like any difference.
 */
export function expectedCash(openingFloatPaise, totals, refundTotals = []) {
  const cash = totals.find((t) => t.mode === "CASH")?.amountPaise ?? 0;
  const refunded = refundTotals.find((t) => t.mode === "CASH")?.amountPaise ?? 0;
  return openingFloatPaise + cash - refunded;
}

/** A closing that counted other than the expected cash needs a reason: the field error, or null. */
export function closingProblem({ countedCashPaise, differenceReason }, expectedCashPaise) {
  if (countedCashPaise !== expectedCashPaise && differenceReason === null) {
    return { field: "differenceReason", message: "Say why the counted cash differs from the expected cash" };
  }
  return null;
}
