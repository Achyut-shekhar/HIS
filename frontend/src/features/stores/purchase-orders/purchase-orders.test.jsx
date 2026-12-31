// @vitest-environment jsdom
// Purchase orders (slice 29, E4): the list with Overdue and the above-your-limit mark, Raise (no price typed or sent; one Idempotency-Key; the
// server's refusals in words), the order page with Print, Cancel and Short-close by the server's flags, and the print page. The API is faked at fetch() and
// answers ONLY the routes of the header of shared/src/contracts/stores.js (any other call fails the test); every answer is parsed with the shared schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { orderActionRequest, raisePurchaseOrderRequest } from "@his/shared/contracts/stores";
import { addDays, hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { noStrangeCalls } from "./purchase-header-paths.js";
import { itemsAnswer, ITEM_A, ORDER_ID, order, orderAnswer, ordersAnswer, uuid, vendorsAnswer, VENDOR } from "./purchase-fixtures.js";

const OFFICER = ["pharmacy.purchase.read", "pharmacy.purchase.create"];
const READER = ["pharmacy.purchase.read"];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const pick = async (user, label, option) => {
  await user.click(await screen.findByLabelText(label, { selector: "input:not([type=hidden])" }));
  await user.click(await screen.findByRole("option", { name: option }));
};

describe("Purchase orders list", () => {
  const overdue = order({ id: uuid("0d2"), number: "PO/2026-27/000002", status: "PARTLY_RECEIVED", overdue: true, expectedDate: "2026-12-01" });
  const waiting = order({ id: uuid("0d3"), number: "PO/2026-27/000003", status: "WAITING", blockedBy: "above_your_limit", totalPaise: 25000000 });

  it("lists orders with their state, Overdue and the above-your-limit mark, linking to each", async () => {
    const api = mockApi({
      "GET /auth/me": me(OFFICER),
      "GET /pharmacy/store-vendors": { body: vendorsAnswer() },
      "GET /pharmacy/purchase-orders": { body: ordersAnswer([overdue, waiting]) },
    });
    renderApp({ path: "/stores/purchase-orders" });
    const table = await screen.findByRole("table", { name: "Orders" });
    const row2 = table.querySelector(`[data-order="${uuid("0d2")}"]`);
    expect(row2.textContent).toContain("Partly received");
    expect(row2.textContent).toContain("Overdue");
    const row3 = table.querySelector(`[data-order="${uuid("0d3")}"]`);
    expect(row3.textContent).toContain("Waiting for approval");
    expect(row3.textContent).toContain("Above your limit");
    expect(row3.textContent).toContain("₹2,50,000.00");
    expect(within(row2).getByRole("link", { name: "PO/2026-27/000002" }).getAttribute("href")).toBe(`/stores/purchase-orders/${uuid("0d2")}`);
    expect(screen.getByRole("link", { name: "Raise a purchase order" })).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("filters by Overdue with the header's status filter, and pages with the cursor", async () => {
    const first = { ...ordersAnswer([waiting], "next-1") };
    const api = mockApi({
      "GET /auth/me": me(READER),
      "GET /pharmacy/store-vendors": { body: vendorsAnswer() },
      "GET /pharmacy/purchase-orders": { body: first },
      "GET /pharmacy/purchase-orders?cursor=next-1": { body: ordersAnswer([overdue]) },
      "GET /pharmacy/purchase-orders?status=OVERDUE": { body: ordersAnswer([overdue]) },
    });
    const { user } = renderApp({ path: "/stores/purchase-orders" });
    await screen.findByRole("table", { name: "Orders" });
    expect(screen.queryByRole("link", { name: "Raise a purchase order" })).toBeNull(); // no create grant
    await user.click(screen.getByRole("button", { name: "Show more orders" }));
    await waitFor(() => expect(document.querySelectorAll("tr[data-order]")).toHaveLength(2));
    await pick(user, "Show", "Overdue");
    await waitFor(() => expect(api.to("GET", "/pharmacy/purchase-orders?status=OVERDUE")).toHaveLength(1));
    await waitFor(() => expect(document.querySelectorAll("tr[data-order]")).toHaveLength(1));
    noStrangeCalls(api, expect);
  });

  it("says there is nothing, and needs the read grant", async () => {
    mockApi({ "GET /auth/me": me(READER), "GET /pharmacy/store-vendors": { body: vendorsAnswer() }, "GET /pharmacy/purchase-orders": { body: ordersAnswer([]) } });
    renderApp({ path: "/stores/purchase-orders" });
    expect(await screen.findByText("No purchase order matches.")).toBeTruthy();
    mockApi({ "GET /auth/me": me(["pharmacy.stock.read"]) });
    renderApp({ path: "/stores/purchase-orders" });
    expect(await screen.findAllByText(/do not have access/)).toBeTruthy();
  });
});

describe("Raise a purchase order", () => {
  async function fill(user) {
    await pick(user, /Vendor/, VENDOR.name);
    await user.type(screen.getByLabelText(/Expected delivery date/), addDays(hospitalDate(), 7));
    await user.type(screen.getByLabelText("Find an item to add"), "zq");
    await user.click(screen.getByRole("button", { name: "Search items" }));
    await user.click(await screen.findByRole("button", { name: `Add ${ITEM_A.name}` }));
    await user.type(screen.getByLabelText(`Packs of ${ITEM_A.name}`), "20");
  }
  const routes = (extra = {}) => ({
    "GET /auth/me": me(OFFICER),
    "GET /pharmacy/store-vendors": { body: vendorsAnswer() },
    "GET /pharmacy/store-items?q=zq": { body: itemsAnswer() },
    ...extra,
  });

  it("sends items and packs only (no price), with an Idempotency-Key, and opens the order", async () => {
    const created = order({ status: "WAITING", approvalRequestId: uuid("a2") });
    const api = mockApi(routes({ "POST /pharmacy/purchase-orders": { status: 201, body: { order: created, approvalRequest: { id: uuid("a2") } } }, [`GET /pharmacy/purchase-orders/${ORDER_ID}`]: { body: { order: created } } }));
    const { user } = renderApp({ path: "/stores/purchase-orders/new" });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Raise the order" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/purchase-orders")).toHaveLength(1));
    const req = api.to("POST", "/pharmacy/purchase-orders")[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(raisePurchaseOrderRequest.safeParse(req.body).success).toBe(true);
    expect(req.body.lines).toEqual([{ itemId: ITEM_A.id, packs: 20 }]);
    expect(JSON.stringify(req.body)).not.toMatch(/rate|price|paise/i);
    expect((await screen.findAllByText(/Waiting for approval/)).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${uuid("a2")}`);
    noStrangeCalls(api, expect);
  });

  it("says no_rate_contract in words and marks the refused line; changing the form is another attempt", async () => {
    const api = mockApi(routes({ "POST /pharmacy/purchase-orders": { status: 409, body: { code: "no_rate_contract", title: "No contract", lines: [ITEM_A.id] } } }));
    const { user } = renderApp({ path: "/stores/purchase-orders/new" });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Raise the order" }));
    expect(await screen.findByText(/no rate contract for an item on the order/)).toBeTruthy();
    expect(within(screen.getByRole("listitem", { name: /Order line/ })).getByText(/Refused/)).toBeTruthy();
    const first = api.to("POST", "/pharmacy/purchase-orders")[0].headers["Idempotency-Key"];
    await user.type(screen.getByLabelText(`Packs of ${ITEM_A.name}`), "0");
    await user.click(screen.getByRole("button", { name: "Raise the order" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/purchase-orders")).toHaveLength(2));
    expect(api.to("POST", "/pharmacy/purchase-orders")[1].headers["Idempotency-Key"]).not.toBe(first);
  });

  it("sends nothing with a missing vendor, a past date or fractional packs", async () => {
    const api = mockApi(routes());
    const { user } = renderApp({ path: "/stores/purchase-orders/new" });
    await user.type(await screen.findByLabelText("Find an item to add"), "zq{Enter}");
    await user.click(await screen.findByRole("button", { name: `Add ${ITEM_A.name}` }));
    await user.type(screen.getByLabelText(`Packs of ${ITEM_A.name}`), "1.5");
    await user.type(screen.getByLabelText(/Expected delivery date/), "2020-01-01");
    await user.click(screen.getByRole("button", { name: "Raise the order" }));
    expect(await screen.findByText("Choose the vendor")).toBeTruthy();
    expect(screen.getByText("The expected date is before today")).toBeTruthy();
    expect(screen.getByText(/Enter whole packs from 1/)).toBeTruthy();
    expect(api.to("POST", "/pharmacy/purchase-orders")).toHaveLength(0);
  });

  it("needs the create grant", async () => {
    mockApi({ "GET /auth/me": me(READER) });
    renderApp({ path: "/stores/purchase-orders/new" });
    expect(await screen.findByText(/do not have access/)).toBeTruthy();
  });
});

describe("One purchase order", () => {
  const open = async (over, codes = ["pharmacy.purchase.read", "pharmacy.purchase.create", "pharmacy.receipt.create"], routes = {}) => {
    const o = order(over);
    const api = mockApi({
      "GET /auth/me": me(codes),
      [`GET /pharmacy/purchase-orders/${ORDER_ID}`]: { body: { order: o } },
      [`GET /pharmacy/purchase-orders/${ORDER_ID}/receipts`]: { body: { receipts: [] } },
      ...routes,
    });
    const utils = renderApp({ path: `/stores/purchase-orders/${ORDER_ID}` });
    await screen.findByRole("table", { name: "Order lines" });
    return { api, ...utils };
  };

  it("shows the lines the server priced, the total, and Print and Receive by the flags", async () => {
    const { api } = await open({});
    const table = screen.getByRole("table", { name: "Order lines" });
    expect(table.textContent).toContain("₹50.00");
    expect(table.textContent).toContain("₹1,000.00");
    expect(screen.getByRole("link", { name: "Print" }).getAttribute("href")).toBe(`/stores/purchase-orders/${ORDER_ID}/print`);
    expect(screen.getByRole("link", { name: "Receive against this order" }).getAttribute("href")).toBe(`/pharmacy/goods-receipts/against-order/${ORDER_ID}`);
    expect(screen.queryByRole("button", { name: "Short-close" })).toBeNull();
    noStrangeCalls(api, expect);
  });

  it("offers no action the server did not allow", async () => {
    await open({ status: "WAITING", youCan: { cancel: false, shortClose: false, receive: false, print: false } });
    expect(screen.queryByRole("link", { name: "Print" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel the order" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Receive against this order" })).toBeNull();
  });

  it("cancels with a reason and the order's version", async () => {
    const cancelled = order({ status: "CANCELLED", closedReason: "Wrong vendor", youCan: { cancel: false, shortClose: false, receive: false, print: false } });
    const { api, user } = await open({}, undefined, { [`POST /pharmacy/purchase-orders/${ORDER_ID}/cancel`]: { body: { order: cancelled } } });
    await user.click(screen.getByRole("button", { name: "Cancel the order" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel the order" }));
    expect(await within(dialog).findByText(/Say why/)).toBeTruthy();
    expect(api.to("POST", `/pharmacy/purchase-orders/${ORDER_ID}/cancel`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why/), "Wrong vendor");
    await user.click(within(dialog).getByRole("button", { name: "Cancel the order" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/purchase-orders/${ORDER_ID}/cancel`)).toHaveLength(1));
    const body = api.to("POST", `/pharmacy/purchase-orders/${ORDER_ID}/cancel`)[0].body;
    expect(body).toEqual({ version: 2, reason: "Wrong vendor" });
    expect(orderActionRequest.safeParse(body).success).toBe(true);
    expect(await screen.findByText("The order is cancelled.")).toBeTruthy();
  });

  it("short-closes a part-received order, and says an order that changed in words", async () => {
    const { api, user } = await open(
      { status: "PARTLY_RECEIVED", youCan: { cancel: false, shortClose: true, receive: true, print: true } },
      ["pharmacy.purchase.read", "pharmacy.purchase.approve"],
      { [`POST /pharmacy/purchase-orders/${ORDER_ID}/short-close`]: { status: 409, body: { code: "order_not_changeable", title: "x" } } },
    );
    expect(screen.queryByRole("link", { name: "Receive against this order" })).toBeNull(); // no receipt grant
    await user.click(screen.getByRole("button", { name: "Short-close" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why/), "Vendor stopped the item");
    await user.click(within(dialog).getByRole("button", { name: "Short-close the order" }));
    expect(await within(dialog).findByText(/cannot be cancelled or short-closed/)).toBeTruthy();
    expect(api.to("POST", `/pharmacy/purchase-orders/${ORDER_ID}/short-close`)[0].body.version).toBe(2);
  });

  it("shows the receipts of the order", async () => {
    const { receiptOf, receiptsOf } = await import("./purchase-fixtures.js");
    await open({ status: "PARTLY_RECEIVED" }, undefined, { [`GET /pharmacy/purchase-orders/${ORDER_ID}/receipts`]: { body: receiptsOf([receiptOf()]) } });
    const table = await screen.findByRole("table", { name: "Receipt ZQ-INV-1" });
    expect(table.textContent).toContain("ZQB1");
    expect(table.textContent).toContain("12");
  });
});

describe("Print a purchase order", () => {
  it("previews the vendor, the lines and the total, and offers Print only when the server allows", async () => {
    mockApi({ "GET /auth/me": me(READER), [`GET /pharmacy/purchase-orders/${ORDER_ID}`]: { body: orderAnswer() } });
    renderApp({ path: `/stores/purchase-orders/${ORDER_ID}/print` });
    const doc = await screen.findByLabelText("Purchase order to print");
    expect(doc.textContent).toContain("PO/2026-27/000001");
    expect(doc.textContent).toContain(VENDOR.name);
    expect(doc.textContent).toContain("₹1,000.00");
    expect(screen.getByRole("button", { name: "Print" })).toBeTruthy();
  });

  it("an order that is not approved is not printed", async () => {
    mockApi({ "GET /auth/me": me(READER), [`GET /pharmacy/purchase-orders/${ORDER_ID}`]: { body: orderAnswer({ status: "WAITING", youCan: { cancel: true, shortClose: false, receive: false, print: false } }) } });
    renderApp({ path: `/stores/purchase-orders/${ORDER_ID}/print` });
    expect(await screen.findByText(/cannot be printed in its state/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
  });
});

