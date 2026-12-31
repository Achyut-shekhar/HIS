// What an admission has deposited and what it still owes, read from the database in one place (slice 16, AD3 to AD5): the deposits
// (deposit receipts less deposit refunds paid: the database's inpatient_deposit_paise), the minimum of the admission's planning bed class,
// the waiver, and the balance (admission_balance_paise: deposits less refunds paid less net charges). The admission page, the allotment
// check, the cashier's deposit screen and the low-balance list all read through here (inpatient re-exports depositStateOf and planningRule).
// Billing reads the admission, bed and deposit-rule tables with raw SQL as it reads encounters; it never imports inpatient.
import { inpatientBalancePaise } from "@his/shared/discharge-rules";
import { depositStatus, isLowBalance } from "@his/shared/inpatient-rules";
import { fromDbPaise } from "#platform/db/money.js";
import { fromDbSignedPaise } from "./signed-paise.js";

/** { classId, classCode, className, minimumPaise, lowBalancePaise } of the admission's planning class (open stay, else latest estimate, else the requested type), or null without a deposit rule. */
export async function planningRule(db, admissionId) {
  const [row] = await db.$queryRaw`
    SELECT bc.id::text AS "classId", bc.code::text AS "classCode", bc.name AS "className", r.minimum_paise AS "minimumPaise", r.low_balance_paise AS "lowBalancePaise"
      FROM admission a
      JOIN bed_class bc ON bc.id = COALESCE(
             (SELECT b.bed_class_id FROM bed_stay s JOIN bed b ON b.id = s.bed_id WHERE s.admission_id = a.id AND s.ended_at IS NULL AND s.voided_at IS NULL),
             (SELECT c.id FROM admission_estimate e JOIN bed_class c ON c.code = e.bed_class WHERE e.admission_id = a.id ORDER BY e.version_no DESC LIMIT 1),
             (SELECT c.id FROM bed_class c WHERE c.code = a.requested_ward_type))
      LEFT JOIN deposit_rule r ON r.bed_class_id = bc.id
     WHERE a.id = ${admissionId}::uuid`;
  if (!row || row.minimumPaise === null) return null;
  return {
    classId: row.classId,
    classCode: row.classCode,
    className: row.className,
    minimumPaise: fromDbPaise(row.minimumPaise),
    lowBalancePaise: fromDbPaise(row.lowBalancePaise),
  };
}

/** The admission's deposits in paise: deposit receipts less deposit refunds paid. */
export async function depositedPaise(db, admissionId) {
  const [row] = await db.$queryRaw`SELECT inpatient_deposit_paise(${admissionId}::uuid) AS paise`;
  return fromDbPaise(row.paise);
}

/** The waiver the status counts: the newest one that is not rejected or withdrawn, or null. */
export async function currentWaiver(db, admissionId) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, status::text AS status, reason, amount_paise AS "amountPaise" FROM deposit_waiver
     WHERE admission_id = ${admissionId}::uuid AND status IN ('PENDING', 'APPROVED') ORDER BY created_at DESC LIMIT 1`;
  return row ? { ...row, amountPaise: fromDbPaise(row.amountPaise) } : null;
}

/** The status and shortfall for a class minimum and what is deposited, given the live waiver ({ status, amountPaise } or null). Pure. */
export function statusFor({ payerKind, isEmergency, minimumPaise, depositedPaise: deposited, waiver }) {
  const shortBy = Math.max(0, minimumPaise - deposited);
  const waiverFlag = waiver === null ? null : waiver.status === "APPROVED" ? (waiver.amountPaise >= shortBy ? "APPROVED" : null) : "PENDING";
  return depositStatus({ payerKind, isEmergency, minimumPaise, depositedPaise: deposited, waiver: waiverFlag });
}

/**
 * DepositState ({ status, minimumPaise, depositedPaise, shortByPaise, waiver, bedClass, lowBalancePaise }) of the admission, or null when
 * its class has no deposit rule. `a` is { id, payerKind, isEmergency }.
 */
export async function depositStateOf(db, a) {
  const [rule, deposited, waiver] = await Promise.all([planningRule(db, a.id), depositedPaise(db, a.id), currentWaiver(db, a.id)]);
  if (!rule) return null;
  const { status, shortByPaise } = statusFor({ payerKind: a.payerKind, isEmergency: a.isEmergency, minimumPaise: rule.minimumPaise, depositedPaise: deposited, waiver });
  return {
    status,
    minimumPaise: rule.minimumPaise,
    depositedPaise: deposited,
    shortByPaise,
    waiver: waiver === null ? null : { id: waiver.id, status: waiver.status, reason: waiver.reason },
    bedClass: rule.classCode,
    lowBalancePaise: rule.lowBalancePaise,
  };
}

/**
 * DepositBalance of an admission ({ depositsPaise, depositRefundsPaidPaise, netChargesPaise, balancePaise, lowBalancePaise, isLow, canRefund }).
 * `a` is { id, status, payerKind, isEmergency }; the balance is admission_balance_paise, the one function; the parts are read beside it.
 */
export async function balanceOf(db, a, lowBalancePaise) {
  const [row] = await db.$queryRaw`
    SELECT admission_balance_paise(${a.id}::uuid)::text AS balance, admission_net_charges_paise(${a.id}::uuid)::text AS charges,
           coalesce((SELECT sum(r.amount_paise) FROM receipt r JOIN admission x ON x.encounter_id = r.encounter_id WHERE x.id = ${a.id}::uuid AND r.kind = 'DEPOSIT'), 0)::text AS deposits,
           coalesce((SELECT sum(r.amount_paise) FROM receipt r JOIN admission x ON x.encounter_id = r.encounter_id WHERE x.id = ${a.id}::uuid AND r.kind = 'SETTLEMENT'), 0)::text AS settlements,
           coalesce((SELECT sum(f.amount_paise) FROM billing_refund f JOIN receipt r ON r.id = f.receipt_id JOIN admission x ON x.encounter_id = r.encounter_id
                      WHERE x.id = ${a.id}::uuid AND r.kind::text IN ('DEPOSIT', 'SETTLEMENT') AND f.charge_id IS NULL AND f.status = 'PAID'), 0)::text AS refunded`;
  const depositsPaise = fromDbPaise(row.deposits);
  const settlementsPaise = fromDbPaise(row.settlements);
  const depositRefundsPaidPaise = fromDbPaise(row.refunded);
  const netChargesPaise = fromDbPaise(row.charges);
  const balancePaise = fromDbSignedPaise(row.balance);
  if (balancePaise !== inpatientBalancePaise({ depositsPaise, settlementsPaise, depositRefundsPaidPaise, netChargesPaise })) throw new Error("admission balance: the SQL and the shared rule disagree"); // a bug
  return {
    depositsPaise,
    depositRefundsPaidPaise,
    netChargesPaise,
    balancePaise,
    lowBalancePaise: lowBalancePaise ?? 0,
    isLow: lowBalancePaise === null || lowBalancePaise === undefined ? false : isLowBalance({ payerKind: a.payerKind, isEmergency: a.isEmergency, balancePaise, lowBalancePaise }),
    canRefund: a.status === "CANCELLED",
  };
}
