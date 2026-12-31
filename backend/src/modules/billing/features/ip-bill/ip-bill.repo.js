// The inpatient bill's reads and writes (slice 24, D5 to D7): the admission's account read live from the ledger, the frozen bills with their lines, the
// receipts, refunds and discharge credit that belong to the account. Raw SQL (billing reads the admission, bed and encounter tables as it reads
// encounters; it never imports inpatient). Money is selected as text and converted with fromDbPaise / fromDbSignedPaise.
import { Prisma } from "@prisma/client";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";
import { fromDbSignedPaise } from "../../internal/signed-paise.js";

/** Whether the account may take a bill, a settlement, a refund or a credit: in the ward, or ended by LAMA, death, referral or absconding (not a discharge: its gate pass was issued). */
export const isBillable = (a) => a.status === "IN_WARD" || (a.status === "ENDED" && a.endKind !== null && a.endKind !== "DISCHARGED");

/**
 * The admission locked FOR UPDATE, then its encounter (the order ward dispensing uses): { id, status, patientId, encounterId, priceListId, payerType, admissionNo,
 * endKind (how it ended: DISCHARGED, LAMA, DEATH, REFERRED, ABSCONDED, or null), recordKind (the live LAMA, death, referral or absconding record, recorded or ended), billable }, or null.
 */
export async function lockAdmission(tx, id) {
  const [a] = await tx.$queryRaw`
    SELECT a.id::text AS id, a.admission_no AS "admissionNo", a.status::text AS status, a.patient_id::text AS "patientId", a.encounter_id::text AS "encounterId",
           e.price_list_id::text AS "priceListId", pl.payer_type::text AS "payerType",
           (SELECT x.kind::text FROM admission_end x WHERE x.admission_id = a.id) AS "endKind",
           (SELECT r.kind FROM ip_end_record r WHERE r.admission_id = a.id AND r.status IN ('RECORDED', 'ENDED')) AS "recordKind"
      FROM admission a JOIN encounter e ON e.id = a.encounter_id JOIN price_list pl ON pl.id = e.price_list_id
     WHERE a.id = ${id}::uuid FOR UPDATE OF a`;
  if (!a) return null;
  await tx.$queryRaw`SELECT 1 FROM encounter WHERE id = ${a.encounterId}::uuid FOR UPDATE`;
  return { ...a, billable: isBillable(a) };
}

/** The admission as the bill account heads it (patient, department, the bed it is in or was last in), or null. No lock. */
export async function accountHead(db, id) {
  const [r] = await db.$queryRaw`
    SELECT a.id::text AS id, a.admission_no AS "admissionNo", a.status::text AS status, a.encounter_id::text AS "encounterId", a.patient_id::text AS "patientId",
           p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated",
           d.id::text AS "departmentId", d.name AS "departmentName",
           e.price_list_id::text AS "priceListId", pl.name AS "priceListName", pl.payer_type::text AS "payerType",
           u.id::text AS "unitId", u.name AS "unitName", b.id::text AS "bedId", b.code AS "bedCode",
           (SELECT x.kind::text FROM admission_end x WHERE x.admission_id = a.id) AS "endKind",
           (SELECT r.kind FROM ip_end_record r WHERE r.admission_id = a.id AND r.status IN ('RECORDED', 'ENDED')) AS "recordKind"
      FROM admission a
      JOIN patient p ON p.id = a.patient_id
      JOIN department d ON d.id = a.department_id
      JOIN encounter e ON e.id = a.encounter_id
      JOIN price_list pl ON pl.id = e.price_list_id
      LEFT JOIN LATERAL (SELECT s.bed_id FROM bed_stay s WHERE s.admission_id = a.id AND s.voided_at IS NULL ORDER BY s.started_at DESC LIMIT 1) ls ON TRUE
      LEFT JOIN bed b ON b.id = ls.bed_id
      LEFT JOIN unit u ON u.id = b.unit_id
     WHERE a.id = ${id}::uuid`;
  return r ?? null;
}

/** Whether the admission exists (and its status), no lock. */
export async function statusOf(db, id) {
  const [r] = await db.$queryRaw`SELECT status::text AS status FROM admission WHERE id = ${id}::uuid`;
  return r?.status ?? null;
}

/**
 * The ledger of the visit as bill lines, oldest first: every charge row (a charge, then its reversal) and every medicine return credit, each with its
 * service's name, its department's code (the category of an ordered test) and the amount. `amount` is the row's own amount (positive).
 */
