// @vitest-environment jsdom
// Day close and pricing a charge exception (slice 10b): the preview of an
// earlier day, the open-session block, the settlement totals and the reason a
// difference needs, closing with one Idempotency-Key, the frozen record and the
// accounts download, the closed days, and Price now on Charge exceptions.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { addDays, hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { BILLING_EXECUTIVE, CASHIER, DR_ONE, UHID, UUID_V4, uuid } from "../../opd/test-fixtures.js";

const TODAY = hospitalDate();
const DAY = addDays(TODAY, -1);
const HEAD = ["billing.tariff.read", "billing.day_close", "billing.discount.approve", "billing.refund.approve"];
const EXEC = [...BILLING_EXECUTIVE, "billing.exception.price"];

const SESSION = (over = {}) => ({ id: uuid("5a"), counterName: "OPD counter 1", cashierName: "Zqclerk Cash", status: "CLOSED", expectedCashPaise: 150000, countedCashPaise: 150000, ...over });
const PREVIEW = (over = {}) => ({
  businessDate: DAY,
  closed: false,
  closable: true,
  blockedBy: null,
  openSessions: 0,
  dayClose: null,
  sessions: [SESSION()],
  totals: {
    receipts: [
      { mode: "CASH", count: 3, amountPaise: 150000 },
      { mode: "CARD", count: 1, amountPaise: 40000 },
    ],
    refunds: [{ mode: "CARD", count: 1, amountPaise: 10000 }],
    expectedCashPaise: 150000,
    countedCashPaise: 150000,
  },
  ...over,
});
const CLOSED_ROW = { businessDate: DAY, closedAt: "2026-12-16T04:00:00.000Z", closedBy: { displayName: "Zqhead Billing" }, totals: { countedCashPaise: 150000 }, reason: null };

function open(routes = {}) {
  const api = mockApi({
    "GET /auth/me": me(HEAD),
    "GET /billing/day-closes": { body: { dayCloses: [], nextCursor: null } },
    [`GET /billing/day-closes/preview/${DAY}`]: { body: PREVIEW() },
    ...routes,
  });
  return { api, ...renderApp({ path: "/billing/day-close" }) };
}

