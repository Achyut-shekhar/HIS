// @vitest-environment jsdom
// The inpatient concession (slice 28, E3) on the inpatient bill: the Concession card (what the patient owes, who pays what, the concessions and their status),
// Propose concession (the amount in rupees or a percent of the patient's part, the reason and note; the body is the shared request; one key), Withdraw, the
// refusals in words, the Concession line on the bill, and the E8 leftovers on the same page (a pending payer change, the payer dialog hiding the current payer).
// The API is faked at fetch(): the concession and settings routes only answer the header of shared/src/contracts/billing-controls.js (any other call fails the test).
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { billAccountControls, billHeadControls, proposeConcessionRequest } from "@his/shared/contracts/billing-controls";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { CASH, CORP, TPA } from "../test-fixtures.js";
import { ADMISSION_ID, concession, concessionsBody, position, uuid, WHO } from "../limits/limits-fixtures.js";
import { noStrangeCalls } from "../limits/header-paths.js";
import { account, DESK, line, withFinal } from "./ip-bill-fixtures.js";

const AT = `/billing/admissions/${ADMISSION_ID}`;
const PAGE = `/billing/inpatient-bills/${ADMISSION_ID}`;
const EXEC = [...DESK, "billing.concession.read", "billing.concession.propose", "billing.payer.change.propose"];
const key = (call) => call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"];

/** A BillAccount with the controls of slice 28 (checked with the shared schema). */
function controls(over = {}) {
  const extra = { concessions: [], concessionsApprovedPaise: 0, pendingPayerChange: null, payer: { priceListId: CASH.id, payerType: "CASH" }, ...over };
  billAccountControls.parse(extra);
  return { ...extra, payer: { kind: "CASH", priceList: { id: CASH.id, name: "Cash" }, ...extra.payer } };
}

async function open({ codes = EXEC, data = account(controls()), concessions = concessionsBody(), routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), [`GET ${AT}/bill`]: { body: { account: data } }, [`GET ${AT}/concessions`]: { body: concessions }, ...routes });
  const utils = renderApp({ path: PAGE });
  await screen.findByRole("heading", { name: /Inpatient bill/ });
  await screen.findByLabelText("Charges so far");
  return { api, ...utils };
}
const problem = (status, code, extra = {}) => ({ status, body: { code, title: "x", ...extra } });

