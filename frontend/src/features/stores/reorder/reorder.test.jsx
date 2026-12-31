// @vitest-environment jsdom
// Below reorder level and Reorder levels (slice 29, E2): the store picker, the Essential and Bounced often marks, Create purchase order (a vendor; items
// without its contract are left out; packs in whole packs of the contract's pack size, rounded up; no price sent) and Raise indent to main store (the
// store's own unit), and the Reorder levels tab (set a level, refusals, the server's youCan). The API answers ONLY the routes of the header of
// shared/src/contracts/stores.js; every answer is parsed with the shared schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { indent as indentSchema, proposeRateContractRequest, raiseIndentRequest, raisePurchaseOrderRequest, rateContractsAnswer, setReorderLevelRequest } from "@his/shared/contracts/stores";
import { addDays, hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { noStrangeCalls } from "../purchase-orders/purchase-header-paths.js";
import { AT, belowAnswer, belowRow, directory, ITEM_A, ITEM_B, itemsAnswer, levelsAnswer, ORDER_ID, order, OPD, uuid, vendorsAnswer, VENDOR, WHO } from "../purchase-orders/purchase-fixtures.js";

void proposeRateContractRequest;
const OFFICER = ["pharmacy.stock.read", "pharmacy.purchase.read", "pharmacy.purchase.create", "pharmacy.rate_contract.read"];
const PHARMACIST = ["pharmacy.stock.read", "pharmacy.indent.create", "pharmacy.reorder.set"];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const ROWS = [belowRow(), belowRow({ itemId: ITEM_B.id, itemCode: ITEM_B.code, itemName: ITEM_B.name, itemKind: "CONSUMABLE", essential: false, usableUnits: 0, reorderLevel: null, maxLevel: null, bounces30: 4, bouncedOften: true, suggestedUnits: 0 })];
const contracts = (list) =>
  rateContractsAnswer.parse({
    contracts: list.map((c) => ({ id: uuid("c1"), vendor: VENDOR, item: { id: ITEM_A.id, code: ITEM_A.code, name: ITEM_A.name, essential: true }, packSize: 10, ratePackPaise: 5000, validFrom: "2026-04-01", validTo: null, status: "CURRENT", ...c })),
    pending: [],
    youCan: { propose: false },
  });
const pick = async (user, label, option) => {
  await user.click(await screen.findByLabelText(label, { selector: "input:not([type=hidden])" }));
  await user.click(await screen.findByRole("option", { name: option }));
};
const base = (codes, extra = {}) => ({
  "GET /auth/me": me(codes),
  "GET /pharmacy/store-directory": { body: directory() },
  "GET /pharmacy/below-reorder?storeCode=MAIN": { body: belowAnswer(ROWS) },
  ...extra,
});

describe("Below reorder level", () => {
  it("lists the main store's items with the Essential and Bounced often marks, and offers no transit store", async () => {
    const api = mockApi(base(OFFICER));
    const { user } = renderApp({ path: "/stores/below-reorder" });
    const table = await screen.findByRole("table", { name: "Below reorder level" });
    const a = table.querySelector(`tr[data-item="${ITEM_A.id}"]`);
    expect(a.textContent).toContain("Essential");
    expect(a.textContent).toContain("360");
    const b = table.querySelector(`tr[data-item="${ITEM_B.id}"]`);
    expect(b.textContent).toContain("Bounced often (4 in 30 days)");
    await user.click(screen.getByLabelText("Store", { selector: "input:not([type=hidden])" }));
    expect(screen.getByRole("option", { name: /Main store/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /OPD pharmacy/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /In transit/ })).toBeNull();
    noStrangeCalls(api, expect);
  });

  it("reads the chosen store's list", async () => {
    const api = mockApi(base(PHARMACIST, { "GET /pharmacy/below-reorder?storeCode=OPD_PHARMACY": { body: belowAnswer([belowRow({ suggestedUnits: 50 })], "OPD_PHARMACY", "PHARMACY") } }));
    const { user } = renderApp({ path: "/stores/below-reorder" });
    await screen.findByRole("table", { name: "Below reorder level" });
    await pick(user, "Store", /OPD pharmacy/);
    await waitFor(() => expect(api.to("GET", "/pharmacy/below-reorder?storeCode=OPD_PHARMACY")).toHaveLength(1));
    expect(await screen.findByText("50")).toBeTruthy();
    // The pharmacist raises indents: the button of a non-main store, not Create purchase order.
    expect(screen.getByRole("button", { name: "Raise indent to main store" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create purchase order" })).toBeNull();
  });

  it("says nothing is below the level", async () => {
    mockApi(base(OFFICER, { "GET /pharmacy/below-reorder?storeCode=MAIN": { body: belowAnswer([]) } }));
    renderApp({ path: "/stores/below-reorder" });
    expect(await screen.findByText("Nothing is below its reorder level in this store.")).toBeTruthy();
  });

  it("Create purchase order: the vendor's contracts decide the lines; packs are whole packs rounded up; no price is sent; one key", async () => {
    const created = order({ status: "WAITING" });
    const api = mockApi(
      base(OFFICER, {
        "GET /pharmacy/store-vendors": { body: vendorsAnswer() },
        [`GET /pharmacy/rate-contracts?vendorId=${VENDOR.id}&status=CURRENT`]: { body: contracts([{ packSize: 7 }]) },
        "POST /pharmacy/purchase-orders": { status: 201, body: { order: created, approvalRequest: { id: uuid("a2") } } },
        [`GET /pharmacy/purchase-orders/${ORDER_ID}`]: { body: { order: created } },
      }),
    );
    const { user } = renderApp({ path: "/stores/below-reorder" });
    await screen.findByRole("table", { name: "Below reorder level" });
    expect(screen.getByRole("button", { name: "Create purchase order" }).disabled).toBe(true);
    await user.click(screen.getByLabelText(`Select ${ITEM_A.name}`));
    await user.click(screen.getByLabelText(`Select ${ITEM_B.name}`));
    await user.click(screen.getByRole("button", { name: "Create purchase order" }));
    const dialog = await screen.findByRole("dialog");
    await pick(user, /Vendor/, VENDOR.name);
    expect(await within(dialog).findByLabelText(`Packs of ${ITEM_A.name}`)).toBeTruthy();
    expect(within(dialog).getByLabelText(`Packs of ${ITEM_A.name}`).value).toBe("52"); // ceil(360 / 7)
    expect(within(dialog).getByText(/Left out: no current contract/)).toBeTruthy();
    expect(dialog.textContent).toContain(`${ITEM_B.name}`);
    await user.click(within(dialog).getByRole("button", { name: "Raise the order" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/purchase-orders")).toHaveLength(1));
    const req = api.to("POST", "/pharmacy/purchase-orders")[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(raisePurchaseOrderRequest.safeParse(req.body).success).toBe(true);
    expect(req.body.vendorId).toBe(VENDOR.id);
    expect(req.body.expectedDate).toBe(addDays(hospitalDate(), 7));
    expect(req.body.lines).toEqual([{ itemId: ITEM_A.id, packs: 52 }]);
    expect(JSON.stringify(req.body)).not.toMatch(/rate|price|paise/i);
    expect(await screen.findByRole("link", { name: "Open the request" })).toBeTruthy(); // the order page
    noStrangeCalls(api, expect);
  });

  it("Create purchase order says a refusal in words", async () => {
    mockApi(
      base(OFFICER, {
        "GET /pharmacy/store-vendors": { body: vendorsAnswer() },
        [`GET /pharmacy/rate-contracts?vendorId=${VENDOR.id}&status=CURRENT`]: { body: contracts([{}]) },
        "POST /pharmacy/purchase-orders": { status: 409, body: { code: "rate_contract_changed", title: "x" } },
      }),
    );
    const { user } = renderApp({ path: "/stores/below-reorder" });
    await screen.findByRole("table", { name: "Below reorder level" });
    await user.click(screen.getByLabelText(`Select ${ITEM_A.name}`));
    await user.click(screen.getByRole("button", { name: "Create purchase order" }));
    const dialog = await screen.findByRole("dialog");
    await pick(user, /Vendor/, VENDOR.name);
    await user.click(await within(dialog).findByRole("button", { name: "Raise the order" }));
    expect(await within(dialog).findByText(/rate contract changed after this order was raised/)).toBeTruthy();
  });

  it("Raise indent to main store posts the selected suggestions for the store's unit", async () => {
    const raised = indentSchema.parse({
      id: uuid("1d1"),
      number: "IND/2026-27/000001",
      status: "SUBMITTED",
      unit: OPD.unit,
      raisedAt: AT,
      raisedBy: WHO,
      lineCount: 1,
      highlightedCount: 0,
      version: 1,
      note: null,
      lines: [{ id: uuid("1d2"), item: { id: ITEM_A.id, code: ITEM_A.code, name: ITEM_A.name, essential: true }, requested: 50, issued: 0, closedReason: null, units90: 90, usualMonthlyUse: 30, highlight: null }],
      youCan: { cancel: true, issue: false },
    });
    const api = mockApi(
      base(PHARMACIST, {
        "GET /pharmacy/below-reorder?storeCode=OPD_PHARMACY": { body: belowAnswer([belowRow({ suggestedUnits: 50 })], "OPD_PHARMACY", "PHARMACY") },
        "POST /pharmacy/indents": { status: 201, body: { indent: raised } },
      }),
    );
    const { user } = renderApp({ path: "/stores/below-reorder" });
    await screen.findByRole("table", { name: "Below reorder level" });
    await pick(user, "Store", /OPD pharmacy/);
    await user.click(await screen.findByLabelText(`Select ${ITEM_A.name}`));
    await user.click(screen.getByRole("button", { name: "Raise indent to main store" }));
    const dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByLabelText(`Units of ${ITEM_A.name}`));
    await user.type(within(dialog).getByLabelText(`Units of ${ITEM_A.name}`), "60");
    await user.click(within(dialog).getByRole("button", { name: "Raise the indent" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/indents")).toHaveLength(1));
    const req = api.to("POST", "/pharmacy/indents")[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(raiseIndentRequest.safeParse(req.body).success).toBe(true);
    expect(req.body).toEqual({ unitId: OPD.unit.id, note: null, lines: [{ itemId: ITEM_A.id, units: 60 }] });
    expect(await screen.findByText(/The indent is raised/)).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("offers neither button without the purchase or indent grants", async () => {
    mockApi(base(["pharmacy.stock.read"]));
    renderApp({ path: "/stores/below-reorder" });
    await screen.findByRole("table", { name: "Below reorder level" });
    expect(screen.queryByRole("button", { name: "Create purchase order" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Raise indent to main store" })).toBeNull();
    expect(screen.queryByLabelText(`Select ${ITEM_A.name}`)).toBeNull();
  });
});

describe("Reorder levels", () => {
  const open = async (levels, routes = {}, codes = PHARMACIST) => {
    const api = mockApi(base(codes, { "GET /pharmacy/reorder-levels?storeCode=MAIN": { body: levels }, "GET /pharmacy/store-items?q=zq": { body: itemsAnswer() }, ...routes }));
    const utils = renderApp({ path: "/stores/below-reorder" });
    await screen.findByRole("table", { name: "Below reorder level" });
    await utils.user.click(screen.getByRole("tab", { name: "Reorder levels" }));
    return { api, ...utils };
  };

  it("lists the levels, and sets one with the shared request (maximum not below the reorder level)", async () => {
    const { api, user } = await open(levelsAnswer([{}]), { "PUT /pharmacy/reorder-levels": { body: { level: levelsAnswer([{ reorderLevel: 50, maxLevel: 300 }]).levels[0] } } });
    const table = await screen.findByRole("table", { name: "Reorder levels" });
    expect(table.textContent).toContain(ITEM_A.name);
    expect(table.textContent).toContain("100");
    await user.type(screen.getByLabelText("Find the item"), "zq");
    await user.click(screen.getByRole("button", { name: "Search items" }));
    await user.click(await screen.findByRole("button", { name: `Add ${ITEM_A.name}` }));
    await user.type(screen.getByLabelText("Reorder level (units)"), "50");
    await user.type(screen.getByLabelText("Maximum level (units)"), "20");
    await user.click(screen.getByRole("button", { name: "Save levels" }));
    expect(await screen.findByText("The maximum level is below the reorder level")).toBeTruthy();
    expect(api.to("PUT", "/pharmacy/reorder-levels")).toHaveLength(0);
    await user.clear(screen.getByLabelText("Maximum level (units)"));
    await user.type(screen.getByLabelText("Maximum level (units)"), "300");
    await user.click(screen.getByRole("button", { name: "Save levels" }));
    await waitFor(() => expect(api.to("PUT", "/pharmacy/reorder-levels")).toHaveLength(1));
    const body = api.to("PUT", "/pharmacy/reorder-levels")[0].body;
    expect(body).toEqual({ storeCode: "MAIN", itemId: ITEM_A.id, reorderLevel: 50, maxLevel: 300 });
    expect(setReorderLevelRequest.safeParse(body).success).toBe(true);
    expect(await screen.findByText(`Levels saved for ${ITEM_A.name}.`)).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("Change fills the levels of a row; a refusal is in words", async () => {
    const { user } = await open(levelsAnswer([{}]), { "PUT /pharmacy/reorder-levels": { status: 409, body: { code: "store_not_countable", title: "x" } } });
    await user.click(await screen.findByRole("button", { name: `Change levels of ${ITEM_A.name}` }));
    expect(screen.getByLabelText("Reorder level (units)").value).toBe("100");
    await user.click(screen.getByRole("button", { name: "Save levels" }));
    expect(await screen.findByText(/in-transit store/)).toBeTruthy();
  });

  it("offers no setting when the server says you cannot", async () => {
    await open(levelsAnswer([{}], { set: false }), {}, ["pharmacy.stock.read"]);
    await screen.findByRole("table", { name: "Reorder levels" });
    expect(screen.queryByRole("button", { name: "Save levels" })).toBeNull();
    expect(screen.queryByLabelText("Find the item")).toBeNull();
    expect(screen.queryByRole("button", { name: /Change levels/ })).toBeNull();
  });
});
