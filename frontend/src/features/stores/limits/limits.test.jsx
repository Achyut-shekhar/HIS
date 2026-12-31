// @vitest-environment jsdom
// Purchase approval limits (slice 29, E10): the limits in force and the changes waiting, Propose a change (the body is checked with the shared schema,
// one Idempotency-Key, the refusals in words). The API is faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/stores.js (any
// other call fails the test); every answer is parsed with the shared response schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { proposePurchaseLimitChangeRequest } from "@his/shared/contracts/stores";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { limitsAnswer, uuid, WHO } from "../masters-fixtures.js";
import { noStrangeCalls } from "../masters-header-paths.js";

const MANAGER = ["pharmacy.approval_limit.read", "pharmacy.approval_limit.change.propose"];
const READER = ["pharmacy.approval_limit.read"];
const key = (call) => call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"];

async function open({ codes = MANAGER, limits = limitsAnswer(), routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), "GET /pharmacy/approval-limits": { body: limits }, ...routes });
  const utils = renderApp({ path: "/stores/purchase-limits" });
  await screen.findByRole("heading", { name: "Purchase approval limits" });
  await screen.findByLabelText("Limits in force");
  return { api, ...utils };
}

describe("Purchase approval limits", () => {
  it("lists each role's limit by kind: an amount, or No limit", async () => {
    const { api } = await open();
    const table = screen.getByRole("table", { name: "Limits" });
    expect(table.querySelector('[data-role="materials_manager"][data-scope="PURCHASE_ORDER"]').textContent).toContain("₹2,00,000.00");
    expect(table.querySelector('[data-role="materials_manager"][data-scope="STOCK_ADJUSTMENT"]').textContent).toContain("Stock adjustment");
    expect(table.querySelector('[data-role="medical_superintendent"][data-scope="PURCHASE_ORDER"]').textContent).toContain("No limit");
    noStrangeCalls(api, expect);
  });

  it("shows the changes waiting with a link to the request", async () => {
    const pending = {
      approvalRequestId: uuid(0xa9),
      roleCode: "materials_manager",
      roleName: "Materials manager",
      scope: "PURCHASE_ORDER",
      currentExists: true,
      currentMaxPaise: 20000000,
      proposedMaxPaise: 30000000,
      validFrom: "2026-12-23",
      reason: "Raise for the new financial year",
      proposedBy: WHO,
      proposedAt: "2026-12-20T05:00:00.000Z",
    };
    await open({ limits: limitsAnswer({ pendingChanges: [pending] }) });
    const box = screen.getByLabelText("Changes waiting");
    expect(box.textContent).toContain("Materials manager, Purchase order");
    expect(box.textContent).toContain("Up to ₹2,00,000.00 to Up to ₹3,00,000.00");
    expect(within(box).getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${uuid(0xa9)}`);
  });

  it("offers no Propose a change without the server's flag", async () => {
    await open({ codes: READER, limits: limitsAnswer({ youCan: { propose: false } }) });
    expect(screen.queryByRole("button", { name: "Propose a change" })).toBeNull();
  });

  it("is closed to a user without the read permission", async () => {
    mockApi({ "GET /auth/me": me(["pharmacy.stock.read"]) });
    renderApp({ path: "/stores/purchase-limits" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });

  it("proposes a change: the body is the shared request, the limit is read into paise, one key", async () => {
    const routes = { "POST /pharmacy/approval-limit-changes": { status: 201, body: { approvalRequest: { id: uuid(0x77) } } } };
    const { api, user } = await open({ routes });
    await user.click(screen.getByRole("button", { name: "Propose a change" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), "materials_manager");
    await user.selectOptions(within(dialog).getByLabelText(/What the limit covers/), "STOCK_ADJUSTMENT");
    await user.type(within(dialog).getByLabelText("Limit (rupees)"), "50000.50");
    await user.type(within(dialog).getByLabelText(/Why does the limit change/), "short");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("Say why (at least 20 characters)")).toBeTruthy();
    expect(api.to("POST", "/pharmacy/approval-limit-changes")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why does the limit change/), " and the limit is out of date");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/approval-limit-changes")).toHaveLength(1));
    const [call] = api.to("POST", "/pharmacy/approval-limit-changes");
    const body = proposePurchaseLimitChangeRequest.parse(call.body);
    expect(body).toMatchObject({ roleCode: "materials_manager", scope: "STOCK_ADJUSTMENT", maxPaise: 5000050, reason: "short and the limit is out of date" });
    expect(body.validFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/sent to the medical superintendent/)).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("proposes No limit as a null limit, and refuses the limit a role already has", async () => {
    const routes = { "POST /pharmacy/approval-limit-changes": { status: 201, body: { approvalRequest: { id: uuid(0x77) } } } };
    const { api, user } = await open({ routes });
    await user.click(screen.getByRole("button", { name: "Propose a change" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), "medical_superintendent");
    await user.selectOptions(within(dialog).getByLabelText(/What the limit covers/), "PURCHASE_ORDER");
    await user.click(within(dialog).getByLabelText("No limit"));
    await user.type(within(dialog).getByLabelText(/Why does the limit change/), "The same limit again, to see the refusal");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("That is already the limit")).toBeTruthy();
    expect(api.to("POST", "/pharmacy/approval-limit-changes")).toHaveLength(0);
    await user.selectOptions(within(dialog).getByLabelText(/What the limit covers/), "STOCK_ADJUSTMENT");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/approval-limit-changes")).toHaveLength(1));
    expect(api.to("POST", "/pharmacy/approval-limit-changes")[0].body.maxPaise).toBeNull();
  });

  it("says in words that a change for the role and kind already waits", async () => {
    const routes = { "POST /pharmacy/approval-limit-changes": { status: 409, body: { code: "approval_limit_change_pending", title: "Waiting" } } };
    const { user } = await open({ routes });
    await user.click(screen.getByRole("button", { name: "Propose a change" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), "materials_manager");
    await user.selectOptions(within(dialog).getByLabelText(/What the limit covers/), "PURCHASE_ORDER");
    await user.type(within(dialog).getByLabelText("Limit (rupees)"), "300000");
    await user.type(within(dialog).getByLabelText(/Why does the limit change/), "Raise it for the new year please");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/already waits for the medical superintendent/)).toBeTruthy();
  });
});
