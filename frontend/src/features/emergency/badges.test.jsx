// @vitest-environment jsdom
// What the emergency case changes on the other desks, with the API faked at fetch() in the shapes the backend sends: the
// Emergency and Pay later badges on lab collection, imaging booking, the pharmacy hand-over list and page, the cashier's
// lists, and the admission desk's list and page. Care is never held for payment on an emergency case.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { CASHIER, DR_ONE, MEDICINE, UHID, uuid } from "../opd/test-fixtures.js";
import { DISPENSE_ID, PHARMACIST, dispense } from "../pharmacy/test-fixtures.js";
import { PATIENT_ID } from "./test-fixtures.js";

const PATIENT = { id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj", ageText: "40 y", sex: "FEMALE", ageEstimated: false };

describe("Lab collection", () => {
  const visit = (over = {}, test = {}) => ({
    encounterId: uuid("e1"),
    visitNo: "1234567897",
    serviceDate: "2026-12-17",
    patient: PATIENT,
    doctor: { fullName: null },
    emergency: true,
    tests: [{ orderItemId: uuid("a1"), name: "Zq complete blood count", container: "EDTA", priority: "URGENT", state: "READY", recollectReason: null, payLater: true, ...test }],
    ...over,
  });

  it("an unpaid emergency test shows Emergency and Pay later, and is collected without payment", async () => {
    const api = mockApi({
      "GET /auth/me": me(["lab.sample.collect"]),
      "POST /lab/collection/search": { body: { visits: [visit()], nextCursor: null } },
      [`POST /lab/visits/${uuid("e1")}/collect`]: { status: 201, body: { samples: [] } },
    });
    const { user } = renderApp({ path: "/lab/collection" });
    const card = await screen.findByLabelText("Visit of Qwertyu Asdfghj");
    expect(within(card).getByText("Emergency")).toBeTruthy();
    expect(within(card).getByText("Pay later")).toBeTruthy();
    expect(within(card).getByText(/No doctor yet/)).toBeTruthy();
    expect(within(card).getByLabelText("Zq complete blood count").hasAttribute("disabled")).toBe(false);
    await user.click(within(card).getByLabelText("Name and UHID confirmed with the patient"));
    await user.click(within(card).getByRole("button", { name: "Collect" }));
    await waitFor(() => expect(api.to("POST", `/lab/visits/${uuid("e1")}/collect`)).toHaveLength(1));
    expect(api.to("POST", `/lab/visits/${uuid("e1")}/collect`)[0].body.containers).toEqual([{ container: "EDTA", orderItemIds: [uuid("a1")] }]);
  });

  it("an unpaid OPD test is still held: greyed, not ticked", async () => {
    mockApi({
      "GET /auth/me": me(["lab.sample.collect"]),
      "POST /lab/collection/search": { body: { visits: [visit({ emergency: false, doctor: { fullName: "Dr Zqone Kxw" } }, { state: "WAITING_FOR_PAYMENT", payLater: false })], nextCursor: null } },
    });
    renderApp({ path: "/lab/collection" });
    const card = await screen.findByLabelText("Visit of Qwertyu Asdfghj");
    expect(within(card).queryByText("Emergency")).toBeNull();
    expect(within(card).queryByText("Pay later")).toBeNull();
    expect(within(card).getByLabelText("Zq complete blood count").hasAttribute("disabled")).toBe(true);
  });
});

describe("Radiology: to book", () => {
  const item = (over = {}) => ({
    orderItemId: uuid("b1"),
    encounterId: uuid("e1"),
    visitNo: "1234567897",
    serviceDate: "2026-12-17",
    serviceName: "Zq chest x-ray",
    modality: "XRAY",
    slotMinutes: 15,
    usesContrast: false,
    clinicalQuestion: "Rule out a fracture",
    priority: "URGENT",
    emergency: true,
    payLater: true,
    patient: PATIENT,
    doctor: { fullName: null },
    state: "WAITING_FOR_PAYMENT",
    contrast: null,
    cancelledBooking: null,
    missedBooking: null,
    ...over,
  });

  it("an unpaid emergency study shows Emergency and Pay later and can be booked", async () => {
    mockApi({ "GET /auth/me": me(["radiology.booking.manage"]), "POST /radiology/to-book/search": { body: { items: [item()], nextCursor: null } } });
    renderApp({ path: "/radiology/to-book" });
    const table = await screen.findByRole("table", { name: "Studies to book" });
    const row = within(table).getAllByRole("row")[1];
    expect(within(row).getByText("Emergency")).toBeTruthy();
    expect(within(row).getByText("Pay later")).toBeTruthy();
    expect(within(row).getByRole("button", { name: /^Book Zq chest x-ray/ })).toBeTruthy();
  });

  it("an unpaid OPD study waits for payment and cannot be booked", async () => {
    mockApi({ "GET /auth/me": me(["radiology.booking.manage"]), "POST /radiology/to-book/search": { body: { items: [item({ emergency: false, payLater: false, doctor: { fullName: "Dr Zqone Kxw" } })], nextCursor: null } } });
    renderApp({ path: "/radiology/to-book" });
    const table = await screen.findByRole("table", { name: "Studies to book" });
    const row = within(table).getAllByRole("row")[1];
    expect(within(row).queryByText("Pay later")).toBeNull();
    expect(within(row).queryByRole("button", { name: /^Book/ })).toBeNull();
  });
});

describe("Pharmacy", () => {
  it("the hand-over list puts the emergency dispense first with Emergency and Pay later", async () => {
    const row = (id, name, over = {}) => ({ id, version: 1, status: "PREPARED", preparedAt: "2026-12-17T05:00:00.000Z", patient: { uhid: UHID, fullName: name }, emergency: false, payment: { status: "DUE", amountPaise: 5000 }, ...over });
    mockApi({
      "GET /auth/me": me(PHARMACIST),
      "GET /pharmacy/dispenses?status=PREPARED": { body: { dispenses: [row(uuid("d7"), "Opdq Patient"), row(uuid("d8"), "Emergq Patient", { emergency: true })] } },
    });
    renderApp({ path: "/pharmacy/dispenses" });
    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("Emergq Patient");
    expect(within(rows[0]).getByText("Emergency")).toBeTruthy();
    expect(within(rows[0]).getByText("Pay later")).toBeTruthy();
    expect(rows[1].textContent).toContain("Opdq Patient");
    expect(within(rows[1]).queryByText("Pay later")).toBeNull();
    expect(within(rows[1]).getByText("Payment due")).toBeTruthy();
  });

  it("an unpaid emergency dispense is handed over at once, with the version", async () => {
    const url = `/pharmacy/dispenses/${DISPENSE_ID}`;
    const api = mockApi({
      "GET /auth/me": me(PHARMACIST),
      [`GET ${url}`]: { body: { dispense: dispense({ emergency: true }) } },
      [`POST ${url}/hand-over`]: { status: 200, body: { dispense: dispense({ emergency: true, status: "HANDED_OVER" }) } },
    });
    const { user } = renderApp({ path: url });
    const button = await screen.findByRole("button", { name: "Hand over" });
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(screen.getByText("Emergency")).toBeTruthy();
    expect(screen.getAllByText("Pay later").length).toBeGreaterThan(0);
    expect(screen.getByText(/care is never held for payment/)).toBeTruthy();
    expect(screen.queryByText("Waiting for payment")).toBeNull();
    await user.click(button);
    await waitFor(() => expect(api.to("POST", `${url}/hand-over`)).toHaveLength(1));
    expect(api.to("POST", `${url}/hand-over`)[0].body).toEqual({ version: 1 });
  });
});

describe("Cashier", () => {
  const TODAY = hospitalDate();
  const SESSION = { id: uuid("5a"), counterName: "OPD counter 1", businessDate: TODAY, status: "OPEN", version: 2, openingFloatPaise: 50000, openedAt: "2026-12-17T03:00:00.000Z", closedAt: null, totals: [{ mode: "CASH", count: 0, amountPaise: 0 }], expectedCashPaise: 50000, countedCashPaise: null, differenceReason: null };
  const FEE_ROW = {
    visitId: uuid("f1"),
    visitNo: "1234567897",
    serviceDate: TODAY,
    patient: { id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj" },
    doctor: { fullName: null },
    emergency: true,
    items: [],
    fee: { chargeId: uuid("c9"), name: "Emergency consultation", amountPaise: 30000, payablePaise: 30000, discount: null },
    totalDuePaise: 30000,
  };
  const open = (routes = {}) => {
    const api = mockApi({
      "GET /auth/me": me(CASHIER),
      "GET /billing/cashier-sessions/current": { body: { session: SESSION } },
      "GET /opd/dues": { body: { serviceDate: TODAY, dues: [] } },
      "GET /opd/order-dues": { body: { dues: [FEE_ROW], nextCursor: null } },
      "GET /pharmacy/medicine-dues": { body: { dues: [] } },
      ...routes,
    });
    return { api, ...renderApp({ path: "/billing/cashier" }) };
  };

  it("Orders due lists the emergency fee with the Emergency badge and 'No doctor yet'", async () => {
    open();
    const table = await screen.findByRole("table", { name: "Orders due" });
    expect(within(table).getByText("Emergency")).toBeTruthy();
    expect(within(table).getByText("No doctor yet")).toBeTruthy();
    expect(within(table).getAllByText("₹300.00").length).toBeGreaterThan(0);
  });

  it("Collect takes the emergency fee through the order payment with includeFee and no items", async () => {
    const pay = `/opd/visits/${FEE_ROW.visitId}/order-payment`;
    const receipt = { id: uuid("e1"), receiptNo: "RC-2627-000009", createdAt: "2026-12-17T05:00:00.000Z", amountPaise: 30000, mode: "CASH", reference: null, patient: FEE_ROW.patient, visit: { id: FEE_ROW.visitId, visitNo: FEE_ROW.visitNo, serviceDate: TODAY }, lines: [{ name: "Emergency consultation", amountPaise: 30000 }], cashier: { displayName: "Test Clerk" }, counterName: "OPD counter 1" };
    const { api, user } = open({ [`POST ${pay}`]: { status: 201, body: { receipt } } });
    await user.click(await screen.findByRole("button", { name: /^Collect/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /^Collect/ }));
    await waitFor(() => expect(api.to("POST", pay)).toHaveLength(1));
    const [call] = api.to("POST", pay);
    expect(call.body).toMatchObject({ orderItemIds: [], includeFee: true, mode: "CASH", expectedAmountPaise: 30000 });
    expect(call.headers["Idempotency-Key"]).toBeTruthy();
  });

  it("Medicines due shows the Emergency badge", async () => {
    open({ "GET /pharmacy/medicine-dues": { body: { dues: [{ dispenseId: uuid("d5"), visitNo: "1234567897", preparedAt: "2026-12-17T05:00:00.000Z", patient: FEE_ROW.patient, emergency: true, items: [{ name: "Zq paracetamol 500 mg tablet", quantity: 9, amountPaise: 2700 }], totalDuePaise: 2700 }] } } });
    const table = await screen.findByRole("table", { name: "Medicines due" });
    expect(within(table).getByText("Emergency")).toBeTruthy();
  });
});

describe("Admission desk", () => {
  const DESK = ["inpatient.admission_request.read", "inpatient.admission_request.handle"];
  const request = (id, source, over = {}) => ({
    id,
    version: 2,
    status: "REQUESTED",
    source,
    patient: PATIENT,
    department: { id: MEDICINE.id, name: "Medicine" },
    consultant: { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName },
    wardType: "ICU",
    urgency: "URGENT",
    diagnosis: { code: null, text: "Head injury" },
    requestedAt: "2026-12-17T04:00:00.000Z",
    waitingMinutes: 20,
    note: null,
    ...over,
  });

  it("the list has a Source column: Emergency for an emergency admission, OPD for the others", async () => {
    mockApi({ "GET /auth/me": me(DESK), "GET /inpatient/admission-requests?status=REQUESTED": { body: { requests: [request(uuid("a1"), "EMERGENCY"), request(uuid("a2"), "OPD", { urgency: "ROUTINE" })] } } });
    renderApp({ path: "/inpatient/admission-requests" });
    const table = await screen.findByRole("table", { name: "Admission requests" });
    expect(within(table).getByText("Source")).toBeTruthy();
    const rows = within(table).getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("Emergency")).toBeTruthy();
    expect(within(rows[1]).getByText("OPD")).toBeTruthy();
    expect(within(rows[1]).queryByText("Emergency")).toBeNull();
  });

  it("the request page shows the Emergency badge and the Source field", async () => {
    const id = uuid("a1");
    mockApi({ "GET /auth/me": me(DESK), [`GET /inpatient/admission-requests/${id}`]: { body: { request: request(id, "EMERGENCY") } } });
    renderApp({ path: `/inpatient/admission-requests/${id}` });
    expect(await screen.findByText("Source")).toBeTruthy();
    expect(screen.getAllByText("Emergency").length).toBeGreaterThanOrEqual(2);
  });
});
