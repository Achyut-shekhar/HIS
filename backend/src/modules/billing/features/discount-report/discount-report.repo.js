// The monthly discounts report (slice 28, E4, BL13): every approved OPD line discount, inpatient concession and claim write-off, and every claim deduction, dated by the day it was
// approved (hospital time; a deduction by the day it was recorded). Read-only SQL; no patient names or UHIDs are selected. The approver's role and limit are the ones in force when
// they decided (billing_approver_role_at: the limit row written at or before the decision, BL-M3; a deduction is judged at the decision of the close that approved it, not when it was recorded); a concession is checked against its amount plus every concession approved before it on the admission (BL4), a close against its
// write-off plus every deduction of the case.
import { fromDbPaise } from "#platform/db/money.js";

/** The report rows from..to (inclusive hospital dates), newest first. */
export async function reportRows(db, { from, to }) {
  const rows = await db.$queryRaw`
    WITH items AS (
      SELECT 'OPD_DISCOUNT' AS kind, d.id::text AS id, ar.decided_at AS at, ar.decided_by_id AS approver, d.created_by_id AS proposer, e.visit_no::text AS number,
             dep.code AS dep_code, dep.name AS dep_name, d.amount_paise AS amount, d.amount_paise AS limit_amount, d.reason_code AS reason_code, rs.name AS reason_name, 'DISCOUNT' AS scope, ar.decided_at AS judged_at
        FROM billing_discount d
        JOIN approval_request ar ON ar.kind = 'billing.discount' AND ar.subject_id = d.id AND ar.status = 'APPROVED'
        JOIN charge c ON c.id = d.charge_id JOIN encounter e ON e.id = c.encounter_id JOIN department dep ON dep.id = e.department_id
        JOIN billing_discount_reason rs ON rs.code = d.reason_code
       WHERE d.status = 'APPROVED'
      UNION ALL
      SELECT 'IP_CONCESSION', q.id::text, ar.decided_at, ar.decided_by_id, q.created_by_id, a.admission_no, dep.code, dep.name, q.amount_paise,
             sum(q.amount_paise) OVER (PARTITION BY q.admission_id ORDER BY ar.decided_at, q.id), q.reason_code, rs.name, 'CONCESSION', ar.decided_at
        FROM ip_concession q
        JOIN approval_request ar ON ar.kind = 'billing.ip_concession' AND ar.subject_id = q.id AND ar.status = 'APPROVED'
        JOIN admission a ON a.id = q.admission_id JOIN department dep ON dep.id = a.department_id JOIN billing_discount_reason rs ON rs.code = q.reason_code
       WHERE q.status = 'APPROVED'
      UNION ALL
      SELECT 'CLAIM_WRITE_OFF', x.id::text, ar.decided_at, ar.decided_by_id, x.created_by_id, a.admission_no, dep.code, dep.name, x.write_off_paise,
             x.write_off_paise + coalesce((SELECT sum(e.amount_paise) FROM ins_case_event e WHERE e.case_id = x.case_id AND e.kind = 'DEDUCTION'), 0), 'WRITE_OFF', 'Claim written off', 'WRITE_OFF', ar.decided_at
        FROM ins_claim_close x
        JOIN approval_request ar ON ar.kind = 'billing.claim_close' AND ar.subject_id = x.id AND ar.status = 'APPROVED'
        JOIN ins_case c ON c.id = x.case_id JOIN admission a ON a.id = c.admission_id JOIN department dep ON dep.id = a.department_id
       WHERE x.status = 'APPROVED' AND x.write_off_paise > 0
      UNION ALL
      SELECT 'CLAIM_DEDUCTION', e.id::text, e.created_at, cl.approver, e.created_by_id, a.admission_no, dep.code, dep.name, e.amount_paise,
             cl.limit_amount, e.deduction_reason, coalesce(dr.label, e.deduction_reason), 'WRITE_OFF', cl.decided_at
        FROM ins_case_event e
        JOIN ins_case c ON c.id = e.case_id JOIN admission a ON a.id = c.admission_id JOIN department dep ON dep.id = a.department_id
        LEFT JOIN ins_deduction_reason dr ON dr.code = e.deduction_reason
        LEFT JOIN LATERAL (
          SELECT ar.decided_by_id AS approver, ar.decided_at AS decided_at,
                 x.write_off_paise + coalesce((SELECT sum(d.amount_paise) FROM ins_case_event d WHERE d.case_id = x.case_id AND d.kind = 'DEDUCTION'), 0) AS limit_amount
            FROM ins_claim_close x JOIN approval_request ar ON ar.kind = 'billing.claim_close' AND ar.subject_id = x.id AND ar.status = 'APPROVED'
           WHERE x.case_id = e.case_id AND x.status = 'APPROVED' ORDER BY ar.decided_at DESC LIMIT 1) cl ON true
       WHERE e.kind = 'DEDUCTION')
    SELECT i.kind, i.id, (i.at AT TIME ZONE 'Asia/Kolkata')::date::text AS date, i.number, i.dep_code AS "depCode", i.dep_name AS "depName", i.amount::text AS amount,
           i.limit_amount::text AS "limitAmount", i.reason_code AS "reasonCode", i.reason_name AS "reasonName", i.scope,
           pu.username AS "proposedBy", au.username AS "approvedBy", ra.role_code AS "roleCode", coalesce(rr.name, ra.role_code) AS "roleName", ra.max_paise::text AS "limitPaise",
           (i.approver IS NOT NULL AND ra.role_code IS NULL) AS "noLimitRow"
      FROM items i
      JOIN app_user pu ON pu.id = i.proposer
      LEFT JOIN app_user au ON au.id = i.approver
      LEFT JOIN LATERAL billing_approver_role_at(i.approver, i.scope, i.judged_at) ra ON i.approver IS NOT NULL
      LEFT JOIN role rr ON rr.code = ra.role_code
     WHERE (i.at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date
     ORDER BY i.at DESC, i.id DESC`;
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    date: r.date,
    number: r.number,
    department: r.depCode ? { code: r.depCode, name: r.depName } : null,
    amountPaise: fromDbPaise(r.amount),
    limitAmountPaise: fromDbPaise(r.limitAmount),
    reasonCode: r.reasonCode,
    reasonName: r.reasonName,
    proposedBy: r.proposedBy,
    approvedBy: r.approvedBy,
    roleCode: r.roleCode,
    roleName: r.roleName,
    limitPaise: r.limitPaise === null || r.limitPaise === undefined ? null : fromDbPaise(r.limitPaise),
    hasLimit: r.roleCode !== null,
    noLimitRow: r.noLimitRow === true,
  }));
}
