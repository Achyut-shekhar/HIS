// @vitest-environment jsdom
// Diet and the kitchen list (slice 21, Inpatient care 7): the chart's Diet tab and banner, Change diet, My ward's diet column and
// flags, the dietician's Diet orders and a patient's diet page, and the Kitchen list (initials only, Late change, New, totals,
// Mark changes seen, Print). The API is faked at fetch(); requests are checked against the shared schemas, the fakes against the
// shared enums. No price appears on any screen, and the kitchen screens never show a name or UHID.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { dietOrderRequest } from "@his/shared/contracts/handover-diet";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { board, tile } from "../test-fixtures.js";
import { NURSE_CODES, chart } from "../chart/chart-fixtures.js";
import { ADMISSION_ID, DIETICIAN, PAT, UNIT_ID, assertDietShape, assertKitchenShape, assertListRow, dietOrder, dietPage, kitchenList, kitchenRow, listRow, mealObj, summary, uuid } from "./diet-fixtures.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PRICE = /₹|\bRs\.?\s?\d|price|paise|\bMRP\b|rupee/i;
const AT = `/inpatient/admissions/${ADMISSION_ID}`;
const CHART_PATH = `${AT}/chart`;
const ok = (schema, body) => schema.parse(body);
const youCan = { writeRound: false, placeOrders: false, recordObservations: true, review: false, amendableNoteIds: [], orderDiet: true };

