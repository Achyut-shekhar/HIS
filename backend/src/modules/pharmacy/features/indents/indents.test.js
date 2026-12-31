// Slice 29, E6 and E7: indents (unit scope, the non-formulary rule, usual use), issue (earliest expiry first, expired skipped, racing issues), acknowledging, and transfers through the
// in-transit store with the transit loss of a shortfall. Every test makes its own units, stores, items and stock.
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { reauth } from "#test/admin-fixtures.js";
import { createTestContext, loginAs, resetRateLimits, testDb } from "#test/helpers.js";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { APPROVALS } from "../store-setup/store-setup-fixtures.js";
import { P, key, newDrug, newStore, newUnit, onHand, rows, setExpiry, stockIn, storeId, withTriggersOff } from "../counts/stock-docs-fixtures.js";

let ctx;
let keeper;
let ms;
let mainId;
let transitId;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  await seedPharmacy(ctx.prisma);
  keeper = await loginAs(ctx, { roles: ["store_keeper"] });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  mainId = await storeId("MAIN");
  transitId = await storeId("TRANSIT");
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await withTriggersOff("approval_request", ["approval_request_guard"], (c) =>
    c.query("UPDATE approval_request SET status = 'REJECTED', decision_note = 'Test cleanup', decided_by_id = $1::uuid, decided_at = now() WHERE kind = 'pharmacy.stock_adjustment' AND status = 'PENDING'", [ms.user.id]),
  ).catch(() => {});
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const decide = async (who, id) => {
  await reauth(ctx, who.browser, who.user);
  const detail = await who.browser.get(`${APPROVALS}/${id}`);
  return who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: detail.body.request?.payloadHash ?? "0".repeat(64) });
};
async function wardWorld() {
  const unit = await newUnit("WARD");
  const other = await newUnit("WARD");
  const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
  const otherNurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: other.id });
  return { unit, other, nurse, otherNurse };
}
const indentBody = (unitId, lines, note = null) => ({ unitId, note, lines: lines.map(([item, units]) => ({ itemId: item.id, units })) });
const raiseIndent = (who, body) => who.browser.post(`${P}/indents`, body, key());
const issue = (indentId, version, lines, who = keeper) => who.browser.post(`${P}/indents/${indentId}/issues`, { version, lines }, key());
const ledgerOf = (store, batchId) => rows("SELECT reason::text AS reason, quantity FROM stock_ledger WHERE store_id = $1::uuid AND batch_id = $2::uuid ORDER BY created_at, id", [store, batchId]);
const suffix = () => Math.random().toString(36).slice(2, 6).toUpperCase();

