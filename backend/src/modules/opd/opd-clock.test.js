// The hospital day and year (spec slice 3, section 7, clock): the service
// date, the tokens and the receipt's financial year come from the app clock
// in Asia/Kolkata. 18:30 UTC is midnight in the hospital: a visit at 00:30
// IST belongs to that day; tokens restart at 1 on the next hospital day; a
// receipt on 1 April starts the new financial year's series at 1, and the
// session opened on 31 March takes nothing on 1 April (session_stale). The
// dates are years ahead, used by no other test; the database's hospital date
// moves with the app clock (movableDbToday), since receipt_guard compares a
// session's business date with it.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { movableDbToday } from "#test/db-today.js";
import { createTestContext, loginAs, resetRateLimits } from "#test/helpers.js";
import { createPatient, openSession, opdWorld, pay, postVisit, visitBody } from "#test/opd-fixtures.js";

let ctx;
let w;
let dbToday;

beforeAll(async () => {
  dbToday = await movableDbToday(); // before the context: its connections never see the original
  // The clock jumps years ahead; logins made there last the file.
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 30 * 86_400, SESSION_IDLE_SEC: 30 * 86_400, SESSION_MAX_SEC: 30 * 86_400 } });
  w = await opdWorld(ctx);
});

afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});

beforeEach(() => resetRateLimits(ctx.prisma));

const panel = () => ({ payer: { kind: "PANEL", priceListId: w.panel.id, reference: "TPA 5" } });

/** Sets the app clock to `iso`, and the database's hospital date to its day. */
async function clockAt(iso) {
  ctx.clock.set(iso);
  await dbToday.set(hospitalDate(new Date(iso)));
}

/** A visit for a new patient at `iso` (the clock is set there), by `frontOffice`. */
async function visitAt(frontOffice, iso, over = {}) {
  await clockAt(iso);
  const patient = await createPatient(ctx.prisma);
  const res = await postVisit(frontOffice.browser, patient.id, visitBody(w, over));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.visit;
}

describe("the hospital day", () => {
  it("00:30 IST is that day's service date; 23:59 IST is still the same day; tokens restart at 1 the next hospital day", async () => {
    await clockAt("2030-01-14T19:00:00Z");
    const fo = await loginAs(ctx, { roles: ["front_office"] });
    const first = await visitAt(fo, "2030-01-14T19:00:00Z", panel()); // 00:30 IST on 15 January
    expect(first.serviceDate).toBe("2030-01-15");
    expect(first.token.no).toBe(1);
    const late = await visitAt(fo, "2030-01-15T18:29:59Z", panel()); // 23:59:59 IST on 15 January
    expect(late.serviceDate).toBe("2030-01-15");
    expect(late.token.no).toBe(2);
    const next = await visitAt(fo, "2030-01-15T18:30:00Z", panel()); // midnight IST: 16 January
    expect(next.serviceDate).toBe("2030-01-16");
    expect(next.token.no).toBe(1);
    // The queues are the hospital day's: on the 16th only the new visit waits.
    const desk = await loginAs(ctx, { roles: ["front_office"] });
    const queues = await desk.browser.get("/api/v1/opd/queues");
    const row = queues.body.doctors.find((d) => d.doctor.staffId === w.doctor.staffId);
    expect(queues.body.serviceDate).toBe("2030-01-16");
    expect(row.waiting).toBe(1);
  });
});

describe("the financial year and the cashier's day", () => {
  it("a receipt on 1 April (from 18:30 UTC on 31 March) starts the new year's series at 1; one on 31 March is the old year's; 31 March's session takes nothing on 1 April", async () => {
    await clockAt("2031-03-31T18:00:00Z");
    const fo = await loginAs(ctx, { roles: ["front_office"] });
    const cashier = await loginAs(ctx, { roles: ["cashier"] });
    const opened = await openSession(cashier.browser); // business date 31 March
    expect(opened.status).toBe(201);
    expect(opened.body.session.businessDate).toBe("2031-03-31");

    const march = await visitAt(fo, "2031-03-31T18:29:00Z"); // 23:59 IST, 31 March
    await clockAt("2031-03-31T18:29:59Z");
    const paidMarch = await pay(cashier.browser, march.id, { mode: "CASH", expectedAmountPaise: w.cashPaise });
    expect(paidMarch.status).toBe(201);
    expect(paidMarch.body.receipt.receiptNo).toBe("RC-3031-000001");

    const april = await visitAt(fo, "2031-03-31T18:30:00Z"); // midnight IST: 1 April
    expect(april.serviceDate).toBe("2031-04-01");
    // The session of 31 March is stale on 1 April: 409 session_stale with its id and date, and nothing is written.
    const upi = { mode: "UPI", reference: "UPI 1", expectedAmountPaise: w.cashPaise };
    const stale = await pay(cashier.browser, april.id, upi);
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "session_stale", sessionId: opened.body.session.id, businessDate: "2031-03-31" });
    expect(await ctx.prisma.receipt.count({ where: { encounterId: april.id } })).toBe(0);
    // It is still the cashier's current session (the screen warns), and it closes on the next day.
    const current = await cashier.browser.get("/api/v1/billing/cashier-sessions/current");
    expect(current.body.session).toMatchObject({ id: opened.body.session.id, status: "OPEN", businessDate: "2031-03-31" });
    const closed = await cashier.browser.post(`/api/v1/billing/cashier-sessions/${opened.body.session.id}/close`, {
      countedCashPaise: current.body.session.expectedCashPaise,
      version: current.body.session.version,
    });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    // Today's session takes the payment: the new year's first number.
    const today = await openSession(cashier.browser);
    expect(today.body.session.businessDate).toBe("2031-04-01");
    const paidApril = await pay(cashier.browser, april.id, upi);
    expect(paidApril.status).toBe(201);
    expect(paidApril.body.receipt.receiptNo).toBe("RC-3132-000001");
    expect(paidApril.body.visit.token.no).toBe(1);

    const again = await visitAt(fo, "2031-04-01T04:00:00Z");
    expect((await pay(cashier.browser, again.id, { mode: "CASH", expectedAmountPaise: w.cashPaise })).body.receipt.receiptNo).toBe("RC-3132-000002");
  });
});
