// @vitest-environment jsdom
// The cashier: open a session, the fees due (filtered in the page), collect
// a fee (the amount the screen showed, a reference for card and UPI, one
// Idempotency-Key per payment), each refusal in words, and close the session
// with the counted cash. A session from an earlier day takes no payment: the
// page asks to close it first.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { addDays, hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { RUPEE } from "../../../shared/rupees.js";
import { json, me, mockApi, NETWORK_DOWN, renderApp } from "../../../test/render.jsx";
import { formatDay } from "../../../shared/when.js";
import { CASHIER, DR_ONE, UHID, UUID_V4, uuid, waitingVisit } from "../../opd/test-fixtures.js";

// Today, as the server and this computer both have it: a session of today takes payments.
const TODAY = hospitalDate();
const YESTERDAY = addDays(TODAY, -1);

const SESSION = Object.freeze({
  id: uuid("5a"),
  counterName: "OPD counter 1",
  businessDate: TODAY,
  status: "OPEN",
  version: 2,
  openingFloatPaise: 50000,
  openedAt: "2026-12-16T03:00:00.000Z",
  closedAt: null,
  totals: [
    { mode: "CASH", count: 3, amountPaise: 150000 },
    { mode: "UPI", count: 1, amountPaise: 50000 },
  ],
  expectedCashPaise: 200000,
  countedCashPaise: null,
  differenceReason: null,
});
const due = (tail, fullName, uhid, amountPaise = 50000) => ({
  visitId: uuid(tail),
  visitNo: `98765${tail}`,
  version: 0,
  createdAt: "2026-12-16T04:30:00.000Z",
  patient: { id: uuid(61), uhid, fullName, sex: "FEMALE", ageText: "40 y" },
  department: { id: uuid("d1"), name: "Medicine" },
  doctor: DR_ONE,
  service: { id: uuid("b1"), name: "Zq consultation, new" },
  amountPaise,
});
const D1 = due("f1", "Qwertyu Asdfghj", UHID);
const D2 = due("f2", "Zxcvbn Mnbvc", "12345678901", 70000);
const DUES = { serviceDate: TODAY, dues: [D1, D2] };
const RECEIPT = Object.freeze({
  id: uuid("e1"),
  receiptNo: "RC-2627-000001",
  createdAt: "2026-12-16T05:00:00.000Z",
  amountPaise: 50000,
  mode: "CASH",
  reference: null,
  patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" },
  visit: { id: D1.visitId, visitNo: D1.visitNo, serviceDate: "2026-12-16" },
  lines: [{ chargeId: uuid("c9"), serviceName: "Zq consultation, new", amountPaise: 50000 }],
  cashier: { displayName: "Test Clerk" },
  counterName: "OPD counter 1",
});
const PAY = `/opd/visits/${D1.visitId}/payment`;

function open(routes = {}, codes = CASHIER) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    "GET /billing/cashier-sessions/current": { body: { session: SESSION } },
    "GET /opd/dues": { body: DUES },
    ...routes,
  });
  return { api, ...renderApp({ path: "/billing/cashier" }) };
}

async function openCollect(user, name = "Qwertyu Asdfghj") {
  await user.click(await screen.findByRole("button", { name: `Collect from ${name}` }));
  return screen.findByRole("dialog");
}