describe("Day close", () => {
  it("shows the day's sessions, totals by mode and the cash, and starts on yesterday", async () => {
    open();
    expect(await screen.findByRole("table", { name: "Cashier sessions of this day" })).toBeTruthy();
    expect(screen.getByLabelText("Business date").value).toBe(DAY);
    const totals = screen.getByRole("table", { name: "Receipts and refunds by mode" });
    expect(within(totals).getByText("₹300.00")).toBeTruthy(); // card: 400 less 100
    expect(screen.getByLabelText("Expected cash").textContent).toBe("₹1,500.00");
    expect(screen.getByLabelText("Counted cash").textContent).toBe("₹1,500.00");
    expect(screen.getByText("No day has been closed yet.")).toBeTruthy();
  });

  it("blocks the close while a session is open, and says so in words", async () => {
    open({ [`GET /billing/day-closes/preview/${DAY}`]: { body: PREVIEW({ closable: false, blockedBy: "OPEN_SESSIONS", openSessions: 1, sessions: [SESSION({ status: "OPEN", countedCashPaise: null })] }) } });
    expect(await screen.findByText(/A cashier session of this day is still open/)).toBeTruthy();
    expect(screen.getByText("Still open")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close day" })).toBeNull();
  });

  it("closes a day whose figures agree: no reason box, one Idempotency-Key, the settlement totals in paise", async () => {
    const { api, user } = open({ "POST /billing/day-closes": { status: 201, body: { dayClose: { ...CLOSED_ROW } } } });
    await screen.findByRole("table", { name: "Cashier sessions of this day" });
    await user.click(screen.getByRole("button", { name: "Close day" }));
    expect(await screen.findByText("Enter the card terminal's settlement total in rupees (0 if none)")).toBeTruthy();
    expect(api.to("POST", "/billing/day-closes")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Card settlement total/), "300");
    await user.type(screen.getByLabelText(/UPI settlement total/), "0");
    expect(screen.queryByLabelText(/Why do the figures differ/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close day" }));
    await waitFor(() => expect(api.to("POST", "/billing/day-closes")).toHaveLength(1));
    const req = api.to("POST", "/billing/day-closes")[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body).toEqual({ businessDate: DAY, cardSettledPaise: 30000, upiSettledPaise: 0, reason: null });
    expect(await screen.findByText("The day is closed.")).toBeTruthy();
  });

  it("asks for a reason when a figure differs, and does not send without it", async () => {
    const { api, user } = open({ "POST /billing/day-closes": { status: 201, body: { dayClose: CLOSED_ROW } } });
    await screen.findByRole("table", { name: "Cashier sessions of this day" });
    await user.type(screen.getByLabelText(/Card settlement total/), "290");
    await user.type(screen.getByLabelText(/UPI settlement total/), "0");
    expect(await screen.findByText(/₹10.00 less than the system's figure/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close day" }));
    expect(await screen.findByText(/Say why the figures differ/)).toBeTruthy();
    expect(api.to("POST", "/billing/day-closes")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Why do the figures differ/), "Terminal fee of 10 rupees");
    await user.click(screen.getByRole("button", { name: "Close day" }));
    await waitFor(() => expect(api.to("POST", "/billing/day-closes")).toHaveLength(1));
    expect(api.to("POST", "/billing/day-closes")[0].body).toMatchObject({ cardSettledPaise: 29000, reason: "Terminal fee of 10 rupees" });
  });

  it("with the server's real answer (nested totals, cashierName), the figures show and matching terminals need no reason", async () => {
    const { user } = open({
      [`GET /billing/day-closes/preview/${DAY}`]: {
        body: PREVIEW({ totals: { receipts: [{ mode: "CASH", count: 2, amountPaise: 70000 }, { mode: "CARD", count: 1, amountPaise: 50000 }], refunds: [], expectedCashPaise: 70000, countedCashPaise: 70000 } }),
      },
    });
    const sessions = await screen.findByRole("table", { name: "Cashier sessions of this day" });
    expect(within(sessions).getByText("Zqclerk Cash")).toBeTruthy();
    const totals = screen.getByRole("table", { name: "Receipts and refunds by mode" });
    expect(within(totals).getAllByText("₹700.00").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Expected cash").textContent).toBe("₹700.00");
    await user.type(screen.getByLabelText(/Card settlement total/), "500");
    await user.type(screen.getByLabelText(/UPI settlement total/), "0");
    expect(screen.queryByLabelText(/Why do the figures differ/)).toBeNull();
  });

  it("offers the reason box when the server asks for a reason the screen did not expect", async () => {
    const { user } = open({
      "POST /billing/day-closes": { status: 422, body: { code: "validation_failed", title: "Check", errors: [{ field: "reason", message: "Say why" }] } },
    });
    await screen.findByRole("table", { name: "Cashier sessions of this day" });
    await user.type(screen.getByLabelText(/Card settlement total/), "300");
    await user.type(screen.getByLabelText(/UPI settlement total/), "0");
    await user.click(screen.getByRole("button", { name: "Close day" }));
    expect(await screen.findByLabelText(/Why do the figures differ/)).toBeTruthy();
  });

  it("says day_not_closable in words when the server refuses", async () => {
    const { user } = open({ "POST /billing/day-closes": { status: 409, body: { code: "day_not_closable", title: "no", openSessions: 2 } } });
    await screen.findByRole("table", { name: "Cashier sessions of this day" });
    await user.type(screen.getByLabelText(/Card settlement total/), "300");
    await user.type(screen.getByLabelText(/UPI settlement total/), "0");
    await user.click(screen.getByRole("button", { name: "Close day" }));
    expect(await screen.findByText(/still open/)).toBeTruthy();
  });

  it("a closed day shows its frozen record and downloads the accounts file", async () => {
    const createObjectURL = vi.fn(() => "blob:test");
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const dayClose = {
      ...CLOSED_ROW,
      totals: { ...PREVIEW().totals, receipts: [{ mode: "CASH", count: null, amountPaise: 150000 }], refunds: [] },
      settled: { cardPaise: 30000, upiPaise: 0 },
      differences: { cashPaise: 0, cardPaise: 0, upiPaise: 0 },
    };
    const { api, user } = open({
      "GET /billing/day-closes": { body: { dayCloses: [CLOSED_ROW], nextCursor: null } },
      [`GET /billing/day-closes/preview/${DAY}`]: { body: PREVIEW({ dayClose }) },
      [`GET /billing/day-closes/${DAY}/export`]: new Response("kind,date\nreceipt,x\n", { status: 200, headers: { "content-type": "text/csv" } }),
    });
    expect(await screen.findByText("This day is closed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close day" })).toBeNull();
    expect(screen.getByText("Card settlement total")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Closed days" })).getByText("Zqhead Billing")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Download for accounts" }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    expect(api.to("GET", `/billing/day-closes/${DAY}/export`)).toHaveLength(1);
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });

  it("is closed to anyone without billing.day_close, and not in their menu", async () => {
    const api = mockApi({ "GET /auth/me": me(CASHIER) });
    renderApp({ path: "/billing/day-close" });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
    expect(within(screen.getByRole("navigation", { name: "Main" })).queryByRole("link", { name: "Day close" })).toBeNull();
    expect(api.to("GET", "/billing/day-closes")).toHaveLength(0);
  });
});

describe("Price now on Charge exceptions", () => {
  const ROW = {
    id: uuid("ce1"),
    createdAt: "2026-12-16T05:00:00.000Z",
    serviceDate: "2026-12-16",
    reason: "NOT_IN_LIST",
    resolvedAt: null,
    patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" },
    visit: { id: uuid("f1"), visitNo: "1234567897" },
    service: { id: uuid("b3"), code: "ZQ-OPD-SPL", name: "Zq special consultation" },
    doctor: DR_ONE,
    priceList: { id: uuid("c1"), name: "Cash" },
  };

  it("posts the pricing once with a key and no typed price, then reads the list again", async () => {
    const api = mockApi({
      "GET /auth/me": me(EXEC),
      "GET /billing/charge-exceptions": [{ body: { exceptions: [ROW] } }, { body: { exceptions: [] } }],
      [`POST /billing/charge-exceptions/${ROW.id}/price`]: { status: 200, body: { charge: { id: uuid("c9") } } },
    });
    const { user } = renderApp({ path: "/billing/charge-exceptions" });
    await user.click(await screen.findByRole("button", { name: /Price now: Zq special consultation/ }));
    await waitFor(() => expect(api.to("POST", `/billing/charge-exceptions/${ROW.id}/price`)).toHaveLength(1));
    const req = api.to("POST", `/billing/charge-exceptions/${ROW.id}/price`)[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body).toBeUndefined();
    expect(await screen.findByText(/No charge exception waiting/)).toBeTruthy();
  });

  it("offers Price now only when the row can be priced, and shows the price that would post", async () => {
    const BLOCKED = { ...ROW, id: uuid("ce3"), service: { ...ROW.service, name: "Zq blocked consultation" }, canPrice: false, price: null };
    mockApi({
      "GET /auth/me": me(EXEC),
      "GET /billing/charge-exceptions": { body: { exceptions: [{ ...ROW, canPrice: true, price: { amountPaise: 45000, on: "TODAY" } }, BLOCKED] } },
    });
    renderApp({ path: "/billing/charge-exceptions" });
    expect(await screen.findByRole("button", { name: /Price now: Zq special consultation/ })).toBeTruthy();
    expect(screen.getByText(/Would post/).textContent).toContain("₹450.00");
    expect(screen.queryByRole("button", { name: /Price now: Zq blocked consultation/ })).toBeNull();
  });

  it("says no_tariff in words", async () => {
    mockApi({
      "GET /auth/me": me(EXEC),
      "GET /billing/charge-exceptions": { body: { exceptions: [ROW] } },
      [`POST /billing/charge-exceptions/${ROW.id}/price`]: { status: 409, body: { code: "no_tariff", title: "none" } },
    });
    const { user } = renderApp({ path: "/billing/charge-exceptions" });
    await user.click(await screen.findByRole("button", { name: /Price now/ }));
    expect(await screen.findByText(/still no price for this service/)).toBeTruthy();
  });

  it("hides priced ones until asked, and shows when they were priced; without the permission there is no button", async () => {
    const PRICED = { ...ROW, id: uuid("ce2"), resolvedAt: "2026-12-16T06:30:00.000Z" };
    const api = mockApi({
      "GET /auth/me": me(BILLING_EXECUTIVE),
      "GET /billing/charge-exceptions": { body: { exceptions: [ROW] } },
      "GET /billing/charge-exceptions?status=all": { body: { exceptions: [ROW, PRICED] } },
    });
    const { user } = renderApp({ path: "/billing/charge-exceptions" });
    const table = await screen.findByRole("table", { name: "Charge exceptions" });
    expect(within(table).queryByRole("button", { name: /Price now/ })).toBeNull();
    expect(within(table).getByText("Waiting for a price")).toBeTruthy();
    await user.click(screen.getByLabelText("Show priced exceptions too"));
    await waitFor(() => expect(api.to("GET", "/billing/charge-exceptions?status=all")).toHaveLength(1));
    expect(await within(screen.getByRole("table", { name: "Charge exceptions" })).findByText(/16 Dec 2026, 12:00/)).toBeTruthy();
  });
});
