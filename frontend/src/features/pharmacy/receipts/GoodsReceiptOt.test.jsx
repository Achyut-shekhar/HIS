// @vitest-environment jsdom
// Goods receipt into the OT store (slice 22): the Store choice appears when there is more than one store; the OPD
// pharmacy is the default; choosing the OT store searches every kind of item and sends storeId with the receipt.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { PARACETAMOL, PHARMACIST, uuid } from "../test-fixtures.js";
import { goodsReceiptRequest } from "@his/shared/contracts/pharmacy";
import { buildReceipt, newReceiptLine } from "./receipt-form.js";

const VENDOR = { id: uuid("e1"), name: "Zq Surgical Supplies", gstin: null };
const PLATE = { id: uuid("a5"), kind: "IMPLANT", code: "ZQ-PLATE8", name: "Zq locking plate 8-hole", unitWord: "piece", serialTracked: true };

function open(routes = {}) {
  const api = mockApi({
    "GET /auth/me": me(PHARMACIST),
    "GET /pharmacy/vendors": { body: { vendors: [VENDOR] } },
    "GET /pharmacy/goods-receipts": { body: { receipts: [] } },
    "GET /pharmacy/receipt-items?q=zq&storeCode=OPD_PHARMACY": { body: { items: [PARACETAMOL] } },
    "GET /pharmacy/receipt-items?q=zq&storeCode=OT": { body: { items: [PARACETAMOL, PLATE] } },
    "POST /pharmacy/goods-receipts": { status: 201, body: { receipt: { id: uuid("e9") } } },
    ...routes,
  });
  return { api, ...renderApp({ path: "/pharmacy/goods-receipts" }) };
}

describe("buildReceipt", () => {
  it("sends the store code, the OPD pharmacy when none is given", () => {
    const line = { ...newReceiptLine(PLATE), batchNo: "B1", expiryDate: "2028-01-31", packSize: "1", quantity: "5", mrp: "100", cost: "80" };
    const base = { vendorId: VENDOR.id, invoiceNo: "INV-1", invoiceDate: "2026-12-10", lines: [line] };
    expect(buildReceipt(base).body.storeCode).toBe("OPD_PHARMACY");
    expect(buildReceipt({ ...base, storeCode: "OT" }).body).toMatchObject({ storeCode: "OT", lines: [{ itemId: PLATE.id, quantity: 5, mrpPackPaise: 10000, costPackPaise: 8000 }] });
  });
});

describe("Goods receipt: the store", () => {
  it("offers the stores, starts on the OPD pharmacy (drug search only) and switches to every kind of item for the OT store", async () => {
    const { api, user } = open();
    expect(await screen.findByLabelText("Find a drug to add")).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText("Store", { selector: "input:not([type=hidden])" }).value).toBe("OPD pharmacy"));
    await user.click(screen.getByLabelText("Store", { selector: "input:not([type=hidden])" }));
    await user.click(await screen.findByRole("option", { name: "OT store" }));
    await user.type(await screen.findByLabelText("Find an item to add"), "zq");
    await user.click(screen.getByRole("button", { name: "Search items" }));
    expect(await screen.findByRole("button", { name: "Add Zq locking plate 8-hole" })).toBeTruthy();
    expect(screen.getByText(/implant, piece/)).toBeTruthy();
    expect(api.to("GET", "/pharmacy/receipt-items?q=zq&storeCode=OT")).toHaveLength(1);
    expect(api.to("GET", "/pharmacy/stores")).toHaveLength(0);
  });

  it("receives an implant into the OT store: storeCode in a body the shared contract accepts, units and paise as before", async () => {
    const { api, user } = open();
    await user.click(await screen.findByLabelText("Store", { selector: "input:not([type=hidden])" }));
    await user.click(await screen.findByRole("option", { name: "OT store" }));
    await user.click(screen.getByLabelText(/Vendor/, { selector: "input:not([type=hidden])" }));
    await user.click(await screen.findByRole("option", { name: VENDOR.name }));
    await user.type(screen.getByLabelText(/Invoice number/), "INV-9");
    await user.type(screen.getByLabelText(/Invoice date/), "2026-12-15");
    await user.type(screen.getByLabelText("Find an item to add"), "zq");
    await user.click(screen.getByRole("button", { name: "Search items" }));
    await user.click(await screen.findByRole("button", { name: "Add Zq locking plate 8-hole" }));
    const line = screen.getByRole("listitem", { name: /Receipt line/ });
    const t = "Zq locking plate 8-hole";
    await user.type(within(line).getByLabelText(`Batch number for ${t}`), "PL1");
    await user.type(within(line).getByLabelText(`Expiry date for ${t}`), "2029-12-31");
    await user.type(within(line).getByLabelText(`Pack size (units) for ${t}`), "1");
    await user.type(within(line).getByLabelText(`Quantity (units) for ${t}`), "4");
    await user.type(within(line).getByLabelText(`MRP per pack (rupees) for ${t}`), "12000");
    await user.type(within(line).getByLabelText(`Cost per pack (rupees) for ${t}`), "9000");
    await user.click(screen.getByRole("button", { name: "Save goods receipt" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/goods-receipts")).toHaveLength(1));
    expect(goodsReceiptRequest.safeParse(api.to("POST", "/pharmacy/goods-receipts")[0].body).success).toBe(true);
    expect(api.to("POST", "/pharmacy/goods-receipts")[0].body).toEqual({
      storeCode: "OT",
      vendorId: VENDOR.id,
      invoiceNo: "INV-9",
      invoiceDate: "2026-12-15",
      lines: [{ itemId: PLATE.id, batchNo: "PL1", expiryDate: "2029-12-31", packSize: 1, quantity: 4, mrpPackPaise: 1200000, costPackPaise: 900000 }],
    });
  });
});
