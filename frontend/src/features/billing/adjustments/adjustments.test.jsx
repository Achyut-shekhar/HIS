// @vitest-environment jsdom
// Discounts and refunds (slice 10a): proposing on the OPD bill (a percent or an
// amount, reason and note, one Idempotency-Key, the amount never a price the
// screen chose), the lines' states, the cashier's payable amounts and the line
// awaiting a discount that cannot be ticked, Refunds to pay and the voucher, the
// Discounts and Refunds pages, and the two approval reviews.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { BILLING_EXECUTIVE, CASHIER, DR_ONE, UHID, UUID_V4, uuid } from "../../opd/test-fixtures.js";
import { approvalSummary, HASH } from "../test-fixtures.js";

const TODAY = hospitalDate();
const EXEC = [...BILLING_EXECUTIVE, "billing.discount.propose", "billing.discount.read", "billing.refund.propose", "billing.refund.read"];
const CASH_REFUNDS = [...CASHIER, "billing.refund.read"];
const HEAD = ["billing.tariff.read", "billing.discount.approve", "billing.refund.approve", "billing.discount.read", "billing.refund.read"];
const VISIT = uuid("f1");
const PATIENT = { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" };
const SESSION = {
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
  refundTotals: [{ mode: "CASH", count: 1, amountPaise: 12000 }],
  countedCashPaise: null,
  differenceReason: null,
};

const BILL = {
  visit: {
    visitNo: "9876501",
    serviceDate: TODAY,
    patient: PATIENT,
    doctor: DR_ONE,
    department: { id: uuid("d1"), name: "Medicine" },
    payer: { kind: "CASH", priceListName: "Cash", reference: null },
  },
  lines: [
    { chargeId: uuid("c2"), kind: "ORDER", name: "Zq complete blood count", entryType: "CHARGE", amountPaise: 35000, payablePaise: 35000, serviceDate: TODAY, paid: null, discount: null, refund: null },
    { chargeId: uuid("c3"), kind: "ORDER", name: "Zq chest x-ray", entryType: "CHARGE", amountPaise: 60000, payablePaise: 60000, serviceDate: TODAY, paid: { receiptNo: "RC-2627-000001" }, discount: null, refund: null },
    {
      chargeId: uuid("c4"),
      kind: "ORDER",
      name: "Zq ultrasound",
      entryType: "CHARGE",
      amountPaise: 80000,
      payablePaise: 80000,
      serviceDate: TODAY,
      paid: null,
      discount: { id: uuid("d9"), status: "PENDING", amountPaise: 8000, reasonCode: "STAFF" },
      refund: null,
    },
    {
      chargeId: uuid("c5"),
      kind: "ORDER",
      name: "Zq ecg",
      entryType: "CHARGE",
      amountPaise: 20000,
      payablePaise: 20000,
      serviceDate: TODAY,
      paid: { receiptNo: "RC-2627-000001" },
      discount: null,
      refund: { id: uuid("e9"), status: "APPROVED", number: null },
    },
  ],
  receipts: [],
  totals: { chargedPaise: 195000, reversedPaise: 0, paidPaise: 80000, duePaise: 115000, panelPaise: 0 },
};
const BILL_PATH = `/opd/visits/${VISIT}/bill`;

function openBill(codes = EXEC, routes = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), [`GET ${BILL_PATH}`]: { body: BILL }, ...routes });
  return { api, ...renderApp({ path: BILL_PATH }) };
}
const row = (name) => screen.getByRole("table", { name: "Charges" }).querySelector(`tr:has(td)`) && within(screen.getByRole("table", { name: "Charges" })).getByText(name).closest("tr");

