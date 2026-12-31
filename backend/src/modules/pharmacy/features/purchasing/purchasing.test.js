// Slice 29, E4 and E5: purchase orders (numbers, contract-priced lines, the non-formulary rule, approval within a limit, a contract that changed, cancel and short-close) and the
// goods receipt against an order (units and packs, accepted, damaged, excess and rejected packs, batch mismatch, racing receipts, nothing stocked that was rejected), with the
// database's HIS37 and HIS38 backstops tried as raw SQL as the application role. Every test makes its own vendor, items and contracts.
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { createTestRole, reauth } from "#test/admin-fixtures.js";
import { createTestContext, loginAs, resetRateLimits, testDb } from "#test/helpers.js";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { consultVisit } from "#test/opd-fixtures.js";
import { careWorld } from "#test/ward-care-fixtures.js";
import { APPROVALS, limitedApprover, plantLimit } from "../store-setup/store-setup-fixtures.js";
import { P, batchNo, endContract, invoiceNo, key, newDrug, newVendor, orderBody, plantContract, rows, today, vendorWithContracts, withTriggersOff } from "./purchasing-fixtures.js";

let ctx;
let officer;
let officer2;
let keeper;
let manager;
let ms;
let app;
let mainStoreId;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  await seedPharmacy(ctx.prisma);
  officer = await loginAs(ctx, { roles: ["purchase_officer"] });
  officer2 = await loginAs(ctx, { roles: ["purchase_officer"] });
  keeper = await loginAs(ctx, { roles: ["store_keeper"] });
  manager = await loginAs(ctx, { roles: ["materials_manager"] });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  mainStoreId = (await rows("SELECT id::text AS id FROM pharmacy_store WHERE code = 'MAIN'"))[0].id;
}, 300_000);
afterAll(async () => {
  // The requests this file left waiting would crowd the Inbox (it shows 100) of other test files on this worker: close them.
  await withTriggersOff("approval_request", ["approval_request_guard"], (c) =>
    c.query("UPDATE approval_request SET status = 'REJECTED', decision_note = 'Test cleanup', decided_by_id = $1::uuid, decided_at = now() WHERE kind = 'pharmacy.purchase_order' AND status = 'PENDING'", [manager.user.id]),
  ).catch(() => {});
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const decide = async (who, id, action = "approve") => {
  await reauth(ctx, who.browser, who.user);
  const detail = await who.browser.get(`${APPROVALS}/${id}`);
  return who.browser.post(`${APPROVALS}/${id}/${action}`, action === "approve" ? { expectedPayloadHash: detail.body.request?.payloadHash ?? "0".repeat(64) } : { note: "Not needed now" });
};
const raise = (who, body, headers = key()) => who.browser.post(`${P}/purchase-orders`, body, headers);
const raised = async (who, body) => {
  const res = await raise(who, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
/** An approved order for the packs, by the manager. */
const approvedOrder = async (specs, packs, { approver = manager } = {}) => {
  const set = await vendorWithContracts(specs);
  const { order, approvalRequest } = await raised(officer, orderBody(set.vendor, set.items.map((it, i) => [it, packs[i]])));
  const ok = await decide(approver, approvalRequest.id);
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  const got = await officer.browser.get(`${P}/purchase-orders/${order.id}`);
  return { ...set, order: got.body.order, approvalRequestId: approvalRequest.id };
};
const lineOf = (order, item) => order.lines.find((l) => l.item.id === item.id);
const receive = (who, orderId, body, headers = key()) => who.browser.post(`${P}/purchase-orders/${orderId}/receipts`, body, headers);
const goodBatch = (over = {}) => ({ batchNo: batchNo(), expiryDate: addDays(today(), 400), mrpPackPaise: 20_000, packs: 1, damagedPacks: 0, excessPacks: 0, ...over });
const receiptBody = (lines, over = {}) => ({ invoiceNo: invoiceNo(), invoiceDate: today(), lines, ...over });
const ledgerUnits = async (batchNos) =>
  Number((await rows("SELECT coalesce(sum(k.quantity), 0)::int AS n FROM stock_ledger k JOIN drug_batch b ON b.id = k.batch_id WHERE k.store_id = $1::uuid AND b.batch_no = ANY($2::text[])", [mainStoreId, batchNos]))[0].n);
const asApp = async (userId, statements) => {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    let last;
    for (const [sql, params = []] of statements) last = await app.query(sql, params);
    return { ok: true, result: last };
  } catch (e) {
    return { ok: false, code: e.code, message: e.message };
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
};

describe("raising a purchase order", () => {
  it("prices every line from the vendor's contract, to the paisa, numbers it and asks for approval", async () => {
    const { vendor, items } = await vendorWithContracts([
      { packSize: 10, ratePackPaise: 12_345 },
      { packSize: 1, ratePackPaise: 99_999 },
    ]);
    const res = await raise(officer, orderBody(vendor, [[items[0], 7], [items[1], 3]], { note: "For the ward" }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { order, approvalRequest } = res.body;
    expect(order.number).toMatch(/^PO\/20\d\d-\d\d\/\d{6}$/);
    expect(order).toMatchObject({ status: "WAITING", vendor: { id: vendor.id }, lineCount: 2, totalPaise: 7 * 12_345 + 3 * 99_999, overdue: false, blockedBy: null });
    expect(order.totalPaise).toBe(386_412);
    expect(lineOf(order, items[0])).toMatchObject({ packs: 7, packSize: 10, ratePackPaise: 12_345, lineTotalPaise: 86_415, acceptedPacks: 0, duePacks: 7, nonFormulary: false });
    expect(lineOf(order, items[1])).toMatchObject({ packs: 3, packSize: 1, ratePackPaise: 99_999, lineTotalPaise: 299_997 });
    expect(approvalRequest).toMatchObject({ kind: "pharmacy.purchase_order", status: "PENDING" });
    const [limited] = await rows("SELECT amount_paise::text AS a FROM pharmacy_limited_amount WHERE kind = 'pharmacy.purchase_order' AND subject_id = $1::uuid", [order.id]);
    expect(limited.a).toBe("386412");
  });

  it("numbers orders one after another in the financial year, each once", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 5, ratePackPaise: 1_000 }]);
    const a = await raised(officer, orderBody(vendor, [[items[0], 1]]));
    const b = await raised(officer, orderBody(vendor, [[items[0], 1]]));
    const n = (o) => Number(o.number.split("/")[2]);
    expect(n(b.order)).toBe(n(a.order) + 1);
    expect(a.order.number.split("/").slice(0, 2)).toEqual(b.order.number.split("/").slice(0, 2));
  });

  it("refuses a price, a pack size or a status in the request (strict), and a repeated item", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const base = orderBody(vendor, [[items[0], 2]]);
    for (const bad of [
      { ...base, lines: [{ itemId: items[0].id, packs: 2, ratePackPaise: 1 }] },
      { ...base, lines: [{ itemId: items[0].id, packs: 2, packSize: 1 }] },
      { ...base, status: "APPROVED" },
      { ...base, totalPaise: 1 },
      { ...base, lines: [{ itemId: items[0].id, packs: 1 }, { itemId: items[0].id, packs: 1 }] },
      { ...base, lines: [{ itemId: items[0].id, packs: 0 }] },
      { ...base, lines: [] },
    ]) {
      expect((await raise(officer, bad)).status, JSON.stringify(bad)).toBe(422);
    }
  });

  it("replays the same Idempotency-Key as the same order, once", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const body = orderBody(vendor, [[items[0], 2]]);
    const k = key();
    const a = await raise(officer, body, k);
    const b = await raise(officer, body, k);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.order.id).toBe(a.body.order.id);
    expect((await rows("SELECT count(*)::int AS n FROM pharmacy_purchase_order WHERE vendor_id = $1::uuid", [vendor.id]))[0].n).toBe(1);
    expect((await raise(officer, { ...body, expectedDate: addDays(today(), 9) }, k)).status).toBeGreaterThanOrEqual(400); // the same key with another body is refused
  });

  it("refuses an item with no current contract with that vendor, and a contract that starts later or has ended", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const other = await newDrug({ inFormulary: true });
    const none = await raise(officer, orderBody(vendor, [[items[0], 1], [other, 1]]));
    expect(none.status).toBe(409);
    expect(none.body).toMatchObject({ code: "no_rate_contract", lines: [1], itemIds: [other.id] });
    const later = await newDrug({ inFormulary: true });
    await plantContract({ vendorId: vendor.id, itemId: later.id, packSize: 4, ratePackPaise: 100, validFrom: addDays(today(), 3) });
    const ended = await newDrug({ inFormulary: true });
    await plantContract({ vendorId: vendor.id, itemId: ended.id, packSize: 4, ratePackPaise: 100, validFrom: addDays(today(), -30), validTo: addDays(today(), -1) });
    for (const it of [later, ended]) expect((await raise(officer, orderBody(vendor, [[it, 1]]))).body.code).toBe("no_rate_contract");
    const edge = await newDrug({ inFormulary: true });
    await plantContract({ vendorId: vendor.id, itemId: edge.id, packSize: 4, ratePackPaise: 100, validFrom: addDays(today(), -30), validTo: today() }); // the last valid day counts
    expect((await raise(officer, orderBody(vendor, [[edge, 1]]))).status).toBe(201);
  });

  it("refuses an inactive vendor or item, an unknown vendor or item (404), and an expected date in the past or over a year away", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    expect((await raise(officer, orderBody(vendor, [[items[0], 1]], { expectedDate: addDays(today(), -1) }))).status).toBe(422);
    expect((await raise(officer, orderBody(vendor, [[items[0], 1]], { expectedDate: addDays(today(), 400) }))).status).toBe(422);
    expect((await raise(officer, orderBody(vendor, [[items[0], 1]], { expectedDate: today() }))).status).toBe(201);
    expect((await raise(officer, orderBody({ id: randomUUID() }, [[items[0], 1]]))).status).toBe(404);
    expect((await raise(officer, orderBody(vendor, [[{ id: randomUUID() }, 1]]))).status).toBe(404);
    await rows("UPDATE drug_item SET active = false WHERE id = $1::uuid", [items[0].id]);
    const inactiveItem = await raise(officer, orderBody(vendor, [[items[0], 1]]));
    expect(inactiveItem.status).toBe(422);
    expect(inactiveItem.body.code).toBe("item_inactive");
    await rows("UPDATE vendor SET active = false WHERE id = $1::uuid", [vendor.id]);
    expect((await raise(officer, orderBody(vendor, [[items[0], 1]]))).body.code).toBe("vendor_inactive");
  });

  it("a non-formulary medicine needs an approved use in the last 30 days (any patient); a formulary one does not", async () => {
    const set = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }], { inFormulary: false });
    const [nf] = set.items;
    const refused = await raise(officer, orderBody(set.vendor, [[nf, 1]]));
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "non_formulary_not_approved", lines: [0], itemIds: [nf.id] });
    // a use approved 40 days ago does not count, one approved 20 days ago does (planted: needs any patient and encounter that exist)
    const w = await careWorld(ctx);
    const { visit, patient } = await consultVisit(ctx, w.o);
    const enc = { pid: patient.id, eid: visit.id };
    {
      const plant = (days) =>
        withTriggersOff("pharmacy_non_formulary_use", ["pharmacy_non_formulary_use_guard"], (c) =>
          c.query(
            "INSERT INTO pharmacy_non_formulary_use (patient_id, encounter_id, encounter_kind, item_id, reason, status, decided_at) VALUES ($1::uuid, $2::uuid, 'VISIT', $3::uuid, 'The formulary has no substitute', 'APPROVED', now() - make_interval(days => $4))",
            [enc.pid, enc.eid, nf.id, days],
          ),
        );
      await plant(40);
      expect((await raise(officer, orderBody(set.vendor, [[nf, 1]]))).status).toBe(409);
      await plant(20);
      const ok = await raise(officer, orderBody(set.vendor, [[nf, 1]]));
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect(lineOf(ok.body.order, nf).nonFormulary).toBe(true);
    }
    const formulary = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    expect((await raise(officer, orderBody(formulary.vendor, [[formulary.items[0], 1]]))).status).toBe(201);
  });

  it("only a purchase officer raises (a store keeper, a materials manager and the medical superintendent cannot)", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const body = orderBody(vendor, [[items[0], 1]]);
    expect((await raise(keeper, body)).status).toBe(403);
    expect((await raise(manager, body)).status).toBe(403);
    expect((await raise(ms, body)).status).toBe(403);
  });
});

