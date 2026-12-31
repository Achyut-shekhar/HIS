// What a visit's fee is, from its charges and exceptions (pure). The visit
// view shows it; the amount only to users who may see amounts (the caller
// decides).
//
//   NO_TARIFF  the consultation could not be priced (a charge exception)
//   PANEL      charged to a panel (paid later by the panel, not at the counter)
//   FREE       charged at zero, or at nothing payable once an approved discount covers it all
//   DUE        a cash charge whose payable (its amount less its approved discount) is above zero and no receipt has paid
//   PAID       every such charge is paid (receiptId: the receipt)
//   REVERSED   every charge is reversed (a visit cancelled or closed as not seen, or a refund approved); the visit
//              view turns it into CANCELLED

/**
 * { status, amountPaise, receiptId, chargeId, payablePaise, discount, refund } for one visit's rows (from
 * chargesOfVisits), or null when the visit has none (a bug: every visit is charged or excepted in the
 * transaction that creates it). amountPaise is what the status speaks of: the payable still to collect (DUE),
 * what was paid (PAID), the panel's charge (PANEL). chargeId, discount and refund are the fee charge's.
 */
export function feeOf(rows) {
  if (rows.length === 0) return null;
  const charge = rows.findLast((r) => r.kind === "CHARGE");
  const extra = charge ? { chargeId: charge.id, payablePaise: charge.payablePaise, discount: charge.discount, refund: charge.refund } : { chargeId: null, payablePaise: null, discount: null, refund: null };
  if (rows.some((r) => r.kind === "EXCEPTION")) return { status: "NO_TARIFF", amountPaise: null, receiptId: null, ...extra };
  if (rows.every((r) => r.reversed)) return { status: "REVERSED", amountPaise: 0, receiptId: null, ...extra };
  const live = rows.filter((r) => !r.reversed);
  const total = live.reduce((sum, r) => sum + r.amountPaise, 0);
  if (live.some((r) => !r.cash)) return { status: "PANEL", amountPaise: total, receiptId: null, ...extra };
  const unpaid = live.filter((r) => r.payablePaise > 0 && r.receiptId === null);
  if (unpaid.length > 0) return { status: "DUE", amountPaise: unpaid.reduce((sum, r) => sum + r.payablePaise, 0), receiptId: null, ...extra };
  const paid = live.filter((r) => r.receiptId !== null);
  if (paid.length === 0) return { status: "FREE", amountPaise: 0, receiptId: null, ...extra };
  return {
    status: "PAID",
    amountPaise: paid.reduce((sum, r) => sum + r.payablePaise, 0),
    receiptId: paid[paid.length - 1].receiptId,
    ...extra,
  };
}

/**
 * Which doctor a charge (or exception) names: the visit's doctor when the
 * service is priced per doctor, else none (the price is the service's).
 */
export const chargeDoctor = (service, doctorStaffId) => (service.doctorPricing ? doctorStaffId : null);

/**
 * The statement line of a charge row: CONSULTATION or ORDER by what it was charged for; `paid` only for a paid
 * CHARGE; payablePaise (the amount less the approved discount), discount ({ id, status, amountPaise, reasonCode }
 * while PENDING or APPROVED) and refund ({ id, status, number }) on the CHARGE line. A REVERSAL line voids the
 * whole line: it carries no discount and no refund, and its payablePaise is its amount.
 */
export const toStatementLine = (r) => ({
  chargeId: r.chargeId,
  kind: r.sourceType === "OPD_ORDER_ITEM" ? "ORDER" : "CONSULTATION",
  name: r.name,
  entryType: r.entryType,
  amountPaise: r.amountPaise,
  payablePaise: r.payablePaise,
  discount: r.discount,
  refund: r.refund,
  serviceDate: r.serviceDate,
  paid: r.entryType === "CHARGE" && r.receiptNo !== null ? { receiptNo: r.receiptNo } : null,
});

/**
 * The statement's totals from its rows (see visitStatement). A reversed CHARGE counts as nothing: not as due, not
 * as panel, not as paid (it was refunded: refundedPaise), and its discount is void with it.
 */
export function statementTotals(rows) {
  const sum = (list, of = (r) => r.amountPaise) => list.reduce((total, r) => total + of(r), 0);
  const charges = rows.filter((r) => r.entryType === "CHARGE");
  const reversals = rows.filter((r) => r.entryType === "REVERSAL");
  const live = charges.filter((r) => !r.reversed);
  const approved = (r) => (r.discount?.status === "APPROVED" ? r.discount.amountPaise : 0);
  return {
    chargedPaise: sum(charges),
    reversedPaise: sum(reversals),
    discountPaise: sum(live.filter((r) => r.cash), approved),
    paidPaise: sum(live.filter((r) => r.receiptNo !== null), (r) => r.paidPaise),
    duePaise: sum(live.filter((r) => r.cash && r.receiptNo === null), (r) => r.payablePaise),
    panelPaise: sum(live.filter((r) => !r.cash)),
    refundedPaise: sum(charges.filter((r) => r.reversed && r.receiptNo !== null), (r) => r.paidPaise),
  };
}
