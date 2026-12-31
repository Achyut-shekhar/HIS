// Charges and charge exceptions (tables charge, charge_exception). Both are
// insert-only: no UPDATE grant, and their triggers (charge_guard,
// charge_exception_guard, HIS12) check each row against its visit and tariff.
// Money is selected as text and read with fromDbPaise.
import { toDbDate } from "#platform/db/dates.js";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";
import { MONEY_COLUMNS, MONEY_JOINS, moneyOf } from "../../internal/charge-money.js";

/** The service facts a charge needs, or null. */
export async function serviceForCharge(tx, serviceId) {
  const [row] = await tx.$queryRaw`
    SELECT s.id::text AS id, s.doctor_pricing AS "doctorPricing" FROM billable_service s WHERE s.id = ${serviceId}::uuid`;
  return row ?? null;
}

/** Writes one charge; its id. */
export async function insertCharge(tx, c) {
  const row = await tx.charge.create({
    data: {
      patientId: c.patientId,
      encounterId: c.encounterId,
      sourceType: c.sourceType,
      sourceId: c.sourceId,
      serviceId: c.serviceId,
      doctorStaffId: c.doctorStaffId,
      priceListId: c.priceListId,
      tariffId: c.tariffId,
      amountPaise: toDbPaise(c.amountPaise),
      quantity: c.quantity ?? null,
      serviceDate: toDbDate(c.serviceDate),
    },
    select: { id: true },
  });
  return row.id;
}

/**
 * Writes a medicine charge (source PHARMACY_DISPENSE_LINE, or PHARMACY_IP_DISPENSE_LINE for a ward line, slice 20): no
 * service, tariff or doctor; what was dispensed and how many. The amount is billing's (floor of quantity x MRP per pack /
 * pack size over the batches); the database (charge_guard) recomputes it from the line's batches and refuses any other. Its id.
 */
export async function insertMedicineCharge(tx, c) {
  const row = await tx.charge.create({
    data: {
      patientId: c.patientId,
      encounterId: c.encounterId,
      sourceType: c.sourceType ?? "PHARMACY_DISPENSE_LINE",
      sourceId: c.sourceId,
      priceListId: c.priceListId,
      amountPaise: toDbPaise(c.amountPaise),
      description: c.description,
      quantity: c.quantity,
      serviceDate: toDbDate(c.serviceDate),
    },
    select: { id: true },
  });
  return row.id;
}

/** The visit's patient and list for a medicine charge, with whether the list is CASH, or null. */
export async function visitForMedicine(tx, encounterId) {
  const [row] = await tx.$queryRaw`
    SELECT e.patient_id::text AS "patientId", e.price_list_id::text AS "priceListId", (p.payer_type = 'CASH') AS cash
      FROM encounter e JOIN price_list p ON p.id = e.price_list_id WHERE e.id = ${encounterId}::uuid`;
  return row ?? null;
}

/** Writes one charge exception; its id. */
export async function insertException(tx, x) {
  const row = await tx.chargeException.create({
    data: {
      patientId: x.patientId,
      encounterId: x.encounterId,
      sourceType: x.sourceType,
      sourceId: x.sourceId,
      serviceId: x.serviceId,
      doctorStaffId: x.doctorStaffId,
      priceListId: x.priceListId,
      serviceDate: toDbDate(x.serviceDate),
      reason: x.reason,
      quantity: x.quantity ?? null,
    },
    select: { id: true },
  });
  return row.id;
}

/**
 * Every consultation-fee charge and exception of the visits `encounterIds`, each with whether
 * its list is CASH and, for a charge, the receipt that paid it, whether it is reversed, its payable amount
 * and its live discount and refund:
 * [{ encounterId, kind: "CHARGE" | "EXCEPTION", id, amountPaise, cash, receiptId, reversed, payablePaise, discount, refund }].
 */