describe("approving a purchase order", () => {
  it("the materials manager approves within their limit; the order becomes APPROVED and is printable", async () => {
    const { order } = await approvedOrder([{ packSize: 10, ratePackPaise: 12_345 }], [7]);
    expect(order).toMatchObject({ status: "APPROVED", youCan: { cancel: true, shortClose: false, receive: false, print: true } });
    expect(order.decidedBy?.fullName).toBeTruthy();
    const asKeeper = await keeper.browser.get(`${P}/purchase-orders/${order.id}`);
    expect(asKeeper.status).toBe(200);
    expect(asKeeper.body.order.youCan).toMatchObject({ cancel: false, receive: true });
  });

  it("maker is never checker: someone holding both permissions cannot approve their own order", async () => {
    const role = await createTestRole(ctx.prisma, ["pharmacy.purchase.create", "pharmacy.purchase.approve", "pharmacy.purchase.read"]);
    await plantLimit(role.code, "PURCHASE_ORDER", null);
    const both = await loginAs(ctx, { roles: [role.code] });
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const { approvalRequest } = await raised(both, orderBody(vendor, [[items[0], 1]]));
    const own = await decide(both, approvalRequest.id);
    expect(own.status).toBe(403);
    expect(own.body.code).toBe("approval_own_request");
    expect((await decide(ms, approvalRequest.id)).status).toBe(200);
  });

  it("an approver whose limit is below the total is refused by the service (the limit and amount in the problem), marked in lists, and by the database (HIS37)", async () => {
    const smallRole = await createTestRole(ctx.prisma, ["pharmacy.purchase.approve", "pharmacy.purchase.read"]);
    await plantLimit(smallRole.code, "PURCHASE_ORDER", 10_000);
    const small = { who: await loginAs(ctx, { roles: [smallRole.code] }) };
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const { order, approvalRequest } = await raised(officer, orderBody(vendor, [[items[0], 3]])); // 15 000 paise
    const listed = await small.who.browser.get(`${P}/purchase-orders?status=WAITING&vendorId=${vendor.id}`);
    expect(listed.body.orders.find((o) => o.id === order.id).blockedBy).toBe("above_your_limit");
    const summary = await small.who.browser.get(`${APPROVALS}/${approvalRequest.id}`);
    expect(summary.body.request.blockedBy).toBe("above_your_limit");
    expect(summary.body.request.summary).toMatch(new RegExp(`^Purchase order ${order.number}: .+, 1 line, `)); // the vendor's name is in the Inbox text, not "undefined"
    expect(summary.body.request.summary).not.toContain("undefined");
    // A vendor whose name holds a phone number: the order is raised, and the number is not in the Inbox text (it was a 500)
    const phoned = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    await rows("UPDATE vendor SET name = $2 WHERE id = $1::uuid", [phoned.vendor.id, "Phone vendor 9876543210"]);
    const second = await raised(officer, orderBody(phoned.vendor, [[phoned.items[0], 1]]));
    expect((await small.who.browser.get(`${APPROVALS}/${second.approvalRequest.id}`)).body.request.summary).toMatch(new RegExp(`^Purchase order ${second.order.number}: Phone vendor …, 1 line, `));
    const refused = await decide(small.who, approvalRequest.id);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "above_approval_limit", limitPaise: 10_000, amountPaise: 15_000 });
    expect((await decide(small.who, approvalRequest.id, "reject")).status).toBe(403); // a reject is checked the same way
    expect((await manager.browser.get(`${P}/purchase-orders/${order.id}`)).body.order.blockedBy).toBeNull(); // the manager's limit (2,00,000) covers it
    // the database, whatever the path: as the application role
    const raw = await asApp(small.who.user.id, [["UPDATE approval_request SET status = 'APPROVED' WHERE id = $1::uuid", [approvalRequest.id]]]);
    expect(raw).toMatchObject({ ok: false, code: "HIS37" });
    const exact = await limitedApprover(ctx, { po: 15_000 }); // exactly the total is allowed
    expect((await decide(exact.who, approvalRequest.id)).status).toBe(200);
  });

  it("a rate changed between raising and approving: the Inbox marks it and the approval is refused (409 rate_contract_changed)", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const { order, approvalRequest } = await raised(officer, orderBody(vendor, [[items[0], 2]]));
    await endContract(vendor.id, items[0].id);
    await plantContract({ vendorId: vendor.id, itemId: items[0].id, packSize: 10, ratePackPaise: 5_500, validFrom: today() });
    const seen = await manager.browser.get(`${APPROVALS}/${approvalRequest.id}`);
    expect(seen.body.request.blockedBy).toBe("rate_contract_changed");
    const refused = await decide(manager, approvalRequest.id);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("rate_contract_changed");
    expect((await manager.browser.get(`${P}/purchase-orders/${order.id}`)).body.order.status).toBe("WAITING");
    expect((await decide(manager, approvalRequest.id, "reject")).status).toBe(200);
    expect((await manager.browser.get(`${P}/purchase-orders/${order.id}`)).body.order.status).toBe("REJECTED");
    const again = await raised(officer, orderBody(vendor, [[items[0], 2]])); // raised again, it takes the new rate
    expect(again.order.lines[0].ratePackPaise).toBe(5_500);
    expect((await decide(manager, again.approvalRequest.id)).status).toBe(200);
  });

  it("an order whose contract ended, or whose vendor was deactivated, since it was raised is refused at the approval", async () => {
    const a = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const ra = await raised(officer, orderBody(a.vendor, [[a.items[0], 1]]));
    await endContract(a.vendor.id, a.items[0].id);
    expect((await decide(manager, ra.approvalRequest.id)).body.code).toBe("rate_contract_changed");
    const b = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const rb = await raised(officer, orderBody(b.vendor, [[b.items[0], 1]]));
    await rows("UPDATE vendor SET active = false WHERE id = $1::uuid", [b.vendor.id]);
    expect((await decide(manager, rb.approvalRequest.id)).body.code).toBe("rate_contract_changed");
  });

  it("a rejected order stays REJECTED; a decided request is not decided twice", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const { order, approvalRequest } = await raised(officer, orderBody(vendor, [[items[0], 1]]));
    expect((await decide(manager, approvalRequest.id, "reject")).status).toBe(200);
    expect((await decide(manager, approvalRequest.id)).status).toBe(409);
    const got = (await officer.browser.get(`${P}/purchase-orders/${order.id}`)).body.order;
    expect(got.status).toBe("REJECTED");
    expect((await officer.browser.post(`${P}/purchase-orders/${order.id}/cancel`, { version: got.version, reason: "Not needed now" })).body.code).toBe("order_not_changeable");
  });
});

