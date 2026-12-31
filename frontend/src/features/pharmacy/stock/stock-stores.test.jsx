// @vitest-environment jsdom
// Stock and Near expiry with the store picker, and the Expired tab with Write off expired (slice 29). The API is faked at fetch(); answers are parsed with
// the shared response schemas and only the routes of the header of shared/src/contracts/stores.js (plus the two existing stock reads) are answered.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { expiredAnswer, storesAnswer, writeOffExpiredRequest } from "@his/shared/contracts/stores";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { PARACETAMOL, PHARMACIST, uuid } from "../test-fixtures.js";

const store = (n, code, name, kind) => ({ id: uuid(n), code, name, kind, unit: null, active: true });
const DIRECTORY = {
  "GET /pharmacy/store-directory": {
    body: storesAnswer.parse({ stores: [store("51", "MAIN", "Main store", "MAIN"), store("52", "OPD_PHARMACY", "OPD pharmacy", "PHARMACY"), store("53", "TRANSIT", "In transit", "TRANSIT")] }),
  },
};
const COUNTER = [...PHARMACIST, "pharmacy.count.do"];
const key = (call) => call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"];
const row = { store: { id: uuid("51"), code: "MAIN", name: "Main store" }, item: { id: uuid("b1"), code: "ZQ-GLOVE", name: "Zq gloves", essential: true }, batchId: uuid("f1"), batchNo: "OLD-1", expiryDate: "2026-06-30", onHand: 10, valuePaise: 10000 };

function go(path, codes, routes) {
  const api = mockApi({ "GET /auth/me": me(codes), ...DIRECTORY, ...routes });
  return { api, ...renderApp({ path }) };
}

describe("the store picker", () => {
  it("Stock reads the chosen store (none: the OPD pharmacy) and never offers the in-transit store", async () => {
    const empty = { body: { items: [{ item: PARACETAMOL, onHand: 7, batches: [] }] } };
    const { api, user } = go("/pharmacy/stock", PHARMACIST, { "GET /pharmacy/stock": empty, "GET /pharmacy/stock?storeCode=MAIN": { body: { items: [{ item: PARACETAMOL, onHand: 99, batches: [] }] } } });
    await screen.findByRole("table", { name: "Stock" });
    const picker = await screen.findByLabelText("Store");
    expect(within(picker).queryByText(/In transit/)).toBeNull();
    expect(picker.value).toBe("");
    await user.selectOptions(picker, "MAIN");
    expect(await screen.findByText("99")).toBeTruthy();
    expect(api.to("GET", "/pharmacy/stock?storeCode=MAIN")).toHaveLength(1);
  });

  it("Near expiry reads the chosen store", async () => {
    const batches = (onHand) => ({ body: { days: 180, batches: [{ item: PARACETAMOL, batchNo: "ZQB2", expiryDate: "2027-04-01", onHand, expired: false }] } });
    const { api, user } = go("/pharmacy/near-expiry", PHARMACIST, { "GET /pharmacy/near-expiry": batches(20), "GET /pharmacy/near-expiry?storeCode=MAIN": batches(55) });
    await screen.findByRole("table", { name: "Near expiry" });
    await user.selectOptions(await screen.findByLabelText("Store"), "MAIN");
    expect(await screen.findByText("55")).toBeTruthy();
    expect(api.to("GET", "/pharmacy/near-expiry?storeCode=MAIN")).toHaveLength(1);
  });

  it("the tabs keep the chosen store", async () => {
    go("/pharmacy/stock?store=MAIN", PHARMACIST, { "GET /pharmacy/stock?storeCode=MAIN": { body: { items: [] } } });
    await screen.findByText("No drug matches.");
    const tabs = within(screen.getByRole("navigation", { name: "Stock views" }));
    expect(tabs.getByRole("link", { name: "Expired" }).getAttribute("href")).toBe("/pharmacy/expired?store=MAIN");
    expect(tabs.getByRole("link", { name: "Near expiry" }).getAttribute("href")).toBe("/pharmacy/near-expiry?store=MAIN");
  });
});

