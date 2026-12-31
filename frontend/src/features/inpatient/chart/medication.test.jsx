// @vitest-environment jsdom
// The Medicines tab, the doctor's side (slice 20): orders with status, checks, overrides, rejection and supply; the day
// grid with each slot's state; when-needed orders; Order medicine with Check and the reasons it asks for; Change; Stop;
// what a nurse does not get; and the Missed doses and Rejected by pharmacy columns. The API is faked at fetch(); the
// answers are checked against the contract's header and the requests against the shared schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { addDays, hospitalDate } from "@his/shared/dates";
import { changeMedicationOrderRequest, checkMedicationOrderRequest, placeMedicationOrderRequest, stopMedicationOrderRequest } from "@his/shared/contracts/medication";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, ENCOUNTER_ID, chart, uuid, wardRoundRow } from "./chart-fixtures.js";
import { admission } from "../test-fixtures.js";
import {
  CEFTRIAXONE,
  INSULIN,
  MED_DOCTOR_CODES,
  MED_NURSE_CODES,
  PARACETAMOL,
  assertCheckShape,
  assertOrderShape,
  checkAnswer,
  checks,
  medOrder,
  medications,
  record,
  searchRow,
  slot,
} from "./medication-fixtures.js";
import { draftErrors, newDraft, orderFields } from "./medication-form.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CHART = `/inpatient/admissions/${ADMISSION_ID}/chart`;
const AT = `/inpatient/admissions/${ADMISSION_ID}`;
const DIGEST = "a".repeat(64);
const REVIEW = { reviewedAt: "2026-12-18T05:05:00.000Z", reviewedBy: { displayName: "Dr Zqone" }, listDigest: DIGEST };
const allergies = (review = REVIEW) => ({ body: { patientId: uuid("61"), state: "NONE_KNOWN", allergies: [], listDigest: DIGEST, version: 1, review } });
const WORDS = (re) => document.body.textContent.match(re);

