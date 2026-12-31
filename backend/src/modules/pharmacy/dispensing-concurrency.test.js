// Concurrency (spec slice 8, section 7): 50 parallel one-unit dispenses against the last 10 units
// dispense exactly 10 and refuse 40 with insufficient_stock, leaving no negative stock and a ledger
// that adds up; and parallel dispenses of one prescription make exactly one.
// Test files on one worker share a database, and dispensing takes the earliest-expiry stock of the item from any batch: the
// "last 10 units" test therefore uses PANTO-40, which no other test file stocks (the emergency tests leave AMLO-5 on the
// shelf, and with that stock all 50 dispenses succeeded in a full run), and checks that nothing else is on hand first.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { dispense, onHand, pharmacyWorld, receiptLine, signedRx, stockUp } from "#test/pharmacy-fixtures.js";

let ctx;
let w;
let o;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await pharmacyWorld(ctx);
  o = await opdWorld(ctx);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
}, 60_000);
afterAll(() => ctx.close());

const puff = { frequency: "OD" };
/** The item of the "last 10 units" test: one no other test file puts into stock. */
const LAST = "PANTO-40";

describe("parallel dispenses", () => {
  it("50 one-unit dispenses of the last 10 units: exactly 10 succeed, the rest are insufficient_stock", async () => {
    const elsewhere = Object.values(await onHand(LAST)).reduce((a, b) => a + b, 0);
    expect(elsewhere, `another test file left ${LAST} on the shelf of this worker's database: give this test an item nobody else stocks`).toBe(0);
    await stockUp(w, [receiptLine(w, LAST, "SB-LAST", { quantity: 10, mrpPackPaise: 18000, costPackPaise: 12000 })]);
    const rxs = [];
    for (let i = 0; i < 50; i += 5) {
      rxs.push(...(await Promise.all(Array.from({ length: 5 }, () => signedRx(ctx, w, o, [[LAST, puff]])))));
    }
    const results = await Promise.all(rxs.map((rx) => dispense(w.pharmacist.browser, rx, [[LAST, { quantity: 1 }]])));
    const ok = results.filter((r) => r.status === 201);
    const refused = results.filter((r) => r.status === 409);
    expect(ok).toHaveLength(10);
    expect(refused).toHaveLength(40);
    for (const r of refused) expect(r.body.code).toBe("insufficient_stock");
    expect(await onHand(LAST)).toEqual({ "SB-LAST": 0 });
    const ledger = await ownerExec("SELECT sum(quantity)::int AS net, count(*)::int AS n FROM stock_ledger l JOIN drug_batch b ON b.id = l.batch_id WHERE b.batch_no = 'SB-LAST'");
    expect(ledger.rows[0]).toEqual({ net: 0, n: 11 });
  }, 180_000);

  it("parallel dispenses of one prescription make exactly one", async () => {
    await stockUp(w, [receiptLine(w, "AMLO-5", "SB-MANY", { quantity: 100, mrpPackPaise: 18000, costPackPaise: 12000 })]);
    const rx = await signedRx(ctx, w, o, [["AMLO-5", puff]]);
    const results = await Promise.all(Array.from({ length: 8 }, () => dispense(w.pharmacist.browser, rx, [["AMLO-5", { quantity: 1 }]])));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 201)) expect(r.body.code).toBe("already_dispensed");
    expect((await ownerExec("SELECT 1 FROM dispense WHERE prescription_id = $1", [rx.rxId])).rowCount).toBe(1);
  }, 60_000);
});
