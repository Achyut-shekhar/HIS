// @vitest-environment jsdom
// The pharmacy's medication screens (slice 20): Medicine orders (verify, reject, high alert and the second check), Ward dispensing
// (pre-filled quantity, one batch per line, Dispense, labels with a Code 128 barcode, REPRINT, cancel a line) and the Review of the
// high-alert second check. Requests are validated against the shared contracts; the fakes answer in the header's shapes.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  cancelDispenseLineRequest,
  labelPrintRequest,
  rejectMedicationOrderRequest,
  verifyMedicationOrderRequest,
  wardDispenseRequest,
} from "@his/shared/contracts/medication";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import {
  ADMISSION_ID,
  APPROVAL_ID,
  BATCH_2,
  dispenseLine,
  HIGH_ALERT_ITEM,
  labelPrint,
  LINE_ID,
  medOrder,
  NO_VERIFICATION,
  ORDER_ID,
  PHARMACIST_WARD,
  pharmacyRow,
  UUID_V4,
  wardOrder,
  wardPage,
} from "./medication-fixtures.js";

const ORDERS = (tab) => `GET /pharmacy/medication-orders?tab=${tab}`;
const rows = (tab, list) => ({ [ORDERS(tab)]: { body: { tab, rows: list } } });
const VERIFY = `POST /pharmacy/medication-orders/${ORDER_ID}/verify`;
const REJECT = `POST /pharmacy/medication-orders/${ORDER_ID}/reject`;

function open(path, routes = {}, codes = PHARMACIST_WARD) {
  const api = mockApi({ "GET /auth/me": me(codes), "GET /approvals/inbox": { body: { data: [], total: 0 } }, ...routes });
  return { api, ...renderApp({ path }) };
}

