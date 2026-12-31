// What a refund row is "for", so a refund of a deposit (no charge) reads like the others on every screen that lists
// refunds. A refund answer has kind "CHARGE" (with `charge`) or "DEPOSIT" (charge null, with `depositReceipt`).
// An answer without a kind is a refund of a charge.
export const isDepositRefund = (refund) => refund?.kind === "DEPOSIT";

/** "Advance deposit (RC-2627-000123)" or the charge's name. */
export function refundForWords(refund) {
  if (isDepositRefund(refund)) return refund.depositReceipt?.number ? `Advance deposit (${refund.depositReceipt.number})` : "Advance deposit";
  return refund?.charge?.name;
}