describe("the OPD bill's discount and refund lines", () => {
  it("shows each line's state, and offers only the proposals that fit", async () => {
    openBill();
    await screen.findByRole("table", { name: "Charges" });
    // Unpaid, no discount: discount only. Paid, no refund: refund only. Pending discount and approved refund: neither.
    const cbc = row("Zq complete blood count");
    expect(within(cbc).getByRole("button", { name: "Propose discount on Zq complete blood count" })).toBeTruthy();
    expect(within(cbc).queryByRole("button", { name: /Propose refund/ })).toBeNull();
    const xray = row("Zq chest x-ray");
    expect(within(xray).getByRole("button", { name: "Propose refund of Zq chest x-ray" })).toBeTruthy();
    expect(within(xray).queryByRole("button", { name: /Propose discount/ })).toBeNull();
    const us = row("Zq ultrasound");
    expect(within(us).getByText("Discount awaiting approval")).toBeTruthy();
    expect(within(us).queryByRole("button")).toBeNull();
    const ecg = row("Zq ecg");
    expect(within(ecg).getByText("Refund approved, not yet paid")).toBeTruthy();
    expect(within(ecg).queryByRole("button")).toBeNull();
  });

  it("offers nothing without the permissions (the cashier only reads the bill)", async () => {
    openBill(CASHIER);
    await screen.findByRole("table", { name: "Charges" });
    expect(screen.queryByRole("button", { name: /Propose/ })).toBeNull();
  });

  it("proposes a percent discount: the amount is worked out in paise and sent with the reason, a note and one key", async () => {
    const { user, api } = openBill(EXEC, { "POST /billing/discounts": { status: 201, body: { discount: { id: uuid("d1"), status: "PENDING" } } } });
    await user.click(await screen.findByRole("button", { name: "Propose discount on Zq complete blood count" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByText("Percent of the line"));
    await user.type(within(dialog).getByLabelText(/Discount \(percent\)/), "10");
    expect(within(dialog).getByRole("status").textContent).toContain("₹35.00");
    expect(within(dialog).getByRole("status").textContent).toContain("₹315.00");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(within(dialog).getAllByText("Choose a reason")).toHaveLength(2)); // the option, and the error
    expect(api.to("POST", "/billing/discounts")).toHaveLength(0);
    await user.selectOptions(within(dialog).getByLabelText(/Reason/), "SENIOR_CITIZEN");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/billing/discounts")).toHaveLength(1));
    const req = api.to("POST", "/billing/discounts")[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body).toEqual({ chargeId: uuid("c2"), amountPaise: 3500, reasonCode: "SENIOR_CITIZEN", note: "" });
    expect(await screen.findByText(/sent to the billing head for approval/)).toBeTruthy();
  });

  it("refuses a discount over the line, and Other without a note", async () => {
    const { user, api } = openBill();
    await user.click(await screen.findByRole("button", { name: "Propose discount on Zq complete blood count" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Discount \(rupees\)/), "351");
    await user.selectOptions(within(dialog).getByLabelText(/Reason/), "OTHER");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/cannot be more than the line/)).toBeTruthy();
    expect(within(dialog).getByText("Write a note for this reason")).toBeTruthy();
    expect(api.to("POST", "/billing/discounts")).toHaveLength(0);
  });

  it("says discount_too_large and already paid in words", async () => {
    const { user } = openBill(EXEC, { "POST /billing/discounts": { status: 422, body: { code: "discount_too_large", title: "Too large", chargeAmountPaise: 35000 } } });
    await user.click(await screen.findByRole("button", { name: "Propose discount on Zq complete blood count" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Discount \(rupees\)/), "50");
    await user.selectOptions(within(dialog).getByLabelText(/Reason/), "STAFF");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("The discount cannot be more than the amount of the line (₹350.00).")).toBeTruthy();
  });

  it("proposes a refund of a paid line: reason and note only, never an amount", async () => {
    const { user, api } = openBill(EXEC, { "POST /billing/refunds": { status: 201, body: { refund: { id: uuid("b7"), status: "PENDING" } } } });
    await user.click(await screen.findByRole("button", { name: "Propose refund of Zq chest x-ray" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/₹600\.00/)).toBeTruthy();
    await user.selectOptions(within(dialog).getByLabelText(/Reason/), "TEST_NOT_DONE");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/billing/refunds")).toHaveLength(1));
    const req = api.to("POST", "/billing/refunds")[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body).toEqual({ chargeId: uuid("c3"), reasonCode: "TEST_NOT_DONE", note: "" });
  });

  it("says not_refundable in words", async () => {
    const { user } = openBill(EXEC, { "POST /billing/refunds": { status: 409, body: { code: "not_refundable", title: "No" } } });
    await user.click(await screen.findByRole("button", { name: "Propose refund of Zq chest x-ray" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/Reason/), "BILLING_ERROR");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/cannot be refunded here/)).toBeTruthy();
  });
});

