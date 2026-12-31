// Concurrency (spec slice 3, section 7): receipt numbers and tokens are
// gap-free and never repeat under parallel requests; two cashiers paying one
// visit at once give one receipt; two counters starting one patient's visit
// with one doctor at once give one visit. Each test runs on its own hospital
// date (the app clock, and the database's with it: movableDbToday), so its
// counters start at 1.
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
  // The clock jumps to dates no other test uses; logins made there last the file.
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 30 * 86_400, SESSION_IDLE_SEC: 30 * 86_400, SESSION_MAX_SEC: 30 * 86_400 } });
  w = await opdWorld(ctx);
});

afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});

beforeEach(() => resetRateLimits(ctx.prisma));

/** Front office and a cashier with an open session, logged in at `iso` (the clock and the database's date are set there first). */
async function staffAt(iso) {
  ctx.clock.set(iso);
  await dbToday.set(hospitalDate(new Date(iso)));
  const frontOffice = await loginAs(ctx, { roles: ["front_office"] });
  const cashier = await loginAs(ctx, { roles: ["cashier"] });
  expect((await openSession(cashier.browser)).status).toBe(201);
  return { frontOffice, cashier };
}

const range = (n) => Array.from({ length: n }, (_, i) => i + 1);

describe("in parallel", () => {
  it("20 payments of 20 visits at once give receipt numbers 1-20 of the year and tokens 1-20, no gap, no repeat", async () => {
    const { frontOffice, cashier } = await staffAt("2033-06-15T05:00:00Z"); // financial year 2033-34
    const visits = [];
    for (let i = 0; i < 20; i++) {
      const patient = await createPatient(ctx.prisma);
      const res = await postVisit(frontOffice.browser, patient.id, visitBody(w));
      expect(res.status).toBe(201);
      visits.push(res.body.visit);
    }
    const paid = await Promise.all(visits.map((v) => pay(cashier.browser, v.id, { mode: "CASH", expectedAmountPaise: w.cashPaise })));
    expect(paid.map((r) => r.status)).toEqual(visits.map(() => 201));
    const numbers = paid.map((r) => r.body.receipt.receiptNo).sort();
    expect(numbers).toEqual(range(20).map((n) => `RC-3334-${String(n).padStart(6, "0")}`));
    expect(paid.map((r) => r.body.visit.token.no).sort((a, b) => a - b)).toEqual(range(20));
  });

  it("two cashiers paying one visit at once: one receipt, the other 409 already_paid", async () => {
    const { frontOffice, cashier } = await staffAt("2033-06-16T05:00:00Z");
    const second = await loginAs(ctx, { roles: ["cashier"] });
    expect((await openSession(second.browser)).status).toBe(201);
    for (let round = 0; round < 5; round++) {
      const patient = await createPatient(ctx.prisma);
      const visit = (await postVisit(frontOffice.browser, patient.id, visitBody(w))).body.visit;
      const body = { mode: "CASH", expectedAmountPaise: w.cashPaise };
      const results = await Promise.all([pay(cashier.browser, visit.id, body), pay(second.browser, visit.id, body)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const refused = results.find((r) => r.status === 409);
      const receipt = results.find((r) => r.status === 201).body.receipt;
      expect(refused.body).toMatchObject({ code: "already_paid", receiptId: receipt.id });
      const count = await ctx.prisma.receipt.count({ where: { encounterId: visit.id } });
      expect(count).toBe(1);
    }
  });

  it("10 visits that get their token at once, for one doctor, at once: tokens 1-10", async () => {
    const { frontOffice } = await staffAt("2033-06-17T05:00:00Z");
    const patients = [];
    for (let i = 0; i < 10; i++) patients.push(await createPatient(ctx.prisma));
    const panel = { kind: "PANEL", priceListId: w.panel.id, reference: "TPA 10" };
    const results = await Promise.all(patients.map((p) => postVisit(frontOffice.browser, p.id, visitBody(w, { payer: panel }))));
    expect(results.map((r) => r.status)).toEqual(patients.map(() => 201));
    expect(results.map((r) => r.body.visit.token.no).sort((a, b) => a - b)).toEqual(range(10));
  });

  it("two counters starting one patient's visit with one doctor at once: one visit, the other 409 visit_exists", async () => {
    const { frontOffice } = await staffAt("2033-06-18T05:00:00Z");
    const other = await loginAs(ctx, { roles: ["front_office"] });
    const patient = await createPatient(ctx.prisma);
    const results = await Promise.all([postVisit(frontOffice.browser, patient.id, visitBody(w)), postVisit(other.browser, patient.id, visitBody(w))]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const created = results.find((r) => r.status === 201).body.visit;
    expect(results.find((r) => r.status === 409).body).toMatchObject({ code: "visit_exists", visitId: created.id });
  });
});
