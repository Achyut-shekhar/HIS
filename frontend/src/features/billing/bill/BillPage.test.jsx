// @vitest-environment jsdom
// The OPD bill: lines (a cancelled order as a reversal), receipts, totals that
// show what is still due, Print bill; open to the cashier and billing roles,
// closed to everyone else.
import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { BILLING_EXECUTIVE, CASHIER, DR_ONE, FRONT_OFFICE, UHID, uuid } from "../../opd/test-fixtures.js";

const VISIT = uuid("f1");
const BILL = {
  visit: {
    visitNo: "9876501",
    serviceDate: "2026-12-16",
    patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" },
    doctor: DR_ONE,
    department: { id: uuid("d1"), name: "Medicine" },
    payer: { kind: "CASH", priceListName: "Cash", reference: null },
  },
  lines: [
    { chargeId: uuid("c1"), kind: "CONSULTATION", name: "Zq consultation, new", entryType: "CHARGE", amountPaise: 50000, serviceDate: "2026-12-16", paid: { receiptNo: "RC-2627-000001" } },
    { chargeId: uuid("c2"), kind: "ORDER", name: "Zq complete blood count", entryType: "CHARGE", amountPaise: 35000, serviceDate: "2026-12-16", paid: null },
    { chargeId: uuid("c3"), kind: "ORDER", name: "Zq chest x-ray", entryType: "CHARGE", amountPaise: 60000, serviceDate: "2026-12-16", paid: null },
    { chargeId: uuid("c3"), kind: "ORDER", name: "Zq chest x-ray", entryType: "REVERSAL", amountPaise: 60000, serviceDate: "2026-12-16", paid: null },
  ],
  receipts: [{ id: uuid("e1"), receiptNo: "RC-2627-000001", createdAt: "2026-12-16T05:00:00.000Z", mode: "CASH", amountPaise: 50000 }],
  totals: { chargedPaise: 145000, reversedPaise: 60000, paidPaise: 50000, duePaise: 35000, panelPaise: 0 },
};

function open(codes, extra = {}) {
  mockApi({ "GET /auth/me": me(codes), [`GET /opd/visits/${VISIT}/bill`]: { body: BILL }, ...extra });
  return renderApp({ path: `/opd/visits/${VISIT}/bill` });
}

describe("BillPage", () => {
  it("shows lines, the reversal, receipts and what is still due, and prints", async () => {
    const printSpy = vi.fn();
    window.print = printSpy;
    const { user } = open(CASHIER);
    const charges = await screen.findByRole("table", { name: "Charges" });
    expect(within(charges).getAllByText("Zq chest x-ray")).toHaveLength(2);
    expect(within(charges).getByText("Cancelled (reversed)")).toBeTruthy();
    const receipts = screen.getByRole("table", { name: "Receipts" });
    expect(within(receipts).getByRole("link", { name: "RC-2627-000001" }).getAttribute("href")).toBe(`/billing/cashier/receipts/${uuid("e1")}`);
    const totals = screen.getByLabelText("Totals");
    expect(within(totals).getByText("₹350.00")).toBeTruthy(); // still due
    await user.click(screen.getByRole("button", { name: "Print bill" }));
    expect(printSpy).toHaveBeenCalled();
  });

  it("opens for a billing role that only reads charges (no receipt link)", async () => {
    open(BILLING_EXECUTIVE);
    const receipts = await screen.findByRole("table", { name: "Receipts" });
    expect(within(receipts).queryByRole("link")).toBeNull();
  });

  it("is closed to front office", async () => {
    open(FRONT_OFFICE);
    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
  });

  it("says there is no bill for an unknown visit", async () => {
    open(CASHIER, { [`GET /opd/visits/${VISIT}/bill`]: { status: 404, body: { code: "not_found", title: "Not found" } } });
    expect(await screen.findByText(/There is no bill at this address/)).toBeTruthy();
  });
});
