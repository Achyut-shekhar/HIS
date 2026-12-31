// @vitest-environment jsdom
// Pharmacy > Returns (slice 20, M9): the units back on the shelf and the units discarded add up to the units returned; a discard
// needs a reason. The request is validated against the shared contract.
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { checkReturnRequest } from "@his/shared/contracts/medication";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { medReturn, PHARMACIST_WARD, RETURN_ID } from "../medication/medication-fixtures.js";
import { checkBody } from "./return-form.js";

const LIST = (status) => `GET /pharmacy/medication-returns?status=${status}`;
const CHECK = `POST /pharmacy/medication-returns/${RETURN_ID}/check`;
const NAME = "Zq paracetamol 500 mg tablet";

function open(routes) {
  const api = mockApi({ "GET /auth/me": me(PHARMACIST_WARD), ...routes });
  return { api, ...renderApp({ path: "/pharmacy/returns" }) };
}

describe("checkBody", () => {
  const r = medReturn();
  it("needs the two numbers to add up to the units returned", () => {
    expect(checkBody(r, { restocked: "1", discarded: "1", discardReason: "" }).error).toMatch(/add up to the 4/);
    expect(checkBody(r, { restocked: "x", discarded: "0", discardReason: "" }).error).toMatch(/whole number/);
  });
  it("needs a reason exactly when some are discarded", () => {
    expect(checkBody(r, { restocked: "3", discarded: "1", discardReason: "" }).error).toMatch(/Say why/);
    expect(checkBody(r, { restocked: "3", discarded: "1", discardReason: "EXPIRED" }).body).toEqual({ version: 1, restocked: 3, discarded: 1, discardReason: "EXPIRED" });
    expect(checkBody(r, { restocked: "4", discarded: "0", discardReason: "EXPIRED" }).body.discardReason).toBeNull();
  });
});

describe("Returns", () => {
  it("checks a return and sends a discard reason only with discarded units", async () => {
    const { api, user } = open({
      [LIST("PENDING_CHECK")]: { body: { status: "PENDING_CHECK", rows: [medReturn()] } },
      [CHECK]: { body: { return: medReturn({ status: "CHECKED" }) } },
    });
    const restocked = await screen.findByLabelText(`Back on the shelf, ${NAME}`);
    expect(restocked.value).toBe("4");
    await user.clear(restocked);
    await user.type(restocked, "2");
    await user.click(screen.getByRole("button", { name: `Check return of ${NAME}` }));
    expect(await screen.findByText(/must add up to the 4 returned/)).toBeTruthy();
    const discarded = screen.getByLabelText(`Discarded, ${NAME}`);
    await user.clear(discarded);
    await user.type(discarded, "2");
    await user.click(screen.getByRole("button", { name: `Check return of ${NAME}` }));
    expect(await screen.findByText("Say why the discarded units are discarded")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText(`Why discarded, ${NAME}`), "OPENED");
    await user.click(screen.getByRole("button", { name: `Check return of ${NAME}` }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/medication-returns/${RETURN_ID}/check`)).toHaveLength(1));
    expect(checkReturnRequest.parse(api.to("POST", `/pharmacy/medication-returns/${RETURN_ID}/check`)[0].body)).toEqual({ version: 1, restocked: 2, discarded: 2, discardReason: "OPENED" });
  });

  it("everything back on the shelf sends no discard reason", async () => {
    const { api, user } = open({
      [LIST("PENDING_CHECK")]: { body: { status: "PENDING_CHECK", rows: [medReturn()] } },
      [CHECK]: { body: { return: medReturn({ status: "CHECKED" }) } },
    });
    await user.click(await screen.findByRole("button", { name: `Check return of ${NAME}` }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/medication-returns/${RETURN_ID}/check`)).toHaveLength(1));
    expect(checkReturnRequest.parse(api.to("POST", `/pharmacy/medication-returns/${RETURN_ID}/check`)[0].body)).toEqual({ version: 1, restocked: 4, discarded: 0, discardReason: null });
  });

  it("says an already checked return in words", async () => {
    const { user } = open({
      [LIST("PENDING_CHECK")]: { body: { status: "PENDING_CHECK", rows: [medReturn()] } },
      [CHECK]: { status: 409, body: { code: "return_already_checked", title: "Done" } },
    });
    await user.click(await screen.findByRole("button", { name: `Check return of ${NAME}` }));
    expect(await screen.findByText(/already checked on another screen/)).toBeTruthy();
  });

  it("the Checked tab shows what was done and the credit", async () => {
    const check = { restocked: 3, discarded: 1, discardReason: "DAMAGED", checkedBy: { staffId: "x", fullName: "Zq Pharmacist" }, checkedAt: "2026-12-18T06:00:00.000Z", creditPaise: 1200 };
    const { user } = open({
      [LIST("PENDING_CHECK")]: { body: { status: "PENDING_CHECK", rows: [] } },
      [LIST("CHECKED")]: { body: { status: "CHECKED", rows: [medReturn({ status: "CHECKED", check })] } },
    });
    await user.click(await screen.findByRole("tab", { name: "Checked" }));
    expect(await screen.findByText(/3 back on the shelf, 1 discarded \(Damaged\)/)).toBeTruthy();
    expect(screen.getByText("₹12.00")).toBeTruthy();
  });
});