/** A hospital-time instant on `date` at HH:MM. */
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+05:30`).toISOString();
const TODAY = () => hospitalDate();

function open({ codes = MED_DOCTOR_CODES, orders = [], chartOver = {}, routes = {} } = {}) {
  for (const o of orders) assertOrderShape(o);
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET ${CHART}`]: { body: { chart: chart({ youCan: { writeRound: false, placeOrders: false, recordObservations: false, review: false, amendableNoteIds: [] }, ...chartOver }) } },
    [`GET ${AT}/observations`]: { body: { observations: [], dueAt: null, overdue: false, needsReview: false } },
    [`GET ${AT}/medications`]: { body: medications(orders) },
    [`GET ${AT}`]: { body: { admission: admission({ status: "IN_WARD", encounterId: ENCOUNTER_ID }) } },
    [`GET /patients/${chart().patient.id}/allergies?visitId=${ENCOUNTER_ID}`]: allergies(),
    ...routes,
  });
  return { api, ...renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/chart` }) };
}

async function openTab(user) {
  await user.click(await screen.findByRole("tab", { name: "Medicines" }));
}

describe("the Medicines tab", () => {
  it("shows each order with its status, checks, override reasons, the pharmacy's rejection and its supply; no price", async () => {
    const today = TODAY();
    const verified = medOrder({
      id: uuid("ad01"),
      status: "VERIFIED",
      checks: checks({
        allergy: { result: "MATCH", substances: ["cephalosporin"], overrideReason: "Tolerated before" },
        dose: { result: "OUT_OF_RANGE", dailyDose: 4000, rule: { minSingle: 250, maxSingle: 2000, maxDaily: 3000, unit: "MG" }, overrideReason: "Severe infection" },
        interactions: [{ otherOrderId: uuid("ad09"), otherItemName: "Zqheparin 5000 IU", interactionId: uuid("ee01"), severity: "MAJOR", advice: "Higher bleeding risk.", overrideReason: "Monitored closely" }],
      }),
      verification: { verifiedBy: { staffId: uuid("fa01"), fullName: "Zqpharm One" }, verifiedAt: "2026-12-18T03:25:00.000Z", secondCheckedBy: null, secondCheckedAt: null, rejectedBy: null, rejectedAt: null, rejectionReason: null },
      supply: { supplied: 4, given: 1, returned: 0, unitsLeft: 3, coversNext24h: true, lines: [] },
      slots: [slot(at(today, "09:00"), "GIVEN", record({ scheduledFor: at(today, "09:00"), administeredAt: at(today, "09:05"), late: true })), slot(at(today, "21:00"), "NOT_DUE")],
    });
    const rejected = medOrder({
      id: uuid("ad02"),
      item: PARACETAMOL,
      dose: 1,
      doseUnit: "TABLET",
      route: "ORAL",
      frequency: "TDS",
      status: "REJECTED",
      verification: { verifiedBy: null, verifiedAt: null, secondCheckedBy: null, secondCheckedAt: null, rejectedBy: { staffId: uuid("fa01"), fullName: "Zqpharm One" }, rejectedAt: "2026-12-18T03:40:00.000Z", rejectionReason: "Dose unclear: confirm with ward" },
    });
    const { user } = open({ orders: [rejected, verified] });
    await openTab(user);
    const card = await screen.findByLabelText("Medicine order: Zqceftri 1 g injection");
    expect(card.textContent).toContain("Verified");
    expect(card.textContent).toContain("1000 mg, IV, BD");
    expect(card.textContent).toContain("Allergy: matches cephalosporin");
    expect(card.textContent).toContain("Allergy match overridden: Tolerated before");
    expect(card.textContent).toContain("Dose overridden: Severe infection");
    expect(card.textContent).toContain("Major interaction with Zqheparin 5000 IU: Higher bleeding risk. (overridden: Monitored closely)");
    expect(card.textContent).toContain("Provisional interaction list");
    expect(card.textContent).toContain("Supplied 4, given 1, returned 0, left 3. Covers the next 24 hours.");
    expect(card.textContent).toContain("Verified by Zqpharm One");
    const slots = within(card).getByRole("list", { name: "Doses of Zqceftri 1 g injection" });
    expect(within(slots).getByText("09:00 · Given")).toBeTruthy();
    expect(within(slots).getByText(/\(late entry\)/)).toBeTruthy();
    expect(within(slots).getByText("21:00 · Not due")).toBeTruthy();
    const rej = screen.getByLabelText("Medicine order: Zqpara 500 mg tablet");
    expect(rej.textContent).toContain("Rejected by pharmacy: Dose unclear: confirm with ward");
    expect(rej.textContent).toContain("No dose rule");
    // Orders still in play come before the rejected one.
    const cards = screen.getAllByLabelText(/^Medicine order:/);
    expect(cards[0]).toBe(card);
    expect(document.body.textContent).not.toContain("₹");
  });

  it("switches the grid between Yesterday, Today and Tomorrow and says each slot's state", async () => {
    const today = TODAY();
    const yesterday = addDays(today, -1);
    const tomorrow = addDays(today, 1);
    const order = medOrder({
      status: "VERIFIED",
      slots: [
        slot(at(yesterday, "21:00"), "MISSED"),
        slot(at(yesterday, "09:00"), "MISSED_CLOSED", record({ outcome: "MISSED", note: "Patient in theatre" })),
        slot(at(today, "09:00"), "OVERDUE"),
        slot(at(today, "21:00"), "DUE"),
        slot(at(tomorrow, "09:00"), "NOT_DUE"),
      ],
    });
    const { user } = open({ orders: [order] });
    await openTab(user);
    const card = await screen.findByLabelText("Medicine order: Zqceftri 1 g injection");
    expect(within(card).getByText("09:00 · Overdue")).toBeTruthy();
    expect(within(card).getByText("21:00 · Due")).toBeTruthy();
    expect(within(card).queryByText("09:00 · Not due")).toBeNull();
    await user.click(screen.getByText("Yesterday"));
    expect(within(card).getByText("21:00 · Missed")).toBeTruthy();
    expect(within(card).getByText("09:00 · Missed, closed")).toBeTruthy();
    await user.click(screen.getByText("Tomorrow"));
    expect(within(card).getByText("09:00 · Not due")).toBeTruthy();
    expect(within(card).queryByText("21:00 · Due")).toBeNull();
  });

  it("shows a when-needed order with its indication, the last dose and the next allowed time", async () => {
    const order = medOrder({
      item: PARACETAMOL,
      dose: 1,
      doseUnit: "TABLET",
      route: "ORAL",
      frequency: "SOS",
      indication: "Temperature above 38.5",
      minIntervalHours: 6,
      status: "VERIFIED",
      sos: { lastGivenAt: "2026-12-18T03:30:00.000Z", nextAllowedAt: "2026-12-18T09:30:00.000Z" },
    });
    const { user } = open({ orders: [order] });
    await openTab(user);
    const card = await screen.findByLabelText("Medicine order: Zqpara 500 mg tablet");
    expect(card.textContent).toContain("When needed: Temperature above 38.5, at least 6 h apart");
    expect(card.textContent).toContain("Last dose 18 Dec 2026, 09:00.");
    expect(card.textContent).toContain("Next allowed 18 Dec 2026, 15:00.");
  });

  it("a doctor sees Order medicine, Change and Stop; a ward nurse sees none of them", async () => {
    const order = medOrder({ status: "VERIFIED" });
    const doctor = open({ orders: [order] });
    await openTab(doctor.user);
    expect(await screen.findByRole("button", { name: "Order medicine" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change Zqceftri 1 g injection" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop Zqceftri 1 g injection" })).toBeTruthy();
    doctor.unmount();

    const nurse = open({ codes: MED_NURSE_CODES, orders: [medOrder({ status: "VERIFIED", youCan: { stop: false, change: false, administer: true, return: true } })] });
    await openTab(nurse.user);
    await screen.findByLabelText("Medicine order: Zqceftri 1 g injection");
    expect(screen.queryByRole("button", { name: "Order medicine" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Change / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Stop / })).toBeNull();
  });

  it("says no medicine is ordered yet", async () => {
    const { user } = open({ orders: [] });
    await openTab(user);
    expect(await screen.findByText("No medicine has been ordered on this admission yet.")).toBeTruthy();
  });
});

async function chooseCeftriaxone(user, items = [searchRow(CEFTRIAXONE)]) {
  await user.click(await screen.findByRole("button", { name: "Order medicine" }));
  await user.type(await screen.findByLabelText("Search the formulary"), "ceftri");
  await user.click(await screen.findByRole("button", { name: "Choose Zqceftri 1 g injection" }));
  return items;
}

describe("Order medicine", () => {
  const ORDER_ROUTES = (extra = {}) => ({
    [`GET /pharmacy/items?q=ceftri&admissionId=${ADMISSION_ID}`]: { body: { items: [searchRow(CEFTRIAXONE)] } },
    [`POST ${AT}/medication-orders/check`]: { body: assertCheckShape(checkAnswer()) },
    [`POST ${AT}/medication-orders`]: { status: 201, body: { order: medOrder() } },
    ...extra,
  });

  it("marks this patient's approved non-formulary medicine in the search (sending the admission's id) and offers the request button with the permission", async () => {
    const approved = { ...searchRow(CEFTRIAXONE), nonFormularyApproved: true };
    const { user, api } = open({ routes: ORDER_ROUTES({ [`GET /pharmacy/items?q=ceftri&admissionId=${ADMISSION_ID}`]: { body: { items: [approved] } } }) });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Order medicine" }));
    await user.type(await screen.findByLabelText("Search the formulary"), "ceftri");
    expect(await screen.findByText("Non-formulary, approved")).toBeTruthy();
    expect(api.calls.some((c) => c.path.includes("pharmacy/items") && c.path.includes(`admissionId=${ADMISSION_ID}`))).toBe(true);
  });

  it("searches the formulary, checks without saving, then places the order once with an Idempotency-Key", async () => {
    const { user, api } = open({ routes: ORDER_ROUTES() });
    await openTab(user);
    await chooseCeftriaxone(user);
    await user.type(screen.getByLabelText(/^Dose/), "1000");
    await user.clear(screen.getByLabelText(/^Days/));
    await user.type(screen.getByLabelText(/^Days/), "5");
    // Nothing can be saved before Check.
    expect(screen.getByRole("button", { name: "Place order" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Check" }));
    const checks = await screen.findByLabelText("Checks");
    expect(checks.textContent).toContain("Allergy: no match");
    expect(checks.textContent).toContain("No dose rule");
    expect(checks.textContent).toContain("Provisional interaction list");
    expect(api.to("POST", `${AT}/medication-orders`)).toHaveLength(0);
    const checkCall = api.to("POST", `${AT}/medication-orders/check`)[0];
    expect(checkMedicationOrderRequest.parse(checkCall.body)).toMatchObject({ itemId: CEFTRIAXONE.id, dose: 1000, route: "IV", frequency: "OD", days: 5, startAt: null, firstDoseNow: false });
    expect(checkCall.body).not.toHaveProperty("price");
    await user.click(screen.getByRole("button", { name: "Place order" }));
    await waitFor(() => expect(api.to("POST", `${AT}/medication-orders`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/medication-orders`)[0];
    expect(placeMedicationOrderRequest.parse(call.body)).toMatchObject({ itemId: CEFTRIAXONE.id, dose: 1000, allergyOverrideReason: null, doseOverrideReason: null, interactionOverrides: [] });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Place order" })).toBeNull());
  });

  it("an allergy match, a dose outside the range and a MAJOR interaction each need a reason before the order can be placed", async () => {
    const answer = checkAnswer(CEFTRIAXONE, {
      allergy: { result: "MATCH", substances: ["cephalosporin"] },
      dose: { result: "OUT_OF_RANGE", dailyDose: 4000, rule: { minSingle: 250, maxSingle: 2000, maxDaily: 3000, unit: "MG" } },
      interactions: [
        { otherOrderId: uuid("ad09"), otherItemName: "Zqheparin 5000 IU", interactionId: uuid("ee01"), severity: "MAJOR", advice: "Higher bleeding risk. Avoid, or monitor closely." },
        { otherOrderId: uuid("ad08"), otherItemName: "Zqondan 4 mg", interactionId: uuid("ee02"), severity: "MODERATE", advice: "Both can prolong the QT interval." },
      ],
      needs: [
        { field: "allergyOverrideReason", code: "allergy_reason_required" },
        { field: "doseOverrideReason", code: "dose_reason_required" },
        { field: "interactionOverrides", code: "interaction_reason_required" },
      ],
    });
    const { user, api } = open({ routes: ORDER_ROUTES({ [`POST ${AT}/medication-orders/check`]: { body: assertCheckShape(answer) } }) });
    await openTab(user);
    await chooseCeftriaxone(user);
    await user.type(screen.getByLabelText(/^Dose/), "2000");
    await user.click(screen.getByRole("button", { name: "Check" }));
    const checks = await screen.findByLabelText("Checks");
    expect(checks.textContent).toContain("Allergy: matches cephalosporin (needs a reason)");
    expect(checks.textContent).toContain("Dose outside the range (single 250 to 2000 mg, up to 3000 mg a day) (needs a reason)");
    expect(checks.textContent).toContain("Major interaction with Zqheparin 5000 IU: Higher bleeding risk. Avoid, or monitor closely. (needs a reason)");
    expect(checks.textContent).toContain("Moderate interaction with Zqondan 4 mg: Both can prolong the QT interval.");
    expect(screen.queryByLabelText(/Reason for the major interaction with Zqondan/)).toBeNull();
    const place = screen.getByRole("button", { name: "Place order" });
    expect(place.hasAttribute("disabled")).toBe(true);
    await user.type(screen.getByLabelText(/Reason for the allergy match/), "Tolerated before");
    await user.type(screen.getByLabelText(/Reason for the dose outside the range/), "Severe infection");
    expect(place.hasAttribute("disabled")).toBe(true);
    await user.type(screen.getByLabelText("Reason for the major interaction with Zqheparin 5000 IU", { exact: false }), "Monitored closely");
    expect(place.hasAttribute("disabled")).toBe(false);
    await user.click(place);
    await waitFor(() => expect(api.to("POST", `${AT}/medication-orders`)).toHaveLength(1));
    const body = placeMedicationOrderRequest.parse(api.to("POST", `${AT}/medication-orders`)[0].body);
    expect(body.allergyOverrideReason).toBe("Tolerated before");
    expect(body.doseOverrideReason).toBe("Severe infection");
    expect(body.interactionOverrides).toEqual([{ otherOrderId: uuid("ad09"), reason: "Monitored closely" }]);
  });

  it("a duplicate blocks the order and says what to do", async () => {
    const answer = checkAnswer(CEFTRIAXONE, { duplicate: { orderId: uuid("ad05"), itemName: "Zqceftri 1 g injection" } });
    const { user } = open({ routes: ORDER_ROUTES({ [`POST ${AT}/medication-orders/check`]: { body: assertCheckShape(answer) } }) });
    await openTab(user);
    await chooseCeftriaxone(user);
    await user.type(screen.getByLabelText(/^Dose/), "1000");
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText(/Already ordered: stop the current order first, or use Change/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Place order" }).hasAttribute("disabled")).toBe(true);
  });

  it("a when-needed order asks for the indication and the least interval, and sends them; STAT sends no days", async () => {
    const { user, api } = open({ routes: ORDER_ROUTES() });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Order medicine" }));
    await user.type(await screen.findByLabelText("Search the formulary"), "ceftri");
    await user.click(await screen.findByRole("button", { name: "Choose Zqceftri 1 g injection" }));
    await user.type(screen.getByLabelText(/^Dose/), "1");
    await user.selectOptions(screen.getByLabelText(/^How often/), "SOS");
    expect(screen.queryByText("Give the first dose now")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("Say when it may be given, for example: Temperature above 38.5")).toBeTruthy();
    expect(api.to("POST", `${AT}/medication-orders/check`)).toHaveLength(0);
    await user.type(screen.getByLabelText(/^When it may be given/), "Temperature above 38.5");
    await user.type(screen.getByLabelText(/^Least hours between doses/), "6");
    await user.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(api.to("POST", `${AT}/medication-orders/check`)).toHaveLength(1));
    expect(checkMedicationOrderRequest.parse(api.to("POST", `${AT}/medication-orders/check`)[0].body)).toMatchObject({ frequency: "SOS", indication: "Temperature above 38.5", minIntervalHours: 6, days: 3 });
    await user.selectOptions(screen.getByLabelText(/^How often/), "STAT");
    expect(screen.queryByLabelText(/^Days/)).toBeNull();
    expect(screen.queryByLabelText(/^When it may be given/)).toBeNull();
  });

  it("will not order before the allergy list is reviewed", async () => {
    const { user } = open({ routes: { [`GET /patients/${chart().patient.id}/allergies?visitId=${ENCOUNTER_ID}`]: allergies(null) } });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Order medicine" }));
    expect(await screen.findByText("Review the allergy list before ordering")).toBeTruthy();
    expect(screen.getByLabelText("Search the formulary").hasAttribute("disabled")).toBe(true);
  });

  it("says why a save was refused (already ordered) and asks for Check again", async () => {
    const { user } = open({ routes: ORDER_ROUTES({ [`POST ${AT}/medication-orders`]: { status: 409, body: { code: "medicine_already_ordered", title: "x", orderId: uuid("ad05") } } }) });
    await openTab(user);
    await chooseCeftriaxone(user);
    await user.type(screen.getByLabelText(/^Dose/), "1000");
    await user.click(screen.getByRole("button", { name: "Check" }));
    await screen.findByLabelText("Checks");
    await user.click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByText(/Already ordered: stop the current order first, or use Change on it/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Place order" }).hasAttribute("disabled")).toBe(true); // checks are stale
  });
});