describe("indents", () => {
  it("raises an indent for the nurse's own ward, numbers it and refuses another ward", async () => {
    const w = await wardWorld();
    const d = await newDrug({ inFormulary: true });
    const res = await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 30]], "For the night"));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.indent).toMatchObject({ status: "SUBMITTED", unit: { id: w.unit.id }, lineCount: 1 });
    expect(res.body.indent.number).toMatch(/^IND\/20\d\d-\d\d\/\d{6}$/);
    expect((await raiseIndent(w.nurse, indentBody(w.other.id, [[d, 5]]))).status).toBe(404);
    expect((await w.otherNurse.browser.get(`${P}/indents/${res.body.indent.id}`)).status).toBe(404);
    expect((await w.nurse.browser.get(`${P}/indents/${res.body.indent.id}`)).status).toBe(200);
  });

  it("replays the same Idempotency-Key as one indent", async () => {
    const w = await wardWorld();
    const d = await newDrug({ inFormulary: true });
    const k = key();
    const a = await w.nurse.browser.post(`${P}/indents`, indentBody(w.unit.id, [[d, 3]]), k);
    const b = await w.nurse.browser.post(`${P}/indents`, indentBody(w.unit.id, [[d, 3]]), k);
    expect(b.body.indent.id).toBe(a.body.indent.id);
    expect((await rows("SELECT count(*)::int AS n FROM pharmacy_indent WHERE unit_id = $1::uuid", [w.unit.id]))[0].n).toBe(1);
  });

  it("refuses a medicine outside the formulary with no approved use, and an inactive item", async () => {
    const w = await wardWorld();
    const d = await newDrug({ inFormulary: false });
    const res = await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 5]]));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("non_formulary_not_approved");
    const e = await newDrug({ inFormulary: true });
    await withTriggersOff("drug_item", [], (c) => c.query("UPDATE drug_item SET active = false WHERE id = $1::uuid", [e.id]));
    expect((await raiseIndent(w.nurse, indentBody(w.unit.id, [[e, 5]]))).body.code).toBe("item_inactive");
  });

  it("shows the usual use of the last 90 days and highlights a request above 1.5 times it", async () => {
    const w = await wardWorld();
    const d = await newDrug({ inFormulary: true });
    const none = await w.nurse.browser.post(`${P}/indents/usual-use`, { unitId: w.unit.id, lines: [{ itemId: d.id, units: 10 }] });
    expect(none.body.lines[0]).toMatchObject({ units90: 0, highlight: "NO_USE" });
    await stockIn(mainId, d.id, 500);
    const first = (await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 90]]))).body.indent;
    expect((await issue(first.id, first.version, [{ lineId: first.lines[0].id, units: 90 }])).status).toBe(201);
    const after = await w.nurse.browser.post(`${P}/indents/usual-use`, { unitId: w.unit.id, lines: [{ itemId: d.id, units: 45 }] });
    expect(after.body.lines[0]).toMatchObject({ units90: 90, usualMonthlyUse: 30, highlight: null });
    const high = await w.nurse.browser.post(`${P}/indents/usual-use`, { unitId: w.unit.id, lines: [{ itemId: d.id, units: 46 }] });
    expect(high.body.lines[0].highlight).toBe("ABOVE_USUAL");
  });

  it("counts use across midnight IST by hospital day (an issue made just before and just after midnight IST both count)", async () => {
    const w = await wardWorld();
    const d = await newDrug({ inFormulary: true });
    await stockIn(mainId, d.id, 100);
    const ind = (await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 20]]))).body.indent;
    const res = await issue(ind.id, ind.version, [{ lineId: ind.lines[0].id, units: 20 }]);
    // Plant the issue 89 hospital days ago at 23:59 IST (inside the window) and 91 days ago (outside): the window is the hospital day, not 24-hour blocks.
    const stamp = (daysAgo, hhmm) => `((hospital_today() - ${daysAgo})::text || ' ${hhmm}+05:30')::timestamptz`;
    const plant = (when) =>
      withTriggersOff("pharmacy_issue", ["pharmacy_issue_guard"], async (c) => {
        await c.query("ALTER TABLE pharmacy_issue DISABLE TRIGGER USER"); // the stamp trigger keeps created_at
        await c.query(`UPDATE pharmacy_issue SET created_at = ${when} WHERE id = $1::uuid`, [res.body.issue.id]);
        await c.query("ALTER TABLE pharmacy_issue ENABLE TRIGGER USER");
      });
    await plant(stamp(89, "23:59"));
    const inside = await w.nurse.browser.post(`${P}/indents/usual-use`, { unitId: w.unit.id, lines: [{ itemId: d.id, units: 20 }] });
    expect(inside.body.lines[0].units90).toBe(20);
    await plant(stamp(90, "00:01"));
    const outside = await w.nurse.browser.post(`${P}/indents/usual-use`, { unitId: w.unit.id, lines: [{ itemId: d.id, units: 20 }] });
    expect(outside.body.lines[0].units90).toBe(0);
  });

  it("cancels before any issue only, by the raiser", async () => {
    const w = await wardWorld();
    const d = await newDrug({ inFormulary: true });
    await stockIn(mainId, d.id, 100);
    const a = (await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 10]]))).body.indent;
    const colleague = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.unit.id });
    expect((await colleague.browser.post(`${P}/indents/${a.id}/cancel`, { version: a.version, reason: null })).status).toBe(403);
    const ok = await w.nurse.browser.post(`${P}/indents/${a.id}/cancel`, { version: a.version, reason: "Raised twice" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.indent.status).toBe("CANCELLED");
    const b = (await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 10]]))).body.indent;
    await issue(b.id, b.version, [{ lineId: b.lines[0].id, units: 4 }]);
    const late = await w.nurse.browser.post(`${P}/indents/${b.id}/cancel`, { version: b.version + 1, reason: "Too late" });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("indent_not_open");
  });
});

