// @vitest-environment jsdom
// Medicines due on the cashier page: the list with amounts, Collect takes the
// whole dispense (mode, reference, the amount shown, an Idempotency-Key), the
// receipt lists the medicines, amount_changed and a cancelled dispense in words.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { CASHIER, UHID, UUID_V4, uuid } from "../../opd/test-fixtures.js";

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
const DISPENSE_ID = uuid("d5");
const ROW = {
  dispenseId: DISPENSE_ID,
  visitNo: "9876501",
  preparedAt: "2026-12-16T05:00:00.000Z",
  patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" },
  items: [
    { name: "Zq paracetamol 500 mg tablet", quantity: 9, amountPaise: 2700 },
    { name: "Zq cefixime 200 mg tablet", quantity: 6, amountPaise: 9000 },
  ],
  totalDuePaise: 11700,
};
const PAY = `/pharmacy/dispenses/${DISPENSE_ID}/payment`;
const RECEIPT = {
  id: uuid("e2"),
  receiptNo: "RC-2627-000003",
  createdAt: "2026-12-16T05:10:00.000Z",
  amountPaise: 11700,
  mode: "CASH",
  reference: null,
  patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" },
  visit: { id: uuid("f1"), visitNo: ROW.visitNo, serviceDate: TODAY },
  lines: [
    { name: "Zq paracetamol 500 mg tablet", amountPaise: 2700 },
    { name: "Zq cefixime 200 mg tablet", amountPaise: 9000 },
  ],
  cashier: { displayName: "Test Clerk" },
  counterName: "OPD counter 1",
};

function open(routes = {}) {
  const api = mockApi({
    "GET /auth/me": me(CASHIER),
    "GET /billing/cashier-sessions/current": { body: { session: SESSION } },
    "GET /opd/dues": { body: { serviceDate: TODAY, dues: [] } },
    "GET /opd/order-dues": { body: { dues: [], nextCursor: null } },
    "GET /pharmacy/medicine-dues": { body: { dues: [ROW] } },
    ...routes,
  });
  return { api, ...renderApp({ path: "/billing/cashier" }) };
}

describe("Medicines due", () => {
  it("lists prepared medicines with their amounts, next to Fees due and Orders due", async () => {
    open();
    expect(await screen.findByRole("table", { name: "Medicines due" })).toBeTruthy();
    const table = screen.getByRole("table", { name: "Medicines due" });
    expect(within(table).getByText("Qwertyu Asdfghj")).toBeTruthy();
    expect(within(table).getByText(/Zq cefixime 200 mg tablet x 6/)).toBeTruthy();
    expect(within(table).getByText("₹117.00")).toBeTruthy();
    expect(screen.getByText(/Fees due/)).toBeTruthy();
    expect(screen.getByText(/Orders due/)).toBeTruthy();
  });

  it("collects the whole dispense: the shown amount and a key are sent, then the receipt lists the medicines", async () => {
    const { user, api } = open({ [`POST ${PAY}`]: { status: 201, body: { receipt: RECEIPT } }, [`GET /billing/receipts/${RECEIPT.id}`]: { body: { receipt: RECEIPT } } });
    await user.click(await screen.findByRole("button", { name: "Collect medicines from Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Total to collect").textContent).toBe("₹117.00");
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Collect ₹117.00" }));
    await waitFor(() => expect(api.to("POST", PAY)).toHaveLength(1));
    const req = api.to("POST", PAY)[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body).toEqual({ mode: "CASH", expectedAmountPaise: 11700 });
    expect(await screen.findByText("Payment taken")).toBeTruthy();
    expect(await screen.findByText(/Zq cefixime 200 mg tablet \(₹90\.00\)/)).toBeTruthy();
  });

  it("asks for a reference for UPI and sends it", async () => {
    const { user, api } = open({ [`POST ${PAY}`]: { status: 201, body: { receipt: RECEIPT } }, [`GET /billing/receipts/${RECEIPT.id}`]: { body: { receipt: RECEIPT } } });
    await user.click(await screen.findByRole("button", { name: "Collect medicines from Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByLabelText("UPI"));
    await user.click(within(dialog).getByRole("button", { name: "Collect ₹117.00" }));
    expect(await within(dialog).findByText("Enter the reference number")).toBeTruthy();
    expect(api.to("POST", PAY)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Reference number/), "UPI-1234");
    await user.click(within(dialog).getByRole("button", { name: "Collect ₹117.00" }));
    await waitFor(() => expect(api.to("POST", PAY)).toHaveLength(1));
    expect(api.to("POST", PAY)[0].body).toEqual({ mode: "UPI", reference: "UPI-1234", expectedAmountPaise: 11700 });
  });

  it("says amount_changed in words and reads the list again", async () => {
    const { user, api } = open({ [`POST ${PAY}`]: { status: 409, body: { code: "amount_changed", title: "Changed", amountPaise: 9000 } } });
    await user.click(await screen.findByRole("button", { name: "Collect medicines from Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Collect ₹117.00" }));
    expect(await within(dialog).findByText("The amount has changed")).toBeTruthy();
    await waitFor(() => expect(api.to("GET", "/pharmacy/medicine-dues").length).toBeGreaterThan(1));
  });

  it("says a cancelled dispense is no longer due", async () => {
    const { user } = open({ [`POST ${PAY}`]: { status: 409, body: { code: "invalid_state", title: "Invalid" } } });
    await user.click(await screen.findByRole("button", { name: "Collect medicines from Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Collect ₹117.00" }));
    expect(await within(dialog).findByText(/no longer due/)).toBeTruthy();
  });

  it("filters by name in the page", async () => {
    const { user } = open();
    await screen.findByRole("table", { name: "Medicines due" });
    await user.type(screen.getByLabelText("Filter medicines by name or UHID"), "nobody");
    expect(await screen.findByText("No medicines due match the filter.")).toBeTruthy();
  });
});
