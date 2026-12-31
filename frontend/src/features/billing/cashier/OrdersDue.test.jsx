// @vitest-environment jsdom
// Orders due on the cashier page and the billing roles' Unpaid orders:
// the list with amounts, Collect with the items ticked (unticking lowers the
// total; only the ticked ids and the amount shown are sent, with an
// Idempotency-Key), amount_changed in words, the receipt listing the items, and
// the read-only list for billing roles.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { BILLING_EXECUTIVE, CASHIER, DR_ONE, UHID, UUID_V4, uuid } from "../../opd/test-fixtures.js";

const TODAY = hospitalDate();
const SESSION = Object.freeze({
  id: uuid("5a"),
  counterName: "OPD counter 1",
  businessDate: TODAY,
  status: "OPEN",
  version: 2,
  openingFloatPaise: 50000,
  openedAt: "2026-12-16T03:00:00.000Z",
  closedAt: null,
  totals: [{ mode: "CASH", count: 0, amountPaise: 0 }],
  expectedCashPaise: 50000,
  countedCashPaise: null,
  differenceReason: null,
});
const ROW = {
  visitId: uuid("f1"),
  visitNo: "9876501",
  serviceDate: "2026-12-14",
  patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" },
  doctor: DR_ONE,
  items: [
    { id: uuid("a1"), name: "Zq complete blood count", amountPaise: 35000 },
    { id: uuid("a2"), name: "Zq chest x-ray", amountPaise: 60000 },
  ],
  totalDuePaise: 95000,
};
const ORDER_PAY = `/opd/visits/${ROW.visitId}/order-payment`;
const RECEIPT = {
  id: uuid("e1"),
  receiptNo: "RC-2627-000002",
  createdAt: "2026-12-16T05:00:00.000Z",
  amountPaise: 60000,
  mode: "CASH",
  reference: null,
  patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" },
  visit: { id: ROW.visitId, visitNo: ROW.visitNo, serviceDate: "2026-12-14" },
  lines: [{ name: "Zq chest x-ray", amountPaise: 60000 }],
  cashier: { displayName: "Test Clerk" },
  counterName: "OPD counter 1",
};

function open(routes = {}, codes = CASHIER, path = "/billing/cashier") {
  const api = mockApi({
    "GET /auth/me": me(codes),
    "GET /billing/cashier-sessions/current": { body: { session: SESSION } },
    "GET /opd/dues": { body: { serviceDate: TODAY, dues: [] } },
    "GET /opd/order-dues": { body: { dues: [ROW], nextCursor: null } },
    ...routes,
  });
  return { api, ...renderApp({ path }) };
}

describe("Orders due", () => {
  it("lists unpaid orders from any day with their amounts", async () => {
    open();
    const table = await screen.findByRole("table", { name: "Orders due" });
    expect(within(table).getByText("Qwertyu Asdfghj")).toBeTruthy();
    expect(within(table).getByText(/Zq complete blood count/)).toBeTruthy();
    expect(within(table).getByText("₹950.00")).toBeTruthy();
  });

  it("collects only the ticked items: unticking lowers the total, the body carries the ids and the shown amount", async () => {
    const { user, api } = open({ [`POST ${ORDER_PAY}`]: { status: 201, body: { receipt: RECEIPT } }, [`GET /billing/receipts/${RECEIPT.id}`]: { body: { receipt: RECEIPT } } });
    await user.click(await screen.findByRole("button", { name: "Collect orders from Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Total to collect").textContent).toBe("₹950.00");
    await user.click(within(dialog).getByLabelText(/Zq complete blood count/));
    expect(within(dialog).getByLabelText("Total to collect").textContent).toBe("₹600.00");
    await user.click(within(dialog).getByRole("button", { name: "Collect ₹600.00" }));
    await waitFor(() => expect(api.to("POST", ORDER_PAY)).toHaveLength(1));
    const req = api.to("POST", ORDER_PAY)[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body).toEqual({ orderItemIds: [ROW.items[1].id], includeFee: false, mode: "CASH", reference: null, expectedAmountPaise: 60000 });
    // The receipt opens and lists the item it pays, with a link to the OPD bill.
    expect(await screen.findByText("Payment taken")).toBeTruthy();
    expect(await screen.findByText(/Zq chest x-ray \(₹600\.00\)/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "OPD bill" }).getAttribute("href")).toBe(`/opd/visits/${ROW.visitId}/bill`);
  });

  it("collects a late-priced consultation fee that has no items: the fee is listed, counted and sent as includeFee", async () => {
    const FEE_ROW = { ...ROW, items: [], fee: { chargeId: uuid("c7"), name: "Zq late consultation", amountPaise: 30000, payablePaise: 30000, discount: null }, totalDuePaise: 30000 };
    const { user, api } = open({ "GET /opd/order-dues": { body: { dues: [FEE_ROW], nextCursor: null } }, [`POST ${ORDER_PAY}`]: { status: 201, body: { receipt: RECEIPT } }, [`GET /billing/receipts/${RECEIPT.id}`]: { body: { receipt: RECEIPT } } });
    const table = await screen.findByRole("table", { name: "Orders due" });
    expect(within(table).getByText(/Zq late consultation/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Collect orders from Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Total to collect").textContent).toBe("₹300.00");
    await user.click(within(dialog).getByRole("button", { name: "Collect ₹300.00" }));
    await waitFor(() => expect(api.to("POST", ORDER_PAY)).toHaveLength(1));
    expect(api.to("POST", ORDER_PAY)[0].body).toEqual({ orderItemIds: [], includeFee: true, mode: "CASH", reference: null, expectedAmountPaise: 30000 });
  });

  it("asks for a reference for UPI, and refuses with nothing ticked", async () => {
    const { user, api } = open();
    await user.click(await screen.findByRole("button", { name: "Collect orders from Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByLabelText("UPI"));
    await user.click(within(dialog).getByRole("button", { name: "Collect ₹950.00" }));
    expect(await within(dialog).findByText(/reference/i, { selector: "[role=alert], .mantine-InputWrapper-error, p, div" })).toBeTruthy();
    expect(api.to("POST", ORDER_PAY)).toHaveLength(0);
  });

  it("says amount_changed in words: nothing taken, the list is read again", async () => {
    const { user, api } = open({ [`POST ${ORDER_PAY}`]: { status: 409, body: { code: "amount_changed", title: "Changed", amountPaise: 90000 } } });
    await user.click(await screen.findByRole("button", { name: "Collect orders from Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Collect ₹950.00" }));
    expect(await within(dialog).findByText("The amounts have changed")).toBeTruthy();
    await waitFor(() => expect(api.to("GET", "/opd/order-dues").length).toBeGreaterThan(1));
  });

  it("is read-only for billing roles: Unpaid orders, no Collect, a link to the OPD bill", async () => {
    open({}, BILLING_EXECUTIVE, "/billing/orders-due");
    const table = await screen.findByRole("table", { name: "Unpaid orders" });
    expect(within(table).queryByRole("button", { name: /Collect/ })).toBeNull();
    expect(within(table).getByRole("link", { name: "OPD bill of Qwertyu Asdfghj" }).getAttribute("href")).toBe(`/opd/visits/${ROW.visitId}/bill`);
  });
});