describe("CashierPage: the session", () => {
  it("no open session: open one with the counter name and the opening cash read into paise, with an Idempotency-Key", async () => {
    const { user, api } = open({
      "GET /billing/cashier-sessions/current": { body: { session: null } },
      "POST /billing/cashier-sessions": { status: 201, body: { session: SESSION } },
    });
    await user.type(await screen.findByLabelText(/^Counter name/), "  OPD   counter 1 ");
    await user.type(screen.getByLabelText(/^Opening cash/), "500");
    expect(screen.getByText(`Reads as ${RUPEE}500.00`)).toBeTruthy();
    expect(api.to("GET", "/opd/dues")).toHaveLength(0); // no fees before a session
    await user.click(screen.getByRole("button", { name: "Open session" }));
    expect(await screen.findByRole("heading", { name: "Session open: OPD counter 1" })).toBeTruthy();
    const [post] = api.to("POST", "/billing/cashier-sessions");
    expect(post.body).toEqual({ counterName: "OPD counter 1", openingFloatPaise: 50000 });
    expect(post.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByRole("table", { name: "Fees due" })).toBeTruthy();
  });

  it("asks for the counter name and a readable opening cash, and sends nothing", async () => {
    const { user, api } = open({ "GET /billing/cashier-sessions/current": { body: { session: null } } });
    await user.type(await screen.findByLabelText(/^Opening cash/), "1,000");
    await user.click(screen.getByRole("button", { name: "Open session" }));
    expect(await screen.findByText("Enter the counter name")).toBeTruthy();
    expect(screen.getByText(/Write the amount in rupees/)).toBeTruthy();
    expect(api.to("POST", "/billing/cashier-sessions")).toHaveLength(0);
  });

  it("409 session_open: says so and shows the session that is open", async () => {
    const { user } = open({
      "GET /billing/cashier-sessions/current": [{ body: { session: null } }, { body: { session: SESSION } }],
      "POST /billing/cashier-sessions": json(409, { code: "session_open", title: "Open", sessionId: SESSION.id }),
    });
    await user.type(await screen.findByLabelText(/^Counter name/), "Counter 2");
    await user.type(screen.getByLabelText(/^Opening cash/), "0");
    await user.click(screen.getByRole("button", { name: "Open session" }));
    expect(await screen.findByRole("heading", { name: "Session open: OPD counter 1" })).toBeTruthy();
  });

  it("an open session shows the totals by mode and the cash expected in the drawer", async () => {
    open();
    const totals = await screen.findByLabelText("Taken in this session");
    expect(totals.textContent).toContain(`Cash (3)${RUPEE}1,500.00`);
    expect(totals.textContent).toContain(`Card (0)${RUPEE}0.00`);
    expect(totals.textContent).toContain(`UPI (1)${RUPEE}500.00`);
    expect(totals.textContent).toContain(`Expected cash in the drawer${RUPEE}2,000.00`);
  });
});