describe("the list, the order and guessed ids", () => {
  it("filters by status, vendor and Overdue; Overdue is approved or partly received past the expected date", async () => {
    const o = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [4]);
    const fresh = await raised(officer, orderBody(o.vendor, [[o.items[0], 1]]));
    const ids = async (q) => (await officer.browser.get(`${P}/purchase-orders?vendorId=${o.vendor.id}${q}`)).body.orders.map((x) => x.id);
    expect(await ids("&status=APPROVED")).toEqual([o.order.id]);
    expect(await ids("&status=WAITING")).toEqual([fresh.order.id]);
    expect((await ids("")).sort()).toEqual([o.order.id, fresh.order.id].sort());
    expect(await ids("&status=OVERDUE")).toEqual([]);
    await withTriggersOff("pharmacy_purchase_order", ["pharmacy_purchase_order_guard"], (c) =>
      c.query("UPDATE pharmacy_purchase_order SET order_date = hospital_today() - 10, expected_date = hospital_today() - 3 WHERE id = ANY($1::uuid[])", [[o.order.id, fresh.order.id]]),
    );
    expect(await ids("&status=OVERDUE")).toEqual([o.order.id]); // the waiting one is not overdue
    const listed = (await officer.browser.get(`${P}/purchase-orders?vendorId=${o.vendor.id}`)).body.orders;
    expect(listed.find((x) => x.id === o.order.id).overdue).toBe(true);
    expect(listed.find((x) => x.id === fresh.order.id).overdue).toBe(false);
    expect((await officer.browser.get(`${P}/purchase-orders?status=BOGUS`)).status).toBe(422);
    expect((await officer.browser.get(`${P}/purchase-orders?cursor=not-a-cursor`)).status).toBe(422);
  });

  it("an unknown or guessed id is a 404 on every route; a malformed one is a 422; the other roles are refused", async () => {
    const ghost = randomUUID();
    for (const [method, path, body] of [
      ["get", `purchase-orders/${ghost}`],
      ["get", `purchase-orders/${ghost}/receipts`],
      ["post", `purchase-orders/${ghost}/cancel`, { version: 0, reason: "Not needed now" }],
      ["post", `purchase-orders/${ghost}/short-close`, { version: 0, reason: "Not needed now" }],
    ]) {
      const res = await officer.browser[method](`${P}/${path}`, ...(body ? [body] : []));
      expect(res.status, path).toBe(404);
    }
    expect((await keeper.browser.post(`${P}/purchase-orders/${ghost}/receipts`, receiptBody([{ lineId: randomUUID(), batches: [goodBatch()] }]), key())).status).toBe(404);
    expect((await officer.browser.get(`${P}/purchase-orders/not-a-uuid`)).status).toBe(422);
    const doctor = await loginAs(ctx, { roles: ["doctor"] });
    expect((await doctor.browser.get(`${P}/purchase-orders`)).status).toBe(403);
    expect((await doctor.browser.get(`${P}/direct-receipts`)).status).toBe(403);
  });
});

