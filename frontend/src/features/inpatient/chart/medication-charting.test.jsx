// @vitest-environment jsdom
// The nurse's medicine charting (slice 20, Inpatient care 5 and Pharmacy 9): Give with the wristband scan then the label
// scan, the server's refusals in words (wrong patient, wrong medicine, wrong time, no units left), the scan override, Hold,
// Refused, Close missed dose, Entered in error, Return medicines, and My ward's per-patient doses and two lists. The API is
// faked at fetch(); the requests are checked against the shared schemas. No price may appear on any of these screens.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { hospitalDate } from "@his/shared/dates";
import { administerMedicationRequest, medicationEnteredInErrorRequest, medicationReturnRequest } from "@his/shared/contracts/medication";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { board, tile, bedRef, PAT } from "../test-fixtures.js";
import { ADMISSION_ID, CONSULTANT, UNIT_ID, chart, uuid } from "./chart-fixtures.js";
import { CEFTRIAXONE, MED_NURSE_CODES, PARACETAMOL, assertOrderShape, checks, medOrder, medications, record, slot } from "./medication-fixtures.js";
import { WARD_POLL_MS } from "./chart.queries.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const AT = `/inpatient/admissions/${ADMISSION_ID}`;
const CHART = `${AT}/chart`;
const ADMINISTER = (id) => `/inpatient/medication-orders/${id}/administrations`;
const NURSE_CAN = { writeRound: false, placeOrders: false, recordObservations: true, review: false, amendableNoteIds: [] };
const PRICE = /₹|\bRs\.?\s?\d|price|paise|\bMRP\b|rupee/i;
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+05:30`).toISOString();
const TODAY = () => hospitalDate();
const verifiedOrder = (over = {}) =>
  medOrder({ status: "VERIFIED", youCan: { stop: false, change: false, administer: true, return: true }, supply: { supplied: 6, given: 0, returned: 0, unitsLeft: 6, coversNext24h: true, lines: [{ lineId: uuid("1a01"), labelCode: "ABCDEFGH23", quantity: 6, batchNo: "B1", expiry: "2027-06-30", dispensedAt: "2026-12-18T03:00:00.000Z", cancelled: false, unitsLeft: 6 }] }, ...over });

function open({ orders, routes = {}, codes = MED_NURSE_CODES } = {}) {
  for (const o of orders) assertOrderShape(o);
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET ${CHART}`]: { body: { chart: chart({ youCan: NURSE_CAN }) } },
    [`GET ${AT}/observations`]: { body: { observations: [], dueAt: null, overdue: false, needsReview: false } },
    [`GET ${AT}/medications`]: { body: medications(orders) },
    ...routes,
  });
  return { api, ...renderApp({ path: CHART }) };
}
const openTab = async (user) => user.click(await screen.findByRole("tab", { name: "Medicines" }));

function dueOrder(over = {}) {
  const t = TODAY();
  return verifiedOrder({ slots: [slot(at(t, "09:00"), "OVERDUE"), slot(at(t, "21:00"), "DUE")], ...over });
}
const slotChip = (hhmm) => screen.getByLabelText(new RegExp(`^${hhmm} `));

