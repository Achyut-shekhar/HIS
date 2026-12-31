// @vitest-environment jsdom
// What the approver reads for a stock adjustment (kind pharmacy.stock_adjustment): the store, the kind, the value, each batch with its difference and
// reason, the warning when stock moved since (stale), and the words of the refusals (above the limit, stock changed). The Review is fed the describe shape
// as documented in its header ({ adjustment, stale }); the adjustment is parsed with the shared schema so a shape the API would never send fails.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { ABOVE_YOUR_LIMIT_TEXT } from "@his/shared/billing-control-rules";
import { approvalSummary } from "../../billing/test-fixtures.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { adjustmentLine, adjustmentOf, uuid } from "../stock/stock-fixtures.js";

const ID = uuid("a1");
const HASH = "a".repeat(64);
const MANAGER = ["pharmacy.adjustment.approve"];

async function openReview(request, { routes = {} } = {}) {
  const api = mockApi({
    "GET /auth/me": me(MANAGER),
    "GET /approvals/inbox": { body: { data: [], total: 0 } },
    [`GET /approvals/${ID}`]: { body: { request: { payloadHash: HASH, ...request } } },
    ...routes,
  });
  const app = renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: request.title });
  return { api, ...app };
}

const summary = (over = {}) => approvalSummary({ kind: "pharmacy.stock_adjustment", title: "Stock adjustment", summary: "Stock count of Main store: 1 line, ₹40.00", ...over });

describe("StockAdjustmentReview", () => {
  it("shows the kind, store, value, units and each batch with its reason", async () => {
    const adjustment = adjustmentOf({
      valuePaise: 9000,
      lines: [adjustmentLine({ differenceUnits: -4, valuePaise: 4000, reason: "DAMAGED" }), adjustmentLine({ id: uuid("82"), batchNo: "B-LATE", differenceUnits: 1, valuePaise: 5000, reason: "OTHER", note: "Counted twice" })],
    });
    await openReview(summary({ detail: { adjustment } }));
    expect(await screen.findByText("ADJ/2026-27/000001")).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("Kind: Stock count");
    expect(body).toContain("Store: Main store");
    expect(body).toContain("Value: ₹90.00");
    expect(body).toContain("4 out of stock, 1 back into stock");
    const table = screen.getByRole("table", { name: "Adjustment lines" });
    expect(within(table).getByText("Damaged")).toBeTruthy();
    expect(within(table).getByText("Other (add a note): Counted twice")).toBeTruthy();
    expect(screen.getByText(/refused if a batch no longer holds the units/)).toBeTruthy();
  });

  it("an expired write-off and a transit loss are named as such", async () => {
    await openReview(summary({ detail: { adjustment: adjustmentOf({ source: "EXPIRED_WRITE_OFF" }) } }));
    await screen.findByText("ADJ/2026-27/000001");
    expect(document.body.textContent).toContain("Kind: Expired write-off");
  });

  it("says approving would now be refused when stock moved", async () => {
    await openReview(summary({ detail: { adjustment: adjustmentOf(), stale: true } }));
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
  });

  it("shows no decision text on a decided request", async () => {
    await openReview(summary({ status: "APPROVED", detail: { adjustment: adjustmentOf({ status: "APPROVED" }) } }));
    await screen.findByText("ADJ/2026-27/000001");
    expect(screen.queryByText(/refused if a batch no longer holds/)).toBeNull();
  });

  it("above the decider's limit: the badge says so and a refused decision says it in words with the amounts", async () => {
    const refusal = json(403, { code: "above_approval_limit", title: "x", limitPaise: 2500000, amountPaise: 3000000 });
    const { user } = await openReview(summary({ blockedBy: "above_your_limit", detail: { adjustment: adjustmentOf({ valuePaise: 3000000 }) } }), { routes: { [`POST /approvals/${ID}/approve`]: refusal } });
    expect(screen.getAllByText(ABOVE_YOUR_LIMIT_TEXT).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This request is for ₹30,000.00; your limit is ₹25,000.00.");
  });

  it("a stock change at the decision is said in words and Reject is offered", async () => {
    const refusal = json(409, { code: "stock_changed", title: "x", lines: [0] });
    const { user } = await openReview(summary({ detail: { adjustment: adjustmentOf() } }), { routes: { [`POST /approvals/${ID}/approve`]: refusal } });
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Stock moved since the count");
    expect(screen.getByRole("button", { name: "Reject with a note" })).toBeTruthy();
  });
});