describe("cancel and short-close", () => {
  const cancel = (who, order, over = {}) => who.browser.post(`${P}/purchase-orders/${order.id}/cancel`, { version: order.version, reason: "Raised by mistake", ...over });
  const shortClose = (who, order, over = {}) => who.browser.post(`${P}/purchase-orders/${order.id}/short-close`, { version: order.version, reason: "The vendor will not supply the rest", ...over });

  it("a waiting order is cancelled only by its raiser (the request is withdrawn); the reason is kept", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const { order, approvalRequest } = await raised(officer, orderBody(vendor, [[items[0], 1]]));
    expect((await cancel(officer2, order)).status).toBe(403);
    expect((await cancel(officer, order, { version: 9 })).status).toBe(409);
    const done = await cancel(officer, order);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.order).toMatchObject({ status: "CANCELLED", closedReason: "Raised by mistake" });
    expect((await decide(manager, approvalRequest.id)).status).toBe(409); // withdrawn: nothing to approve
    expect((await cancel(officer, done.body.order)).body.code).toBe("order_not_changeable");
  });

  it("an approved order is cancelled by any purchase officer before anything is received; not after a part receipt", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [4]);
    const done = await cancel(officer2, a.order);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.order.status).toBe("CANCELLED");
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: a.order.lines[0].id, batches: [goodBatch()] }]))).body.code).toBe("not_receivable");
    const b = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [4]);
    expect((await receive(keeper, b.order.id, receiptBody([{ lineId: b.order.lines[0].id, batches: [goodBatch({ packs: 1 })] }]))).status).toBe(201);
    const late = await cancel(officer, (await officer.browser.get(`${P}/purchase-orders/${b.order.id}`)).body.order);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("order_not_changeable");
    expect((await cancel(keeper, b.order)).status).toBe(403);
  });

  it("short-close is for a partly received order only, by the purchase officer or the materials manager; nothing is due afterwards", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [4]);
    expect((await shortClose(officer, a.order)).status).toBe(409); // nothing received yet
    await receive(keeper, a.order.id, receiptBody([{ lineId: a.order.lines[0].id, batches: [goodBatch({ packs: 3 })] }]));
    const part = (await officer.browser.get(`${P}/purchase-orders/${a.order.id}`)).body.order;
    expect(part).toMatchObject({ status: "PARTLY_RECEIVED", youCan: { shortClose: true, cancel: false, receive: false } });
    expect((await shortClose(keeper, part)).status).toBe(403);
    expect((await shortClose(officer, part, { version: part.version + 5 })).status).toBe(409);
    expect((await shortClose(officer, part, { reason: "no" })).status).toBe(422);
    const done = await shortClose(manager, part);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.order).toMatchObject({ status: "SHORT_CLOSED", closedReason: "The vendor will not supply the rest" });
    expect(done.body.order.lines[0]).toMatchObject({ acceptedPacks: 3, duePacks: 0 });
    expect((await shortClose(officer, done.body.order)).body.code).toBe("order_not_changeable");
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: a.order.lines[0].id, batches: [goodBatch()] }]))).body.code).toBe("not_receivable");
  });

  it("a fully received order cannot be cancelled or short-closed", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [2]);
    await receive(keeper, a.order.id, receiptBody([{ lineId: a.order.lines[0].id, batches: [goodBatch({ packs: 2 })] }]));
    const done = (await officer.browser.get(`${P}/purchase-orders/${a.order.id}`)).body.order;
    expect(done.status).toBe("RECEIVED");
    expect((await cancel(officer, done)).body.code).toBe("order_not_changeable");
    expect((await shortClose(officer, done)).body.code).toBe("order_not_changeable");
  });
});