describe("the Concession card", () => {
  it("shows what the patient owes now and the most a concession can be", async () => {
    const { api } = await open();
    const card = await screen.findByLabelText("Concession");
    await within(card).findByText("Most a concession can be");
    expect(card.textContent).toContain("₹5,000.00");
    expect(card.textContent).toContain("No concession was proposed for this admission.");
    expect(within(card).queryByText("Payer pays")).toBeNull();
    noStrangeCalls(api, expect, ["GET /billing/admissions/:id/bill"]);
  });

  it("is not shown (and not read) without billing.concession.read", async () => {
    const { api } = await open({ codes: DESK });
    expect(screen.queryByLabelText("Concession")).toBeNull();
    expect(api.to("GET", `${AT}/concessions`)).toHaveLength(0);
  });

  it("an insured stay shows the payer's part; with no final approval it says so and offers no Propose", async () => {
    const insured = concessionsBody({ position: position({ insured: true, duePaise: 500000, payerPaysPaise: 300000, patientPaysPaise: 200000, maxConcessionPaise: 200000 }) });
    const { unmount } = await open({ concessions: insured });
    const card = await screen.findByLabelText("Concession");
    await within(card).findByText("Payer pays");
    expect(card.textContent).toContain("₹3,000.00");
    expect(card.textContent).toContain("₹2,000.00");
    unmount();
    const unknown = concessionsBody({ position: position({ known: false, insured: true, duePaise: null, payerPaysPaise: null, patientPaysPaise: null, maxConcessionPaise: 0, refusal: "NO_FINAL_APPROVAL" }) });
    await open({ concessions: unknown });
    const again = await screen.findByLabelText("Concession");
    await within(again).findByText(/no final approval yet/);
    expect(within(again).getByRole("button", { name: "Propose concession" }).hasAttribute("disabled")).toBe(true);
  });

  it("says why no concession can be proposed now and disables the button", async () => {
    await open({ concessions: concessionsBody({ position: position({ refusal: "CREDIT_OR_SETTLEMENT_WAITING" }) }) });
    const card = await screen.findByLabelText("Concession");
    await within(card).findByText(/No concession can be proposed now: a discharge credit or a settlement is waiting/);
    expect(within(card).getByRole("button", { name: "Propose concession" }).hasAttribute("disabled")).toBe(true);
  });

  it("hides Propose concession when the server says the user may not propose", async () => {
    await open({ concessions: concessionsBody({ youCan: { propose: false, withdrawIds: [] } }) });
    const card = await screen.findByLabelText("Concession");
    await within(card).findByText("Most a concession can be");
    expect(within(card).queryByRole("button", { name: "Propose concession" })).toBeNull();
  });

  it("as the real server answers (youCan.propose false while one waits or the position refuses), the executive sees a disabled button and the reason (BL-A4)", async () => {
    const waiting = concession({ id: uuid("0c3") });
    const { unmount } = await open({ concessions: concessionsBody({ concessions: [waiting], youCan: { propose: false, withdrawIds: [] } }) });
    const card = await screen.findByLabelText("Concession");
    await within(card).findByText(/No concession can be proposed now: a concession is already waiting for approval/);
    expect(within(card).getByRole("button", { name: "Propose concession" }).hasAttribute("disabled")).toBe(true);
    unmount();
    await open({ concessions: concessionsBody({ position: position({ refusal: "CREDIT_OR_SETTLEMENT_WAITING" }), youCan: { propose: false, withdrawIds: [] } }) });
    const again = await screen.findByLabelText("Concession");
    await within(again).findByText(/a discharge credit or a settlement is waiting/);
    expect(within(again).getByRole("button", { name: "Propose concession" }).hasAttribute("disabled")).toBe(true);
  });

  it("lists every status in words, with the above-limit line for a waiting one, and Withdraw only where the server allows", async () => {
    const waiting = concession({ id: uuid("0c1"), blockedBy: "above_your_limit" });
    const approved = concession({ id: uuid("0c2"), status: "APPROVED", amountPaise: 50000, decidedBy: WHO, decidedAt: "2026-12-20T06:00:00.000Z" });
    await open({ concessions: concessionsBody({ concessions: [waiting, approved], youCan: { propose: false, withdrawIds: [waiting.id] } }) });
    const table = await screen.findByRole("table", { name: "Concessions" });
    expect(table.querySelector(`[data-concession="${waiting.id}"]`).textContent).toContain("Waiting for approval");
    expect(table.querySelector(`[data-concession="${waiting.id}"]`).textContent).toContain("Above the billing head's limit: the medical superintendent decides");
    expect(table.querySelector(`[data-concession="${approved.id}"]`).textContent).toContain("Approved");
    expect(within(table).getAllByRole("button", { name: "Withdraw the concession" })).toHaveLength(1);
  });

  it("withdraws a waiting concession with its version", async () => {
    const waiting = concession({ version: 4 });
    const routes = { [`POST /billing/concessions/${waiting.id}/withdraw`]: { body: { concession: { ...waiting, status: "WITHDRAWN" } } } };
    const { api, user } = await open({ concessions: concessionsBody({ concessions: [waiting], youCan: { propose: false, withdrawIds: [waiting.id] } }), routes });
    await user.click(await screen.findByRole("button", { name: "Withdraw the concession" }));
    await waitFor(() => expect(api.to("POST", `/billing/concessions/${waiting.id}/withdraw`)).toHaveLength(1));
    expect(api.to("POST", `/billing/concessions/${waiting.id}/withdraw`)[0].body).toEqual({ version: 4 });
    noStrangeCalls(api, expect, ["GET /billing/admissions/:id/bill"]);
  });
});

