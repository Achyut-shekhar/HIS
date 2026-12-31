// Cashier sessions (spec slice 3, decision S7). A cashier collects only inside
// their own OPEN session; one OPEN session per cashier; its business date is
// the hospital date (app clock) it opened, and it takes payments only on that
// date: a session left open overnight is stale (409 session_stale on a
// payment; receipt_guard refuses it too), and the cashier closes it (closing
// works on any day) and opens today's. Closing records the counted cash;
// the expected cash is the opening float plus the session's cash receipts less the cash refunds it paid (slice 10a),
// and a difference needs a reason. A closed session never changes. Day close
// across cashiers is slice 6.
//
// Lock order: opening takes the Idempotency-Key, then the named lock
// billing.cashier_session:<user id> (so two opens by one cashier run one at a
// time). Closing locks the session FOR UPDATE, which waits for any payment
// holding it FOR SHARE, so the totals it reads are final.
import { PROBLEM } from "@his/shared/problems";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { closingProblem, expectedCash } from "./cashier-sessions.policy.js";
import * as repo from "./cashier-sessions.repo.js";

/** The Idempotency-Key scope of POST /billing/cashier-sessions. */
export const OPEN_SESSION_SCOPE = "billing.cashier_session_open";

const LOCK_TIMEOUT = "3s";

/** A session as the API shows it (CashierSession in shared/src/contracts/billing.js). */
async function sessionView(db, id) {
  const s = await repo.findById(db, id);
  if (!s) return null;
  const totals = await repo.totalsByMode(db, id);
  const refundTotals = await repo.refundTotalsByMode(db, id);
  return {
    id: s.id,
    counterName: s.counterName,
    businessDate: s.businessDate,
    status: s.status,
    version: s.version,
    openingFloatPaise: s.openingFloatPaise,
    openedAt: s.openedAt,
    closedAt: s.closedAt,
    totals,
    refundTotals,
    expectedCashPaise: s.status === "OPEN" ? expectedCash(s.openingFloatPaise, totals, refundTotals) : s.expectedCashPaise,
    countedCashPaise: s.countedCashPaise,
    differenceReason: s.differenceReason,
  };
}

/** GET /billing/cashier-sessions/current: { session: CashierSession | null }. */
export async function currentSession(prisma, userId) {
  const open = await repo.findOpenOf(prisma, userId);
  return { session: open ? await sessionView(prisma, open.id) : null };
}

/** POST /billing/cashier-sessions: { replayed, status, session }. */
export async function openSession({ prisma, ctx, idem, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      await lockByName(tx, `billing.cashier_session:${ctx.userId.toLowerCase()}`);
      const open = await repo.findOpenOf(tx, ctx.userId);
      if (open) throw new HttpProblem(409, PROBLEM.SESSION_OPEN, "You already have an open cashier session", { sessionId: open.id });
      const id = await repo.insertSession(tx, {
        cashierUserId: ctx.userId,
        counterName: body.counterName,
        businessDate: today,
        openingFloatPaise: body.openingFloatPaise,
      });
      return { status: 201, resourceId: id };
    });
  });
  return { replayed: out.replayed, status: out.status, session: await sessionView(prisma, out.resourceId) };
}

/** POST /billing/cashier-sessions/:id/close: the closed session. Another cashier's session is a 404. */
export async function closeSession({ prisma, ctx, sessionId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    const s = await repo.lockOwn(tx, sessionId, ctx.userId);
    if (!s) throw problems.notFound();
    if (s.status !== "OPEN") throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This cashier session is already closed", { status: s.status });
    if (s.version !== body.version) throw problems.conflict();
    const expected = expectedCash(s.openingFloatPaise, await repo.totalsByMode(tx, s.id), await repo.refundTotalsByMode(tx, s.id));
    const problem = closingProblem(body, expected);
    if (problem) throw problems.validation([problem]);
    const changed = await repo.close(tx, {
      id: s.id,
      version: s.version,
      countedCashPaise: body.countedCashPaise,
      expectedCashPaise: expected,
      differenceReason: body.differenceReason,
    });
    if (changed !== 1) throw new Error("closeSession: the locked session did not change");
    return sessionView(tx, s.id);
  });
}

/**
 * For a payment on the hospital date `today`, inside its transaction: the
 * acting user's OPEN session, held FOR SHARE until commit ({ id, counterName,
 * businessDate }). 409 no_open_session when there is none; 409 session_stale
 * { sessionId, businessDate } when it opened on an earlier day (its takings
 * belong to that day's close).
 */
export async function sessionForPayment(tx, userId, today) {
  const s = await repo.shareOpenOf(tx, userId);
  if (!s) throw new HttpProblem(409, PROBLEM.NO_OPEN_SESSION, "Open your cashier session before taking a payment");
  if (s.businessDate !== today) {
    throw new HttpProblem(409, PROBLEM.SESSION_STALE, "Your open cashier session is of an earlier day: close it and open today's", {
      sessionId: s.id,
      businessDate: s.businessDate,
    });
  }
  return s;
}
