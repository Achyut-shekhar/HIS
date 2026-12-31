// Cashier sessions (table cashier_session). The trigger cashier_session_guard
// (HIS12) opens a session only for the user writing it, closes it once, by
// the same user, and checks the expected cash; the partial unique index
// cashier_session_one_open keeps one OPEN session per cashier.
import { PAYMENT_MODES } from "@his/shared/contracts/billing";
import { fromDbDate, toDbDate } from "#platform/db/dates.js";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

const SESSION = {
  id: true,
  cashierUserId: true,
  counterName: true,
  businessDate: true,
  status: true,
  version: true,
  openingFloatPaise: true,
  openedAt: true,
  closedAt: true,
  countedCashPaise: true,
  expectedCashPaise: true,
  differenceReason: true,
};

const toRow = (s) =>
  s && {
    id: s.id,
    cashierUserId: s.cashierUserId,
    counterName: s.counterName,
    businessDate: fromDbDate(s.businessDate),
    status: s.status,
    version: s.version,
    openingFloatPaise: fromDbPaise(s.openingFloatPaise),
    openedAt: s.openedAt.toISOString(),
    closedAt: s.closedAt?.toISOString() ?? null,
    countedCashPaise: fromDbPaise(s.countedCashPaise),
    expectedCashPaise: fromDbPaise(s.expectedCashPaise),
    differenceReason: s.differenceReason,
  };

/** The user's OPEN session, or null. */
export async function findOpenOf(db, userId) {
  return toRow(await db.cashierSession.findFirst({ where: { cashierUserId: userId, status: "OPEN" }, select: SESSION }));
}

/** A session by id, or null. */
export async function findById(db, id) {
  return toRow(await db.cashierSession.findUnique({ where: { id }, select: SESSION }));
}

/**
 * The user's OPEN session { id, counterName, businessDate }, held FOR SHARE
 * until the transaction ends (a payment: closing waits for it, and it sees a
 * close that committed first), or null.
 */
export async function shareOpenOf(tx, userId) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, counter_name AS "counterName", business_date::text AS "businessDate" FROM cashier_session
     WHERE cashier_user_id = ${userId}::uuid AND status = 'OPEN'
     FOR SHARE`;
  return row ?? null;
}

/** The session `id` if it is the user's, locked FOR UPDATE (closing), or null. */
export async function lockOwn(tx, id, userId) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, version, opening_float_paise::text AS float
      FROM cashier_session WHERE id = ${id}::uuid AND cashier_user_id = ${userId}::uuid
     FOR UPDATE`;
  return row ? { id: row.id, status: row.status, version: row.version, openingFloatPaise: fromDbPaise(row.float) } : null;
}

/** Writes a new OPEN session for the acting user; its id. */
export async function insertSession(tx, { cashierUserId, counterName, businessDate, openingFloatPaise }) {
  const row = await tx.cashierSession.create({
    data: { cashierUserId, counterName, businessDate: toDbDate(businessDate), openingFloatPaise: toDbPaise(openingFloatPaise) },
    select: { id: true },
  });
  return row.id;
}

/** Receipts of the session by mode: [{ mode, count, amountPaise }], one per PAYMENT_MODES, in that order. */
export async function totalsByMode(db, sessionId) {
  const rows = await db.$queryRaw`
    SELECT mode::text AS mode, count(*)::int AS count, coalesce(sum(amount_paise), 0)::text AS amount
      FROM receipt WHERE cashier_session_id = ${sessionId}::uuid GROUP BY mode`;
  const by = new Map(rows.map((r) => [r.mode, r]));
  return PAYMENT_MODES.map((mode) => ({ mode, count: by.get(mode)?.count ?? 0, amountPaise: fromDbPaise(by.get(mode)?.amount ?? "0") }));
}

/** Refunds paid in the session by mode: [{ mode, count, amountPaise }], one per PAYMENT_MODES, in that order. */
export async function refundTotalsByMode(db, sessionId) {
  const rows = await db.$queryRaw`
    SELECT mode::text AS mode, count(*)::int AS count, coalesce(sum(amount_paise), 0)::text AS amount
      FROM billing_refund WHERE cashier_session_id = ${sessionId}::uuid AND status = 'PAID' GROUP BY mode`;
  const by = new Map(rows.map((r) => [r.mode, r]));
  return PAYMENT_MODES.map((mode) => ({ mode, count: by.get(mode)?.count ?? 0, amountPaise: fromDbPaise(by.get(mode)?.amount ?? "0") }));
}

/** Closes the session (locked by lockOwn); the rows changed (1). */
export async function close(tx, { id, version, countedCashPaise, expectedCashPaise, differenceReason }) {
  const { count } = await tx.cashierSession.updateMany({
    where: { id, version, status: "OPEN" },
    data: {
      status: "CLOSED",
      countedCashPaise: toDbPaise(countedCashPaise),
      expectedCashPaise: toDbPaise(expectedCashPaise),
      differenceReason,
      version: { increment: 1 },
    },
  });
  return count;
}