describe("goods receipt against an order", () => {
  it("puts accepted packs x pack size units into the main store, and records damaged and excess packs without stocking them", async () => {
    const a = await approvedOrder(
      [
        { packSize: 10, ratePackPaise: 12_345 },
        { packSize: 1, ratePackPaise: 4_000 },
      ],
      [7, 3],
    );
    const [l1, l2] = [lineOf(a.order, a.items[0]), lineOf(a.order, a.items[1])];
    const b1 = goodBatch({ packs: 5, damagedPacks: 1, excessPacks: 2 });
    const b2 = goodBatch({ packs: 3 });
    const res = await receive(keeper, a.order.id, receiptBody([{ lineId: l1.id, batches: [b1] }, { lineId: l2.id, batches: [b2] }]));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.order.status).toBe("PARTLY_RECEIVED");
    expect(res.body.order.lines.map((l) => [l.acceptedPacks, l.duePacks]).sort()).toEqual([[3, 0], [5, 2]].sort());
    const row1 = res.body.receipt.lines.find((l) => l.lineId === l1.id);
    expect(row1).toMatchObject({ batchNo: b1.batchNo, orderedPacks: 7, receivedBeforePacks: 0, acceptedPacks: 5, damagedPacks: 1, excessPacks: 2, rejectedPacks: 0, stillDuePacks: 2, packSize: 10, costPackPaise: 12_345, mrpPackPaise: 20_000 });
    expect(await ledgerUnits([b1.batchNo])).toBe(50); // 5 packs x 10, in units
    expect(await ledgerUnits([b2.batchNo])).toBe(3);
    const [cost] = await rows("SELECT cost_pack_paise::text AS c, pack_size FROM drug_batch WHERE batch_no = $1", [b1.batchNo]);
    expect(cost).toEqual({ c: "12345", pack_size: 10 }); // the contract rate, never typed
    // the rest, in a second receipt: received before is 5 now, and the order is RECEIVED
    const b3 = goodBatch({ packs: 2 });
    const second = await receive(keeper, a.order.id, receiptBody([{ lineId: l1.id, batches: [b3] }]));
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.receipt.lines[0]).toMatchObject({ receivedBeforePacks: 5, acceptedPacks: 2, stillDuePacks: 0 });
    expect(second.body.order.status).toBe("RECEIVED"); // line 1: 5 + 2 of 7, line 2: 3 of 3
  });

  it("lists the receipts of an order newest first, each against the order", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [6]);
    const line = a.order.lines[0];
    const r1 = await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch({ packs: 2 })] }]));
    const r2 = await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch({ packs: 4 })] }]));
    expect(r2.body.order.status).toBe("RECEIVED");
    const list = await keeper.browser.get(`${P}/purchase-orders/${a.order.id}/receipts`);
    expect(list.body.receipts.map((r) => r.id)).toEqual([r2.body.receipt.id, r1.body.receipt.id]);
    expect(list.body.receipts.every((r) => r.orderId === a.order.id && r.orderNumber === a.order.number)).toBe(true);
    expect(list.body.receipts[0].lines[0]).toMatchObject({ receivedBeforePacks: 2, acceptedPacks: 4, stillDuePacks: 0 });
  });

  it("rejects a batch with 90 days or less of shelf life: recorded, never stocked, never a drug batch; 91 days is accepted", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [10]);
    const line = a.order.lines[0];
    const short = goodBatch({ packs: 4, expiryDate: addDays(today(), 90) });
    const longer = goodBatch({ packs: 2, expiryDate: addDays(today(), 91) });
    const res = await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [short, longer] }]));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const rowOf = (n) => res.body.receipt.lines.find((l) => l.batchNo === n);
    expect(rowOf(short.batchNo)).toMatchObject({ acceptedPacks: 0, rejectedPacks: 4 });
    expect(rowOf(longer.batchNo)).toMatchObject({ acceptedPacks: 2, rejectedPacks: 0 });
    expect(await rows("SELECT 1 FROM drug_batch WHERE batch_no = $1", [short.batchNo])).toHaveLength(0);
    expect(await ledgerUnits([short.batchNo])).toBe(0);
    expect(await ledgerUnits([longer.batchNo])).toBe(20);
    expect(res.body.order.lines[0]).toMatchObject({ acceptedPacks: 2, duePacks: 8 }); // rejected packs are still due
  });

  it("a delivery that is all rejected, damaged or excess is recorded and changes neither stock nor the order", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [5]);
    const line = a.order.lines[0];
    const rej = goodBatch({ packs: 5, expiryDate: addDays(today(), 30) });
    const dmg = goodBatch({ packs: 0, damagedPacks: 2, excessPacks: 1 });
    const res = await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [rej, dmg] }]));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.order).toMatchObject({ status: "APPROVED", version: a.order.version });
    expect(await ledgerUnits([rej.batchNo, dmg.batchNo])).toBe(0);
    expect(await rows("SELECT 1 FROM drug_batch WHERE batch_no = ANY($1::text[])", [[rej.batchNo, dmg.batchNo]])).toHaveLength(0);
    expect(res.body.receipt.lines.map((l) => [l.acceptedPacks, l.rejectedPacks, l.damagedPacks, l.excessPacks]).sort()).toEqual([[0, 0, 2, 1], [0, 5, 0, 0]].sort());
  });

  it("accepted packs above what is still due are refused with the packs due (record the extra as excess)", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }, { packSize: 2, ratePackPaise: 100 }], [5, 2]);
    const [l1, l2] = [lineOf(a.order, a.items[0]), lineOf(a.order, a.items[1])];
    const res = await receive(keeper, a.order.id, receiptBody([{ lineId: l1.id, batches: [goodBatch({ packs: 4 }), goodBatch({ packs: 2 })] }, { lineId: l2.id, batches: [goodBatch({ packs: 2 })] }]));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "receipt_over_due", lines: [0], due: [5] });
    const fine = await receive(keeper, a.order.id, receiptBody([{ lineId: l1.id, batches: [goodBatch({ packs: 5, excessPacks: 3 })] }]));
    expect(fine.status).toBe(201);
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: l1.id, batches: [goodBatch({ packs: 1 })] }]))).body).toMatchObject({ code: "receipt_over_due", lines: [0], due: [0] });
  });

  it("two receipts racing for the last packs: one is taken, the other is told it is over what is due, and stock holds the packs once", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }, { packSize: 1, ratePackPaise: 100 }], [10, 3]); // the second line stays due, so the order stays open
    const line = lineOf(a.order, a.items[0]);
    await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch({ packs: 6 })] }]));
    const x = goodBatch({ packs: 4 });
    const y = goodBatch({ packs: 4 });
    const [r1, r2] = await Promise.all([receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [x] }])), receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [y] }]))]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect([r1, r2].find((r) => r.status === 409).body.code).toBe("receipt_over_due");
    expect(await ledgerUnits([x.batchNo, y.batchNo])).toBe(40);
    const order = (await officer.browser.get(`${P}/purchase-orders/${a.order.id}`)).body.order;
    expect(order.status).toBe("PARTLY_RECEIVED");
    expect(lineOf(order, a.items[0])).toMatchObject({ acceptedPacks: 10, duePacks: 0 });
  });

  it("a batch already in stock must match its expiry, pack size and MRP (409 batch_mismatch); nothing of the receipt is written", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [10]);
    const line = a.order.lines[0];
    const known = goodBatch({ packs: 1 });
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [known] }]))).status).toBe(201);
    for (const bad of [{ expiryDate: addDays(today(), 500) }, { mrpPackPaise: 20_001 }]) {
      const res = await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [{ ...known, ...bad }] }]));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: "batch_mismatch", lines: [0] });
    }
    expect(await ledgerUnits([known.batchNo])).toBe(10);
    const again = await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [{ ...known, packs: 2 }] }])); // the same batch, more packs
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect(await ledgerUnits([known.batchNo])).toBe(30);
  });

  it("refuses the invoice number a vendor already used, a future invoice date, an MRP below the contract rate, a line of another order, an inactive vendor", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [20]);
    const other = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [2]);
    const line = a.order.lines[0];
    const inv = invoiceNo();
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch()] }], { invoiceNo: inv }))).status).toBe(201);
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch()] }], { invoiceNo: inv }))).status).toBe(409);
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch()] }], { invoiceDate: addDays(today(), 2) }))).status).toBe(422);
    const low = await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch({ mrpPackPaise: 4_999 })] }]));
    expect(low.status).toBe(422);
    expect(JSON.stringify(low.body)).toContain("mrpPackPaise");
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: other.order.lines[0].id, batches: [goodBatch()] }]))).status).toBe(422);
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: randomUUID(), batches: [goodBatch()] }]))).status).toBe(422);
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch({ packs: 0 })] }]))).status).toBe(422); // a batch of nothing
    await rows("UPDATE vendor SET active = false WHERE id = $1::uuid", [a.vendor.id]);
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch()] }]))).body.code).toBe("vendor_inactive");
  });

  it("a batch of more than a million units is refused; the receipt role and a waiting order are enforced; the same key replays once", async () => {
    const a = await approvedOrder([{ packSize: 10000, ratePackPaise: 100 }], [150]);
    const line = a.order.lines[0];
    const big = await receive(keeper, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch({ packs: 101, mrpPackPaise: 200 })] }]));
    expect(big.status).toBe(422);
    expect((await receive(officer, a.order.id, receiptBody([{ lineId: line.id, batches: [goodBatch()] }]))).status).toBe(403);
    const k = key();
    const body = receiptBody([{ lineId: line.id, batches: [goodBatch({ packs: 2, mrpPackPaise: 200 })] }]);
    const first = await receive(keeper, a.order.id, body, k);
    const replay = await receive(keeper, a.order.id, body, k);
    expect([first.status, replay.status]).toEqual([201, 201]);
    expect(replay.body.receipt.id).toBe(first.body.receipt.id);
    expect(first.body.order.lines[0].acceptedPacks).toBe(2);
    const w = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const waiting = await raised(officer, orderBody(w.vendor, [[w.items[0], 1]]));
    expect((await receive(keeper, waiting.order.id, receiptBody([{ lineId: waiting.order.lines[0].id, batches: [goodBatch()] }]))).body.code).toBe("not_receivable");
  });
});

