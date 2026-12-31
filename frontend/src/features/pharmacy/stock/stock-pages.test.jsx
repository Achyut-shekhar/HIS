// @vitest-environment jsdom
// Stock, Near expiry, Bounces, the two registers and To hand over: each reads
// its list, shows the API's fields and says so when there is nothing.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { CEFIXIME, DISPENSE_ID, PARACETAMOL, PATIENT, PHARMACIST, UHID, uuid } from "../test-fixtures.js";

const TODAY = hospitalDate();
const go = (path, routes) => {
  const api = mockApi({ "GET /auth/me": me(PHARMACIST), ...routes });
  return { api, ...renderApp({ path }) };
};

describe("Stock", () => {
  it("lists drugs with batches, expiry, on hand and MRP", async () => {
    go("/pharmacy/stock", {
      "GET /pharmacy/stock": {
        body: {
          items: [
            { item: PARACETAMOL, onHand: 40, batches: [{ batchNo: "ZQB1", expiryDate: "2027-08-31", onHand: 40, packSize: 10, mrpPackPaise: 3050 }] },
            { item: CEFIXIME, onHand: 0, batches: [] },
          ],
        },
      },
    });
    const table = await screen.findByRole("table", { name: "Stock" });
    expect(within(table).getByText(/ZQB1: expires 31 Aug 2027, 40 on hand/)).toBeTruthy();
    expect(within(table).getByText("₹30.50")).toBeTruthy();
    expect(within(table).getByText("Schedule H1")).toBeTruthy();
    expect(within(table).getByText("No stock")).toBeTruthy();
  });

  it("searches on Search, not on every key", async () => {
    const { user, api } = go("/pharmacy/stock", { "GET /pharmacy/stock": { body: { items: [] } }, "GET /pharmacy/stock?q=zq": { body: { items: [] } } });
    await screen.findByText("No drug matches.");
    await user.type(screen.getByLabelText("Search by drug name or code"), "zq");
    expect(api.to("GET", "/pharmacy/stock?q=zq")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("No drug matches.");
    expect(api.to("GET", "/pharmacy/stock?q=zq")).toHaveLength(1);
  });
});

describe("Near expiry", () => {
  it("marks soon and expired batches", async () => {
    go("/pharmacy/near-expiry", {
      "GET /pharmacy/near-expiry": {
        body: {
          days: 180,
          batches: [
            { item: CEFIXIME, batchNo: "ZQC0", expiryDate: "2026-12-01", onHand: 5, expired: true },
            { item: PARACETAMOL, batchNo: "ZQB2", expiryDate: "2027-04-01", onHand: 20, expired: false },
          ],
        },
      },
    });
    const table = await screen.findByRole("table", { name: "Near expiry" });
    expect(within(table).getByText("Expired")).toBeTruthy();
    expect(within(table).getByText("Expires soon")).toBeTruthy();
    expect(screen.getByText(/within 180 days/)).toBeTruthy();
  });
});

describe("Bounces", () => {
  it("shows today's bounces with reason and prescriber", async () => {
    go("/pharmacy/bounces", {
      [`GET /pharmacy/bounces?date=${TODAY}`]: {
        body: {
          date: TODAY,
          bounces: [{ at: "2026-12-16T05:00:00.000Z", item: CEFIXIME, reason: "OUT_OF_STOCK", note: null, prescriber: { fullName: "Dr Zqone Kxw" }, patient: { uhid: UHID } }],
        },
      },
    });
    const table = await screen.findByRole("table", { name: "Bounces" });
    expect(within(table).getByText("Out of stock")).toBeTruthy();
    expect(within(table).getByText("Dr Zqone Kxw")).toBeTruthy();
  });
});

describe("Registers", () => {
  const row = { at: "2026-12-16T05:00:00.000Z", patient: { uhid: UHID, fullName: PATIENT.fullName }, prescriber: { fullName: "Dr Zqone Kxw", registrationNo: "ZQ-1234" }, item: CEFIXIME, batchNo: "ZQC1", quantity: 6, dispensedBy: "Test Pharmacist" };
  it.each([
    ["h1", "/pharmacy/registers/h1", "H1 register"],
    ["narcotic", "/pharmacy/registers/narcotic", "Narcotic register"],
  ])("the %s register lists its rows", async (kind, path, title) => {
    go(path, { [`GET /pharmacy/registers/${kind}?from=${TODAY}&to=${TODAY}`]: { body: { rows: [row] } } });
    const table = await screen.findByRole("table", { name: title });
    expect(within(table).getByText("Reg. ZQ-1234")).toBeTruthy();
    expect(within(table).getByText("ZQC1")).toBeTruthy();
  });

  it("a cancelled line is labelled with its reason", async () => {
    const cancelled = { ...row, batchNo: "ZQX9", cancelled: true, cancelledAt: "2026-12-16T06:00:00.000Z", cancelReason: "Wrong patient" };
    go("/pharmacy/registers/h1", { [`GET /pharmacy/registers/h1?from=${TODAY}&to=${TODAY}`]: { body: { rows: [{ ...row, cancelled: false, cancelledAt: null, cancelReason: null }, cancelled] } } });
    const table = await screen.findByRole("table", { name: "H1 register" });
    expect(within(table).getAllByText(/^Cancelled/)).toHaveLength(1);
    expect(within(table).getByText(/Wrong patient/)).toBeTruthy();
  });

  it("the narcotic register needs pharmacy.register.read", async () => {
    mockApi({ "GET /auth/me": me(["pharmacy.stock.read"]) });
    renderApp({ path: "/pharmacy/registers/narcotic" });
    expect(await screen.findByText(/do not have access/)).toBeTruthy();
  });
});

describe("ST-P1: patient registers need pharmacy.register.read", () => {
  it.each(["/pharmacy/bounces", "/pharmacy/implants"])("%s is closed to a stock-only (stores) holder", async (path) => {
    mockApi({ "GET /auth/me": me(["pharmacy.stock.read"]) });
    renderApp({ path });
    expect(await screen.findByText(/do not have access/)).toBeTruthy();
  });
});

describe("To hand over", () => {
  it("lists prepared dispenses with their payment status and opens one", async () => {
    go("/pharmacy/dispenses", {
      "GET /pharmacy/dispenses?status=PREPARED": {
        body: {
          dispenses: [
            { id: DISPENSE_ID, version: 1, status: "PREPARED", preparedAt: "2026-12-16T05:00:00.000Z", patient: { uhid: UHID, fullName: PATIENT.fullName }, payment: { status: "PAID", amountPaise: 11700 } },
            { id: uuid("d2"), version: 1, status: "PREPARED", preparedAt: "2026-12-16T05:05:00.000Z", patient: { uhid: UHID, fullName: "Zxcvbn Mnbvcx" }, payment: { status: "DUE", amountPaise: 500 } },
          ],
        },
      },
    });
    const table = await screen.findByRole("table", { name: "Dispenses to hand over" });
    expect(within(table).getByText("Paid")).toBeTruthy();
    expect(within(table).getByText("Payment due")).toBeTruthy();
    expect(within(table).getByRole("link", { name: "Open dispense of Qwertyu Asdfghj" }).getAttribute("href")).toBe(`/pharmacy/dispenses/${DISPENSE_ID}`);
  });
});