describe("Expired", () => {
  it("lists expired batches with value across stores, and offers no write-off until one store is chosen", async () => {
    go("/pharmacy/expired", COUNTER, { "GET /pharmacy/expired": { body: expiredAnswer.parse({ rows: [row], totalValuePaise: 10000, writeOffWaiting: [] }) } });
    const table = await screen.findByRole("table", { name: "Expired stock" });
    expect(within(table).getByText("OLD-1")).toBeTruthy();
    expect(within(table).getByText("Essential")).toBeTruthy();
    expect(screen.getByText("Choose one store to write off its expired stock.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Write off expired" })).toBeNull();
  });

  it("a counter without stock.read opens Expired for one store only, with no all-stores choice and no other stock tab (ST-A6)", async () => {
    const routes = { "GET /pharmacy/expired?storeCode=MAIN": { body: expiredAnswer.parse({ rows: [row], totalValuePaise: 10000, writeOffWaiting: [] }) } };
    const { api } = go("/pharmacy/expired", ["pharmacy.count.do"], routes);
    expect(await screen.findByText("Choose your store to see its expired stock.")).toBeTruthy();
    expect(api.to("GET", "/pharmacy/expired")).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "Near expiry" })).toBeNull();
    expect(screen.queryByRole("option", { name: "All stores" })).toBeNull();
  });

  it("a counter reads their store's expired batches, and a store being counted says so in plain words", async () => {
    go("/pharmacy/expired?store=MAIN", ["pharmacy.count.do"], { "GET /pharmacy/expired?storeCode=MAIN": { status: 409, body: { code: "count_open", title: "x", countId: uuid("c1") } } });
    expect(await screen.findByText(/A count of this store is in progress/)).toBeTruthy();
  });

  it("Write off expired proposes one adjustment for the store, with one key, and points at the request", async () => {
    const routes = {
      "GET /pharmacy/expired?storeCode=MAIN": { body: expiredAnswer.parse({ rows: [row], totalValuePaise: 10000, writeOffWaiting: [] }) },
      "POST /pharmacy/expired/write-off": { status: 201, body: { adjustment: { number: "ADJ/2026-27/000009", valuePaise: 10000 }, approvalRequest: { id: uuid("a9") } } },
    };
    const { api, user } = go("/pharmacy/expired?store=MAIN", COUNTER, routes);
    await screen.findByRole("table", { name: "Expired stock" });
    await user.click(screen.getByRole("button", { name: "Write off expired" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/expired/write-off")).toHaveLength(1));
    const [call] = api.to("POST", "/pharmacy/expired/write-off");
    expect(writeOffExpiredRequest.parse(call.body)).toEqual({ storeCode: "MAIN" });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/Write-off ADJ\/2026-27\/000009/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${uuid("a9")}`);
  });

  it("a write-off already waiting is shown with a link and no button; a refusal is said in words", async () => {
    const waiting = expiredAnswer.parse({ rows: [row], totalValuePaise: 10000, writeOffWaiting: [{ storeCode: "MAIN", approvalRequestId: uuid("a8") }] });
    go("/pharmacy/expired?store=MAIN", COUNTER, { "GET /pharmacy/expired?storeCode=MAIN": { body: waiting } });
    expect(await screen.findByText(/A write-off for this store waits for approval/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${uuid("a8")}`);
    expect(screen.queryByRole("button", { name: "Write off expired" })).toBeNull();
  });

  it("says nothing is expired, and without the count grant offers no write-off", async () => {
    const routes = { "GET /pharmacy/expired?storeCode=MAIN": { body: expiredAnswer.parse({ rows: [], totalValuePaise: 0, writeOffWaiting: [] }) } };
    go("/pharmacy/expired?store=MAIN", PHARMACIST, routes);
    expect(await screen.findByText("No expired batch holds stock.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Write off expired" })).toBeNull();
  });

  it("a refused write-off is said in words", async () => {
    const routes = {
      "GET /pharmacy/expired?storeCode=MAIN": { body: expiredAnswer.parse({ rows: [row], totalValuePaise: 10000, writeOffWaiting: [] }) },
      "POST /pharmacy/expired/write-off": { status: 409, body: { code: "approval_pending_for_store", title: "x", approvalRequestId: uuid("a8") } },
    };
    const { user } = go("/pharmacy/expired?store=MAIN", COUNTER, routes);
    await user.click(await screen.findByRole("button", { name: "Write off expired" }));
    expect(await screen.findByText("An adjustment for this store already waits for approval.")).toBeTruthy();
  });
});