describe("Give", () => {
  it("scans the wristband then the label (Enter after each), sends both codes with a key, and shows no price", async () => {
    const order = dueOrder();
    const { user, api } = open({ orders: [order], routes: { [`POST ${ADMINISTER(order.id)}`]: { status: 201, body: { administration: record(), order } } } });
    await openTab(user);
    await screen.findByLabelText("Medicine order: Zqceftri 1 g injection");
    expect(document.body.textContent).not.toMatch(PRICE);
    await user.click(within(slotChip("09:00")).getByRole("button", { name: /^Give / }));
    await user.type(screen.getByLabelText(/Scan the wristband/), "12345678901{Enter}");
    await user.type(screen.getByLabelText(/Scan the medicine label/), "abcdefgh23{Enter}");
    await waitFor(() => expect(api.to("POST", ADMINISTER(order.id))).toHaveLength(1));
    const call = api.to("POST", ADMINISTER(order.id))[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(administerMedicationRequest.parse(call.body)).toMatchObject({ outcome: "GIVEN", scheduledFor: order.slots[0].scheduledFor, wristbandCode: "12345678901", labelCode: "abcdefgh23", scanOverrideReason: null, timingReason: null });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Chart as given" })).toBeNull());
  });

  it("says Wrong patient and clears both scans; the server's words are shown, nothing is overridable", async () => {
    const order = dueOrder();
    const { user } = open({ orders: [order], routes: { [`POST ${ADMINISTER(order.id)}`]: { status: 409, body: { code: "wrong_patient", title: "x" } } } });
    await openTab(user);
    await user.click(within(await waitFor(() => slotChip("09:00"))).getByRole("button", { name: /^Give / }));
    await user.type(screen.getByLabelText(/Scan the wristband/), "99999999999{Enter}");
    await user.type(screen.getByLabelText(/Scan the medicine label/), "ABCDEFGH23{Enter}");
    expect(await screen.findByText(/Wrong patient\. This wristband or label belongs to someone else/)).toBeTruthy();
    expect(screen.getByLabelText(/Scan the wristband/).value).toBe("");
    expect(screen.getByLabelText(/Scan the medicine label/).value).toBe("");
    expect(screen.getByText(/cannot be overridden/)).toBeTruthy();
  });

  it("says when the medicine is not for this order", async () => {
    const order = dueOrder();
    const { user } = open({ orders: [order], routes: { [`POST ${ADMINISTER(order.id)}`]: { status: 409, body: { code: "wrong_medicine", title: "x" } } } });
    await openTab(user);
    await user.click(within(await waitFor(() => slotChip("09:00"))).getByRole("button", { name: /^Give / }));
    await user.type(screen.getByLabelText(/Scan the wristband/), "12345678901{Enter}");
    await user.type(screen.getByLabelText(/Scan the medicine label/), "ZZZZZZZZZZ{Enter}");
    expect(await screen.findByText(/This medicine is not for this order/)).toBeTruthy();
  });

  it("wrong time asks for Given early or Given late and a note, then charts with them (and the same attempt key is not reused for a changed body)", async () => {
    const order = dueOrder();
    const { user, api } = open({
      orders: [order],
      routes: {
        [`POST ${ADMINISTER(order.id)}`]: [
          { status: 409, body: { code: "wrong_time", title: "x", reason: "LATE" } },
          { status: 201, body: { administration: record(), order } },
        ],
      },
    });
    await openTab(user);
    await user.click(within(await waitFor(() => slotChip("09:00"))).getByRole("button", { name: /^Give / }));
    await user.type(screen.getByLabelText(/Scan the wristband/), "12345678901{Enter}");
    await user.type(screen.getByLabelText(/Scan the medicine label/), "ABCDEFGH23{Enter}");
    expect(await screen.findByText(/This dose is past its time/)).toBeTruthy();
    expect(screen.getByLabelText("Timing").value).toBe("GIVEN_LATE");
    await user.click(screen.getByRole("button", { name: "Chart as given" }));
    expect(await screen.findByText("Add a note for the timing")).toBeTruthy();
    expect(api.to("POST", ADMINISTER(order.id))).toHaveLength(1);
    await user.type(screen.getByLabelText(/Timing note/), "Patient was in X-ray");
    await user.click(screen.getByRole("button", { name: "Chart as given" }));
    await waitFor(() => expect(api.to("POST", ADMINISTER(order.id))).toHaveLength(2));
    const [first, second] = api.to("POST", ADMINISTER(order.id));
    expect(administerMedicationRequest.parse(second.body)).toMatchObject({ timingReason: "GIVEN_LATE", timingNote: "Patient was in X-ray" });
    expect(first.headers["Idempotency-Key"]).not.toBe(second.headers["Idempotency-Key"]);
  });

  it("an early dose offers Given early", async () => {
    const order = dueOrder();
    const { user } = open({ orders: [order], routes: { [`POST ${ADMINISTER(order.id)}`]: { status: 409, body: { code: "wrong_time", title: "x", reason: "EARLY" } } } });
    await openTab(user);
    await user.click(within(await waitFor(() => slotChip("21:00"))).getByRole("button", { name: /^Give / }));
    await user.type(screen.getByLabelText(/Scan the wristband/), "12345678901{Enter}");
    await user.type(screen.getByLabelText(/Scan the medicine label/), "ABCDEFGH23{Enter}");
    expect(await screen.findByText(/This dose is not due yet/)).toBeTruthy();
    expect(screen.getByLabelText("Timing").value).toBe("GIVEN_EARLY");
  });

  it("says when no units are left on the label", async () => {
    const order = dueOrder();
    const { user } = open({ orders: [order], routes: { [`POST ${ADMINISTER(order.id)}`]: { status: 409, body: { code: "no_units_left", title: "x" } } } });
    await openTab(user);
    await user.click(within(await waitFor(() => slotChip("09:00"))).getByRole("button", { name: /^Give / }));
    await user.type(screen.getByLabelText(/Scan the wristband/), "12345678901{Enter}");
    await user.type(screen.getByLabelText(/Scan the medicine label/), "ABCDEFGH23{Enter}");
    expect(await screen.findByText("No units left on this label.")).toBeTruthy();
  });

  it("without both scans it says so and sends nothing; a scan override needs a note and sends no codes", async () => {
    const order = dueOrder();
    const { user, api } = open({ orders: [order], routes: { [`POST ${ADMINISTER(order.id)}`]: { status: 201, body: { administration: record(), order } } } });
    await openTab(user);
    await user.click(within(await waitFor(() => slotChip("09:00"))).getByRole("button", { name: /^Give / }));
    await user.click(screen.getByRole("button", { name: "Chart as given" }));
    expect(await screen.findByText("Scan the wristband and the medicine label, or say why you cannot")).toBeTruthy();
    expect(api.to("POST", ADMINISTER(order.id))).toHaveLength(0);
    await user.selectOptions(screen.getByLabelText("Cannot scan?"), "WRISTBAND_UNREADABLE");
    expect(screen.queryByLabelText(/Scan the wristband/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Chart as given" }));
    expect(await screen.findByText("Add a note: how was the patient or the medicine checked?")).toBeTruthy();
    await user.type(screen.getByLabelText(/How was the patient and the medicine checked/), "Name and date of birth asked");
    await user.click(screen.getByRole("button", { name: "Chart as given" }));
    await waitFor(() => expect(api.to("POST", ADMINISTER(order.id))).toHaveLength(1));
    expect(administerMedicationRequest.parse(api.to("POST", ADMINISTER(order.id))[0].body)).toMatchObject({ outcome: "GIVEN", wristbandCode: null, labelCode: null, scanOverrideReason: "WRISTBAND_UNREADABLE", scanOverrideNote: "Name and date of birth asked" });
  });

  it("a when-needed order is given from the order, with no dose time", async () => {
    const order = verifiedOrder({ item: PARACETAMOL, dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "SOS", indication: "Fever", minIntervalHours: 6, sos: { lastGivenAt: null, nextAllowedAt: null } });
    const { user, api } = open({ orders: [order], routes: { [`POST ${ADMINISTER(order.id)}`]: { status: 201, body: { administration: record({ scheduledFor: null }), order } } } });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: /^Give Zqpara/ }));
    expect(within(screen.getByRole("dialog")).getByText(/When needed: Fever, at least 6 h apart/)).toBeTruthy();
    await user.type(screen.getByLabelText(/Scan the wristband/), "12345678901{Enter}");
    await user.type(screen.getByLabelText(/Scan the medicine label/), "ABCDEFGH23{Enter}");
    await waitFor(() => expect(api.to("POST", ADMINISTER(order.id))).toHaveLength(1));
    expect(administerMedicationRequest.parse(api.to("POST", ADMINISTER(order.id))[0].body)).toMatchObject({ outcome: "GIVEN", scheduledFor: null });
  });
});

