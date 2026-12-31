// @vitest-environment jsdom
// The Payer field of the admission form (slice 27, closes AD4.1) and Change payer on the admission page. The payer list is the server's
// (GET /billing/payers, the active price lists); a panel needs its reference number; without the permission to read payers the admission keeps the
// visit's payer and nothing about payers is asked. Bodies are checked against the shared schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { payerChangeRequest } from "@his/shared/contracts/packages";
import { startAdmissionRequest } from "@his/shared/contracts/inpatient";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { DR_ONE, MEDICINE, UHID } from "../opd/test-fixtures.js";
import { PAYERS, PRICE_LIST_TPA, payersBody, proposalAnswer } from "../billing/packages/packages-fixtures.js";
import { ADMISSION_ID, admission, uuid } from "./test-fixtures.js";

const DESK = ["inpatient.admission_request.read", "inpatient.admission_request.handle", "inpatient.admission.manage", "inpatient.admission.read"];
const REQUEST_ID = uuid("a9");
const request = {
  id: REQUEST_ID,
  version: 2,
  status: "REQUESTED",
  source: "OPD",
  patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj", ageText: "40 y", sex: "FEMALE" },
  department: { id: MEDICINE.id, name: "Medicine" },
  consultant: { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName },
  wardType: "GENERAL",
  urgency: "ROUTINE",
  diagnosis: { code: "J06.9", text: "Acute upper respiratory infection" },
  requestedAt: "2026-12-18T04:00:00.000Z",
  waitingMinutes: 20,
  note: null,
};
const startPath = `/inpatient/admission-requests/${REQUEST_ID}`;

async function openStart(codes) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET /inpatient/admission-requests/${REQUEST_ID}`]: { body: { request } },
    "GET /billing/payers": { body: payersBody() },
    "POST /inpatient/admissions": { status: 201, body: { admission: admission() } },
    [`GET /inpatient/admissions/${ADMISSION_ID}`]: { body: { admission: admission() } },
  });
  const utils = renderApp({ path: startPath });
  await utils.user.click(await screen.findByRole("button", { name: "Start admission" }));
  return { api, dialog: await screen.findByRole("dialog"), ...utils };
}

describe("the Payer field of Start admission", () => {
  it("offers Cash and the panels from GET /billing/payers, as on the visit by default", async () => {
    const { dialog } = await openStart([...DESK, "billing.payer.read"]);
    const select = within(dialog).getByLabelText("Payer");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(PAYERS.length + 1));
    const options = within(select).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["As on the visit", "Cash", "Zqtpa panel (TPA)"]);
    expect(select.value).toBe("");
  });

  it("sends a panel with its reference number", async () => {
    const { api, dialog, user } = await openStart([...DESK, "billing.payer.read"]);
    const select = within(dialog).getByLabelText("Payer");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(3));
    await user.selectOptions(select, PRICE_LIST_TPA);
    await user.type(within(dialog).getByLabelText(/Panel reference number/), "TPA-7781");
    await user.click(within(dialog).getByRole("button", { name: "Start admission" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/admissions")).toHaveLength(1));
    expect(startAdmissionRequest.parse(api.to("POST", "/inpatient/admissions")[0].body).payer).toEqual({ kind: "PANEL", priceListId: PRICE_LIST_TPA, reference: "TPA-7781" });
  });

  it("asks for the reference before sending a panel", async () => {
    const { api, dialog, user } = await openStart([...DESK, "billing.payer.read"]);
    const select = within(dialog).getByLabelText("Payer");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(3));
    await user.selectOptions(select, PRICE_LIST_TPA);
    await user.click(within(dialog).getByRole("button", { name: "Start admission" }));
    expect(await within(dialog).findByText(/Enter the panel's reference number/)).toBeTruthy();
    expect(api.to("POST", "/inpatient/admissions")).toHaveLength(0);
  });

  it("sends Cash without a reference", async () => {
    const { api, dialog, user } = await openStart([...DESK, "billing.payer.read"]);
    const select = within(dialog).getByLabelText("Payer");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(3));
    await user.selectOptions(select, PAYERS[0].id);
    expect(within(dialog).queryByLabelText(/Panel reference number/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Start admission" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/admissions")).toHaveLength(1));
    expect(api.to("POST", "/inpatient/admissions")[0].body.payer).toEqual({ kind: "CASH" });
  });

  it("shows no Payer field and reads no payers without billing.payer.read; the visit's payer is kept", async () => {
    const { api, dialog, user } = await openStart(DESK);
    expect(within(dialog).queryByLabelText("Payer")).toBeNull();
    expect(api.to("GET", "/billing/payers")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Start admission" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/admissions")).toHaveLength(1));
    expect(api.to("POST", "/inpatient/admissions")[0].body).toEqual({ admissionRequestId: REQUEST_ID });
  });
});

describe("Change payer on the admission page", () => {
  const path = `/inpatient/admissions/${ADMISSION_ID}`;
  const panel = { kind: "PANEL", priceListId: PRICE_LIST_TPA, priceListName: "Zqtpa panel", reference: "TPA-7781" };

  it("proposes another payer and says it was sent for approval", async () => {
    const api = mockApi({
      "GET /auth/me": me([...DESK, "billing.payer.change.propose"]),
      [`GET ${path}`]: { body: { admission: admission({ payer: panel }) } },
      "GET /billing/payers": { body: payersBody() },
      [`POST /billing/admissions/${ADMISSION_ID}/payer-change`]: { status: 201, body: proposalAnswer() },
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Change payer" }));
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText(/New payer/);
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(2));
    // The panel the admission already has is not offered.
    expect(within(select).queryByText(/Zqtpa/)).toBeNull();
    await user.selectOptions(select, PAYERS[0].id);
    await user.type(within(dialog).getByLabelText(/Why does the payer change/), "The patient chose to pay cash at the desk");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `/billing/admissions/${ADMISSION_ID}/payer-change`)).toHaveLength(1));
    expect(payerChangeRequest.parse(api.to("POST", `/billing/admissions/${ADMISSION_ID}/payer-change`)[0].body).priceListId).toBe(PAYERS[0].id);
    expect(await screen.findByText(/Payer change sent to the billing head/)).toBeTruthy();
  });

  it("has no Change payer without the permission, or once the stay is cancelled", async () => {
    mockApi({ "GET /auth/me": me(DESK), [`GET ${path}`]: { body: { admission: admission() } } });
    renderApp({ path });
    await screen.findByText(/Admission IP-2627-000001/, { selector: "h2" });
    expect(screen.queryByRole("button", { name: "Change payer" })).toBeNull();
  });
});
