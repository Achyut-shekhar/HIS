// @vitest-environment jsdom
// Rate contracts (slice 29, E3): the list with its filters, the changes waiting, Propose a contract and End contract (bodies checked with the shared schemas,
// the rate read into paise, one Idempotency-Key, refusals in words). The API is faked at fetch() and answers ONLY the routes of the header of
// shared/src/contracts/stores.js; every answer is parsed with the shared response schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { endRateContractRequest, proposeRateContractRequest } from "@his/shared/contracts/stores";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { contract, contractsAnswer, itemsAnswer, uuid, vendorsAnswer, WHO } from "../masters-fixtures.js";
import { noStrangeCalls } from "../masters-header-paths.js";

const OFFICER = ["pharmacy.rate_contract.read", "pharmacy.rate_contract.propose"];
const key = (call) => call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"];
const LIST = "GET /pharmacy/rate-contracts";

async function open({ codes = OFFICER, list = contractsAnswer(), routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), [LIST]: { body: list }, ...routes });
  const utils = renderApp({ path: "/stores/rate-contracts" });
  await screen.findByRole("heading", { name: "Rate contracts" });
  await screen.findByRole("table", { name: "Rate contracts" });
  return { api, ...utils };
}

describe("Rate contracts", () => {
  it("lists the contracts with the rate of a pack in rupees, the Essential mark and the state", async () => {
    const { api } = await open({ list: contractsAnswer({ contracts: [contract(), contract({ id: uuid(0xc2), validTo: "2026-12-01", status: "ENDED" })] }) });
    const row = document.querySelector(`[data-contract="${uuid(0xc1)}"]`);
    expect(row.textContent).toContain("Zq Vendor One");
    expect(row.textContent).toContain("Zq Paracetamol 500");
    expect(row.textContent).toContain("Essential");
    expect(row.textContent).toContain("₹125.50");
    expect(row.textContent).toContain("No end");
    expect(row.textContent).toContain("Current");
    expect(document.querySelector(`[data-contract="${uuid(0xc2)}"]`).textContent).toContain("Ended");
    // An ended contract has no End contract button.
    expect(within(document.querySelector(`[data-contract="${uuid(0xc2)}"]`)).queryByRole("button")).toBeNull();
    noStrangeCalls(api, expect);
  });

  it("shows the changes waiting and hides End contract for a contract that has one", async () => {
    const pending = { approvalRequestId: uuid(0xa9), op: "END", contractId: uuid(0xc1), vendorName: "Zq Vendor One", itemName: "Zq Paracetamol 500", summary: "End the contract from 2026-12-31", proposedBy: WHO, proposedAt: "2026-12-20T05:00:00.000Z" };
    await open({ list: contractsAnswer({ pending: [pending] }) });
    const box = screen.getByLabelText("Changes waiting");
    expect(box.textContent).toContain("End the contract from 2026-12-31");
    expect(within(box).getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${uuid(0xa9)}`);
    expect(screen.queryByRole("button", { name: /End contract/ })).toBeNull();
    expect(screen.getByText("Change waiting")).toBeTruthy();
  });

  it("offers no proposing without the server's flag", async () => {
    await open({ codes: ["pharmacy.rate_contract.read"], list: contractsAnswer({ youCan: { propose: false } }) });
    expect(screen.queryByRole("button", { name: "Propose a contract" })).toBeNull();
    expect(screen.queryByRole("button", { name: /End contract/ })).toBeNull();
  });

  it("filters by state through the query string of the header", async () => {
    const seen = [];
    const { api, user } = await open({
      routes: { "GET /pharmacy/rate-contracts?status=ENDED": (call) => (seen.push(call.path), { body: contractsAnswer({ contracts: [] }) }) },
    });
    await user.selectOptions(screen.getByLabelText("State"), "ENDED");
    expect(await screen.findByText("No contract matches.")).toBeTruthy();
    expect(seen).toEqual(["/pharmacy/rate-contracts?status=ENDED"]);
    noStrangeCalls(api, expect);
  });

  it("proposes a contract: vendor and item searched, the rate read into paise, the body is the shared request, one key", async () => {
    const routes = {
      "GET /pharmacy/store-vendors?q=zq": { body: vendorsAnswer([{ id: uuid(0xd2), name: "Zq Vendor Two" }]) },
      "GET /pharmacy/store-items?q=zq": { body: itemsAnswer([{ id: uuid(0xe3), code: "ZQ-AMLO", name: "Zq Amlodipine 5", kind: "DRUG", essential: false, inFormulary: true, unitWord: "tablet" }]) },
      "POST /pharmacy/rate-contracts": { status: 201, body: { approvalRequest: { id: uuid(0x77) } } },
    };
    const { api, user } = await open({ routes });
    await user.click(screen.getByRole("button", { name: "Propose a contract" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findAllByText("Choose the vendor")).not.toHaveLength(0);
    expect(api.to("POST", "/pharmacy/rate-contracts")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Vendor/), "zq");
    await user.click(await within(dialog).findByRole("button", { name: "Choose Zq Vendor Two" }));
    await user.type(within(dialog).getByLabelText(/^Item/), "zq");
    await user.click(await within(dialog).findByRole("button", { name: "Choose Zq Amlodipine 5 (ZQ-AMLO)" }));
    await user.type(within(dialog).getByLabelText(/Units in a pack/), "30");
    await user.type(within(dialog).getByLabelText(/Rate of one pack/), "88.40");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/rate-contracts")).toHaveLength(1));
    const [call] = api.to("POST", "/pharmacy/rate-contracts");
    expect(proposeRateContractRequest.parse(call.body)).toMatchObject({ vendorId: uuid(0xd2), itemId: uuid(0xe3), packSize: 30, ratePackPaise: 8840, validTo: null });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/sent for approval/)).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("says in words when the server refuses a proposal", async () => {
    const routes = {
      "GET /pharmacy/store-vendors?q=zq": { body: vendorsAnswer([{ id: uuid(0xd2), name: "Zq Vendor Two" }]) },
      "GET /pharmacy/store-items?q=zq": { body: itemsAnswer([{ id: uuid(0xe3), code: "ZQ-AMLO", name: "Zq Amlodipine 5", kind: "DRUG", essential: false, inFormulary: true, unitWord: "tablet" }]) },
      "POST /pharmacy/rate-contracts": { status: 409, body: { code: "conflict", title: "Conflict" } },
    };
    const { user } = await open({ routes });
    await user.click(screen.getByRole("button", { name: "Propose a contract" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Vendor/), "zq");
    await user.click(await within(dialog).findByRole("button", { name: "Choose Zq Vendor Two" }));
    await user.type(within(dialog).getByLabelText(/^Item/), "zq");
    await user.click(await within(dialog).findByRole("button", { name: "Choose Zq Amlodipine 5 (ZQ-AMLO)" }));
    await user.type(within(dialog).getByLabelText(/Units in a pack/), "10");
    await user.type(within(dialog).getByLabelText(/Rate of one pack/), "10");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/changed on another screen/)).toBeTruthy();
  });

  it("proposes the end of a contract on a date", async () => {
    const routes = { [`POST /pharmacy/rate-contracts/${uuid(0xc1)}/end`]: { status: 201, body: { approvalRequest: { id: uuid(0x78) } } } };
    const { api, user } = await open({ routes });
    await user.click(screen.getByRole("button", { name: /End contract: Zq Paracetamol 500 from Zq Vendor One/ }));
    const dialog = await screen.findByRole("dialog");
    const date = within(dialog).getByLabelText(/Last valid day/);
    await user.clear(date);
    await user.type(date, "2026-12-31");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/rate-contracts/${uuid(0xc1)}/end`)).toHaveLength(1));
    const [call] = api.to("POST", `/pharmacy/rate-contracts/${uuid(0xc1)}/end`);
    expect(endRateContractRequest.parse(call.body)).toEqual({ validTo: "2026-12-31", note: null });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/end of the contract was sent for approval/)).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("is closed to a user without the read permission", async () => {
    mockApi({ "GET /auth/me": me(["pharmacy.stock.read"]) });
    renderApp({ path: "/stores/rate-contracts" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });
});
