// @vitest-environment jsdom
// The Dispense form: quantities pre-filled with the suggestion, on hand shown,
// a bounce with a reason, the request to the API's shape (no price, with an
// Idempotency-Key), insufficient stock on its line, and the dispense page after.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { DISPENSE_ID, LINE_1, LINE_2, PHARMACIST, PLAN, PRESCRIPTION_ID, UUID_V4, dispense } from "../test-fixtures.js";

const PATH = `/pharmacy/prescriptions/${PRESCRIPTION_ID}/dispense`;
const PLAN_URL = `GET /pharmacy/prescriptions/${PRESCRIPTION_ID}/dispense-plan`;
const POST = `/pharmacy/prescriptions/${PRESCRIPTION_ID}/dispenses`;

function open(routes = {}, codes = PHARMACIST) {
  const api = mockApi({ "GET /auth/me": me(codes), [PLAN_URL]: { body: PLAN }, ...routes });
  return { api, ...renderApp({ path: PATH }) };
}

describe("Dispense form", () => {
  it("shows each line with the doctor's instructions, on hand, and the suggested quantity", async () => {
    open();
    const first = await screen.findByRole("listitem", { name: /Line: Zq paracetamol/ });
    expect(within(first).getByText(/1 tablet three times a day for 3 days/)).toBeTruthy();
    expect(within(first).getByText("40")).toBeTruthy();
    expect(within(first).getByLabelText(/Quantity of Zq paracetamol/).value).toBe("9");
    const second = screen.getByRole("listitem", { name: /Line: Zq cefixime/ });
    expect(within(second).getByText("Schedule H1")).toBeTruthy();
    expect(within(second).getByLabelText(/Quantity of Zq cefixime/).value).toBe("");
    expect(screen.queryByText(/₹/)).toBeNull();
  });

  it("prepares with a quantity and a bounced line, sending no price, then opens the dispense", async () => {
    const { user, api } = open({
      [`POST ${POST}`]: { status: 201, body: { dispense: dispense() } },
      [`GET /pharmacy/dispenses/${DISPENSE_ID}`]: { body: { dispense: dispense() } },
    });
    const second = await screen.findByRole("listitem", { name: /Line: Zq cefixime/ });
    await user.click(within(second).getByLabelText("Bounce this line"));
    await user.click(within(second).getByLabelText(/Reason for bouncing/, { selector: "input:not([type=hidden])" }));
    await user.click(await screen.findByRole("option", { name: "Out of stock" }));
    await user.click(screen.getByRole("button", { name: "Prepare" }));
    await waitFor(() => expect(api.to("POST", POST)).toHaveLength(1));
    const req = api.to("POST", POST)[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body).toEqual({ lines: [{ prescriptionLineId: LINE_1, quantity: 9 }, { prescriptionLineId: LINE_2, bounce: { reason: "OUT_OF_STOCK" } }] });
    expect(await screen.findByRole("table", { name: "Medicines" })).toBeTruthy();
  });

  it("will not send a line with no quantity and no bounce", async () => {
    const { user, api } = open();
    await screen.findByRole("listitem", { name: /Line: Zq cefixime/ });
    await user.click(screen.getByRole("button", { name: "Prepare" }));
    expect(await screen.findByText("Enter the quantity in units (a whole number), or bounce the line")).toBeTruthy();
    expect(api.to("POST", POST)).toHaveLength(0);
  });

  it("says on the line how much is on hand when stock is insufficient", async () => {
    const { user } = open({
      [`POST ${POST}`]: { status: 409, body: { code: "insufficient_stock", title: "Not enough", prescriptionLineId: LINE_1, onHand: 4 } },
    });
    const first = await screen.findByRole("listitem", { name: /Line: Zq paracetamol/ });
    await user.click(within(screen.getByRole("listitem", { name: /Line: Zq cefixime/ })).getByLabelText("Bounce this line"));
    await user.click(screen.getByLabelText(/Reason for bouncing/, { selector: "input:not([type=hidden])" }));
    await user.click(await screen.findByRole("option", { name: "Out of stock" }));
    await user.click(screen.getByRole("button", { name: "Prepare" }));
    expect(await within(first).findByText("Only 4 on hand. Lower the quantity or bounce the line.")).toBeTruthy();
  });

  it("links to the dispense when the prescription already has one", async () => {
    open({ [PLAN_URL]: { body: { ...PLAN, dispense: { id: DISPENSE_ID, status: "PREPARED" } } } });
    expect(await screen.findByText("Already dispensed")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the dispense" }).getAttribute("href")).toBe(`/pharmacy/dispenses/${DISPENSE_ID}`);
    expect(screen.queryByRole("button", { name: "Prepare" })).toBeNull();
  });

  it("is closed to anyone without pharmacy.dispense", async () => {
    open({}, ["opd.prescription.read", "pharmacy.formulary.read"]);
    expect(await screen.findByText(/do not have access/)).toBeTruthy();
  });
});
