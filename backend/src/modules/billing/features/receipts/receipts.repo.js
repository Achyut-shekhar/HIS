// Receipts and their allocations (tables receipt, receipt_allocation), both
// insert-only. Triggers (HIS12): receipt_guard (the writer's own OPEN
// session, the visit's patient), receipt_allocation_guard (a cash charge of
// the receipt's visit, for its amount; charge_id UNIQUE: paid once), and at
// commit receipt_balanced / receipt_allocation_balanced (the allocations add
// up to the receipt).
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

/** Writes the receipt (kind CHARGES unless `kind` says DEPOSIT); its id. */
export async function insertReceipt(tx, r) {
  const row = await tx.receipt.create({
    data: {
      receiptNo: r.receiptNo,
      cashierSessionId: r.cashierSessionId,
      patientId: r.patientId,
      encounterId: r.encounterId,
      kind: r.kind ?? "CHARGES",
      amountPaise: toDbPaise(r.amountPaise),
      mode: r.mode,
      reference: r.reference,
    },
    select: { id: true },
  });
  return row.id;
}

/** Allocates the receipt to each charge, for the charge's payable amount (its amount less its approved discount). */
export async function insertAllocations(tx, receiptId, charges) {
  await tx.receiptAllocation.createMany({
    data: charges.map((c) => ({ receiptId, chargeId: c.id, amountPaise: toDbPaise(c.payablePaise) })),
  });
}

/** The visit's latest receipt that paid its consultation fee, or null (order receipts are not the fee). */
export async function latestReceiptOfVisit(db, encounterId) {
  const [row] = await db.$queryRaw`
    SELECT r.id::text AS id FROM receipt r
     WHERE r.encounter_id = ${encounterId}::uuid
       AND EXISTS (SELECT 1 FROM receipt_allocation a JOIN charge c ON c.id = a.charge_id
                    WHERE a.receipt_id = r.id AND c.source_type = 'OPD_CONSULTATION')
     ORDER BY r.created_at DESC, r.id DESC LIMIT 1`;
  return row?.id ?? null;
}

/** The receipt as GET /billing/receipts/:id shows it, or null. */
export async function receiptView(db, id) {
  const [r] = await db.$queryRaw`
    SELECT r.id::text AS id, r.receipt_no AS "receiptNo", r.created_at AS "createdAt", r.amount_paise::text AS amount,
           r.mode::text AS mode, r.reference, r.kind::text AS kind, a.id::text AS "admissionId", a.admission_no AS "admissionNo",
           p.id::text AS "patientId", p.uhid, p.full_name AS "patientName",
           e.id::text AS "visitId", e.visit_no AS "visitNo", e.service_date::text AS "serviceDate",
           u.display_name AS "cashierName", s.counter_name AS "counterName"
      FROM receipt r
      JOIN patient p ON p.id = r.patient_id
      JOIN encounter e ON e.id = r.encounter_id
      LEFT JOIN admission a ON a.encounter_id = r.encounter_id
      JOIN cashier_session s ON s.id = r.cashier_session_id
      JOIN app_user u ON u.id = s.cashier_user_id
     WHERE r.id = ${id}::uuid`;
  if (!r) return null;
  const lines = await db.$queryRaw`
    SELECT a.charge_id::text AS "chargeId", coalesce(sv.name, c.description) AS "serviceName", a.amount_paise::text AS amount
      FROM receipt_allocation a
      JOIN charge c ON c.id = a.charge_id
      LEFT JOIN billable_service sv ON sv.id = c.service_id
     WHERE a.receipt_id = ${id}::uuid
     ORDER BY c.created_at, c.id`;
  return {
    id: r.id,
    receiptNo: r.receiptNo,
    createdAt: r.createdAt.toISOString(),
    amountPaise: fromDbPaise(r.amount),
    mode: r.mode,
    reference: r.reference,
    kind: r.kind,
    admission: r.admissionId === null ? null : { id: r.admissionId, admissionNo: r.admissionNo },
    patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
    visit: { id: r.visitId, visitNo: r.visitNo, serviceDate: r.serviceDate },
    // `name` is what the screens show; `serviceName` is kept for slice 3's readers.
    lines: lines.map((l) => ({ chargeId: l.chargeId, name: l.serviceName, serviceName: l.serviceName, amountPaise: fromDbPaise(l.amount) })),
    cashier: { displayName: r.cashierName },
    counterName: r.counterName,
  };
}