describe("Change and Stop", () => {
  it("Stop needs a reason and sends the order's version", async () => {
    const order = medOrder({ status: "VERIFIED", version: 4 });
    const { user, api } = open({ orders: [order], routes: { [`POST /inpatient/medication-orders/${order.id}/stop`]: { body: { order: medOrder({ status: "STOPPED" }) } } } });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Stop Zqceftri 1 g injection" }));
    await user.click(screen.getByRole("button", { name: "Stop order" }));
    expect(await screen.findByText("Say why the order is stopped (at least 3 characters)")).toBeTruthy();
    expect(api.to("POST", `/inpatient/medication-orders/${order.id}/stop`)).toHaveLength(0);
    await user.type(screen.getByLabelText(/Why is it stopped/), "Culture negative");
    await user.click(screen.getByRole("button", { name: "Stop order" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/medication-orders/${order.id}/stop`)).toHaveLength(1));
    expect(stopMedicationOrderRequest.parse(api.to("POST", `/inpatient/medication-orders/${order.id}/stop`)[0].body)).toEqual({ version: 4, reason: "Culture negative" });
  });

  it("says when the order changed meanwhile (order_state_changed)", async () => {
    const order = medOrder({ status: "VERIFIED" });
    const { user } = open({ orders: [order], routes: { [`POST /inpatient/medication-orders/${order.id}/stop`]: { status: 409, body: { code: "order_state_changed", title: "x" } } } });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Stop Zqceftri 1 g injection" }));
    await user.type(screen.getByLabelText(/Why is it stopped/), "No longer needed");
    await user.click(screen.getByRole("button", { name: "Stop order" }));
    expect(await screen.findByText(/This order was changed on another screen just now/)).toBeTruthy();
  });

  it("Change repeats the order, checks again, and sends the new order with the old version and a key", async () => {
    const order = medOrder({ status: "VERIFIED", version: 3, dose: 1000, days: 5 });
    const { user, api } = open({
      orders: [order],
      routes: {
        [`POST ${AT}/medication-orders/check`]: { body: assertCheckShape(checkAnswer(CEFTRIAXONE, { duplicate: { orderId: order.id, itemName: "Zqceftri 1 g injection" } })) },
        [`POST /inpatient/medication-orders/${order.id}/change`]: { status: 201, body: { order: medOrder({ id: uuid("ad07") }), stopped: medOrder({ status: "STOPPED" }) } },
      },
    });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Change Zqceftri 1 g injection" }));
    const dose = screen.getByLabelText(/^Dose/);
    expect(dose.value).toBe("1000");
    await user.clear(dose);
    await user.type(dose, "2000");
    await user.click(screen.getByRole("button", { name: "Check" }));
    await screen.findByLabelText("Checks");
    // The duplicate is the order being changed: it does not block Change.
    expect(screen.queryByText(/Already ordered: stop the current order first/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save the change" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/medication-orders/${order.id}/change`)).toHaveLength(1));
    const call = api.to("POST", `/inpatient/medication-orders/${order.id}/change`)[0];
    expect(changeMedicationOrderRequest.parse(call.body)).toMatchObject({ version: 3, dose: 2000, frequency: "BD", days: 5 });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
  });
});

