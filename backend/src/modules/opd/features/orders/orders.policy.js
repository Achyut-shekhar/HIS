// What an order item's payment is, from its charge (pure; slice 5, O10).
//
//   CANCELLED  the item was cancelled (its charge, if any, is reversed)
//   NO_TARIFF  it could not be priced (a charge exception): billing sets a price later
//   PANEL      charged to a panel, so nothing is collected at the counter
//   FREE       priced at zero, or an approved discount covers all of it
//   PAID       a receipt paid it
//   DUE        a cash charge above zero that no receipt has paid
//
// The amount and the receipt are shown only to a user who may see amounts
// (billing.payment.collect or billing.charge.read); the doctor and the OPD
// nurse get the status in words and nothing else.

/** { status, amountPaise?, receiptId? } for an item row and its charge row (from billing's chargesOfSources), or undefined. */
export function paymentOf(item, charge, withAmount) {
  if (item.status === "CANCELLED") return { status: "CANCELLED" };
  if (!charge || charge.kind === "EXCEPTION") return { status: "NO_TARIFF" };
  // FREE: priced at zero, or an approved discount covers all of it (nothing to collect, so no receipt).
  const free = charge.amountPaise === 0 || (charge.receiptId === null && charge.payablePaise === 0);
  const out = { status: charge.cash ? (free ? "FREE" : charge.receiptId !== null ? "PAID" : "DUE") : "PANEL" };
  if (withAmount) {
    // What the status speaks of: for a cash line the payable (what is to collect, or was collected); a panel's charge as it is.
    out.amountPaise = charge.cash ? charge.payablePaise : charge.amountPaise;
    if (out.status === "PAID") out.receiptId = charge.receiptId;
    // Slice 10a: the charge id, the line's gross amount, its live discount and its live refund (null when none).
    out.chargeId = charge.chargeId;
    out.grossPaise = charge.amountPaise;
    out.payablePaise = charge.payablePaise;
    out.discount = charge.discount;
    out.refund = charge.refund;
  }
  return out;
}

const iso = (d) => (d ? d.toISOString() : null);

/** One item as GET /opd/visits/:id/orders shows it. */
export function toItemView(r, charge, withAmount) {
  return {
    id: r.id,
    version: r.version,
    orderId: r.orderId,
    service: { id: r.serviceId, code: r.serviceCode, name: r.serviceName, category: r.category, departmentName: r.departmentName },
    priority: r.priority,
    note: r.note,
    status: r.status,
    orderedAt: iso(r.orderedAt),
    orderedBy: { staffId: r.orderedByStaffId, fullName: r.orderedByName },
    cancelledAt: iso(r.cancelledAt),
    cancelReason: r.cancelReason,
    payment: paymentOf(r, charge, withAmount),
  };
}

/** An opaque page cursor of the orders due: the last visit's creation time (microseconds, UTC) and id. */
const CURSOR = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export const encodeCursor = (at, id) => Buffer.from(`${at}|${id}`).toString("base64url");

/** { at, id } from a cursor this server made, or null. */
export function decodeCursor(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(text)) return null;
  const m = CURSOR.exec(Buffer.from(text, "base64url").toString("utf8"));
  return m ? { at: m[1], id: m[2] } : null;
}