export async function chargesOfVisits(db, encounterIds) {
  if (encounterIds.length === 0) return [];
  const rows = await db.$queryRaw`
    SELECT c.encounter_id::text AS "encounterId", 'CHARGE' AS kind, c.id::text AS id, c.amount_paise::text AS amount,
           (p.payer_type = 'CASH') AS cash, a.receipt_id::text AS "receiptId", c.created_at AS at,
           EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL') AS reversed,
           ${MONEY_COLUMNS}
      FROM charge c
      JOIN price_list p ON p.id = c.price_list_id
      LEFT JOIN receipt_allocation a ON a.charge_id = c.id
      ${MONEY_JOINS}
     WHERE c.encounter_id = ANY(${encounterIds}::uuid[]) AND c.entry_type = 'CHARGE' AND c.source_type = 'OPD_CONSULTATION'
    UNION ALL
    SELECT x.encounter_id::text, 'EXCEPTION', x.id::text, NULL, (p.payer_type = 'CASH'), NULL, x.created_at, false,
           NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
      FROM charge_exception x
      JOIN price_list p ON p.id = x.price_list_id
     WHERE x.encounter_id = ANY(${encounterIds}::uuid[]) AND x.source_type = 'OPD_CONSULTATION' AND x.charge_id IS NULL
     ORDER BY 1, 7, 3`;
  return rows.map((r) => ({
    encounterId: r.encounterId,
    kind: r.kind,
    id: r.id,
    amountPaise: r.amount === null ? null : fromDbPaise(r.amount),
    cash: r.cash === true,
    receiptId: r.receiptId ?? null,
    reversed: r.reversed === true,
    ...(r.kind === "CHARGE" ? moneyOf(r) : { payablePaise: null, discount: null, refund: null }),
  }));
}

/**
 * The visit's consultation-fee cash charges above zero that no receipt has
 * paid and nothing has reversed, oldest first, each with its service's name, its payable amount (the
 * amount less its approved discount: 0 when the discount covers it) and its discount's state:
 * [{ id, amountPaise, payablePaise, discount, serviceName }].
 */
export async function unpaidCashCharges(tx, encounterId) {
  const rows = await tx.$queryRaw`
    SELECT c.id::text AS id, c.amount_paise::text AS amount, s.name AS "serviceName", ${MONEY_COLUMNS}
      FROM charge c
      JOIN price_list p ON p.id = c.price_list_id
      JOIN billable_service s ON s.id = c.service_id
      ${MONEY_JOINS}
     WHERE c.encounter_id = ${encounterId}::uuid AND c.entry_type = 'CHARGE' AND c.source_type = 'OPD_CONSULTATION'
       AND p.payer_type = 'CASH' AND c.amount_paise > 0
       AND NOT EXISTS (SELECT 1 FROM receipt_allocation a WHERE a.charge_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL')
     ORDER BY c.created_at, c.id`;
  return rows.map((r) => ({ id: r.id, amountPaise: fromDbPaise(r.amount), serviceName: r.serviceName, ...moneyOf(r) }));
}

/**
 * What a visit still owes at the cashier: the payable amount (the amount less its approved discount) of its cash charges
 * that no receipt has paid and nothing has reversed, whatever they were charged for; and the visit's payer.
 * { duesPaise (a BigInt string), payerKind: "CASH" | "PANEL" }, or null when there is no such visit.
 */
export async function duesOfVisit(db, encounterId) {
  const [r] = await db.$queryRaw`
    SELECT e.payer_kind::text AS "payerKind",
           coalesce((SELECT sum(charge_payable_paise(c.id))
                       FROM charge c JOIN price_list p ON p.id = c.price_list_id
                      WHERE c.encounter_id = e.id AND c.entry_type = 'CHARGE' AND p.payer_type = 'CASH' AND c.amount_paise > 0
                        AND NOT EXISTS (SELECT 1 FROM receipt_allocation a WHERE a.charge_id = c.id)
                        AND NOT EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL')), 0)::text AS dues
      FROM encounter e WHERE e.id = ${encounterId}::uuid`;
  return r ? { duesPaise: fromDbPaise(r.dues), payerKind: r.payerKind } : null;
}

/**
 * The newest `limit` charge exceptions of a filter ("unresolved", "resolved" or "all"), as the list shows them, each with
 * what is needed to price it: the visit's and the order item's state and, once priced, who priced it, when and the charge.
 */
