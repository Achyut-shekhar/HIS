// @vitest-environment jsdom
// Slice 16 money screens: the deposits list (Low filter, search, polling words), Take deposit (body checked against the
// shared schema, one Idempotency-Key per attempt, reference for Card and UPI), the deposit receipt, one admission's
// deposits with Propose refund on a cancelled admission, deposit refunds in Refunds to pay and in the refund Review, and
// the deposit waiver Review. Answers follow the header of shared/src/contracts/billing-deposits.js.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { depositWaiverPayload } from "@his/shared/contracts/inpatient";
import { depositSearchRequest, proposeRefundBody, takeDepositRequest } from "@his/shared/contracts/billing-deposits";
import { formatUhid } from "@his/shared/uhid";
import { RUPEE } from "../../../shared/rupees.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { UHID } from "../../opd/test-fixtures.js";
import { approvalSummary, HASH, uuid } from "../test-fixtures.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ADMISSION = uuid("ad1");
const RECEIPT_ID = uuid("de1");
const PATIENT = { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" };
const CASHIER = ["billing.deposit.collect", "billing.deposit.read", "billing.payment.collect", "billing.refund.read"];
const EXECUTIVE = ["billing.deposit.read", "billing.refund.propose", "billing.refund.read"];

const row = (over = {}) => ({
  admissionId: ADMISSION,
  admissionNo: "IP-2627-000001",
  status: "ALLOTTED",
  patient: PATIENT,
  bedClass: "GENERAL",
  className: "General",
  bed: { code: "MW-01", unitName: "Medical ward" },
  payerKind: "CASH",
  isEmergency: false,
  depositStatus: "SHORT",
  depositsPaise: 100000,
  netChargesPaise: 0,
  balancePaise: 100000,
  lowBalancePaise: 500000,
  isLow: true,
  ...over,
});
const page = (entries) => ({ now: "2026-12-18T05:00:00.000Z", refreshSeconds: 30, entries, nextCursor: null });
const depositReceipt = (over = {}) => ({
  id: RECEIPT_ID,
  number: "RC-2627-000123",
  kind: "DEPOSIT",
  admissionId: ADMISSION,
  admissionNo: "IP-2627-000001",
  patient: PATIENT,
  amountPaise: 500000,
  mode: "CASH",
  reference: null,
  receivedAt: "2026-12-18T05:00:00.000Z",
  receivedBy: { staffId: uuid("a1"), fullName: "Zqcash Ier" },
  sessionId: uuid("5e"),
  refund: null,
  ...over,
});
const balance = (over = {}) => ({ depositsPaise: 500000, depositRefundsPaidPaise: 0, netChargesPaise: 0, balancePaise: 500000, lowBalancePaise: 500000, isLow: false, canRefund: false, ...over });
const depositState = (over = {}) => ({ status: "MET", shortByPaise: 0, minimumPaise: 500000, depositedPaise: 500000, waiver: null, ...over });

describe("Deposits list", () => {
  it("lists live admissions with their status and a Low mark, and sends the search and the Low filter as POST bodies", async () => {
    const api = mockApi({
      "GET /auth/me": me(CASHIER),
      "POST /billing/deposits/search": (call) =>
        json(200, page(call.body.lowOnly ? [row()] : [row(), row({ admissionId: uuid("ad2"), admissionNo: "IP-2627-000002", patient: { ...PATIENT, id: uuid(62), fullName: "Panel Patient" }, depositStatus: "NOT_NEEDED_PANEL", isLow: false, balancePaise: 0, depositsPaise: 0 })])),
    });
    const { user } = renderApp({ path: "/billing/deposits" });
    const table = await screen.findByRole("table", { name: "Deposits" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(table.textContent).toContain("Low");
    expect(table.textContent).toContain("Not needed: panel admission");
    expect(table.textContent).toContain(`under ${RUPEE}5,000.00`);
    expect(depositSearchRequest.parse(api.to("POST", "/billing/deposits/search")[0].body)).toMatchObject({ lowOnly: false });
    await user.click(screen.getByRole("switch", { name: "Low balance only" }));
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Deposits" })).getAllByRole("row")).toHaveLength(2));
    expect(api.to("POST", "/billing/deposits/search").at(-1).body).toMatchObject({ lowOnly: true });
    await user.type(screen.getByLabelText("Find by IP number or UHID"), "IP-2627-000001");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(depositSearchRequest.parse(api.to("POST", "/billing/deposits/search").at(-1).body)).toMatchObject({ text: "IP-2627-000001", lowOnly: true }));
  });

  it("shows a negative balance (charges above deposits) as a signed amount instead of failing the page", async () => {
    mockApi({
      "GET /auth/me": me(CASHIER),
      "POST /billing/deposits/search": { body: page([row({ depositsPaise: 100000, netChargesPaise: 350000, balancePaise: -250000 })]) },
    });
    renderApp({ path: "/billing/deposits" });
    const table = await screen.findByRole("table", { name: "Deposits" });
    expect(table.textContent).toContain(`-${RUPEE}2,500.00`);
    expect(screen.queryByText(/could not be shown/)).toBeNull();
  });

  it("takes a cash deposit in rupees as paise with one Idempotency-Key, then opens the deposit receipt", async () => {
    const receipt = depositReceipt({ amountPaise: 250000 });
    const api = mockApi({
      "GET /auth/me": me(CASHIER),
      "POST /billing/deposits/search": { body: page([row()]) },
      "POST /billing/deposits": { status: 201, body: { receipt, balance: balance() } },
      [`GET /billing/receipts/${RECEIPT_ID}`]: { body: { receipt } },
    });
    const { user } = renderApp({ path: "/billing/deposits" });
    await user.click(await screen.findByRole("button", { name: "Take a deposit for Qwertyu Asdfghj" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Amount/), "2500");
    await user.click(within(dialog).getByRole("button", { name: /Take deposit of/ }));
    await waitFor(() => expect(api.to("POST", "/billing/deposits")).toHaveLength(1));
    const call = api.to("POST", "/billing/deposits")[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(takeDepositRequest.parse(call.body)).toEqual({ admissionId: ADMISSION, amountPaise: 250000, mode: "CASH", reference: null });
    const slip = await screen.findByRole("article", { name: "Receipt slip" });
    expect(slip.textContent).toContain("Deposit receipt");
    expect(slip.textContent).toContain("RC-2627-000123");
    expect(slip.textContent).toContain("IP-2627-000001");
    expect(slip.textContent).toContain(formatUhid(UHID));
    expect(slip.textContent).toContain("Advance deposit against inpatient admission");
    expect(slip.textContent).toContain(`${RUPEE}2,500.00`);
    expect(screen.queryByText("Token slip")).toBeNull();
    expect(screen.getByRole("button", { name: "Print receipt" })).toBeTruthy();
  });

  it("asks for a reference for Card and UPI, and sends none for cash", async () => {
    const api = mockApi({
      "GET /auth/me": me(CASHIER),
      "POST /billing/deposits/search": { body: page([row()]) },
      "POST /billing/deposits": { status: 201, body: { receipt: depositReceipt({ mode: "UPI", reference: "UPI 9911" }), balance: balance() } },
      [`GET /billing/receipts/${RECEIPT_ID}`]: { body: { receipt: depositReceipt({ mode: "UPI", reference: "UPI 9911" }) } },
    });
    const { user } = renderApp({ path: "/billing/deposits" });
    await user.click(await screen.findByRole("button", { name: "Take a deposit for Qwertyu Asdfghj" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByLabelText(/Reference number/)).toBeNull();
    await user.type(within(dialog).getByLabelText(/Amount/), "1000");
    await user.click(within(dialog).getByRole("radio", { name: "UPI" }));
    await user.click(within(dialog).getByRole("button", { name: /Take deposit of/ }));
    expect(await within(dialog).findByText("Enter the reference number")).toBeTruthy();
    expect(api.to("POST", "/billing/deposits")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Reference number/), "UPI 9911");
    await user.click(within(dialog).getByRole("button", { name: /Take deposit of/ }));
    await waitFor(() => expect(api.to("POST", "/billing/deposits")).toHaveLength(1));
    expect(takeDepositRequest.parse(api.to("POST", "/billing/deposits")[0].body)).toMatchObject({ mode: "UPI", reference: "UPI 9911", amountPaise: 100000 });
  });

  it("says why a deposit is refused when the cashier has no open session", async () => {
    mockApi({
      "GET /auth/me": me(CASHIER),
      "POST /billing/deposits/search": { body: page([row()]) },
      "POST /billing/deposits": json(409, { code: "no_open_session", title: "x" }),
    });
    const { user } = renderApp({ path: "/billing/deposits" });
    await user.click(await screen.findByRole("button", { name: "Take a deposit for Qwertyu Asdfghj" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Amount/), "1000");
    await user.click(within(dialog).getByRole("button", { name: /Take deposit of/ }));
    expect(await within(dialog).findByText(/Your cashier session is not open/)).toBeTruthy();
  });

  it("offers no Take deposit to someone who only reads", async () => {
    mockApi({ "GET /auth/me": me(EXECUTIVE), "POST /billing/deposits/search": { body: page([row()]) } });
    renderApp({ path: "/billing/deposits" });
    await screen.findByRole("table", { name: "Deposits" });
    expect(screen.queryByRole("button", { name: /Take a deposit/ })).toBeNull();
  });

  it("is closed to a user without the deposit read grant", async () => {
    mockApi({ "GET /auth/me": me(["billing.payment.collect"]) });
    renderApp({ path: "/billing/deposits" });
    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
  });
});

describe("One admission's deposits", () => {
  const answer = (over = {}) => ({ admissionId: ADMISSION, admissionNo: "IP-2627-000001", status: "CANCELLED", deposit: depositState(), balance: balance({ canRefund: true }), receipts: [depositReceipt()], ...over });

  it("proposes a refund of a deposit receipt of a cancelled admission: the receipt id, a reason, no amount", async () => {
    const api = mockApi({
      "GET /auth/me": me(EXECUTIVE),
      [`GET /billing/admissions/${ADMISSION}/deposits`]: { body: answer() },
      "POST /billing/refunds": { status: 201, body: { refund: { id: uuid("f1"), status: "PENDING", kind: "DEPOSIT" } } },
    });
    const { user } = renderApp({ path: `/billing/deposits/${ADMISSION}` });
    await screen.findByRole("heading", { name: "Deposits of IP-2627-000001" });
    await user.click(screen.getByRole("button", { name: "Propose refund of receipt RC-2627-000123" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("whole deposit");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(api.to("POST", "/billing/refunds")).toHaveLength(0); // a reason is required
    await user.selectOptions(within(dialog).getByLabelText(/Reason/), "OTHER");
    await user.type(within(dialog).getByLabelText(/Note/), "Admission cancelled before the bed was used");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/billing/refunds")).toHaveLength(1));
    const call = api.to("POST", "/billing/refunds")[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    const body = proposeRefundBody.parse(call.body);
    expect(body).toMatchObject({ depositReceiptId: RECEIPT_ID });
    expect(body).not.toHaveProperty("amountPaise");
    expect(body).not.toHaveProperty("chargeId");
  });

  it("offers no refund while the admission is live, or for a receipt that already has a live refund", async () => {
    mockApi({
      "GET /auth/me": me(EXECUTIVE),
      [`GET /billing/admissions/${ADMISSION}/deposits`]: { body: answer({ status: "IN_WARD", balance: balance({ canRefund: false }) }) },
    });
    renderApp({ path: `/billing/deposits/${ADMISSION}` });
    await screen.findByRole("heading", { name: "Deposits of IP-2627-000001" });
    expect(screen.queryByRole("button", { name: /Propose refund/ })).toBeNull();
  });

  it("hides Propose refund once the receipt has a live refund, and shows its status", async () => {
    mockApi({
      "GET /auth/me": me(EXECUTIVE),
      [`GET /billing/admissions/${ADMISSION}/deposits`]: { body: answer({ receipts: [depositReceipt({ refund: { id: uuid("f1"), status: "PENDING", number: null } })] }) },
    });
    renderApp({ path: `/billing/deposits/${ADMISSION}` });
    await screen.findByRole("heading", { name: "Deposits of IP-2627-000001" });
    expect(screen.queryByRole("button", { name: /Propose refund/ })).toBeNull();
    expect(screen.getByText("Awaiting approval")).toBeTruthy();
  });

  it("shows the status, the balance and Low, and Take deposit for the cashier while the admission is live", async () => {
    mockApi({
      "GET /auth/me": me(CASHIER),
      [`GET /billing/admissions/${ADMISSION}/deposits`]: {
        body: answer({ status: "IN_WARD", deposit: depositState({ status: "SHORT", shortByPaise: 150000, depositedPaise: 350000 }), balance: balance({ balancePaise: 80000, isLow: true, canRefund: false }) }),
      },
    });
    renderApp({ path: `/billing/deposits/${ADMISSION}` });
    const status = await screen.findByLabelText("Deposit status");
    expect(status.textContent).toContain(`Short by ${RUPEE}1,500.00`);
    expect(screen.getByLabelText("Balance").textContent).toContain("Low");
    expect(screen.getByRole("button", { name: "Take deposit" })).toBeTruthy();
  });
});

describe("Deposit refunds in the existing refund screens", () => {
  const refund = (over = {}) => ({
    id: uuid("f1"),
    version: 3,
    status: "APPROVED",
    kind: "DEPOSIT",
    patient: PATIENT,
    visit: null,
    charge: null,
    depositReceipt: { id: RECEIPT_ID, number: "RC-2627-000123", admissionNo: "IP-2627-000001" },
    receipt: { id: RECEIPT_ID, receiptNo: "RC-2627-000123" },
    amountPaise: 500000,
    reason: { code: "OTHER", text: null },
    note: "Admission cancelled",
    refundNo: null,
    ...over,
  });

  it("lists a deposit refund in Refunds to pay without a charge, with the IP number", async () => {
    mockApi({
      "GET /auth/me": me([...CASHIER]),
      "GET /billing/cashier-sessions/current": { body: { session: { id: uuid("5e"), counterName: "Counter 1", businessDate: "2026-12-18", openedAt: "2026-12-18T04:00:00.000Z", openingFloatPaise: 0, totals: [], version: 1 } } },
      "GET /opd/dues": { body: { serviceDate: "2026-12-18", dues: [] } },
      "GET /opd/order-dues": { body: { dues: [], nextCursor: null } },
      "GET /pharmacy/medicine-dues": { body: { dues: [] } },
      "GET /billing/refunds/to-pay": { body: { refunds: [refund()], nextCursor: null } },
    });
    renderApp({ path: "/billing/cashier" });
    const table = await screen.findByRole("table", { name: "Refunds to pay" });
    expect(table.textContent).toContain("Advance deposit (RC-2627-000123)");
    expect(table.textContent).toContain("IP-2627-000001");
    expect(table.textContent).toContain(`${RUPEE}5,000.00`);
  });

  it("shows a deposit refund in the refund Review as the whole deposit, with no charge to reverse", async () => {
    const id = uuid("a1");
    mockApi({
      "GET /auth/me": me(["billing.refund.approve"]),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${id}`]: {
        body: { request: { payloadHash: HASH, ...approvalSummary({ id, kind: "billing.refund", title: "Refund", detail: { refund: refund({ status: "PENDING" }), stale: null } }) } },
      },
    });
    renderApp({ path: `/approvals/${id}` });
    await screen.findByRole("heading", { name: "Refund" });
    expect(await screen.findByText("Advance deposit (RC-2627-000123)")).toBeTruthy();
    expect(screen.getByText("IP-2627-000001")).toBeTruthy();
    expect(screen.getByText(/does not cancel or reverse any charge/)).toBeTruthy();
  });
});

describe("Deposit waiver Review", () => {
  it("shows the shortfall to be waived and the reason; the payload parses with the shared schema", async () => {
    const id = uuid("a7");
    const payload = depositWaiverPayload.parse({
      admissionId: ADMISSION,
      admissionNo: "IP-2627-000001",
      patient: PATIENT,
      bedClass: "PRIVATE",
      className: "Private",
      minimumPaise: 2000000,
      depositedPaise: 500000,
      shortByPaise: 1500000,
      reason: "Family arrives tomorrow; patient needs the bed tonight",
    });
    mockApi({
      "GET /auth/me": me(["inpatient.deposit_waiver.approve"]),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${id}`]: { body: { request: { payloadHash: HASH, ...approvalSummary({ id, kind: "inpatient.deposit_waiver", title: "Deposit waiver", detail: payload }) } } },
    });
    renderApp({ path: `/approvals/${id}` });
    await screen.findByRole("heading", { name: "Deposit waiver" });
    expect(await screen.findByText("IP-2627-000001")).toBeTruthy();
    expect(screen.getByText("Private")).toBeTruthy();
    const short = screen.getByText("Short by (the amount to be waived)").parentElement;
    expect(short.textContent).toContain(`${RUPEE}15,000.00`);
    expect(screen.getByText(/Family arrives tomorrow/)).toBeTruthy();
    expect(screen.getByText(/waiver covers only what is still short/)).toBeTruthy();
  });
});

describe("One admission's deposits with no receipts", () => {
  it("names the patient from the answer's own patient", async () => {
    mockApi({
      "GET /auth/me": me(CASHIER),
      [`GET /billing/admissions/${ADMISSION}/deposits`]: { body: { admissionId: ADMISSION, admissionNo: "IP-2627-000001", status: "ALLOTTED", patient: PATIENT, deposit: depositState(), balance: balance(), receipts: [] } },
    });
    renderApp({ path: `/billing/deposits/${ADMISSION}` });
    await screen.findByRole("heading", { name: "Deposits of IP-2627-000001" });
    expect(await screen.findByText("Qwertyu Asdfghj")).toBeTruthy();
    expect(screen.getByText(formatUhid(UHID))).toBeTruthy();
  });
});