export async function ledgerRows(db, encounterId) {
  const charges = await db.$queryRaw`
    SELECT c.id::text AS id, c.entry_type::text AS "entryType", c.source_type::text AS "sourceType", c.service_date::text AS "serviceDate",
           c.amount_paise::text AS amount, c.quantity, c.description, sv.name AS "serviceName", dep.code::text AS "departmentCode",
           c.created_at AS "createdAt"
      FROM charge c LEFT JOIN billable_service sv ON sv.id = c.service_id LEFT JOIN department dep ON dep.id = sv.department_id
     WHERE c.encounter_id = ${encounterId}::uuid
     ORDER BY c.service_date, c.created_at, c.id`;
  const credits = await db.$queryRaw`
    SELECT k.id::text AS id, k.units, k.amount_paise::text AS amount, c.service_date::text AS "serviceDate", c.source_type::text AS "sourceType",
           c.description, sv.name AS "serviceName", dep.code::text AS "departmentCode", k.created_at AS "createdAt"
      FROM charge_credit k JOIN charge c ON c.id = k.charge_id LEFT JOIN billable_service sv ON sv.id = c.service_id LEFT JOIN department dep ON dep.id = sv.department_id
     WHERE k.encounter_id = ${encounterId}::uuid
     ORDER BY k.created_at, k.id`;
  return {
    charges: charges.map((c) => ({ ...c, amountPaise: fromDbPaise(c.amount) })),
    credits: credits.map((c) => ({ ...c, amountPaise: fromDbPaise(c.amount) })),
  };
}

/** The charge ids of the visit that were reversed (a REVERSAL row exists for the same source). */
export async function reversedChargeIds(db, encounterId) {
  const rows = await db.$queryRaw`
    SELECT c.id::text AS id FROM charge c
     WHERE c.encounter_id = ${encounterId}::uuid AND c.entry_type = 'CHARGE'
       AND EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL')`;
  return new Set(rows.map((r) => r.id));
}

/** The approved discounts on the visit's charges that are not reversed (sum of amount - payable), in paise. */
export async function discountsPaise(db, encounterId) {
  const [r] = await db.$queryRaw`
    SELECT coalesce(sum(c.amount_paise - charge_payable_paise(c.id)), 0)::text AS paise
      FROM charge c
     WHERE c.encounter_id = ${encounterId}::uuid AND c.entry_type = 'CHARGE'
       AND NOT EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL')`;
  return fromDbPaise(r.paise);
}

/** The money of the account as the database computes it: net charges, deposits (gross), settlements, deposit refunds paid and requested but unpaid, the balance. */
export async function moneyRow(db, admissionId, encounterId) {
  const [r] = await db.$queryRaw`
    SELECT admission_net_charges_paise(${admissionId}::uuid)::text AS net, admission_balance_paise(${admissionId}::uuid)::text AS balance,
           coalesce((SELECT sum(x.amount_paise) FROM receipt x WHERE x.encounter_id = ${encounterId}::uuid AND x.kind = 'DEPOSIT'), 0)::text AS deposits,
           coalesce((SELECT sum(x.amount_paise) FROM receipt x WHERE x.encounter_id = ${encounterId}::uuid AND x.kind = 'SETTLEMENT'), 0)::text AS settlements,
           coalesce((SELECT sum(f.amount_paise) FROM billing_refund f JOIN receipt x ON x.id = f.receipt_id
                      WHERE x.encounter_id = ${encounterId}::uuid AND x.kind::text IN ('DEPOSIT', 'SETTLEMENT') AND f.charge_id IS NULL AND f.status = 'PAID'), 0)::text AS "refundsPaid",
           coalesce((SELECT sum(f.amount_paise) FROM billing_refund f JOIN receipt x ON x.id = f.receipt_id
                      WHERE x.encounter_id = ${encounterId}::uuid AND x.kind::text IN ('DEPOSIT', 'SETTLEMENT') AND f.charge_id IS NULL AND f.status IN ('PENDING', 'APPROVED')
                        AND (f.final_bill_id IS NULL OR EXISTS (SELECT 1 FROM ip_bill fb WHERE fb.id = f.final_bill_id AND fb.status = 'LIVE'))), 0)::text AS "refundsRequested"`;
  return {
    netChargesPaise: fromDbPaise(r.net),
    balancePaise: fromDbSignedPaise(r.balance),
    depositsPaise: fromDbPaise(r.deposits),
    settlementsPaise: fromDbPaise(r.settlements),
    depositRefundsPaidPaise: fromDbPaise(r.refundsPaid),
    depositRefundsRequestedUnpaidPaise: fromDbPaise(r.refundsRequested),
  };
}

