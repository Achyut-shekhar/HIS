// What every charge query adds in slice 10a, shared by the billing features: the payable amount of a charge
// (charge_payable_paise: its amount less its approved discount), its live discount (PENDING or APPROVED) and its live
// refund (not rejected or withdrawn). At most one of each exists per charge (partial unique indexes).
import { Prisma } from "@prisma/client";
import { fromDbPaise } from "#platform/db/money.js";

/** Columns for a charge aliased `c`, with MONEY_JOINS (aliases d and rf): selected as text, read with moneyOf. */
export const MONEY_COLUMNS = Prisma.sql`
  charge_payable_paise(c.id)::text AS payable,
  d.id::text AS "discountId", d.status::text AS "discountStatus", d.amount_paise::text AS "discountAmount", d.reason_code AS "discountReason",
  rf.id::text AS "refundId", rf.status::text AS "refundStatus", rf.refund_no AS "refundNo"`;
export const MONEY_JOINS = Prisma.sql`
  LEFT JOIN billing_discount d ON d.charge_id = c.id AND d.status <> 'REJECTED' AND d.status <> 'WITHDRAWN'
  LEFT JOIN billing_refund rf ON rf.charge_id = c.id AND rf.status <> 'REJECTED' AND rf.status <> 'WITHDRAWN'`;

/** { payablePaise, discount: { id, status, amountPaise, reasonCode } | null, refund: { id, status, number } | null } of a row selected with MONEY_COLUMNS. */
export const moneyOf = (r) => ({
  payablePaise: fromDbPaise(r.payable),
  discount:
    r.discountId === null
      ? null
      : { id: r.discountId, status: r.discountStatus, amountPaise: fromDbPaise(r.discountAmount), reasonCode: r.discountReason },
  refund: r.refundId === null ? null : { id: r.refundId, status: r.refundStatus, number: r.refundNo ?? null },
});

/**
 * The facts a discount or a refund proposal needs about charge `chargeId` (any entry type), or null:
 * { id, encounterId, patientId, sourceType, sourceId, entryType, amountPaise, cash, name, kind, receiptId, receiptNo,
 *   paidPaise, reversed, itemStatus, visitStatus, payablePaise, discount, refund }.
 * `kind`: ORDER for a test, CONSULTATION for a fee (a medicine is MEDICINE). itemStatus: the order item's status
 * for a test, else null.
 */
export async function chargeFacts(db, chargeId) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, c.encounter_id::text AS "encounterId", c.patient_id::text AS "patientId", c.source_type::text AS "sourceType",
           c.source_id::text AS "sourceId", c.entry_type::text AS "entryType", c.amount_paise::text AS amount,
           (p.payer_type = 'CASH') AS cash, coalesce(s.name, c.description) AS name,
           a.receipt_id::text AS "receiptId", rc.receipt_no AS "receiptNo", a.amount_paise::text AS "paidAmount",
           EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL') AS reversed,
           (SELECT i.status::text FROM clinical_order_item i WHERE c.source_type = 'OPD_ORDER_ITEM' AND i.id = c.source_id) AS "itemStatus",
           e.status::text AS "visitStatus", e.type::text AS "encounterType",
           ${MONEY_COLUMNS}
      FROM charge c
      JOIN price_list p ON p.id = c.price_list_id
      JOIN encounter e ON e.id = c.encounter_id
      LEFT JOIN billable_service s ON s.id = c.service_id
      LEFT JOIN receipt_allocation a ON a.charge_id = c.id
      LEFT JOIN receipt rc ON rc.id = a.receipt_id
      ${MONEY_JOINS}
     WHERE c.id = ${chargeId}::uuid`;
  if (!r) return null;
  return {
    id: r.id,
    encounterId: r.encounterId,
    patientId: r.patientId,
    sourceType: r.sourceType,
    sourceId: r.sourceId,
    encounterType: r.encounterType,
    entryType: r.entryType,
    amountPaise: fromDbPaise(r.amount),
    cash: r.cash === true,
    name: r.name,
    kind: r.sourceType === "OPD_ORDER_ITEM" ? "ORDER" : r.sourceType === "OPD_CONSULTATION" ? "CONSULTATION" : "MEDICINE",
    receiptId: r.receiptId ?? null,
    receiptNo: r.receiptNo ?? null,
    paidPaise: r.paidAmount === null ? null : fromDbPaise(r.paidAmount),
    reversed: r.reversed === true,
    itemStatus: r.itemStatus ?? null,
    visitStatus: r.visitStatus,
    ...moneyOf(r),
  };
}

/** Locks the visit FOR UPDATE (payments, cancellations, discounts and refunds of one visit serialise on it). */
export async function lockVisitOf(tx, encounterId) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id, status::text AS status FROM encounter WHERE id = ${encounterId}::uuid FOR UPDATE`;
  return row ?? null;
}
