// Deposits (slice 16, spec AD5, Billing step 3): the cashier takes an advance against a live inpatient admission in their own open
// session and prints a deposit receipt; the billing desk reads an admission's deposits and the low-balance list. The amount is the one the
// cashier typed (a deposit is money handed over, not a price); the minimum, the balance and the charges are the server's. A deposit receipt
// has no allocations. Numbers come from the same gap-free RC series as every receipt.
//
// Lock order: the Idempotency-Key, the cashier's session FOR SHARE, the admission FOR SHARE (a cancel waits for it), the receipt counter last.
import { financialYearLabel } from "@his/shared/dates";
import { DEPOSITS_REFRESH_SECONDS, canTakeDeposit } from "@his/shared/inpatient-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { fromDbPaise } from "#platform/db/money.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/index.js";
import { balanceOf, depositStateOf, planningRule, statusFor } from "../../internal/admission-deposits.js";
import { fromDbSignedPaise } from "../../internal/signed-paise.js";
import { sessionForPayment } from "../cashier-sessions/cashier-sessions.service.js";
import { RECEIPT_SERIES, insertReceipt, receiptNumber } from "../receipts/receipts.service.js";
import * as repo from "./deposits.repo.js";

export const DEPOSIT_SCOPE = "billing.deposit_take";
export const DEPOSITS_PAGE = 30;
const LOCK_TIMEOUT = "3s";

/** POST /billing/deposits: { status: 201, replayed, receipt: DepositReceipt, balance: DepositBalance }. 404 no admission; 409 deposit_not_allowed (not live), no_open_session, session_stale. */
export async function takeDeposit({ prisma, ctx, idem, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const session = await sessionForPayment(tx, ctx.userId, today);
      const admission = await repo.shareAdmission(tx, body.admissionId);
      if (!admission) throw problems.notFound();
      if (!canTakeDeposit(admission.status)) {
        throw new HttpProblem(409, PROBLEM.DEPOSIT_NOT_ALLOWED, "A deposit is taken only for an admission that is not cancelled", { status: admission.status });
      }
      const label = financialYearLabel(today);
      const n = await nextInSeries(tx, { series: RECEIPT_SERIES, period: label }); // the counter last
      const receiptId = await insertReceipt(tx, {
        receiptNo: receiptNumber(label, n),
        cashierSessionId: session.id,
        patientId: admission.patientId,
        encounterId: admission.encounterId,
        kind: "DEPOSIT",
        amountPaise: body.amountPaise,
        mode: body.mode,
        reference: body.reference,
      });
      return { status: 201, resourceId: receiptId };
    });
  });
  const receipt = await receiptsRepoView(prisma, out.resourceId);
  const admission = await repo.admissionFacts(prisma, receipt.admissionId);
  const rule = await planningRule(prisma, admission.id);
  return { status: out.status, replayed: out.replayed, receipt, balance: await balanceOf(prisma, admission, rule?.lowBalancePaise ?? null) };
}

const receiptsRepoView = async (db, id) => {
  const r = await repo.receiptById(db, id);
  if (!r) throw new Error("takeDeposit: a recorded receipt cannot be read back"); // never deleted: a bug
  return r;
};

/** GET /billing/admissions/:id/deposits: the admission's deposit status, balance and receipts (logged as an access). 404 when there is no such admission. */
export async function admissionDeposits({ prisma, ctx, id }) {
  return withTx(prisma, ctx, async (tx) => {
    const admission = await repo.admissionFacts(tx, id);
    if (!admission) throw problems.notFound();
    const deposit = await depositStateOf(tx, admission);
    const rule = await planningRule(tx, admission.id);
    const out = {
      admissionId: admission.id,
      admissionNo: admission.admissionNo,
      status: admission.status,
      patient: admission.patient,
      deposit,
      balance: await balanceOf(tx, admission, rule?.lowBalancePaise ?? null),
      receipts: await repo.receiptsOfAdmission(tx, admission.id),
    };
    await recordAccess(tx, "admission", admission.id);
    return out;
  });
}

const encodeOffset = (n) => Buffer.from(`o:${n}`).toString("base64url");
function decodeOffset(cursor) {
  if (cursor === undefined) return 0;
  const m = /^o:([0-9]{1,6})$/.exec(typeof cursor === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(cursor) ? Buffer.from(cursor, "base64url").toString("utf8") : "");
  if (!m) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  return Number(m[1]);
}

/** POST /billing/deposits/search: { now, refreshSeconds, entries: [DepositRow], nextCursor }. */
export async function searchDeposits({ prisma, body, now }) {
  const offset = decodeOffset(body.cursor);
  const rows = await repo.depositRows(prisma, { text: body.text, lowOnly: body.lowOnly, limit: DEPOSITS_PAGE + 1, offset });
  const page = rows.slice(0, DEPOSITS_PAGE);
  const entries = page.map((r) => {
    const minimumPaise = r.minimum === null ? null : fromDbPaise(r.minimum);
    const waiver = r.waiverStatus === null ? null : { status: r.waiverStatus, amountPaise: fromDbPaise(r.waiverAmount) };
    const depositsPaise = fromDbPaise(r.deposits);
    const state =
      minimumPaise === null && r.payerKind === "CASH" && !r.isEmergency
        ? null
        : statusFor({ payerKind: r.payerKind, isEmergency: r.isEmergency, minimumPaise: minimumPaise ?? 0, depositedPaise: depositsPaise, waiver });
    const depositStatus = state === null ? null : state.status;
    return {
      admissionId: r.id,
      admissionNo: r.admissionNo,
      status: r.status,
      patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
      bedClass: r.classCode,
      className: r.className,
      bed: r.bedCode === null ? null : { code: r.bedCode, unitName: r.unitName },
      payerKind: r.payerKind,
      isEmergency: r.isEmergency,
      depositStatus,
      shortByPaise: state === null ? 0 : state.shortByPaise,
      depositsPaise,
      netChargesPaise: fromDbPaise(r.charges),
      balancePaise: fromDbSignedPaise(r.balanceText),
      lowBalancePaise: r.low === null ? 0 : fromDbPaise(r.low),
      isLow: r.isLow === true,
    };
  });
  return { now: now.toISOString(), refreshSeconds: DEPOSITS_REFRESH_SECONDS, entries, nextCursor: rows.length > DEPOSITS_PAGE ? encodeOffset(offset + DEPOSITS_PAGE) : null };
}