/** The deposit and settlement receipts of the admission, oldest first. */
export async function receiptsOf(db, encounterId) {
  const rows = await db.$queryRaw`
    SELECT r.id::text AS id, r.receipt_no AS number, r.kind::text AS kind, r.amount_paise::text AS amount, r.mode::text AS mode, r.created_at AS "receivedAt",
           his_user_staff_id(r.created_by_id)::text AS "staffId", his_user_staff_name(r.created_by_id) AS "staffName", u.display_name AS "userName"
      FROM receipt r JOIN app_user u ON u.id = r.created_by_id
     WHERE r.encounter_id = ${encounterId}::uuid AND r.kind IN ('DEPOSIT', 'SETTLEMENT')
     ORDER BY r.created_at, r.id`;
  return rows.map((r) => ({ id: r.id, number: r.number, kind: r.kind, amountPaise: fromDbPaise(r.amount), mode: r.mode, receivedAt: r.receivedAt.toISOString(), receivedBy: { staffId: r.staffId ?? null, fullName: r.staffName ?? r.userName } }));
}

/** The refunds of the admission's deposit and settlement receipts (all statuses), oldest first: { id, status, amountPaise, number, finalBillId, receiptId }. */
export async function refundsOf(db, encounterId) {
  const rows = await db.$queryRaw`
    SELECT f.id::text AS id, f.status::text AS status, f.amount_paise::text AS amount, f.refund_no AS number, f.final_bill_id::text AS "finalBillId", f.receipt_id::text AS "receiptId"
      FROM billing_refund f JOIN receipt r ON r.id = f.receipt_id
     WHERE r.encounter_id = ${encounterId}::uuid AND r.kind::text IN ('DEPOSIT', 'SETTLEMENT') AND f.charge_id IS NULL
     ORDER BY f.created_at, f.id`;
  return rows.map((r) => ({ id: r.id, status: r.status, amountPaise: fromDbPaise(r.amount), number: r.number, finalBillId: r.finalBillId, receiptId: r.receiptId }));
}

/**
 * The receipts a credit is refunded from, in the order SE20 gives: the deposit receipts oldest first, then the settlement receipts oldest first, each with the part
 * it still has to refund (its amount less its live refunds): [{ id, kind: DEPOSIT | SETTLEMENT, unrefundedPaise }]. The same room the database checks (billing_refund_guard).
 */
export async function refundableReceipts(db, encounterId) {
  const rows = await db.$queryRaw`
    SELECT r.id::text AS id, r.kind::text AS kind,
           greatest(0, r.amount_paise - coalesce((SELECT sum(f.amount_paise) FROM billing_refund f WHERE f.receipt_id = r.id AND f.charge_id IS NULL
                                  AND f.status <> 'REJECTED' AND f.status <> 'WITHDRAWN'
                                  AND (f.status = 'PAID' OR f.final_bill_id IS NULL OR EXISTS (SELECT 1 FROM ip_bill fb WHERE fb.id = f.final_bill_id AND fb.status = 'LIVE'))), 0))::text AS unrefunded
      FROM receipt r WHERE r.encounter_id = ${encounterId}::uuid AND r.kind::text IN ('DEPOSIT', 'SETTLEMENT')
     ORDER BY (r.kind::text = 'SETTLEMENT'), r.created_at, r.id`;
  return rows.map((r) => ({ id: r.id, kind: r.kind, unrefundedPaise: fromDbPaise(r.unrefunded) }));
}

/** The number of unresolved charge exceptions of the visit that still stand (the item or visit not cancelled after them: the stale ones are left out). */
export async function unresolvedExceptions(db, encounterId) {
  const [r] = await db.$queryRaw`
    SELECT count(*)::int AS n FROM charge_exception x
     WHERE x.encounter_id = ${encounterId}::uuid AND x.resolved_at IS NULL
       AND NOT (x.source_type = 'OPD_ORDER_ITEM' AND EXISTS (SELECT 1 FROM clinical_order_item i WHERE i.id = x.source_id AND i.status = 'CANCELLED'))`;
  return r.n;
}