describe("receipts without an order, and the main store", () => {
  it("the direct receipt into the OPD pharmacy is still allowed and listed as without an order; into MAIN it is refused", async () => {
    const pharmacist = await loginAs(ctx, { roles: ["pharmacist"] });
    const v = await newVendor();
    const d = await newDrug({ inFormulary: true });
    const inv = invoiceNo();
    const line = { itemId: d.id, batchNo: batchNo(), expiryDate: addDays(today(), 400), quantity: 40, packSize: 10, mrpPackPaise: 5_000, costPackPaise: 4_000 };
    const res = await pharmacist.browser.post(`${P}/goods-receipts`, { vendorId: v.id, invoiceNo: inv, invoiceDate: today(), storeCode: "OPD_PHARMACY", lines: [line] }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const direct = await officer.browser.get(`${P}/direct-receipts?from=${today()}&to=${today()}`);
    expect(direct.status).toBe(200);
    expect(direct.body.receipts.find((r) => r.invoiceNo === inv)).toMatchObject({ storeCode: "OPD_PHARMACY", vendorName: v.name, lineCount: 1 });
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [1]);
    expect((await receive(keeper, a.order.id, receiptBody([{ lineId: a.order.lines[0].id, batches: [goodBatch()] }]))).status).toBe(201);
    const after = await officer.browser.get(`${P}/direct-receipts?from=${today()}&to=${today()}`);
    expect(after.body.receipts.every((r) => r.vendorName !== a.vendor.name)).toBe(true); // an order's receipt is not "without an order"
    expect((await pharmacist.browser.post(`${P}/goods-receipts`, { vendorId: v.id, invoiceNo: invoiceNo(), invoiceDate: today(), storeCode: "MAIN", lines: [line] }, key())).status).toBe(422);
    expect((await officer.browser.get(`${P}/direct-receipts?from=${addDays(today(), 1)}&to=${today()}`)).status).toBe(422);
  });
});

