// @vitest-environment jsdom
// The refund request's payee (slice 25, SE20): for an ended stay the dialog asks who the refund is paid to (a name and a relation, both or neither);
// a stay in the ward asks nothing. The request body is checked against the shared schema; no amount is typed.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { refundRequestRequest } from "@his/shared/contracts/discharge";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, DESK, FINAL_ID, withFinal, account } from "./ip-bill-fixtures.js";

const AT = `/billing/admissions/${ADMISSION_ID}`;
const credit = (over = {}) => withFinal({ money: { ...account().money, balancePaise: 20000, duePaise: 0, creditPaise: 20000 }, ...over });

async function open(data, routes = {}) {
  const api = mockApi({ "GET /auth/me": me(DESK), [`GET ${AT}/bill`]: { body: { account: data } }, ...routes });
  const utils = renderApp({ path: `/billing/inpatient-bills/${ADMISSION_ID}` });
  await screen.findByLabelText("Charges so far");
  await utils.user.click(await screen.findByRole("button", { name: "Request refund" }));
  return { api, dialog: await screen.findByRole("dialog"), ...utils };
}

describe("the refund request's payee", () => {
  it("asks for no payee while the patient is in the ward", async () => {
    const { dialog } = await open(credit());
    expect(within(dialog).queryByLabelText("Paid to (name)")).toBeNull();
  });

  it("sends the payee's name and relation for an ended stay", async () => {
    const routes = { [`POST ${AT}/bill/refund-request`]: { status: 201, body: { refunds: [], approvalRequests: [] } } };
    const { api, dialog, user } = await open(credit({ status: "ENDED" }), routes);
    await user.type(within(dialog).getByLabelText("Paid to (name)"), "Ramesh Kumar");
    await user.type(within(dialog).getByLabelText("Relation to the patient"), "Son");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `${AT}/bill/refund-request`)).toHaveLength(1));
    const body = api.to("POST", `${AT}/bill/refund-request`)[0].body;
    expect(refundRequestRequest.parse(body)).toEqual({ finalBillId: FINAL_ID, note: null, payeeName: "Ramesh Kumar", payeeRelation: "Son" });
    expect(JSON.stringify(body)).not.toMatch(/amount|paise/i);
  });

  it("refuses a name without a relation before calling the server", async () => {
    const { api, dialog, user } = await open(credit({ status: "ENDED" }));
    await user.type(within(dialog).getByLabelText("Paid to (name)"), "Ramesh Kumar");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/Enter both the payee/)).toBeTruthy();
    expect(api.to("POST", `${AT}/bill/refund-request`)).toHaveLength(0);
  });

  it("says in words that a payee is needed when the server asks for one", async () => {
    const routes = { [`POST ${AT}/bill/refund-request`]: { status: 422, body: { code: "refund_payee_required", title: "x" } } };
    const { dialog, user } = await open(credit({ status: "ENDED" }), routes);
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/Enter the name of the relative the refund is paid to/)).toBeTruthy();
  });
});