describe("Propose concession", () => {
  const POST = `POST ${AT}/concessions`;
  const sent = { status: 201, body: { concession: concession(), approvalRequest: { id: uuid("a1") } } };
  async function openDialog(routes = {}, body = concessionsBody()) {
    const utils = await open({ routes, concessions: body });
    await utils.user.click(await screen.findByRole("button", { name: "Propose concession" }));
    return { ...utils, dialog: await screen.findByRole("dialog") };
  }

  it("sends the shared request with the amount in paise, the reason and one Idempotency-Key", async () => {
    const { api, dialog, user } = await openDialog({ [POST]: sent });
    await user.type(within(dialog).getByLabelText(/Concession \(rupees\)/), "1250.50");
    await user.selectOptions(within(dialog).getByLabelText(/Reason/), "FINANCIAL_HARDSHIP");
    expect(within(dialog).getByText(/so the patient would owe/).textContent).toContain("₹3,749.50");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `${AT}/concessions`)).toHaveLength(1));
    const [call] = api.to("POST", `${AT}/concessions`);
    expect(proposeConcessionRequest.parse(call.body)).toEqual({ amountPaise: 125050, reasonCode: "FINANCIAL_HARDSHIP", note: null });
    expect(JSON.stringify(call.body)).not.toMatch(/price|limit|status/i);
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/sent for approval/)).toBeTruthy();
    noStrangeCalls(api, expect, ["GET /billing/admissions/:id/bill"]);
  });

  it("turns a percent of the patient's part into whole paise", async () => {
    const { api, dialog, user } = await openDialog({ [POST]: sent });
    await user.click(within(dialog).getByText("Percent of the patient's part"));
    await user.type(within(dialog).getByLabelText(/Concession \(percent\)/), "10");
    await user.selectOptions(within(dialog).getByLabelText(/Reason/), "STAFF");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `${AT}/concessions`)).toHaveLength(1));
    expect(api.to("POST", `${AT}/concessions`)[0].body.amountPaise).toBe(50000);
  });

  it("refuses an amount above the patient's part, a missing reason and Other without a note, before calling the server", async () => {
    const { api, dialog, user } = await openDialog({ [POST]: sent });
    await user.type(within(dialog).getByLabelText(/Concession \(rupees\)/), "5000.01");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("The concession cannot be more than the patient's part (₹5,000.00)")).toBeTruthy();
    expect(within(dialog).getAllByText("Choose a reason").length).toBeGreaterThan(1); // the placeholder and the error
    await user.clear(within(dialog).getByLabelText(/Concession \(rupees\)/));
    await user.type(within(dialog).getByLabelText(/Concession \(rupees\)/), "100");
    await user.selectOptions(within(dialog).getByLabelText(/Reason/), "OTHER");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("Write a note for this reason")).toBeTruthy();
    expect(api.to("POST", `${AT}/concessions`)).toHaveLength(0);
  });

  it("an insured stay shows the payer's part in the dialog", async () => {
    const insured = concessionsBody({ position: position({ insured: true, payerPaysPaise: 300000, patientPaysPaise: 200000, maxConcessionPaise: 200000 }) });
    const { dialog } = await openDialog({}, insured);
    expect(dialog.textContent).toContain("the payer pays ₹3,000.00 and the patient pays ₹2,000.00");
    expect(dialog.textContent).toContain("The most a concession can be: ₹2,000.00");
  });

  it.each([
    [problem(409, "concession_not_allowed", { reason: "MORE_THAN_OWED", maxPaise: 400000 }), "The concession is more than the patient owes now. The most is ₹4,000.00."],
    [problem(409, "concession_not_allowed", { reason: "CREDIT_OR_SETTLEMENT_WAITING", maxPaise: null }), "A discharge credit or a settlement is waiting: finish or withdraw it first."],
    [problem(409, "concession_pending", { approvalRequestId: uuid("a1") }), "A concession for this admission is already waiting for approval. Wait for the decision, or withdraw it first."],
  ])("says the server's refusal in words", async (refusal, words) => {
    const { dialog, user } = await openDialog({ [POST]: refusal });
    await user.type(within(dialog).getByLabelText(/Concession \(rupees\)/), "100");
    await user.selectOptions(within(dialog).getByLabelText(/Reason/), "STAFF");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(words)).toBeTruthy();
  });
});

describe("the Concession line on the bill", () => {
  const concessionLine = line({ id: uuid("l9"), chargeId: null, category: "OTHER", kind: "CONCESSION", description: "Concession: Financial hardship", quantity: 1, unitPricePaise: null, amountPaise: -50000 });
  it("is its own group, negative, with the reason, and the totals name the concession", async () => {
    const data = account({
      ...controls({ concessionsApprovedPaise: 50000 }),
      lines: [line(), concessionLine],
      categories: [{ category: "BED", totalPaise: 150000 }],
      totals: { chargesPaise: 150000, reversalsPaise: 0, creditsPaise: 0, discountsPaise: 50000, netChargesPaise: 100000 },
    });
    await open({ codes: DESK, data });
    const charges = screen.getByLabelText("Charges so far");
    const group = charges.querySelector('[data-category="CONCESSION"]');
    expect(group.textContent).toContain("Concession");
    expect(group.textContent).toContain("Concession: Financial hardship");
    expect(group.textContent).toContain("-₹500.00");
    expect(charges.querySelector('[data-category="OTHER"]')).toBeNull();
    expect(charges.textContent).toContain("Concession (part of the discounts)");
  });
});

describe("the Concession line against a server that counts it in OTHER (BL-A5)", () => {
  const concessionLine = line({ id: uuid("l8"), chargeId: null, category: "OTHER", kind: "CONCESSION", description: "Concession: Staff", quantity: 1, unitPricePaise: null, amountPaise: -50000 });
  it("draws no OTHER group when it holds only the concession, and keeps the OTHER subtotal to its own lines otherwise", async () => {
    const only = account({ ...controls({ concessionsApprovedPaise: 50000 }), lines: [line(), concessionLine], categories: [{ category: "BED", totalPaise: 150000 }, { category: "OTHER", totalPaise: -50000 }] });
    const { unmount } = await open({ codes: DESK, data: only });
    const charges = screen.getByLabelText("Charges so far");
    expect(charges.querySelector('[data-category="OTHER"]')).toBeNull();
    expect(charges.querySelector('[data-category="CONCESSION"]')).not.toBeNull();
    unmount();
    const other = line({ id: uuid("l7"), category: "OTHER", description: "Zq other charge", amountPaise: 20000 });
    await open({ codes: DESK, data: account({ ...controls({ concessionsApprovedPaise: 50000 }), lines: [other, concessionLine], categories: [{ category: "OTHER", totalPaise: -30000 }] }) });
    const group = screen.getByLabelText("Charges so far").querySelector('[data-category="OTHER"]');
    expect(group.textContent).toContain("Zq other charge");
    expect(group.textContent).toContain("₹200.00");
    expect(group.textContent).not.toContain("-₹300.00");
  });
});