describe("the database's own rules (HIS37, HIS38) as the application role", () => {
  const receiptInsert = (storeId, vendorId, orderId = null) => [
    "INSERT INTO goods_receipt (store_id, vendor_id, invoice_no, invoice_date, order_id) VALUES ($1::uuid, $2::uuid, $3, hospital_today(), $4::uuid)",
    [storeId, vendorId, invoiceNo(), orderId],
  ];

  it("a receipt into the main store needs an open order of that vendor; the transit store takes no receipt; a receipt needs its lines or batches", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [5]);
    const other = await newVendor();
    const [transit] = await rows("SELECT id::text AS id FROM pharmacy_store WHERE code = 'TRANSIT'");
    const user = keeper.user.id;
    expect(await asApp(user, [receiptInsert(mainStoreId, a.vendor.id)])).toMatchObject({ ok: false, code: "HIS38" });
    expect(await asApp(user, [receiptInsert(transit.id, a.vendor.id)])).toMatchObject({ ok: false, code: "HIS38" });
    expect(await asApp(user, [receiptInsert(transit.id, a.vendor.id, a.order.id)])).toMatchObject({ ok: false, code: "HIS38" });
    expect(await asApp(user, [receiptInsert(mainStoreId, other.id, a.order.id)])).toMatchObject({ ok: false, code: "HIS38" }); // another vendor's invoice
    const opd = (await rows("SELECT id::text AS id FROM pharmacy_store WHERE code = 'OPD_PHARMACY'"))[0].id;
    expect(await asApp(user, [receiptInsert(opd, a.vendor.id, a.order.id)])).toMatchObject({ ok: false, code: "HIS38" }); // an order's receipt is into the main store
    expect((await asApp(user, [receiptInsert(mainStoreId, a.vendor.id, a.order.id)])).ok).toBe(true); // the guard allows it; at commit it needs its lines or batches
    await app.query("BEGIN");
    await app.query("SELECT set_config('app.user_id', $1, true)", [user]);
    await app.query(...receiptInsert(mainStoreId, a.vendor.id, a.order.id));
    await expect(app.query("SET CONSTRAINTS ALL IMMEDIATE")).rejects.toMatchObject({ code: "HIS17" });
    await app.query("ROLLBACK");
  });

  it("accepted packs never exceed the packs ordered, and never differ from the receipt batches' (the line's CHECK and the commit-time rule)", async () => {
    const a = await approvedOrder([{ packSize: 10, ratePackPaise: 5_000 }], [5]);
    const lineId = a.order.lines[0].id;
    const user = keeper.user.id;
    expect(await asApp(user, [["UPDATE pharmacy_purchase_order_line SET accepted_packs = 6 WHERE id = $1::uuid", [lineId]]])).toMatchObject({ ok: false, code: "23514" });
    expect(await asApp(user, [["UPDATE pharmacy_purchase_order_line SET accepted_packs = 0 WHERE id = $1::uuid", [lineId]]])).toMatchObject({ ok: false, code: "HIS38" }); // only rises
    await app.query("BEGIN");
    await app.query("SELECT set_config('app.user_id', $1, true)", [user]);
    await app.query("UPDATE pharmacy_purchase_order_line SET accepted_packs = 2 WHERE id = $1::uuid", [lineId]);
    await expect(app.query("SET CONSTRAINTS ALL IMMEDIATE")).rejects.toMatchObject({ code: "HIS38" }); // no batch accepted those packs
    await app.query("ROLLBACK");
    // the application role cannot touch price columns
    expect(await asApp(user, [["UPDATE pharmacy_purchase_order_line SET rate_pack_paise = 1 WHERE id = $1::uuid", [lineId]]])).toMatchObject({ ok: false, code: "42501" });
    expect(await asApp(user, [["UPDATE pharmacy_purchase_order SET total_paise = 1 WHERE id = $1::uuid", [a.order.id]]])).toMatchObject({ ok: false, code: "42501" });
  });

  it("an order moves only as its approval request, its receipts and its raiser say", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const { order } = await raised(officer, orderBody(vendor, [[items[0], 1]]));
    const set = (status, extra = "") => [`UPDATE pharmacy_purchase_order SET status = '${status}', version = version + 1 ${extra} WHERE id = $1::uuid`, [order.id]];
    expect(await asApp(officer.user.id, [set("APPROVED")])).toMatchObject({ ok: false, code: "HIS38" }); // no approved request
    expect(await asApp(officer.user.id, [set("RECEIVED")])).toMatchObject({ ok: false, code: "HIS38" });
    expect(await asApp(officer.user.id, [set("PARTLY_RECEIVED")])).toMatchObject({ ok: false, code: "HIS38" });
    expect(await asApp(officer.user.id, [set("CANCELLED", ", closed_reason = 'Raised by mistake'")])).toMatchObject({ ok: false, code: "HIS38" }); // not withdrawn
    expect(await asApp(officer.user.id, [["UPDATE pharmacy_purchase_order SET status = 'REJECTED' WHERE id = $1::uuid", [order.id]]])).toMatchObject({ ok: false, code: "HIS38" }); // version not moved
  });

  it("a new order and its lines are written only as the officer, for the main store, with the contract's pack size and rate, and a total that is the sum", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const [contract] = await rows("SELECT id::text AS id FROM pharmacy_rate_contract WHERE vendor_id = $1::uuid AND item_id = $2::uuid", [vendor.id, items[0].id]);
    const number = `PO/2026-27/9${String(Date.now()).slice(-8)}`;
    const insOrder = (total, store = mainStoreId) => [
      "INSERT INTO pharmacy_purchase_order (number, vendor_id, store_id, order_date, expected_date, total_paise) VALUES ($1, $2::uuid, $3::uuid, hospital_today(), hospital_today() + 5, $4) RETURNING id::text AS id",
      [number, vendor.id, store, total],
    ];
    const insLine = (pack, rate) => [
      "INSERT INTO pharmacy_purchase_order_line (order_id, item_id, contract_id, packs, pack_size, rate_pack_paise) SELECT id, $1::uuid, $2::uuid, 2, $3, $4 FROM pharmacy_purchase_order WHERE number = $5",
      [items[0].id, contract.id, pack, rate, number],
    ];
    expect(await asApp(keeper.user.id, [insOrder(10_000)])).toMatchObject({ ok: false, code: "HIS38" }); // not a purchase officer
    const opd = (await rows("SELECT id::text AS id FROM pharmacy_store WHERE code = 'OPD_PHARMACY'"))[0].id;
    expect(await asApp(officer.user.id, [insOrder(10_000, opd)])).toMatchObject({ ok: false, code: "HIS38" }); // not the main store
    expect(await asApp(officer.user.id, [insOrder(10_000), insLine(10, 4_999)])).toMatchObject({ ok: false, code: "HIS38" }); // rate is not the contract's
    expect(await asApp(officer.user.id, [insOrder(10_000), insLine(5, 5_000)])).toMatchObject({ ok: false, code: "HIS38" }); // pack size is not the contract's
    await app.query("BEGIN");
    await app.query("SELECT set_config('app.user_id', $1, true)", [officer.user.id]);
    await app.query(...insOrder(9_999));
    await app.query(...insLine(10, 5_000));
    await expect(app.query("SET CONSTRAINTS ALL IMMEDIATE")).rejects.toMatchObject({ code: "HIS38" }); // 2 x 5000 is not 9999
    await app.query("ROLLBACK");
    const limited = (amount) => ["INSERT INTO pharmacy_limited_amount (kind, subject_id, amount_paise) SELECT 'pharmacy.purchase_order', id, $2 FROM pharmacy_purchase_order WHERE number = $1", [number, amount]];
    // The amount its approval limit is checked against is the order's own total (ST-M4): none recorded, or another amount, is refused.
    expect(await asApp(officer.user.id, [insOrder(10_000), insLine(10, 5_000), ["SET CONSTRAINTS ALL IMMEDIATE"]])).toMatchObject({ ok: false, code: "HIS38" });
    expect(await asApp(officer.user.id, [insOrder(10_000), insLine(10, 5_000), limited(1), ["SET CONSTRAINTS ALL IMMEDIATE"]])).toMatchObject({ ok: false, code: "HIS38" });
    expect(await asApp(officer.user.id, [insOrder(10_000), insLine(10, 5_000), limited(10_000), ["SET CONSTRAINTS ALL IMMEDIATE"]])).toMatchObject({ ok: true });
  });

  it("the application role cannot delete an order, a line or a receipt batch", async () => {
    for (const t of ["pharmacy_purchase_order", "pharmacy_purchase_order_line", "pharmacy_receipt_batch"]) {
      expect(await asApp(keeper.user.id, [[`DELETE FROM ${t}`]]), t).toMatchObject({ ok: false, code: "42501" });
    }
  });
});