// ---- Bills
const BILL_COLUMNS = Prisma.sql`
  b.id::text AS id, b.number, b.kind, b.status, b.admission_id::text AS "admissionId", b.made_at AS "madeAt", b.billed_through::text AS "billedThrough",
  b.charges_paise::text AS charges, b.reversals_paise::text AS reversals, b.credits_paise::text AS credits, b.discounts_paise::text AS discounts, b.concessions_paise::text AS concessions,
  b.net_charges_paise::text AS net, b.deposits_paise::text AS deposits, b.settlements_paise::text AS settlements, b.deposit_refunds_paid_paise::text AS "refundsPaid",
  b.balance_paise::text AS balance, b.reason, b.price_list_id::text AS "priceListId", pl.name AS "priceListName", pl.payer_type::text AS "payerType",
  b.package_price_paise::text AS "packagePrice", b.covered_paise::text AS covered, b.admission_package_id::text AS "admissionPackageId", b.package_snapshot AS "packageSnapshot",
  his_user_staff_id(b.created_by_id)::text AS "madeByStaffId", coalesce(his_user_staff_name(b.created_by_id), u.display_name) AS "madeByName",
  ip_bill_is_current(b.id) AS current, b.created_by_id::text AS "madeById",
  (SELECT hospital_date(coalesce(a.ward_arrived_at, a.started_at))::text FROM admission a WHERE a.id = b.admission_id) AS "stayStartedOn",
  (SELECT n.id::text FROM ip_bill n WHERE n.supersedes_id = b.id) AS "supersededById", (SELECT n.number FROM ip_bill n WHERE n.supersedes_id = b.id) AS "supersededByNumber"`;
const BILL_FROM = Prisma.sql`FROM ip_bill b JOIN price_list pl ON pl.id = b.price_list_id JOIN app_user u ON u.id = b.created_by_id`;

const toBill = (r) => ({
  id: r.id,
  number: r.number,
  kind: r.kind,
  status: r.status,
  admissionId: r.admissionId,
  madeAt: r.madeAt.toISOString(),
  madeById: r.madeById,
  stayStartedOn: r.stayStartedOn,
  madeBy: { staffId: r.madeByStaffId ?? null, fullName: r.madeByName },
  billedThrough: r.billedThrough,
  chargesPaise: fromDbPaise(r.charges),
  reversalsPaise: fromDbPaise(r.reversals),
  creditsPaise: fromDbPaise(r.credits),
  discountsPaise: fromDbPaise(r.discounts),
  concessionsPaise: fromDbPaise(r.concessions),
  packagePricePaise: fromDbPaise(r.packagePrice),
  coveredPaise: fromDbPaise(r.covered),
  admissionPackageId: r.admissionPackageId,
  packageSnapshot: r.packageSnapshot ?? null,
  netChargesPaise: fromDbPaise(r.net),
  depositsPaise: fromDbPaise(r.deposits),
  settlementsPaise: fromDbPaise(r.settlements),
  depositRefundsPaidPaise: fromDbPaise(r.refundsPaid),
  balancePaise: fromDbSignedPaise(r.balance),
  reason: r.reason,
  priceList: { id: r.priceListId, name: r.priceListName },
  payerKind: r.payerType === "CASH" ? "CASH" : "PANEL",
  current: r.current === true,
  supersededBy: r.supersededById ? { id: r.supersededById, number: r.supersededByNumber } : null,
});

/** The admission's bills, newest first (interim and final), as BillHead rows. */
export async function billsOf(db, admissionId) {
  const rows = await db.$queryRaw`SELECT ${BILL_COLUMNS} ${BILL_FROM} WHERE b.admission_id = ${admissionId}::uuid ORDER BY b.made_at DESC, b.id DESC`;
  return rows.map(toBill);
}

/** One bill by id, or null. */
export async function billById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${BILL_COLUMNS} ${BILL_FROM} WHERE b.id = ${id}::uuid`;
  return r ? toBill(r) : null;
}

/** The live final bill of the admission locked FOR UPDATE: { id, number, billedThrough }, or null. */
export async function lockLiveFinal(tx, admissionId) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, number, billed_through::text AS "billedThrough", ip_bill_is_current(id) AS current
      FROM ip_bill WHERE admission_id = ${admissionId}::uuid AND kind = 'FINAL' AND status = 'LIVE' FOR UPDATE`;
  return r ?? null;
}