describe("the interim bill of the system and the shared bill head shape", () => {
  it("the bill head's system fields are as the shared schema says", () => {
    expect(() => billHeadControls.parse({ madeBySystem: true, systemDayNumber: 7 })).not.toThrow();
  });
  it("an interim bill the system made says on which day of the stay", async () => {
    const interim = { id: uuid("ib"), kind: "INTERIM", number: "IB-2627-000004", madeAt: "2026-12-20T00:30:00.000Z", madeBy: WHO, madeBySystem: true, madeOnDay: 7 };
    await open({ data: account({ ...controls(), interimBills: [interim] }) });
    expect(await screen.findByText(/Made by the system on day 7 of the stay/)).toBeTruthy();
  });
});

describe("a pending payer change", () => {
  const pending = { approvalRequestId: uuid("a5"), toPriceList: { id: CORP.id, name: "Zqcorp panel" }, toPayerType: "CORPORATE", proposedBy: WHO, proposedAt: "2026-12-20T05:00:00.000Z" };
  it("says the change waits for the billing head, links the request and offers no second Change payer", async () => {
    await open({ data: account(controls({ pendingPayerChange: pending })) });
    const alert = await screen.findByText(/Payer change to Zqcorp panel waits for the billing head/);
    expect(alert.textContent).toContain("Zqhead Billing");
    expect(within(alert.closest('[role="status"]')).getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${uuid("a5")}`);
    expect(screen.queryByRole("button", { name: "Change payer" })).toBeNull();
  });
});

describe("the payer dialog hides the current payer", () => {
  const payers = { body: { payers: [CASH, CORP, TPA].map((p) => ({ id: p.id, code: p.code, name: p.name, payerType: p.payerType })) } };
  const optionsOf = (dialog) => dialog.getByLabelText(/New payer/).querySelectorAll("option");
  async function openPayerDialog(data) {
    const utils = await open({ data, routes: { "GET /billing/payers": payers } });
    await utils.user.click(await screen.findByRole("button", { name: "Change payer" }));
    return within(await screen.findByRole("dialog"));
  }

  it("a cash admission is not offered Cash", async () => {
    const dialog = await openPayerDialog(account({ status: "STARTED", ...controls() }));
    await waitFor(() => expect([...optionsOf(dialog)].map((o) => o.textContent)).toContain("Zqcorp panel (Corporate)"));
    expect([...optionsOf(dialog)].map((o) => o.textContent)).not.toContain("Cash");
  });

  it("a panel admission is not offered its own panel, but is offered Cash", async () => {
    const dialog = await openPayerDialog(account({ status: "STARTED", ...controls({ payer: { priceListId: CORP.id, payerType: "CORPORATE" } }) }));
    await waitFor(() => expect([...optionsOf(dialog)].map((o) => o.textContent)).toContain("Cash"));
    const texts = [...optionsOf(dialog)].map((o) => o.textContent);
    expect(texts.some((t) => t.startsWith("Zqcorp panel"))).toBe(false);
    expect(texts.some((t) => t.startsWith("Zqtpa panel"))).toBe(true);
  });
});

describe("a final bill with a concession", () => {
  it("still shows the final bill as current from the server's flag (nothing is computed here)", async () => {
    await open({ data: withFinal(controls({ concessionsApprovedPaise: 10000 })) });
    expect(within(screen.getByLabelText("Final bill")).getByText("Current")).toBeTruthy();
  });
});

describe("the Package category (E8)", () => {
  it("is listed once, from the shared categories", async () => {
    const pkg = line({ id: uuid("p9"), category: "PACKAGE", description: "Zq knee package", unitPricePaise: 400000, amountPaise: 400000 });
    await open({ codes: DESK, data: account({ ...controls(), lines: [line(), pkg], categories: [{ category: "BED", totalPaise: 150000 }, { category: "PACKAGE", totalPaise: 400000 }] }) });
    const groups = screen.getByLabelText("Charges so far").querySelectorAll('[data-category="PACKAGE"]');
    expect(groups).toHaveLength(1);
    expect(groups[0].textContent).toContain("Package");
    expect(groups[0].textContent).toContain("Zq knee package");
  });
});