export async function listExceptions(db, limit, filter = "all") {
  const rows = await db.$queryRaw`
    SELECT x.id::text AS id, x.created_at AS "createdAt", x.service_date::text AS "serviceDate", x.reason::text AS reason,
           x.source_type::text AS "sourceType", x.quantity, x.resolved_at AS "resolvedAt", ru.display_name AS "resolvedByName",
           c.id::text AS "chargeId", c.amount_paise::text AS "chargeAmount", c.service_date::text AS "chargeDate",
           pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName",
           e.id::text AS "visitId", e.visit_no AS "visitNo", e.status::text AS "visitStatus", ad.admission_no AS "admissionNo",
           (SELECT i.status::text FROM clinical_order_item i WHERE x.source_type = 'OPD_ORDER_ITEM' AND i.id = x.source_id) AS "itemStatus",
           (x.source_type = 'IPD_BED_DAY' AND x.resolved_at IS NULL AND NOT census_line_is_current(x.source_id)) AS stale,
           s.id::text AS "serviceId", s.code AS "serviceCode", s.name AS "serviceName",
           st.id::text AS "doctorId", st.full_name AS "doctorName",
           p.id::text AS "priceListId", p.name AS "priceListName"
      FROM charge_exception x
      JOIN patient pt ON pt.id = x.patient_id
      JOIN encounter e ON e.id = x.encounter_id
      LEFT JOIN admission ad ON ad.encounter_id = e.id
      JOIN billable_service s ON s.id = x.service_id
      JOIN price_list p ON p.id = x.price_list_id
      LEFT JOIN staff st ON st.id = x.doctor_staff_id
      LEFT JOIN app_user ru ON ru.id = x.resolved_by_id
      LEFT JOIN charge c ON c.id = x.charge_id
     WHERE (${filter} = 'all' OR (${filter} = 'unresolved' AND x.resolved_at IS NULL) OR (${filter} = 'resolved' AND x.resolved_at IS NOT NULL))
     ORDER BY x.created_at DESC, x.id DESC
     LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    serviceDate: r.serviceDate,
    reason: r.reason,
    kind: r.sourceType === "OPD_ORDER_ITEM" ? "ORDER" : r.sourceType === "IPD_BED_DAY" ? "BED_DAY" : r.sourceType.startsWith("OT_") ? "OT" : "CONSULTATION",
    quantity: r.quantity ?? null, // started 30-minute blocks of an OT time exception (slice 22); null for every other kind
    stale: r.stale === true, // a bed-day whose census line a later census removed or changed (listExceptions keeps it off the answer)
    patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
    visit: { id: r.visitId, visitNo: r.visitNo, status: r.visitStatus, admissionNo: r.admissionNo ?? null }, // admissionNo: the IP number of a stay (bed-days name it)
    itemStatus: r.itemStatus ?? null,
    service: { id: r.serviceId, code: r.serviceCode, name: r.serviceName },
    doctor: r.doctorId === null ? null : { staffId: r.doctorId, fullName: r.doctorName },
    priceList: { id: r.priceListId, name: r.priceListName },
    resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
    resolvedBy: r.resolvedByName === null ? null : { displayName: r.resolvedByName },
    charge: r.chargeId === null ? null : { id: r.chargeId, amountPaise: fromDbPaise(r.chargeAmount), serviceDate: r.chargeDate },
  }));
}

/**
 * The exception locked FOR UPDATE with its visit's and item's state, or null:
 * { id, patientId, encounterId, sourceType, sourceId, serviceId, doctorStaffId, priceListId, serviceDate, resolved, chargeId,
 *   visitStatus, itemStatus }.
 */
export async function lockException(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT x.id::text AS id, x.patient_id::text AS "patientId", x.encounter_id::text AS "encounterId", x.source_type::text AS "sourceType",
           x.source_id::text AS "sourceId", x.service_id::text AS "serviceId", x.doctor_staff_id::text AS "doctorStaffId",
           x.price_list_id::text AS "priceListId", x.service_date::text AS "serviceDate", x.quantity, (x.resolved_at IS NOT NULL) AS resolved,
           x.charge_id::text AS "chargeId", e.status::text AS "visitStatus",
           (SELECT i.status::text FROM clinical_order_item i WHERE x.source_type = 'OPD_ORDER_ITEM' AND i.id = x.source_id) AS "itemStatus",
           (x.source_type = 'IPD_BED_DAY' AND NOT census_line_is_current(x.source_id)) AS stale
      FROM charge_exception x JOIN encounter e ON e.id = x.encounter_id
     WHERE x.id = ${id}::uuid FOR UPDATE OF x`;
  return r ?? null;
}