describe("Hold, Refused, Close missed dose, Entered in error", () => {
  it("Hold needs a reason (and a note for Other) and sends it", async () => {
    const order = dueOrder();
    const { user, api } = open({ orders: [order], routes: { [`POST ${ADMINISTER(order.id)}`]: { status: 201, body: { administration: record({ outcome: "HELD" }), order } } } });
    await openTab(user);
    await user.click(within(await waitFor(() => slotChip("09:00"))).getByRole("button", { name: /^Hold / }));
    await user.click(screen.getByRole("button", { name: "Chart as held" }));
    expect(await screen.findByText("Choose why it is held")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText(/Why is it held/), "OTHER");
    await user.click(screen.getByRole("button", { name: "Chart as held" }));
    expect(await screen.findByText("Add a note when the reason is Other")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText(/Why is it held/), "NIL_BY_MOUTH");
    await user.click(screen.getByRole("button", { name: "Chart as held" }));
    await waitFor(() => expect(api.to("POST", ADMINISTER(order.id))).toHaveLength(1));
    const call = api.to("POST", ADMINISTER(order.id))[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(administerMedicationRequest.parse(call.body)).toMatchObject({ outcome: "HELD", heldReason: "NIL_BY_MOUTH", scheduledFor: order.slots[0].scheduledFor });
  });

  it("Refused needs a note", async () => {
    const order = dueOrder();
    const { user, api } = open({ orders: [order], routes: { [`POST ${ADMINISTER(order.id)}`]: { status: 201, body: { administration: record({ outcome: "REFUSED" }), order } } } });
    await openTab(user);
    await user.click(within(await waitFor(() => slotChip("21:00"))).getByRole("button", { name: /^Refused / }));
    await user.click(screen.getByRole("button", { name: "Chart as refused" }));
    expect(await screen.findByText("Write what the patient said or did")).toBeTruthy();
    await user.type(screen.getByLabelText(/What did the patient say or do/), "Says it makes him sick");
    await user.click(screen.getByRole("button", { name: "Chart as refused" }));
    await waitFor(() => expect(api.to("POST", ADMINISTER(order.id))).toHaveLength(1));
    expect(administerMedicationRequest.parse(api.to("POST", ADMINISTER(order.id))[0].body)).toMatchObject({ outcome: "REFUSED", note: "Says it makes him sick" });
  });

  it("Close missed dose is offered only on a missed dose, needs a reason, and sends MISSED with the slot", async () => {
    const t = TODAY();
    const order = verifiedOrder({ slots: [slot(at(t, "09:00"), "MISSED"), slot(at(t, "21:00"), "NOT_DUE")] });
    const { user, api } = open({ orders: [order], routes: { [`POST ${ADMINISTER(order.id)}`]: { status: 201, body: { administration: record({ outcome: "MISSED" }), order } } } });
    await openTab(user);
    await screen.findByLabelText("Medicine order: Zqceftri 1 g injection");
    expect(within(slotChip("21:00")).queryByRole("button", { name: /^Close missed dose/ })).toBeNull();
    expect(within(slotChip("09:00")).queryByRole("button", { name: /^Give / })).toBeNull();
    await user.click(within(slotChip("09:00")).getByRole("button", { name: /^Close missed dose/ }));
    await user.click(screen.getByRole("button", { name: "Close missed dose" }));
    expect(await screen.findByText("Say why it was not given, for example: Patient in theatre")).toBeTruthy();
    await user.type(screen.getByLabelText(/Why was it not given/), "Patient in theatre");
    await user.click(screen.getByRole("button", { name: "Close missed dose" }));
    await waitFor(() => expect(api.to("POST", ADMINISTER(order.id))).toHaveLength(1));
    expect(administerMedicationRequest.parse(api.to("POST", ADMINISTER(order.id))[0].body)).toMatchObject({ outcome: "MISSED", note: "Patient in theatre", scheduledFor: order.slots[0].scheduledFor });
  });

  it("a charted dose can be marked entered in error with a reason and its version", async () => {
    const t = TODAY();
    const rec = record({ id: uuid("ab07"), version: 3, scheduledFor: at(t, "09:00"), administeredAt: at(t, "09:05") });
    const order = verifiedOrder({ slots: [slot(at(t, "09:00"), "GIVEN", rec)] });
    const url = `/inpatient/medication-administrations/${rec.id}/entered-in-error`;
    const { user, api } = open({ orders: [order], routes: { [`POST ${url}`]: { body: { administration: { ...rec, status: "ENTERED_IN_ERROR" } } } } });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: /^Entered in error / }));
    await user.click(screen.getByRole("button", { name: "Mark as entered in error" }));
    expect(await screen.findByText("Say why it was entered in error (at least 3 characters)")).toBeTruthy();
    await user.type(screen.getByLabelText(/Why was it entered in error/), "Wrong patient charted");
    await user.click(screen.getByRole("button", { name: "Mark as entered in error" }));
    await waitFor(() => expect(api.to("POST", url)).toHaveLength(1));
    expect(medicationEnteredInErrorRequest.parse(api.to("POST", url)[0].body)).toEqual({ version: 3, reason: "Wrong patient charted" });
  });

  it("a doctor sees none of the nurse's buttons", async () => {
    const order = dueOrder();
    const { user } = open({ orders: [order], codes: ["inpatient.chart.read", "inpatient.medication.order", "inpatient.admission.read", "patients.allergy.read"] });
    await openTab(user);
    await screen.findByLabelText("Medicine order: Zqceftri 1 g injection");
    expect(screen.queryByRole("button", { name: /^Give / })).toBeNull();
    expect(screen.queryByRole("button", { name: "Return medicines" })).toBeNull();
  });
});

