// @vitest-environment jsdom
// The dispense page: batches, expiry and amounts; Hand over only once paid (or
// panel or free); Cancel with a reason while unpaid; the pharmacy slip.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { DISPENSE_ID, PHARMACIST, UUID_V4, dispense } from "../test-fixtures.js";

const URL = `/pharmacy/dispenses/${DISPENSE_ID}`;

function open(d, routes = {}) {
  const api = mockApi({ "GET /auth/me": me(PHARMACIST), [`GET ${URL}`]: { body: { dispense: d } }, ...routes });
  return { api, ...renderApp({ path: URL }) };
}

describe("Dispense page", () => {
  it("shows the lines with batch, expiry and amounts, and the payment status", async () => {
    open(dispense());
    const table = await screen.findByRole("table", { name: "Medicines" });
    expect(within(table).getByText(/ZQB1, expires 31 Aug 2027 \(9\)/)).toBeTruthy();
    expect(within(table).getByText("₹27.00")).toBeTruthy();
    expect(screen.getByLabelText("Total amount").textContent).toBe("₹117.00");
    expect(screen.getAllByText("Payment due").length).toBeGreaterThan(0);
  });

  it("keeps Hand over off while payment is due", async () => {
    open(dispense());
    const button = await screen.findByRole("button", { name: "Hand over" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Waiting for payment")).toBeTruthy();
  });

  it.each(["PAID", "PANEL", "FREE"])("turns Hand over on when payment is %s, and sends the version", async (status) => {
    const { user, api } = open(dispense({ payment: { status, amountPaise: 11700, receiptId: null } }), {
      [`POST ${URL}/hand-over`]: { status: 200, body: { dispense: dispense({ status: "HANDED_OVER" }) } },
    });
    const button = await screen.findByRole("button", { name: "Hand over" });
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    await user.click(button);
    await waitFor(() => expect(api.to("POST", `${URL}/hand-over`)).toHaveLength(1));
    expect(api.to("POST", `${URL}/hand-over`)[0].body).toEqual({ version: 1 });
  });

  it("says payment_due in words when the server refuses", async () => {
    const { user } = open(dispense({ payment: { status: "PAID", amountPaise: 11700, receiptId: null } }), {
      [`POST ${URL}/hand-over`]: { status: 409, body: { code: "payment_due", title: "Due" } },
    });
    await user.click(await screen.findByRole("button", { name: "Hand over" }));
    expect(await screen.findByText(/the medicines are not paid yet/)).toBeTruthy();
  });

  it("cancels with a reason, sending the reason and the version", async () => {
    const { user, api } = open(dispense(), { [`POST ${URL}/cancel`]: { status: 200, body: { dispense: dispense({ status: "CANCELLED" }) } } });
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel dispense" }));
    expect(await within(dialog).findByText("Say why the dispense is cancelled")).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Why is it cancelled/), "Patient will not pay");
    await user.click(within(dialog).getByRole("button", { name: "Cancel dispense" }));
    await waitFor(() => expect(api.to("POST", `${URL}/cancel`)).toHaveLength(1));
    expect(api.to("POST", `${URL}/cancel`)[0].body).toEqual({ version: 1, reason: "Patient will not pay" });
  });

  it("lists bounced lines with their reason, and offers no actions once handed over", async () => {
    open(dispense({ status: "HANDED_OVER", payment: { status: "PAID", amountPaise: 11700, receiptId: null }, bounces: [{ item: { code: "ZQ-X", name: "Zq amoxicillin", strength: "250 mg", form: "CAPSULE" }, reason: "PATIENT_DECLINED", note: "too costly" }] }));
    const bounced = await screen.findByLabelText("Bounced lines");
    expect(within(bounced).getByText(/Patient declined \(too costly\)/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hand over" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("prints the pharmacy slip with drug, batch, expiry, quantity and amount", async () => {
    window.print = () => {};
    const { user } = open(dispense());
    await screen.findByRole("table", { name: "Medicines" });
    let slipSeen = false;
    window.print = () => {
      slipSeen = Boolean(document.querySelector(".his-print-root [aria-label='Pharmacy slip']")?.textContent.includes("Batch ZQC1, expires 31 Mar 2027"));
    };
    await user.click(screen.getByRole("button", { name: "Print pharmacy slip" }));
    expect(slipSeen).toBe(true);
    expect(UUID_V4.test(DISPENSE_ID)).toBe(true);
  });
});