/** Records that the exception was priced by this charge, now, by the acting user (the guard checks all three); the rows changed (1). */
export async function resolveException(tx, { id, chargeId }) {
  return tx.$executeRaw`
    UPDATE charge_exception SET resolved_at = now(), resolved_by_id = public.his_current_user_id(), charge_id = ${chargeId}::uuid
     WHERE id = ${id}::uuid AND resolved_at IS NULL`;
}

/** The charge as pricing an exception returns it: { id, amountPaise, payablePaise, serviceDate }. */
export async function pricedCharge(db, chargeId) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, c.amount_paise::text AS amount, c.service_date::text AS "serviceDate", charge_payable_paise(c.id)::text AS payable
      FROM charge c WHERE c.id = ${chargeId}::uuid`;
  return { id: r.id, amountPaise: fromDbPaise(r.amount), payablePaise: fromDbPaise(r.payable), serviceDate: r.serviceDate };
}

/**
 * What each source (an order item) was charged, by source id:
 * [{ sourceId, kind: "CHARGE" | "EXCEPTION", chargeId, amountPaise, cash, receiptId, receiptNo, reversed,
 *    payablePaise, discount, refund }].
 * A source with neither row is absent. `reversed`: a REVERSAL row exists. payablePaise is the amount less
 * the approved discount; discount and refund are the live ones (see MONEY_COLUMNS).
 */
export async function chargesOfSources(db, sourceType, sourceIds) {
  if (sourceIds.length === 0) return [];
  const rows = await db.$queryRaw`
    SELECT c.source_id::text AS "sourceId", 'CHARGE' AS kind, c.id::text AS "chargeId", c.amount_paise::text AS amount,
           (p.payer_type = 'CASH') AS cash, a.receipt_id::text AS "receiptId", r.receipt_no AS "receiptNo",
           EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL') AS reversed,
           ${MONEY_COLUMNS}
      FROM charge c
      JOIN price_list p ON p.id = c.price_list_id
      LEFT JOIN receipt_allocation a ON a.charge_id = c.id
      LEFT JOIN receipt r ON r.id = a.receipt_id
      ${MONEY_JOINS}
     WHERE c.source_type = ${sourceType}::billing_charge_source AND c.source_id = ANY(${sourceIds}::uuid[]) AND c.entry_type = 'CHARGE'
    UNION ALL
    SELECT x.source_id::text, 'EXCEPTION', NULL, NULL, (p.payer_type = 'CASH'), NULL, NULL, false,
           NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
      FROM charge_exception x
      JOIN price_list p ON p.id = x.price_list_id
     WHERE x.source_type = ${sourceType}::billing_charge_source AND x.source_id = ANY(${sourceIds}::uuid[]) AND x.charge_id IS NULL`;
  return rows.map((r) => ({
    sourceId: r.sourceId,
    kind: r.kind,
    chargeId: r.chargeId ?? null,
    amountPaise: r.amount === null ? null : fromDbPaise(r.amount),
    cash: r.cash === true,
    receiptId: r.receiptId ?? null,
    receiptNo: r.receiptNo ?? null,
    reversed: r.reversed === true,
    ...(r.kind === "CHARGE" ? moneyOf(r) : { payablePaise: null, discount: null, refund: null }),
  }));
}

/**
 * The unpaid, unreversed cash charges above zero of these sources on one
 * visit, oldest first: [{ id, amountPaise, payablePaise, discount, serviceName, sourceId }]. A medicine
 * has no service: its description is the name (and never has a discount).
 */
export async function unpaidCashChargesOfSources(tx, encounterId, sourceType, sourceIds) {
  if (sourceIds.length === 0) return [];
  const rows = await tx.$queryRaw`
    SELECT c.id::text AS id, c.amount_paise::text AS amount, coalesce(s.name, c.description) AS "serviceName", c.source_id::text AS "sourceId", ${MONEY_COLUMNS}
      FROM charge c
      JOIN price_list p ON p.id = c.price_list_id
      LEFT JOIN billable_service s ON s.id = c.service_id
      ${MONEY_JOINS}
     WHERE c.encounter_id = ${encounterId}::uuid AND c.entry_type = 'CHARGE'
       AND c.source_type = ${sourceType}::billing_charge_source AND c.source_id = ANY(${sourceIds}::uuid[])
       AND p.payer_type = 'CASH' AND c.amount_paise > 0
       AND NOT EXISTS (SELECT 1 FROM receipt_allocation a WHERE a.charge_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL')
     ORDER BY c.created_at, c.id`;
  return rows.map((r) => ({ id: r.id, amountPaise: fromDbPaise(r.amount), serviceName: r.serviceName, sourceId: r.sourceId, ...moneyOf(r) }));
}

/**
 * The visit's late-priced fee (a consultation-fee charge that priced a charge exception) when it is still to be collected:
 * a cash charge above zero, unpaid and unreversed. { id, amountPaise, payablePaise, discount, serviceName } or null.
 */
export async function unpaidLateFee(db, encounterId) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, c.amount_paise::text AS amount, s.name AS "serviceName", ${MONEY_COLUMNS}
      FROM charge c
      JOIN price_list p ON p.id = c.price_list_id
      JOIN billable_service s ON s.id = c.service_id
      ${MONEY_JOINS}
     WHERE c.encounter_id = ${encounterId}::uuid AND c.entry_type = 'CHARGE' AND c.source_type = 'OPD_CONSULTATION'
       AND p.payer_type = 'CASH' AND c.amount_paise > 0
       AND (EXISTS (SELECT 1 FROM charge_exception x WHERE x.charge_id = c.id)
            OR EXISTS (SELECT 1 FROM encounter e WHERE e.id = c.encounter_id AND e.type = 'EMERGENCY')) -- an emergency consultation is collected the same way
       AND NOT EXISTS (SELECT 1 FROM receipt_allocation a WHERE a.charge_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL')`;
  return r ? { id: r.id, amountPaise: fromDbPaise(r.amount), serviceName: r.serviceName, ...moneyOf(r) } : null;
}

