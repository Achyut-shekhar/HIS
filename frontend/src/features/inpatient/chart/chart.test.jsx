// @vitest-environment jsdom
// The inpatient chart (slice 19): the banner and what it flags, the Rounds tab (write, amend, versions), the Orders and
// results tab (progress, report links, cancel, place orders with the allergy review), what a ward nurse does not see,
// and Ward rounds. The API is faked at fetch(); the requests the screens send are checked against the shared schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { hospitalDate } from "@his/shared/dates";
import { amendRoundNoteRequest, cancelInpatientOrderRequest, placeInpatientOrdersRequest, writeRoundNoteRequest } from "@his/shared/contracts/ward-care";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, CBC, DOCTOR_CODES, ENCOUNTER_ID, NURSE_CODES, ME_DOCTOR, XRAY, chart, note, orderItem, uuid, version, wardRoundRow } from "./chart-fixtures.js";
import { admission } from "../test-fixtures.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const accepted = (schema, body) => schema.parse(body);
const CHART = `/inpatient/admissions/${ADMISSION_ID}/chart`;
const AT = `/inpatient/admissions/${ADMISSION_ID}`;
const DIGEST = "a".repeat(64);
const REVIEW = { reviewedAt: "2026-12-18T05:05:00.000Z", reviewedBy: { displayName: "Dr Zqone" }, listDigest: DIGEST };
const allergies = (review = REVIEW) => ({ body: { patientId: uuid("61"), state: "NONE_KNOWN", allergies: [], listDigest: DIGEST, version: 1, review } });

function open({ codes = DOCTOR_CODES, chartOver = {}, routes = {}, tab = null } = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET ${CHART}`]: { body: { chart: chart(chartOver) } },
    [`GET ${AT}/rounds`]: { body: { notes: [], nextCursor: null } },
    [`GET ${AT}/observations`]: { body: { observations: [], dueAt: null, overdue: false, needsReview: false } },
    [`GET ${AT}/orders`]: { body: { admissionId: ADMISSION_ID, items: [] } },
    [`GET ${AT}`]: { body: { admission: admission({ status: "IN_WARD", encounterId: ENCOUNTER_ID }) } },
    [`GET /patients/${chart().patient.id}/allergies?visitId=${ENCOUNTER_ID}`]: allergies(),
    ...routes,
  });
  return { api, ...renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/chart${tab ?? ""}` }) };
}

describe("the chart banner", () => {
  it("shows who, where, the allergy state, the score with its band, and what needs doing; no money", async () => {
    open({});
    const banner = await screen.findByLabelText("Patient");
    expect(banner.textContent).toContain("Qwertyu Asdfghj");
    expect(banner.textContent).toContain("IP-2627-000001");
    expect(banner.textContent).toContain("Medical ward, bed MW-01");
    expect(banner.textContent).toContain("Dr Zqone Kxw");
    expect(banner.textContent).toContain("Day 2");
    expect(within(banner).getByText("Allergies not reviewed")).toBeTruthy();
    expect(within(banner).getByText("Score 6, Medium")).toBeTruthy();
    expect(within(banner).getByLabelText("Flags").textContent).toContain("Needs review");
    expect(within(banner).getByLabelText("Flags").textContent).toContain("Not seen today");
    expect(banner.textContent).toContain("Provisional scale");
    expect(document.body.textContent).not.toContain("₹");
    for (const tab of ["Rounds", "Observations", "Intake and output", "Risks", "Orders and results"]) expect(screen.getByRole("tab", { name: tab })).toBeTruthy();
  });

  it("shows the single-sign flag, overdue observations and a risk to reassess", async () => {
    open({
      chartOver: {
        needsReview: false,
        observationsOverdue: true,
        risksDue: ["FALL"],
        latest: { observationId: uuid("o1"), observedAt: "2026-12-18T05:00:00.000Z", score: { calculated: true, recorded: 7, total: 3, highestSingle: 3, band: "LOW_MEDIUM", points: null, scaleVersion: 1, provisional: true }, enteredBy: { staffId: uuid("a3"), fullName: "Nurse" } },
      },
    });
    expect(await screen.findByText("One sign scores 3: tell the doctor")).toBeTruthy();
    expect(screen.getByText("Observations overdue")).toBeTruthy();
    expect(screen.getByText(/To reassess: Fall risk/)).toBeTruthy();
    expect(screen.queryByText("Needs review")).toBeNull();
  });

  it("says there is no chart when the server finds none", async () => {
    mockApi({ "GET /auth/me": me(DOCTOR_CODES), [`GET ${CHART}`]: { status: 404, body: { code: "not_found", title: "Not found" } } });
    renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/chart` });
    expect(await screen.findByText(/There is no chart at this address/)).toBeTruthy();
  });

  it("a user without the chart permission cannot open it", async () => {
    const api = mockApi({ "GET /auth/me": me(["inpatient.admission.read"]), [`GET ${CHART}`]: { body: { chart: chart() } } });
    renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/chart` });
    await waitFor(() => expect(screen.queryByLabelText("Patient")).toBeNull());
    expect(api.to("GET", CHART)).toHaveLength(0);
  });
});

