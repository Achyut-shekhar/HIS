// @vitest-environment jsdom
// Goods receipt: vendor and invoice, a drug found and added, batch, expiry,
// pack size, quantity, MRP and cost in rupees sent as paise, with an
// Idempotency-Key; the server's refusals in words; the recent receipts list.
import { describe, expect, it } from "vitest";
import { goodsReceiptRequest } from "@his/shared/contracts/pharmacy";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { PARACETAMOL, PHARMACIST, UUID_V4, uuid } from "../test-fixtures.js";

const VENDOR = { id: uuid("e1"), name: "Zq Pharma Distributors", gstin: "ZQGSTIN0001" };
const RECENT = { id: uuid("e5"), vendor: { name: VENDOR.name }, invoiceNo: "INV-77", invoiceDate: "2026-12-10", receivedAt: "2026-12-16T04:00:00.000Z", lineCount: 2, totalCostPaise: 123456 };

function open(routes = {}, codes = PHARMACIST) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    "GET /pharmacy/vendors": { body: { vendors: [VENDOR] } },
    "GET /pharmacy/goods-receipts": { body: { receipts: [RECENT] } },
    "GET /pharmacy/receipt-items?q=zq&storeCode=OPD_PHARMACY": { body: { items: [PARACETAMOL] } },
    ...routes,
  });
  return { api, ...renderApp({ path: "/pharmacy/goods-receipts" }) };
}

async function fillOne(user) {
  await user.click(await screen.findByLabelText(/Vendor/, { selector: "input:not([type=hidden])" }));
  await user.click(await screen.findByRole("option", { name: VENDOR.name }));
  await user.type(screen.getByLabelText(/Invoice number/), "INV-88");
  await user.type(screen.getByLabelText(/Invoice date/), "2026-12-15");
  await user.type(screen.getByLabelText("Find a drug to add"), "zq");
  await user.click(screen.getByRole("button", { name: "Search drugs" }));
  await user.click(await screen.findByRole("button", { name: "Add Zq paracetamol 500 mg tablet" }));
  const line = screen.getByRole("listitem", { name: /Receipt line/ });
  await user.type(within(line).getByLabelText("Batch number for Zq paracetamol 500 mg tablet"), "ZQB9");
  await user.type(within(line).getByLabelText("Expiry date for Zq paracetamol 500 mg tablet"), "2027-12-31");
  await user.type(within(line).getByLabelText("Pack size (units) for Zq paracetamol 500 mg tablet"), "10");
  await user.type(within(line).getByLabelText("Quantity (units) for Zq paracetamol 500 mg tablet"), "100");
  await user.type(within(line).getByLabelText("MRP per pack (rupees) for Zq paracetamol 500 mg tablet"), "30.50");
  await user.type(within(line).getByLabelText("Cost per pack (rupees) for Zq paracetamol 500 mg tablet"), "22");
}

describe("Goods receipt", () => {
  it("lists the recent receipts", async () => {
    open();
    const table = await screen.findByRole("table", { name: "Goods receipts" });
    expect(within(table).getByText("Zq Pharma Distributors")).toBeTruthy();
    expect(within(table).getByText("₹1,234.56")).toBeTruthy();
  });

  it("sends the receipt with paise and an Idempotency-Key, then reads the list again", async () => {
    const { user, api } = open({ "POST /pharmacy/goods-receipts": { status: 201, body: { receipt: { id: uuid("e9") } } } });
    await fillOne(user);
    await user.click(screen.getByRole("button", { name: "Save goods receipt" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/goods-receipts")).toHaveLength(1));
    const req = api.to("POST", "/pharmacy/goods-receipts")[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(goodsReceiptRequest.safeParse(req.body).success).toBe(true);
    expect(req.body).toEqual({
      storeCode: "OPD_PHARMACY",
      vendorId: VENDOR.id,
      invoiceNo: "INV-88",
      invoiceDate: "2026-12-15",
      lines: [{ itemId: PARACETAMOL.id, batchNo: "ZQB9", expiryDate: "2027-12-31", packSize: 10, quantity: 100, mrpPackPaise: 3050, costPackPaise: 2200 }],
    });
    expect(await screen.findByText("Goods receipt saved")).toBeTruthy();
    await waitFor(() => expect(api.to("GET", "/pharmacy/goods-receipts").length).toBeGreaterThan(1));
  });

  it("Enter in the drug search searches and does not try to save the receipt (the search card is not a form inside the receipt's form)", async () => {
    const { user, api } = open();
    await user.type(await screen.findByLabelText("Find a drug to add"), "zq{Enter}");
    expect(await screen.findByRole("button", { name: "Add Zq paracetamol 500 mg tablet" })).toBeTruthy();
    expect(api.to("GET", "/pharmacy/receipt-items?q=zq&storeCode=OPD_PHARMACY")).toHaveLength(1);
    expect(screen.queryByText(/Choose the vendor/)).toBeNull(); // the receipt's own form was not submitted
    expect(api.to("POST", "/pharmacy/goods-receipts")).toHaveLength(0);
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("will not send a form with a missing batch or a badly typed price", async () => {
    const { user, api } = open();
    await fillOne(user);
    const line = screen.getByRole("listitem", { name: /Receipt line/ });
    await user.clear(within(line).getByLabelText("Batch number for Zq paracetamol 500 mg tablet"));
    await user.clear(within(line).getByLabelText("MRP per pack (rupees) for Zq paracetamol 500 mg tablet"));
    await user.type(within(line).getByLabelText("MRP per pack (rupees) for Zq paracetamol 500 mg tablet"), "30,50");
    await user.click(screen.getByRole("button", { name: "Save goods receipt" }));
    expect(await within(line).findByText("Enter the batch number")).toBeTruthy();
    expect(within(line).getByText(/Write the amount in rupees/)).toBeTruthy();
    expect(api.to("POST", "/pharmacy/goods-receipts")).toHaveLength(0);
  });

  it("says too_close_to_expiry and batch_mismatch in words", async () => {
    const { user } = open({
      "POST /pharmacy/goods-receipts": [
        { status: 422, body: { code: "too_close_to_expiry", title: "Too close" } },
        { status: 409, body: { code: "batch_mismatch", title: "Mismatch" } },
      ],
    });
    await fillOne(user);
    await user.click(screen.getByRole("button", { name: "Save goods receipt" }));
    expect(await screen.findByText(/expires within 90 days of today/)).toBeTruthy();
    // Changing the form is another attempt.
    await user.type(screen.getByLabelText("Find a drug to add"), "x");
    await user.click(screen.getByRole("button", { name: "Save goods receipt" }));
    expect(await screen.findByText(/already in stock with a different expiry date, pack size or MRP/)).toBeTruthy();
  });

  it("needs the receipt grant and the drug search", async () => {
    open({}, ["pharmacy.stock.read"]);
    expect(await screen.findByText(/do not have access/)).toBeTruthy();
  });
});