/**
 * Writes the REVERSAL of the source's CHARGE row: the same patient, visit,
 * service, doctor, list, tariff, amount and date. The rows written (0 when the
 * source has no charge, such as an exception).
 */
export async function insertReversal(tx, sourceType, sourceId) {
  return tx.$executeRaw`
    INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, service_id, doctor_staff_id,
                        price_list_id, tariff_id, amount_paise, service_date, description, quantity)
    SELECT c.patient_id, c.encounter_id, c.source_type, c.source_id, 'REVERSAL', c.service_id, c.doctor_staff_id,
           c.price_list_id, c.tariff_id, c.amount_paise, c.service_date, c.description, c.quantity
      FROM charge c
     WHERE c.source_type = ${sourceType}::billing_charge_source AND c.source_id = ${sourceId}::uuid AND c.entry_type = 'CHARGE'`;
}

/**
 * The visit's statement rows: every charge and reversal (not exceptions: they
 * have no amount) with its service's name, its list's payer, and the receipt
 * that paid it, oldest first. A medicine (no service) is not on the OPD bill:
 * the inner join leaves it out, and receiptsOfVisit leaves out its receipts, so
 * the statement's identity (charged - reversed = paid + due + panel) holds.
 */
export async function statementLines(db, encounterId) {
  const rows = await db.$queryRaw`
    SELECT c.id::text AS "chargeId", c.source_type::text AS "sourceType", c.entry_type::text AS "entryType",
           s.name AS name, c.amount_paise::text AS amount, c.service_date::text AS "serviceDate",
           (p.payer_type = 'CASH') AS cash, r.receipt_no AS "receiptNo", a.amount_paise::text AS "paidAmount",
           (c.entry_type = 'CHARGE' AND EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL')) AS reversed,
           ${MONEY_COLUMNS}
      FROM charge c
      JOIN billable_service s ON s.id = c.service_id
      JOIN price_list p ON p.id = c.price_list_id
      LEFT JOIN receipt_allocation a ON a.charge_id = c.id
      LEFT JOIN receipt r ON r.id = a.receipt_id
      ${MONEY_JOINS}
     WHERE c.encounter_id = ${encounterId}::uuid
     ORDER BY c.created_at, c.entry_type, c.id`;
  return rows.map((r) => ({
    chargeId: r.chargeId,
    sourceType: r.sourceType,
    entryType: r.entryType,
    name: r.name,
    amountPaise: fromDbPaise(r.amount),
    serviceDate: r.serviceDate,
    cash: r.cash === true,
    receiptNo: r.receiptNo ?? null,
    paidPaise: r.paidAmount === null ? 0 : fromDbPaise(r.paidAmount),
    reversed: r.reversed === true,
    ...(r.entryType === "CHARGE" ? moneyOf(r) : { payablePaise: fromDbPaise(r.amount), discount: null, refund: null }),
  }));
}

