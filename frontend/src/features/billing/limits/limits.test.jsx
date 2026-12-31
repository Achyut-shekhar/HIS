// @vitest-environment jsdom
// Approval limits (slice 28, E2): the limits in force and the changes waiting, Propose a change (the body is checked with the shared schema, one
// Idempotency-Key, refusals in words), and the settings card for the interim bill's set day. The API is faked at fetch() and answers ONLY the routes of the
// header of shared/src/contracts/billing-controls.js (any other call fails the test); every answer is parsed with the shared response schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { proposeLimitChangeRequest, updateSettingsRequest } from "@his/shared/contracts/billing-controls";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { noStrangeCalls } from "./header-paths.js";
import { limitsAnswer, settings, uuid, WHO } from "./limits-fixtures.js";

const HEAD = ["billing.approval_limit.read", "billing.approval_limit.change.propose"];
const READER = ["billing.approval_limit.read"];
const key = (call) => call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"];

async function open({ codes = HEAD, limits = limitsAnswer(), config = settings(), routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), "GET /billing/approval-limits": { body: limits }, "GET /billing/settings": { body: config }, ...routes });
  const utils = renderApp({ path: "/billing/approval-limits" });
  await screen.findByRole("heading", { name: "Approval limits" });
  await screen.findByLabelText("Limits in force");
  return { api, ...utils };
}

describe("Approval limits", () => {
  it("lists each role's limit by kind: an amount, or No limit", async () => {
    const { api } = await open();
    const table = screen.getByRole("table", { name: "Limits" });
    const head = table.querySelector('[data-role="billing_head"][data-scope="DISCOUNT"]');
    expect(head.textContent).toContain("OPD discount");
    expect(head.textContent).toContain("₹5,000.00");
    expect(table.querySelector('[data-role="billing_head"][data-scope="CONCESSION"]').textContent).toContain("₹25,000.00");
    expect(table.querySelector('[data-role="medical_superintendent"][data-scope="DISCOUNT"]').textContent).toContain("No limit");
    expect(screen.getByText(/A role that is not listed for a kind cannot approve it/)).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("shows the changes waiting with a link to the request", async () => {
    const pending = { approvalRequestId: uuid("a9"), roleCode: "billing_head", roleName: "Billing head", scope: "DISCOUNT", currentExists: true, currentMaxPaise: 500000, proposedMaxPaise: 1000000, reason: "Raise for the new financial year", proposedBy: WHO, proposedAt: "2026-12-20T05:00:00.000Z" };
    await open({ limits: limitsAnswer({ pendingChanges: [pending] }) });
    const box = screen.getByLabelText("Changes waiting");
    expect(box.textContent).toContain("Billing head, OPD discount");
    expect(box.textContent).toContain("Up to ₹5,000.00 to Up to ₹10,000.00");
    expect(within(box).getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${uuid("a9")}`);
  });

  it("offers no Propose a change and no settings save without the server's flags", async () => {
    await open({ codes: READER, limits: limitsAnswer({ youCan: { propose: false, changeSettings: false } }) });
    expect(screen.queryByRole("button", { name: "Propose a change" })).toBeNull();
    await screen.findByText(/every 7 days of the stay/);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("proposes a change: the body is the shared request, the limit is read into paise, one key", async () => {
    const routes = { "POST /billing/approval-limit-changes": { status: 201, body: { approvalRequest: { id: uuid("77") } } } };
    const { api, user } = await open({ routes });
    await user.click(screen.getByRole("button", { name: "Propose a change" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), "billing_head");
    await user.selectOptions(within(dialog).getByLabelText(/What the limit covers/), "DISCOUNT");
    await user.type(within(dialog).getByLabelText("Limit (rupees)"), "7500.50");
    await user.type(within(dialog).getByLabelText(/Why does the limit change/), "short");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("Say why (at least 20 characters)")).toBeTruthy();
    expect(api.to("POST", "/billing/approval-limit-changes")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why does the limit change/), " and the limit is out of date");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/billing/approval-limit-changes")).toHaveLength(1));
    const [call] = api.to("POST", "/billing/approval-limit-changes");
    expect(proposeLimitChangeRequest.parse(call.body)).toEqual({ roleCode: "billing_head", scope: "DISCOUNT", maxPaise: 750050, reason: "short and the limit is out of date" });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/sent to the medical superintendent/)).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("proposes No limit as a null limit, and refuses the limit a role already has", async () => {
    const routes = { "POST /billing/approval-limit-changes": { status: 201, body: { approvalRequest: { id: uuid("77") } } } };
    const { api, user } = await open({ routes });
    await user.click(screen.getByRole("button", { name: "Propose a change" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), "billing_head");
    await user.selectOptions(within(dialog).getByLabelText(/What the limit covers/), "DISCOUNT");
    await user.type(within(dialog).getByLabelText("Limit (rupees)"), "5000");
    await user.type(within(dialog).getByLabelText(/Why does the limit change/), "The same amount again, for the test");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("That is already the limit")).toBeTruthy();
    expect(api.to("POST", "/billing/approval-limit-changes")).toHaveLength(0);
    await user.click(within(dialog).getByLabelText("No limit"));
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/billing/approval-limit-changes")).toHaveLength(1));
    expect(api.to("POST", "/billing/approval-limit-changes")[0].body.maxPaise).toBeNull();
  });

  it("another role is typed by its code; a refusal is said in words", async () => {
    const routes = { "POST /billing/approval-limit-changes": { status: 409, body: { code: "approval_limit_change_pending", title: "x", approvalRequestId: uuid("a9") } } };
    const { user } = await open({ routes });
    await user.click(screen.getByRole("button", { name: "Propose a change" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), "__other");
    await user.type(within(dialog).getByLabelText("Role code"), "billing_executive");
    await user.selectOptions(within(dialog).getByLabelText(/What the limit covers/), "WRITE_OFF");
    await user.type(within(dialog).getByLabelText("Limit (rupees)"), "1000");
    await user.type(within(dialog).getByLabelText(/Why does the limit change/), "The executive decides small write-offs");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/already waiting for the medical superintendent/)).toBeTruthy();
  });
});

describe("the settings card", () => {
  it("saves the number of days with the version, validated by the shared schema", async () => {
    const routes = { "PUT /billing/settings": { body: settings({ interimEveryDays: 10, version: 4 }) } };
    const { api, user } = await open({ routes });
    const field = await screen.findByLabelText("Make an interim bill every (days of the stay)");
    await user.clear(field);
    await user.type(field, "10");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.to("PUT", "/billing/settings")).toHaveLength(1));
    expect(updateSettingsRequest.parse(api.to("PUT", "/billing/settings")[0].body)).toEqual({ interimEveryDays: 10, version: 3 });
    expect(await screen.findByText("Saved.")).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("refuses fewer than 2 days before calling the server, and says a stale version in words", async () => {
    const routes = { "PUT /billing/settings": { status: 409, body: { code: "conflict", title: "x" } } };
    const { api, user } = await open({ routes });
    const field = await screen.findByLabelText("Make an interim bill every (days of the stay)");
    await user.clear(field);
    await user.type(field, "1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Enter at least 2 days/)).toBeTruthy();
    expect(api.to("PUT", "/billing/settings")).toHaveLength(0);
    await user.clear(field);
    await user.type(field, "5");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/changed on another screen/)).toBeTruthy();
  });
});