describe("the doctor's lists", () => {
  it("Ward rounds shows Missed doses (24 h) and Rejected by pharmacy per patient", async () => {
    mockApi({
      "GET /auth/me": me(["inpatient.rounds.oversee"]),
      "GET /opd/departments": { body: { departments: [] } },
      [`GET /inpatient/rounds?date=${TODAY()}`]: { body: { date: TODAY(), dueTime: "12:00", asOf: "2026-12-18T07:00:00.000Z", departmentId: null, rows: [wardRoundRow({ missedDoses24h: 2, rejectedByPharmacy: 1 }), wardRoundRow({ admissionId: uuid("c2"), missedDoses24h: 0, rejectedByPharmacy: 0 })] } },
    });
    renderApp({ path: "/inpatient/rounds" });
    const table = await screen.findByRole("table", { name: "Ward rounds" });
    expect(within(table).getByRole("columnheader", { name: "Missed doses (24 h)" })).toBeTruthy();
    expect(within(table).getByRole("columnheader", { name: "Rejected by pharmacy" })).toBeTruthy();
    const rows = within(table).getAllByRole("row").slice(1);
    const cells = within(rows[0]).getAllByRole("cell");
    expect(cells.at(-2).textContent).toBe("2");
    expect(cells.at(-1).textContent).toBe("1");
    expect(within(rows[1]).getAllByRole("cell").at(-2).textContent).toBe("0");
  });

  it("the Inpatients list flags missed doses and medicines rejected by the pharmacy", async () => {
    const row = { id: ADMISSION_ID, admissionNo: "IP-2627-000001", status: "IN_WARD", patient: admission().patient, department: { id: uuid("d1"), name: "Medicine" }, consultant: admission().consultant, bed: admission().bed, isEmergency: false, payerKind: "CASH", startedAt: "2026-12-18T04:00:00.000Z", dayOfStay: 2, depositStatus: null, transferStatus: null, needsReview: false, notSeenToday: false, band: null, scoredAt: null, missedDoses24h: 3, rejectedByPharmacy: 1 };
    mockApi({ "GET /auth/me": me(["inpatient.admission.read", "inpatient.transfer.request", "inpatient.chart.read"]), "POST /inpatient/admissions/search": { body: { entries: [row], nextCursor: null } } });
    renderApp({ path: "/inpatient/inpatients" });
    const table = await screen.findByRole("table", { name: "Admissions" });
    expect(table.textContent).toContain("Missed doses: 3");
    expect(table.textContent).toContain("Rejected by pharmacy: 1");
  });
});

