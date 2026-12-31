// @vitest-environment jsdom
// Goods receipt, Against an order (slice 29, E5): the order picker, per line batches with accepted, damaged, excess and rejected packs, what is due and what
// will be rejected shown beforehand, the request (no pack size or cost; paise through the money helpers; one Idempotency-Key), the refusals in words, and
// the receipts lists (against the order, and without one). The API answers ONLY the routes of the header of shared/src/contracts/stores.js; every answer
// is parsed with the shared schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { receiveAgainstOrderRequest } from "@his/shared/contracts/stores";
import { addDays, hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { noStrangeCalls } from "../../stores/purchase-orders/purchase-header-paths.js";
import { directAnswer, ITEM_A, LINE_A, ORDER_ID, order, ordersAnswer, receiptOf, receiptsOf, uuid } from "../../stores/purchase-orders/purchase-fixtures.js";

const STOREKEEPER = ["pharmacy.receipt.create", "pharmacy.purchase.read"];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const partly = () => order({ status: "PARTLY_RECEIVED", lines: [{ id: LINE_A, item: ITEM_A, packs: 20, packSize: 10, ratePackPaise: 5000, lineTotalPaise: 100000, acceptedPacks: 5, duePacks: 15, nonFormulary: false }] });
const FAR = () => addDays(hospitalDate(), 400); // well past the 90-day shelf-life rule
const NEAR = () => addDays(hospitalDate(), 30);

function routes(extra = {}, o = partly(), codes = STOREKEEPER) {
  return {
    "GET /auth/me": me(codes),
    "GET /pharmacy/purchase-orders?status=APPROVED": { body: ordersAnswer([]) },
    "GET /pharmacy/purchase-orders?status=PARTLY_RECEIVED": { body: ordersAnswer([o]) },
    [`GET /pharmacy/purchase-orders/${ORDER_ID}`]: { body: { order: o } },
    [`GET /pharmacy/purchase-orders/${ORDER_ID}/receipts`]: { body: receiptsOf([receiptOf()]) },
    "GET /pharmacy/direct-receipts": { body: directAnswer() },
    ...extra,
  };
}
async function open(extra, path = `/pharmacy/goods-receipts/against-order/${ORDER_ID}`, o, codes) {
  const api = mockApi(routes(extra, o, codes));
  const utils = renderApp({ path });
  if (path.endsWith(ORDER_ID)) await screen.findByLabelText(/Invoice number/);
  return { api, ...utils };
}
async function fillBatch(user, { batchNo = "ZQB9", expiry = FAR(), packs = "10", damaged = "", excess = "" } = {}) {
  await user.type(screen.getByLabelText(/Invoice number/), "ZQ-INV-88");
  await user.type(screen.getByLabelText(/Invoice date/), hospitalDate());
  await user.click(screen.getByRole("button", { name: `Add a batch of ${ITEM_A.name}` }));
  const line = screen.getByRole("listitem", { name: /Order line/ });
  const f = (label) => within(line).getByLabelText(`${label} for ${ITEM_A.name}, batch 1`);
  await user.type(f("Batch number"), batchNo);
  await user.type(f("Expiry date"), expiry);
  await user.type(f("MRP per pack (rupees)"), "60.50");
  await user.type(f("Packs accepted"), packs);
  if (damaged) await user.type(f("Damaged packs"), damaged);
  if (excess) await user.type(f("Excess packs"), excess);
  return line;
}

describe("Goods receipt against an order", () => {
  it("shows the order's lines with ordered, received before and due, and the receipts of the order", async () => {
    const { api } = await open();
    const line = await screen.findByRole("listitem", { name: /Order line/ });
    expect(line.textContent).toContain("Ordered 20");
    expect(line.textContent).toContain("Received before 5");
    expect(line.textContent).toContain("Due 15");
    expect(line.textContent).toContain("10 units a pack");
    expect(await screen.findByRole("table", { name: "Receipt ZQ-INV-1" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Without an order" }).getAttribute("href")).toBe("/pharmacy/goods-receipts");
    noStrangeCalls(api, expect);
  });

  it("the picker lists approved and part-received orders", async () => {
    const { api, user } = await open({}, "/pharmacy/goods-receipts/against-order");
    expect(screen.queryByLabelText(/Invoice number/)).toBeNull();
    await user.click(await screen.findByLabelText(/Purchase order/, { selector: "input:not([type=hidden])" }));
    await user.click(await screen.findByRole("option", { name: /PO\/2026-27\/000001.*Partly received/ }));
    expect(await screen.findByLabelText(/Invoice number/)).toBeTruthy();
    expect(api.to("GET", `/pharmacy/purchase-orders/${ORDER_ID}`)).toHaveLength(1);
  }, 10000);

  it("sends batches with packs only and one Idempotency-Key, then says what went in and what was rejected", async () => {
    const answer = { receipt: receiptOf(), order: order({ status: "PARTLY_RECEIVED" }) };
    const { api, user } = await open({ [`POST /pharmacy/purchase-orders/${ORDER_ID}/receipts`]: { status: 201, body: answer } });
    await fillBatch(user, { damaged: "1", excess: "2" });
    await user.click(screen.getByRole("button", { name: "Save goods receipt" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/purchase-orders/${ORDER_ID}/receipts`)).toHaveLength(1));
    const req = api.to("POST", `/pharmacy/purchase-orders/${ORDER_ID}/receipts`)[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(receiveAgainstOrderRequest.safeParse(req.body).success).toBe(true);
    expect(req.body).toEqual({
      invoiceNo: "ZQ-INV-88",
      invoiceDate: hospitalDate(),
      lines: [{ lineId: LINE_A, batches: [{ batchNo: "ZQB9", expiryDate: FAR(), mrpPackPaise: 6050, packs: 10, damagedPacks: 1, excessPacks: 2 }] }],
    });
    expect(JSON.stringify(req.body)).not.toMatch(/cost|packSize/i);
    const done = await screen.findByText("Goods receipt saved");
    expect(done.closest('[role="status"]').textContent).toContain("12 packs are in the main store; 2 packs were rejected for short expiry");
    await waitFor(() => expect(api.to("GET", `/pharmacy/purchase-orders/${ORDER_ID}`).length).toBeGreaterThan(1));
    noStrangeCalls(api, expect);
  });

  it("says beforehand that a batch within 90 days is rejected, and what is still due", async () => {
    const { user } = await open();
    const line = await fillBatch(user, { expiry: NEAR(), packs: "15" });
    expect(await within(line).findByText(/Expires within 90 days: the packs of this batch will be rejected/)).toBeTruthy();
    expect(within(line).getByLabelText(`Summary for ${ITEM_A.name}`).textContent).toBe("Accepted 0, damaged 0, excess 0, rejected 15; still due 15");
  });

  it("will not send accepted packs above what is due, and names missing fields", async () => {
    const { api, user } = await open();
    await fillBatch(user, { packs: "16" });
    await user.click(screen.getByRole("button", { name: "Save goods receipt" }));
    expect(await screen.findByText(/More packs were accepted than are still due \(15\)/)).toBeTruthy();
    expect(api.to("POST", `/pharmacy/purchase-orders/${ORDER_ID}/receipts`)).toHaveLength(0);
    const line = screen.getByRole("listitem", { name: /Order line/ });
    await user.clear(within(line).getByLabelText(`Batch number for ${ITEM_A.name}, batch 1`));
    await user.click(screen.getByRole("button", { name: "Save goods receipt" }));
    expect(await screen.findByText("Enter the batch number")).toBeTruthy();
  });

  it("says receipt_over_due and batch_mismatch in words, and a changed form is another attempt", async () => {
    const url = `POST /pharmacy/purchase-orders/${ORDER_ID}/receipts`;
    const { api, user } = await open({
      [url]: [
        { status: 409, body: { code: "receipt_over_due", title: "x" } },
        { status: 409, body: { code: "batch_mismatch", title: "y" } },
      ],
    });
    await fillBatch(user);
    await user.click(screen.getByRole("button", { name: "Save goods receipt" }));
    expect(await screen.findByText(/More packs were entered than are still due/)).toBeTruthy();
    await user.type(screen.getByLabelText(`Excess packs for ${ITEM_A.name}, batch 1`), "1");
    await user.click(screen.getByRole("button", { name: "Save goods receipt" }));
    expect(await screen.findByText(/already in stock has another expiry date, pack size or MRP/)).toBeTruthy();
    const keys = api.to("POST", `/pharmacy/purchase-orders/${ORDER_ID}/receipts`).map((c) => c.headers["Idempotency-Key"]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("an order that cannot be received against shows no form", async () => {
    const closed = order({ status: "CANCELLED", youCan: { cancel: false, shortClose: false, receive: false, print: false } });
    mockApi(routes({}, closed));
    renderApp({ path: `/pharmacy/goods-receipts/against-order/${ORDER_ID}` });
    expect(await screen.findByText(/cannot be received against now \(cancelled\)/)).toBeTruthy();
    expect(screen.queryByLabelText(/Invoice number/)).toBeNull();
  });

  it("lists the receipts without an order beside those against the order", async () => {
    const { api, user } = await open();
    await user.click(await screen.findByRole("radio", { name: "Without an order" }));
    const table = await screen.findByRole("table", { name: "Receipts without an order" });
    expect(table.textContent).toContain("ZQ-DIR-9");
    expect(table.textContent).toContain("OT");
    expect(api.to("GET", "/pharmacy/direct-receipts")).toHaveLength(1);
  });

  it("without a purchase grant the lists of other receipts are not read", async () => {
    const { api } = await open({}, undefined, undefined, ["pharmacy.receipt.create"]);
    expect(api.to("GET", "/pharmacy/direct-receipts")).toHaveLength(0);
    expect(screen.queryByRole("radio", { name: "Without an order" })).toBeNull();
  });

  it("needs the receipt grant", async () => {
    mockApi({ "GET /auth/me": me(["pharmacy.purchase.read"]) });
    renderApp({ path: "/pharmacy/goods-receipts/against-order" });
    expect(await screen.findByText(/do not have access/)).toBeTruthy();
  });
});
void uuid;