/** The live final bill without a lock, or null. */
export async function liveFinal(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id, number, billed_through::text AS "billedThrough", ip_bill_is_current(id) AS current
      FROM ip_bill WHERE admission_id = ${admissionId}::uuid AND kind = 'FINAL' AND status = 'LIVE'`;
  return r ?? null;
}

/**
 * The patient, IP number and payer of a credit's admission, for the approver's Review: { patient: { fullName, uhid }, ipNo, payer: { kind, priceList: { name } },
 * insuranceCase: { caseId, payerName, finalApprovalReference, finalApprovedPaise, payerPartPaise, patientPartPaise } | null } (the case box only for a credit proposed from an insurance case).
 */
export async function creditContext(db, creditId) {
  const [r] = await db.$queryRaw`
    SELECT p.full_name AS "fullName", p.uhid, a.admission_no AS "ipNo", pl.name AS "priceListName", pl.payer_type::text AS "payerType",
           c.case_id::text AS "caseId", c.final_approval_reference AS "finalReference", c.amount_paise::text AS "amount",
           ic.final_approved_paise::text AS "finalApproved", cpl.name AS "casePayerName", b.net_charges_paise::text AS "netCharges"
      FROM ip_discharge_credit c JOIN admission a ON a.id = c.admission_id JOIN patient p ON p.id = a.patient_id
      JOIN encounter e ON e.id = a.encounter_id JOIN price_list pl ON pl.id = e.price_list_id
      LEFT JOIN ins_case ic ON ic.id = c.case_id LEFT JOIN price_list cpl ON cpl.id = ic.price_list_id LEFT JOIN ip_bill b ON b.id = c.final_bill_id
     WHERE c.id = ${creditId}::uuid`;
  if (!r) return null;
  const payerPartPaise = fromDbPaise(r.amount);
  return {
    patient: { fullName: r.fullName, uhid: r.uhid },
    ipNo: r.ipNo,
    payer: { kind: r.payerType === "CASH" ? "CASH" : "PANEL", priceList: { name: r.priceListName } },
    insuranceCase: r.caseId
      ? {
          caseId: r.caseId,
          payerName: r.casePayerName,
          finalApprovalReference: r.finalReference,
          finalApprovedPaise: fromDbPaise(r.finalApproved),
          payerPartPaise,
          patientPartPaise: Math.max(0, fromDbSignedPaise(r.netCharges) - payerPartPaise),
        }
      : null,
  };
}

/** The lines of a bill, in the order they were written. */
export async function linesOf(db, billId) {
  const rows = await db.$queryRaw`
    SELECT id::text AS id, charge_id::text AS "chargeId", service_date::text AS date, category, kind, description, quantity,
           unit_price_paise::text AS "unitPrice", amount_paise::text AS amount, covered_paise::text AS covered
      FROM ip_bill_line WHERE bill_id = ${billId}::uuid ORDER BY line_no`;
  return rows.map((l) => ({
    id: l.id,
    chargeId: l.chargeId,
    date: l.date,
    category: l.category,
    kind: l.kind,
    description: l.description,
    quantity: l.quantity,
    unitPricePaise: l.unitPrice === null ? null : fromDbPaise(l.unitPrice),
    amountPaise: fromDbSignedPaise(l.amount),
    coveredPaise: fromDbPaise(l.covered),
  }));
}

/** Writes the bill header (its guard checks the snapshot against the ledger); its id. */
export async function insertBill(tx, b) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_bill (number, kind, admission_id, patient_id, encounter_id, price_list_id, billed_through, charges_paise, reversals_paise, credits_paise, discounts_paise, concessions_paise,
                         net_charges_paise, deposits_paise, settlements_paise, deposit_refunds_paid_paise, balance_paise, supersedes_id, reason,
                         package_price_paise, covered_paise, admission_package_id, package_snapshot)
    VALUES (${b.number}, ${b.kind}, ${b.admissionId}::uuid, ${b.patientId}::uuid, ${b.encounterId}::uuid, ${b.priceListId}::uuid, ${b.billedThrough}::date,
            ${toDbPaise(b.chargesPaise)}, ${toDbPaise(b.reversalsPaise)}, ${toDbPaise(b.creditsPaise)}, ${toDbPaise(b.discountsPaise)}, ${toDbPaise(b.concessionsPaise ?? 0)}, ${toDbPaise(b.netChargesPaise)},
            ${toDbPaise(b.depositsPaise)}, ${toDbPaise(b.settlementsPaise)}, ${toDbPaise(b.depositRefundsPaidPaise)}, ${BigInt(b.balancePaise)},
            ${b.supersedesId}::uuid, ${b.reason},
            ${toDbPaise(b.packagePricePaise)}, ${toDbPaise(b.coveredPaise)}, ${b.admissionPackageId}::uuid, ${b.packageSnapshot === null ? null : JSON.stringify(b.packageSnapshot)}::jsonb)
    RETURNING id::text AS id`;
  return r.id;
}