describe("issue", () => {
  it("takes the earliest expiry first, skips expired batches and, with equal expiry, the lower batch number", async () => {
    const w = await wardWorld();
    const d = await newDrug({ inFormulary: true });
    const late = await stockIn(mainId, d.id, 50, { expiryDays: 300, batchNo: `BLATE${suffix()}` });
    const bB = await stockIn(mainId, d.id, 20, { expiryDays: 200, batchNo: `BTWO${suffix()}` });
    const bA = await stockIn(mainId, d.id, 20, { expiryDays: 200, batchNo: `BONE${suffix()}` });
    const gone = await stockIn(mainId, d.id, 99, { expiryDays: 200 });
    await setExpiry(gone.batchId, -1);
    const ind = (await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 55]]))).body.indent;
    const plan = await keeper.browser.get(`${P}/indents/${ind.id}/issue-plan`);
    expect(plan.status, JSON.stringify(plan.body)).toBe(200);
    expect(plan.body.lines[0].usableStock).toBe(90);
    const res = await issue(ind.id, ind.version, [{ lineId: ind.lines[0].id, units: 55 }]);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const got = Object.fromEntries(res.body.issue.rows.map((r) => [r.batchNo, r.units]));
    expect(got).toEqual({ [bA.batchNo]: 20, [bB.batchNo]: 20, [late.batchNo]: 15 });
    expect(await onHand(mainId, gone.batchId)).toBe(99);
    expect(res.body.issue.status).toBe("ISSUED");
    expect((await ledgerOf(mainId, bA.batchId)).map((r) => r.reason)).toEqual(["RECEIPT", "ISSUE"]);
    expect(res.body.indent.status).toBe("CLOSED");
  });

  it("refuses units beyond what is in date, and beyond what is still requested", async () => {
    const w = await wardWorld();
    const d = await newDrug({ inFormulary: true });
    await stockIn(mainId, d.id, 10);
    const ind = (await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 15]]))).body.indent;
    const short = await issue(ind.id, ind.version, [{ lineId: ind.lines[0].id, units: 15 }]);
    expect(short.status).toBe(409);
    expect(short.body.code).toBe("insufficient_stock");
    const plenty = await issue(ind.id, ind.version, [{ lineId: ind.lines[0].id, units: 16 }]);
    expect(plenty.body.code).toBe("issue_over_request");
  });

  it("closes a line with a reason and closes the indent when every line is done", async () => {
    const w = await wardWorld();
    const a = await newDrug({ inFormulary: true });
    const b = await newDrug({ inFormulary: true });
    await stockIn(mainId, a.id, 10);
    const ind = (await raiseIndent(w.nurse, indentBody(w.unit.id, [[a, 10], [b, 10]]))).body.indent;
    const lineOf = (item) => ind.lines.find((l) => l.item.id === item.id).id;
    const res = await issue(ind.id, ind.version, [
      { lineId: lineOf(a), units: 10 },
      { lineId: lineOf(b), units: 0, close: { reason: "OUT_OF_STOCK", note: null } },
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.indent.status).toBe("CLOSED");
  });

  it("two issues racing for the last units: one wins, the other is refused, the balance never goes negative", async () => {
    const w = await wardWorld();
    const d = await newDrug({ inFormulary: true });
    const s = await stockIn(mainId, d.id, 10);
    const i1 = (await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 10]]))).body.indent;
    const i2 = (await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 10]]))).body.indent;
    const results = await Promise.all([issue(i1.id, i1.version, [{ lineId: i1.lines[0].id, units: 10 }]), issue(i2.id, i2.version, [{ lineId: i2.lines[0].id, units: 10 }])]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await onHand(mainId, s.batchId)).toBe(0);
  });

  it("a ward nurse cannot issue; the unit's nurse acknowledges (less with a reason) and another ward's nurse cannot", async () => {
    const w = await wardWorld();
    const d = await newDrug({ inFormulary: true });
    await stockIn(mainId, d.id, 40);
    const ind = (await raiseIndent(w.nurse, indentBody(w.unit.id, [[d, 40]]))).body.indent;
    expect((await issue(ind.id, ind.version, [{ lineId: ind.lines[0].id, units: 5 }], w.nurse)).status).toBe(403);
    const is = (await issue(ind.id, ind.version, [{ lineId: ind.lines[0].id, units: 40 }])).body.issue;
    const body = (units, reason = null) => ({ version: is.version, lines: [{ lineId: ind.lines[0].id, receivedUnits: units }], reason });
    expect((await w.otherNurse.browser.post(`${P}/issues/${is.id}/acknowledge`, body(40))).status).toBe(404);
    expect((await w.nurse.browser.post(`${P}/issues/${is.id}/acknowledge`, body(38))).status).toBe(422);
    const ok = await w.nurse.browser.post(`${P}/issues/${is.id}/acknowledge`, body(38, "Two ampoules broken"));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.issue).toMatchObject({ status: "ACKNOWLEDGED", short: true });
    expect((await w.nurse.browser.post(`${P}/issues/${is.id}/acknowledge`, body(38, "Two ampoules broken"))).body.code).toBe("issue_state_changed");
    expect((await keeper.browser.get(`${P}/issues?short=1`)).body.issues.map((x) => x.id)).toContain(is.id);
  });
});