describe("Medicine orders", () => {
  it("lists what a pharmacist needs: patient, ward and bed, allergies, order, checks, overrides and other active orders", async () => {
    const order = medOrder({
      checks: {
        allergy: { result: "MATCH", substances: ["paracetamol"], overrideReason: "Tolerated before" },
        dose: { result: "OUT_OF_RANGE", dailyDose: 5000, rule: { minSingle: 250, maxSingle: 1000, maxDaily: 4000, unit: "MG" }, overrideReason: "Adult 110 kg" },
        interactions: [{ otherOrderId: "x", otherItemName: "Zq ibuprofen", interactionId: "y", severity: "MAJOR", advice: "Higher bleeding risk.", overrideReason: "Monitored" }],
        interactionSet: { version: 1, status: "PROVISIONAL", provisional: true },
      },
    });
    open("/pharmacy/medicine-orders", rows("verify", [pharmacyRow({ order })]));
    const card = await screen.findByLabelText("Order of Qwertyu Asdfghj");
    expect(within(card).getByText(/Medical ward, bed M-04/)).toBeTruthy();
    expect(within(card).getByText(/Allergies: penicillin \(rash\)/)).toBeTruthy();
    expect(within(card).getByText("1 tablet, Oral, TDS for 3 days")).toBeTruthy();
    expect(within(card).getByText(/doctor's reason: Tolerated before/)).toBeTruthy();
    expect(within(card).getByText(/doctor's reason: Adult 110 kg/)).toBeTruthy();
    expect(within(card).getByText(/Major interaction/)).toBeTruthy();
    expect(within(card).getByLabelText("Other active orders").textContent).toContain("Zq ibuprofen 400 mg tablet");
    expect(screen.getByText(/provisional interaction list/)).toBeTruthy();
  });

  it("Verify sends the version the pharmacist read", async () => {
    const { api, user } = open("/pharmacy/medicine-orders", { ...rows("verify", [pharmacyRow()]), [VERIFY]: { body: { order: medOrder({ status: "VERIFIED" }) } } });
    await user.click(await screen.findByRole("button", { name: "Verify order of Qwertyu Asdfghj" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/medication-orders/${ORDER_ID}/verify`)).toHaveLength(1));
    expect(verifyMedicationOrderRequest.parse(api.to("POST", `/pharmacy/medication-orders/${ORDER_ID}/verify`)[0].body)).toEqual({ version: 3 });
  });

  it("a high-alert order shows HIGH ALERT and, once verified, says it went to a second check", async () => {
    const order = medOrder({ item: HIGH_ALERT_ITEM });
    const { user } = open("/pharmacy/medicine-orders", {
      ...rows("verify", [pharmacyRow({ order })]),
      [VERIFY]: { body: { order: medOrder({ item: HIGH_ALERT_ITEM, status: "AWAITING_SECOND_CHECK" }), approvalId: APPROVAL_ID } },
    });
    const card = await screen.findByLabelText("Order of Qwertyu Asdfghj");
    expect(within(card).getByText("HIGH ALERT")).toBeTruthy();
    await user.click(within(card).getByRole("button", { name: "Verify order of Qwertyu Asdfghj" }));
    expect(await screen.findByText(/sent for a second check by a different pharmacist/)).toBeTruthy();
  });

  it("Reject needs a reason and sends it with the version", async () => {
    const { api, user } = open("/pharmacy/medicine-orders", { ...rows("verify", [pharmacyRow()]), [REJECT]: { body: { order: medOrder({ status: "REJECTED" }) } } });
    await user.click(await screen.findByRole("button", { name: "Reject order of Qwertyu Asdfghj" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Reject order" }));
    expect(await within(dialog).findByText("Say why the order is rejected")).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Why is it rejected/), "Dose too high for age");
    await user.click(within(dialog).getByRole("button", { name: "Reject order" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/medication-orders/${ORDER_ID}/reject`)).toHaveLength(1));
    expect(rejectMedicationOrderRequest.parse(api.to("POST", `/pharmacy/medication-orders/${ORDER_ID}/reject`)[0].body)).toEqual({ version: 3, reason: "Dose too high for age" });
  });

  it("a stale order is refused in words", async () => {
    const { user } = open("/pharmacy/medicine-orders", {
      ...rows("verify", [pharmacyRow()]),
      [VERIFY]: { status: 409, body: { code: "order_state_changed", title: "Changed" } },
    });
    await user.click(await screen.findByRole("button", { name: "Verify order of Qwertyu Asdfghj" }));
    expect(await screen.findByText(/This order has changed/)).toBeTruthy();
  });

  it("Second checks: another pharmacist opens the approval; the first verifier is told to wait", async () => {
    const waiting = medOrder({
      item: HIGH_ALERT_ITEM,
      status: "AWAITING_SECOND_CHECK",
      verification: { ...NO_VERIFICATION, verifiedBy: { staffId: "x", fullName: "Zq Pharmacist" }, verifiedAt: "2026-12-18T04:00:00.000Z" },
    });
    const { user } = open("/pharmacy/medicine-orders", {
      ...rows("verify", []),
      ...rows("second-check", [
        pharmacyRow({ order: waiting, approvalId: APPROVAL_ID, youCanSecondCheck: true }),
        pharmacyRow({ order: { ...waiting, id: "00000000-0000-4000-8000-0000000000f1" }, approvalId: APPROVAL_ID, youCanSecondCheck: false }),
      ]),
    });
    await user.click(await screen.findByRole("tab", { name: "Second checks" }));
    const cards = await screen.findAllByLabelText("Order of Qwertyu Asdfghj");
    expect(within(cards[0]).getByText(/First checked by Zq Pharmacist/)).toBeTruthy();
    expect(within(cards[0]).getByRole("link", { name: "Open second check of Qwertyu Asdfghj" }).getAttribute("href")).toBe(`/approvals/${APPROVAL_ID}`);
    expect(within(cards[1]).getByText(/Waiting for a different pharmacist/)).toBeTruthy();
    expect(within(cards[1]).queryByRole("link")).toBeNull();
  });

  it("Rejected today shows the reason the pharmacist gave and no actions", async () => {
    const rejected = medOrder({
      status: "REJECTED",
      verification: { ...NO_VERIFICATION, rejectedBy: { staffId: "x", fullName: "Zq Pharmacist" }, rejectedAt: "2026-12-18T04:10:00.000Z", rejectionReason: "Wrong strength" },
    });
    const { user } = open("/pharmacy/medicine-orders", { ...rows("verify", []), ...rows("rejected", [pharmacyRow({ order: rejected, youCanVerify: false })]) });
    await user.click(await screen.findByRole("tab", { name: "Rejected today" }));
    expect(await screen.findByText(/Wrong strength/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Verify order/ })).toBeNull();
  });

  it("is closed without the verify permission", async () => {
    open("/pharmacy/medicine-orders", rows("verify", []), ["pharmacy.dispense"]);
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Medicine orders" })).toBeNull());
  });
});

describe("Ward dispensing", () => {
  const PAGE = `/pharmacy/ward-dispensing/${ADMISSION_ID}`;
  const READ = `GET /pharmacy/ward-dispensing/${ADMISSION_ID}`;
  const dispensed = (lines = [dispenseLine()]) => ({
    status: 201,
    body: { dispense: { id: "00000000-0000-4000-8000-0000000000d1", dispenseNo: "WD-0001", admissionId: ADMISSION_ID, dispensedAt: "2026-12-18T04:00:00.000Z", dispensedBy: { staffId: "x", fullName: "Zq" }, lines } },
  });
  const TITLE = "Zq paracetamol 500 mg tablet (Zqcalpol)";

  it("lists admissions with verified orders and their supply", async () => {
    open("/pharmacy/ward-dispensing", {
      "GET /pharmacy/ward-dispensing": {
        body: {
          rows: [
            {
              admissionId: ADMISSION_ID,
              ipNo: "IP-0001",
              patient: { id: "p", uhid: "20260000012", fullName: "Qwertyu Asdfghj", ageText: "40 y", sex: "FEMALE" },
              ward: { id: "w", name: "Medical ward" },
              bed: { id: "b", code: "M-04" },
              orders: [{ orderId: ORDER_ID, itemName: "Zq insulin 100 IU/ml injection", highAlert: true, frequency: "BD", supplied: 10, given: 4, returned: 0, unitsLeft: 6, coversNext24h: true }],
            },
          ],
        },
      },
    });
    const table = await screen.findByRole("table", { name: "Patients to dispense to" });
    expect(within(table).getByText("HIGH ALERT")).toBeTruthy();
    expect(within(table).getByText(/supplied 10, given 4, returned 0, left 6/)).toBeTruthy();
    expect(within(table).getByText("Covers the next 24 hours")).toBeTruthy();
    expect(within(table).getByRole("link", { name: "Open ward dispensing of Qwertyu Asdfghj" }).getAttribute("href")).toBe(`/pharmacy/ward-dispensing/${ADMISSION_ID}`);
  });

  it("pre-fills the quantity, takes one batch per line, and posts without a price, with an Idempotency-Key", async () => {
    const { api, user } = open(PAGE, { [READ]: { body: wardPage() }, "POST /pharmacy/ward-dispenses": dispensed() });
    const qty = await screen.findByLabelText(`Quantity of ${TITLE}`);
    expect(qty.value).toBe("3");
    await user.selectOptions(screen.getByLabelText(`Batch of ${TITLE}`), BATCH_2);
    await user.clear(qty);
    await user.type(qty, "5");
    await user.click(screen.getByRole("button", { name: "Dispense" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/ward-dispenses")).toHaveLength(1));
    const call = api.to("POST", "/pharmacy/ward-dispenses")[0];
    expect(wardDispenseRequest.parse(call.body)).toEqual({ admissionId: ADMISSION_ID, lines: [{ orderId: ORDER_ID, quantity: 5, batchId: BATCH_2 }] });
    expect(JSON.stringify(call.body)).not.toMatch(/price|paise/i);
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByText("Dispensed (WD-0001)")).toBeTruthy();
  });

  it("leaves the quantity empty for an injection and refuses a bad number", async () => {
    const inj = wardOrder({ order: medOrder({ item: HIGH_ALERT_ITEM, status: "VERIFIED", frequency: "BD" }), prefillQuantity: null });
    const { api, user } = open(PAGE, { [READ]: { body: wardPage([inj]) } });
    const qty = await screen.findByLabelText(/Quantity of Zq insulin/);
    expect(qty.value).toBe("");
    await user.click(screen.getByRole("button", { name: "Dispense" }));
    expect(await screen.findByText("Enter a quantity on at least one line.")).toBeTruthy();
    await user.type(qty, "1.5");
    await user.click(screen.getByRole("button", { name: "Dispense" }));
    expect(await screen.findByText("Enter a whole number of units (1 or more)")).toBeTruthy();
    expect(api.to("POST", "/pharmacy/ward-dispenses")).toHaveLength(0);
  });

  it("splits a quantity over two lines, each with its own batch", async () => {
    const { api, user } = open(PAGE, { [READ]: { body: wardPage() }, "POST /pharmacy/ward-dispenses": dispensed([]) });
    await screen.findByLabelText(`Quantity of ${TITLE}`);
    await user.click(screen.getByRole("button", { name: `Add a line for ${TITLE}` }));
    await user.type(await screen.findByLabelText(`Quantity of ${TITLE} line 2`), "2");
    await user.selectOptions(screen.getByLabelText(`Batch of ${TITLE} line 2`), BATCH_2);
    await user.click(screen.getByRole("button", { name: "Dispense" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/ward-dispenses")).toHaveLength(1));
    expect(wardDispenseRequest.parse(api.to("POST", "/pharmacy/ward-dispenses")[0].body).lines).toEqual([
      { orderId: ORDER_ID, quantity: 3, batchId: null },
      { orderId: ORDER_ID, quantity: 2, batchId: BATCH_2 },
    ]);
  });

  it("says insufficient stock in words on the line", async () => {
    const { user } = open(PAGE, {
      [READ]: { body: wardPage() },
      "POST /pharmacy/ward-dispenses": { status: 409, body: { code: "insufficient_stock", title: "No stock", orderId: ORDER_ID, onHand: 2 } },
    });
    await screen.findByLabelText(`Quantity of ${TITLE}`);
    await user.click(screen.getByRole("button", { name: "Dispense" }));
    expect(await screen.findByText(/Not enough in that batch \(2 on hand\)/)).toBeTruthy();
  });

  it("prints a label with a Code 128 barcode and marks a second print REPRINT", async () => {
    const PRINTS = `POST /pharmacy/ward-dispense-lines/${LINE_ID}/label-prints`;
    const { api, user } = open(PAGE, {
      [READ]: { body: wardPage([wardOrder({ lines: [dispenseLine()] })]) },
      [PRINTS]: [{ status: 201, body: { label: labelPrint() } }, { status: 201, body: { label: labelPrint({ reprint: true }) } }],
    });
    const seen = [];
    window.print = () => {
      const root = document.querySelector(".his-print-root [aria-label='Medicine label']");
      seen.push({ text: root?.textContent ?? "", svg: Boolean(root?.querySelector("svg[aria-label='Barcode of the label code ABCDEFGH23']")) });
    };
    await user.click(await screen.findByRole("button", { name: "Print label ABCDEFGH23" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    const first = api.to("POST", `/pharmacy/ward-dispense-lines/${LINE_ID}/label-prints`)[0];
    expect(labelPrintRequest.parse(first.body)).toEqual({});
    expect(first.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(seen[0].svg).toBe(true);
    for (const part of ["Qwertyu Asdfghj", "IP-0001", "Zq paracetamol (Zqcalpol) 500 mg tablet", "Dose 1 tablet", "TDS", "Batch ZQB1", "Quantity 9", "ABCDEFGH23"]) expect(seen[0].text).toContain(part);
    expect(seen[0].text).not.toContain("REPRINT");
    expect(seen[0].text).not.toContain("HIGH ALERT");
    await user.click(await screen.findByRole("button", { name: /Print label ABCDEFGH23|Reprint label ABCDEFGH23/ }));
    await waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1].text).toContain("REPRINT");
  });

  it("a high-alert label says HIGH ALERT", async () => {
    const { user } = open(PAGE, {
      [READ]: { body: wardPage([wardOrder({ lines: [dispenseLine()] })]) },
      [`POST /pharmacy/ward-dispense-lines/${LINE_ID}/label-prints`]: { status: 201, body: { label: labelPrint({ highAlert: true }) } },
    });
    let text = "";
    window.print = () => {
      text = document.querySelector(".his-print-root")?.textContent ?? "";
    };
    await user.click(await screen.findByRole("button", { name: "Print label ABCDEFGH23" }));
    await waitFor(() => expect(text).toContain("HIGH ALERT"));
  });

  it("cancels a line with a reason, and only where no dose was charted", async () => {
    const CANCEL = `POST /pharmacy/ward-dispense-lines/${LINE_ID}/cancel`;
    const used = dispenseLine({ id: "00000000-0000-4000-8000-0000000000c9", labelCode: "ZZZZZZZZ22", given: 2 });
    const { api, user } = open(PAGE, {
      [READ]: { body: wardPage([wardOrder({ lines: [dispenseLine(), used] })]) },
      [CANCEL]: { body: { line: dispenseLine({ cancelled: { at: "x", by: { staffId: "x", fullName: "Zq" }, reason: "Wrong batch" } }) } },
    });
    expect(await screen.findAllByRole("button", { name: /^Cancel line/ })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Cancel line ABCDEFGH23" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel line" }));
    expect(await within(dialog).findByText("Say why the line is cancelled")).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Why is it cancelled/), "Wrong batch");
    await user.click(within(dialog).getByRole("button", { name: "Cancel line" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/ward-dispense-lines/${LINE_ID}/cancel`)).toHaveLength(1));
    expect(cancelDispenseLineRequest.parse(api.to("POST", `/pharmacy/ward-dispense-lines/${LINE_ID}/cancel`)[0].body)).toEqual({ reason: "Wrong batch" });
  });

  it("is closed without the ward dispense permission", async () => {
    open(PAGE, { [READ]: { body: wardPage() } }, ["pharmacy.dispense"]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Dispense" })).toBeNull());
  });
});

describe("High-alert second check (the approval's Review)", () => {
  const request = (o = {}) => ({
    id: APPROVAL_ID,
    kind: "pharmacy.high_alert_check",
    title: "High-alert medicine check",
    summary: "Zq insulin for a patient in Medical ward",
    status: "PENDING",
    requestedAt: "2026-12-18T04:00:00.000Z",
    requestedBy: { id: "00000000-0000-4000-8000-0000000000e1", displayName: "Zq Pharmacist" },
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    mine: false,
    canDecide: true,
    blockedBy: null,
    payloadHash: "ab".repeat(32),
    detail: {
      order: medOrder({ item: HIGH_ALERT_ITEM, status: "AWAITING_SECOND_CHECK" }),
      patient: { fullName: "Qwertyu Asdfghj", uhid: "20260000012", ageText: "40 y", sex: "FEMALE" },
      ipNo: "IP-0001",
      ward: { name: "Medical ward" },
      bed: { code: "M-04" },
      allergies: { reviewed: true, noKnownAllergies: true, items: [] },
      firstCheckedBy: { fullName: "Zq Pharmacist" },
      firstCheckedAt: "2026-12-18T04:00:00.000Z",
    },
    ...o,
  });
  const GET = `GET /approvals/${APPROVAL_ID}`;

  it("shows the patient, the medicine, the order, the checks and who checked first, and approves with the hash", async () => {
    const { api, user } = open(`/approvals/${APPROVAL_ID}`, {
      [GET]: { body: { request: request() } },
      [`POST /approvals/${APPROVAL_ID}/approve`]: { body: { request: request({ status: "APPROVED", canDecide: false }), result: {} } },
    });
    expect(await screen.findByText("HIGH ALERT")).toBeTruthy();
    expect(screen.getByText("Zq insulin 100 IU/ml injection")).toBeTruthy();
    expect(screen.getByText(/Medical ward, bed M-04/)).toBeTruthy();
    expect(screen.getByText(/Zq Pharmacist at/)).toBeTruthy();
    expect(screen.getByText("No known allergies")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.type(await screen.findByRole("textbox", { name: /Note|Why are you rejecting/ }), "Checked against the chart");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("Approved.")).toBeTruthy();
    expect(api.to("POST", `/approvals/${APPROVAL_ID}/approve`)[0].body).toEqual({ expectedPayloadHash: "ab".repeat(32), note: "Checked against the chart" });
  });

  it("warns when the order was stopped meanwhile", async () => {
    const r = request();
    open(`/approvals/${APPROVAL_ID}`, { [GET]: { body: { request: { ...r, detail: { ...r.detail, stale: "order_stopped" } } } } });
    expect(await screen.findByText(/stopped after the first check/)).toBeTruthy();
  });
});
