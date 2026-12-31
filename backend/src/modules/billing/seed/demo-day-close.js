// A closed earlier business day for his_dev (spec slice 10b, section 6). Only the demo seed (demo-seed.js) calls this,
// before the orders seed (a cashier may hold one open session). It goes through the real services: the cashier opens a session dated yesterday,
// closes it Rs 500 short of its float with the reason, and the billing head closes yesterday's business day; so the Day close screen has a closed day to show
// (and to download), and the day before it is the one to close.
//
// The seed runs as his_app and the database stamps every receipt and refund with its own clock, and refuses one in a
// session of an earlier day (receipt_guard), so yesterday can only be a day with a session and no takings: its totals are
// zero, and the cash is counted short of the float (a difference needs no receipt). A day with receipts, refunds and a difference needs a day to pass after a
// normal day's takings; the unit tests build one in SQL.
//
// seedDemoCashierDay, run right after it, is the cashier's start of the day on a his_dev seeded on an earlier day: his
// session of that day is closed (the cash counted as expected) and today's opened, so the later seeds can take money.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { fingerprint } from "#platform/idempotency/index.js";
import { closeSession, currentSession, openSession, OPEN_SESSION_SCOPE } from "../features/cashier-sessions/cashier-sessions.service.js";
import { closeDay, DAY_CLOSE_SCOPE } from "../features/day-close/day-close.service.js";

const FLOAT_PAISE = 100_000;

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

async function demoUser(prisma, username) {
  const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
  if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
  return { userId: u.id, sessionId: null, requestId: null };
}

/** Seeds it. Returns { skipped: true } when a day is already closed, else { skipped: false, businessDate }. */
export async function seedDemoDayClose(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const yesterday = addDays(today, -1);
  if ((await prisma.billingDayClose.count()) > 0) return { skipped: true };

  const cashier = await demoUser(prisma, "rohit.bisht");
  const head = await demoUser(prisma, "sunita.pant");

  const open = { counterName: "Counter 1", openingFloatPaise: FLOAT_PAISE };
  const { session } = await openSession({ prisma, ctx: cashier, idem: idem(OPEN_SESSION_SCOPE, open), body: open, today: yesterday });
  await closeSession({ prisma, ctx: cashier, sessionId: session.id, body: { countedCashPaise: FLOAT_PAISE - 50_000, differenceReason: "Rs 500 short: change given from the float without a receipt", version: session.version } });
  const body = { businessDate: yesterday, cardSettledPaise: 0, upiSettledPaise: 0, reason: "Counter was Rs 500 short; the cashier has explained it" };
  await closeDay({ prisma, ctx: head, idem: idem(DAY_CLOSE_SCOPE, body), body, today });
  return { skipped: false, businessDate: yesterday };
}

/**
 * The cashier's start of the day, for a his_dev seeded on an earlier day. The session Rohit Bisht opened then is still
 * OPEN, so each later step that takes money sees a session, opens none, and is refused in it (409 session_stale). This
 * closes it as he would at the counter, the cash counted as expected (no money moves in a session after its day, so there
 * is no difference to explain), and opens today's at the same counter. Returns { closedDate: null } when he has no session
 * of an earlier day open (a fresh database, or a second run on one day), else { closedDate } (that session's business day).
 */
export async function seedDemoCashierDay(prisma, { now = () => new Date() } = {}) {
  const today = hospitalDate(now());
  const cashier = await demoUser(prisma, "rohit.bisht");
  const { session } = await currentSession(prisma, cashier.userId);
  if (!session || session.businessDate >= today) return { closedDate: null };
  await closeSession({
    prisma,
    ctx: cashier,
    sessionId: session.id,
    body: { countedCashPaise: session.expectedCashPaise, differenceReason: null, version: session.version },
  });
  const open = { counterName: session.counterName, openingFloatPaise: FLOAT_PAISE };
  await openSession({ prisma, ctx: cashier, idem: idem(OPEN_SESSION_SCOPE, open), body: open, today });
  return { closedDate: session.businessDate };
}
