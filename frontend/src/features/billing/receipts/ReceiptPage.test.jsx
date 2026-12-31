// @vitest-environment jsdom
// A receipt: the slip with every field the spec names (number, date,
// patient, service, amount in figures and words, mode and reference,
// cashier), Print receipt and Print token, each printing only its slip.
import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { formatUhid } from "@his/shared/uhid";
import { RUPEE } from "../../../shared/rupees.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { CASHIER, DR_ONE, UHID, uuid, visitView, waitingVisit } from "../../opd/test-fixtures.js";

const VISIT = waitingVisit();
const RECEIPT = Object.freeze({
  id: uuid("e1"),
  receiptNo: "RC-2627-000001",
  createdAt: "2026-12-16T05:00:00.000Z",
  amountPaise: 125050,
  mode: "CARD",
  reference: "TXN 4471",
  patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" },
  visit: { id: VISIT.id, visitNo: VISIT.visitNo, serviceDate: "2026-12-16" },
  lines: [{ chargeId: uuid("c9"), serviceName: "Zq consultation, new", amountPaise: 125050 }],
  cashier: { displayName: "Zqcash Ier" },
  counterName: "OPD counter 1",
});
const PATH = `/billing/cashier/receipts/${RECEIPT.id}`;

function open({ receipt = RECEIPT, visit = VISIT, codes = CASHIER } = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET /billing/receipts/${RECEIPT.id}`]: { body: { receipt } },
    [`GET /opd/visits/${VISIT.id}`]: { body: { visit } },
  });
  return { api, ...renderApp({ path: PATH }) };
}

function stubPrint() {
  const printed = [];
  const print = vi.fn(() => printed.push(document.querySelector("body > .his-print-root")?.textContent ?? null));
  vi.stubGlobal("print", print);
  return { print, printed };
}

describe("ReceiptPage", () => {
  it("shows the receipt slip with every field, and the visit's token slip", async () => {
    open();
    const slip = await screen.findByRole("article", { name: "Receipt slip" });
    const text = slip.textContent;
    for (const part of [
      "Receipt",
      "RC-2627-000001",
      "16 Dec 2026, 10:30",
      "Qwertyu Asdfghj",
      formatUhid(UHID),
      VISIT.visitNo,
      `Zq consultation, new (${RUPEE}1,250.50)`,
      `${RUPEE}1,250.50`,
      "Rupees One Thousand Two Hundred Fifty and Fifty Paise Only",
      "Card, reference TXN 4471",
      "Zqcash Ier (OPD counter 1)",
    ]) {
      expect(text).toContain(part);
    }
    const token = await screen.findByRole("article", { name: "Token slip" });
    expect(within(token).getByLabelText("Token number").textContent).toBe("7");
    expect(token.textContent).toContain(DR_ONE.fullName);
    // Breadcrumbs: Cashier, by a fixed path.
    expect(within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", { name: "Cashier" }).getAttribute("href")).toBe("/billing/cashier");
  });

  it("Print receipt prints the receipt only; Print token the token only", async () => {
    const { print, printed } = stubPrint();
    const { user } = open();
    await screen.findByRole("article", { name: "Token slip" });
    await user.click(screen.getByRole("button", { name: "Print receipt" }));
    await user.click(screen.getByRole("button", { name: "Print token" }));
    expect(print).toHaveBeenCalledTimes(2);
    expect(printed[0]).toContain("RC-2627-000001");
    expect(printed[0]).not.toContain("OPD token");
    expect(printed[1]).toContain("OPD token");
    expect(printed[1]).not.toContain("RC-2627-000001");
    expect(document.querySelector("body > .his-print-root")).toBeNull();
  });

  it("a cash receipt has no reference; a visit without a token offers no Print token", async () => {
    open({ receipt: { ...RECEIPT, mode: "CASH", reference: null }, visit: visitView() });
    const slip = await screen.findByRole("article", { name: "Receipt slip" });
    expect(slip.textContent).toContain("Paid byCash");
    expect(slip.textContent).not.toContain("reference");
    expect(await screen.findByText("This visit has no token.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Print token" })).toBeNull();
  });

  it("an unknown receipt, or an address that is not one, says so", async () => {
    mockApi({ "GET /auth/me": me(CASHIER), [`GET /billing/receipts/${RECEIPT.id}`]: json(404, { code: "not_found", title: "Not found" }) });
    renderApp({ path: PATH });
    expect(await screen.findByText("There is no receipt at this address.")).toBeTruthy();
  });

  it("only for cashiers (billing.payment.collect)", async () => {
    mockApi({ "GET /auth/me": me(["patients.patient.read", "billing.tariff.read", "billing.charge.read"]) });
    renderApp({ path: PATH });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
  });
});