describe("Return medicines", () => {
  const URL = `${AT}/medication-returns`;
  it("picks a label, asks for units and a reason, sends them with a key, and shows no price", async () => {
    const order = verifiedOrder({ slots: [] });
    const { user, api } = open({ orders: [order], routes: { [`POST ${URL}`]: { status: 201, body: { return: { id: uuid("9a01") } } } } });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Return medicines" }));
    await user.click(screen.getByRole("button", { name: "Return to the pharmacy" }));
    expect(await screen.findByText("Scan the label, or choose it from the list")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Or choose the label"), uuid("1a01"));
    await user.type(screen.getByLabelText(/Units to return/), "2");
    await user.selectOptions(screen.getByLabelText(/Why is it returned/), "NOT_NEEDED");
    expect(document.body.textContent).not.toMatch(PRICE);
    await user.click(screen.getByRole("button", { name: "Return to the pharmacy" }));
    await waitFor(() => expect(api.to("POST", URL)).toHaveLength(1));
    const call = api.to("POST", URL)[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(medicationReturnRequest.parse(call.body)).toMatchObject({ lineId: uuid("1a01"), labelCode: null, units: 2, reason: "NOT_NEEDED" });
  });

  it("a scanned label is sent as the label code; more than is left says how many are left", async () => {
    const order = verifiedOrder({ slots: [] });
    const { user, api } = open({ orders: [order], routes: { [`POST ${URL}`]: { status: 409, body: { code: "return_exceeds_units", title: "x", unitsLeft: 4 } } } });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Return medicines" }));
    await user.type(screen.getByLabelText(/Scan the medicine label/), "ABCDEFGH23");
    await user.type(screen.getByLabelText(/Units to return/), "9");
    await user.selectOptions(screen.getByLabelText(/Why is it returned/), "DISCHARGE");
    await user.click(screen.getByRole("button", { name: "Return to the pharmacy" }));
    expect(await screen.findByText("More units than are left on this label (4 left).")).toBeTruthy();
    expect(medicationReturnRequest.parse(api.to("POST", URL)[0].body)).toMatchObject({ lineId: null, labelCode: "ABCDEFGH23", units: 9 });
  });

  it("follows the server's returnMedicines flag after the stay ended (the 72-hour window), and gives no Give button then", async () => {
    const order = verifiedOrder({ slots: [] });
    const ended = (flag) => ({ [`GET ${CHART}`]: { body: { chart: chart({ status: "ENDED", youCan: { ...NURSE_CAN, returnMedicines: flag } }) } } });
    const { user } = open({ orders: [order], routes: ended(true) });
    await openTab(user);
    expect(await screen.findByRole("button", { name: "Return medicines" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Give / })).toBeNull();
  });

  it("offers no return after the stay ended when the server's flag is false", async () => {
    const order = verifiedOrder({ slots: [] });
    const { user } = open({ orders: [order], routes: { [`GET ${CHART}`]: { body: { chart: chart({ status: "ENDED", youCan: { ...NURSE_CAN, returnMedicines: false } }) } } } });
    await openTab(user);
    await screen.findByLabelText("Medicine order: Zqceftri 1 g injection");
    expect(screen.queryByRole("button", { name: "Return medicines" })).toBeNull();
  });

  it("is not offered when no label has units to return", async () => {
    const order = verifiedOrder({ slots: [], supply: { supplied: 0, given: 0, returned: 0, unitsLeft: 0, coversNext24h: null, lines: [] } });
    const { user } = open({ orders: [order] });
    await openTab(user);
    await screen.findByLabelText("Medicine order: Zqceftri 1 g injection");
    expect(screen.queryByRole("button", { name: "Return medicines" })).toBeNull();
  });
});

describe("My ward", () => {
  const person = (over = {}) => ({ admissionId: ADMISSION_ID, admissionNo: "IP-2627-000002", patient: PAT, consultant: CONSULTANT, admittedOn: "2026-12-16", dayOfStay: 3, hasAllergy: false, isMlc: false, ...over });
  const row = (over = {}) => ({ admissionId: ADMISSION_ID, patient: { ...PAT, sex: "FEMALE" }, bed: { id: uuid("b1"), code: "MW-01" }, orderId: uuid("ad01"), item: CEFTRIAXONE, dose: 1000, doseUnit: "MG", route: "IV", frequency: "BD", scheduledFor: "2026-12-18T03:30:00.000Z", state: "OVERDUE", instructions: null, ...over });

  it("shows doses due, overdue and missed this shift per patient, and the two ward lists, with no price", async () => {
    const api = mockApi({
      "GET /auth/me": me([...MED_NURSE_CODES, "inpatient.bed.read"]),
      "GET /inpatient/beds/board": board([tile()]),
      [`GET /inpatient/wards/${UNIT_ID}/census`]: {
        body: {
          now: "2026-12-18T05:00:00.000Z",
          unit: { id: UNIT_ID, name: "Medical ward" },
          beds: [{ bed: bedRef(), state: "OCCUPIED", stateSince: "2026-12-16T05:00:00.000Z", patient: person({ dosesDue: 1, dosesOverdue: 2, dosesMissedThisShift: 3, missedDoses24h: 3, rejectedByPharmacy: 0 }) }],
          arriving: [],
          transfersIn: [],
          transfersOut: [],
        },
      },
      [`GET /inpatient/wards/${UNIT_ID}/medicines-due`]: { body: { unitId: UNIT_ID, asOf: "2026-12-18T05:00:00.000Z", rows: [row(), row({ orderId: uuid("ad02"), item: PARACETAMOL, dose: 1, doseUnit: "TABLET", state: "DUE", scheduledFor: "2026-12-18T05:30:00.000Z" })] } },
      [`GET /inpatient/wards/${UNIT_ID}/missed-doses`]: { body: { unitId: UNIT_ID, asOf: "2026-12-18T05:00:00.000Z", shifts: [{ shift: "NIGHT", start: "2026-12-17T14:30:00.000Z", end: "2026-12-18T02:30:00.000Z" }], rows: [{ ...row({ state: undefined }), shift: "NIGHT", shiftStart: "2026-12-17T14:30:00.000Z", scheduledFor: "2026-12-17T21:30:00.000Z" }] } },
    });
    renderApp({ path: "/inpatient/ward" });
    const care = await screen.findByLabelText("Ward care");
    const doses = within(care).getByLabelText("Medicine doses");
    expect(doses.textContent).toContain("Doses due: 1");
    expect(doses.textContent).toContain("Doses overdue: 2");
    expect(doses.textContent).toContain("Missed this shift: 3");
    const due = await screen.findByLabelText("Medicines due", { selector: "div" });
    expect(due.textContent).toContain("Zqceftri 1 g injection");
    expect(due.textContent).toContain("Overdue");
    expect(due.textContent).toContain("Due");
    expect(within(due).getAllByRole("link", { name: "Open the medicines of Qwertyu Asdfghj" })[0].getAttribute("href")).toBe(CHART);
    const missed = await screen.findByLabelText("Missed doses", { selector: "div" });
    expect(missed.textContent).toContain("Night (20:00 to 08:00)");
    expect(missed.textContent).toContain("It updates every 60 seconds");
    expect(document.body.textContent).not.toMatch(PRICE);
    expect(api.to("GET", `/inpatient/wards/${UNIT_ID}/medicines-due`)).toHaveLength(1);
    expect(WARD_POLL_MS).toBe(60_000);
  });

  it("says when nothing is due and nothing is missed", async () => {
    mockApi({
      "GET /auth/me": me([...MED_NURSE_CODES, "inpatient.bed.read"]),
      "GET /inpatient/beds/board": board([tile()]),
      [`GET /inpatient/wards/${UNIT_ID}/census`]: { body: { now: "2026-12-18T05:00:00.000Z", unit: { id: UNIT_ID, name: "Medical ward" }, beds: [], arriving: [], transfersIn: [], transfersOut: [] } },
      [`GET /inpatient/wards/${UNIT_ID}/medicines-due`]: { body: { unitId: UNIT_ID, asOf: "2026-12-18T05:00:00.000Z", rows: [] } },
      [`GET /inpatient/wards/${UNIT_ID}/missed-doses`]: { body: { unitId: UNIT_ID, asOf: "2026-12-18T05:00:00.000Z", shifts: [], rows: [] } },
    });
    renderApp({ path: "/inpatient/ward" });
    expect(await screen.findByText("No dose is due or overdue on this ward.")).toBeTruthy();
    expect(await screen.findByText("No missed dose is waiting to be closed.")).toBeTruthy();
  });
});

describe("the nurse's Medicines tab", () => {
  it("no screen of the tab shows a price (the order card, the supply line, the dialogs)", async () => {
    const order = dueOrder({ checks: checks() });
    const { user } = open({ orders: [order] });
    await openTab(user);
    await screen.findByLabelText("Medicine order: Zqceftri 1 g injection");
    expect(document.body.textContent).toContain("Supplied 6, given 0, returned 0, left 6");
    expect(document.body.textContent).not.toMatch(PRICE);
  });
});

describe("Server scope flags and refusal words (review fixes)", () => {
  it("F4: the chart's youCan.orderMedicines and administerMedicines override a permission held for another department or ward", async () => {
    const order = dueOrder({ youCan: { stop: true, change: true, administer: true, return: true } });
    const api = mockApi({
      "GET /auth/me": me(["inpatient.chart.read", "inpatient.medication.order", "inpatient.medication.administer", "inpatient.admission.read", "patients.allergy.read"]),
      [`GET ${CHART}`]: { body: { chart: chart({ youCan: { ...NURSE_CAN, orderMedicines: false, administerMedicines: false } }) } },
      [`GET ${AT}/observations`]: { body: { observations: [], dueAt: null, overdue: false, needsReview: false } },
      [`GET ${AT}/medications`]: { body: medications([order]) },
    });
    const { user } = renderApp({ path: CHART });
    await openTab(user);
    await screen.findByLabelText("Medicine order: Zqceftri 1 g injection");
    expect(screen.queryByRole("button", { name: "Order medicine" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Give / })).toBeNull();
    expect(screen.queryByRole("button", { name: "Return medicines" })).toBeNull();
    expect(api).toBeTruthy();
  });

  it("F5: the entered-in-error dialog says the record stays struck through", async () => {
    const t = TODAY();
    const order = verifiedOrder({ slots: [slot(at(t, "09:00"), "GIVEN", record({ id: uuid("2b01"), version: 3 }))] });
    const { user } = open({ orders: [order] });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: /^Entered in error / }));
    expect(screen.getByText(/struck through, marked as entered in error, and no longer counts/)).toBeTruthy();
  });

  it("F5: a slot with an entered-in-error record shows it struck through and can be charted again", async () => {
    const t = TODAY();
    const bad = record({ id: uuid("2b02"), status: "ENTERED_IN_ERROR", enteredInError: { reason: "Wrong patient", at: "2026-12-18T04:00:00.000Z", by: record().recordedBy } });
    const order = verifiedOrder({ slots: [slot(at(t, "09:00"), "OVERDUE", bad)] });
    const { user } = open({ orders: [order] });
    await openTab(user);
    expect(await screen.findByText(/Entered in error: /)).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Give / })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Hold / })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Entered in error / })).toBeNull();
  });
});