/** Writes the lines of a bill in one statement (lineNo from 1, in the given order). */
export async function insertLines(tx, billId, lines) {
  if (lines.length === 0) return;
  const values = lines.map(
    (l, i) =>
      Prisma.sql`(${billId}::uuid, ${i + 1}, ${l.chargeId}::uuid, ${l.creditId}::uuid, ${l.concessionId ?? null}::uuid, ${l.date}::date, ${l.category}, ${l.kind}, ${l.description}, ${l.quantity},
                  ${l.unitPricePaise === null ? null : toDbPaise(l.unitPricePaise)}, ${BigInt(l.amountPaise)}, ${toDbPaise(l.coveredPaise ?? 0)})`,
  );
  await tx.$executeRaw`
    INSERT INTO ip_bill_line (bill_id, line_no, charge_id, credit_id, concession_id, service_date, category, kind, description, quantity, unit_price_paise, amount_paise, covered_paise)
    VALUES ${Prisma.join(values)}`;
}

/** LIVE -> SUPERSEDED for a final bill (the successor is written in the same transaction); the rows changed. */
export function supersede(tx, id) {
  return tx.$executeRaw`UPDATE ip_bill SET status = 'SUPERSEDED', version = version + 1 WHERE id = ${id}::uuid AND kind = 'FINAL' AND status = 'LIVE'`;
}

// ---- The discharge credit
const CREDIT_COLUMNS = Prisma.sql`
  c.id::text AS id, c.admission_id::text AS "admissionId", c.final_bill_id::text AS "finalBillId", c.amount_paise::text AS amount, c.reason, c.payer_reference AS "payerReference",
  c.note, c.status, c.version, c.created_at AS "createdAt", b.number AS "billNumber", b.status AS "billStatus", ip_bill_is_current(b.id) AS "billCurrent",
  his_user_staff_id(c.created_by_id)::text AS "proposedByStaffId", coalesce(his_user_staff_name(c.created_by_id), u.display_name) AS "proposedByName",
  ar.id::text AS "approvalRequestId", ar.decided_by_id::text AS "decidedById", his_user_staff_id(ar.decided_by_id)::text AS "decidedByStaffId",
  coalesce(his_user_staff_name(ar.decided_by_id), du.display_name) AS "decidedByName"`;
const CREDIT_FROM = Prisma.sql`
  FROM ip_discharge_credit c JOIN ip_bill b ON b.id = c.final_bill_id JOIN app_user u ON u.id = c.created_by_id
  LEFT JOIN approval_request ar ON ar.kind = 'billing.discharge_credit' AND ar.subject_id = c.id
  LEFT JOIN app_user du ON du.id = ar.decided_by_id`;

const toCredit = (r) => ({
  id: r.id,
  admissionId: r.admissionId,
  finalBillId: r.finalBillId,
  finalBill: { id: r.finalBillId, number: r.billNumber, status: r.billStatus, current: r.billCurrent === true },
  amountPaise: fromDbPaise(r.amount),
  reason: r.reason,
  payerReference: r.payerReference,
  note: r.note,
  status: r.status,
  version: r.version,
  createdAt: r.createdAt.toISOString(),
  proposedBy: { staffId: r.proposedByStaffId ?? null, fullName: r.proposedByName },
  decidedBy: r.decidedById ? { staffId: r.decidedByStaffId ?? null, fullName: r.decidedByName } : null,
  approvalRequestId: r.approvalRequestId ?? null,
});

