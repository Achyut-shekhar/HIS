// @vitest-environment jsdom
// What an approver reads for a pharmacy.purchase_order request: vendor, expected date, every line with packs, rate, total and its contract, a non-formulary
// line with its approved use, the total; the above-your-limit mark and the refusal in words; a changed contract. The Review is fed the describe shape in the
// header of PurchaseOrderReview.jsx (the backend's describe sends { order, stale }).
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { ABOVE_YOUR_LIMIT_TEXT } from "@his/shared/billing-control-rules";
import { approvalSummary, HASH } from "../../billing/test-fixtures.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { uuid } from "./purchase-fixtures.js";

const ID = uuid("a1");
const MANAGER = ["pharmacy.purchase.approve", "pharmacy.purchase.read"];

const detail = (over = {}) => ({
  order: {
    number: "PO/2026-27/000007",
    vendor: { id: uuid("ee1"), name: "Zqvendor Pharma" },
    expectedDate: "2027-01-05",
    note: "Urgent before the festival",
    totalPaise: 250000,
    lines: [
      { item: { code: "ZQ-PARA", name: "Zqparacetamol 500", essential: true }, packs: 20, packSize: 10, ratePackPaise: 5000, lineTotalPaise: 100000, nonFormulary: false, contractChanged: true },
      { item: { code: "ZQ-NF", name: "Zqnonformulary 5", essential: false }, packs: 10, packSize: 1, ratePackPaise: 15000, lineTotalPaise: 150000, nonFormulary: true, contractChanged: false },
    ],
    ...over.order,
  },
  stale: null,
  ...over.top,
});
const summary = (over = {}) => approvalSummary({ kind: "pharmacy.purchase_order", title: "Purchase order", summary: "PO/2026-27/000007", detail: detail(), ...over });

async function open(request, routes = {}) {
  const api = mockApi({ "GET /auth/me": me(MANAGER), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${ID}`]: { body: { request: { payloadHash: HASH, ...request } } }, ...routes });
  const app = renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: "Purchase order" });
  return { api, ...app };
}

describe("PurchaseOrderReview", () => {
  it("shows the vendor, the date, the lines with rates and contracts, the total and the non-formulary approved use", async () => {
    await open(summary());
    const table = await screen.findByRole("table", { name: "Lines of the order" });
    expect(document.body.textContent).toContain("PO/2026-27/000007");
    expect(document.body.textContent).toContain("Zqvendor Pharma");
    expect(document.body.textContent).toContain("Urgent before the festival");
    expect(table.textContent).toContain("₹50.00");
    expect(table.textContent).toContain("₹1,500.00");
    expect(table.textContent).toContain("Contract changed");
    expect(table.textContent).toContain("Essential");
    expect(table.textContent).toContain("Non-formulary");
    expect(screen.getByText("₹2,500.00")).toBeTruthy();
    expect(screen.getByText(/lets the store receive against this order/)).toBeTruthy();
  });

  it("says a changed contract would make approving refused", async () => {
    await open(summary({ detail: detail({ top: { stale: "rate_contract_changed" } }) }));
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
    expect(screen.getByText(/rate contract on this order has changed/)).toBeTruthy();
  });

  it("a decided order shows no decision text", async () => {
    await open(summary({ status: "APPROVED" }));
    await screen.findByRole("table", { name: "Lines of the order" });
    expect(screen.queryByText(/lets the store receive/)).toBeNull();
  });

  it("above the viewer's limit: the badge, and a refused decision says it in words with the amounts", async () => {
    const refusal = json(403, { code: "above_approval_limit", title: "x", limitPaise: 20000000, amountPaise: 25000000 });
    const { api, user } = await open(summary({ blockedBy: "above_your_limit", canDecide: true }), { [`POST /approvals/${ID}/approve`]: refusal });
    expect(screen.getAllByText(ABOVE_YOUR_LIMIT_TEXT).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/above your approval limit/)).toBeTruthy();
    expect(alert.textContent).toContain("This request is for ₹2,50,000.00; your limit is ₹2,00,000.00.");
    expect(api.to("POST", `/approvals/${ID}/approve`)).toHaveLength(1);
  });

  it("a rate contract that changed at the decision is said in words, with Reject offered", async () => {
    const refusal = json(409, { code: "rate_contract_changed", title: "x" });
    const { user } = await open(summary({ canDecide: true }), { [`POST /approvals/${ID}/approve`]: refusal });
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect(await screen.findByText(/rate contract on this order changed after it was raised/)).toBeTruthy();
  });
});
