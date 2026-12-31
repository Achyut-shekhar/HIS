// The Dues page's read (slice 25, E8): every ENDED admission whose live final bill leaves an amount due that no approved discharge credit covers, and every ENDED
// admission with no final bill yet. Raw SQL over the admission, its end and the ledger (billing reads the admission tables as it reads encounters; it never imports
// inpatient). The balance is admission_balance_paise, the one function the bill, the settlement and the credit use.
import { Prisma } from "@prisma/client";
import { fromDbPaise } from "#platform/db/money.js";
import { fromDbSignedPaise } from "../../internal/signed-paise.js";

/**
 * One page of dues rows, longest since the end first (ended_at, id), `limit` rows after `after` ({ at, id } of the last row, at in microseconds). `endKind` and `state`
 * (AMOUNT_DUE, FINAL_BILL_NOT_MADE or ALL) narrow the list. Money is converted here: amountDuePaise is whole paise or null while the final bill is not made.
 */
export async function duesRows(db, { endKind, state, after, limit }) {
  const kind = endKind === undefined ? Prisma.empty : Prisma.sql`AND x.kind = ${endKind}`;
  const only = state === "ALL" ? Prisma.empty : Prisma.sql`AND x.state = ${state}`;
  const page = after === null ? Prisma.empty : Prisma.sql`AND (x.ended_at, x.id) > (${after.at}::timestamptz, ${after.id}::uuid)`;
  const rows = await db.$queryRaw`
    WITH d AS (
      SELECT a.id, a.admission_no, p.id AS patient_id, p.uhid, p.full_name, ae.kind::text AS kind, ae.ended_at,
             to_char(ae.ended_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ended_text,
             pl.payer_type::text AS payer_type, fb.id AS bill_id, fb.number AS bill_number, (fb.id IS NOT NULL AND ip_bill_is_current(fb.id)) AS bill_current,
             admission_balance_paise(a.id) AS balance, cr.status AS credit_status, cr.amount_paise AS credit_amount
        FROM admission a
        JOIN admission_end ae ON ae.admission_id = a.id
        JOIN patient p ON p.id = a.patient_id
        JOIN encounter e ON e.id = a.encounter_id
        JOIN price_list pl ON pl.id = e.price_list_id
        LEFT JOIN ip_bill fb ON fb.admission_id = a.id AND fb.kind = 'FINAL' AND fb.status = 'LIVE'
        LEFT JOIN ip_discharge_credit cr ON cr.final_bill_id = fb.id AND cr.status IN ('PENDING', 'APPROVED')
       WHERE a.status::text = 'ENDED'
    ), x AS (
      SELECT d.*, CASE WHEN d.bill_id IS NULL THEN 'FINAL_BILL_NOT_MADE'
                       WHEN d.balance < 0 AND NOT coalesce(d.credit_status = 'APPROVED' AND d.credit_amount >= -d.balance, false) THEN 'AMOUNT_DUE' END AS state
        FROM d
    )
    SELECT x.id::text AS "admissionId", x.admission_no AS "ipNo", x.patient_id::text AS "patientId", x.uhid, x.full_name AS "patientName", x.kind AS "endKind",
           x.ended_at AS "endedAt", x.ended_text AS "endedText", x.payer_type AS "payerType", x.bill_id::text AS "billId", x.bill_number AS "billNumber",
           x.bill_current AS "billCurrent", x.balance::text AS balance, x.credit_status AS "creditStatus", x.state
      FROM x
     WHERE x.state IS NOT NULL ${kind} ${only} ${page}
     ORDER BY x.ended_at, x.id
     LIMIT ${limit}`;
  return rows.map((r) => {
    const balance = fromDbSignedPaise(r.balance);
    return {
      admissionId: r.admissionId,
      ipNo: r.ipNo,
      patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
      endKind: r.endKind,
      endedAt: r.endedAt,
      endedText: r.endedText,
      state: r.state,
      payerKind: r.payerType === "CASH" ? "CASH" : "PANEL",
      finalBill: r.billId ? { id: r.billId, number: r.billNumber, current: r.billCurrent === true } : null,
      amountDuePaise: r.billId ? fromDbPaise(String(balance < 0 ? -balance : 0)) : null,
      credit: r.creditStatus ? { status: r.creditStatus } : null,
    };
  });
}