describe("transfers through the in-transit store", () => {
  async function transferred(units = 30) {
    const store = await newStore();
    const d = await newDrug({ inFormulary: true });
    const s = await stockIn(mainId, d.id, 100);
    // The store's own staff (unit_stores, granted on the store's unit) raise the indent and receive the transfer; the keeper issues it.
    const pharmacist = await loginAs(ctx, { roles: ["unit_stores"], unitId: store.unitId });
    const ind = (await pharmacist.browser.post(`${P}/indents`, indentBody(store.unitId, [[d, units]]), key())).body.indent;
    const res = await issue(ind.id, ind.version, [{ lineId: ind.lines[0].id, units }]);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { store, d, s, pharmacist, issue: res.body.issue };
  }
  const receiveBody = (t, minus = 0, reason = null) => ({ version: t.issue.version, rows: t.issue.rows.map((r) => ({ rowId: r.id, receivedUnits: r.units - minus })), reason });

  it("moves stock out of MAIN into TRANSIT at issue and into the store at receipt", async () => {
    const t = await transferred(30);
    expect(await onHand(mainId, t.s.batchId)).toBe(70);
    expect(await onHand(transitId, t.s.batchId)).toBe(30);
    expect(t.issue.status).toBe("IN_TRANSIT");
    expect((await t.pharmacist.browser.get(`${P}/transfers?storeCode=${t.store.code}`)).body.transfers.map((x) => x.id)).toContain(t.issue.id);
    const res = await t.pharmacist.browser.post(`${P}/transfers/${t.issue.id}/receive`, receiveBody(t), key());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.transfer.status).toBe("RECEIVED");
    expect(res.body.adjustment).toBeNull();
    expect(await onHand(transitId, t.s.batchId)).toBe(0);
    expect(await onHand(t.store.id, t.s.batchId)).toBe(30);
  });

  it("turns a shortfall into a transit loss adjustment; approving it writes the units off TRANSIT", async () => {
    const t = await transferred(30);
    const res = await t.pharmacist.browser.post(`${P}/transfers/${t.issue.id}/receive`, receiveBody(t, 4, "Carton torn on the way"), key());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.adjustment).toMatchObject({ source: "TRANSIT_LOSS", status: "PENDING", lineCount: 1 });
    expect(await onHand(t.store.id, t.s.batchId)).toBe(26);
    expect(await onHand(transitId, t.s.batchId)).toBe(4);
    const ok = await decide(ms, res.body.approvalRequest.id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await onHand(transitId, t.s.batchId)).toBe(0);
  });

  it("refuses receiving more than was issued, and a shortfall without a reason", async () => {
    const t = await transferred(10);
    expect((await t.pharmacist.browser.post(`${P}/transfers/${t.issue.id}/receive`, receiveBody(t, -1), key())).status).toBe(422);
    expect((await t.pharmacist.browser.post(`${P}/transfers/${t.issue.id}/receive`, receiveBody(t, 2), key())).status).toBe(422);
  });

  it("refuses, in the database, a transit loss beyond what was short on receipt", async () => {
    const t = await transferred(30);
    const res = await t.pharmacist.browser.post(`${P}/transfers/${t.issue.id}/receive`, receiveBody(t, 4, "Carton torn on the way"), key());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = t.issue.rows[0];
    await app.query("BEGIN");
    let failure = null;
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [t.pharmacist.user.id]);
      const a = (await app.query("INSERT INTO pharmacy_stock_adjustment (number, source, store_id, issue_id, value_paise) VALUES ('ADJ/2026-27/990004', 'TRANSIT_LOSS', $1::uuid, $2::uuid, 1) RETURNING id::text AS id", [transitId, t.issue.id])).rows[0];
      await app.query("INSERT INTO pharmacy_adjustment_line (adjustment_id, batch_id, difference_units, reason, value_paise, issue_row_id) VALUES ($1::uuid, $2::uuid, -5, 'MISSING', 1, $3::uuid)", [a.id, t.s.batchId, row.id]);
    } catch (e) {
      failure = e;
    } finally {
      await app.query("ROLLBACK").catch(() => {});
    }
    expect(failure?.code, failure?.message).toBe("HIS38");
  });

  it("a nurse of another unit cannot see or receive the transfer", async () => {
    const t = await transferred(10);
    const w = await wardWorld();
    expect((await w.nurse.browser.get(`${P}/transfers/${t.issue.id}`)).status).toBe(403);
    // The keeper issued it: the issuer never receives it (and the screen does not offer it).
    expect((await keeper.browser.post(`${P}/transfers/${t.issue.id}/receive`, receiveBody(t), key())).status).toBe(403);
    expect((await t.pharmacist.browser.post(`${P}/transfers/${t.issue.id}/receive`, receiveBody(t), key())).status).toBe(200);
  });
});