/** The visit's receipts for fees and orders (not medicines), oldest first: [{ id, receiptNo, createdAt, mode, amountPaise }]. */
export async function receiptsOfVisit(db, encounterId) {
  const rows = await db.$queryRaw`
    SELECT id::text AS id, receipt_no AS "receiptNo", created_at AS "createdAt", mode::text AS mode, amount_paise::text AS amount
      FROM receipt r
     WHERE encounter_id = ${encounterId}::uuid
       AND EXISTS (SELECT 1 FROM receipt_allocation a JOIN charge c ON c.id = a.charge_id
                    WHERE a.receipt_id = r.id AND c.source_type <> 'PHARMACY_DISPENSE_LINE')
     ORDER BY created_at, id`;
  return rows.map((r) => ({ id: r.id, receiptNo: r.receiptNo, createdAt: r.createdAt.toISOString(), mode: r.mode, amountPaise: fromDbPaise(r.amount) }));
}

/** The CHARGE row of a source, or null: { id, patientId, encounterId, amountPaise }. */
export async function chargeOfSource(db, sourceType, sourceId) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, c.patient_id::text AS "patientId", c.encounter_id::text AS "encounterId", c.amount_paise::text AS amount
      FROM charge c WHERE c.source_type = ${sourceType}::billing_charge_source AND c.source_id = ${sourceId}::uuid AND c.entry_type = 'CHARGE'`;
  return r ? { id: r.id, patientId: r.patientId, encounterId: r.encounterId, amountPaise: fromDbPaise(r.amount) } : null;
}

/** Writes a credit against a charge (slice 20): one per checked return; the database (charge_credit_guard) checks it. Its id. */
export async function insertCredit(tx, c) {
  const row = await tx.chargeCredit.create({
    data: { chargeId: c.chargeId, patientId: c.patientId, encounterId: c.encounterId, returnId: c.returnId, units: c.units, amountPaise: toDbPaise(c.amountPaise) },
    select: { id: true },
  });
  return row.id;
}

/** The credits of an admission's charges: [{ returnId, units, amountPaise, at }], oldest first. */
export async function creditsOfAdmission(db, admissionId) {
  const rows = await db.$queryRaw`
    SELECT k.return_id::text AS "returnId", k.units, k.amount_paise::text AS amount, k.created_at AS at
      FROM charge_credit k JOIN admission a ON a.encounter_id = k.encounter_id WHERE a.id = ${admissionId}::uuid ORDER BY k.created_at, k.id`;
  return rows.map((r) => ({ returnId: r.returnId, units: r.units, amountPaise: fromDbPaise(r.amount), at: r.at.toISOString() }));
}