/** The credit bound to this final bill that is pending or approved, or the latest decided one when none is live; null without any. */
export async function creditOfBill(db, finalBillId) {
  const [r] = await db.$queryRaw`
    SELECT ${CREDIT_COLUMNS} ${CREDIT_FROM} WHERE c.final_bill_id = ${finalBillId}::uuid
     ORDER BY (c.status IN ('PENDING', 'APPROVED')) DESC, c.created_at DESC LIMIT 1`;
  return r ? toCredit(r) : null;
}

/** One credit by id, or null (the approval kind's reader). */
export async function creditById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${CREDIT_COLUMNS} ${CREDIT_FROM} WHERE c.id = ${id}::uuid`;
  return r ? toCredit(r) : null;
}

/** The credit row locked FOR UPDATE: { id, admissionId, status, finalBillId, amountPaise, encounterId }, or null. */
export async function lockCredit(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT c.id::text AS id, c.admission_id::text AS "admissionId", c.status, c.final_bill_id::text AS "finalBillId", c.amount_paise::text AS amount, a.encounter_id::text AS "encounterId"
      FROM ip_discharge_credit c JOIN admission a ON a.id = c.admission_id WHERE c.id = ${id}::uuid FOR UPDATE OF c`;
  return r ? { ...r, amountPaise: fromDbPaise(r.amount) } : null;
}

/** The encounter of a credit (no lock), or null: the approval kind locks the visit before the credit row. */
export async function admissionOfCredit(db, id) {
  const [r] = await db.$queryRaw`SELECT c.admission_id::text AS "admissionId" FROM ip_discharge_credit c WHERE c.id = ${id}::uuid`;
  return r?.admissionId ?? null;
}

export async function insertCredit(tx, c) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_discharge_credit (admission_id, patient_id, final_bill_id, amount_paise, reason, payer_reference, note, case_id, final_approval_reference)
    VALUES (${c.admissionId}::uuid, ${c.patientId}::uuid, ${c.finalBillId}::uuid, ${toDbPaise(c.amountPaise)}, ${c.reason}, ${c.payerReference}, ${c.note}, ${c.caseId ?? null}::uuid, ${c.finalApprovalReference ?? null})
    RETURNING id::text AS id`;
  return r.id;
}

/** PENDING -> a decided status (the request says so); the rows changed. */
export function setCreditStatus(tx, { id, status }) {
  return tx.$executeRaw`UPDATE ip_discharge_credit SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

/** The pending or approved credit of a final bill: { id, approvalRequestId } or null. */
export async function liveCreditOfBill(db, finalBillId) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, ar.id::text AS "approvalRequestId" FROM ip_discharge_credit c
      LEFT JOIN approval_request ar ON ar.kind = 'billing.discharge_credit' AND ar.subject_id = c.id
     WHERE c.final_bill_id = ${finalBillId}::uuid AND c.status IN ('PENDING', 'APPROVED')`;
  return r ?? null;
}

/** Whether a refund of the deposit left over exists for this final bill (pending, approved or paid). */
export async function refundRequestedFor(db, finalBillId) {
  const [r] = await db.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM billing_refund f WHERE f.final_bill_id = ${finalBillId}::uuid AND f.status <> 'REJECTED' AND f.status <> 'WITHDRAWN') AS yes`;
  return r.yes === true;
}