describe("CashierPage: fees due", () => {
  it("lists today's fees due and filters them by name or UHID in the page", async () => {
    const { user, api } = open();
    const table = await screen.findByRole("table", { name: "Fees due" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(table.textContent).toContain(formatUhid(UHID));
    expect(table.textContent).toContain(`${RUPEE}700.00`);
    expect(table.textContent).toContain("10:00");
    await user.type(screen.getByLabelText("Filter by name or UHID"), "zxcv");
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(table.textContent).toContain("Zxcvbn Mnbvc");
    await user.clear(screen.getByLabelText("Filter by name or UHID"));
    await user.type(screen.getByLabelText("Filter by name or UHID"), "1234 5678");
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    await user.type(screen.getByLabelText("Filter by name or UHID"), "999");
    expect(await screen.findByText("No fee due matches the filter.")).toBeTruthy();
    expect(api.to("GET", "/opd/dues")).toHaveLength(1); // the filter never goes to the server
  });

  it("no fee due", async () => {
    open({ "GET /opd/dues": { body: { serviceDate: TODAY, dues: [] } } });
    expect(await screen.findByText("No fee is due now.")).toBeTruthy();
  });
});

describe("CashierPage: collect", () => {
  it("cash: sends the mode, no reference and the amount shown, with a key; then the receipt opens", async () => {
    const { user, api, router } = open({
      [`POST ${PAY}`]: { status: 201, body: { receipt: RECEIPT, visit: waitingVisit({ id: D1.visitId }) } },
    });
    const dialog = await openCollect(user);
    expect(within(dialog).getByLabelText("Amount due").textContent).toBe(`${RUPEE}500.00`);
    expect(within(dialog).getByRole("radio", { name: "Cash" }).checked).toBe(true);
    expect(within(dialog).queryByLabelText(/^Reference number/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}500.00` }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/billing/cashier/receipts/${RECEIPT.id}`));
    const [post] = api.to("POST", PAY);
    expect(post.body).toEqual({ mode: "CASH", reference: null, expectedAmountPaise: 50000 });
    expect(post.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByText(`Print the receipt and the token (token 7), and send the patient to ${DR_ONE.fullName}.`)).toBeTruthy();
    expect(api.to("GET", `/billing/receipts/${RECEIPT.id}`)).toHaveLength(0); // shown as the payment answered
  });

  it("card and UPI need the reference number", async () => {
    const { user, api } = open({ [`POST ${PAY}`]: { status: 201, body: { receipt: { ...RECEIPT, mode: "UPI", reference: "UPI4471" }, visit: waitingVisit() } } });
    const dialog = await openCollect(user);
    await user.click(within(dialog).getByRole("radio", { name: "UPI" }));
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}500.00` }));
    expect(await within(dialog).findByText("Enter the reference number from the card slip or the UPI screen")).toBeTruthy();
    expect(api.to("POST", PAY)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Reference number/), "UPI4471");
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}500.00` }));
    await waitFor(() => expect(api.to("POST", PAY)).toHaveLength(1));
    expect(api.to("POST", PAY)[0].body).toEqual({ mode: "UPI", reference: "UPI4471", expectedAmountPaise: 50000 });
  });

  it("409 amount_changed: nothing taken, the new amount is shown, and collecting again sends it", async () => {
    const { user, api } = open({
      [`POST ${PAY}`]: [json(409, { code: "amount_changed", title: "Changed", amountPaise: 60000 }), { status: 201, body: { receipt: RECEIPT, visit: waitingVisit() } }],
    });
    const dialog = await openCollect(user);
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}500.00` }));
    expect(await within(dialog).findByText(`Nothing was taken. The amount due is now ${RUPEE}600.00. Tell the patient, then collect it.`)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", "/opd/dues").length).toBeGreaterThan(1));
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}600.00` }));
    await waitFor(() => expect(api.to("POST", PAY)).toHaveLength(2));
    expect(api.to("POST", PAY)[1].body.expectedAmountPaise).toBe(60000);
  });

  it.each([
    ["no_open_session", "Your cashier session is not open (it may have been closed on another screen). Open a session, then collect."],
    ["invalid_state", "This visit no longer has a fee due: it was paid or cancelled on another screen. The list has been read again."],
    ["visit_day_ended", "This visit's day has ended. Front office closes it as not seen; the patient starts a new visit today."],
  ])("409 %s: in words, and the list is read again", async (code, words) => {
    const { user, api } = open({ [`POST ${PAY}`]: json(409, { code, title: "No" }) });
    const dialog = await openCollect(user);
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}500.00` }));
    expect(await within(dialog).findByText(words)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", "/opd/dues").length).toBeGreaterThan(1));
  });

  it("409 already_paid: says so and opens the receipt", async () => {
    const { user } = open({ [`POST ${PAY}`]: json(409, { code: "already_paid", title: "Paid", receiptId: RECEIPT.id }) });
    const dialog = await openCollect(user);
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}500.00` }));
    expect(await within(dialog).findByText("This fee has already been paid. Open the receipt instead of collecting again.")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Open the receipt" }).getAttribute("href")).toBe(`/billing/cashier/receipts/${RECEIPT.id}`);
  });

  it("the network fails: Not sure this was taken, and Retry sends the same key and body", async () => {
    const { user, api, router } = open({ [`POST ${PAY}`]: [NETWORK_DOWN, { status: 201, body: { receipt: RECEIPT, visit: waitingVisit() } }] });
    const dialog = await openCollect(user);
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}500.00` }));
    expect(await within(dialog).findByText("Not sure this was taken")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/billing/cashier/receipts/${RECEIPT.id}`));
    const [first, second] = api.to("POST", PAY);
    expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
    expect(second.body).toEqual(first.body);
  });

  it("each payment dialog has its own key", async () => {
    const { user, api } = open({ [`POST ${PAY}`]: json(409, { code: "invalid_state", title: "No" }) });
    let dialog = await openCollect(user);
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}500.00` }));
    await within(dialog).findByText(/no longer has a fee due/);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await openCollect(user);
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}500.00` }));
    await waitFor(() => expect(api.to("POST", PAY)).toHaveLength(2));
    const [a, b] = api.to("POST", PAY);
    expect(a.headers["Idempotency-Key"]).not.toBe(b.headers["Idempotency-Key"]);
  });
});