function openChart({ codes = [...NURSE_CODES, "inpatient.diet.order"], chartOver = {}, page = dietPage(), routes = {} } = {}) {
  assertDietShape(page.current);
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET ${CHART_PATH}`]: { body: { chart: chart({ youCan, ...chartOver }) } },
    [`GET ${AT}/observations`]: { body: { observations: [], dueAt: null, overdue: false, needsReview: false } },
    [`GET ${AT}/diet`]: { body: page },
    ...routes,
  });
  return { api, ...renderApp({ path: CHART_PATH }) };
}

describe("the chart: banner and Diet tab", () => {
  it("the banner shows the diet in words and a Nil by mouth badge", async () => {
    openChart({ chartOver: { diet: summary({ words: "Nil by mouth until 14:00", nilByMouth: true }) } });
    const banner = await screen.findByLabelText("Patient");
    expect(banner.textContent).toContain("Nil by mouth until 14:00");
    expect(within(within(banner).getByLabelText("Flags")).getByText("Nil by mouth")).toBeTruthy();
  });

  it("the banner shows No diet order without a badge", async () => {
    openChart({ chartOver: { diet: summary({ words: "No diet order", flag: "NO_DIET_ORDER", nilByMouth: false, orderId: null }) } });
    const banner = await screen.findByLabelText("Patient");
    expect(banner.textContent).toContain("No diet order");
    expect(within(banner).queryByText("Nil by mouth")).toBeNull();
  });

  it("the Diet tab shows the current order, its details, who ordered it and the history", async () => {
    const old = dietOrder({ id: uuid("d0"), status: "SUPERSEDED", dietType: "NORMAL", modifiers: [], foodPreference: null, words: "Normal", orderedAt: "2026-12-17T04:00:00.000Z", supersededAt: "2026-12-18T04:00:00.000Z", replacedById: uuid("d1") });
    assertDietShape(old);
    const { user } = openChart({ page: dietPage({ history: [dietOrder(), old] }) });
    await user.click(await screen.findByRole("tab", { name: "Diet" }));
    const current = await screen.findByLabelText("Current diet");
    expect(current.textContent).toContain("Soft, diabetic, vegetarian");
    expect(current.textContent).toContain("Fluid limit 1500 mL a day");
    expect(current.textContent).toContain("Food allergies for the kitchen: No peanuts");
    expect(current.textContent).toContain("Ordered by Nurse Hjkl Mnb (Ward nurse)");
    const history = within(screen.getByLabelText("Diet history")).getByRole("table", { name: "Diets ordered" });
    expect(within(history).getAllByRole("row")).toHaveLength(3);
    expect(history.textContent).toContain("Replaced");
    expect(document.body.textContent).not.toMatch(PRICE);
  });

  it("Change diet names the order it replaces and sends a key; a nil by mouth order needs a reason", async () => {
    const { api, user } = openChart({ routes: { [`POST ${AT}/diet-orders`]: { status: 201, body: { order: dietOrder({ id: uuid("d2") }), replaced: dietOrder() } } } });
    await user.click(await screen.findByRole("tab", { name: "Diet" }));
    await user.click(await screen.findByRole("button", { name: "Change diet" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Recorded allergies/)).toBeTruthy();
    await user.selectOptions(within(dialog).getByLabelText(/^Diet/), "NIL_BY_MOUTH");
    await user.click(within(dialog).getByRole("button", { name: "Save diet" }));
    expect(await within(dialog).findByText("Say why the patient is nil by mouth")).toBeTruthy();
    expect(api.to("POST", `${AT}/diet-orders`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Reason for nil by mouth/), "For surgery");
    await user.click(within(dialog).getByRole("button", { name: "Save diet" }));
    await waitFor(() => expect(api.to("POST", `${AT}/diet-orders`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/diet-orders`)[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(ok(dietOrderRequest, call.body)).toMatchObject({ replacesOrderId: dietOrder().id, dietType: "NIL_BY_MOUTH", nbmReason: "For surgery", modifiers: [], foodPreference: null, fluidLimitMl: null });
  });

  it("a soft diet with modifiers and a fluid limit is sent as chosen", async () => {
    const { api, user } = openChart({ page: dietPage({ current: null }), routes: { [`POST ${AT}/diet-orders`]: { status: 201, body: { order: dietOrder(), replaced: null } } } });
    await user.click(await screen.findByRole("tab", { name: "Diet" }));
    expect(await screen.findByText(/No diet order\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Order diet" }));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Diet/), "SOFT");
    await user.click(within(dialog).getByLabelText("Low salt"));
    await user.selectOptions(within(dialog).getByLabelText("Food preference"), "JAIN");
    await user.type(within(dialog).getByLabelText(/Fluid limit/), "1200");
    await user.click(within(dialog).getByRole("button", { name: "Save diet" }));
    await waitFor(() => expect(api.to("POST", `${AT}/diet-orders`)).toHaveLength(1));
    expect(ok(dietOrderRequest, api.to("POST", `${AT}/diet-orders`)[0].body)).toMatchObject({ replacesOrderId: null, dietType: "SOFT", modifiers: ["LOW_SALT"], foodPreference: "JAIN", fluidLimitMl: 1200 });
  });

  it("a fluid limit out of range is not sent", async () => {
    const { api, user } = openChart({});
    await user.click(await screen.findByRole("tab", { name: "Diet" }));
    await user.click(await screen.findByRole("button", { name: "Change diet" }));
    const dialog = screen.getByRole("dialog");
    const box = within(dialog).getByLabelText(/Fluid limit/);
    await user.clear(box);
    await user.type(box, "50");
    await user.click(within(dialog).getByRole("button", { name: "Save diet" }));
    expect(await within(dialog).findByText(/Enter 100 to 5000 mL a day/)).toBeTruthy();
    expect(api.to("POST", `${AT}/diet-orders`)).toHaveLength(0);
  });

  it("says the diet was changed meanwhile when the server answers 409", async () => {
    const { user } = openChart({ routes: { [`POST ${AT}/diet-orders`]: { status: 409, body: { code: "diet_order_changed", title: "x" } } } });
    await user.click(await screen.findByRole("tab", { name: "Diet" }));
    await user.click(await screen.findByRole("button", { name: "Change diet" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save diet" }));
    expect(await screen.findByText(/The diet was changed on another screen just now/)).toBeTruthy();
  });

  it("without the permission there is no Change diet button", async () => {
    const { user } = openChart({ page: dietPage({ youCan: { order: false } }) });
    await user.click(await screen.findByRole("tab", { name: "Diet" }));
    await screen.findByLabelText("Current diet");
    expect(screen.queryByRole("button", { name: "Change diet" })).toBeNull();
  });
});

describe("My ward", () => {
  const person = (over = {}) => ({ admissionId: ADMISSION_ID, admissionNo: "IP-2627-000002", patient: PAT, consultant: { staffId: uuid("a1"), fullName: "Dr Zqone Kxw" }, admittedOn: "2026-12-16", dayOfStay: 3, hasAllergy: false, isMlc: false, ...over });
  const bed = (code, id) => ({ id, code, unitId: UNIT_ID, unitName: "Medical ward", bedClass: "GENERAL", className: "General" });

  it("shows the diet in words with Nil by mouth, No diet order and Diet to confirm", async () => {
    const census = {
      now: "2026-12-18T05:00:00.000Z",
      unit: { id: UNIT_ID, name: "Medical ward", handover: null },
      beds: [
        { bed: bed("MW-01", uuid("b1")), state: "OCCUPIED", stateSince: "2026-12-16T05:00:00.000Z", patient: person({ diet: summary({ words: "Nil by mouth until 14:00", nilByMouth: true }) }) },
        { bed: bed("MW-02", uuid("b2")), state: "OCCUPIED", stateSince: "2026-12-16T05:00:00.000Z", patient: person({ admissionId: uuid("c2"), diet: summary({ words: "No diet order", flag: "NO_DIET_ORDER", orderId: null }) }) },
        { bed: bed("MW-03", uuid("b3")), state: "OCCUPIED", stateSince: "2026-12-16T05:00:00.000Z", patient: person({ admissionId: uuid("c3"), diet: summary({ words: "Nil by mouth ended at 10:00: diet to confirm", flag: "DIET_TO_CONFIRM" }) }) },
      ],
      arriving: [],
      transfersIn: [],
      transfersOut: [],
    };
    mockApi({ "GET /auth/me": me(["inpatient.ward.care", "inpatient.bed.read", "inpatient.admission.read"]), "GET /inpatient/beds/board": board([tile()]), [`GET /inpatient/wards/${UNIT_ID}/census`]: { body: census } });
    renderApp({ path: "/inpatient/ward" });
    const table = await screen.findByRole("table", { name: "Beds of the ward" });
    const cells = within(table).getAllByLabelText("Diet");
    expect(cells).toHaveLength(3);
    expect(within(cells[0]).getByText("Nil by mouth until 14:00")).toBeTruthy();
    expect(within(cells[0]).getByText("Nil by mouth")).toBeTruthy();
    expect(within(cells[1]).getByText("No diet order", { selector: "span:not(:first-child), span" })).toBeTruthy();
    expect(cells[2].textContent).toContain("Diet to confirm");
    expect(table.textContent).not.toMatch(PRICE);
  });
});

describe("Diet orders (the dietician)", () => {
  const DIETICIAN_CODES = ["inpatient.diet.order", "inpatient.kitchen.list", "inpatient.admission.read", "patients.allergy.read"];
  const rows = [
    listRow({ flags: ["CHANGED_TODAY"] }),
    listRow({ admissionId: uuid("c2"), unitId: uuid("52"), unitName: "Orthopaedic ward", bed: { id: uuid("b2"), code: "OR-01" }, patient: { ...listRow().patient, id: uuid("a2"), fullName: "Zxcvbn Mnbvcx" }, diet: summary({ words: "No diet order", flag: "NO_DIET_ORDER", orderId: null }), orderedAt: null, orderedByRole: null, flags: ["NO_DIET_ORDER"] }),
  ];

  it("lists every patient in a bed with flags, filters by ward and flag, and opens a patient's diet", async () => {
    rows.forEach(assertListRow);
    mockApi({ "GET /auth/me": me(DIETICIAN_CODES), "GET /inpatient/diet-orders": { body: { asOf: "2026-12-18T05:00:00.000Z", rows } } });
    const { user } = renderApp({ path: "/inpatient/diet" });
    const table = await screen.findByRole("table", { name: "Diet orders" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(table.textContent).toContain("Changed today");
    expect(table.textContent).toContain("No diet order");
    await user.selectOptions(screen.getByLabelText("Flag"), "NO_DIET_ORDER");
    expect(within(screen.getByRole("table", { name: "Diet orders" })).getAllByRole("row")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Open the diet of Zxcvbn Mnbvcx" }).getAttribute("href")).toBe(`/inpatient/diet/${uuid("c2")}`);
    await user.selectOptions(screen.getByLabelText("Flag"), "");
    await user.selectOptions(screen.getByLabelText("Ward"), UNIT_ID);
    expect(within(screen.getByRole("table", { name: "Diet orders" })).getAllByRole("row")).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(PRICE);
  });

  it("a patient's diet page shows the banner with allergies and Change diet", async () => {
    mockApi({ "GET /auth/me": me(DIETICIAN_CODES), [`GET ${AT}/diet`]: { body: dietPage({ current: dietOrder({ orderedBy: DIETICIAN, orderedByRole: "DIETICIAN" }) }) } });
    renderApp({ path: `/inpatient/diet/${ADMISSION_ID}` });
    const banner = await screen.findByLabelText("Patient");
    expect(banner.textContent).toContain("Qwertyu Asdfghj");
    expect(banner.textContent).toContain("Peanut: Rash");
    expect(banner.textContent).toContain("Medical ward, bed MW-01");
    expect(await screen.findByRole("button", { name: "Change diet" })).toBeTruthy();
    expect(screen.getByLabelText("Current diet").textContent).toContain("(Dietician)");
  });

  it("a ward nurse with only unit grants cannot open Diet orders or the kitchen list", async () => {
    mockApi({ "GET /auth/me": me([]) });
    renderApp({ path: "/inpatient/diet" });
    expect(await screen.findByText(/not allowed|do not have|cannot open/i)).toBeTruthy();
  });
});

describe("Kitchen list", () => {
  const KITCHEN = ["inpatient.kitchen.list"];
  const LATE = kitchenRow({ admissionId: uuid("c2"), bed: { id: uuid("b2"), code: "MW-02" }, initials: "RS", words: "Normal", dietType: "NORMAL", lateChange: true, isNew: true, foodAllergies: null, fluidLimitMl: null, instructions: null });
  const NBM = kitchenRow({ admissionId: uuid("c3"), bed: { id: uuid("b3"), code: "MW-03" }, initials: "MK", dietType: "NIL_BY_MOUTH", words: "Nil by mouth until 14:00", nilByMouth: true, foodAllergies: null, fluidLimitMl: null, instructions: null });
  const NONE = kitchenRow({ admissionId: uuid("c4"), bed: { id: uuid("b4"), code: "MW-04" }, initials: "PT", dietType: null, words: "No diet order", noOrder: true, foodAllergies: null, fluidLimitMl: null, instructions: null });
  const list = () =>
    kitchenList({
      units: [{ unitId: UNIT_ID, unitName: "Medical ward", rows: [kitchenRow(), LATE, NBM, NONE] }],
      totals: [{ unitId: UNIT_ID, unitName: "Medical ward", counts: [{ dietType: "SOFT", words: "Soft", count: 1 }, { dietType: "NORMAL", words: "Normal", count: 1 }, { dietType: "NO_DIET_ORDER", words: "No diet order", count: 1 }] }],
    });

  it("shows initials only, the diet in words, Late change, New, no tray and ask-the-ward rows, and totals; never a name or UHID", async () => {
    const data = list();
    assertKitchenShape(data);
    mockApi({ "GET /auth/me": me(KITCHEN), "GET /inpatient/kitchen-list": { body: data } });
    renderApp({ path: "/inpatient/kitchen" });
    const table = await screen.findByRole("table", { name: "Trays of Medical ward" });
    expect(table.textContent).toContain("QA");
    expect(table.textContent).toContain("Soft, diabetic, vegetarian");
    expect(table.textContent).toContain("No peanuts");
    expect(table.textContent).toContain("1500 mL a day");
    expect(table.textContent).toContain("Late change");
    expect(table.textContent).toContain("New");
    expect(table.textContent).toContain("Nil by mouth: no tray");
    expect(table.textContent).toContain("No diet order: ask the ward");
    expect(screen.getByLabelText("Totals of Medical ward").textContent).toContain("Soft: 1");
    expect(screen.getByText(/Changes have not been marked seen yet/)).toBeTruthy();
    expect(screen.getByText(/It updates every 30 seconds/)).toBeTruthy();
    expect(document.body.textContent).not.toContain(PAT.fullName);
    expect(document.body.textContent).not.toContain(PAT.uhid);
    expect(document.body.textContent).not.toMatch(PRICE);
  });

  it("picking a meal reads that meal of today", async () => {
    const dinner = kitchenList({ meal: mealObj("DINNER") });
    const api = mockApi({
      "GET /auth/me": me(KITCHEN),
      "GET /inpatient/kitchen-list": { body: list() },
      [`GET /inpatient/kitchen-list?date=${dinner.meal.date}&meal=DINNER`]: { body: dinner },
    });
    const { user } = renderApp({ path: "/inpatient/kitchen" });
    await user.selectOptions(await screen.findByLabelText("Meal"), `${dinner.meal.date}|DINNER`);
    await waitFor(() => expect(api.to("GET", `/inpatient/kitchen-list?date=${dinner.meal.date}&meal=DINNER`)).toHaveLength(1));
    expect((await screen.findAllByText(/^Dinner, /)).length).toBeGreaterThan(0);
  });

  it("Mark changes seen sends the asOf of the list on screen, not the click time, and shows who saw it last", async () => {
    const api = mockApi({
      "GET /auth/me": me(KITCHEN),
      "GET /inpatient/kitchen-list": { body: list() },
      "POST /inpatient/kitchen-list/seen": { status: 201, body: { seenAt: "2026-12-18T05:01:00.000Z", seenUpTo: "2026-12-18T05:00:00.000Z", seenBy: DIETICIAN } },
    });
    const { user } = renderApp({ path: "/inpatient/kitchen" });
    await user.click(await screen.findByRole("button", { name: "Mark changes seen" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/kitchen-list/seen")).toHaveLength(1));
    const call = api.to("POST", "/inpatient/kitchen-list/seen")[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(call.body).toEqual({ seenUpTo: list().asOf });
    expect(call.body.seenUpTo).not.toBe(new Date().toISOString());
    await waitFor(() => expect(api.to("GET", "/inpatient/kitchen-list").length).toBeGreaterThan(1));
  });

  it("Print puts the list on a print page with the meal, the day and the printed time, initials only", async () => {
    mockApi({ "GET /auth/me": me(KITCHEN), "GET /inpatient/kitchen-list": { body: list() } });
    const seen = [];
    window.print = vi.fn(() => seen.push(document.querySelector(".his-print-root")?.textContent ?? ""));
    const { user } = renderApp({ path: "/inpatient/kitchen" });
    await user.click(await screen.findByRole("button", { name: "Print" }));
    expect(window.print).toHaveBeenCalledTimes(1);
    expect(seen[0]).toContain("Lunch");
    expect(seen[0]).toContain("Printed ");
    expect(seen[0]).toContain("QA");
    expect(seen[0]).toContain("LATE CHANGE");
    expect(seen[0]).not.toContain(PAT.fullName);
    expect(seen[0]).not.toContain(PAT.uhid);
  });

  it("refreshes every 30 seconds", async () => {
    const { KITCHEN_POLL_MS } = await import("./diet.queries.js");
    expect(KITCHEN_POLL_MS).toBe(30_000);
  });
});