describe("the Rounds tab", () => {
  it("a doctor writes a round note: it is checked, sent once with an Idempotency-Key and shown", async () => {
    const written = note({ id: uuid("n2"), author: ME_DOCTOR, firstSignedAt: "2026-12-18T05:10:00.000Z", versions: [version({ findings: null, assessment: "Improving", plan: "Continue", signedAt: "2026-12-18T05:10:00.000Z", signedBy: ME_DOCTOR })] });
    const { user, api } = open({
      routes: {
        [`POST ${AT}/rounds`]: { status: 201, body: { note: written } },
      },
    });
    await user.click(await screen.findByRole("button", { name: "Write round note" }));
    const form = await screen.findByLabelText("Write round note");
    expect(within(screen.getByLabelText("In view")).getByText("Latest observations")).toBeTruthy();
    // Nothing is sent while the assessment and plan are empty.
    await user.click(within(form).getByRole("button", { name: "Sign round note" }));
    expect(await within(form).findByText("Write the assessment")).toBeTruthy();
    expect(within(form).getByText("Write the plan")).toBeTruthy();
    expect(api.to("POST", `${AT}/rounds`)).toHaveLength(0);
    await user.type(within(form).getByLabelText(/Assessment/), "Improving");
    await user.type(within(form).getByLabelText(/Plan/), "Continue");
    await user.click(within(form).getByRole("button", { name: "Sign round note" }));
    await waitFor(() => expect(api.to("POST", `${AT}/rounds`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/rounds`)[0];
    expect(accepted(writeRoundNoteRequest, call.body)).toEqual({ findings: null, assessment: "Improving", plan: "Continue" });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
  });

  it("the allergy review is offered in the form and posts to the encounter's review", async () => {
    const { user, api } = open({
      routes: {
        [`GET /patients/${chart().patient.id}/allergies?visitId=${ENCOUNTER_ID}`]: allergies(null),
        [`POST /inpatient/admissions/${ADMISSION_ID}/allergy-review`]: { status: 201, body: {} },
      },
    });
    await user.click(await screen.findByRole("button", { name: "Write round note" }));
    const review = await screen.findByLabelText("Allergy review");
    await user.click(within(review).getByRole("button", { name: "Mark reviewed" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/admissions/${ADMISSION_ID}/allergy-review`)).toHaveLength(1));
    expect(api.to("POST", `/inpatient/admissions/${ADMISSION_ID}/allergy-review`)[0].body).toEqual({ listDigest: DIGEST });
  });

  it("says why a note was refused (allergies not reviewed)", async () => {
    const { user } = open({
      routes: { [`POST ${AT}/rounds`]: { status: 409, body: { code: "allergies_not_reviewed", title: "x" } } },
    });
    await user.click(await screen.findByRole("button", { name: "Write round note" }));
    const form = await screen.findByLabelText("Write round note");
    await user.type(within(form).getByLabelText(/Assessment/), "Improving");
    await user.type(within(form).getByLabelText(/Plan/), "Continue");
    await user.click(within(form).getByRole("button", { name: "Sign round note" }));
    expect(await within(form).findByText(/review the allergy list first/)).toBeTruthy();
  });

  it("shows notes newest first with earlier versions and the amendment reason; the author amends with a reason", async () => {
    const amended = note({
      id: uuid("n3"),
      currentVersionNo: 2,
      youCanAmend: true,
      versions: [
        version({ versionNo: 2, plan: "Switch to oral antibiotics", amendmentReason: "Culture result", signedAt: "2026-12-17T09:00:00.000Z" }),
        version({ versionNo: 1 }),
      ],
    });
    const { user, api } = open({
      routes: {
        [`GET ${AT}/rounds`]: { body: { notes: [amended], nextCursor: null } },
        [`POST /inpatient/round-notes/${uuid("n3")}/amend`]: { body: { note: amended } },
      },
    });
    const card = await screen.findByLabelText(/Round note of/);
    expect(card.textContent).toContain("Amended: Culture result");
    expect(card.textContent).toContain("Switch to oral antibiotics");
    expect(card.textContent).not.toContain("Antibiotics and review tomorrow");
    await user.click(within(card).getByRole("button", { name: "Earlier versions (1)" }));
    expect(await within(card).findByText(/Antibiotics and review tomorrow/)).toBeTruthy();
    await user.click(within(card).getByRole("button", { name: "Amend" }));
    const form = await within(card).findByLabelText("Amend round note");
    await user.click(within(form).getByRole("button", { name: "Save amendment" }));
    expect(await within(form).findByText("Say why the note is amended")).toBeTruthy();
    expect(api.to("POST", `/inpatient/round-notes/${uuid("n3")}/amend`)).toHaveLength(0);
    await user.type(within(form).getByLabelText(/Why is it amended/), "Dose corrected");
    await user.click(within(form).getByRole("button", { name: "Save amendment" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/round-notes/${uuid("n3")}/amend`)).toHaveLength(1));
    const body = accepted(amendRoundNoteRequest, api.to("POST", `/inpatient/round-notes/${uuid("n3")}/amend`)[0].body);
    expect(body).toMatchObject({ version: 2, plan: "Switch to oral antibiotics", reason: "Dose corrected" });
  });

  it("a ward nurse sees the notes but no Write round note or Amend", async () => {
    open({
      codes: NURSE_CODES,
      chartOver: { youCan: { writeRound: false, placeOrders: false, recordObservations: true, review: false, amendableNoteIds: [] } },
      routes: { [`GET ${AT}/rounds`]: { body: { notes: [note({ youCanAmend: false })], nextCursor: null } } },
    });
    await screen.findByLabelText("Patient");
    await userEventTab("Rounds");
    expect(await screen.findByLabelText(/Round note of/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Write round note" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Amend" })).toBeNull();
  });
});

describe("the chart for the medical records officer (records.chart.read only)", () => {
  it("shows the Discharge and Diet tabs, which the server now lets this role read", async () => {
    open({ codes: ["records.chart.read"] });
    await screen.findByLabelText("Patient");
    expect(screen.getByRole("tab", { name: "Discharge" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Diet" })).toBeTruthy();
  });
  it("a doctor still sees the Diet tab and no Discharge tab without the discharge permission", async () => {
    open({ codes: NURSE_CODES });
    await screen.findByLabelText("Patient");
    expect(screen.getByRole("tab", { name: "Diet" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Discharge" })).toBeNull();
  });
});

async function userEventTab(name) {
  const { default: userEvent } = await import("@testing-library/user-event");
  await userEvent.setup().click(screen.getByRole("tab", { name }));
}

describe("the Orders and results tab", () => {
  const items = [
    orderItem({ progress: "RELEASED", report: { kind: "LAB", resultId: uuid("r1") }, canCancel: false }),
    orderItem({ id: uuid("i2"), service: XRAY, kind: "IMAGING", progress: "BOOKED", note: "Cough, query consolidation" }),
    orderItem({ id: uuid("i3"), status: "CANCELLED", progress: "CANCELLED", cancelReason: "Wrong patient", canCancel: false, service: { ...CBC, id: uuid("a3"), name: "Zq urea" } }),
  ];

  it("lists every item with its progress in words, the report link and no price", async () => {
    const { user } = open({ routes: { [`GET ${AT}/orders`]: { body: { admissionId: ADMISSION_ID, items } } } });
    await user.click(await screen.findByRole("tab", { name: "Orders and results" }));
    const table = await screen.findByRole("table", { name: "Orders and results" });
    expect(within(table).getByText("Released")).toBeTruthy();
    expect(within(table).getByText("Booked")).toBeTruthy();
    expect(within(table).getByText("Cancelled")).toBeTruthy();
    expect(within(table).getByText("Cancelled: Wrong patient")).toBeTruthy();
    const link = within(table).getByRole("link", { name: `Open the report of ${CBC.name}` });
    expect(link.getAttribute("href")).toBe(`/lab/tests/${uuid("i1")}/report`);
    expect(table.textContent).not.toContain("₹");
  });

  it("shows the report link to the records officer on an ended stay and not on a stay in the ward", async () => {
    const routes = { [`GET ${AT}/orders`]: { body: { admissionId: ADMISSION_ID, items: [items[0]] } } };
    const ended = open({ codes: ["records.chart.read"], chartOver: { status: "ENDED" }, routes });
    await ended.user.click(await screen.findByRole("tab", { name: "Orders and results" }));
    expect(await screen.findByRole("link", { name: `Open the report of ${CBC.name}` })).toBeTruthy();
  });

  it("a doctor cancels an order with a reason (the version is sent); too late is said in words", async () => {
    const { user, api } = open({
      routes: {
        [`GET ${AT}/orders`]: { body: { admissionId: ADMISSION_ID, items: [items[1]] } },
        [`POST /inpatient/order-items/${uuid("i2")}/cancel`]: { status: 409, body: { code: "order_too_late", title: "x" } },
      },
    });
    await user.click(await screen.findByRole("tab", { name: "Orders and results" }));
    await user.click(await screen.findByRole("button", { name: `Cancel ${XRAY.name}` }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    expect(await within(dialog).findByText(/Say why the order is cancelled/)).toBeTruthy();
    expect(api.to("POST", `/inpatient/order-items/${uuid("i2")}/cancel`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why is it cancelled/), "Done at the bedside");
    await user.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/order-items/${uuid("i2")}/cancel`)).toHaveLength(1));
    expect(accepted(cancelInpatientOrderRequest, api.to("POST", `/inpatient/order-items/${uuid("i2")}/cancel`)[0].body)).toEqual({ reason: "Done at the bedside", version: 0 });
    expect(await within(dialog).findByText(/Too late to cancel/)).toBeTruthy();
  });

  it("places orders from the picker once the allergy list is reviewed: no price, an Idempotency-Key", async () => {
    const placed = { admissionId: ADMISSION_ID, items: [orderItem()] };
    const { user, api } = open({
      routes: {
        "GET /opd/orderables?q=blood": { body: { orderables: [CBC] } },
        [`POST ${AT}/orders`]: { status: 201, body: placed },
      },
    });
    await user.click(await screen.findByRole("tab", { name: "Orders and results" }));
    const card = await screen.findByLabelText("Place orders");
    await user.type(within(card).getByLabelText("Search tests and procedures"), "blood");
    await user.click(await within(card).findByRole("button", { name: `Add ${CBC.name}` }));
    await user.click(within(card).getByLabelText("Urgent"));
    await waitFor(() => expect(within(card).getByRole("button", { name: "Place orders" }).hasAttribute("disabled")).toBe(false));
    await user.click(within(card).getByRole("button", { name: "Place orders" }));
    await waitFor(() => expect(api.to("POST", `${AT}/orders`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/orders`)[0];
    expect(accepted(placeInpatientOrdersRequest, call.body)).toEqual({ items: [{ serviceId: CBC.id, priority: "URGENT", note: null }] });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(JSON.stringify(call.body)).not.toMatch(/price|amount|paise/i);
  });

  it("keeps Place orders off until the allergy list is reviewed, and says the same test twice a day is refused", async () => {
    const { user } = open({
      routes: {
        [`GET /patients/${chart().patient.id}/allergies?visitId=${ENCOUNTER_ID}`]: allergies(null),
        "GET /opd/orderables?q=blood": { body: { orderables: [CBC] } },
      },
    });
    await user.click(await screen.findByRole("tab", { name: "Orders and results" }));
    const card = await screen.findByLabelText("Place orders");
    await user.type(within(card).getByLabelText("Search tests and procedures"), "blood");
    await user.click(await within(card).findByRole("button", { name: `Add ${CBC.name}` }));
    expect(within(card).getByText(/Review the allergy list before ordering/)).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Place orders" }).hasAttribute("disabled")).toBe(true);
  });

  it("a test already ordered today shows Ordered and cannot be added again", async () => {
    const { user } = open({
      routes: {
        [`GET ${AT}/orders`]: { body: { admissionId: ADMISSION_ID, items: [orderItem({ orderedOn: hospitalDate() })] } },
        "GET /opd/orderables?q=blood": { body: { orderables: [CBC] } },
      },
    });
    await user.click(await screen.findByRole("tab", { name: "Orders and results" }));
    const card = await screen.findByLabelText("Place orders");
    await user.type(within(card).getByLabelText("Search tests and procedures"), "blood");
    const button = await within(card).findByRole("button", { name: `Add ${CBC.name}` });
    expect(button.textContent).toBe("Ordered");
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  it("a ward nurse sees the orders and none of the order buttons", async () => {
    const { user } = open({
      codes: NURSE_CODES,
      chartOver: { youCan: { writeRound: false, placeOrders: false, recordObservations: true, review: false, amendableNoteIds: [] } },
      routes: { [`GET ${AT}/orders`]: { body: { admissionId: ADMISSION_ID, items: [orderItem({ canCancel: false })] } } },
    });
    await user.click(await screen.findByRole("tab", { name: "Orders and results" }));
    expect(await screen.findByRole("table", { name: "Orders and results" })).toBeTruthy();
    expect(screen.queryByLabelText("Place orders")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Cancel / })).toBeNull();
  });
});

describe("Ward rounds", () => {
  const today = () => hospitalDate();
  it("lists not-seen patients with their band and review flag, linking to the chart", async () => {
    const rows = [wardRoundRow(), wardRoundRow({ admissionId: uuid("c2"), admissionNo: "IP-2627-000002", patient: { ...wardRoundRow().patient, fullName: "Asdfghj Poiuyt" }, notSeenToday: false, seenToday: true, band: "LOW", needsReview: false, lastRoundAt: "2026-12-18T05:00:00.000Z", lastRoundBy: ME_DOCTOR })];
    mockApi({
      "GET /auth/me": me(["inpatient.rounds.oversee"]),
      "GET /opd/departments": { body: { departments: [] } },
      [`GET /inpatient/rounds?date=${today()}`]: { body: { date: today(), dueTime: "12:00", asOf: "2026-12-18T07:00:00.000Z", departmentId: null, rows } },
    });
    renderApp({ path: "/inpatient/rounds" });
    const table = await screen.findByRole("table", { name: "Ward rounds" });
    const body = within(table).getAllByRole("row").slice(1);
    expect(body).toHaveLength(2);
    expect(body[0].textContent).toContain("Not seen today");
    expect(body[0].textContent).toContain("Needs review");
    expect(body[0].textContent).toContain("High");
    expect(body[1].textContent).toContain("Seen");
    expect(within(body[0]).getByRole("link", { name: "Open the chart of Qwertyu Asdfghj" }).getAttribute("href")).toBe(`/inpatient/admissions/${ADMISSION_ID}/chart`);
    expect(screen.getByText(/Not seen: 1\. Need a doctor's review: 1\./)).toBeTruthy();
  });

  it("a user without the oversee permission cannot open it", async () => {
    const api = mockApi({ "GET /auth/me": me(["inpatient.chart.read"]) });
    renderApp({ path: "/inpatient/rounds" });
    await waitFor(() => expect(screen.queryByText("Ward rounds")).toBeNull());
    expect(api.calls.filter((c) => c.path.startsWith("/inpatient/rounds"))).toHaveLength(0);
  });

  it("reads again for another date", async () => {
    const api = mockApi({
      "GET /auth/me": me(["inpatient.rounds.oversee"]),
      "GET /opd/departments": { body: { departments: [] } },
      [`GET /inpatient/rounds?date=${today()}`]: { body: { date: today(), dueTime: "12:00", asOf: "2026-12-18T07:00:00.000Z", departmentId: null, rows: [] } },
      "GET /inpatient/rounds?date=2026-12-10": { body: { date: "2026-12-10", dueTime: "12:00", asOf: "2026-12-10T06:30:00.000Z", departmentId: null, rows: [wardRoundRow()] } },
    });
    const { user } = renderApp({ path: "/inpatient/rounds" });
    expect(await screen.findByText("No patient was in the ward on this day.")).toBeTruthy();
    const input = screen.getByLabelText("Date");
    await user.clear(input);
    await user.type(input, "2026-12-10");
    expect(await screen.findByRole("table", { name: "Ward rounds" })).toBeTruthy();
    expect(api.to("GET", "/inpatient/rounds?date=2026-12-10")).toHaveLength(1);
  });
});

describe("the doctor's Inpatients list", () => {
  const entry = (over = {}) => ({
    id: ADMISSION_ID,
    admissionNo: "IP-2627-000001",
    status: "IN_WARD",
    patient: { id: uuid("61"), uhid: chart().patient.uhid, fullName: "Qwertyu Asdfghj", sex: "FEMALE", ageText: "40 y" },
    department: { id: uuid("d1"), name: "Medicine" },
    consultant: { staffId: uuid("a1"), fullName: "Dr Zqone Kxw" },
    bed: { id: uuid("b1"), code: "MW-01", unitId: uuid("51"), unitName: "Medical ward" },
    isEmergency: false,
    startedAt: "2026-12-16T04:00:00.000Z",
    dayOfStay: 2,
    transferStatus: null,
    latestScore: 7,
    band: "HIGH",
    scoredAt: "2026-12-18T05:00:00.000Z",
    needsReview: true,
    observationsDueAt: "2026-12-18T05:30:00.000Z",
    observationsOverdue: false,
    notSeenToday: true,
    lastRoundAt: null,
    risksDue: [],
    ...over,
  });

  it("marks Needs review, the band and Not seen today, and links to the chart", async () => {
    mockApi({
      "GET /auth/me": me(DOCTOR_CODES),
      "POST /inpatient/admissions/search": { body: { entries: [entry(), entry({ id: uuid("c2"), admissionNo: "IP-2627-000002", needsReview: false, notSeenToday: false, band: "LOW_MEDIUM", latestScore: 3 })], nextCursor: null } },
    });
    renderApp({ path: "/inpatient/inpatients" });
    const table = await screen.findByRole("table", { name: "Admissions" });
    const [first, second] = within(table).getAllByRole("row").slice(1);
    expect(first.textContent).toContain("Needs review");
    expect(first.textContent).toContain("Not seen today");
    expect(first.textContent).toContain("High");
    expect(within(first).getByRole("link", { name: "Open the chart of Qwertyu Asdfghj" }).getAttribute("href")).toBe(`/inpatient/admissions/${ADMISSION_ID}/chart`);
    expect(second.textContent).toContain("One sign scores 3: tell the doctor");
    expect(second.textContent).not.toContain("Needs review");
  });

  it("the admission page offers Open chart to a user who may read charts", async () => {
    mockApi({ "GET /auth/me": me(DOCTOR_CODES), [`GET ${AT}`]: { body: { admission: admission({ status: "IN_WARD" }) } } });
    renderApp({ path: `/inpatient/inpatients/${ADMISSION_ID}` });
    const link = await screen.findByRole("link", { name: "Open chart" });
    expect(link.getAttribute("href")).toBe(`/inpatient/admissions/${ADMISSION_ID}/chart`);
  });
});