/** Whether a gate pass has been issued for the admission (one that is not void): the inpatient function, false until the table exists. */
export async function gatePassIssued(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT ip_gate_pass_issued(${admissionId}::uuid) AS yes`;
  return r.yes === true;
}

// ---- Search
const likeOf = (text) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The bill accounts: admissions IN_WARD (and, once the end exists, ended ones), by IP number, UHID or name. `status`: IN_WARD, ENDED or ALL. */
export function searchRows(db, { text, status, limit, offset, interimToday = false }) {
  // Slice 28 (E6): only admissions with an interim bill dated today (hospital date), whoever made it.
  const interim = interimToday ? Prisma.sql`AND EXISTS (SELECT 1 FROM ip_bill ib WHERE ib.admission_id = a.id AND ib.kind = 'INTERIM' AND hospital_date(ib.made_at) = hospital_today())` : Prisma.empty;
  const match = text === undefined ? Prisma.empty : Prisma.sql`AND (a.admission_no = upper(${text}) OR p.uhid = upper(${text}) OR p.full_name ILIKE ${likeOf(text)})`;
  const only =
    status === "IN_WARD" ? Prisma.sql`a.status::text = 'IN_WARD'` : status === "ENDED" ? Prisma.sql`a.status::text = 'ENDED'` : Prisma.sql`a.status::text IN ('IN_WARD', 'ENDED')`;
  return db.$queryRaw`
    SELECT a.id::text AS "admissionId", a.admission_no AS "ipNo", a.status::text AS status, p.id::text AS "patientId", p.uhid, p.full_name AS "patientName",
           d.id::text AS "departmentId", d.name AS "departmentName", u.id::text AS "unitId", u.name AS "unitName", b.id::text AS "bedId", b.code AS "bedCode",
           pl.payer_type::text AS "payerType", admission_balance_paise(a.id)::text AS balance,
           fb.id::text AS "finalBillId", fb.number AS "finalBillNumber", (fb.id IS NOT NULL AND ip_bill_is_current(fb.id)) AS "finalBillCurrent"
      FROM admission a
      JOIN patient p ON p.id = a.patient_id
      JOIN department d ON d.id = a.department_id
      JOIN encounter e ON e.id = a.encounter_id
      JOIN price_list pl ON pl.id = e.price_list_id
      LEFT JOIN LATERAL (SELECT s.bed_id FROM bed_stay s WHERE s.admission_id = a.id AND s.voided_at IS NULL ORDER BY s.started_at DESC LIMIT 1) ls ON TRUE
      LEFT JOIN bed b ON b.id = ls.bed_id
      LEFT JOIN unit u ON u.id = b.unit_id
      LEFT JOIN ip_bill fb ON fb.admission_id = a.id AND fb.kind = 'FINAL' AND fb.status = 'LIVE'
     WHERE ${only} ${match} ${interim}
     ORDER BY a.status::text, a.admission_no DESC, a.id
     LIMIT ${limit} OFFSET ${offset}`;
}

// ---- Concessions (slice 28)
/**
 * The approved concessions of the admission as bill lines, in the order they were decided, cut at what the admission applies now (ip_concession_applied_paise: a reversal after an
 * approval can leave the approved total above what is owed; the rest is not applied): [{ id, amountPaise (applied), reasonName, decidedOn }]. Nothing is listed for an applied 0.
 */
export async function concessionLines(db, admissionId) {
  const rows = await db.$queryRaw`
    SELECT q.id::text AS id, q.amount_paise::text AS amount, r.name AS "reasonName", (q.decided_at AT TIME ZONE 'Asia/Kolkata')::date::text AS "decidedOn"
      FROM ip_concession q JOIN billing_discount_reason r ON r.code = q.reason_code
     WHERE q.admission_id = ${admissionId}::uuid AND q.status = 'APPROVED' ORDER BY q.decided_at, q.id`;
  const [a] = await db.$queryRaw`SELECT ip_concession_applied_paise(${admissionId}::uuid)::text AS applied`;
  let left = fromDbPaise(a.applied);
  const out = [];
  for (const q of rows) {
    const take = Math.min(left, fromDbPaise(q.amount));
    if (take <= 0) continue;
    left -= take;
    out.push({ id: q.id, amountPaise: take, reasonName: q.reasonName, decidedOn: q.decidedOn });
  }
  return out;
}

// ---- The interim bill on the set day (slice 28, E6)
/** The admissions in the ward with the hospital date their stay started (the ward arrival, else the start) and the date of their latest interim bill (anyone's, null when none). */
export async function interimCandidates(db) {
  return db.$queryRaw`
    SELECT a.id::text AS "admissionId", hospital_date(coalesce(a.ward_arrived_at, a.started_at))::text AS "stayStartedOn",
           (SELECT max(hospital_date(b.made_at))::text FROM ip_bill b WHERE b.admission_id = a.id AND b.kind = 'INTERIM') AS "lastInterimOn"
      FROM admission a WHERE a.status = 'IN_WARD' ORDER BY a.admission_no`;
}

/** The same two dates for one admission, read under its lock: { stayStartedOn, lastInterimOn }. */
export async function interimFacts(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT hospital_date(coalesce(a.ward_arrived_at, a.started_at))::text AS "stayStartedOn",
           (SELECT max(hospital_date(b.made_at))::text FROM ip_bill b WHERE b.admission_id = a.id AND b.kind = 'INTERIM') AS "lastInterimOn"
      FROM admission a WHERE a.id = ${admissionId}::uuid`;
  return r;
}
