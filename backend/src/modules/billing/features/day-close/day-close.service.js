// Day close (spec slice 10, M10). The billing head closes an earlier business date once every cashier session of it is
// closed: the screen shows the day's receipts and refunds paid by mode, the sessions' expected and counted cash, and
// takes the card and UPI settlement totals from the terminals; any difference needs a reason. Closing writes one frozen
// row (billing_day_close); from then on the database refuses a session, receipt or refund payment dated that day. The
// accounts CSV is read from the closed day and logged as an access.
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems, uniqueViolationFields } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { blockedBy, dayCsv, dayDifferences, dayTotals, hasDifference } from "./day-close.policy.js";
import * as repo from "./day-close.repo.js";

export const DAY_CLOSE_SCOPE = "billing.day_close";
/** Closed days per page. */
export const DAY_CLOSES_PAGE = 60;

const LOCK_TIMEOUT = "3s";

/** { dayClose view } of a stored row: its totals are dayTotals of what it stored. */
function closeView(c) {
  return {
    id: c.id,
    businessDate: c.businessDate,
    closedAt: c.closedAt,
    closedBy: { displayName: c.closedBy },
    sessionCount: c.sessionCount,
    totals: dayTotals(c.stored),
    settled: c.settled,
    differences: c.differences,
    reason: c.reason,
  };
}

const cursorOf = (cursor) => {
  if (cursor === undefined) return null;
  const m = /^d\|(\d{4}-\d\d-\d\d)$/.exec(typeof cursor === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(cursor) ? Buffer.from(cursor, "base64url").toString("utf8") : "");
  if (!m) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  return m[1];
};

/** GET /billing/day-closes: { dayCloses, nextCursor }, newest date first. */
export async function listDayCloses(db, { cursor }) {
  const rows = await repo.listCloses(db, { before: cursorOf(cursor), limit: DAY_CLOSES_PAGE + 1 });
  const shown = rows.slice(0, DAY_CLOSES_PAGE);
  return {
    dayCloses: shown.map(closeView),
    nextCursor: rows.length > DAY_CLOSES_PAGE ? Buffer.from(`d|${shown.at(-1).businessDate}`).toString("base64url") : null,
  };
}

/**
 * GET /billing/day-closes/preview/:date: what closing the date would store, or what it stored.
 * { businessDate, closed, closable, blockedBy, openSessions, sessions, totals, dayClose }.
 */
export async function previewDay(db, { businessDate, today }) {
  const [sessions, totals, closed] = await Promise.all([repo.sessionsOfDate(db, businessDate), repo.totalsOfDate(db, businessDate), repo.closeOfDate(db, businessDate)]);
  const openSessions = sessions.filter((s) => s.status === "OPEN").length;
  const blocked = closed ? null : blockedBy({ businessDate, today, openSessions });
  return {
    businessDate,
    closed: closed !== null,
    closable: closed === null && blocked === null,
    blockedBy: blocked,
    openSessions,
    sessions,
    totals: dayTotals(totals),
    dayClose: closed ? closeView(closed) : null,
  };
}

/**
 * POST /billing/day-closes: { status, replayed, dayClose }. 409 day_closed { businessDate }, day_not_closable
 * { businessDate, openSessions, blockedBy }; 422 validation_failed when a difference has no reason. A reason with no
 * difference is dropped.
 */
export async function closeDay({ prisma, ctx, idem, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    const out = await idempotent(tx, idem, async () => {
      const { businessDate } = body;
      if (await repo.closeOfDate(tx, businessDate)) {
        throw new HttpProblem(409, PROBLEM.DAY_CLOSED, "That day is already closed", { businessDate });
      }
      const sessions = await repo.sessionsOfDate(tx, businessDate);
      const openSessions = sessions.filter((s) => s.status === "OPEN").length;
      const blocked = blockedBy({ businessDate, today, openSessions });
      if (blocked) {
        throw new HttpProblem(409, PROBLEM.DAY_NOT_CLOSABLE, blocked === "OPEN_SESSIONS" ? "A cashier session of that day is still open" : "Only an earlier day can be closed", {
          businessDate,
          openSessions,
          blockedBy: blocked,
        });
      }
      const totals = dayTotals(await repo.totalsOfDate(tx, businessDate));
      const differences = dayDifferences(totals, body);
      if (hasDifference(differences) && body.reason === null) {
        throw problems.validation([{ field: "reason", message: "Say why the cash, card or UPI totals differ" }]);
      }
      let id;
      try {
        id = await repo.insertClose(tx, {
          businessDate,
          sessionCount: sessions.length,
          receiptCount: totals.receiptCount,
          refundCount: totals.refundCount,
          receipts: Object.fromEntries(totals.receipts.map((r) => [r.mode, r.amountPaise])),
          refunds: Object.fromEntries(totals.refunds.map((r) => [r.mode, r.amountPaise])),
          expectedCashPaise: totals.expectedCashPaise,
          countedCashPaise: totals.countedCashPaise,
          cardSettledPaise: body.cardSettledPaise,
          upiSettledPaise: body.upiSettledPaise,
          differences,
          reason: hasDifference(differences) ? body.reason : null,
        });
      } catch (e) {
        // Two heads closing the same day at once: the unique date says so.
        if (uniqueViolationFields(e)?.includes("business_date")) throw new HttpProblem(409, PROBLEM.DAY_CLOSED, "That day is already closed", { businessDate });
        throw e;
      }
      return { status: 201, resourceId: id, businessDate };
    });
    const closed = await repo.closeOfDate(tx, out.businessDate ?? body.businessDate);
    return { replayed: out.replayed, status: out.status, dayClose: closeView(closed) };
  });
}

/**
 * GET /billing/day-closes/:date/export: { filename, csv } of a closed day, logged as an access to the day's row; 404
 * until the day is closed.
 */
export async function exportDay({ prisma, ctx, businessDate }) {
  return withTx(prisma, ctx, async (tx) => {
    const closed = await repo.closeOfDate(tx, businessDate);
    if (!closed) throw problems.notFound();
    const rows = await repo.exportRows(tx, businessDate);
    await recordAccess(tx, "billing_day_close", closed.id);
    return { filename: `day-close-${businessDate}.csv`, csv: dayCsv(rows) };
  });
}