describe("the order form's drafts", () => {
  it("refuses a dose that is not a number, days out of range and a start in the past, in words", () => {
    const d = { ...newDraft({ ...CEFTRIAXONE, defaultRoute: "IV" }), dose: "abc", days: "20" };
    const errors = draftErrors(d);
    expect(errors.dose).toBe("Enter the dose as a number above 0");
    expect(errors.days).toBeTruthy();
    const past = { ...newDraft(CEFTRIAXONE), dose: "1", days: "2", startAt: "2020-01-01T10:00" };
    expect(draftErrors(past).startAt).toBe("The start cannot be more than 15 minutes ago");
    expect(draftErrors({ ...newDraft(CEFTRIAXONE), dose: "1", days: "2" })).toEqual({});
  });

  it("builds fields the strict schema takes, and leaves out what the frequency does not take", () => {
    const sos = { ...newDraft(INSULIN), dose: "4", frequency: "SOS", indication: " Sugar above 250 ", minIntervalHours: "6", firstDoseNow: true };
    expect(checkMedicationOrderRequest.parse(orderFields(sos))).toMatchObject({ frequency: "SOS", indication: "Sugar above 250", minIntervalHours: 6, firstDoseNow: false });
    const stat = { ...newDraft(INSULIN), dose: "4", frequency: "STAT", days: "5" };
    expect(checkMedicationOrderRequest.parse(orderFields(stat))).toMatchObject({ days: null });
    expect(WORDS(/x/)).toBeNull();
  });
});