describe("CashierPage: close the session", () => {
  async function openClose(user) {
    await user.click(await screen.findByRole("button", { name: "Close session" }));
    return screen.findByRole("dialog");
  }

  it("counted cash equal to the expected: sends it with the version and no reason; then shows what was closed", async () => {
    const closed = { ...SESSION, status: "CLOSED", version: 3, closedAt: "2026-12-16T12:00:00.000Z", countedCashPaise: 200000 };
    const { user, api } = open({
      "GET /billing/cashier-sessions/current": [{ body: { session: SESSION } }, { body: { session: null } }],
      [`POST /billing/cashier-sessions/${SESSION.id}/close`]: { body: { session: closed } },
    });
    const dialog = await openClose(user);
    expect(within(dialog).getByLabelText("Expected cash in the drawer").textContent).toBe(`${RUPEE}2,000.00`);
    expect(within(dialog).getByRole("table", { name: "Taken in this session" }).textContent).toContain(`Cash3${RUPEE}1,500.00`);
    await user.type(within(dialog).getByLabelText(/^Counted cash/), "2000");
    expect(within(dialog).getByText("Matches the expected cash")).toBeTruthy();
    expect(within(dialog).queryByLabelText(/^Why is it different/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Close session" }));
    expect(await screen.findByText(/^Session closed: OPD counter 1$/)).toBeTruthy();
    expect(api.to("POST", `/billing/cashier-sessions/${SESSION.id}/close`)[0].body).toEqual({ countedCashPaise: 200000, differenceReason: null, version: 2 });
    expect(await screen.findByRole("button", { name: "Open session" })).toBeTruthy();
  });

  it("counted cash that differs needs a reason", async () => {
    const closed = { ...SESSION, status: "CLOSED", countedCashPaise: 199000, differenceReason: "Change given twice" };
    const { user, api } = open({ [`POST /billing/cashier-sessions/${SESSION.id}/close`]: { body: { session: closed } } });
    const dialog = await openClose(user);
    await user.type(within(dialog).getByLabelText(/^Counted cash/), "1990");
    expect(within(dialog).getByText(`${RUPEE}10.00 less than expected`)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Close session" }));
    expect(await within(dialog).findByText("Say why the counted cash is different")).toBeTruthy();
    expect(api.to("POST", `/billing/cashier-sessions/${SESSION.id}/close`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Why is it different/), "Change given twice");
    await user.click(within(dialog).getByRole("button", { name: "Close session" }));
    await waitFor(() => expect(api.to("POST", `/billing/cashier-sessions/${SESSION.id}/close`)).toHaveLength(1));
    expect(api.to("POST", `/billing/cashier-sessions/${SESSION.id}/close`)[0].body).toEqual({
      countedCashPaise: 199000,
      differenceReason: "Change given twice",
      version: 2,
    });
  });

  it("409 conflict: in words, and the session is read again", async () => {
    const { user, api } = open({ [`POST /billing/cashier-sessions/${SESSION.id}/close`]: json(409, { code: "conflict", title: "Changed" }) });
    const dialog = await openClose(user);
    await user.type(within(dialog).getByLabelText(/^Counted cash/), "2000");
    await user.click(within(dialog).getByRole("button", { name: "Close session" }));
    expect(await within(dialog).findByText(/Your session changed meanwhile/)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", "/billing/cashier-sessions/current").length).toBeGreaterThan(1));
  });
});

describe("CashierPage: a session from an earlier day", () => {
  const OLD = Object.freeze({ ...SESSION, businessDate: YESTERDAY });

  it("says it must be closed first, puts Close session first, and Collect is off", async () => {
    const { user, api } = open({ "GET /billing/cashier-sessions/current": { body: { session: OLD } } });
    const warning = await screen.findByRole("alert");
    expect(within(warning).getByText(`This session is from ${formatDay(YESTERDAY)}`)).toBeTruthy();
    expect(warning.textContent).toContain("A session belongs to one day: no fee can be collected in it today.");
    expect(await screen.findByRole("table", { name: "Fees due" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Collect from Qwertyu Asdfghj" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Collect from Zxcvbn Mnbvc" }).disabled).toBe(true);
    // One Close session, in the warning.
    expect(screen.getAllByRole("button", { name: "Close session" })).toHaveLength(1);
    await user.click(within(warning).getByRole("button", { name: "Close session" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Expected cash in the drawer").textContent).toBe(`${RUPEE}2,000.00`);
    expect(api.to("POST", PAY)).toHaveLength(0);
  });

  it("today is the server's: a session of the server's date takes payments, whatever this computer's date", async () => {
    open({
      "GET /billing/cashier-sessions/current": { body: { session: OLD } },
      "GET /opd/dues": { body: { ...DUES, serviceDate: YESTERDAY } },
    });
    await screen.findByRole("table", { name: "Fees due" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Collect from Qwertyu Asdfghj" }).disabled).toBe(false));
    expect(screen.queryByText(/^This session is from/)).toBeNull();
  });

  it("409 session_stale: nothing taken, in words with the session's date; read again, the page asks to close it", async () => {
    const { user, api } = open({
      "GET /billing/cashier-sessions/current": { body: { session: OLD } },
      // Read just before midnight, then again after it.
      "GET /opd/dues": [{ body: { ...DUES, serviceDate: YESTERDAY } }, { body: DUES }],
      [`POST ${PAY}`]: json(409, { code: "session_stale", title: "Stale", sessionId: OLD.id, businessDate: YESTERDAY }),
    });
    const dialog = await openCollect(user);
    await user.click(within(dialog).getByRole("button", { name: `Collect ${RUPEE}500.00` }));
    expect(
      await within(dialog).findByText(
        `Nothing was taken: your session is from ${formatDay(YESTERDAY)}, and a session belongs to one day. Close it, then open a new session for today and collect.`,
      ),
    ).toBeTruthy();
    await waitFor(() => expect(api.to("GET", "/opd/dues").length).toBeGreaterThan(1));
    expect(api.to("GET", "/billing/cashier-sessions/current").length).toBeGreaterThan(1);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText(`This session is from ${formatDay(YESTERDAY)}`)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Collect from Qwertyu Asdfghj" }).disabled).toBe(true);
  });
});

describe("Cashier access", () => {
  it("without billing.payment.collect: no access and nothing asked; the catalogue reader has no Cashier link", async () => {
    const api = mockApi({ "GET /auth/me": me(["patients.patient.read", "billing.tariff.read"]) });
    renderApp({ path: "/billing/cashier" });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
    expect(api.calls.filter((c) => c.path.startsWith("/billing/cashier") || c.path.startsWith("/opd"))).toEqual([]);
    expect(within(screen.getByRole("navigation", { name: "Main" })).queryByRole("link", { name: "Cashier" })).toBeNull();
  });

  it("a cashier has the Cashier link and home tile", async () => {
    open({}, CASHIER);
    const nav = within(await screen.findByRole("navigation", { name: "Main" }));
    expect(nav.getByRole("link", { name: "Cashier" }).getAttribute("href")).toBe("/billing/cashier");
  });
});
