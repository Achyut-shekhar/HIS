// @vitest-environment jsdom
// The inpatient bill (slice 24): the live account by category with signed amounts, the checklist of what blocks the final bill, current versus
// not current, Make final bill again, settlement, refund request, discharge credit, the gate pass, the search and the frozen bill. The API is
// faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/discharge.js (any other call fails the test). Request
// bodies are checked against the shared schemas. No price is ever sent.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  dischargeCreditRequest,
  gatePassRequest,
  ipAccountSearchRequest,
  makeFinalBillAgainRequest,
  refundRequestRequest,
  settlementRequest,
} from "@his/shared/contracts/discharge";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, CASHIER_CODES, DESK, FINAL_ID, GATE_ID, INTERIM_ID, PATIENT, WHO, account, bill, finalHead, gatePass, uuid, withFinal } from "./ip-bill-fixtures.js";
import { formatSignedRupees } from "./signed-money.jsx";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/discharge.js"), "utf8").replace(/[ \t]+/g, " ");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const AT = `/billing/admissions/${ADMISSION_ID}`;
const PAGE = `/billing/inpatient-bills/${ADMISSION_ID}`;
const key = (call) => call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"];

/** Whether the header of the shared contract lists this call (method and path with :id). */
function inHeader(call) {
  const path = call.path.replace(UUID, ":id");
  return HEADER.includes(`// ${call.method} ${path} `) || HEADER.includes(`// ${call.method} ${path}\n`);
}
function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/discharge.js`).toBe(true);
  }
}
async function open({ codes = DESK, data = account(), routes = {} }) {
  const api = mockApi({ "GET /auth/me": me(codes), [`GET ${AT}/bill`]: { body: { account: data } }, ...routes });
  const utils = renderApp({ path: PAGE });
  await screen.findByRole("heading", { name: /Inpatient bill/ });
  await screen.findByLabelText("Charges so far");
  return { api, ...utils };
}
const problem = (status, code, extra = {}) => ({ status, body: { code, title: "x", ...extra } });

describe("signed amounts", () => {
  it("shows a negative amount through the shared rupee helper", () => {
    expect(formatSignedRupees(-45000)).toBe("-₹450.00");
    expect(formatSignedRupees(1234567)).toBe("₹12,345.67");
    expect(() => formatSignedRupees(1.5)).toThrow();
  });
});

describe("the account", () => {
  it("groups the live charges by category, shows credits as negative amounts, and the balance as owed", async () => {
    const { api } = await open({});
    const charges = screen.getByLabelText("Charges so far");
    const bed = charges.querySelector('[data-category="BED"]');
    const medicine = charges.querySelector('[data-category="MEDICINE"]');
    expect(bed.textContent).toContain("Bed days");
    expect(bed.textContent).toContain("General ward bed, one day");
    expect(bed.textContent).toContain("₹1,500.00");
    expect(medicine.textContent).toContain("Medicine return credit");
    expect(medicine.textContent).toContain("-₹50.00");
    const money = screen.getByLabelText("Money");
    expect(money.textContent).toContain("-₹450.00");
    expect(money.textContent).toContain("Amount due");
    expect(screen.queryByText("Charges with no amount yet")).toBeNull();
    noStrangeCalls(api);
  });

  it("warns about charges with no amount yet and links to Charge exceptions", async () => {
    await open({ data: account({ exceptions: { unresolved: 2 } }) });
    expect(screen.getByText(/2 charges of this stay have no amount yet/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Charge exceptions" }).getAttribute("href")).toBe("/billing/charge-exceptions");
  });

  it("is read only after a discharge ended the stay: no make buttons when the server allows none", async () => {
    const none = { ...account().youCan, makeInterim: false, makeFinal: false, makeFinalAgain: false };
    await open({ data: withFinal({ status: "ENDED", youCan: none }) });
    expect(screen.getByText(/The stay has ended/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make interim bill" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Make final bill again" })).toBeNull();
  });

  it("still offers the checklist and Make final bill after a LAMA, absconding or death that has no final bill (slice 25)", async () => {
    await open({ data: account({ status: "ENDED" }) });
    expect(screen.queryByText(/The stay has ended, so no new bill is made/)).toBeNull();
    expect(screen.getByText("Before the final bill")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Make final bill" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Make interim bill" })).toBeTruthy();
  });

  it("says plainly when there is no admission at the address", async () => {
    mockApi({ "GET /auth/me": me(DESK), [`GET ${AT}/bill`]: problem(404, "not_found") });
    renderApp({ path: PAGE });
    expect(await screen.findByText("There is no admission at this address.")).toBeTruthy();
  });
});

describe("interim and final bills", () => {
  it("makes an interim bill with an Idempotency-Key and an empty body, and links to open it", async () => {
    const { api, user } = await open({
      routes: { [`POST ${AT}/bill/interim`]: { status: 201, body: { bill: bill({ id: INTERIM_ID, kind: "INTERIM", number: "IB-2627-000002" }) } } },
    });
    await user.click(screen.getByRole("button", { name: "Make interim bill" }));
    await waitFor(() => expect(api.to("POST", `${AT}/bill/interim`)).toHaveLength(1));
    const [call] = api.to("POST", `${AT}/bill/interim`);
    expect(call.body).toEqual({});
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/Interim bill IB-2627-000002 was made/)).toBeTruthy();
    noStrangeCalls(api);
  });

  it("shows what blocks the final bill as a checklist, and the refusal's reasons all at once", async () => {
    const reasons = [
      { code: "NO_LIVE_ADVICE", text: "Discharge is not advised" },
      { code: "PENDING_LAB", text: "1 lab test is still pending", count: 1 },
    ];
    const { api, user } = await open({
      data: account({ readiness: { finalBill: { ready: false, reasons: [reasons[0]] }, gatePass: { ready: true, reasons: [] } } }),
      routes: { [`POST ${AT}/bill/final`]: problem(409, "final_bill_blocked", { reasons }) },
    });
    const list = screen.getByLabelText("Before the final bill");
    expect(list.textContent).toContain("Discharge is not advised");
    await user.click(screen.getByRole("button", { name: "Make final bill" }));
    expect(await screen.findByText("The final bill cannot be made yet:")).toBeTruthy();
    expect(screen.getAllByText("1 lab test is still pending").length).toBeGreaterThan(0);
    expect(key(api.to("POST", `${AT}/bill/final`)[0])).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("hides Make interim bill and Make final bill without the permission flags", async () => {
    await open({ codes: ["billing.ip_bill.read"], data: account({ youCan: { ...account().youCan, makeInterim: false, makeFinal: false, makeFinalAgain: false, requestRefund: false, proposeCredit: false } }) });
    expect(screen.queryByRole("button", { name: "Make interim bill" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Make final bill" })).toBeNull();
  });

  it("marks a current final bill, and a not-current one with the reason and Make final bill again", async () => {
    await open({ data: withFinal() });
    const box = screen.getByLabelText("Final bill");
    expect(box.textContent).toContain("FB-2627-000007");
    expect(within(box).getByText("Current")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make final bill again" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Make final bill" })).toBeNull();
  });

  it("makes the final bill again when it is not current, with a reason of at least 10 characters", async () => {
    const routes = { [`POST ${AT}/bill/final/again`]: { status: 201, body: { bill: bill({ number: "FB-2627-000008" }) } } };
    const { api, user } = await open({ data: withFinal({ finalBill: finalHead({ current: false }), finalBillCurrent: false }), routes });
    expect(screen.getByText("Charges were posted after this final bill: make it again")).toBeTruthy();
    expect(within(screen.getByLabelText("Final bill")).getByText("Not current")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Collect settlement" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Make final bill again" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is the final bill made again/), "late dose");
    await user.click(within(dialog).getByRole("button", { name: "Make final bill again" }));
    expect(await within(dialog).findByText(/at least 10 characters/)).toBeTruthy();
    expect(api.to("POST", `${AT}/bill/final/again`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why is the final bill made again/), " was charged after the bill");
    await user.click(within(dialog).getByRole("button", { name: "Make final bill again" }));
    await waitFor(() => expect(api.to("POST", `${AT}/bill/final/again`)).toHaveLength(1));
    const [call] = api.to("POST", `${AT}/bill/final/again`);
    expect(() => makeFinalBillAgainRequest.parse(call.body)).not.toThrow();
    expect(call.body.billId).toBe(FINAL_ID);
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    noStrangeCalls(api);
  });
});

describe("settlement, refund and discharge credit", () => {
  const cashierAccount = (over = {}) => withFinal({ youCan: { ...account().youCan, makeInterim: false, makeFinal: false, makeFinalAgain: false, collectSettlement: true, requestRefund: false, proposeCredit: false }, ...over });

  it("collects the settlement for the amount due, refuses more than due, and needs a reference for a card", async () => {
    const routes = { [`POST ${AT}/settlement`]: { status: 201, body: { receipt: { id: uuid("r2"), receiptNo: "RC-2627-000011", kind: "SETTLEMENT" }, account: cashierAccount() } } };
    const { api, user } = await open({ codes: CASHIER_CODES, data: cashierAccount(), routes });
    expect(screen.getByText(/The patient owes/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Collect settlement" }));
    const dialog = await screen.findByRole("dialog");
    const amount = within(dialog).getByLabelText(/Amount \(rupees\)/);
    expect(amount.value).toBe("450.00");
    await user.clear(amount);
    await user.type(amount, "500");
    await user.click(within(dialog).getByRole("button", { name: /Collect/ }));
    expect(await within(dialog).findByText("The amount is more than the amount due")).toBeTruthy();
    await user.clear(amount);
    await user.type(amount, "450");
    await user.click(within(dialog).getByLabelText("Card"));
    await user.click(within(dialog).getByRole("button", { name: /Collect/ }));
    expect(await within(dialog).findByText("Enter the reference number")).toBeTruthy();
    expect(api.to("POST", `${AT}/settlement`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Reference number/), "TXN-0042");
    await user.click(within(dialog).getByRole("button", { name: /Collect/ }));
    await waitFor(() => expect(api.to("POST", `${AT}/settlement`)).toHaveLength(1));
    const [call] = api.to("POST", `${AT}/settlement`);
    expect(() => settlementRequest.parse(call.body)).not.toThrow();
    expect(call.body).toEqual({ finalBillId: FINAL_ID, amountPaise: 45000, mode: "CARD", reference: "TXN-0042" });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/Settlement receipt RC-2627-000011 was taken/)).toBeTruthy();
    noStrangeCalls(api);
  });

  it("says in words when the server refuses the settlement", async () => {
    const routes = { [`POST ${AT}/settlement`]: problem(409, "settlement_exceeds_due", { duePaise: 20000 }) };
    const { user } = await open({ codes: CASHIER_CODES, data: cashierAccount(), routes });
    await user.click(screen.getByRole("button", { name: "Collect settlement" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /Collect/ }));
    expect(await within(dialog).findByText("The amount is more than the amount due (₹200.00).")).toBeTruthy();
  });

  it("hides Collect settlement from a user without a cashier session", async () => {
    await open({ data: withFinal() });
    expect(screen.queryByRole("button", { name: "Collect settlement" })).toBeNull();
    expect(screen.getByText("Settlement is collected by the cashier in their own open session.")).toBeTruthy();
  });

  it("requests the refund of the deposit left over without typing an amount", async () => {
    const data = withFinal({ money: { ...account().money, balancePaise: 20000, duePaise: 0, creditPaise: 20000 } });
    const routes = { [`POST ${AT}/bill/refund-request`]: { status: 201, body: { refunds: [], approvalRequests: [] } } };
    const { api, user } = await open({ data, routes });
    expect(screen.queryByRole("button", { name: "Propose discharge credit" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Request refund" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/Amount/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `${AT}/bill/refund-request`)).toHaveLength(1));
    const [call] = api.to("POST", `${AT}/bill/refund-request`);
    expect(() => refundRequestRequest.parse(call.body)).not.toThrow();
    expect(call.body).toEqual({ finalBillId: FINAL_ID, note: null });
    expect(await screen.findByText("The refund was sent to the billing head for approval.")).toBeTruthy();
  });

  it("says a Payer will pay note has a minimum when written", async () => {
    const { user } = await open({ data: withFinal() });
    await user.click(screen.getByRole("button", { name: "Propose discharge credit" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByLabelText(/Payer will pay/));
    expect(within(dialog).getByText("If you write one, at least 20 characters")).toBeTruthy();
  });

  it("proposes a discharge credit: Dues accepted needs a note of at least 20 characters", async () => {
    const routes = { [`POST ${AT}/bill/discharge-credit`]: { status: 201, body: { credit: {}, approvalRequest: {} } } };
    const { api, user } = await open({ data: withFinal(), routes });
    await user.click(screen.getByRole("button", { name: "Propose discharge credit" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Note/), "too short");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/at least 20 characters/)).toBeTruthy();
    expect(api.to("POST", `${AT}/bill/discharge-credit`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Note/), " and the family cannot pay today");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `${AT}/bill/discharge-credit`)).toHaveLength(1));
    const [call] = api.to("POST", `${AT}/bill/discharge-credit`);
    expect(() => dischargeCreditRequest.parse(call.body)).not.toThrow();
    expect(call.body.reason).toBe("DUES_ACCEPTED");
    expect(call.body.payerReference).toBeNull();
    expect(Object.keys(call.body).sort()).toEqual(["finalBillId", "note", "payerReference", "reason"]);
  });

  it("asks for the payer's reference for a panel patient, and shows a proposed credit instead of offering another", async () => {
    const panel = { kind: "PANEL", priceList: { id: uuid("p2"), name: "Zq TPA" } };
    const { user } = await open({ data: withFinal({ payer: panel }) });
    await user.click(screen.getByRole("button", { name: "Propose discharge credit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/Payer's approval reference/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("Enter the payer's approval reference")).toBeTruthy();
  });

  it("shows the state of a proposed credit and no second proposal", async () => {
    const credit = { approvalRequestId: uuid("ac"), status: "PENDING", amountPaise: 45000, reason: "DUES_ACCEPTED", payerReference: null, note: "x".repeat(25), proposedBy: WHO, decidedBy: null };
    await open({ data: withFinal({ dischargeCredit: credit }) });
    expect(screen.getByLabelText("Discharge credit").textContent).toContain("Dues accepted");
    expect(screen.getByLabelText("Discharge credit").textContent).toContain("Waiting for approval");
    expect(screen.queryByRole("button", { name: "Propose discharge credit" })).toBeNull();
  });
});

describe("the gate pass", () => {
  const cashier = (over = {}) => withFinal({ youCan: { ...account().youCan, makeInterim: false, makeFinal: false, makeFinalAgain: false, issueGatePass: true, requestRefund: false, proposeCredit: false }, ...over });

  it("lists what is missing before the gate pass and keeps Issue gate pass disabled", async () => {
    await open({ codes: CASHIER_CODES, data: cashier() });
    expect(screen.getByLabelText("Before the gate pass").textContent).toContain("The amount due is not settled");
    expect(screen.getByRole("button", { name: "Issue gate pass" }).disabled).toBe(true);
  });

  it("issues the gate pass bound to the current final bill, with an Idempotency-Key", async () => {
    const data = cashier({ readiness: { finalBill: { ready: true, reasons: [] }, gatePass: { ready: true, reasons: [] } } });
    const routes = { [`POST /inpatient/admissions/${ADMISSION_ID}/gate-pass`]: { status: 201, body: { gatePass: gatePass() } } };
    const { api, user } = await open({ codes: CASHIER_CODES, data, routes });
    await user.click(screen.getByRole("button", { name: "Issue gate pass" }));
    const path = `/inpatient/admissions/${ADMISSION_ID}/gate-pass`;
    await waitFor(() => expect(api.to("POST", path)).toHaveLength(1));
    const [call] = api.to("POST", path);
    expect(() => gatePassRequest.parse(call.body)).not.toThrow();
    expect(call.body).toEqual({ finalBillId: FINAL_ID });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/Gate pass GP-2627-000003 was issued/)).toBeTruthy();
    noStrangeCalls(api);
  });

  it("shows the refusal reasons when the server refuses the gate pass", async () => {
    const data = cashier({ readiness: { finalBill: { ready: true, reasons: [] }, gatePass: { ready: true, reasons: [] } } });
    const path = `/inpatient/admissions/${ADMISSION_ID}/gate-pass`;
    const reasons = [{ code: "NOT_SETTLED", text: "The amount due is not settled" }];
    const { user } = await open({ codes: CASHIER_CODES, data, routes: { [`POST ${path}`]: problem(409, "gate_pass_blocked", { reasons }) } });
    await user.click(screen.getByRole("button", { name: "Issue gate pass" }));
    expect(await screen.findByText("The gate pass cannot be issued yet:")).toBeTruthy();
    expect(screen.getByText("The amount due is not settled")).toBeTruthy();
  });

  it("shows the issued gate pass, prints it from the server's print data, and says a void pass needs a new bill", async () => {
    const printPath = `/inpatient/gate-passes/${GATE_ID}/print`;
    const routes = { [`GET ${printPath}`]: { body: { gatePass: gatePass(), printedAt: "2026-12-20T06:05:00.000Z", printedBy: WHO, layout: "A4_HALF" } } };
    window.print = () => {};
    const { api, user } = await open({ codes: CASHIER_CODES, data: cashier({ gatePass: gatePass() }), routes });
    const box = screen.getByLabelText("Gate pass");
    expect(box.textContent).toContain("GP-2627-000003");
    expect(box.textContent).toContain("Cleared to leave");
    expect(screen.queryByRole("button", { name: "Issue gate pass" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Print gate pass" }));
    await waitFor(() => expect(api.to("GET", printPath)).toHaveLength(1));
    noStrangeCalls(api);
  });

  it("lets the cashier issue a new gate pass after the old one went void (D8)", async () => {
    await open({ codes: CASHIER_CODES, data: cashier({ gatePass: gatePass({ status: "VOID" }) }) });
    expect(screen.getByRole("button", { name: "Issue gate pass" })).toBeTruthy();
  });

  it("marks a void pass and offers no print", async () => {
    await open({ codes: CASHIER_CODES, data: cashier({ gatePass: gatePass({ status: "VOID" }) }) });
    expect(screen.getByText(/The final bill is no longer current: make the final bill again, then issue a new gate pass/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Print gate pass" })).toBeNull();
  });
});

describe("the search and the frozen bill", () => {
  const SEARCH = "/billing/ip-accounts/search";
  const entry = { admissionId: ADMISSION_ID, ipNo: "IP-2627-000001", status: "IN_WARD", patient: { id: PATIENT.id, uhid: PATIENT.uhid, fullName: PATIENT.fullName }, ward: { id: uuid("w1"), name: "Medical ward" }, bed: { id: uuid("b1"), code: "MW-01" }, department: { id: uuid("d1"), name: "Medicine" }, payerKind: "CASH", balancePaise: -45000, finalBill: { id: FINAL_ID, number: "FB-2627-000007", current: false } };

  it("finds an account with a POST (the text is in the body, never in an address) and shows the signed balance and the not-current bill", async () => {
    const api = mockApi({ "GET /auth/me": me(DESK), [`POST ${SEARCH}`]: { body: { entries: [entry], nextCursor: null } } });
    const { user } = renderApp({ path: "/billing/inpatient-bills" });
    expect(await screen.findByRole("link", { name: `Open the bill of ${PATIENT.fullName}` })).toBeTruthy();
    const row = screen.getByRole("table", { name: "Inpatient bills" });
    expect(row.textContent).toContain("-₹450.00");
    expect(row.textContent).toContain("Final bill not current");
    await user.type(screen.getByLabelText("Find by IP number or UHID"), "IP-2627-000001");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(api.to("POST", SEARCH).some((c) => c.body.text === "IP-2627-000001")).toBe(true));
    for (const c of api.calls) expect(c.path).not.toContain("IP-2627");
    for (const c of api.to("POST", SEARCH)) expect(() => ipAccountSearchRequest.parse(c.body)).not.toThrow();
    noStrangeCalls(api);
  });

  it("opens a frozen bill with Print, and prints from the server's print data", async () => {
    const path = `/billing/ip-bills/${FINAL_ID}`;
    window.print = () => {};
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${path}`]: { body: { bill: bill() } },
      [`GET ${path}/print`]: { body: { bill: bill(), printedAt: "2026-12-20T06:10:00.000Z", printedBy: WHO } },
    });
    const { user } = renderApp({ path: `${PAGE}/bills/${FINAL_ID}` });
    expect(await screen.findByRole("heading", { name: /Final bill FB-2627-000007/ })).toBeTruthy();
    expect(screen.getByRole("table", { name: "Bill lines" }).textContent).toContain("₹1,500.00");
    await user.click(screen.getByRole("button", { name: "Print" }));
    await waitFor(() => expect(api.to("GET", `${path}/print`)).toHaveLength(1));
    noStrangeCalls(api);
  });

  it("prints a bill when the print answer has only { bill }", async () => {
    const path = `/billing/ip-bills/${FINAL_ID}`;
    window.print = () => {};
    const api = mockApi({ "GET /auth/me": me(DESK), [`GET ${path}`]: { body: { bill: bill() } }, [`GET ${path}/print`]: { body: { bill: bill() } } });
    const { user } = renderApp({ path: `${PAGE}/bills/${FINAL_ID}` });
    await screen.findByRole("heading", { name: /Final bill FB-2627-000007/ });
    await user.click(screen.getByRole("button", { name: "Print" }));
    await waitFor(() => expect(api.to("GET", `${path}/print`)).toHaveLength(1));
    expect(screen.getByRole("heading", { name: /Final bill FB-2627-000007/ })).toBeTruthy();
  });

  it("is reached from the Deposits page for those who may read the bill", async () => {
    mockApi({
      "GET /auth/me": me(["billing.deposit.read", "billing.ip_bill.read"]),
      "POST /billing/deposits/search": {
        body: {
          now: "2026-12-20T05:00:00.000Z",
          refreshSeconds: 30,
          nextCursor: null,
          entries: [{ admissionId: ADMISSION_ID, admissionNo: "IP-2627-000001", status: "IN_WARD", patient: { id: PATIENT.id, uhid: PATIENT.uhid, fullName: PATIENT.fullName }, bed: null, className: "General", depositStatus: "MET", depositsPaise: 100000, netChargesPaise: 0, balancePaise: 100000, isLow: false, lowBalancePaise: 50000 }],
        },
      },
    });
    renderApp({ path: "/billing/deposits" });
    const link = await screen.findByRole("link", { name: `Open the inpatient bill of ${PATIENT.fullName}` });
    expect(link.getAttribute("href")).toBe(PAGE);
  });
});