describe("the cashier with discounts", () => {
  const ROW = {
    visitId: VISIT,
    visitNo: "9876501",
    serviceDate: TODAY,
    patient: PATIENT,
    doctor: DR_ONE,
    items: [
      { id: uuid("a1"), name: "Zq complete blood count", amountPaise: 35000, payablePaise: 31500, discount: { id: uuid("d1"), status: "APPROVED", amountPaise: 3500, reasonCode: "STAFF" } },
      { id: uuid("a2"), name: "Zq ultrasound", amountPaise: 80000, payablePaise: 80000, discount: { id: uuid("d2"), status: "PENDING", amountPaise: 8000, reasonCode: "STAFF" } },
    ],
    totalDuePaise: 111500,
  };
  const FEE = {
    visitId: uuid("f2"),
    createdAt: "2026-12-16T04:00:00.000Z",
    patient: { id: uuid(62), uhid: UHID, fullName: "Poiuytr Lkjhgfd" },
    doctor: DR_ONE,
    department: { id: uuid("d1"), name: "Medicine" },
    service: { name: "Zq consultation" },
    amountPaise: 50000,
    payablePaise: 50000,
    discount: { id: uuid("d3"), status: "PENDING", amountPaise: 5000, reasonCode: "STAFF" },
  };
  const open = (routes = {}) => {
    const api = mockApi({
      "GET /auth/me": me(CASH_REFUNDS),
      "GET /billing/cashier-sessions/current": { body: { session: SESSION } },
      "GET /opd/dues": { body: { serviceDate: TODAY, dues: [FEE] } },
      "GET /opd/order-dues": { body: { dues: [ROW], nextCursor: null } },
      "GET /pharmacy/medicine-dues": { body: { dues: [] } },
      "GET /billing/refunds/to-pay": { body: { refunds: [], nextCursor: null } },
      ...routes,
    });
    return { api, ...renderApp({ path: "/billing/cashier" }) };
  };

  it("holds back a fee with a discount awaiting approval", async () => {
    open();
    const fees = await screen.findByRole("table", { name: "Fees due" });
    expect(within(fees).getByText("Discount awaiting approval")).toBeTruthy();
    expect(within(fees).getByRole("button", { name: "Collect from Poiuytr Lkjhgfd" }).hasAttribute("disabled")).toBe(true);
  });

  it("collects the payable amount: an approved discount lowers it, a waiting one cannot be ticked", async () => {
    const path = `/opd/visits/${VISIT}/order-payment`;
    const receipt = { id: uuid("e1"), receiptNo: "RC-2627-000003", createdAt: "2026-12-16T05:00:00.000Z", amountPaise: 31500, mode: "CASH", reference: null, patient: PATIENT, visit: { id: VISIT, visitNo: "1", serviceDate: TODAY }, lines: [], cashier: { displayName: "C" } };
    const { user, api } = open({ [`POST ${path}`]: { status: 201, body: { receipt } }, [`GET /billing/receipts/${receipt.id}`]: { body: { receipt } } });
    await user.click(await screen.findByRole("button", { name: "Collect orders from Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Total to collect").textContent).toBe("₹315.00");
    expect(within(dialog).getByLabelText(/Zq ultrasound/).hasAttribute("disabled")).toBe(true);
    expect(within(dialog).getByText("Discount awaiting approval")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Collect ₹315.00" }));
    await waitFor(() => expect(api.to("POST", path)).toHaveLength(1));
    expect(api.to("POST", path)[0].body).toEqual({ orderItemIds: [uuid("a1")], includeFee: false, mode: "CASH", reference: null, expectedAmountPaise: 31500 });
  });

  it("shows the cash refunds paid out beside the expected cash", async () => {
    open();
    const card = await screen.findByLabelText("Taken in this session");
    expect(within(card).getByText("Cash refunds paid out")).toBeTruthy();
    expect(within(card).getByText("₹120.00")).toBeTruthy();
  });

  const REFUND = {
    id: uuid("b7"),
    version: 3,
    status: "APPROVED",
    amountPaise: 60000,
    reason: { code: "TEST_NOT_DONE", name: "Test will not be done" },
    charge: { id: uuid("c3"), name: "Zq chest x-ray", kind: "ORDER" },
    patient: PATIENT,
    visit: { id: VISIT, visitNo: "9876501", serviceDate: TODAY },
    receipt: { id: uuid("e1"), receiptNo: "RC-2627-000001" },
  };
  const PAID = { ...REFUND, status: "PAID", version: 4, refundNo: "RF-2627-000001", mode: "CARD", reference: "4821", paidAt: "2026-12-16T06:00:00.000Z", paidBy: { displayName: "Test Clerk" }, counterName: "OPD counter 1" };

  it("pays a refund by card with its reference, then opens the printable voucher", async () => {
    const printSpy = vi.fn();
    window.print = printSpy;
    const pay = `POST /billing/refunds/${REFUND.id}/pay`;
    const { user, api } = open({
      "GET /billing/refunds/to-pay": { body: { refunds: [REFUND], nextCursor: null } },
      [pay]: { status: 200, body: { refund: PAID } },
      [`GET /billing/refunds/${REFUND.id}`]: { body: { refund: PAID } },
    });
    const table = await screen.findByRole("table", { name: "Refunds to pay" });
    expect(within(table).getByText("Zq chest x-ray")).toBeTruthy();
    await user.click(within(table).getByRole("button", { name: "Pay refund to Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Refund to pay").textContent).toBe("₹600.00");
    await user.click(within(dialog).getByLabelText("Card"));
    await user.click(within(dialog).getByRole("button", { name: "Pay ₹600.00" }));
    expect(await within(dialog).findByText("Type the reference number")).toBeTruthy();
    expect(api.to("POST", `/billing/refunds/${REFUND.id}/pay`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Reference number/), "4821");
    await user.click(within(dialog).getByRole("button", { name: "Pay ₹600.00" }));
    await waitFor(() => expect(api.to("POST", `/billing/refunds/${REFUND.id}/pay`)).toHaveLength(1));
    const req = api.to("POST", `/billing/refunds/${REFUND.id}/pay`)[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body).toEqual({ version: 3, mode: "CARD", reference: "4821" });
    expect(await screen.findByText("Refund paid")).toBeTruthy();
    const slip = screen.getByLabelText("Refund voucher");
    expect(within(slip).getByText("RF-2627-000001")).toBeTruthy();
    expect(within(slip).getByText("Card, reference 4821")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Print voucher" }));
    expect(printSpy).toHaveBeenCalled();
  });

  it("says no_open_session in words when the refund cannot be paid", async () => {
    const { user } = open({
      "GET /billing/refunds/to-pay": { body: { refunds: [REFUND], nextCursor: null } },
      [`POST /billing/refunds/${REFUND.id}/pay`]: { status: 409, body: { code: "no_open_session", title: "No session" } },
    });
    await user.click(await screen.findByRole("button", { name: "Pay refund to Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Pay ₹600.00" }));
    expect(await within(dialog).findByText(/session is not open/)).toBeTruthy();
  });
});

describe("the Discounts and Refunds pages", () => {
  it("lists discounts in a range with totals by reason, and posts the range (never in the address)", async () => {
    const api = mockApi({
      "GET /auth/me": me(EXEC),
      [`GET /billing/discounts/report?month=${TODAY.slice(0, 7)}`]: {
        body: {
          from: `${TODAY.slice(0, 7)}-01`,
          to: TODAY,
          month: TODAY.slice(0, 7),
          rows: [],
          totals: { count: 2, amountPaise: 12000, byReason: [{ reasonCode: "SENIOR_CITIZEN", reasonName: "Senior citizen", count: 2, amountPaise: 12000 }], byKind: [{ kind: "OPD_DISCOUNT", count: 2, amountPaise: 12000 }], byApproverRole: [], byDepartment: [] },
          aboveLimitCount: 0,
        },
      },
      "POST /billing/discounts/search": {
        body: {
          discounts: [
            {
              id: uuid("d1"),
              version: 1,
              status: "PENDING",
              amountPaise: 3500,
              reason: { code: "STAFF", name: "Staff" },
              note: "Zq nurse",
              charge: { id: uuid("c2"), name: "Zq complete blood count", kind: "ORDER", amountPaise: 35000 },
              patient: PATIENT,
              visit: { id: VISIT, visitNo: "1", serviceDate: TODAY },
              proposedBy: { displayName: "Zqexec Billing" },
            },
          ],
          totals: { byReason: [{ reasonCode: "SENIOR_CITIZEN", reasonName: "Senior citizen", count: 2, amountPaise: 12000 }], count: 2, amountPaise: 12000 },
          nextCursor: null,
        },
      },
    });
    const { user } = renderApp({ path: "/billing/discounts" });
    const totals = await screen.findByRole("table", { name: "Totals by reason" });
    expect(within(totals).getByText("Senior citizen")).toBeTruthy();
    expect(within(totals).getAllByText("₹120.00").length).toBeGreaterThan(0);
    const table = await screen.findByRole("table", { name: "Discounts" });
    expect(within(table).getByText("Awaiting approval")).toBeTruthy();
    expect(within(table).getByText("Zq nurse")).toBeTruthy();
    const search = api.to("POST", "/billing/discounts/search")[0];
    expect(search.body.from).toMatch(/^\d{4}-\d{2}-01$/);
    expect(search.body.to).toBe(TODAY);
    expect(Object.keys(search.body).sort()).toEqual(["from", "to"]); // no cursor:null: the server refuses it
    expect(within(table).getByRole("button", { name: "Withdraw the discount for Qwertyu Asdfghj" })).toBeTruthy();
    void user;
  });

  it("lists refunds and filters by status", async () => {
    const api = mockApi({
      "GET /auth/me": me(EXEC),
      "POST /billing/refunds/search": {
        body: {
          refunds: [
            {
              id: uuid("b7"),
              version: 4,
              status: "PAID",
              refundNo: "RF-2627-000001",
              amountPaise: 60000,
              reason: { code: "NOT_SEEN", name: "Patient was not seen" },
              note: null,
              charge: { id: uuid("c1"), name: "Zq consultation", kind: "CONSULTATION" },
              patient: PATIENT,
              visit: { id: VISIT, visitNo: "1", serviceDate: TODAY },
            },
          ],
          nextCursor: null,
        },
      },
    });
    const { user } = renderApp({ path: "/billing/refunds" });
    const table = await screen.findByRole("table", { name: "Refunds" });
    expect(within(table).getByText("RF-2627-000001")).toBeTruthy();
    expect(within(table).getByText("Paid")).toBeTruthy();
    expect(within(table).queryByRole("button", { name: /Withdraw/ })).toBeNull();
    await user.selectOptions(screen.getByLabelText("Status"), "APPROVED");
    await waitFor(() => expect(api.to("POST", "/billing/refunds/search").some((r) => r.body.status === "APPROVED")).toBe(true));
    expect(api.to("POST", "/billing/refunds/search")[0].body).toMatchObject({ from: TODAY, to: TODAY });
    expect(Object.keys(api.to("POST", "/billing/refunds/search")[0].body).sort()).toEqual(["from", "to"]); // nothing null: the server refuses cursor/status null
  });

  it("is closed to anyone without the read permission", async () => {
    mockApi({ "GET /auth/me": me(["billing.tariff.read"]) });
    renderApp({ path: "/billing/discounts" });
    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
  });
});

describe("the approval reviews", () => {
  const ID = uuid("a1");
  async function review(request) {
    mockApi({ "GET /auth/me": me(HEAD), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${ID}`]: { body: { request: { payloadHash: HASH, ...request } } } });
    renderApp({ path: `/approvals/${ID}` });
    await screen.findByRole("heading", { name: request.title });
  }

  it("shows a discount: the patient, the line, the discount, what the patient would pay, the reason and the note", async () => {
    await review(
      approvalSummary({
        kind: "billing.discount",
        title: "Discount",
        detail: {
          discount: {
            patient: PATIENT,
            visit: { visitNo: "9876501", serviceDate: TODAY },
            charge: { id: uuid("c2"), name: "Zq complete blood count", kind: "ORDER", amountPaise: 35000 },
            amountPaise: 3500,
            reason: { code: "FINANCIAL_HARDSHIP", name: "Financial hardship" },
            note: "Zq cannot afford it",
          },
          payablePaise: 31500,
          stale: null,
        },
      }),
    );
    expect(await screen.findByText("Zq complete blood count")).toBeTruthy();
    expect(screen.getByText("₹315.00")).toBeTruthy();
    expect(screen.getByText("Financial hardship")).toBeTruthy();
    expect(screen.getByText("Zq cannot afford it")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  it("shows a refund: the line, the receipt it was paid on, the amount and the reason", async () => {
    await review(
      approvalSummary({
        kind: "billing.refund",
        title: "Refund",
        detail: {
          refund: {
            patient: PATIENT,
            visit: { visitNo: "9876501", serviceDate: TODAY },
            charge: { id: uuid("c3"), name: "Zq chest x-ray", kind: "ORDER" },
            receipt: { id: uuid("e1"), receiptNo: "RC-2627-000001" },
            amountPaise: 60000,
            reason: { code: "TEST_NOT_DONE", name: "Test will not be done" },
            note: null,
          },
          stale: null,
        },
      }),
    );
    expect(await screen.findByText("RC-2627-000001")).toBeTruthy();
    expect(screen.getByText("₹600.00")).toBeTruthy();
    expect(screen.getByText("Test will not be done")).toBeTruthy();
  });
});
